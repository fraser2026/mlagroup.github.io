-- Phase A4: rename founder → director, fix staff-role RLS recursion, staff management RPCs.
--
-- "Director" is the official Control Centre lead role. Existing founder rows are migrated.
-- is_mla_founder() remains as a thin alias so older policies keep working until replaced.

-- ---------------------------------------------------------------------------
-- Rename role value founder → director
-- ---------------------------------------------------------------------------

alter table public.mla_staff_roles drop constraint if exists mla_staff_roles_role_check;

update public.mla_staff_roles set role = 'director' where role = 'founder';

alter table public.mla_staff_roles
  add constraint mla_staff_roles_role_check
  check (role in ('director', 'ops_support', 'regulatory_analyst'));

-- ---------------------------------------------------------------------------
-- Role helpers (security definer — no RLS recursion)
-- ---------------------------------------------------------------------------

create or replace function public.has_mla_role(p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_mla_admin()
    and exists (
      select 1
      from public.mla_staff_roles r
      where r.user_id = auth.uid()
        and r.role = any(p_roles)
    );
$$;

create or replace function public.is_mla_director()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_mla_role(array['director']);
$$;

-- Alias kept for older policies / code that still call is_mla_founder().
create or replace function public.is_mla_founder()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_mla_director();
$$;

create or replace function public.mla_staff_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select r.role
  from public.mla_staff_roles r
  where r.user_id = auth.uid()
  limit 1;
$$;

revoke execute on function public.has_mla_role(text[]) from public, anon;
grant execute on function public.has_mla_role(text[]) to authenticated, service_role;

revoke execute on function public.is_mla_director() from public, anon;
grant execute on function public.is_mla_director() to authenticated, service_role;

revoke execute on function public.is_mla_founder() from public, anon;
grant execute on function public.is_mla_founder() to authenticated, service_role;

revoke execute on function public.mla_staff_role() from public, anon;
grant execute on function public.mla_staff_role() to authenticated, service_role;

-- Fix recursive RLS on mla_staff_roles (self-select of own row was failing in the app).
drop policy if exists msr_select on public.mla_staff_roles;
create policy msr_select
  on public.mla_staff_roles
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_mla_director()
  );

drop policy if exists aal_select on public.admin_audit_log;
create policy aal_select
  on public.admin_audit_log
  for select
  to authenticated
  using (public.is_mla_director());

-- ---------------------------------------------------------------------------
-- Update decision / capture RPCs to use director
-- ---------------------------------------------------------------------------

create or replace function public.decide_posture_request(
  p_request_id uuid,
  p_decision text,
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
  v_req public.org_posture_requests%rowtype;
  v_retention integer;
  v_before jsonb;
  v_after jsonb;
begin
  if v_uid is null or not public.has_mla_role(array['director', 'ops_support']) then
    raise exception 'Only RegAnchor director or ops support staff can decide posture requests.';
  end if;

  if p_decision is null or p_decision not in ('approved', 'declined') then
    raise exception 'Decision must be approved or declined.';
  end if;

  if v_reason is null then
    raise exception 'Enter a reason for this decision.';
  end if;

  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason under 500 characters.';
  end if;

  select role into v_role from public.mla_staff_roles where user_id = v_uid;

  select * into v_req
  from public.org_posture_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Posture request not found.';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'This request has already been %.', v_req.status;
  end if;

  select jsonb_build_object(
    'capture_content', coalesce(s.capture_content, false),
    'content_retention_days', coalesce(s.content_retention_days, 30)
  )
  into v_before
  from public.org_gateway_settings s
  where s.org_id = v_req.org_id;

  if v_before is null then
    v_before := jsonb_build_object('capture_content', false, 'content_retention_days', 30);
  end if;

  if p_decision = 'approved' then
    v_retention := coalesce(
      p_retention_days,
      nullif(v_req.payload ->> 'content_retention_days', '')::integer,
      30
    );

    if v_retention not in (7, 14, 30) then
      raise exception 'Retention period must be 7, 14 or 30 days.';
    end if;

    insert into public.org_gateway_settings (org_id, capture_content, content_retention_days)
    values (v_req.org_id, true, v_retention)
    on conflict (org_id) do update
      set capture_content = true,
          content_retention_days = excluded.content_retention_days,
          updated_at = now();

    v_after := jsonb_build_object('capture_content', true, 'content_retention_days', v_retention);

    update public.org_posture_requests
    set status = 'approved',
        decided_by = v_uid,
        decided_at = now(),
        decision_note = v_reason,
        payload = payload || jsonb_build_object('applied_retention_days', v_retention)
    where id = p_request_id;

    insert into public.admin_audit_log (
      actor_id, actor_role, org_id, action, target_type, target_id, reason, before_state, after_state
    )
    values (
      v_uid, v_role, v_req.org_id, 'posture_request_approved', 'org_posture_request',
      p_request_id, v_reason, v_before, v_after
    );

    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      v_req.org_id,
      v_uid,
      'gateway_posture_approved',
      'organisation',
      v_req.org_id,
      jsonb_build_object(
        'request_type', v_req.request_type,
        'content_retention_days', v_retention,
        'request_id', p_request_id
      )
    );

    return jsonb_build_object(
      'status', 'approved',
      'org_id', v_req.org_id,
      'content_retention_days', v_retention
    );
  else
    update public.org_posture_requests
    set status = 'declined',
        decided_by = v_uid,
        decided_at = now(),
        decision_note = v_reason
    where id = p_request_id;

    insert into public.admin_audit_log (
      actor_id, actor_role, org_id, action, target_type, target_id, reason, before_state, after_state
    )
    values (
      v_uid, v_role, v_req.org_id, 'posture_request_declined', 'org_posture_request',
      p_request_id, v_reason, v_before, v_before
    );

    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      v_req.org_id,
      v_uid,
      'gateway_posture_declined',
      'organisation',
      v_req.org_id,
      jsonb_build_object(
        'request_type', v_req.request_type,
        'request_id', p_request_id
      )
    );

    return jsonb_build_object(
      'status', 'declined',
      'org_id', v_req.org_id
    );
  end if;
