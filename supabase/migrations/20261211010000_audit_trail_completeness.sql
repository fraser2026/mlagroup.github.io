-- Audit trail completeness:
-- 1. Log scoping fact updates, inferences, and applicability control additions to registry_audit_log.
-- 2. Enrich control_status_updated and evidence_reviewed audit payloads with control + system context.
-- 3. Log evidence_uploaded on INSERT into evidence_uploads.
-- 4. Add asset_audit_log(p_system_id) RPC so an asset's Audit log tab includes direct asset events,
--    control_assignment events, and evidence_upload events for that asset.

-- 1a. set_asset_scoping_facts with audit log entry
create or replace function public.set_asset_scoping_facts(
  p_system_id uuid,
  p_facts jsonb,
  p_status text default 'confirmed'::text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_org uuid;
  v_name text;
  v_old_facts jsonb;
  v_old_status text;
  v_risk text;
  v_purpose text;
  v_data jsonb;
  v_stype text;
  v_status text;
  v_eff jsonb;
  v_new_facts jsonb;
  v_changed_keys text[];
begin
  if p_status is null or p_status not in ('inferred', 'confirmed', 'needs_rescope') then
    raise exception 'Invalid scoping_status';
  end if;

  select s.org_id, s.name, s.scoping_facts, s.scoping_status, s.risk_tier, s.purpose_category, s.data_types, s.system_type
  into v_org, v_name, v_old_facts, v_old_status, v_risk, v_purpose, v_data, v_stype
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if not public.can_access_org(v_org) then
    raise exception 'Asset not found';
  end if;

  v_new_facts := coalesce(p_facts, '{}'::jsonb);
  v_eff := public.scoping_facts_effective(v_new_facts, v_risk, v_purpose, v_data, v_stype);
  v_status := p_status;
  if jsonb_array_length(coalesce(v_eff->'jurisdictions', '[]'::jsonb)) = 0 then
    v_status := 'needs_rescope';
  end if;

  update public.ai_systems
  set scoping_facts = v_new_facts,
      scoping_status = v_status,
      updated_at = now()
  where id = p_system_id;

  select array_agg(k order by k)
  into v_changed_keys
  from (
    select k from jsonb_object_keys(coalesce(v_old_facts, '{}'::jsonb)) as k
    union
    select k from jsonb_object_keys(v_new_facts) as k
  ) keys
  where coalesce(v_old_facts, '{}'::jsonb)->k is distinct from v_new_facts->k;

  if coalesce(cardinality(v_changed_keys), 0) > 0 or v_old_status is distinct from v_status then
    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      v_org,
      auth.uid(),
      'scoping_facts_updated',
      'ai_system',
      p_system_id,
      jsonb_build_object(
        '_system_name', v_name,
        'from_status', v_old_status,
        'to_status', v_status,
        'changed_fields', coalesce(to_jsonb(v_changed_keys), '[]'::jsonb),
        'jurisdictions', coalesce(v_eff->'jurisdictions', '[]'::jsonb),
        'roles', coalesce(v_eff->'roles', '[]'::jsonb)
      )
    );
  end if;

  return v_eff || jsonb_build_object('scoping_status', v_status);
end;
$function$;

