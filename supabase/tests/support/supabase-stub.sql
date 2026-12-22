-- TEST-ONLY bootstrap that emulates the parts of a Supabase project our migrations rely on:
--   roles anon / authenticated / service_role, the auth schema (users, uid(), role(), jwt()).
-- Real Supabase already provides all of this; this file is never a migration and never applied
-- to a hosted project. JWT claims are supplied per transaction via set_config('request.jwt.claims').

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
-- Supabase's default privileges grant broad access on new objects; emulate that so that the
-- migrations' revocations are what actually closes the doors (not an empty default).
grant anon, authenticated, service_role to postgres;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  is_anonymous boolean not null default false,
  created_at timestamptz not null default now()
);

create function auth.jwt() returns jsonb
  language sql stable
  as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
create function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text
  language sql stable
  as $$ select auth.jwt() ->> 'role' $$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role(), auth.jwt() to anon, authenticated, service_role;

-- Emulate Supabase's permissive default privileges in public (the migrations must close them).
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
