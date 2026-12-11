-- Phase G5: Guardrail-to-Control Requirement Mappings + Automated Control Tests
-- Connects native RegAnchor guardrails (G1-G4) into control_test_results for
-- Control 7 (Data governance and quality management) and Control 5 (Human oversight framework).
-- Respects organisations.is_demo: simulated traffic never produces passing compliance evidence.

create table if not exists public.guardrail_control_mappings (
  guardrail_key text primary key,
  control_number integer not null,
  rule_version text not null,
  framework_refs text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.guardrail_control_mappings enable row level security;

drop policy if exists guardrail_control_mappings_select on public.guardrail_control_mappings;
create policy guardrail_control_mappings_select
  on public.guardrail_control_mappings
  for select
  to authenticated
  using (true);

insert into public.guardrail_control_mappings (guardrail_key, control_number, rule_version, framework_refs)
values
  ('custom_rules',            1,  'custom_rules@v1',            array['ISO/IEC 42001 A.2', 'NIST AI RMF GOVERN']),
  ('registered_model',        2,  'registered_model@v1',        array['EU AI Act Art. 12', 'ISO/IEC 42001 A.4']),
  ('blocked_models',          3,  'blocked_models@v1',          array['ISO/IEC 42001 A.10', 'EU DORA Art. 28']),
  ('tool_governance',         5,  'tool_governance@v1',         array['EU AI Act Art. 14', 'OWASP Agentic ASI02', 'OWASP Agentic ASI04']),
  ('dlp_financial',           7,  'dlp_financial@v1',           array['UK GDPR Art. 5(1)(c)', 'PCI-DSS Req. 3', 'OWASP LLM02']),
  ('dlp_identifiers',         7,  'dlp_identifiers@v1',         array['UK GDPR Art. 9', 'NHS DSPT', 'HIPAA Privacy Rule']),
  ('dlp_contact_pii',         7,  'dlp_contact_pii@v1',         array['UK GDPR Art. 5(1)(c)', 'EU GDPR Art. 32']),
  ('region_lock',             7,  'region_lock@v1',             array['UK GDPR Ch. V', 'EU GDPR Ch. V']),
  ('zero_retention',          7,  'zero_retention@v1',          array['UK GDPR Art. 5(1)(e)', 'SRA Confidentiality', 'HIPAA']),
  ('budgets',                 8,  'budgets@v1',                 array['EU AI Act Art. 26(5)', 'OWASP LLM10']),
  ('dlp_secrets',             9,  'dlp_secrets@v1',             array['EU AI Act Art. 15', 'SOC 2 CC6', 'OWASP LLM02']),
  ('rate_limit',              9,  'rate_limit@v1',              array['EU AI Act Art. 15', 'OWASP LLM10']),
  ('prompt_injection_native', 9,  'prompt_injection_native@v1', array['EU AI Act Art. 15', 'OWASP LLM01', 'OWASP LLM07']),
  ('agent_pause',             10, 'agent_pause@v1',             array['EU AI Act Art. 14(4)(e)', 'EU AI Act Art. 26(5)'])
on conflict (guardrail_key) do update set
  control_number = excluded.control_number,
  rule_version = excluded.rule_version,
  framework_refs = excluded.framework_refs,
  updated_at = now();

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

  -- -------------------------------------------------------------------------
  -- Control 7: Data governance and quality management (native DLP / region / zero-retention)
  -- -------------------------------------------------------------------------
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
      and e.asset_id = v_rec.system_id
      and e.created_at >= v_now - v_window
      and coalesce(e.environment, 'live') <> 'simulated';

    if v_demo then
      v_status := 'not_testable';
      v_summary := 'Demo organisation uses simulated gateway traffic, which is excluded from compliance evidence.';
      v_fresh_until := null;
    elsif array_length(v_active_keys, 1) is null then
      v_status := 'fail';
      v_summary := 'No native data governance guardrails (DLP, region lock or zero-retention) are enabled.';
      v_fresh_until := v_now + v_window;
    elsif v_checked_30d = 0 then
      v_status := 'stale';
      v_summary := format(
        '%s native data governance guardrail(s) enabled (%s), but no live requests or guardrail tests were recorded in the last 30 days.',
        array_length(v_active_keys, 1),
        array_to_string(v_active_keys, ', ')
      );
      v_fresh_until := null;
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

  -- -------------------------------------------------------------------------
  -- Control 5: Human oversight framework (native agentic tool & MCP gate)
  -- -------------------------------------------------------------------------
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
      and e.asset_id = v_rec.system_id
      and e.created_at >= v_now - v_window
      and coalesce(e.environment, 'live') <> 'simulated';

    if v_demo then
      v_status := 'not_testable';
      v_summary := 'Demo organisation uses simulated gateway traffic, which is excluded from compliance evidence.';
      v_fresh_until := null;
    elsif array_length(v_active_keys, 1) is null then
      v_status := 'fail';
      v_summary := 'Approved tools and action gate (tool_governance) is off.';
      v_fresh_until := v_now + v_window;
    elsif v_checked_30d = 0 then
      v_status := 'stale';
      v_summary := 'Approved tools and action gate is enabled, but no live requests or guardrail tests were recorded in the last 30 days.';
      v_fresh_until := null;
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

-- Schedule daily run at 04:15 UTC alongside run_control_tests
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'run_guardrail_control_tests_daily';

    perform cron.schedule(
      'run_guardrail_control_tests_daily',
      '15 4 * * *',
      $cron$select public.run_guardrail_control_tests(null, null, 'scheduled');$cron$
    );
  end if;
end $$;
