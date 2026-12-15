-- Applicability baseline: customer-facing assets always require C6 Transparency,
-- even when EU Art. 50 is not in the applicable jurisdiction set (e.g. UK-only).
-- Maturity scores still do not insert controls.

create or replace function public.asset_required_controls(
  p_system_id uuid,
  p_as_of date default current_date
)
returns table (
  control_id uuid,
  control_number int,
  title text,
  is_org_level boolean,
  via_requirements text[],
  baseline boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_juris_n int;
  v_customer boolean := false;
  v_eff jsonb;
begin
  select s.org_id,
         public.scoping_facts_effective(
           s.scoping_facts, s.risk_tier, s.purpose_category, s.data_types, s.system_type
         )
  into v_org, v_eff
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if not public.can_access_org(v_org) then
    raise exception 'Asset not found';
  end if;

  v_juris_n := jsonb_array_length(coalesce(v_eff->'jurisdictions', '[]'::jsonb));
  v_customer := coalesce((v_eff->>'customer_facing')::boolean, false);

  if coalesce(v_juris_n, 0) = 0 then
    return;
  end if;

  return query
  with applicable as (
    select r.requirement_id, r.key
    from public.asset_applicable_requirements(p_system_id, p_as_of) r
  ),
  from_map as (
    select
      gc.id as control_id,
      gc.control_number,
      gc.title,
      gc.is_org_level,
      array_agg(distinct a.key order by a.key) as via_requirements,
      false as baseline
    from applicable a
    join public.control_requirement_map crm
      on coalesce(crm.is_active, true)
    left join public.compliance_frameworks f on f.id = crm.obligation_id
    join public.governance_controls gc
      on gc.id = crm.control_id
     and gc.is_active
     and gc.org_id is null
    where coalesce(crm.requirement_id, f.requirement_id) = a.requirement_id
    group by gc.id, gc.control_number, gc.title, gc.is_org_level
  ),
  baseline_nums as (
    select unnest(
      case
        when v_customer then array[1, 2, 4, 6]
        else array[1, 2, 4]
      end
    ) as control_number
  ),
  baseline as (
    select
      gc.id as control_id,
      gc.control_number,
      gc.title,
      gc.is_org_level,
      '{}'::text[] as via_requirements,
      true as baseline
    from public.governance_controls gc
    join baseline_nums n on n.control_number = gc.control_number
    where gc.is_active
      and gc.org_id is null
      and not exists (select 1 from from_map f where f.control_id = gc.id)
  ),
  combined as (
    select * from from_map
    union all
    select * from baseline
  )
  select c.control_id, c.control_number, c.title, c.is_org_level, c.via_requirements, c.baseline
  from combined c
  order by c.control_number nulls last, c.title;
end;
$$;

comment on function public.asset_required_controls(uuid, date) is
  'Controls required by applicable requirements plus baseline C1/C2/C4, and C6 when customer-facing.';
