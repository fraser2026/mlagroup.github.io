-- Live coverage map for Control Centre: controls ↔ obligations ↔ requirements.

create or replace function public.reg_admin_coverage_map()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_controls jsonb;
  v_obligations jsonb;
  v_unmapped text[];
  v_control_n int;
  v_obligation_n int;
  v_mapped_n int;
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can view the coverage map';
  end if;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.control_number), '[]'::jsonb),
         count(*)::int
  into v_controls, v_control_n
  from (
    select
      g.id,
      g.control_number,
      g.title,
      g.pillar,
      g.reference,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'requirement_key', r.key,
          'citation', r.citation,
          'obligation_key', f.obligation_key,
          'obligation_title', f.obligation_title,
          'framework', f.framework
        ) order by r.key)
        from public.control_requirement_map m
        join reg.requirements r on r.id = m.requirement_id
        left join public.compliance_frameworks f on f.requirement_id = r.id and f.is_active
        where m.control_id = g.id
      ), '[]'::jsonb) as links
    from public.governance_controls g
    where g.org_id is null and g.is_active
  ) x;

  select coalesce(jsonb_agg(row_to_json(o)::jsonb order by o.framework, o.obligation_key), '[]'::jsonb),
         count(*)::int,
         count(*) filter (where o.control_count > 0)::int,
         coalesce(array_agg(o.obligation_key order by o.framework, o.obligation_key)
           filter (where o.control_count = 0), '{}'::text[])
  into v_obligations, v_obligation_n, v_mapped_n, v_unmapped
  from (
    select
      f.id,
      f.framework,
      f.obligation_key,
      f.obligation_title,
      r.key as requirement_key,
      r.citation,
      (
        select count(*)::int
        from public.control_requirement_map m
        where m.requirement_id = f.requirement_id
      ) as control_count,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'control_number', g.control_number,
          'title', g.title,
          'pillar', g.pillar
        ) order by g.control_number)
        from public.control_requirement_map m
        join public.governance_controls g on g.id = m.control_id
        where m.requirement_id = f.requirement_id
          and g.org_id is null
          and g.is_active
      ), '[]'::jsonb) as controls
    from public.compliance_frameworks f
    left join reg.requirements r on r.id = f.requirement_id
    where f.is_active
  ) o;

  return jsonb_build_object(
    'controls', coalesce(v_controls, '[]'::jsonb),
    'obligations', coalesce(v_obligations, '[]'::jsonb),
    'unmapped_obligation_keys', to_jsonb(coalesce(v_unmapped, '{}'::text[])),
    'counts', jsonb_build_object(
      'controls', coalesce(v_control_n, 0),
      'obligations', coalesce(v_obligation_n, 0),
      'mapped', coalesce(v_mapped_n, 0),
      'unmapped', greatest(coalesce(v_obligation_n, 0) - coalesce(v_mapped_n, 0), 0)
    ),
    'stages', jsonb_build_array(
      jsonb_build_object('id', 'law', 'label', 'Law', 'status', 'live', 'blurb', 'Requirements and watched sources'),
      jsonb_build_object('id', 'duties', 'label', 'Duties', 'status', 'live', 'blurb', 'Obligations clients see'),
      jsonb_build_object('id', 'work', 'label', 'Work', 'status', 'live', 'blurb', 'Controls to operate and evidence'),
      jsonb_build_object('id', 'assurance', 'label', 'Assurance', 'status', 'reserved', 'blurb', 'Tests and validation'),
      jsonb_build_object('id', 'monitoring', 'label', 'Monitoring', 'status', 'reserved', 'blurb', 'Gateway evidence for controls'),
      jsonb_build_object('id', 'outputs', 'label', 'Outputs', 'status', 'reserved', 'blurb', 'Dossiers, notices, API')
    )
  );
end;
$$;

comment on function public.reg_admin_coverage_map() is
  'Catalogue coverage for the Control Centre map: live control↔obligation links plus reserved future stages.';

revoke execute on function public.reg_admin_coverage_map() from public, anon;
grant execute on function public.reg_admin_coverage_map() to authenticated;
grant execute on function public.reg_admin_coverage_map() to service_role;
