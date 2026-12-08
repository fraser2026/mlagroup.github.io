-- Phase 4a: asset scoping facts + server-side applicability derive (read / dry-run).
-- Does not re-assign control_assignments (Decision 2 still open). Browser trigger_rules
-- stay in place until a later 4.x step flips assignment to these functions.

-- ---------------------------------------------------------------- asset facts

alter table public.ai_systems
  add column if not exists scoping_facts jsonb not null default '{}'::jsonb;

alter table public.ai_systems
  add column if not exists scoping_status text not null default 'unset';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ai_systems_scoping_status_check'
  ) then
    alter table public.ai_systems
      add constraint ai_systems_scoping_status_check
      check (scoping_status in ('unset', 'inferred', 'confirmed', 'needs_rescope'));
  end if;
end $$;

comment on column public.ai_systems.scoping_facts is
  'Phase 4 scoping facts (not maturity). Keys: roles[], jurisdictions[], annex_iii[], personal_data, special_category_data, customer_facing, significant_automated_decision, prohibited_screen_cleared, accountable_smf_name, accountable_smf_ref, intended_purpose, provider_instructions_on_file, workers_notice_given, eu_art22_exception, inferred_from_assessment_id, inferred_at.';

comment on column public.ai_systems.scoping_status is
  'unset: no facts yet. inferred: filled from assessment / asset fields. confirmed: human confirmed. needs_rescope: facts incomplete for applicability.';

create index if not exists ai_systems_scoping_status_idx
  on public.ai_systems (scoping_status)
  where deleted_at is null;

-- ---------------------------------------------------------------- requirement applicability rules

alter table reg.requirements
  add column if not exists applicability jsonb not null default '{}'::jsonb;

comment on column reg.requirements.applicability is
  'Optional match rules beyond applies_to / jurisdictions / risk_tiers. Keys: require_annex_iii_any text[], require_personal_data bool, require_special_category bool, require_customer_facing bool, require_significant_decision bool, always_in_jurisdiction bool.';

-- Seed rules for research gaps 3, 4 and the prohibited screen.
update reg.requirements set applicability = jsonb_build_object(
  'always_in_jurisdiction', true
) where key in ('eu_ai_act:art5', 'eu_ai_act:art5(1)(ba)-(bb)');

update reg.requirements set applicability = jsonb_build_object(
  'require_annex_iii_any', jsonb_build_array('5b', '5c')
) where key in (
  'eu_ai_act:annex3(5)(b)',
  'eu_ai_act:annex3(5)(c)',
  'eu_ai_act:art27'
);

update reg.requirements set applicability = jsonb_build_object(
  'require_annex_iii_any', jsonb_build_array('4', '5b', '5c')
) where key like 'eu_ai_act:art26%' or key in ('eu_ai_act:art26', 'eu_ai_act:art86', 'eu_ai_act:art6');

update reg.requirements set applicability = jsonb_build_object(
  'require_annex_iii_any', jsonb_build_array('4')
) where key = 'eu_ai_act:annex3(4)';

update reg.requirements set applicability = jsonb_build_object(
  'require_significant_decision', true,
  'require_personal_data', true
) where key in (
  'uk_gdpr:art22a-22d',
  'uk_gdpr:art22b',
  'uk_gdpr:art22c',
  'eu_gdpr:art22'
);

update reg.requirements set applicability = jsonb_build_object(
  'require_customer_facing', true
) where key like 'eu_ai_act:art50%';

update reg.requirements set applicability = jsonb_build_object(
  'require_personal_data', true
) where key in (
  'uk_gdpr:art5',
  'uk_gdpr:art35',
  'eu_gdpr:art5'
);

-- ---------------------------------------------------------------- helpers

create or replace function public.scoping_facts_effective(
  p_facts jsonb,
  p_risk_tier text,
  p_purpose text,
  p_data_types jsonb,
  p_system_type text
)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v jsonb := coalesce(p_facts, '{}'::jsonb);
  v_roles text[];
  v_juris text[];
  v_annex text[];
  v_personal boolean;
  v_special boolean;
  v_customer boolean;
  v_decision boolean;
