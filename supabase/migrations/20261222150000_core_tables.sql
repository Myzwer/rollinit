-- Rollinit Phase 0 foundation: core tables.
-- Portable Postgres 17 / Supabase-compatible. Depends only on auth.users(id) and auth.uid().
-- NEVER apply to a hosted project without explicit owner approval and review.
--
-- Data model (see docs/CONTRACTS.md):
--   persistent preparation   : app_owner, app_settings, creatures, party_characters, prepared_encounters
--   live encounter run       : encounters (+ encounter_participants, encounter_projections, encounter_command_receipts)
--   collaborative (temporary): encounter_creature_intel, creature_journal_entries, creature_nickname_events,
--                              encounter_private_notes, encounter_turn_suggestions
--   guard rails              : join_attempts (rate limiting)

create schema if not exists app_private;

-- ---------------------------------------------------------------------------------------------
-- Owner (single-owner personal app). Seeded manually, once, by the owner (never by a migration).
-- ---------------------------------------------------------------------------------------------
create table public.app_owner (
  user_id uuid primary key references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);
-- At most one owner row, ever.
create unique index app_owner_singleton on public.app_owner ((true));

-- ---------------------------------------------------------------------------------------------
-- Persistent preparation data (owner only, never age-expires)
-- ---------------------------------------------------------------------------------------------
create table public.app_settings (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz not null default now()
);

create table public.creatures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  schema_version integer not null check (schema_version >= 1),
  definition jsonb not null check (jsonb_typeof(definition) = 'object' and pg_column_size(definition) < 400000),
  private_source_text text check (char_length(private_source_text) <= 60000),
  -- Soft delete: prepared/live snapshots stay valid and referenceable.
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index creatures_owner_name_idx on public.creatures (owner_id, lower(name)) where deleted_at is null;

