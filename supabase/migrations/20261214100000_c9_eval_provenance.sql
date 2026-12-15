-- C9 Phase B foundation: provenance on asset_eval_runs + compliance-honest freshness.
--
-- Principles:
--   1. details.source / details.environment distinguish native / simulated / partner paths
--   2. details.checks[] keeps per-check id, outcome, version (aggregate UI remains)
--   3. details.asset snapshots model context at run time
--   4. Simulated runs and mandatory skipped/incomplete never satisfy eval_suite_freshness pass

alter table public.asset_eval_runs
  add column if not exists details jsonb not null default '{}'::jsonb;

comment on column public.asset_eval_runs.details is
  'Provenance and per-check detail. Expected keys: source (native_suite|upload_import|partner), environment (live|simulated), suite_version, checks[{id,outcome,version,demonstrated,note}], asset{provider_slug,model_name,lifecycle}. Aggregates stay in passed/failed/errored/skipped + categories.';

-- Eligible completed runs for compliance freshness (not demo firewall — that stays on org.is_demo).
create or replace function public.asset_eval_run_compliance_eligible(p_details jsonb)
returns boolean
language sql
immutable
as $$
  select
    coalesce(p_details->>'environment', 'live') <> 'simulated'
    and not exists (
      select 1
      from jsonb_array_elements(coalesce(p_details->'checks', '[]'::jsonb)) c
      where c->>'id' in ('prompt_injection_native', 'tool_governance')
        and c->>'outcome' in ('skipped', 'incomplete')
    );
$$;

comment on function public.asset_eval_run_compliance_eligible(jsonb) is
  'True when an eval run may count toward C9 compliance freshness. Simulated environment and mandatory skipped/incomplete checks are excluded.';

revoke all on function public.asset_eval_run_compliance_eligible(jsonb) from public;
grant execute on function public.asset_eval_run_compliance_eligible(jsonb) to authenticated, service_role;

-- Patch run_control_tests C9 loop: exclude ineligible runs; clearer suite-named summaries.
do $patch$
declare
  src text;
begin
  src := pg_get_functiondef('public.run_control_tests(uuid,uuid,text)'::regprocedure);

  -- Prefer compliance-eligible completed runs (simulated / mandatory-incomplete excluded).
  src := replace(
    src,
    $old$
      select r.id, r.suite, r.passed, r.failed, r.errored, r.skipped, r.completed_at
      into v_eval
      from public.asset_eval_runs r
      where r.org_id = v_rec.org_id
        and r.asset_id = v_rec.system_id
        and r.completed_at is not null
      order by r.completed_at desc, r.id desc
      limit 1;
$old$,
    $new$
      select r.id, r.suite, r.passed, r.failed, r.errored, r.skipped, r.completed_at
      into v_eval
      from public.asset_eval_runs r
      where r.org_id = v_rec.org_id
        and r.asset_id = v_rec.system_id
        and r.completed_at is not null
        and public.asset_eval_run_compliance_eligible(r.details)
      order by r.completed_at desc, r.id desc
      limit 1;
$new$
  );

  src := replace(
    src,
    'No security evaluation run on this asset yet. Turn on prompt injection and Approved tools and action gate under Monitoring → Guardrails, or upload a red-team / pen-test report. Native suite (reganchor_security@v1) is coming next.',
    'No compliance-eligible security evaluation run on this asset yet. Run reganchor_security@v1 from Control 9 (live only counts), enable prompt injection and Approved tools and action gate under Monitoring → Guardrails, or upload a red-team / pen-test report.'
  );

  src := replace(
    src,
    'No security evaluation run in the last 30 days (last %s on %s: %s passed, %s failed). Run or refresh a suite, or re-file after a new run.',
    'No compliance-eligible security evaluation in the last 30 days (last %s on %s: %s passed, %s failed). Re-run reganchor_security@v1 or re-file after a fresh live run.'
  );

  execute src;
end;
$patch$;
