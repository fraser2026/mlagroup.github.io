-- Phase 5c: automated control tests spine (control_test_results) + first two tests
--   - Control 2 (AI System Inventory): inventory_gateway_coverage
--   - Control 9 (Security & Robustness Testing): eval_suite_freshness
--
-- Principles:
--   1. Tests never change control_assignments.status (that is opt-in in Phase 5d).
--   2. Missing recent traffic or eval runs report 'inconclusive' (honest, never a fake pass).
--   3. Results past fresh_until automatically project as 'stale' in control_evidence_state.
--   4. All writes go through run_control_tests (security definer); clients cannot spoof rows.

create table if not exists public.control_test_results (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  control_assignment_id uuid not null references public.control_assignments(id) on delete cascade,
  system_id uuid references public.ai_systems(id) on delete cascade,
  test_key text not null,
  status text not null check (status in ('pass', 'fail', 'error', 'inconclusive')),
  summary text not null,
  details jsonb not null default '{}'::jsonb,
  checked_at timestamptz not null default now(),
  fresh_until timestamptz not null,
  source text not null default 'manual' check (source in ('scheduled', 'manual')),
  triggered_by uuid references auth.users(id) on delete set null
);

create index if not exists idx_control_test_results_assignment_latest
  on public.control_test_results (control_assignment_id, checked_at desc, id desc);

create index if not exists idx_control_test_results_org_checked
  on public.control_test_results (org_id, checked_at desc);

alter table public.control_test_results enable row level security;

drop policy if exists control_test_results_select on public.control_test_results;
create policy control_test_results_select
  on public.control_test_results
  for select
  using (public.can_access_org(org_id));

-- No direct insert/update/delete policies for authenticated users; writes go through run_control_tests.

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
  -- Control 2 vars
  v_events_30d integer;
  v_unlinked_events_30d integer;
  v_active_agents_30d integer;
  v_inv_30d integer;
  v_unlinked_inv_30d integer;
  v_last_seen timestamptz;
  -- Control 9 vars
  v_eval record;
begin
  v_is_service := (
    coalesce(auth.role(), '') = 'service_role'
    or current_user in ('postgres', 'supabase_admin')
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
      and coalesce(e.is_check, false) = false;

    select
      count(*)::integer,
      (count(*) filter (
        where not exists (select 1 from public.ai_systems s where s.id = gi.asset_id and s.org_id = v_rec.org_id)
      ))::integer
    into v_inv_30d, v_unlinked_inv_30d
    from public.gateway_inventory gi
    where gi.org_id = v_rec.org_id
      and gi.last_seen_at >= v_now - v_window;

    select greatest(
      (select max(e.created_at) from public.gateway_request_events e where e.org_id = v_rec.org_id and coalesce(e.is_check, false) = false),
      (select max(gi.last_seen_at) from public.gateway_inventory gi where gi.org_id = v_rec.org_id)
    ) into v_last_seen;

    v_fresh_until := v_now + interval '7 days';

    if v_events_30d = 0 and v_inv_30d = 0 then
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

-- Extend control_evidence_state to include automated test state alongside upload state.
drop function if exists public.control_evidence_state(uuid);

create or replace function public.control_evidence_state(p_system_id uuid)
returns table (
  control_assignment_id uuid,
  evidence_state text,
  uploads_total integer,
  uploads_submitted integer,
  uploads_accepted integer,
  uploads_changes_requested integer,
  last_uploaded_at timestamptz,
  last_accepted_at timestamptz,
  test_state text,
  test_key text,
  test_summary text,
  last_tested_at timestamptz,
  test_fresh_until timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with scope as (
    select s.org_id
    from public.ai_systems s
    where s.id = p_system_id
  )
  select
    ca.id as control_assignment_id,
    case
      when count(eu.id) = 0 then 'none'
      when latest_upload.review_status = 'accepted' then 'reviewed'
      when latest_upload.review_status = 'submitted' then 'awaiting_review'
      else 'changes_requested'
    end as evidence_state,
    count(eu.id)::integer as uploads_total,
    (count(eu.id) filter (where eu.review_status = 'submitted'))::integer as uploads_submitted,
    (count(eu.id) filter (where eu.review_status = 'accepted'))::integer as uploads_accepted,
    (count(eu.id) filter (where eu.review_status = 'changes_requested'))::integer as uploads_changes_requested,
    max(eu.uploaded_at) as last_uploaded_at,
    max(eu.reviewed_at) filter (where eu.review_status = 'accepted') as last_accepted_at,
    case
      when latest_test.id is null then 'none'
      when latest_test.status in ('pass', 'fail') and latest_test.fresh_until < now() then 'stale'
      when latest_test.status = 'pass' then 'passing'
      when latest_test.status = 'fail' then 'failing'
      when latest_test.status = 'error' then 'error'
      else 'inconclusive'
    end as test_state,
    latest_test.test_key,
    latest_test.summary as test_summary,
    latest_test.checked_at as last_tested_at,
    latest_test.fresh_until as test_fresh_until
  from public.control_assignments ca
  join scope on scope.org_id = ca.org_id
  left join public.evidence_uploads eu on eu.control_assignment_id = ca.id
  left join lateral (
    select e.review_status
    from public.evidence_uploads e
    where e.control_assignment_id = ca.id
    order by e.uploaded_at desc, e.id desc
    limit 1
  ) latest_upload on true
  left join lateral (
    select t.id, t.test_key, t.status, t.summary, t.checked_at, t.fresh_until
    from public.control_test_results t
    where t.control_assignment_id = ca.id
    order by t.checked_at desc, t.id desc
    limit 1
  ) latest_test on true
  where ca.system_id = p_system_id
     or ca.system_id is null
  group by
    ca.id,
    latest_upload.review_status,
    latest_test.id,
    latest_test.test_key,
    latest_test.status,
    latest_test.summary,
    latest_test.checked_at,
    latest_test.fresh_until;
$$;

revoke execute on function public.control_evidence_state(uuid) from public, anon;
grant execute on function public.control_evidence_state(uuid) to authenticated, service_role;

-- Schedule daily automated control tests at 00:30 UTC.
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'control-tests-daily';
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  perform cron.schedule(
    'control-tests-daily',
    '30 0 * * *',
    $cron$select public.run_control_tests(null, null, 'scheduled');$cron$
  );
end;
$$;
