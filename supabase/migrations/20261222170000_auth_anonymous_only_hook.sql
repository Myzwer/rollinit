-- Phase 2B hosted Auth guard: allow Supabase anonymous player sessions while blocking
-- self-service permanent account sign-ups.
--
-- Supabase GoTrue's global `disable_signup` setting ("Allow new users to sign up = OFF") blocks
-- `POST /auth/v1/signup` for BOTH email sign-ups and `signInAnonymously()`. Keeping `enable_signup`
-- ON alongside this `Before user created` Postgres Auth Hook rejects every non-anonymous sign-up
-- before an `auth.users` row is created while allowing anonymous guest sessions for `/join`.

create or replace function public.hook_allow_anonymous_signups_only(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if coalesce((event->'user'->>'is_anonymous')::boolean, false) is not true then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Account registration is disabled.'
      )
    );
  end if;
  return '{}'::jsonb;
end;
$$;

revoke all on function public.hook_allow_anonymous_signups_only(jsonb) from public, anon, authenticated, service_role;

do $auth_hook_grant$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.hook_allow_anonymous_signups_only(jsonb) to supabase_auth_admin;
  end if;
end
$auth_hook_grant$;
