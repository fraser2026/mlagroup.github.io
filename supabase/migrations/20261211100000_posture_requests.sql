-- Posture requests: a client asks RegAnchor to change a sensitive gateway setting.
--
-- Clients never change capture_content themselves. request_prompt_capture() records a pending
-- request, checks the rules on the server (role, retention choice, zero-retention lock, no
-- duplicate pending request) and writes the client's audit trail. RegAnchor decides requests in
-- the Control Centre (admin.reganchor.com), which is the next step; nothing is approved here.

create table if not exists public.org_posture_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  request_type text not null check (request_type in ('prompt_capture')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'withdrawn')),
  payload jsonb not null default '{}'::jsonb,
  requester_note text,
  requested_by uuid references public.profiles (id) on delete set null,
  requested_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_note text
);

-- One open request per organisation and type.
create unique index if not exists org_posture_requests_one_pending
  on public.org_posture_requests (org_id, request_type)
  where status = 'pending';

create index if not exists org_posture_requests_org_idx
  on public.org_posture_requests (org_id, requested_at desc);

alter table public.org_posture_requests enable row level security;

-- Members see their organisation's requests (status is not sensitive). RegAnchor staff see all.
drop policy if exists opr_select on public.org_posture_requests;
create policy opr_select
  on public.org_posture_requests
  for select
  to authenticated
  using (public.can_access_org(org_id));

-- No insert, update or delete policies: rows are written only by the functions below and, later,
-- by the Control Centre decision function.

create or replace function public.request_prompt_capture(
  p_org_id uuid,
  p_retention_days integer,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_capture boolean;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in to request prompt capture.';
  end if;

  select m.role into v_role
  from public.org_members m
  where m.org_id = p_org_id and m.user_id = v_uid;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only organisation owners and admins can request prompt capture.';
  end if;

  if p_retention_days is null or p_retention_days not in (7, 14, 30) then
    raise exception 'Choose a retention period of 7, 14 or 30 days.';
  end if;

  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters.';
  end if;

  if exists (
    select 1 from public.org_guardrails g
    where g.org_id = p_org_id and g.key = 'zero_retention' and g.mode = 'block'
  ) then
    raise exception 'Zero-retention posture lock is on, so prompt capture cannot be requested.';
  end if;

  select coalesce((
    select s.capture_content from public.org_gateway_settings s where s.org_id = p_org_id
  ), false) into v_capture;

  if v_capture then
    raise exception 'Prompt capture is already on for this organisation.';
  end if;

  if exists (
    select 1 from public.org_posture_requests r
    where r.org_id = p_org_id and r.request_type = 'prompt_capture' and r.status = 'pending'
  ) then
    raise exception 'A prompt capture request is already waiting for review.';
  end if;

  insert into public.org_posture_requests (org_id, request_type, payload, requester_note, requested_by)
  values (
    p_org_id,
    'prompt_capture',
    jsonb_build_object('content_retention_days', p_retention_days),
    v_note,
    v_uid
  )
  returning id into v_id;

  insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
  values (
    p_org_id,
    v_uid,
    'gateway_posture_requested',
    'organisation',
    p_org_id,
    jsonb_build_object(
      'request_type', 'prompt_capture',
      'content_retention_days', p_retention_days,
      'request_id', v_id
    )
  );

  return v_id;
end;
$$;

revoke execute on function public.request_prompt_capture(uuid, integer, text) from public, anon;
grant execute on function public.request_prompt_capture(uuid, integer, text) to authenticated, service_role;
