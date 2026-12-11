-- Phase 5f-1: demo organisations and simulated traffic stay out of evidence.
--
--   1. organisations.is_demo marks a RegAnchor demo organisation. Only RegAnchor operations
--      (service role, or SQL as postgres / pg_cron) can set or clear it. A client must not be able
--      to mark its own organisation as demo, because simulated traffic is excluded from tests.
--   2. Every gateway request recorded for a demo organisation is stored as environment = 'simulated'.
--      The database sets it from the organisation, so a gateway caller cannot choose it.
--   3. run_control_tests ignores simulated requests and inventory for demo organisations, and
--      evaluation runs for demo organisations are not evidence. Real organisations are unchanged
--      apart from the admin check fixed in 20261211030000.

alter table public.organisations
  add column if not exists is_demo boolean not null default false;

-- Plain invoker function: session_user and auth.uid() must reflect the caller, not the owner.
create or replace function public.fn_organisations_demo_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (tg_op = 'INSERT' and new.is_demo)
     or (tg_op = 'UPDATE' and new.is_demo is distinct from old.is_demo) then
    if not (
      coalesce(auth.role(), '') = 'service_role'
      or (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))
    ) then
      raise exception 'Only RegAnchor operations can change demo status';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_organisations_demo_guard on public.organisations;
create trigger trg_organisations_demo_guard
  before insert or update on public.organisations
  for each row execute function public.fn_organisations_demo_guard();

create or replace function public.fn_gateway_event_demo_environment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.organisations o where o.id = new.org_id and o.is_demo) then
    new.environment := 'simulated';
  end if;
  return new;
end;
$$;

drop trigger if exists gateway_request_events_demo_environment on public.gateway_request_events;
create trigger gateway_request_events_demo_environment
  before insert on public.gateway_request_events
  for each row execute function public.fn_gateway_event_demo_environment();

