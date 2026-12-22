-- Rollinit Phase 0 foundation: restrictive grants + RLS.
--
-- Security model
--   * `anon` has NO access to anything (anonymous sign-in users are role `authenticated`).
--   * `authenticated` has SELECT only, filtered by RLS, on a short allowlist of tables.
--     It has NO INSERT/UPDATE/DELETE anywhere and NO EXECUTE on any function except the two
--     read-only policy helpers. Every write goes through a trusted server using service_role
--     RPCs (see 20261222150200_functions.sql). service_role bypasses RLS, so those functions
--     re-validate everything themselves.
--   * Players can read: the public projection, their own seat projection, shared collaboration
--     rows of an encounter they hold a seat in, their OWN private note, and suggestions they
--     sent/received. Never: encounters.state, creatures, receipts, other seats, other notes.
--   * The owner (DM) can read their preparation data and live encounters, but NOT players'
--     private notes.
--   * Expired completed encounters are unreadable even if the cleanup job is delayed.

-- ---------------------------------------------------------------------------------------------
-- Hardening: nothing is public by default
-- ---------------------------------------------------------------------------------------------
revoke all on schema public from public;
grant usage on schema public to anon, authenticated, service_role;
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

-- Future objects created by later migrations are also closed by default.
alter default privileges in schema public revoke all on tables from public, anon, authenticated;
alter default privileges in schema public revoke all on sequences from public, anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;
-- PostgreSQL grants EXECUTE on new functions to PUBLIC by default; that default is only removed by
-- the non-schema-scoped form (applies to functions later created by the migration role).
alter default privileges revoke execute on functions from public;

revoke all on schema app_private from public;
grant usage on schema app_private to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Policy helpers (SECURITY DEFINER so they can read tables the caller cannot).
-- They only return booleans/uuids about the *caller's own* identity.
-- ---------------------------------------------------------------------------------------------
create or replace function app_private.is_owner()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.app_owner o where o.user_id = (select auth.uid()));
$$;

-- An encounter run is readable unless it is an expired, un-kept completed/abandoned run.
create or replace function app_private.encounter_readable(p_encounter_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.encounters e
    where e.id = p_encounter_id
      and (e.expires_at is null or e.keep or e.expires_at > pg_catalog.now())
  );
$$;

