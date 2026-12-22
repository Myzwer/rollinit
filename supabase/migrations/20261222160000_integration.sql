-- Rollinit Phase 2A integration (additive; no data rewrites).
-- NEVER apply to a hosted project without explicit owner approval and review.
--
--   * commit_encounter_command gains p_effects (suggestion turn-boundary transitions) and persists
--     participants added during play (temporary PCs) before validating projections.
--   * Every participant must receive its own seat projection on every commit.
--   * create_encounter is idempotent per (encounter id, owner).
--   * replace_join_code: DM rotates the invitation; claimed seats are preserved.
--   * library_apply: owner-scoped, all-or-nothing library writes (saves, deletes, restore).
--   * Realtime: change signals for projections/collaboration rows, only if the Supabase
--     publication already exists (RLS still decides who receives what).

-- ---------------------------------------------------------------------------------------------
-- Projection validation: unchanged rules plus "every participant has a seat projection".
-- ---------------------------------------------------------------------------------------------
create or replace function app_private.validate_projections(p_encounter_id uuid, p_version bigint, p_projections jsonb)
returns text language plpgsql stable security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_audience text;
  v_public_count integer := 0;
begin
  if p_projections is null or pg_catalog.jsonb_typeof(p_projections) <> 'array' then
    return 'projections must be a json array';
  end if;
  for v_item in select * from pg_catalog.jsonb_array_elements(p_projections) loop
    v_audience := v_item ->> 'audience';
    if v_audience is null or pg_catalog.jsonb_typeof(v_item -> 'projection') <> 'object' then
      return 'each projection needs audience and projection';
    end if;
    if (v_item -> 'projection' ->> 'encounterId') is distinct from p_encounter_id::text then
      return 'projection encounterId mismatch';
    end if;
    if (v_item -> 'projection' ->> 'version') is distinct from p_version::text then
      return 'projection version mismatch';
    end if;
    if app_private.projection_has_forbidden_keys(v_item -> 'projection') then
      return 'projection contains a forbidden private key';
    end if;
    if v_audience = 'public' then
      v_public_count := v_public_count + 1;
      if (v_item -> 'projection' ->> 'audience') is distinct from 'public' then
        return 'public projection audience mismatch';
      end if;
    else
      if (v_item -> 'projection' ->> 'participantId') is distinct from v_audience
         or (v_item -> 'projection' ->> 'audience') is distinct from 'seat' then
        return 'seat projection audience mismatch';
      end if;
      if not exists (
        select 1 from public.encounter_participants p
        where p.encounter_id = p_encounter_id and p.id::text = v_audience
      ) then
        return 'seat projection for unknown participant';
      end if;
    end if;
  end loop;
  if v_public_count <> 1 then
    return 'exactly one public projection is required';
  end if;
  if exists (
    select 1 from public.encounter_participants p
     where p.encounter_id = p_encounter_id
       and not exists (
         select 1 from pg_catalog.jsonb_array_elements(p_projections) x where x ->> 'audience' = p.id::text
       )
  ) then
    return 'missing seat projection for a participant';
  end if;
  return null;
end;
$$;