create or replace function public.run_control_tests(
  p_org_id uuid default null,
  p_system_id uuid default null,
  p_source text default 'manual'
)
returns table (
  control_assignment_id uuid,
  test_key text,
  status text,
  summary text,
  checked_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_service boolean;
  v_source text;
  v_triggered_by uuid;
  v_now timestamptz := now();
  v_window interval := interval '30 days';
  v_rec record;
  v_status text;
  v_summary text;
  v_details jsonb;
  v_fresh_until timestamptz;
  v_demo boolean;
  -- Control 2 vars
  v_events_30d integer;
  v_unlinked_events_30d integer;
  v_active_agents_30d integer;
  v_simulated_events_30d integer;
  v_inv_30d integer;
  v_unlinked_inv_30d integer;
  v_last_seen timestamptz;
  -- Control 9 vars
  v_eval record;
begin
  v_is_service := (
    coalesce(auth.role(), '') = 'service_role'
    or (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))
  );

  if not v_is_service then
    if p_org_id is null or not public.can_access_org(p_org_id) then
      raise exception 'Not authorised to run control tests for this organisation';
    end if;
    v_source := 'manual';
    v_triggered_by := auth.uid();
  else
    v_source := case when p_source in ('scheduled', 'manual') then p_source else 'scheduled' end;
    v_triggered_by := null;
  end if;

  -- 1. Control 2: AI System Inventory (org-level assignments)
  for v_rec in
    select ca.id as assignment_id, ca.org_id, ca.system_id
    from public.control_assignments ca
    join public.governance_controls gc on gc.id = ca.control_id
    where gc.control_number = 2
      and (p_org_id is null or ca.org_id = p_org_id)
  loop
    select coalesce(o.is_demo, false) into v_demo
    from public.organisations o
    where o.id = v_rec.org_id;

    -- Counted for transparency in the result. Simulated requests are never evidence.
    select count(*)::integer
    into v_simulated_events_30d
    from public.gateway_request_events e
    where e.org_id = v_rec.org_id
      and e.created_at >= v_now - v_window
      and coalesce(e.is_check, false) = false
      and e.environment = 'simulated';

    select
      count(*)::integer,
      (count(*) filter (
        where e.asset_id is null
           or not exists (select 1 from public.ai_systems s where s.id = e.asset_id and s.org_id = v_rec.org_id)
      ))::integer,
      count(distinct e.asset_id) filter (where e.asset_id is not null)::integer
    into v_events_30d, v_unlinked_events_30d, v_active_agents_30d
    from public.gateway_request_events e
    where e.org_id = v_rec.org_id
      and e.created_at >= v_now - v_window
      and coalesce(e.is_check, false) = false
      and e.environment <> 'simulated';

    select
      count(*)::integer,
      (count(*) filter (
        where not exists (select 1 from public.ai_systems s where s.id = gi.asset_id and s.org_id = v_rec.org_id)
      ))::integer
    into v_inv_30d, v_unlinked_inv_30d
    from public.gateway_inventory gi
    where gi.org_id = v_rec.org_id
      and gi.last_seen_at >= v_now - v_window
      and not v_demo;

    select greatest(
      (select max(e.created_at) from public.gateway_request_events e
        where e.org_id = v_rec.org_id and coalesce(e.is_check, false) = false and e.environment <> 'simulated'),
      (select max(gi.last_seen_at) from public.gateway_inventory gi
        where gi.org_id = v_rec.org_id and not v_demo)
    ) into v_last_seen;

    v_fresh_until := v_now + interval '7 days';

    if v_demo then
      v_status := 'inconclusive';
      v_summary := format(
        'Demo organisation. Simulated traffic (%s request(s) in the last 30 days) is not evidence, so this test stays inconclusive.',
        v_simulated_events_30d
      );
    elsif v_events_30d = 0 and v_inv_30d = 0 then
      v_status := 'inconclusive';
      if v_last_seen is not null then
        v_summary := format(
          'No gateway traffic in the last 30 days (last seen %s). Route agent traffic through the gateway to test inventory coverage.',
          to_char(v_last_seen at time zone 'UTC', 'DD Mon YYYY')
        );
      else
        v_summary := 'No gateway traffic recorded. Connect an asset through the gateway to test inventory coverage.';
      end if;
    elsif v_unlinked_events_30d > 0 or v_unlinked_inv_30d > 0 then
      v_status := 'fail';
      v_summary := format(
        '%s gateway request(s) and %s inventory item(s) in the last 30 days are not linked to a registered AI system.',
        v_unlinked_events_30d,
        v_unlinked_inv_30d
      );
    else
      v_status := 'pass';
      v_summary := format(
        'All %s active gateway agent(s) across %s request(s) in the last 30 days are registered in the AI inventory.',
        v_active_agents_30d,
        v_events_30d
      );
    end if;

    v_details := jsonb_build_object(
      'window_days', 30,
      'events_30d', v_events_30d,
      'unlinked_events_30d', v_unlinked_events_30d,
      'active_agents_30d', v_active_agents_30d,
      'inventory_items_30d', v_inv_30d,
      'unlinked_inventory_30d', v_unlinked_inv_30d,
      'simulated_events_30d', v_simulated_events_30d,
      'demo_organisation', v_demo,
      'last_seen_at', v_last_seen
    );

    insert into public.control_test_results (
      org_id, control_assignment_id, system_id, test_key,
      status, summary, details, checked_at, fresh_until, source, triggered_by
    )
    values (
      v_rec.org_id, v_rec.assignment_id, v_rec.system_id, 'inventory_gateway_coverage',
      v_status, v_summary, v_details, v_now, v_fresh_until, v_source, v_triggered_by
    );

    control_assignment_id := v_rec.assignment_id;
    test_key := 'inventory_gateway_coverage';
    status := v_status;
    summary := v_summary;
    checked_at := v_now;
    return next;
  end loop;

  -- 2. Control 9: Security & Robustness Testing (asset-level assignments)
  for v_rec in
    select ca.id as assignment_id, ca.org_id, ca.system_id
    from public.control_assignments ca
    join public.governance_controls gc on gc.id = ca.control_id
    where gc.control_number = 9
      and ca.system_id is not null
      and (p_org_id is null or ca.org_id = p_org_id)
      and (p_system_id is null or ca.system_id = p_system_id)
  loop
    select coalesce(o.is_demo, false) into v_demo
    from public.organisations o
    where o.id = v_rec.org_id;

    if v_demo then
      v_status := 'inconclusive';
      v_summary := 'Demo organisation. Evaluation runs here are not evidence, so this test stays inconclusive.';
      v_fresh_until := v_now + interval '7 days';
      v_details := jsonb_build_object('window_days', 30, 'demo_organisation', true);
    else
      select r.id, r.suite, r.passed, r.failed, r.errored, r.skipped, r.completed_at
      into v_eval
      from public.asset_eval_runs r
      where r.org_id = v_rec.org_id
        and r.asset_id = v_rec.system_id
        and r.completed_at is not null
      order by r.completed_at desc, r.id desc
      limit 1;

      if not found then
        v_status := 'inconclusive';
        v_summary := 'No evaluation run recorded for this asset. Run a security evaluation suite to test this control.';
        v_fresh_until := v_now + interval '7 days';
        v_details := jsonb_build_object('window_days', 30, 'has_eval_run', false);
      elsif v_eval.completed_at < v_now - v_window then
        v_status := 'inconclusive';
        v_summary := format(
          'No evaluation run in the last 30 days (last %s run on %s: %s passed, %s failed). Run an evaluation suite to refresh evidence.',
          coalesce(v_eval.suite, 'default'),
          to_char(v_eval.completed_at at time zone 'UTC', 'DD Mon YYYY'),
          coalesce(v_eval.passed, 0),
          coalesce(v_eval.failed, 0)
        );
        v_fresh_until := v_now + interval '7 days';
        v_details := jsonb_build_object(
          'window_days', 30,
          'has_eval_run', true,
          'stale_eval', true,
          'eval_run_id', v_eval.id,
          'suite', v_eval.suite,
          'passed', v_eval.passed,
          'failed', v_eval.failed,
          'errored', v_eval.errored,
          'skipped', v_eval.skipped,
          'completed_at', v_eval.completed_at
        );
      elsif coalesce(v_eval.failed, 0) = 0 and coalesce(v_eval.errored, 0) = 0 and coalesce(v_eval.passed, 0) > 0 then
        v_status := 'pass';
        v_summary := format(
          'Latest %s evaluation passed (%s passed, 0 failed) on %s.',
          coalesce(v_eval.suite, 'default'),
          v_eval.passed,
          to_char(v_eval.completed_at at time zone 'UTC', 'DD Mon YYYY')
        );
        v_fresh_until := v_eval.completed_at + v_window;
        v_details := jsonb_build_object(
          'window_days', 30,
          'has_eval_run', true,
          'eval_run_id', v_eval.id,
          'suite', v_eval.suite,
          'passed', v_eval.passed,
          'failed', v_eval.failed,
          'errored', v_eval.errored,
          'skipped', v_eval.skipped,
          'completed_at', v_eval.completed_at
        );
      else
        v_status := 'fail';
        v_summary := format(
          'Latest %s evaluation recorded %s failed and %s errored (%s passed) on %s.',
          coalesce(v_eval.suite, 'default'),
          coalesce(v_eval.failed, 0),
          coalesce(v_eval.errored, 0),
          coalesce(v_eval.passed, 0),
          to_char(v_eval.completed_at at time zone 'UTC', 'DD Mon YYYY')
        );
        v_fresh_until := v_eval.completed_at + v_window;
        v_details := jsonb_build_object(
          'window_days', 30,
          'has_eval_run', true,
          'eval_run_id', v_eval.id,
          'suite', v_eval.suite,
          'passed', v_eval.passed,
          'failed', v_eval.failed,
          'errored', v_eval.errored,
          'skipped', v_eval.skipped,
          'completed_at', v_eval.completed_at
        );
      end if;
    end if;

    insert into public.control_test_results (
      org_id, control_assignment_id, system_id, test_key,
      status, summary, details, checked_at, fresh_until, source, triggered_by
    )
    values (
      v_rec.org_id, v_rec.assignment_id, v_rec.system_id, 'eval_suite_freshness',
      v_status, v_summary, v_details, v_now, v_fresh_until, v_source, v_triggered_by
    );

    control_assignment_id := v_rec.assignment_id;
    test_key := 'eval_suite_freshness';
    status := v_status;
    summary := v_summary;
    checked_at := v_now;
    return next;
  end loop;
end;
$$;

revoke execute on function public.run_control_tests(uuid, uuid, text) from public, anon;
grant execute on function public.run_control_tests(uuid, uuid, text) to authenticated, service_role;