end;
$$;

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
  if v_uid is null or not public.has_mla_role(array['director', 'ops_support']) then
    raise exception 'Only RegAnchor director or ops support staff can change prompt capture.';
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

-- ---------------------------------------------------------------------------
-- Staff management (director only)
-- ---------------------------------------------------------------------------

create or replace function public.admin_list_staff()
returns table (
  user_id uuid,
  email text,
  full_name text,
  profile_role text,
  staff_role text,
  granted_at timestamptz,
  granted_by uuid
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_mla_director() then
    raise exception 'Only a RegAnchor director can list the team.';
  end if;

  return query
  select
    p.id as user_id,
    p.email,
    p.full_name,
    p.role as profile_role,
    r.role as staff_role,
    r.granted_at,
    r.granted_by
  from public.profiles p
  left join public.mla_staff_roles r on r.user_id = p.id
  where p.role = 'mla_admin'
     or r.user_id is not null
  order by
    case coalesce(r.role, '')
      when 'director' then 0
      when 'ops_support' then 1
      when 'regulatory_analyst' then 2
      else 3
    end,
    lower(coalesce(p.full_name, p.email, ''));
end;
$$;

create or replace function public.assign_mla_staff_role(
  p_user_id uuid,
  p_role text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before text;
  v_profile record;
begin
  if v_uid is null or not public.is_mla_director() then
    raise exception 'Only a RegAnchor director can assign staff roles.';
  end if;

  if p_user_id is null then
    raise exception 'Choose a person to assign.';
  end if;

  if p_role is null or p_role not in ('director', 'ops_support', 'regulatory_analyst') then
    raise exception 'Role must be director, ops_support or regulatory_analyst.';
  end if;

  if v_reason is null then
    raise exception 'Enter a reason for this assignment.';
  end if;

  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason under 500 characters.';
  end if;

  select role into v_actor_role from public.mla_staff_roles where user_id = v_uid;

  select id, email, full_name, role into v_profile
  from public.profiles
  where id = p_user_id;

  if not found then
    raise exception 'Profile not found.';
  end if;

  if v_profile.role is distinct from 'mla_admin' then
    raise exception 'Set profiles.role to mla_admin before assigning a Control Centre staff role.';
  end if;

  select role into v_before from public.mla_staff_roles where user_id = p_user_id;

  insert into public.mla_staff_roles (user_id, role, granted_by, granted_at)
  values (p_user_id, p_role, v_uid, now())
  on conflict (user_id) do update
    set role = excluded.role,
        granted_by = excluded.granted_by,
        granted_at = now();

  insert into public.admin_audit_log (
    actor_id, actor_role, org_id, action, target_type, target_id, reason, before_state, after_state
  )
  values (
    v_uid,
    v_actor_role,
    null,
    'staff_role_assigned',
    'mla_staff_role',
    p_user_id,
    v_reason,
    jsonb_build_object('role', v_before),
    jsonb_build_object('role', p_role, 'email', v_profile.email, 'full_name', v_profile.full_name)
  );

  return jsonb_build_object('user_id', p_user_id, 'role', p_role);
end;
$$;

create or replace function public.revoke_mla_staff_role(
  p_user_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before text;
  v_profile record;
  v_director_count integer;
begin
  if v_uid is null or not public.is_mla_director() then
    raise exception 'Only a RegAnchor director can revoke staff roles.';
  end if;

  if p_user_id is null then
    raise exception 'Choose a person to revoke.';
  end if;

  if p_user_id = v_uid then
    raise exception 'You cannot revoke your own director role.';
  end if;

  if v_reason is null then
    raise exception 'Enter a reason for this revocation.';
  end if;

  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason under 500 characters.';
  end if;

  select role into v_actor_role from public.mla_staff_roles where user_id = v_uid;

  select id, email, full_name into v_profile
  from public.profiles
  where id = p_user_id;

  if not found then
    raise exception 'Profile not found.';
  end if;

  select role into v_before from public.mla_staff_roles where user_id = p_user_id;
  if v_before is null then
    raise exception 'This person has no Control Centre staff role.';
  end if;

  if v_before = 'director' then
    select count(*) into v_director_count
    from public.mla_staff_roles
    where role = 'director';
    if v_director_count <= 1 then
      raise exception 'Cannot revoke the last director.';
    end if;
  end if;

  delete from public.mla_staff_roles where user_id = p_user_id;

  insert into public.admin_audit_log (
    actor_id, actor_role, org_id, action, target_type, target_id, reason, before_state, after_state
  )
  values (
    v_uid,
    v_actor_role,
    null,
    'staff_role_revoked',
    'mla_staff_role',
    p_user_id,
    v_reason,
    jsonb_build_object('role', v_before, 'email', v_profile.email, 'full_name', v_profile.full_name),
    jsonb_build_object('role', null)
  );

  return jsonb_build_object('user_id', p_user_id, 'revoked_role', v_before);
end;
$$;

revoke execute on function public.admin_list_staff() from public, anon;
grant execute on function public.admin_list_staff() to authenticated, service_role;

revoke execute on function public.assign_mla_staff_role(uuid, text, text) from public, anon;
grant execute on function public.assign_mla_staff_role(uuid, text, text) to authenticated, service_role;

revoke execute on function public.revoke_mla_staff_role(uuid, text) from public, anon;
grant execute on function public.revoke_mla_staff_role(uuid, text) to authenticated, service_role;
