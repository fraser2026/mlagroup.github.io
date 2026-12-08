-- Phase 4a: map deployer transparency (Art. 50(4)) to control 6; join maps via
-- obligation.requirement_id when the map row's requirement_id is null.

insert into public.control_requirement_map (
  control_id, obligation_id, requirement_id, is_primary, interpretation_note, display_order, is_active
)
select
  c.id,
  o.id,
  o.requirement_id,
  false,
  'Deployer disclosure for AI used with people (customer-facing).',
  30,
  true
from public.governance_controls c
join public.compliance_frameworks o on o.obligation_key = 'euaia_art50_4'
where c.control_number = 6
  and c.org_id is null
  and c.is_active
  and not exists (
    select 1
    from public.control_requirement_map m
    where m.control_id = c.id and m.obligation_id = o.id
  );

-- Prefer coalesce so obligation-linked requirements still drive controls.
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
begin
  select s.org_id,
         jsonb_array_length(coalesce(
           public.scoping_facts_effective(
             s.scoping_facts, s.risk_tier, s.purpose_category, s.data_types, s.system_type
           )->'jurisdictions',
           '[]'::jsonb
         ))
  into v_org, v_juris_n
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if not public.can_access_org(v_org) then
    raise exception 'Asset not found';
  end if;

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
  baseline as (
    select
      gc.id as control_id,
      gc.control_number,
      gc.title,
      gc.is_org_level,
      '{}'::text[] as via_requirements,
      true as baseline
    from public.governance_controls gc
    where gc.is_active
      and gc.org_id is null
      and gc.control_number in (1, 2, 4)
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
