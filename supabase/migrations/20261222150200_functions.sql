-- Rollinit Phase 0 foundation: privileged functions.
--
-- Every function in `public` below is SECURITY DEFINER, has an empty search_path, and is
-- executable ONLY by service_role (the trusted server). PUBLIC, anon and authenticated have no
-- EXECUTE. RLS does not authorize these functions: they re-validate ownership, seats, lifecycle,
-- projections and idempotency themselves. Expected business failures are returned as
-- { "ok": false, "code": "<ErrorCode>" } (so side effects such as rate-limit logging persist);
-- genuinely unexpected conditions raise exceptions.
--
-- The server derives p_actor_id / p_user_id / p_owner_id from a VERIFIED identity. They are never
-- taken from a client request body.

-- ---------------------------------------------------------------------------------------------
-- Internal helpers (schema app_private; not callable by players)
-- ---------------------------------------------------------------------------------------------
create or replace function app_private.fail(p_code text, p_extra jsonb default '{}'::jsonb)
returns jsonb language sql immutable set search_path = ''
as $$ select pg_catalog.jsonb_build_object('ok', false, 'code', p_code) || p_extra; $$;

create or replace function app_private.lifecycle_allowed(p_from text, p_to text)
returns boolean language sql immutable set search_path = ''
as $$
  select case p_from
    when 'lobby' then p_to in ('lobby', 'active', 'abandoned')
    when 'active' then p_to in ('active', 'paused', 'completed', 'abandoned')
    when 'paused' then p_to in ('paused', 'active', 'completed', 'abandoned')
    when 'completed' then p_to = 'completed'
    when 'abandoned' then p_to = 'abandoned'
    else false
  end;
$$;

-- Defence in depth on top of the strict Zod projection schemas: reject any projection document
-- that contains a key which only exists in private state.
create or replace function app_private.projection_has_forbidden_keys(p_doc jsonb)
returns boolean language sql immutable set search_path = ''
as $$
  select p_doc::text ~ '"(dmLabel|hp|maxHp|definitions|definitionKey|ledger|prompts|resources|abilityUses|concentration|defenses|visibility|userId|user_id|creatureId|slotId)"[[:space:]]*:';
$$;

-- Returns an error message, or null when the projection set is acceptable.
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
  return null;
end;
$$;

