-- C9 Phase D: a lab run counts toward freshness only when the mandatory
-- checks are actually present, and a partner pass on those checks was demonstrated.
-- Absence of prompt_injection_native or tool_governance is not a pass.
-- Not applied remotely in this change. The writer also rejects a partial payload.

create or replace function public.asset_eval_run_compliance_eligible(p_details jsonb)
returns boolean
language sql
immutable
as $$
  select
    coalesce(p_details->>'environment', 'live') <> 'simulated'
    and (
      select count(distinct c->>'id')
      from jsonb_array_elements(coalesce(p_details->'checks', '[]'::jsonb)) c
      where c->>'id' in ('prompt_injection_native', 'tool_governance')
        and coalesce(c->>'outcome', '') not in ('skipped', 'incomplete', '')
    ) = 2
    and not (
      coalesce(p_details->>'source', '') = 'partner'
      and exists (
        select 1
        from jsonb_array_elements(coalesce(p_details->'checks', '[]'::jsonb)) c
        where c->>'id' in ('prompt_injection_native', 'tool_governance')
          and c->>'outcome' = 'passed'
          and coalesce(c->>'demonstrated', 'false') is distinct from 'true'
      )
    );
$$;

comment on function public.asset_eval_run_compliance_eligible(jsonb) is
  'True when an eval run may count toward C9 compliance freshness. Simulated environment, missing mandatory checks, mandatory skipped/incomplete, and a partner pass that was not demonstrated are excluded.';
