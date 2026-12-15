-- Phase 5g: Control 8 (Model Monitoring) automated test from gateway traffic.
--
--   1. run_control_tests gains model_monitoring_gateway for asset-level Control 8.
--   2. Live orgs: pass when recent non-simulated traffic exists and hard-error rate
--      stays at or under 10%. Guardrail/DLP blocks count as monitoring working, not failures.
--   3. Demo orgs stay inconclusive (simulated traffic is never evidence), but the summary
--      reports observed simulated request, block and prompt-capture counts so the bridge
--      is visible while prompt capture is on.
--   4. Evidence gate allowlist expands to operation controls 2, 5, 7, 8 and 9.
--   5. Guardrail control tests use only allowed statuses (inconclusive, not not_testable/stale).

-- ---------------------------------------------------------------------------
-- Gate: accepted evidence OR fresh passing automated test on operation controls
-- ---------------------------------------------------------------------------
create or replace function public.control_status_evidenced(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1
      from public.evidence_uploads e
      where e.control_assignment_id = p_assignment_id
        and e.review_status = 'accepted'
    )
    or exists (
      select 1
      from public.control_assignments ca
      join public.governance_controls gc on gc.id = ca.control_id
      join lateral (
        select t.status, t.fresh_until
        from public.control_test_results t
        where t.control_assignment_id = ca.id
        order by t.checked_at desc, t.id desc
        limit 1
      ) lt on true
      where ca.id = p_assignment_id
        and gc.control_number in (2, 5, 7, 8, 9)
        and lt.status = 'pass'
        and lt.fresh_until >= now()
    );
$$;