create table public.party_characters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  character_name text not null check (char_length(character_name) between 1 and 120),
  player_name text check (char_length(player_name) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.prepared_encounters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  schema_version integer not null check (schema_version >= 1),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 1500000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Live encounter runs
-- ---------------------------------------------------------------------------------------------
create table public.encounters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  prepared_encounter_id uuid references public.prepared_encounters (id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  status text not null check (status in ('lobby', 'active', 'paused', 'completed', 'abandoned')),
  -- Optimistic-concurrency counter. The single source of truth for versions.
  version bigint not null default 1 check (version >= 1),
  -- PRIVATE authoritative mechanical state (src/schemas/live-state.ts). Never sent to players.
  state jsonb not null check (jsonb_typeof(state) = 'object' and pg_column_size(state) < 1500000),
  -- Hash of the high-entropy join code. The plaintext code is shown to the DM once and never stored.
  invite_code_hash text check (invite_code_hash ~ '^[0-9a-f]{64}$'),
  invite_expires_at timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  -- completed/abandoned runs expire 7 days after completion unless `keep`. Never set for lobby/active/paused.
  expires_at timestamptz,
  keep boolean not null default false,
  check (state ->> 'status' = status),
  check (expires_at is null or status in ('completed', 'abandoned'))
);
create index encounters_owner_status_idx on public.encounters (owner_id, status);
create index encounters_expiry_idx on public.encounters (expires_at) where expires_at is not null;
create unique index encounters_invite_hash_idx on public.encounters (invite_code_hash) where invite_code_hash is not null;

create table public.encounter_participants (
  id uuid primary key default gen_random_uuid(),
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  kind text not null check (kind in ('pc', 'temp_pc')),
  display_name text not null check (char_length(display_name) between 1 and 120),
  party_character_id uuid,
  -- Seat claim: the anonymous (or any) authenticated user that holds this seat. Never projected.
  user_id uuid references auth.users (id) on delete set null,
  claimed_at timestamptz,
  suggestions_opt_out boolean not null default false,
  check ((user_id is null) = (claimed_at is null))
);
create index encounter_participants_encounter_idx on public.encounter_participants (encounter_id);
-- A user holds at most one seat per encounter.
create unique index encounter_participants_user_uniq on public.encounter_participants (encounter_id, user_id)
  where user_id is not null;
-- Composite key so collaboration rows can prove participant/encounter agreement.
create unique index encounter_participants_enc_id_uniq on public.encounter_participants (encounter_id, id);

-- Sanitized, allowlisted player-visible documents. audience = 'public' or a participant uuid.
create table public.encounter_projections (
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  audience text not null check (
    audience = 'public'
    or audience ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  version bigint not null check (version >= 1),
  projection jsonb not null check (jsonb_typeof(projection) = 'object' and pg_column_size(projection) < 200000),
  updated_at timestamptz not null default now(),
  primary key (encounter_id, audience)
);

-- Durable idempotency + audit, unique per encounter+command (NOT a rolling cache).
create table public.encounter_command_receipts (
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  command_id uuid not null,
  actor_id uuid not null,
  actor_role text not null check (actor_role in ('dm', 'player', 'system')),
  kind text not null check (char_length(kind) between 1 and 64),
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in ('applied', 'stale_noop')),
  resulting_version bigint not null check (resulting_version >= 0),
  result jsonb,
  created_at timestamptz not null default now(),
  primary key (encounter_id, command_id)
);

-- ---------------------------------------------------------------------------------------------
-- Collaborative player data (temporary: cascades with the encounter)
-- ---------------------------------------------------------------------------------------------
create table public.encounter_creature_intel (
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  creature_public_id text not null check (creature_public_id ~ '^[A-Za-z0-9_-]{12,32}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 8000),
  rev integer not null default 0 check (rev >= 0),
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (encounter_id, creature_public_id),
  foreign key (encounter_id, updated_by) references public.encounter_participants (encounter_id, id) on delete cascade
);

create table public.creature_journal_entries (
  id uuid primary key default gen_random_uuid(),
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  creature_public_id text not null check (creature_public_id ~ '^[A-Za-z0-9_-]{12,32}$'),
  participant_id uuid not null,
  text text not null check (char_length(text) between 1 and 500),
  created_at timestamptz not null default now(),
  foreign key (encounter_id, participant_id) references public.encounter_participants (encounter_id, id) on delete cascade
);
create index creature_journal_entries_idx on public.creature_journal_entries (encounter_id, creature_public_id, created_at);

create table public.creature_nickname_events (
  id uuid primary key default gen_random_uuid(),
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  creature_public_id text not null check (creature_public_id ~ '^[A-Za-z0-9_-]{12,32}$'),
  participant_id uuid not null,
  nickname text not null check (char_length(nickname) between 1 and 40),
  created_at timestamptz not null default now(),
  foreign key (encounter_id, participant_id) references public.encounter_participants (encounter_id, id) on delete cascade
);
create index creature_nickname_events_idx on public.creature_nickname_events (encounter_id, creature_public_id, created_at);

create table public.encounter_private_notes (
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  participant_id uuid not null,
  note text not null check (char_length(note) <= 8000),
  updated_at timestamptz not null default now(),
  primary key (encounter_id, participant_id),
  foreign key (encounter_id, participant_id) references public.encounter_participants (encounter_id, id) on delete cascade
);

create table public.encounter_turn_suggestions (
  id uuid primary key default gen_random_uuid(),
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  sender_participant_id uuid not null,
  recipient_participant_id uuid not null,
  -- Round containing the recipient's upcoming turn (computed server-side).
  target_round integer not null check (target_round >= 1),
  text text not null check (char_length(text) between 1 and 280),
  status text not null default 'pending' check (status in ('pending', 'delivered', 'dismissed', 'expired')),
  updated_at timestamptz not null default now(),
  check (sender_participant_id <> recipient_participant_id),
  -- one editable suggestion per sender/recipient/upcoming turn
  unique (encounter_id, sender_participant_id, recipient_participant_id, target_round),
  foreign key (encounter_id, sender_participant_id) references public.encounter_participants (encounter_id, id) on delete cascade,
  foreign key (encounter_id, recipient_participant_id) references public.encounter_participants (encounter_id, id) on delete cascade
);

-- ---------------------------------------------------------------------------------------------
-- Join rate limiting (service-side only; no policies, no grants)
-- ---------------------------------------------------------------------------------------------
create table public.join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  encounter_id uuid,
  succeeded boolean not null,
  attempted_at timestamptz not null default now()
);
create index join_attempts_user_idx on public.join_attempts (user_id, attempted_at desc);
create index join_attempts_encounter_idx on public.join_attempts (encounter_id, attempted_at desc);