-- 1b. infer_asset_scoping_facts with audit log entry when p_write = true
create or replace function public.infer_asset_scoping_facts(
  p_system_id uuid,
  p_write boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_org uuid;
  v_name text;
  v_facts jsonb;
  v_status text;
  v_risk text;
  v_purpose text;
  v_data jsonb;
  v_stype text;
  v_assess uuid;
  v_resp jsonb;
  v_q11 int;
  v_q12 int;
  v_q13 int;
  v_q21 int;
  v_q71 int;
  v_roles text[];
  v_out jsonb;
  v_complete boolean;
  v_next_status text;
begin
  select s.org_id, s.name, s.scoping_facts, s.scoping_status, s.risk_tier, s.purpose_category, s.data_types, s.system_type
  into v_org, v_name, v_facts, v_status, v_risk, v_purpose, v_data, v_stype
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if not public.can_access_org(v_org) then
    raise exception 'Asset not found';
  end if;

  select a.id, a.responses
  into v_assess, v_resp
  from public.registry_assessments a
  where a.system_id = p_system_id and a.status = 'submitted'
  order by coalesce(a.completed_at, a.created_at) desc
  limit 1;

  v_q11 := nullif(v_resp->>'q1_1', '')::int;
  v_q12 := nullif(v_resp->>'q1_2', '')::int;
  v_q13 := nullif(v_resp->>'q1_3', '')::int;
  v_q21 := nullif(v_resp->>'q2_1', '')::int;
  v_q71 := nullif(v_resp->>'q7_1', '')::int;

  if v_q71 is null then
    v_roles := case
      when v_stype in ('in_house', 'hybrid') then array['deployer', 'provider']
      else array['deployer']
    end;
  elsif v_q71 >= 2 then
    v_roles := array['deployer', 'provider'];
  else
    v_roles := array['deployer'];
  end if;

  v_out := jsonb_build_object(
    'roles', to_jsonb(v_roles),
    'jurisdictions', coalesce(v_facts->'jurisdictions', '[]'::jsonb),
    'annex_iii', coalesce(v_facts->'annex_iii', '[]'::jsonb),
    'personal_data', coalesce(v_q21 is not null and v_q21 <= 2, false),
    'special_category_data', coalesce(v_q21 = 1, false),
    'customer_facing', coalesce(v_q12 is not null and v_q12 <= 1, false),
    'significant_automated_decision', coalesce(
      (v_q11 is not null and v_q11 <= 1) or (v_q13 is not null and v_q13 <= 1),
      false
    ),
    'prohibited_screen_cleared', v_facts->'prohibited_screen_cleared',
    'accountable_smf_name', v_facts->'accountable_smf_name',
    'accountable_smf_ref', v_facts->'accountable_smf_ref',
    'intended_purpose', coalesce(v_facts->'intended_purpose', to_jsonb(v_purpose)),
    'provider_instructions_on_file', v_facts->'provider_instructions_on_file',
    'workers_notice_given', v_facts->'workers_notice_given',
    'eu_art22_exception', v_facts->'eu_art22_exception',
    'inferred_from_assessment_id', to_jsonb(v_assess),
    'inferred_at', to_jsonb(now())
  );

  if (v_out->>'personal_data')::boolean then
    v_out := jsonb_set(v_out, '{roles}', to_jsonb(v_roles || array['controller']));
  end if;

  v_complete := jsonb_array_length(coalesce(v_out->'jurisdictions', '[]'::jsonb)) > 0
    and not (
      coalesce(v_risk, '') in ('high', 'unacceptable')
      and jsonb_array_length(coalesce(v_out->'annex_iii', '[]'::jsonb)) = 0
    );

  v_next_status := case when v_complete then 'inferred' else 'needs_rescope' end;

  if p_write and v_status in ('unset', 'inferred', 'needs_rescope') then
    update public.ai_systems
    set scoping_facts = v_out,
        scoping_status = v_next_status,
        updated_at = now()
    where id = p_system_id;

    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      v_org,
      auth.uid(),
      'scoping_facts_inferred',
      'ai_system',
      p_system_id,
      jsonb_build_object(
        '_system_name', v_name,
        'from_status', v_status,
        'to_status', v_next_status,
        'assessment_id', v_assess
      )
    );
  end if;

  return public.scoping_facts_effective(v_out, v_risk, v_purpose, v_data, v_stype)
    || jsonb_build_object(
         'scoping_status', v_next_status,
         'assessment_id', v_assess,
         'complete', v_complete
       );
end;
$function$;

-- 1c. apply_asset_applicability with audit log entry when controls are added
create or replace function public.apply_asset_applicability(
  p_system_id uuid,
  p_as_of date default current_date
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_org uuid;
  v_name text;
  v_status text;
  v_juris_n int;
  v_added jsonb := '[]'::jsonb;
  v_row record;
  v_sid uuid;
  v_n int := 0;
begin
  select s.org_id, s.name, s.scoping_status,
         jsonb_array_length(coalesce(
           public.scoping_facts_effective(
             s.scoping_facts, s.risk_tier, s.purpose_category, s.data_types, s.system_type
           )->'jurisdictions',
           '[]'::jsonb
         ))
  into v_org, v_name, v_status, v_juris_n
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if not public.can_access_org(v_org) then
    raise exception 'Asset not found';
  end if;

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

  if v_n > 0 then
    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      v_org,
      auth.uid(),
      'applicability_controls_applied',
      'ai_system',
      p_system_id,
      jsonb_build_object(
        '_system_name', v_name,
        'added_count', v_n,
        'added', v_added
      )
    );
  end if;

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
$function$;

