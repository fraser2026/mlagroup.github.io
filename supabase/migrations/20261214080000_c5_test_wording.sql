-- Clearer C5 automated-test copy for operators (no internal key names).

create or replace function public.run_guardrail_control_tests(
  p_org_id uuid default null,
  p_system_id uuid default null,
  p_source text default 'scheduled'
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
set search_path to 'public'
as $function$
declare
  v_rec record;
  v_now timestamptz := now();
  v_window interval := interval '30 days';
  v_demo boolean;
  v_status text;
  v_summary text;
  v_fresh_until timestamptz;
  v_details jsonb;
  v_active_keys text[];
  v_checked_30d integer;
  v_last_checked timestamptz;
  v_source text := coalesce(nullif(btrim(p_source), ''), 'scheduled');
  v_triggered_by uuid := auth.uid();
begin
  -- Control 7: Data governance (native DLP / region / zero-retention)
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
      and g.key in ('dlp', 'region_lock', 'zero_retention')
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
      v_summary := 'No native data governance guardrails are on. Enable DLP, region lock, or zero-retention under Monitoring → Guardrails.';
      v_fresh_until := v_now + v_window;
    elsif v_checked_30d = 0 then
      v_status := 'inconclusive';
      v_summary := format(
        '%s native data governance guardrail(s) enabled, but no live requests were recorded in the last 30 days.',
        array_length(v_active_keys, 1)
      );
      v_fresh_until := v_now + v_window;
    else
      v_status := 'pass';
      v_summary := format(
        '%s native data governance guardrail(s) active; %s request(s) checked in the last 30 days.',
        array_length(v_active_keys, 1),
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

  -- Control 5: Human oversight (Approved tools and action gate)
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
      v_summary := 'Approved tools and action gate is off. Turn it on under Monitoring → Guardrails (Flag or Block), then run this test again.';
      v_fresh_until := v_now + v_window;
    elsif v_checked_30d = 0 then
      v_status := 'inconclusive';
      v_summary := 'Approved tools and action gate is on, but no live requests were recorded in the last 30 days.';
      v_fresh_until := v_now + v_window;
    else
      v_status := 'pass';
      v_summary := format(
        'Approved tools and action gate is on; %s request(s) checked in the last 30 days.',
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
$function$;

revoke execute on function public.run_guardrail_control_tests(uuid, uuid, text) from public, anon;
grant execute on function public.run_guardrail_control_tests(uuid, uuid, text) to authenticated, service_role;

-- Clearer C5 task descriptions (template / catalogue rows).
update public.control_tasks ct
set description = case ct.task_number
  when 1 then 'Name the human overseer: role, department, and responsible owner (usually the asset compliance owner).'
  when 2 then 'Choose how humans review AI outputs for this asset.'
  when 3 then 'Confirm a human can stop or override the system (RegAnchor Pause agent covers built-in override).'
  when 4 then 'Choose how often oversight performance is reviewed.'
  else ct.description
end
from public.governance_controls gc
where gc.id = ct.control_id
  and gc.control_number = 5
  and ct.task_number between 1 and 4;
