-- Impact obligations must deep-link with reg.requirements.key (e.g. fca:ai_approach),
-- not compliance_frameworks.obligation_key (e.g. fca_ai_approach).

create or replace function public.reg_admin_change_impact(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_change reg.changes;
  v_req_ids uuid[];
  v_assets jsonb;
  v_asset_n int;
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can review registry changes';
  end if;

  select * into v_change from reg.changes where id = p_id;
  if v_change.id is null then
    raise exception 'Change not found';
  end if;

  if v_change.requirement_id is not null then
    v_req_ids := array[v_change.requirement_id];
  else
    select coalesce(array_agg(r.id), '{}'::uuid[])
    into v_req_ids
    from reg.requirements r
    where r.source_id = v_change.source_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'name', a.name,
    'org_name', o.name
  ) order by a.name), '[]'::jsonb),
  count(*)::int
  into v_assets, v_asset_n
  from (
    select distinct sc.system_id
    from public.system_compliance sc
    join public.compliance_frameworks f on f.id = sc.obligation_id
    where f.requirement_id = any (v_req_ids)
  ) x
  join public.ai_systems a on a.id = x.system_id
  join public.organisations o on o.id = a.org_id;

  if v_asset_n > 40 then
    select coalesce(jsonb_agg(item), '[]'::jsonb)
    into v_assets
    from (
      select value as item
      from jsonb_array_elements(v_assets) with ordinality as t(value, ord)
      where ord <= 40
    ) capped;
  end if;

  return jsonb_build_object(
    'obligations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id,
        'key', f.obligation_key,
        'requirement_key', r.key,
        'title', f.obligation_title,
        'framework', f.framework
      ) order by f.framework, f.display_order, f.obligation_key)
      from public.compliance_frameworks f
      join reg.requirements r on r.id = f.requirement_id
      where f.requirement_id = any (v_req_ids)
    ), '[]'::jsonb),
    'controls', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id,
        'number', g.control_number,
        'title', g.title,
        'reference', g.reference
      ) order by g.control_number nulls last, g.title)
      from (
        select distinct m.control_id
        from public.control_requirement_map m
        where m.requirement_id = any (v_req_ids)
      ) x
      join public.governance_controls g on g.id = x.control_id
    ), '[]'::jsonb),
    'assets', coalesce(v_assets, '[]'::jsonb),
    'asset_total', coalesce(v_asset_n, 0),
    'citations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rc.id,
        'target_type', rc.target_type,
        'target_key', rc.target_key
      ) order by rc.display_order, rc.target_key)
      from public.requirement_citations rc
      where rc.requirement_id = any (v_req_ids)
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.reg_admin_change_impact(uuid) is
  'Named obligations (with requirement_key for deep links), controls, assets and citations for a watcher change.';

revoke execute on function public.reg_admin_change_impact(uuid) from public, anon;
grant execute on function public.reg_admin_change_impact(uuid) to authenticated;
grant execute on function public.reg_admin_change_impact(uuid) to service_role;