-- 2. Enrich control_status_updated and evidence_reviewed audit triggers with control label + system_id
create or replace function public.fn_control_status_audit()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ctrl text;
begin
  if new.status is distinct from old.status
     or new.status_mode is distinct from old.status_mode then
    select case
      when gc.control_number is not null then 'Control ' || gc.control_number || ': ' || gc.title
      else gc.title
    end
    into v_ctrl
    from public.governance_controls gc
    where gc.id = new.control_id;

    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      new.org_id,
      auth.uid(),
      'control_status_updated',
      'control_assignment',
      new.id,
      jsonb_build_object(
        'system_id', new.system_id,
        'control', v_ctrl,
        'from_status', old.status,
        'to_status', new.status,
        'from_mode', old.status_mode,
        'to_mode', new.status_mode
      )
    );
  end if;
  return new;
end;
$function$;

create or replace function public.fn_evidence_review_audit()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ctrl text;
  v_sid uuid;
begin
  if new.review_status is distinct from old.review_status
     or new.review_note is distinct from old.review_note then
    select ca.system_id,
           case
             when gc.control_number is not null then 'Control ' || gc.control_number || ': ' || gc.title
             else gc.title
           end
    into v_sid, v_ctrl
    from public.control_assignments ca
    join public.governance_controls gc on gc.id = ca.control_id
    where ca.id = new.control_assignment_id;

    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      new.org_id,
      coalesce(new.reviewed_by, auth.uid()),
      'evidence_reviewed',
      'evidence_upload',
      new.id,
      jsonb_build_object(
        'system_id', coalesce(new.system_id, v_sid),
        'control_assignment_id', new.control_assignment_id,
        'control', v_ctrl,
        'file_name', new.file_name,
        'from_status', old.review_status,
        'to_status', new.review_status,
        'note', new.review_note
      )
    );
    perform public.derive_control_status(new.control_assignment_id);
  end if;
  return new;
end;
$function$;

-- 3. Log evidence_uploaded on INSERT into evidence_uploads
create or replace function public.fn_evidence_upload_audit()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ctrl text;
  v_sid uuid;
begin
  select ca.system_id,
         case
           when gc.control_number is not null then 'Control ' || gc.control_number || ': ' || gc.title
           else gc.title
         end
  into v_sid, v_ctrl
  from public.control_assignments ca
  join public.governance_controls gc on gc.id = ca.control_id
  where ca.id = new.control_assignment_id;

  insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
  values (
    new.org_id,
    coalesce(new.uploaded_by, auth.uid()),
    'evidence_uploaded',
    'evidence_upload',
    new.id,
    jsonb_build_object(
      'system_id', coalesce(new.system_id, v_sid),
      'control_assignment_id', new.control_assignment_id,
      'control', v_ctrl,
      'file_name', new.file_name
    )
  );
  return new;
end;
$function$;

drop trigger if exists trg_evidence_upload_audit on public.evidence_uploads;
create trigger trg_evidence_upload_audit
  after insert on public.evidence_uploads
  for each row execute function public.fn_evidence_upload_audit();

-- 4. Unified asset_audit_log RPC (direct asset + its control_assignments + its evidence_uploads)
create or replace function public.asset_audit_log(p_system_id uuid)
returns setof public.registry_audit_log
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_org uuid;
begin
  select s.org_id into v_org
  from public.ai_systems s
  where s.id = p_system_id;

  if v_org is null or not public.can_access_org(v_org) then
    return;
  end if;

  return query
  select r.*
  from public.registry_audit_log r
  where r.org_id = v_org
    and (
      r.entity_id = p_system_id
      or (
        r.entity_type = 'control_assignment'
        and r.entity_id in (
          select ca.id from public.control_assignments ca where ca.system_id = p_system_id
        )
      )
      or (
        r.entity_type = 'evidence_upload'
        and r.entity_id in (
          select e.id
          from public.evidence_uploads e
          left join public.control_assignments ca on ca.id = e.control_assignment_id
          where e.system_id = p_system_id or ca.system_id = p_system_id
        )
      )
    )
  order by r.created_at desc
  limit 200;
end;
$function$;

grant execute on function public.asset_audit_log(uuid) to authenticated;