-- Participants present in the authoritative state but not yet stored (temporary PCs added in
-- play). Server bugs (an id owned by another encounter) abort the whole transaction.
create or replace function app_private.sync_participants(p_encounter_id uuid, p_state jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_item jsonb;
begin
  for v_item in select * from pg_catalog.jsonb_array_elements(coalesce(p_state -> 'participants', '[]'::jsonb)) loop
    insert into public.encounter_participants (id, encounter_id, kind, display_name, party_character_id)
    values ((v_item ->> 'id')::uuid, p_encounter_id, v_item ->> 'kind', v_item ->> 'displayName',
            nullif(v_item ->> 'partyCharacterId', '')::uuid)
    on conflict (id) do update set display_name = excluded.display_name
      where public.encounter_participants.encounter_id = excluded.encounter_id;
    if not exists (
      select 1 from public.encounter_participants p
       where p.id = (v_item ->> 'id')::uuid and p.encounter_id = p_encounter_id
    ) then
      raise exception 'participant belongs to another encounter' using errcode = 'P0001';
    end if;
  end loop;
end;
$$;

-- Suggestion transitions computed by the server's pure suggestionTransitions(prev, next).
create or replace function app_private.apply_suggestion_effects(p_encounter_id uuid, p_effects jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_item jsonb;
begin
  if p_effects is null or pg_catalog.jsonb_typeof(p_effects -> 'suggestions') <> 'object' then
    return;
  end if;
  if coalesce((p_effects #>> '{suggestions,expireAll}')::boolean, false) then
    update public.encounter_turn_suggestions set status = 'expired', updated_at = pg_catalog.now()
     where encounter_id = p_encounter_id and status in ('pending', 'delivered');
  end if;
  for v_item in select * from pg_catalog.jsonb_array_elements(coalesce(p_effects #> '{suggestions,expire}', '[]'::jsonb)) loop
    update public.encounter_turn_suggestions set status = 'expired', updated_at = pg_catalog.now()
     where encounter_id = p_encounter_id
       and recipient_participant_id = (v_item ->> 'participantId')::uuid
       and status in ('pending', 'delivered')
       and target_round <= (v_item ->> 'throughRound')::integer;
  end loop;
  for v_item in select * from pg_catalog.jsonb_array_elements(coalesce(p_effects #> '{suggestions,deliver}', '[]'::jsonb)) loop
    -- a skipped turn's leftovers expire; this turn's suggestions are delivered
    update public.encounter_turn_suggestions set status = 'expired', updated_at = pg_catalog.now()
     where encounter_id = p_encounter_id
       and recipient_participant_id = (v_item ->> 'participantId')::uuid
       and status = 'pending'
       and target_round < (v_item ->> 'round')::integer;
    update public.encounter_turn_suggestions set status = 'delivered', updated_at = pg_catalog.now()
     where encounter_id = p_encounter_id
       and recipient_participant_id = (v_item ->> 'participantId')::uuid
       and status = 'pending'
       and target_round = (v_item ->> 'round')::integer;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- create_encounter: idempotent per (id, owner). Same signature.
-- ---------------------------------------------------------------------------------------------
create or replace function public.create_encounter(
  p_owner_id uuid,
  p_prepared_encounter_id uuid,
  p_state jsonb,
  p_participants jsonb,
  p_invite_code_hash text,
  p_invite_expires_at timestamptz,
  p_projections jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_err text;
  v_item jsonb;
  v_existing record;
begin
  if not exists (select 1 from public.app_owner o where o.user_id = p_owner_id) then
    return app_private.fail('forbidden');
  end if;
  if p_state is null or p_state ->> 'status' is distinct from 'lobby'
     or (p_state ->> 'round')::integer is distinct from 0 then
    return app_private.fail('invalid_lifecycle');
  end if;
  v_id := (p_state ->> 'encounterId')::uuid;

  select owner_id, version into v_existing from public.encounters where id = v_id;
  if found then
    if v_existing.owner_id = p_owner_id then
      return pg_catalog.jsonb_build_object('ok', true, 'status', 'duplicate', 'encounterId', v_id,
                                           'version', v_existing.version);
    end if;
    return app_private.fail('forbidden');
  end if;

  if p_participants is null or pg_catalog.jsonb_typeof(p_participants) <> 'array'
     or pg_catalog.jsonb_array_length(p_participants) <> pg_catalog.jsonb_array_length(p_state -> 'participants') then
    return app_private.fail('invalid_command');
  end if;
  if p_prepared_encounter_id is not null and not exists (
    select 1 from public.prepared_encounters pe where pe.id = p_prepared_encounter_id and pe.owner_id = p_owner_id
  ) then
    return app_private.fail('target_not_found');
  end if;

  insert into public.encounters (id, owner_id, prepared_encounter_id, name, status, version, state,
                                 invite_code_hash, invite_expires_at)
  values (v_id, p_owner_id, p_prepared_encounter_id, p_state ->> 'name', 'lobby', 1, p_state,
          p_invite_code_hash, p_invite_expires_at);

  for v_item in select * from pg_catalog.jsonb_array_elements(p_participants) loop
    insert into public.encounter_participants (id, encounter_id, kind, display_name, party_character_id)
    values ((v_item ->> 'id')::uuid, v_id, v_item ->> 'kind', v_item ->> 'displayName',
            nullif(v_item ->> 'partyCharacterId', '')::uuid);
  end loop;

  v_err := app_private.validate_projections(v_id, 1, p_projections);
  if v_err is not null then
    raise exception 'invalid projections: %', v_err using errcode = 'P0001';
  end if;
  perform app_private.upsert_projections(v_id, 1, p_projections);
  return pg_catalog.jsonb_build_object('ok', true, 'status', 'applied', 'encounterId', v_id, 'version', 1);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- commit_encounter_command: + p_effects, + participant sync. Replaces the 13-argument version.
-- ---------------------------------------------------------------------------------------------
drop function public.commit_encounter_command(uuid, uuid, uuid, text, text, text, bigint, uuid, text, jsonb, text, jsonb, jsonb);

create function public.commit_encounter_command(
  p_encounter_id uuid,
  p_command_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_kind text,
  p_payload_hash text,
  p_expected_version bigint,
  p_expected_turn_occurrence uuid,
  p_outcome text,           -- 'applied' | 'stale_noop'
  p_new_state jsonb,        -- required for 'applied'
  p_new_status text,        -- required for 'applied'
  p_projections jsonb,      -- required for 'applied'
  p_result jsonb,
  p_effects jsonb default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  e record;
  r record;
  v_new_version bigint;
  v_err text;
  v_completed_at timestamptz;
  v_current_occurrence text;
begin
  if p_outcome not in ('applied', 'stale_noop') or p_actor_role not in ('dm', 'player', 'system')
     or p_payload_hash !~ '^[0-9a-f]{64}$' then
    return app_private.fail('invalid_command');
  end if;

  select * into e from public.encounters where id = p_encounter_id for update;
  if not found or not (e.expires_at is null or e.keep or e.expires_at > pg_catalog.now()) then
    return app_private.fail('target_not_found');
  end if;

  select * into r from public.encounter_command_receipts
   where encounter_id = p_encounter_id and command_id = p_command_id;
  if found then
    if r.actor_id <> p_actor_id or r.payload_hash <> p_payload_hash or r.kind <> p_kind then
      return app_private.fail('command_id_reused');
    end if;
    return pg_catalog.jsonb_build_object('ok', true, 'status', 'duplicate', 'outcome', r.outcome,
                                         'version', r.resulting_version, 'result', coalesce(r.result, '{}'::jsonb));
  end if;

  v_current_occurrence := e.state -> 'turn' ->> 'occurrenceId';

  if p_outcome = 'stale_noop' then
    if p_expected_turn_occurrence is null or v_current_occurrence is not distinct from p_expected_turn_occurrence::text then
      return app_private.fail('version_conflict', pg_catalog.jsonb_build_object('currentVersion', e.version));
    end if;
    insert into public.encounter_command_receipts
      (encounter_id, command_id, actor_id, actor_role, kind, payload_hash, outcome, resulting_version, result)
    values (p_encounter_id, p_command_id, p_actor_id, p_actor_role, p_kind, p_payload_hash, 'stale_noop', e.version, p_result);
    return pg_catalog.jsonb_build_object('ok', true, 'status', 'stale_noop', 'version', e.version);
  end if;

  if e.version <> p_expected_version then
    return app_private.fail('version_conflict', pg_catalog.jsonb_build_object('currentVersion', e.version));
  end if;
  if p_expected_turn_occurrence is not null and v_current_occurrence is distinct from p_expected_turn_occurrence::text then
    return app_private.fail('stale_turn_occurrence', pg_catalog.jsonb_build_object('currentVersion', e.version));
  end if;

  if p_new_state is null or p_new_status is null
     or (p_new_state ->> 'encounterId') is distinct from p_encounter_id::text
     or (p_new_state ->> 'status') is distinct from p_new_status
     or (p_new_state ->> 'schemaVersion') is distinct from '1' then
    return app_private.fail('invalid_command');
  end if;
  if not app_private.lifecycle_allowed(e.status, p_new_status) then
    return app_private.fail('invalid_lifecycle');
  end if;

  perform app_private.sync_participants(p_encounter_id, p_new_state);

  v_new_version := e.version + 1;
  v_err := app_private.validate_projections(p_encounter_id, v_new_version, p_projections);
  if v_err is not null then
    raise exception 'invalid projections: %', v_err using errcode = 'P0001';
  end if;

  v_completed_at := case when p_new_status in ('completed', 'abandoned')
                         then coalesce(e.completed_at, (p_new_state ->> 'completedAt')::timestamptz, pg_catalog.now())
                         else e.completed_at end;

  update public.encounters set
    state = p_new_state,
    status = p_new_status,
    version = v_new_version,
    started_at = case when p_new_status in ('active', 'paused', 'completed') then coalesce(e.started_at, pg_catalog.now()) else e.started_at end,
    completed_at = v_completed_at,
    expires_at = case
      when p_new_status in ('completed', 'abandoned') and not e.keep then coalesce(e.expires_at, v_completed_at + interval '7 days')
      else e.expires_at end,
    -- a finished run can no longer be joined
    invite_code_hash = case when p_new_status in ('completed', 'abandoned') then null else e.invite_code_hash end
  where id = p_encounter_id;

  perform app_private.upsert_projections(p_encounter_id, v_new_version, p_projections);
  perform app_private.apply_suggestion_effects(p_encounter_id, p_effects);

  insert into public.encounter_command_receipts
    (encounter_id, command_id, actor_id, actor_role, kind, payload_hash, outcome, resulting_version, result)
  values (p_encounter_id, p_command_id, p_actor_id, p_actor_role, p_kind, p_payload_hash, 'applied', v_new_version, p_result);

  return pg_catalog.jsonb_build_object('ok', true, 'status', 'applied', 'version', v_new_version,
                                       'result', coalesce(p_result, '{}'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- replace_join_code: the DM rotates the invitation. Claimed seats keep their holders; the old
-- (unredeemed) code stops resolving immediately because only the hash is stored.
-- ---------------------------------------------------------------------------------------------
create or replace function public.replace_join_code(
  p_owner_id uuid, p_encounter_id uuid, p_code_hash text, p_expires_at timestamptz
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare e record;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    return app_private.fail('invalid_command');
  end if;
  select x.id, x.status into e from public.encounters x
    join public.app_owner o on o.user_id = x.owner_id
   where x.id = p_encounter_id and x.owner_id = p_owner_id
     and (x.expires_at is null or x.keep or x.expires_at > pg_catalog.now())
   for update of x;
  if not found then return app_private.fail('target_not_found'); end if;
  if e.status not in ('lobby', 'active', 'paused') then return app_private.fail('invalid_lifecycle'); end if;
  update public.encounters set invite_code_hash = p_code_hash, invite_expires_at = p_expires_at
   where id = p_encounter_id;
  return pg_catalog.jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- library_apply: owner preparation writes in ONE transaction.
--   p_writes = { creatures?: CreatureRecordV1[], party?: PartyCharacterV1[],
--                prepared?: PreparedEncounterV1[], settings?: AppSettingsV1,
--                deleteParty?: uuid[], deletePrepared?: uuid[] }
-- Records are validated by the server before this call. An id owned by anyone else is refused
-- before anything is written.
-- ---------------------------------------------------------------------------------------------
create or replace function public.library_apply(p_owner_id uuid, p_writes jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_creatures jsonb := coalesce(p_writes -> 'creatures', '[]'::jsonb);
  v_party jsonb := coalesce(p_writes -> 'party', '[]'::jsonb);
  v_prepared jsonb := coalesce(p_writes -> 'prepared', '[]'::jsonb);
  v_deleted_party integer := 0;
  v_deleted_prepared integer := 0;
begin
  if not exists (select 1 from public.app_owner o where o.user_id = p_owner_id) then
    return app_private.fail('forbidden');
  end if;
  if pg_catalog.jsonb_typeof(v_creatures) <> 'array' or pg_catalog.jsonb_typeof(v_party) <> 'array'
     or pg_catalog.jsonb_typeof(v_prepared) <> 'array' then
    return app_private.fail('invalid_command');
  end if;
  if exists (select 1 from pg_catalog.jsonb_array_elements(v_creatures) x
               join public.creatures c on c.id = (x ->> 'id')::uuid where c.owner_id <> p_owner_id)
     or exists (select 1 from pg_catalog.jsonb_array_elements(v_party) x
               join public.party_characters c on c.id = (x ->> 'id')::uuid where c.owner_id <> p_owner_id)
     or exists (select 1 from pg_catalog.jsonb_array_elements(v_prepared) x
               join public.prepared_encounters c on c.id = (x ->> 'id')::uuid where c.owner_id <> p_owner_id) then
    return app_private.fail('forbidden');
  end if;

  insert into public.creatures (id, owner_id, name, schema_version, definition, private_source_text,
                                deleted_at, created_at, updated_at)
  select (x ->> 'id')::uuid, p_owner_id, x #>> '{definition,name}', (x #>> '{definition,schemaVersion}')::integer,
         x -> 'definition', x ->> 'privateSourceText', (x ->> 'deletedAt')::timestamptz,
         (x ->> 'createdAt')::timestamptz, (x ->> 'updatedAt')::timestamptz
    from pg_catalog.jsonb_array_elements(v_creatures) x
  on conflict (id) do update set
    name = excluded.name, schema_version = excluded.schema_version, definition = excluded.definition,
    private_source_text = excluded.private_source_text, deleted_at = excluded.deleted_at,
    created_at = excluded.created_at, updated_at = excluded.updated_at
  where public.creatures.owner_id = p_owner_id;

  insert into public.party_characters (id, owner_id, character_name, player_name, created_at, updated_at)
  select (x ->> 'id')::uuid, p_owner_id, x ->> 'characterName', x ->> 'playerName',
         (x ->> 'createdAt')::timestamptz, (x ->> 'updatedAt')::timestamptz
    from pg_catalog.jsonb_array_elements(v_party) x
  on conflict (id) do update set
    character_name = excluded.character_name, player_name = excluded.player_name,
    created_at = excluded.created_at, updated_at = excluded.updated_at
  where public.party_characters.owner_id = p_owner_id;

  insert into public.prepared_encounters (id, owner_id, name, schema_version, data, created_at, updated_at)
  select (x ->> 'id')::uuid, p_owner_id, x ->> 'name', (x ->> 'schemaVersion')::integer, x,
         (x ->> 'createdAt')::timestamptz, (x ->> 'updatedAt')::timestamptz
    from pg_catalog.jsonb_array_elements(v_prepared) x
  on conflict (id) do update set
    name = excluded.name, schema_version = excluded.schema_version, data = excluded.data,
    created_at = excluded.created_at, updated_at = excluded.updated_at
  where public.prepared_encounters.owner_id = p_owner_id;

  if pg_catalog.jsonb_typeof(p_writes -> 'settings') = 'object' then
    insert into public.app_settings (owner_id, settings, updated_at)
    values (p_owner_id, p_writes -> 'settings', pg_catalog.now())
    on conflict (owner_id) do update set settings = excluded.settings, updated_at = excluded.updated_at;
  end if;

  if pg_catalog.jsonb_typeof(p_writes -> 'deleteParty') = 'array' then
    with gone as (
      delete from public.party_characters
       where owner_id = p_owner_id
         and id in (select (v)::uuid from pg_catalog.jsonb_array_elements_text(p_writes -> 'deleteParty') v)
      returning 1
    ) select pg_catalog.count(*) into v_deleted_party from gone;
  end if;
  if pg_catalog.jsonb_typeof(p_writes -> 'deletePrepared') = 'array' then
    with gone as (
      delete from public.prepared_encounters
       where owner_id = p_owner_id
         and id in (select (v)::uuid from pg_catalog.jsonb_array_elements_text(p_writes -> 'deletePrepared') v)
      returning 1
    ) select pg_catalog.count(*) into v_deleted_prepared from gone;
  end if;

  return pg_catalog.jsonb_build_object('ok', true, 'deletedParty', v_deleted_party,
                                       'deletedPrepared', v_deleted_prepared);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- EXECUTE: server credential only.
-- ---------------------------------------------------------------------------------------------
revoke all on function app_private.sync_participants(uuid, jsonb) from public, anon, authenticated;
revoke all on function app_private.apply_suggestion_effects(uuid, jsonb) from public, anon, authenticated;
revoke all on function app_private.validate_projections(uuid, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.create_encounter(uuid, uuid, jsonb, jsonb, text, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.commit_encounter_command(uuid, uuid, uuid, text, text, text, bigint, uuid, text, jsonb, text, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.replace_join_code(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.library_apply(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.create_encounter(uuid, uuid, jsonb, jsonb, text, timestamptz, jsonb) to service_role;
grant execute on function public.commit_encounter_command(uuid, uuid, uuid, text, text, text, bigint, uuid, text, jsonb, text, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.replace_join_code(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.library_apply(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------------------------
-- Realtime change signals (Supabase Postgres Changes). Clients refetch an authorized snapshot
-- from the server; RLS limits which rows' events each user receives. Skipped where the
-- publication does not exist (plain Postgres, tests). Never creates the publication.
-- ---------------------------------------------------------------------------------------------
do $rt$
declare v_table text;
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array[
      'encounter_projections', 'encounter_participants', 'encounter_creature_intel',
      'creature_journal_entries', 'creature_nickname_events', 'encounter_private_notes',
      'encounter_turn_suggestions'
    ] loop
      if not exists (
        select 1 from pg_catalog.pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute pg_catalog.format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end
$rt$;