create or replace function public.derive_control_status(p_assignment_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assign record;
  v_latest_upload text;
  v_latest_test record;
  v_has_test boolean := false;
  v_is_test_stale boolean := false;
  v_has_exception boolean := false;
  v_next_status text;
begin
  select ca.id, ca.status, ca.status_mode, gc.control_number
    into v_assign
  from public.control_assignments ca
  left join public.governance_controls gc on gc.id = ca.control_id
  where ca.id = p_assignment_id;

  if not found then
    return null;
  end if;

  if v_assign.status_mode <> 'evidence' then
    return v_assign.status;
  end if;

  select e.review_status
    into v_latest_upload
  from public.evidence_uploads e
  where e.control_assignment_id = p_assignment_id
  order by e.uploaded_at desc, e.id desc
  limit 1;

  select t.status, t.fresh_until
    into v_latest_test
  from public.control_test_results t
  where t.control_assignment_id = p_assignment_id
  order by t.checked_at desc, t.id desc
  limit 1;

  v_has_test := found;
  if v_has_test then
    v_is_test_stale := (v_latest_test.status in ('pass', 'fail') and v_latest_test.fresh_until < now());
  end if;

  v_has_exception := exists (
    select 1
    from public.control_status_exceptions x
    where x.control_assignment_id = p_assignment_id
      and x.revoked_at is null
  );

  if v_assign.control_number in (2, 5, 7, 8, 9)
     and v_has_test
     and v_latest_test.status <> 'inconclusive' then
    if v_latest_test.status = 'pass' and not v_is_test_stale then
      if v_latest_upload = 'accepted' then
        v_next_status := 'verified';
      else
        v_next_status := 'implemented';
      end if;
    else
      v_next_status := 'in_progress';
    end if;
  else
    if v_latest_upload = 'accepted' then
      v_next_status := 'implemented';
    elsif v_has_exception then
      v_next_status := 'implemented';
    elsif v_latest_upload in ('submitted', 'changes_requested') then
      v_next_status := 'in_progress';
    else
      v_next_status := 'not_started';
    end if;
  end if;

  if v_next_status is distinct from v_assign.status then
    update public.control_assignments
       set status = v_next_status,
           completed_at = case
             when v_next_status in ('implemented', 'verified') then coalesce(completed_at, now())
             else null
           end,
           updated_at = now()
     where id = p_assignment_id;
  end if;

  return v_next_status;
end;
$$;

revoke execute on function public.derive_control_status(uuid) from public, anon, authenticated;
grant execute on function public.derive_control_status(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- run_control_tests: Controls 2, 8 and 9
-- ---------------------------------------------------------------------------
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
  -- Control 2
  v_events_30d integer;
  v_unlinked_events_30d integer;
  v_active_agents_30d integer;
  v_simulated_events_30d integer;
  v_inv_30d integer;
  v_unlinked_inv_30d integer;
  v_last_seen timestamptz;
  -- Control 8
  v_req_total integer;
  v_req_success integer;
  v_req_blocked integer;
  v_req_hard_error integer;
  v_req_captured integer;
  v_sim_total integer;
  v_sim_success integer;
  v_sim_blocked integer;
  v_sim_hard_error integer;
  v_sim_captured integer;
  v_error_rate numeric;
  v_capture_on boolean;
  v_models text[];
  -- Control 9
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

  -- 1. Control 2: AI System Inventory (org-level)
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

  -- 2. Control 8: Model Monitoring & Performance Management (asset-level)
  for v_rec in
    select ca.id as assignment_id, ca.org_id, ca.system_id
    from public.control_assignments ca
    join public.governance_controls gc on gc.id = ca.control_id
    where gc.control_number = 8
      and ca.system_id is not null
      and (p_org_id is null or ca.org_id = p_org_id)
      and (p_system_id is null or ca.system_id = p_system_id)
  loop
    select coalesce(o.is_demo, false) into v_demo
    from public.organisations o
    where o.id = v_rec.org_id;

    select coalesce(s.capture_content, false)
    into v_capture_on
    from public.org_gateway_settings s
    where s.org_id = v_rec.org_id;
    v_capture_on := coalesce(v_capture_on, false);

    select
      count(*)::integer,
      count(*) filter (where e.outcome = 'success')::integer,
      count(*) filter (where e.outcome like 'blocked%')::integer,
      count(*) filter (
        where e.outcome in ('error', 'failed')
           or coalesce(e.http_status, 0) >= 500
      )::integer,
      count(*) filter (where coalesce(e.content_captured, false))::integer,
      max(e.created_at),
      coalesce(array_agg(distinct coalesce(e.model, e.request_model)) filter (where coalesce(e.model, e.request_model) is not null), '{}')
    into v_req_total, v_req_success, v_req_blocked, v_req_hard_error, v_req_captured, v_last_seen, v_models
    from public.gateway_request_events e
    where e.org_id = v_rec.org_id
      and e.asset_id = v_rec.system_id
      and e.created_at >= v_now - v_window
      and coalesce(e.is_check, false) = false
      and e.environment <> 'simulated';

    select
      count(*)::integer,
      count(*) filter (where e.outcome = 'success')::integer,
      count(*) filter (where e.outcome like 'blocked%')::integer,
      count(*) filter (
        where e.outcome in ('error', 'failed')
           or coalesce(e.http_status, 0) >= 500
      )::integer,
      count(*) filter (where coalesce(e.content_captured, false))::integer
    into v_sim_total, v_sim_success, v_sim_blocked, v_sim_hard_error, v_sim_captured
    from public.gateway_request_events e
    where e.org_id = v_rec.org_id
      and e.asset_id = v_rec.system_id
      and e.created_at >= v_now - v_window
      and coalesce(e.is_check, false) = false
      and e.environment = 'simulated';

    v_fresh_until := v_now + interval '7 days';
    v_error_rate := case
      when v_req_total > 0 then round((v_req_hard_error::numeric / v_req_total::numeric) * 100, 1)
      else 0
    end;

    if v_demo then
      v_status := 'inconclusive';
      if v_sim_total = 0 then
        v_summary := 'Demo organisation. No simulated gateway traffic for this asset in the last 30 days. Simulated traffic is not evidence.';
      else
        v_summary := format(
          'Demo organisation. Simulated monitoring shows %s request(s) in 30 days (%s success, %s blocked by guardrails, %s hard error(s)%s). Simulated traffic is not evidence, so this test stays inconclusive.',
          v_sim_total,
          v_sim_success,
          v_sim_blocked,
          v_sim_hard_error,
          case
            when v_capture_on then format(', %s with captured prompts', v_sim_captured)
            else ''
          end
        );
      end if;
    elsif v_req_total = 0 then
      v_status := 'inconclusive';
      if v_last_seen is not null then
        v_summary := format(
          'No live gateway traffic for this asset in the last 30 days (last seen %s). Route production traffic through the gateway to test model monitoring.',
          to_char(v_last_seen at time zone 'UTC', 'DD Mon YYYY')
        );
      else
        v_summary := 'No live gateway traffic for this asset. Route production traffic through the gateway to test model monitoring.';
      end if;
    elsif v_error_rate > 10 then
      v_status := 'fail';
      v_summary := format(
        'Gateway monitoring is active (%s request(s) in 30 days) but the hard-error rate is %s%% (threshold 10%%). %s blocked by guardrails%s.',
        v_req_total,
        v_error_rate,
        v_req_blocked,
        case
          when v_capture_on then format('; prompt capture on (%s captured)', v_req_captured)
          else ''
        end
      );
      v_fresh_until := coalesce(v_last_seen, v_now) + interval '7 days';
    else
      v_status := 'pass';
      v_summary := format(
        'Gateway monitoring is active: %s request(s) in 30 days (%s success, %s blocked by guardrails, %s%% hard-error rate)%s.',
        v_req_total,
        v_req_success,
        v_req_blocked,
        v_error_rate,
        case
          when v_capture_on then format('; prompt capture on (%s captured)', v_req_captured)
          else ''
        end
      );
      v_fresh_until := coalesce(v_last_seen, v_now) + interval '7 days';
    end if;

    v_details := jsonb_build_object(
      'window_days', 30,
      'error_rate_threshold_pct', 10,
      'live_requests_30d', v_req_total,
      'live_success_30d', v_req_success,
      'live_blocked_30d', v_req_blocked,
      'live_hard_errors_30d', v_req_hard_error,
      'live_error_rate_pct', v_error_rate,
      'live_captured_30d', v_req_captured,
      'simulated_requests_30d', v_sim_total,
      'simulated_success_30d', v_sim_success,
      'simulated_blocked_30d', v_sim_blocked,
      'simulated_hard_errors_30d', v_sim_hard_error,
      'simulated_captured_30d', v_sim_captured,
      'prompt_capture_on', v_capture_on,
      'models', to_jsonb(v_models),
      'demo_organisation', v_demo,
      'last_seen_at', v_last_seen
    );

    insert into public.control_test_results (
      org_id, control_assignment_id, system_id, test_key,
      status, summary, details, checked_at, fresh_until, source, triggered_by
    )
    values (
      v_rec.org_id, v_rec.assignment_id, v_rec.system_id, 'model_monitoring_gateway',
      v_status, v_summary, v_details, v_now, v_fresh_until, v_source, v_triggered_by
    );

    control_assignment_id := v_rec.assignment_id;
    test_key := 'model_monitoring_gateway';
    status := v_status;
    summary := v_summary;
    checked_at := v_now;
    return next;
  end loop;

  -- 3. Control 9: Security & Robustness Testing (asset-level)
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

-- ---------------------------------------------------------------------------
-- Fix guardrail tests: only statuses allowed by control_test_results check
-- ---------------------------------------------------------------------------
create or replace function public.run_guardrail_control_tests(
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
  v_demo boolean;
  v_active_keys text[];
  v_checked_30d integer;
  v_last_checked timestamptz;
  v_status text;
  v_summary text;
  v_details jsonb;
  v_fresh_until timestamptz;
begin
  v_is_service := (
    coalesce(auth.role(), '') = 'service_role'
    or (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))
  );
  v_source := case when p_source in ('scheduled', 'manual') then p_source else 'manual' end;
  v_triggered_by := case when v_is_service then null else auth.uid() end;

  if not v_is_service then
    if p_org_id is null then
      raise exception 'Organisation is required';
    end if;
    if not exists (
      select 1 from public.org_members m
      where m.org_id = p_org_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
    ) then
      raise exception 'Only organisation owners and admins can run automated control tests';
    end if;
  end if;

  for v_rec in
    select
      ca.id as assignment_id,
      ca.org_id,
      ca.system_id,
      o.is_demo
    from public.control_assignments ca
    join public.governance_controls gc on gc.id = ca.control_id
    join public.organisations o on o.id = ca.org_id
    where gc.control_number = 7
      and (p_org_id is null or ca.org_id = p_org_id)
      and (p_system_id is null or ca.system_id = p_system_id)
  loop
    v_demo := coalesce(v_rec.is_demo, false);

    select coalesce(array_agg(g.key order by g.key), '{}')
    into v_active_keys
    from public.org_guardrails g
    where g.org_id = v_rec.org_id
      and g.key in ('dlp_financial', 'dlp_identifiers', 'dlp_contact_pii', 'region_lock', 'zero_retention')
      and g.mode in ('flag', 'redact', 'block');

    select count(*)::integer, max(e.created_at)
    into v_checked_30d, v_last_checked
    from public.gateway_request_events e
    where e.org_id = v_rec.org_id
      and (v_rec.system_id is null or e.asset_id = v_rec.system_id)
      and e.created_at >= v_now - v_window
      and coalesce(e.environment, 'live') <> 'simulated';

    if v_demo then
      v_status := 'inconclusive';
      v_summary := 'Demo organisation uses simulated gateway traffic, which is excluded from compliance evidence.';
      v_fresh_until := v_now + v_window;
    elsif array_length(v_active_keys, 1) is null then
      v_status := 'fail';
      v_summary := 'No native data governance guardrails (DLP, region lock or zero-retention) are enabled.';
      v_fresh_until := v_now + v_window;
    elsif v_checked_30d = 0 then
      v_status := 'inconclusive';
      v_summary := format(
        '%s native data governance guardrail(s) enabled (%s), but no live requests were recorded in the last 30 days.',
        array_length(v_active_keys, 1),
        array_to_string(v_active_keys, ', ')
      );
      v_fresh_until := v_now + v_window;
    else
      v_status := 'pass';
      v_summary := format(
        '%s native data governance guardrail(s) active (%s); %s request(s) checked in the last 30 days.',
        array_length(v_active_keys, 1),
        array_to_string(v_active_keys, ', '),
        v_checked_30d
      );
      v_fresh_until := coalesce(v_last_checked, v_now) + v_window;
    end if;

    v_details := jsonb_build_object(
      'window_days', 30,
      'active_guardrails', to_jsonb(v_active_keys),
      'checked_requests_30d', v_checked_30d,
      'last_checked_at', v_last_checked,
      'is_demo', v_demo
    );

    insert into public.control_test_results (
      org_id, control_assignment_id, system_id, test_key,
      status, summary, details, checked_at, fresh_until, source, triggered_by
    )
    values (
      v_rec.org_id, v_rec.assignment_id, v_rec.system_id, 'data_governance_guardrails',
      v_status, v_summary, v_details, v_now, v_fresh_until, v_source, v_triggered_by
    );

    control_assignment_id := v_rec.assignment_id;
    test_key := 'data_governance_guardrails';
    status := v_status;
    summary := v_summary;
    checked_at := v_now;
    return next;
  end loop;

  for v_rec in
    select
      ca.id as assignment_id,
      ca.org_id,
      ca.system_id,
      o.is_demo
    from public.control_assignments ca
    join public.governance_controls gc on gc.id = ca.control_id
    join public.organisations o on o.id = ca.org_id
    where gc.control_number = 5
      and (p_org_id is null or ca.org_id = p_org_id)
      and (p_system_id is null or ca.system_id = p_system_id)
  loop
    v_demo := coalesce(v_rec.is_demo, false);

    select coalesce(array_agg(g.key order by g.key), '{}')
    into v_active_keys
    from public.org_guardrails g
    where g.org_id = v_rec.org_id
      and g.key = 'tool_governance'
      and g.mode in ('flag', 'block');

    select count(*)::integer, max(e.created_at)
    into v_checked_30d, v_last_checked
    from public.gateway_request_events e
    where e.org_id = v_rec.org_id
      and (v_rec.system_id is null or e.asset_id = v_rec.system_id)
      and e.created_at >= v_now - v_window
      and coalesce(e.environment, 'live') <> 'simulated';

    if v_demo then
      v_status := 'inconclusive';
      v_summary := 'Demo organisation uses simulated gateway traffic, which is excluded from compliance evidence.';
      v_fresh_until := v_now + v_window;
    elsif array_length(v_active_keys, 1) is null then
      v_status := 'fail';
      v_summary := 'Approved tools and action gate (tool_governance) is off.';
      v_fresh_until := v_now + v_window;
    elsif v_checked_30d = 0 then
      v_status := 'inconclusive';
      v_summary := 'Approved tools and action gate is enabled, but no live requests were recorded in the last 30 days.';
      v_fresh_until := v_now + v_window;
    else
      v_status := 'pass';
      v_summary := format(
        'Approved tools and action gate is active; %s request(s) checked in the last 30 days.',
        v_checked_30d
      );
      v_fresh_until := coalesce(v_last_checked, v_now) + v_window;
    end if;

    v_details := jsonb_build_object(
      'window_days', 30,
      'active_guardrails', to_jsonb(v_active_keys),
      'checked_requests_30d', v_checked_30d,
      'last_checked_at', v_last_checked,
      'is_demo', v_demo
    );

    insert into public.control_test_results (
      org_id, control_assignment_id, system_id, test_key,
      status, summary, details, checked_at, fresh_until, source, triggered_by
    )
    values (
      v_rec.org_id, v_rec.assignment_id, v_rec.system_id, 'human_oversight_tool_gate',
      v_status, v_summary, v_details, v_now, v_fresh_until, v_source, v_triggered_by
    );

    control_assignment_id := v_rec.assignment_id;
    test_key := 'human_oversight_tool_gate';
    status := v_status;
    summary := v_summary;
    checked_at := v_now;
    return next;
  end loop;
end;
$$;

revoke execute on function public.run_guardrail_control_tests(uuid, uuid, text) from public, anon;
grant execute on function public.run_guardrail_control_tests(uuid, uuid, text) to authenticated, service_role;