create or replace function app_private.upsert_projections(p_encounter_id uuid, p_version bigint, p_projections jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_item jsonb;
begin
  for v_item in select * from pg_catalog.jsonb_array_elements(p_projections) loop
    insert into public.encounter_projections (encounter_id, audience, version, projection, updated_at)
    values (p_encounter_id, v_item ->> 'audience', p_version, v_item -> 'projection', pg_catalog.now())
    on conflict (encounter_id, audience)
    do update set version = excluded.version, projection = excluded.projection, updated_at = excluded.updated_at;
  end loop;
end;
$$;

-- Row-command idempotency helpers (collaboration + administrative commands).
create or replace function app_private.row_cmd_replay(p_encounter_id uuid, p_command_id uuid, p_actor uuid, p_kind text, p_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  select * into r from public.encounter_command_receipts
   where encounter_id = p_encounter_id and command_id = p_command_id;
  if not found then return null; end if;
  if r.actor_id <> p_actor or r.payload_hash <> p_hash or r.kind <> p_kind then
    return app_private.fail('command_id_reused');
  end if;
  return pg_catalog.jsonb_build_object('ok', true, 'status', 'duplicate', 'version', r.resulting_version,
                                       'result', coalesce(r.result, '{}'::jsonb));
end;
$$;

create or replace function app_private.row_cmd_record(p_encounter_id uuid, p_command_id uuid, p_actor uuid, p_role text,
                                                      p_kind text, p_hash text, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_version bigint;
begin
  select version into v_version from public.encounters where id = p_encounter_id;
  insert into public.encounter_command_receipts
    (encounter_id, command_id, actor_id, actor_role, kind, payload_hash, outcome, resulting_version, result)
  values (p_encounter_id, p_command_id, p_actor, p_role, p_kind, p_hash, 'applied', v_version, p_result);
  return pg_catalog.jsonb_build_object('ok', true, 'status', 'applied', 'version', v_version, 'result', coalesce(p_result, '{}'::jsonb));
end;
$$;

-- Shared guard for player collaboration writes: seat membership -> idempotent replay -> lifecycle
-- -> collaboration unlock -> revealed target. Returns { done: true, response } to stop early.
create or replace function app_private.collab_prepare(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_kind text, p_hash text,
  p_statuses text[], p_need_unlock boolean, p_creature_public_id text, p_need_suggestions boolean
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_e record;
  v_pid uuid;
  v_replay jsonb;
  v_pub jsonb;
begin
  select e.id, e.status, e.version into v_e from public.encounters e
   where e.id = p_encounter_id and (e.expires_at is null or e.keep or e.expires_at > pg_catalog.now());
  select p.id into v_pid from public.encounter_participants p
   where p.encounter_id = p_encounter_id and p.user_id = p_user_id;
  if v_e.id is null or v_pid is null or v_e.status = 'abandoned' then
    return pg_catalog.jsonb_build_object('done', true, 'response', app_private.fail('not_a_member'));
  end if;
  v_replay := app_private.row_cmd_replay(p_encounter_id, p_command_id, p_user_id, p_kind, p_hash);
  if v_replay is not null then
    return pg_catalog.jsonb_build_object('done', true, 'response', v_replay);
  end if;
  if not (v_e.status = any (p_statuses)) then
    return pg_catalog.jsonb_build_object('done', true, 'response', app_private.fail('invalid_lifecycle'));
  end if;
  select projection into v_pub from public.encounter_projections
   where encounter_id = p_encounter_id and audience = 'public';
  if p_need_unlock then
    if coalesce((v_pub #>> '{features,collaborationUnlocked}')::boolean, false) is not true then
      return pg_catalog.jsonb_build_object('done', true, 'response', app_private.fail('collaboration_locked'));
    end if;
    if p_creature_public_id is not null and not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(v_pub -> 'creatures', '[]'::jsonb)) c
       where c ->> 'publicId' = p_creature_public_id
    ) then
      -- hidden, unrevealed and nonexistent targets are indistinguishable
      return pg_catalog.jsonb_build_object('done', true, 'response', app_private.fail('target_not_found'));
    end if;
  end if;
  if p_need_suggestions and coalesce((v_pub #>> '{features,suggestionsEnabled}')::boolean, false) is not true then
    return pg_catalog.jsonb_build_object('done', true, 'response', app_private.fail('feature_disabled'));
  end if;
  return pg_catalog.jsonb_build_object('done', false, 'participant_id', v_pid,
                                       'round', coalesce((v_pub ->> 'round')::integer, 0));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- create_encounter: owner starts a lobby from server-built initial state.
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
begin
  if not exists (select 1 from public.app_owner o where o.user_id = p_owner_id) then
    return app_private.fail('forbidden');
  end if;
  if p_state is null or p_state ->> 'status' is distinct from 'lobby'
     or (p_state ->> 'round')::integer is distinct from 0 then
    return app_private.fail('invalid_lifecycle');
  end if;
  v_id := (p_state ->> 'encounterId')::uuid;
  if p_participants is null or pg_catalog.jsonb_typeof(p_participants) <> 'array'
     or pg_catalog.jsonb_array_length(p_participants) <> pg_catalog.jsonb_array_length(p_state -> 'participants') then
    return app_private.fail('invalid_command');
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
  return pg_catalog.jsonb_build_object('ok', true, 'encounterId', v_id, 'version', 1);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- commit_encounter_command: the atomic CAS commit.
--   state + status + projections + receipt + version bump in ONE transaction.
--   * Never accepts a client state: p_new_state comes from the server's pure reducer.
--   * Idempotent per (encounter, command id); reuse with other payload/actor is rejected.
--   * Stale turn-occurrence intent is recorded as a durable no-op (no state change).
-- ---------------------------------------------------------------------------------------------
create or replace function public.commit_encounter_command(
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
  p_result jsonb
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

  -- Idempotency / reuse.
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

  -- Stale advancing intent: a safe, durable no-op.
  if p_outcome = 'stale_noop' then
    if p_expected_turn_occurrence is null or v_current_occurrence is not distinct from p_expected_turn_occurrence::text then
      return app_private.fail('version_conflict', pg_catalog.jsonb_build_object('currentVersion', e.version));
    end if;
    insert into public.encounter_command_receipts
      (encounter_id, command_id, actor_id, actor_role, kind, payload_hash, outcome, resulting_version, result)
    values (p_encounter_id, p_command_id, p_actor_id, p_actor_role, p_kind, p_payload_hash, 'stale_noop', e.version, p_result);
    return pg_catalog.jsonb_build_object('ok', true, 'status', 'stale_noop', 'version', e.version);
  end if;

  -- CAS.
  if e.version <> p_expected_version then
    return app_private.fail('version_conflict', pg_catalog.jsonb_build_object('currentVersion', e.version));
  end if;
  -- Defence in depth: a version-matching state with a different occurrence means the reducer was
  -- handed the wrong guard; refuse instead of advancing a stale intent.
  if p_expected_turn_occurrence is not null and v_current_occurrence is distinct from p_expected_turn_occurrence::text then
    return app_private.fail('stale_turn_occurrence', pg_catalog.jsonb_build_object('currentVersion', e.version));
  end if;

  -- New state sanity (the reducer already validated; these catch server bugs).
  if p_new_state is null or p_new_status is null
     or (p_new_state ->> 'encounterId') is distinct from p_encounter_id::text
     or (p_new_state ->> 'status') is distinct from p_new_status
     or (p_new_state ->> 'schemaVersion') is distinct from '1' then
    return app_private.fail('invalid_command');
  end if;
  if not app_private.lifecycle_allowed(e.status, p_new_status) then
    return app_private.fail('invalid_lifecycle');
  end if;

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
      else e.expires_at end
  where id = p_encounter_id;

  perform app_private.upsert_projections(p_encounter_id, v_new_version, p_projections);

  insert into public.encounter_command_receipts
    (encounter_id, command_id, actor_id, actor_role, kind, payload_hash, outcome, resulting_version, result)
  values (p_encounter_id, p_command_id, p_actor_id, p_actor_role, p_kind, p_payload_hash, 'applied', v_new_version, p_result);

  return pg_catalog.jsonb_build_object('ok', true, 'status', 'applied', 'version', v_new_version,
                                       'result', coalesce(p_result, '{}'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Join: lookup + seat claim (anonymous players). Rate limited, hash-compared, bounded.
-- ---------------------------------------------------------------------------------------------
create or replace function app_private.join_rate_limited(p_user_id uuid, p_encounter_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select
    (select pg_catalog.count(*) from public.join_attempts a
      where a.user_id = p_user_id and not a.succeeded and a.attempted_at > pg_catalog.now() - interval '10 minutes') >= 10
    or (p_encounter_id is not null and
        (select pg_catalog.count(*) from public.join_attempts a
          where a.encounter_id = p_encounter_id and not a.succeeded and a.attempted_at > pg_catalog.now() - interval '10 minutes') >= 60);
$$;

create or replace function public.lookup_lobby(p_user_id uuid, p_code_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare e record;
begin
  if p_user_id is null or p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    return app_private.fail('invite_invalid');
  end if;
  if app_private.join_rate_limited(p_user_id, null) then
    return app_private.fail('rate_limited');
  end if;
  select id, name, status into e from public.encounters x
   where x.invite_code_hash = p_code_hash
     and (x.invite_expires_at is null or x.invite_expires_at > pg_catalog.now())
     and x.status in ('lobby', 'active', 'paused')
     and (x.expires_at is null or x.keep or x.expires_at > pg_catalog.now());
  if e.id is null then
    insert into public.join_attempts (user_id, encounter_id, succeeded) values (p_user_id, null, false);
    return app_private.fail('invite_invalid');
  end if;
  insert into public.join_attempts (user_id, encounter_id, succeeded) values (p_user_id, e.id, true);
  return pg_catalog.jsonb_build_object(
    'ok', true, 'encounterId', e.id, 'name', e.name, 'status', e.status,
    'seats', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'participantId', p.id, 'displayName', p.display_name, 'claimed', p.user_id is not null) order by p.display_name, p.id)
        from public.encounter_participants p where p.encounter_id = e.id), '[]'::jsonb));
end;
$$;

create or replace function public.claim_seat(p_user_id uuid, p_encounter_id uuid, p_code_hash text, p_participant_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  e record;
  v_held uuid;
  v_claimed uuid;
begin
  if p_user_id is null or p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    return app_private.fail('invite_invalid');
  end if;
  if app_private.join_rate_limited(p_user_id, p_encounter_id) then
    return app_private.fail('rate_limited');
  end if;

  select id, status into e from public.encounters x
   where x.id = p_encounter_id
     and x.invite_code_hash = p_code_hash
     and (x.invite_expires_at is null or x.invite_expires_at > pg_catalog.now())
     and x.status in ('lobby', 'active', 'paused')
     and (x.expires_at is null or x.keep or x.expires_at > pg_catalog.now());
  if e.id is null or not exists (
    select 1 from public.encounter_participants p where p.id = p_participant_id and p.encounter_id = p_encounter_id
  ) then
    insert into public.join_attempts (user_id, encounter_id, succeeded) values (p_user_id, p_encounter_id, false);
    return app_private.fail('invite_invalid');
  end if;

  -- Rejoin: the same user reclaiming their own seat is idempotent.
  select p.id into v_held from public.encounter_participants p
   where p.encounter_id = p_encounter_id and p.user_id = p_user_id;
  if v_held is not null then
    if v_held = p_participant_id then
      insert into public.join_attempts (user_id, encounter_id, succeeded) values (p_user_id, p_encounter_id, true);
      return pg_catalog.jsonb_build_object('ok', true, 'encounterId', p_encounter_id, 'participantId', p_participant_id);
    end if;
    insert into public.join_attempts (user_id, encounter_id, succeeded) values (p_user_id, p_encounter_id, false);
    return app_private.fail('seat_taken');
  end if;

  -- Atomic claim: only an unclaimed seat can be taken (uniqueness under concurrency).
  update public.encounter_participants
     set user_id = p_user_id, claimed_at = pg_catalog.now()
   where id = p_participant_id and encounter_id = p_encounter_id and user_id is null
  returning id into v_claimed;
  if v_claimed is null then
    insert into public.join_attempts (user_id, encounter_id, succeeded) values (p_user_id, p_encounter_id, false);
    return app_private.fail('seat_taken');
  end if;
  insert into public.join_attempts (user_id, encounter_id, succeeded) values (p_user_id, p_encounter_id, true);
  return pg_catalog.jsonb_build_object('ok', true, 'encounterId', p_encounter_id, 'participantId', p_participant_id);
end;
$$;

-- DM releases a seat (a released user loses all access immediately: RLS depends on the seat row).
create or replace function public.release_seat(p_owner_id uuid, p_encounter_id uuid, p_participant_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not exists (
    select 1 from public.encounters e join public.app_owner o on o.user_id = e.owner_id
     where e.id = p_encounter_id and e.owner_id = p_owner_id
  ) then
    return app_private.fail('forbidden');
  end if;
  update public.encounter_participants
     set user_id = null, claimed_at = null
   where id = p_participant_id and encounter_id = p_encounter_id
  returning id into v_id;
  if v_id is null then return app_private.fail('target_not_found'); end if;
  return pg_catalog.jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Collaboration writes (players). Attribution comes from the seat bound to p_user_id.
-- ---------------------------------------------------------------------------------------------
create or replace function public.collab_set_nickname(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text,
  p_creature_public_id text, p_nickname text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb; v_event uuid;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'nickname.set', p_payload_hash,
                                       array['active', 'paused'], true, p_creature_public_id, false);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  insert into public.creature_nickname_events (encounter_id, creature_public_id, participant_id, nickname)
  values (p_encounter_id, p_creature_public_id, (v_prep ->> 'participant_id')::uuid, p_nickname)
  returning id into v_event;
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'nickname.set', p_payload_hash,
                                    pg_catalog.jsonb_build_object('eventId', v_event));
end;
$$;

create or replace function public.collab_update_intel(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text,
  p_creature_public_id text, p_expected_rev integer, p_data jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb; v_pid uuid; v_rev integer; v_new integer;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'intel.update', p_payload_hash,
                                       array['active', 'paused'], true, p_creature_public_id, false);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  v_pid := (v_prep ->> 'participant_id')::uuid;
  select rev into v_rev from public.encounter_creature_intel
   where encounter_id = p_encounter_id and creature_public_id = p_creature_public_id for update;
  if not found then
    if p_expected_rev <> 0 then
      return app_private.fail('stale_revision', pg_catalog.jsonb_build_object('rev', 0));
    end if;
    v_new := 1;
    insert into public.encounter_creature_intel (encounter_id, creature_public_id, data, rev, updated_by)
    values (p_encounter_id, p_creature_public_id, p_data, v_new, v_pid);
  else
    if v_rev <> p_expected_rev then
      return app_private.fail('stale_revision', pg_catalog.jsonb_build_object('rev', v_rev));
    end if;
    v_new := v_rev + 1;
    update public.encounter_creature_intel
       set data = p_data, rev = v_new, updated_by = v_pid, updated_at = pg_catalog.now()
     where encounter_id = p_encounter_id and creature_public_id = p_creature_public_id;
  end if;
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'intel.update', p_payload_hash,
                                    pg_catalog.jsonb_build_object('rev', v_new));
end;
$$;

create or replace function public.collab_add_journal(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text,
  p_creature_public_id text, p_text text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb; v_entry uuid;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'journal.add', p_payload_hash,
                                       array['active', 'paused'], true, p_creature_public_id, false);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  insert into public.creature_journal_entries (encounter_id, creature_public_id, participant_id, text)
  values (p_encounter_id, p_creature_public_id, (v_prep ->> 'participant_id')::uuid, p_text)
  returning id into v_entry;
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'journal.add', p_payload_hash,
                                    pg_catalog.jsonb_build_object('entryId', v_entry));
end;
$$;

-- Private note: available in every live lifecycle state (no unlock needed; it holds no secrets).
create or replace function public.collab_save_note(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text, p_text text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'notes.save', p_payload_hash,
                                       array['lobby', 'active', 'paused', 'completed'], false, null, false);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  insert into public.encounter_private_notes (encounter_id, participant_id, note, updated_at)
  values (p_encounter_id, (v_prep ->> 'participant_id')::uuid, p_text, pg_catalog.now())
  on conflict (encounter_id, participant_id) do update set note = excluded.note, updated_at = excluded.updated_at;
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'notes.save', p_payload_hash, null);
end;
$$;

create or replace function public.collab_upsert_suggestion(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text,
  p_recipient_participant_id uuid, p_target_round integer, p_text text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb; v_sender uuid; v_id uuid; v_opt_out boolean;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'suggestion.upsert', p_payload_hash,
                                       array['active'], true, null, true);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  v_sender := (v_prep ->> 'participant_id')::uuid;
  select suggestions_opt_out into v_opt_out from public.encounter_participants
   where id = p_recipient_participant_id and encounter_id = p_encounter_id;
  -- unknown recipient, self, or opted-out recipient are all reported identically
  if not found or v_opt_out or p_recipient_participant_id = v_sender or p_target_round < (v_prep ->> 'round')::integer then
    return app_private.fail('target_not_found');
  end if;
  insert into public.encounter_turn_suggestions (encounter_id, sender_participant_id, recipient_participant_id, target_round, text)
  values (p_encounter_id, v_sender, p_recipient_participant_id, p_target_round, p_text)
  on conflict (encounter_id, sender_participant_id, recipient_participant_id, target_round)
  do update set text = excluded.text, updated_at = pg_catalog.now()
     where public.encounter_turn_suggestions.status = 'pending'
  returning id into v_id;
  if v_id is null then
    return app_private.fail('invalid_lifecycle'); -- already delivered/dismissed: no longer editable
  end if;
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'suggestion.upsert', p_payload_hash,
                                    pg_catalog.jsonb_build_object('suggestionId', v_id));
end;
$$;

create or replace function public.collab_dismiss_suggestion(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text, p_suggestion_id uuid
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb; v_id uuid;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'suggestion.dismiss', p_payload_hash,
                                       array['active'], false, null, false);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  update public.encounter_turn_suggestions
     set status = 'dismissed', updated_at = pg_catalog.now()
   where id = p_suggestion_id and encounter_id = p_encounter_id
     and recipient_participant_id = (v_prep ->> 'participant_id')::uuid
  returning id into v_id;
  if v_id is null then return app_private.fail('target_not_found'); end if;
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'suggestion.dismiss', p_payload_hash, null);
end;
$$;

create or replace function public.collab_dismiss_all_suggestions(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'suggestion.dismiss_all', p_payload_hash,
                                       array['active'], false, null, false);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  update public.encounter_turn_suggestions
     set status = 'dismissed', updated_at = pg_catalog.now()
   where encounter_id = p_encounter_id and recipient_participant_id = (v_prep ->> 'participant_id')::uuid
     and status in ('pending', 'delivered');
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'suggestion.dismiss_all', p_payload_hash, null);
end;
$$;

create or replace function public.collab_set_suggestions_opt_out(
  p_user_id uuid, p_encounter_id uuid, p_command_id uuid, p_payload_hash text, p_opt_out boolean
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prep jsonb;
begin
  v_prep := app_private.collab_prepare(p_user_id, p_encounter_id, p_command_id, 'suggestions.set_opt_out', p_payload_hash,
                                       array['lobby', 'active', 'paused'], false, null, false);
  if (v_prep ->> 'done')::boolean then return v_prep -> 'response'; end if;
  update public.encounter_participants set suggestions_opt_out = p_opt_out
   where id = (v_prep ->> 'participant_id')::uuid;
  return app_private.row_cmd_record(p_encounter_id, p_command_id, p_user_id, 'player', 'suggestions.set_opt_out', p_payload_hash, null);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Retention hooks
-- ---------------------------------------------------------------------------------------------
create or replace function public.set_encounter_keep(p_owner_id uuid, p_encounter_id uuid, p_keep boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare e record;
begin
  select * into e from public.encounters x where x.id = p_encounter_id and x.owner_id = p_owner_id for update;
  if not found then return app_private.fail('target_not_found'); end if;
  if e.status <> 'completed' then return app_private.fail('invalid_lifecycle'); end if;
  update public.encounters set
    keep = p_keep,
    -- un-keeping restarts a fresh grace period so nothing vanishes the instant the flag flips
    expires_at = case when p_keep then e.expires_at
                      else greatest(coalesce(e.completed_at, pg_catalog.now()) + interval '7 days', pg_catalog.now() + interval '1 day') end
  where id = p_encounter_id;
  return pg_catalog.jsonb_build_object('ok', true);
end;
$$;

create or replace function public.delete_encounter(p_owner_id uuid, p_encounter_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare e record;
begin
  select * into e from public.encounters x where x.id = p_encounter_id and x.owner_id = p_owner_id for update;
  if not found then return app_private.fail('target_not_found'); end if;
  if e.status not in ('lobby', 'completed', 'abandoned') then
    return app_private.fail('invalid_lifecycle'); -- active/paused runs must be ended or abandoned first
  end if;
  delete from public.encounters where id = p_encounter_id; -- cascades temp data only
  return pg_catalog.jsonb_build_object('ok', true);
end;
$$;

-- Removes ONLY expired, un-kept completed/abandoned runs (cascading their temporary data).
-- Never touches lobby/active/paused runs, the library, roster, settings or prepared encounters.
create or replace function public.sweep_expired_encounters(p_now timestamptz default pg_catalog.now())
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  with gone as (
    delete from public.encounters e
     where e.status in ('completed', 'abandoned') and not e.keep
       and e.expires_at is not null and e.expires_at <= p_now
    returning 1
  ) select pg_catalog.count(*) into v_count from gone;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- EXECUTE: server credential only.
-- ---------------------------------------------------------------------------------------------
revoke all on all functions in schema app_private from public, anon;
grant execute on function app_private.is_owner() to authenticated, service_role;
grant execute on function app_private.encounter_readable(uuid) to authenticated, service_role;
grant execute on function app_private.owns_encounter(uuid) to authenticated, service_role;
grant execute on function app_private.my_participant(uuid) to authenticated, service_role;
revoke execute on function app_private.fail(text, jsonb) from authenticated;
revoke execute on function app_private.lifecycle_allowed(text, text) from authenticated;
revoke execute on function app_private.projection_has_forbidden_keys(jsonb) from authenticated;
revoke execute on function app_private.validate_projections(uuid, bigint, jsonb) from authenticated;
revoke execute on function app_private.upsert_projections(uuid, bigint, jsonb) from authenticated;
revoke execute on function app_private.row_cmd_replay(uuid, uuid, uuid, text, text) from authenticated;
revoke execute on function app_private.row_cmd_record(uuid, uuid, uuid, text, text, text, jsonb) from authenticated;
revoke execute on function app_private.collab_prepare(uuid, uuid, uuid, text, text, text[], boolean, text, boolean) from authenticated;
revoke execute on function app_private.join_rate_limited(uuid, uuid) from authenticated;

revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function public.create_encounter(uuid, uuid, jsonb, jsonb, text, timestamptz, jsonb) to service_role;
grant execute on function public.commit_encounter_command(uuid, uuid, uuid, text, text, text, bigint, uuid, text, jsonb, text, jsonb, jsonb) to service_role;
grant execute on function public.lookup_lobby(uuid, text) to service_role;
grant execute on function public.claim_seat(uuid, uuid, text, uuid) to service_role;
grant execute on function public.release_seat(uuid, uuid, uuid) to service_role;
grant execute on function public.collab_set_nickname(uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.collab_update_intel(uuid, uuid, uuid, text, text, integer, jsonb) to service_role;
grant execute on function public.collab_add_journal(uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.collab_save_note(uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.collab_upsert_suggestion(uuid, uuid, uuid, text, uuid, integer, text) to service_role;
grant execute on function public.collab_dismiss_suggestion(uuid, uuid, uuid, text, uuid) to service_role;
grant execute on function public.collab_dismiss_all_suggestions(uuid, uuid, uuid, text) to service_role;
grant execute on function public.collab_set_suggestions_opt_out(uuid, uuid, uuid, text, boolean) to service_role;
grant execute on function public.set_encounter_keep(uuid, uuid, boolean) to service_role;
grant execute on function public.delete_encounter(uuid, uuid) to service_role;
grant execute on function public.sweep_expired_encounters(timestamptz) to service_role;

-- ---------------------------------------------------------------------------------------------
-- Optional daily sweep. Runs only if the owner has ALREADY enabled pg_cron; otherwise the lazy
-- expiry in RLS plus a manual/server-triggered sweep applies. Enabling an extension is an
-- account-level action that this migration never performs.
-- ---------------------------------------------------------------------------------------------
do $cron$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rollinit-sweep-expired', '17 3 * * *', 'select public.sweep_expired_encounters()');
  end if;
end
$cron$;
