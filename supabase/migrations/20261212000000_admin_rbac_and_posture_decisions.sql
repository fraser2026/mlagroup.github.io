-- Phase A1: Control Centre staff RBAC, append-only admin audit log, and posture request decisions.
--
-- Every existing MLA admin (profiles.role = 'mla_admin') is seeded as 'founder' so the founder
-- keeps full access immediately. Future hires can be assigned 'ops_support' or 'regulatory_analyst'
-- without rewriting RLS or RPCs.

create table if not exists public.mla_staff_roles (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  role text not null check (role in ('founder', 'ops_support', 'regulatory_analyst')),
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now()
);

alter table public.mla_staff_roles enable row level security;

-- Staff can see their own role; founders can see all staff roles.
drop policy if exists msr_select on public.mla_staff_roles;
create policy msr_select
  on public.mla_staff_roles
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.mla_staff_roles f
      where f.user_id = auth.uid() and f.role = 'founder'
    )
  );

-- Seed existing MLA admins as founder.
insert into public.mla_staff_roles (user_id, role)
select p.id, 'founder'
from public.profiles p
where p.role = 'mla_admin'
on conflict (user_id) do nothing;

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

create or replace function public.is_mla_founder()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_mla_role(array['founder']);
$$;

revoke execute on function public.has_mla_role(text[]) from public, anon;
grant execute on function public.has_mla_role(text[]) to authenticated, service_role;

revoke execute on function public.is_mla_founder() from public, anon;
grant execute on function public.is_mla_founder() to authenticated, service_role;

-- Append-only internal audit log for Control Centre actions.
create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null,
  actor_role text,
  org_id uuid references public.organisations (id) on delete set null,
  action text not null,
  target_type text,
  target_id uuid,
  reason text,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc);

create index if not exists admin_audit_log_org_idx
  on public.admin_audit_log (org_id, created_at desc);

alter table public.admin_audit_log enable row level security;

drop policy if exists aal_select on public.admin_audit_log;
create policy aal_select
  on public.admin_audit_log
  for select
  to authenticated
  using (public.is_mla_founder());

-- Decide a pending posture request (currently prompt_capture).
-- Enforces founder/ops_support role, non-empty reason, per-org scope, and writes both
-- admin_audit_log and the client's registry_audit_log.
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
  if v_uid is null or not public.has_mla_role(array['founder', 'ops_support']) then
    raise exception 'Only RegAnchor founder or ops support staff can decide posture requests.';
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

    -- Trigger trg_org_gateway_settings_zero_retention will abort if zero_retention is set to block.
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

revoke execute on function public.decide_posture_request(uuid, text, integer, text) from public, anon;
grant execute on function public.decide_posture_request(uuid, text, integer, text) to authenticated, service_role;
