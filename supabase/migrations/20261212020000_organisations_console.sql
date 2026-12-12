-- Phase A2: Organisations console for Control Centre.
--
-- Staff can read gateway settings and guardrails for any organisation, list orgs with
-- useful counts in one call, and change prompt capture for a single organisation with
-- typed confirmation in the UI and a dual audit trail.

-- ---------------------------------------------------------------------------
-- Read access for MLA staff (writes stay on SECURITY DEFINER RPCs)
-- ---------------------------------------------------------------------------

drop policy if exists org_gateway_settings_select_admin on public.org_gateway_settings;
create policy org_gateway_settings_select_admin
  on public.org_gateway_settings
  for select
  to authenticated
  using (public.is_mla_admin());

drop policy if exists org_guardrails_select_admin on public.org_guardrails;
create policy org_guardrails_select_admin
  on public.org_guardrails
  for select
  to authenticated
  using (public.is_mla_admin());

-- ---------------------------------------------------------------------------
-- Organisation directory summary (one round trip for the list page)
-- ---------------------------------------------------------------------------

create or replace function public.admin_organisation_summary()
returns table (
  id uuid,
  name text,
  is_demo boolean,
  plan text,
  subscription_status text,
  sector text,
  created_at timestamptz,
  member_count bigint,
  asset_count bigint,
  route_via_ai_gateway boolean,
  capture_content boolean,
  content_retention_days integer,
  fail_mode text,
  zero_retention boolean,
  pending_posture integer,
  pending_support integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_mla_admin() then
    raise exception 'Only RegAnchor staff can list organisations.';
  end if;

  return query
  select
    o.id,
    o.name,
    coalesce(o.is_demo, false) as is_demo,
    o.plan,
    o.subscription_status,
    o.sector,
    o.created_at,
    (select count(*)::bigint from public.org_members m where m.org_id = o.id) as member_count,
    (select count(*)::bigint from public.ai_systems a where a.org_id = o.id and a.deleted_at is null) as asset_count,
    coalesce(s.route_via_ai_gateway, false) as route_via_ai_gateway,
    coalesce(s.capture_content, false) as capture_content,
    coalesce(s.content_retention_days, 30) as content_retention_days,
    coalesce(s.fail_mode, 'open') as fail_mode,
    exists (
      select 1 from public.org_guardrails g
      where g.org_id = o.id and g.key = 'zero_retention' and g.mode = 'block'
    ) as zero_retention,
    (
      select count(*)::integer from public.org_posture_requests r
      where r.org_id = o.id and r.status = 'pending'
    ) as pending_posture,
    (
      select count(*)::integer from public.support_requests sr
      where sr.org_id = o.id and sr.status = 'open'
    ) as pending_support
  from public.organisations o
  left join public.org_gateway_settings s on s.org_id = o.id
  order by coalesce(o.is_demo, false), lower(o.name);
end;
$$;

revoke execute on function public.admin_organisation_summary() from public, anon;
grant execute on function public.admin_organisation_summary() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Guarded prompt capture control (per organisation, never global)
-- ---------------------------------------------------------------------------

create or replace function public.set_org_prompt_capture(
  p_org_id uuid,
  p_enabled boolean,
  p_retention_days integer default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before jsonb;
  v_after jsonb;
  v_retention integer;
  v_capture boolean;
  v_current_retention integer;
  v_action text;
  v_client_action text;
begin
  if v_uid is null or not public.has_mla_role(array['founder', 'ops_support']) then
    raise exception 'Only RegAnchor founder or ops support staff can change prompt capture.';
  end if;

  if p_org_id is null then
    raise exception 'Organisation is required.';
  end if;

  if not exists (select 1 from public.organisations o where o.id = p_org_id) then
    raise exception 'Organisation not found.';
  end if;

  if v_reason is null then
    raise exception 'Enter a reason for this change.';
  end if;

  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason under 500 characters.';
  end if;

  if p_enabled is null then
    raise exception 'Say whether prompt capture should be on or off.';
  end if;

  select role into v_role from public.mla_staff_roles where user_id = v_uid;

  select
    coalesce(s.capture_content, false),
    coalesce(s.content_retention_days, 30)
  into v_capture, v_current_retention
  from public.org_gateway_settings s
  where s.org_id = p_org_id;

  if not found then
    v_capture := false;
    v_current_retention := 30;
  end if;

  v_before := jsonb_build_object(
    'capture_content', v_capture,
    'content_retention_days', v_current_retention
  );

  if p_enabled then
    v_retention := coalesce(p_retention_days, v_current_retention, 30);
    if v_retention not in (7, 14, 30) then
      raise exception 'Retention period must be 7, 14 or 30 days.';
    end if;

    -- Trigger trg_org_gateway_settings_zero_retention aborts if zero_retention is block.
    insert into public.org_gateway_settings (org_id, capture_content, content_retention_days, updated_at, updated_by)
    values (p_org_id, true, v_retention, now(), v_uid)
    on conflict (org_id) do update
      set capture_content = true,
          content_retention_days = excluded.content_retention_days,
          updated_at = now(),
          updated_by = excluded.updated_by;

    v_after := jsonb_build_object('capture_content', true, 'content_retention_days', v_retention);

    if not v_capture then
      v_action := 'prompt_capture_enabled';
      v_client_action := 'gateway_posture_enabled';
    elsif v_retention is distinct from v_current_retention then
      v_action := 'prompt_capture_retention_changed';
      v_client_action := 'gateway_posture_enabled';
    else
      return jsonb_build_object(
        'org_id', p_org_id,
        'capture_content', true,
        'content_retention_days', v_retention,
        'unchanged', true
      );
    end if;
  else
    if not v_capture then
      return jsonb_build_object(
        'org_id', p_org_id,
        'capture_content', false,
        'content_retention_days', v_current_retention,
        'unchanged', true
      );
    end if;

    v_retention := v_current_retention;

    update public.org_gateway_settings
    set capture_content = false,
        updated_at = now(),
        updated_by = v_uid
    where org_id = p_org_id;

    if not found then
      insert into public.org_gateway_settings (org_id, capture_content, content_retention_days, updated_at, updated_by)
      values (p_org_id, false, v_retention, now(), v_uid);
    end if;

    v_after := jsonb_build_object('capture_content', false, 'content_retention_days', v_retention);
    v_action := 'prompt_capture_disabled';
    v_client_action := 'gateway_posture_disabled';
  end if;

  insert into public.admin_audit_log (
    actor_id, actor_role, org_id, action, target_type, target_id, reason, before_state, after_state
  )
  values (
    v_uid, v_role, p_org_id, v_action, 'organisation', p_org_id, v_reason, v_before, v_after
  );

  insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
  values (
    p_org_id,
    v_uid,
    v_client_action,
    'organisation',
    p_org_id,
    jsonb_strip_nulls(jsonb_build_object(
      'request_type', 'prompt_capture',
      'content_retention_days', case when p_enabled then v_retention else null end,
      'source', 'control_centre',
      'reason', v_reason
    ))
  );

  return jsonb_build_object(
    'org_id', p_org_id,
    'capture_content', p_enabled,
    'content_retention_days', v_retention,
    'action', v_action
  );
end;
$$;

revoke execute on function public.set_org_prompt_capture(uuid, boolean, integer, text) from public, anon;
grant execute on function public.set_org_prompt_capture(uuid, boolean, integer, text) to authenticated, service_role;
