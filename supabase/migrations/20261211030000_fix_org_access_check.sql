-- Security fix: organisation access checks used current_user.
--
-- Inside a SECURITY DEFINER function current_user is the function owner (postgres), so
-- `current_user in ('postgres', 'supabase_admin')` was always true. can_access_org therefore
-- returned true for every organisation and every caller, including anon. Row-level policies and
-- the asset RPCs trusted it, so signed-in users (and anon for some RPCs) could read and change
-- other organisations' governance data.
--
-- Fix: the admin and scheduled-job bypass now needs no JWT (auth.uid() is null) and a postgres
-- login role (session_user, which security definer does not change). PostgREST callers log in
-- as authenticator, so signed-in users and anon callers always go through membership checks.
-- The SQL editor and pg_cron jobs keep working.

create or replace function public.can_access_org(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_org_id is not null
    and (
      public.is_org_member(p_org_id)
      or public.is_mla_admin()
      or coalesce(auth.role(), '') = 'service_role'
      or (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))
    );
$$;

-- Patch every other public function that still has the current_user check.
-- Each body is read from the live definition, the one predicate is swapped, and it is re-created.
do $$
declare
  r record;
  v_def text;
  v_new text;
  v_target constant text := 'current_user in (''postgres'', ''supabase_admin'')';
  v_replacement constant text := '(auth.uid() is null and session_user in (''postgres'', ''supabase_admin''))';
begin
  for r in
    select p.oid, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosrc like '%current_user in%'
  loop
    v_def := pg_get_functiondef(r.oid);
    if position(v_target in v_def) = 0 then
      raise exception 'Expected admin check not found in %', r.proname;
    end if;
    v_new := replace(v_def, v_target, v_replacement);
    execute v_new;
  end loop;
end;
$$;

-- Nothing in public may keep the broken check.
do $$
begin
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosrc like '%current_user in%'
  ) then
    raise exception 'A public function still uses the current_user admin check';
  end if;
end;
$$;

-- Anon must not call the asset RPCs. Signed-in members keep execute.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'apply_asset_applicability',
        'asset_applicability_diff',
        'asset_applicable_requirements',
        'asset_audit_log',
        'asset_required_controls',
        'infer_asset_scoping_facts',
        'set_asset_scoping_facts',
        'run_control_tests',
        'set_control_status_mode'
      )
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig);
  end loop;
end;
$$;
