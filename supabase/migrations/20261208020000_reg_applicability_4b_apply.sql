-- Phase 4b / Decision 2: apply applicability by inserting missing required controls.
-- Does not remove existing assignments (assessment extras stay; UI labels them).
-- triggered_by = 'applicability' so the client can show "Required by scoping".

alter table public.control_assignments
  drop constraint if exists control_assignments_triggered_by_check;

alter table public.control_assignments
  add constraint control_assignments_triggered_by_check
  check (triggered_by = any (array['assessment', 'manual', 'auto', 'applicability']));

create or replace function public.apply_asset_applicability(
  p_system_id uuid,
  p_as_of date default current_date
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_status text;
  v_juris_n int;
  v_added jsonb := '[]'::jsonb;
  v_row record;
  v_sid uuid;
  v_n int := 0;
begin
  select s.org_id, s.scoping_status,
         jsonb_array_length(coalesce(
           public.scoping_facts_effective(
             s.scoping_facts, s.risk_tier, s.purpose_category, s.data_types, s.system_type
           )->'jurisdictions',
           '[]'::jsonb
         ))
  into v_org, v_status, v_juris_n
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if not public.can_access_org(v_org) then
    raise exception 'Asset not found';
  end if;

  -- Clients must be org members (MLA admin / service still allowed via can_access_org).
  if not (
    public.is_org_member(v_org)
    or public.is_mla_admin()
    or coalesce(auth.role(), '') = 'service_role'
    or current_user in ('postgres', 'supabase_admin')
  ) then
    raise exception 'Asset not found';
  end if;

  if coalesce(v_juris_n, 0) = 0 then
    raise exception 'Set at least one jurisdiction before applying controls';
  end if;

  if v_status = 'unset' then
    raise exception 'Save or infer scoping facts before applying controls';
  end if;

  for v_row in
    select d.control_id, d.control_number, d.title, d.is_org_level, d.via_requirements
    from public.asset_applicability_diff(p_system_id, p_as_of) d
    where d.action = 'would_add'
    order by d.control_number nulls last
  loop
    v_sid := case when v_row.is_org_level then null else p_system_id end;

    with ins as (
      insert into public.control_assignments (
        control_id, org_id, system_id, status, triggered_by, triggered_at, notes
      )
      values (
        v_row.control_id,
        v_org,
        v_sid,
        'not_started',
        'applicability',
        now(),
        case
          when cardinality(v_row.via_requirements) > 0
            then 'Required by scoping · ' || array_to_string(v_row.via_requirements, ', ')
          when v_row.is_org_level
            then 'Required by scoping · organisation baseline'
          else 'Required by scoping'
        end
      )
      on conflict do nothing
      returning id
    )
    select count(*)::int into v_n from ins;

    if v_n > 0 then
      v_added := v_added || jsonb_build_array(jsonb_build_object(
        'control_id', v_row.control_id,
        'control_number', v_row.control_number,
        'title', v_row.title,
        'is_org_level', v_row.is_org_level,
        'via_requirements', to_jsonb(v_row.via_requirements)
      ));
    end if;
  end loop;

  v_n := jsonb_array_length(v_added);

  return jsonb_build_object(
    'system_id', p_system_id,
    'added_count', v_n,
    'added', v_added,
    'diff_after', coalesce((
      select jsonb_agg(jsonb_build_object(
        'control_number', d.control_number,
        'title', d.title,
        'action', d.action,
        'via_requirements', d.via_requirements,
        'triggered_by', d.triggered_by
      ) order by d.action, d.control_number nulls last)
      from public.asset_applicability_diff(p_system_id, p_as_of) d
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.apply_asset_applicability(uuid, date) from public;
grant execute on function public.apply_asset_applicability(uuid, date) to authenticated, service_role;

comment on function public.apply_asset_applicability(uuid, date) is
  'Decision 2: insert missing controls required by scoping facts. Does not remove existing assignments.';