begin
  select coalesce(array(select jsonb_array_elements_text(v->'roles')), '{}') into v_roles;
  select coalesce(array(select jsonb_array_elements_text(v->'jurisdictions')), '{}') into v_juris;
  select coalesce(array(select jsonb_array_elements_text(v->'annex_iii')), '{}') into v_annex;

  if v_roles = '{}'::text[] then
    if p_system_type in ('in_house', 'hybrid') then
      v_roles := array['deployer', 'provider'];
    elsif p_system_type = 'third_party' then
      v_roles := array['deployer'];
    else
      v_roles := array['deployer'];
    end if;
  end if;

  v_personal := case
    when v ? 'personal_data' and jsonb_typeof(v->'personal_data') = 'boolean' then (v->>'personal_data')::boolean
    when p_data_types is not null and jsonb_typeof(p_data_types) = 'array' and jsonb_array_length(p_data_types) > 0 then true
    else false
  end;

  v_special := case
    when v ? 'special_category_data' and jsonb_typeof(v->'special_category_data') = 'boolean'
      then (v->>'special_category_data')::boolean
    else false
  end;

  if v_personal and not ('controller' = any (v_roles)) then
    v_roles := v_roles || array['controller'];
  end if;

  v_customer := case
    when v ? 'customer_facing' and jsonb_typeof(v->'customer_facing') = 'boolean'
      then (v->>'customer_facing')::boolean
    when p_purpose in ('customer_service', 'customer_facing', 'external') then true
    else false
  end;

  v_decision := case
    when v ? 'significant_automated_decision' and jsonb_typeof(v->'significant_automated_decision') = 'boolean'
      then (v->>'significant_automated_decision')::boolean
    else false
  end;

  return jsonb_strip_nulls(jsonb_build_object(
    'roles', to_jsonb(v_roles),
    'jurisdictions', to_jsonb(v_juris),
    'annex_iii', to_jsonb(v_annex),
    'personal_data', v_personal,
    'special_category_data', v_special,
    'customer_facing', v_customer,
    'significant_automated_decision', v_decision,
    'prohibited_screen_cleared', v->'prohibited_screen_cleared',
    'accountable_smf_name', v->'accountable_smf_name',
    'accountable_smf_ref', v->'accountable_smf_ref',
    'intended_purpose', v->'intended_purpose',
    'provider_instructions_on_file', v->'provider_instructions_on_file',
    'workers_notice_given', v->'workers_notice_given',
    'eu_art22_exception', v->'eu_art22_exception',
    'risk_tier', p_risk_tier,
    'inferred_from_assessment_id', v->'inferred_from_assessment_id',
    'inferred_at', v->'inferred_at'
  ));
end;
$$;

revoke all on function public.scoping_facts_effective(jsonb, text, text, jsonb, text) from public;
grant execute on function public.scoping_facts_effective(jsonb, text, text, jsonb, text) to authenticated, service_role;

-- Infer facts from the latest submitted assessment scores + asset fields.
-- Scores are maturity (higher = better); low scores on impact/data questions imply stronger facts.
create or replace function public.infer_asset_scoping_facts(
  p_system_id uuid,
  p_write boolean default false
)
returns jsonb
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
begin
  select s.org_id, s.scoping_facts, s.scoping_status, s.risk_tier, s.purpose_category, s.data_types, s.system_type
  into v_org, v_facts, v_status, v_risk, v_purpose, v_data, v_stype
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if v_org is null or not (public.is_org_member(v_org) or public.is_mla_admin()) then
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

  -- High-risk tier without an Annex III point cannot drive Art. 26 / 27 / 86 precisely.
  v_complete := jsonb_array_length(coalesce(v_out->'jurisdictions', '[]'::jsonb)) > 0
    and not (
      coalesce(v_risk, '') in ('high', 'unacceptable')
      and jsonb_array_length(coalesce(v_out->'annex_iii', '[]'::jsonb)) = 0
    );

  if p_write and v_status in ('unset', 'inferred', 'needs_rescope') then
    update public.ai_systems
    set scoping_facts = v_out,
        scoping_status = case when v_complete then 'inferred' else 'needs_rescope' end,
        updated_at = now()
    where id = p_system_id;
  end if;

  return public.scoping_facts_effective(v_out, v_risk, v_purpose, v_data, v_stype)
    || jsonb_build_object(
         'scoping_status', case when v_complete then 'inferred' else 'needs_rescope' end,
         'assessment_id', v_assess,
         'complete', v_complete
       );
end;
$$;

revoke all on function public.infer_asset_scoping_facts(uuid, boolean) from public;
grant execute on function public.infer_asset_scoping_facts(uuid, boolean) to authenticated, service_role;