create or replace function app_private.owns_encounter(p_encounter_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app_private.is_owner()
     and exists (
       select 1 from public.encounters e
       where e.id = p_encounter_id and e.owner_id = (select auth.uid())
     )
     and app_private.encounter_readable(p_encounter_id);
$$;

-- The participant (seat) id held by the caller in this encounter, or null.
create or replace function app_private.my_participant(p_encounter_id uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select p.id from public.encounter_participants p
  where p.encounter_id = p_encounter_id
    and p.user_id = (select auth.uid())
    and app_private.encounter_readable(p_encounter_id)
    and exists (
      select 1 from public.encounters e
      where e.id = p_encounter_id and e.status <> 'abandoned'
    );
$$;

revoke all on function app_private.is_owner() from public;
revoke all on function app_private.encounter_readable(uuid) from public;
revoke all on function app_private.owns_encounter(uuid) from public;
revoke all on function app_private.my_participant(uuid) from public;
grant execute on function app_private.is_owner() to authenticated, service_role;
grant execute on function app_private.encounter_readable(uuid) to authenticated, service_role;
grant execute on function app_private.owns_encounter(uuid) to authenticated, service_role;
grant execute on function app_private.my_participant(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------
alter table public.app_owner enable row level security;
alter table public.app_settings enable row level security;
alter table public.creatures enable row level security;
alter table public.party_characters enable row level security;
alter table public.prepared_encounters enable row level security;
alter table public.encounters enable row level security;
alter table public.encounter_participants enable row level security;
alter table public.encounter_projections enable row level security;
alter table public.encounter_command_receipts enable row level security;
alter table public.encounter_creature_intel enable row level security;
alter table public.creature_journal_entries enable row level security;
alter table public.creature_nickname_events enable row level security;
alter table public.encounter_private_notes enable row level security;
alter table public.encounter_turn_suggestions enable row level security;
alter table public.join_attempts enable row level security; -- no policies: deny all

-- Owner-only preparation data (writes are server-mediated so JSON is always validated).
create policy app_owner_self_read on public.app_owner
  for select to authenticated using (user_id = (select auth.uid()));

create policy app_settings_owner_read on public.app_settings
  for select to authenticated using (owner_id = (select auth.uid()) and app_private.is_owner());
create policy creatures_owner_read on public.creatures
  for select to authenticated using (owner_id = (select auth.uid()) and app_private.is_owner());
create policy party_characters_owner_read on public.party_characters
  for select to authenticated using (owner_id = (select auth.uid()) and app_private.is_owner());
create policy prepared_encounters_owner_read on public.prepared_encounters
  for select to authenticated using (owner_id = (select auth.uid()) and app_private.is_owner());

-- Live runs: owner only (state is private). Players have NO policy here.
create policy encounters_owner_read on public.encounters
  for select to authenticated using (app_private.owns_encounter(id));

create policy participants_owner_read on public.encounter_participants
  for select to authenticated using (app_private.owns_encounter(encounter_id));

-- Projections: public document for members, seat document for that seat only, owner for debugging.
create policy projections_member_read on public.encounter_projections
  for select to authenticated using (
    app_private.owns_encounter(encounter_id)
    or (audience = 'public' and app_private.my_participant(encounter_id) is not null)
    or (audience = app_private.my_participant(encounter_id)::text)
  );

create policy receipts_owner_read on public.encounter_command_receipts
  for select to authenticated using (app_private.owns_encounter(encounter_id));

-- Shared collaboration data: readable by members of the encounter and (intentionally) the owner.
create policy intel_member_read on public.encounter_creature_intel
  for select to authenticated using (
    app_private.my_participant(encounter_id) is not null or app_private.owns_encounter(encounter_id)
  );
create policy journal_member_read on public.creature_journal_entries
  for select to authenticated using (
    app_private.my_participant(encounter_id) is not null or app_private.owns_encounter(encounter_id)
  );
create policy nicknames_member_read on public.creature_nickname_events
  for select to authenticated using (
    app_private.my_participant(encounter_id) is not null or app_private.owns_encounter(encounter_id)
  );

-- Private notes: ONLY the owning seat. Not the DM, not other players.
create policy notes_own_read on public.encounter_private_notes
  for select to authenticated using (participant_id = app_private.my_participant(encounter_id));

-- Suggestions: only the sender and the recipient.
create policy suggestions_party_read on public.encounter_turn_suggestions
  for select to authenticated using (
    app_private.my_participant(encounter_id) in (sender_participant_id, recipient_participant_id)
  );

-- ---------------------------------------------------------------------------------------------
-- Table grants: SELECT only, minimal columns where a column is sensitive.
-- ---------------------------------------------------------------------------------------------
grant select on public.app_owner to authenticated;
grant select on public.app_settings to authenticated;
grant select on public.creatures to authenticated;
grant select on public.party_characters to authenticated;
grant select on public.prepared_encounters to authenticated;
-- encounters: everything except the join code hash.
grant select (id, owner_id, prepared_encounter_id, name, status, version, state, invite_expires_at,
              created_at, started_at, completed_at, expires_at, keep)
  on public.encounters to authenticated;
-- participants: owner view of seats (user ids are visible only to the owner via RLS).
grant select on public.encounter_participants to authenticated;
grant select on public.encounter_projections to authenticated;
grant select on public.encounter_command_receipts to authenticated;
grant select on public.encounter_creature_intel to authenticated;
grant select on public.creature_journal_entries to authenticated;
grant select on public.creature_nickname_events to authenticated;
grant select on public.encounter_private_notes to authenticated;
grant select on public.encounter_turn_suggestions to authenticated;
-- join_attempts: no grant to anon/authenticated at all.

-- Server credential: full table access (also bypasses RLS in Supabase). Browser bundles never hold it.
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
