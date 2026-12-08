-- Phase 4a follow-up: tighten requirement matching and allow service/DB access.
-- Empty applicability + null risk_tiers must not match every approved row.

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
      or current_user in ('postgres', 'supabase_admin')
    );
$$;

revoke all on function public.can_access_org(uuid) from public;
grant execute on function public.can_access_org(uuid) to authenticated, service_role;

create or replace function public.asset_applicable_requirements(
  p_system_id uuid,
  p_as_of date default current_date
)
returns table (
  requirement_id uuid,
  key text,
  citation text,
  title text,
  applies_to text[],
  jurisdictions text[],
  risk_tiers text[],
  effective_from date,
  effective_to date,
  match_reason text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_facts jsonb;
  v_status text;
  v_risk text;
  v_purpose text;
  v_data jsonb;
  v_stype text;
  v_eff jsonb;
  v_roles text[];
  v_juris text[];
  v_annex text[];
  v_personal boolean;
  v_special boolean;
  v_customer boolean;
  v_decision boolean;
begin
  select s.org_id, s.scoping_facts, s.scoping_status, s.risk_tier, s.purpose_category, s.data_types, s.system_type
  into v_org, v_facts, v_status, v_risk, v_purpose, v_data, v_stype
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if not public.can_access_org(v_org) then
    raise exception 'Asset not found';
  end if;

  v_eff := public.scoping_facts_effective(v_facts, v_risk, v_purpose, v_data, v_stype);
  select array(select jsonb_array_elements_text(v_eff->'roles')) into v_roles;
  select array(select jsonb_array_elements_text(v_eff->'jurisdictions')) into v_juris;
  select array(select jsonb_array_elements_text(v_eff->'annex_iii')) into v_annex;
  v_personal := coalesce((v_eff->>'personal_data')::boolean, false);
  v_special := coalesce((v_eff->>'special_category_data')::boolean, false);
  v_customer := coalesce((v_eff->>'customer_facing')::boolean, false);
  v_decision := coalesce((v_eff->>'significant_automated_decision')::boolean, false);

  if v_juris is null or cardinality(v_juris) = 0 then
    return;
  end if;

  return query
  with req as (
    select r.*
    from reg.requirements r
    where r.review_state = 'approved'
      and (r.effective_from is null or r.effective_from <= p_as_of)
      and (r.effective_to is null or r.effective_to >= p_as_of)
      and r.jurisdictions && v_juris
  ),
  matched as (
    select
      r.id,
      r.key,
      r.citation,
      r.title,
      r.applies_to,
      r.jurisdictions,
      r.risk_tiers,
      r.effective_from,
      r.effective_to,
      case
        when coalesce((r.applicability->>'always_in_jurisdiction')::boolean, false)
          then 'always_in_jurisdiction'
        when r.applicability ? 'require_annex_iii_any'
          and exists (
            select 1
            from jsonb_array_elements_text(r.applicability->'require_annex_iii_any') x
            where x = any (v_annex)
          )
          then 'annex_iii'
        when coalesce((r.applicability->>'require_significant_decision')::boolean, false)
          and v_decision
          and (not coalesce((r.applicability->>'require_personal_data')::boolean, false) or v_personal)
          then 'significant_decision'
        when coalesce((r.applicability->>'require_customer_facing')::boolean, false) and v_customer
          then 'customer_facing'
        when coalesce((r.applicability->>'require_special_category')::boolean, false) and v_special
          then 'special_category'
        when coalesce((r.applicability->>'require_personal_data')::boolean, false)
          and v_personal
          and not (r.applicability ? 'require_significant_decision')
          and not (r.applicability ? 'require_customer_facing')
          and not (r.applicability ? 'require_annex_iii_any')
          then 'personal_data'
        -- Tier-gated catalogue rows only (no blanket match on null risk_tiers).
        when coalesce(r.applicability, '{}'::jsonb) = '{}'::jsonb
          and r.risk_tiers is not null
          and (
            r.applies_to = '{}'::text[]
            or r.applies_to && v_roles
          )
          and (
            r.risk_tiers && array['prohibited']
            or (
              r.risk_tiers && array['high']
              and (
                coalesce(v_risk, '') = 'high'
                or cardinality(v_annex) > 0
              )
            )
            or (
              r.risk_tiers && array['limited']
              and (v_customer or coalesce(v_risk, '') in ('limited', 'high'))
            )
          )
          then 'risk_tier'
        else null
      end as match_reason
    from req r
  )
  select
    m.id,
    m.key,
    m.citation,
    m.title,
    m.applies_to,
    m.jurisdictions,
    m.risk_tiers,
    m.effective_from,
    m.effective_to,
    m.match_reason
  from matched m
  where m.match_reason is not null
    and (
      m.match_reason in ('always_in_jurisdiction', 'significant_decision', 'personal_data', 'special_category')
      or m.applies_to = '{}'::text[]
      or m.applies_to && v_roles
    )
  order by m.key;
end;
$$;