create or replace function public.set_asset_scoping_facts(
  p_system_id uuid,
  p_facts jsonb,
  p_status text default 'confirmed'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_risk text;
  v_purpose text;
  v_data jsonb;
  v_stype text;
  v_status text;
  v_eff jsonb;
begin
  if p_status is null or p_status not in ('inferred', 'confirmed', 'needs_rescope') then
    raise exception 'Invalid scoping_status';
  end if;

  select s.org_id, s.risk_tier, s.purpose_category, s.data_types, s.system_type
  into v_org, v_risk, v_purpose, v_data, v_stype
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if v_org is null or not (public.is_org_member(v_org) or public.is_mla_admin()) then
    raise exception 'Asset not found';
  end if;

  v_eff := public.scoping_facts_effective(p_facts, v_risk, v_purpose, v_data, v_stype);
  v_status := p_status;
  if jsonb_array_length(coalesce(v_eff->'jurisdictions', '[]'::jsonb)) = 0 then
    v_status := 'needs_rescope';
  end if;

  update public.ai_systems
  set scoping_facts = coalesce(p_facts, '{}'::jsonb),
      scoping_status = v_status,
      updated_at = now()
  where id = p_system_id;

  return v_eff || jsonb_build_object('scoping_status', v_status);
end;
$$;

revoke all on function public.set_asset_scoping_facts(uuid, jsonb, text) from public;
grant execute on function public.set_asset_scoping_facts(uuid, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------- derive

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

  if v_org is null or not (public.is_org_member(v_org) or public.is_mla_admin()) then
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
        when coalesce(r.applicability, '{}'::jsonb) = '{}'::jsonb
          and (
            r.applies_to = '{}'::text[]
            or r.applies_to && v_roles
          )
          and (
            r.risk_tiers is null
            or r.risk_tiers && array['prohibited']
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
          then 'metadata'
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
      -- Role gate except for always_in_jurisdiction and pure data-protection matches
      m.match_reason in ('always_in_jurisdiction', 'significant_decision', 'personal_data', 'special_category')
      or m.applies_to = '{}'::text[]
      or m.applies_to && v_roles
    )
  order by m.key;
end;
$$;

revoke all on function public.asset_applicable_requirements(uuid, date) from public;
grant execute on function public.asset_applicable_requirements(uuid, date) to authenticated, service_role;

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

  if v_org is null or not (public.is_org_member(v_org) or public.is_mla_admin()) then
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
      on crm.requirement_id = a.requirement_id
     and coalesce(crm.is_active, true)
    join public.governance_controls gc
      on gc.id = crm.control_id
     and gc.is_active
     and gc.org_id is null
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

revoke all on function public.asset_required_controls(uuid, date) from public;
grant execute on function public.asset_required_controls(uuid, date) to authenticated, service_role;

-- Dry-run: compare required controls to current assignments. Never writes assignments.
create or replace function public.asset_applicability_diff(
  p_system_id uuid,
  p_as_of date default current_date
)
returns table (
  control_id uuid,
  control_number int,
  title text,
  is_org_level boolean,
  action text,
  via_requirements text[],
  current_status text,
  triggered_by text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  select s.org_id into v_org
  from public.ai_systems s
  where s.id = p_system_id and s.deleted_at is null;

  if v_org is null or not (public.is_org_member(v_org) or public.is_mla_admin()) then
    raise exception 'Asset not found';
  end if;

  return query
  with required as (
    select *
    from public.asset_required_controls(p_system_id, p_as_of)
  ),
  assigned as (
    select ca.control_id, ca.status, ca.triggered_by
    from public.control_assignments ca
    where ca.org_id = v_org
      and (
        ca.system_id = p_system_id
        or (ca.system_id is null and exists (
          select 1 from required r where r.control_id = ca.control_id and r.is_org_level
        ))
      )
  ),
  diff as (
    select
      r.control_id,
      r.control_number,
      r.title,
      r.is_org_level,
      case when a.control_id is null then 'would_add' else 'matched' end as action,
      r.via_requirements,
      a.status as current_status,
      a.triggered_by
    from required r
    left join assigned a on a.control_id = r.control_id
    union all
    select
      gc.id,
      gc.control_number,
      gc.title,
      gc.is_org_level,
      'assigned_not_required',
      '{}'::text[],
      ca.status,
      ca.triggered_by
    from public.control_assignments ca
    join public.governance_controls gc on gc.id = ca.control_id
    where ca.org_id = v_org
      and ca.system_id = p_system_id
      and not exists (select 1 from required r where r.control_id = ca.control_id)
  )
  select d.control_id, d.control_number, d.title, d.is_org_level, d.action, d.via_requirements, d.current_status, d.triggered_by
  from diff d
  order by d.action, d.control_number nulls last;
end;
$$;

revoke all on function public.asset_applicability_diff(uuid, date) from public;
grant execute on function public.asset_applicability_diff(uuid, date) to authenticated, service_role;

-- MLA admin overview for Control Centre.
create or replace function public.reg_admin_applicability_overview(
  p_limit int default 40
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 40), 100));
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can inspect applicability';
  end if;

  return jsonb_build_object(
    'counts', (
      select jsonb_build_object(
        'assets', count(*) filter (where deleted_at is null),
        'unset', count(*) filter (where deleted_at is null and scoping_status = 'unset'),
        'inferred', count(*) filter (where deleted_at is null and scoping_status = 'inferred'),
        'confirmed', count(*) filter (where deleted_at is null and scoping_status = 'confirmed'),
        'needs_rescope', count(*) filter (where deleted_at is null and scoping_status = 'needs_rescope')
      )
      from public.ai_systems
    ),
    'samples', coalesce((
      select jsonb_agg(row_to_json(x)::jsonb order by x.name)
      from (
        select
          s.id,
          s.name,
          o.name as org_name,
          s.scoping_status,
          s.risk_tier,
          s.purpose_category,
          (
            select count(*)::int
            from public.asset_applicability_diff(s.id) d
            where d.action = 'would_add'
          ) as would_add,
          (
            select count(*)::int
            from public.asset_applicability_diff(s.id) d
            where d.action = 'matched'
          ) as matched,
          (
            select count(*)::int
            from public.asset_applicability_diff(s.id) d
            where d.action = 'assigned_not_required'
          ) as assigned_not_required
        from public.ai_systems s
        join public.organisations o on o.id = s.org_id
        where s.deleted_at is null
        order by s.updated_at desc nulls last
        limit v_limit
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.reg_admin_applicability_overview(int) from public;
grant execute on function public.reg_admin_applicability_overview(int) to authenticated, service_role;

create or replace function public.reg_admin_applicability_asset(
  p_system_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.ai_systems%rowtype;
  v_eff jsonb;
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can inspect applicability';
  end if;

  select * into v_row
  from public.ai_systems
  where id = p_system_id and deleted_at is null;

  if v_row.id is null then
    raise exception 'Asset not found';
  end if;

  v_eff := public.scoping_facts_effective(
    v_row.scoping_facts, v_row.risk_tier, v_row.purpose_category, v_row.data_types, v_row.system_type
  );

  return jsonb_build_object(
    'asset', jsonb_build_object(
      'id', v_row.id,
      'name', v_row.name,
      'org_id', v_row.org_id,
      'risk_tier', v_row.risk_tier,
      'purpose_category', v_row.purpose_category,
      'system_type', v_row.system_type,
      'scoping_status', v_row.scoping_status,
      'scoping_facts', v_row.scoping_facts,
      'effective_facts', v_eff
    ),
    'requirements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', r.key,
        'citation', r.citation,
        'title', r.title,
        'match_reason', r.match_reason,
        'effective_from', r.effective_from
      ) order by r.key)
      from public.asset_applicable_requirements(p_system_id) r
    ), '[]'::jsonb),
    'diff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'control_number', d.control_number,
        'title', d.title,
        'is_org_level', d.is_org_level,
        'action', d.action,
        'via_requirements', d.via_requirements,
        'current_status', d.current_status,
        'triggered_by', d.triggered_by
      ) order by d.action, d.control_number nulls last)
      from public.asset_applicability_diff(p_system_id) d
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.reg_admin_applicability_asset(uuid) from public;
grant execute on function public.reg_admin_applicability_asset(uuid) to authenticated, service_role;

create or replace function public.reg_admin_infer_scoping_facts(
  p_system_id uuid,
  p_write boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_mla_admin() then
    raise exception 'Only MLA admins can infer scoping facts here';
  end if;
  return public.infer_asset_scoping_facts(p_system_id, p_write);
end;
$$;

revoke all on function public.reg_admin_infer_scoping_facts(uuid, boolean) from public;
grant execute on function public.reg_admin_infer_scoping_facts(uuid, boolean) to authenticated, service_role;
