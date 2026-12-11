-- Evidence gate for implemented status.
--
-- Principles:
--   1. 'implemented' and 'verified' need support: an accepted document, a fresh passing automated test
--      (controls 2 and 9), or an active recorded exception. Enforced by a trigger, not only by the UI.
--   2. Status is derived from evidence for every control. status_mode defaults to 'evidence' and existing
--      rows are backfilled and re-derived. Manual status is no longer offered.
--   3. An exception needs a reason (20+ characters) and a named approver. Only an organisation owner or admin
--      can record or revoke one. Active exceptions appear on the dossier.
--   4. Every change is written to registry_audit_log.

-- 1. Exceptions -------------------------------------------------------------

create table if not exists public.control_status_exceptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  control_assignment_id uuid not null references public.control_assignments(id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) >= 20),
  approver_name text not null check (char_length(btrim(approver_name)) >= 2),
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason is null or char_length(btrim(revoke_reason)) >= 10)
);

create unique index if not exists control_status_exceptions_one_active
  on public.control_status_exceptions (control_assignment_id)
  where revoked_at is null;

alter table public.control_status_exceptions enable row level security;

drop policy if exists control_status_exceptions_select on public.control_status_exceptions;
create policy control_status_exceptions_select on public.control_status_exceptions
  for select to authenticated
  using (public.can_access_org(org_id));

revoke all on public.control_status_exceptions from anon, authenticated;
grant select on public.control_status_exceptions to authenticated;

-- 2. Support checks ---------------------------------------------------------

-- Evidence only: accepted document, or latest automated test passing and fresh (controls 2 and 9).
create or replace function public.control_status_evidenced(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1
      from public.evidence_uploads e
      where e.control_assignment_id = p_assignment_id
        and e.review_status = 'accepted'
    )
    or exists (
      select 1
      from public.control_assignments ca
      join public.governance_controls gc on gc.id = ca.control_id
      join lateral (
        select t.status, t.fresh_until
        from public.control_test_results t
        where t.control_assignment_id = ca.id
        order by t.checked_at desc, t.id desc
        limit 1
      ) lt on true
      where ca.id = p_assignment_id
        and gc.control_number in (2, 9)
        and lt.status = 'pass'
        and lt.fresh_until >= now()
    );
$$;

-- Evidence or an active exception.
create or replace function public.control_status_supported(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.control_status_evidenced(p_assignment_id)
    or exists (
      select 1
      from public.control_status_exceptions x
      where x.control_assignment_id = p_assignment_id
        and x.revoked_at is null
    );
$$;

create or replace function public.can_decide_control_status(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.org_members m
    where m.org_id = p_org_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'admin')
  );
$$;

revoke execute on function public.control_status_evidenced(uuid) from public, anon, authenticated;
revoke execute on function public.control_status_supported(uuid) from public, anon, authenticated;
revoke execute on function public.can_decide_control_status(uuid) from public, anon;
grant execute on function public.can_decide_control_status(uuid) to authenticated, service_role;

-- 3. Gate trigger: upgrades to implemented or verified must be supported ----

create or replace function public.fn_control_status_gate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status in ('implemented', 'verified')
     and new.status is distinct from old.status
     and not public.control_status_supported(new.id) then
    raise exception 'Implemented needs an accepted document, a passing automated test, or a recorded exception'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_control_status_gate() from public, anon, authenticated;

drop trigger if exists trg_control_status_gate on public.control_assignments;
create trigger trg_control_status_gate
  before update of status on public.control_assignments
  for each row
  execute function public.fn_control_status_gate();

-- 4. Derivation: exceptions count as support when there is no conclusive automated result -------

create or replace function public.derive_control_status(p_assignment_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assign record;
  v_latest_upload text;
  v_latest_test record;
  v_has_test boolean := false;
  v_is_test_stale boolean := false;
  v_has_exception boolean := false;
  v_next_status text;
begin
  select ca.id, ca.status, ca.status_mode, gc.control_number
    into v_assign
  from public.control_assignments ca
  left join public.governance_controls gc on gc.id = ca.control_id
  where ca.id = p_assignment_id;

  if not found then
    return null;
  end if;

  if v_assign.status_mode <> 'evidence' then
    return v_assign.status;
  end if;

  select e.review_status
    into v_latest_upload
  from public.evidence_uploads e
  where e.control_assignment_id = p_assignment_id
  order by e.uploaded_at desc, e.id desc
  limit 1;

  select t.status, t.fresh_until
    into v_latest_test
  from public.control_test_results t
  where t.control_assignment_id = p_assignment_id
  order by t.checked_at desc, t.id desc
  limit 1;

  v_has_test := found;
  if v_has_test then
    v_is_test_stale := (v_latest_test.status in ('pass', 'fail') and v_latest_test.fresh_until < now());
  end if;

  v_has_exception := exists (
    select 1
    from public.control_status_exceptions x
    where x.control_assignment_id = p_assignment_id
      and x.revoked_at is null
  );

  if v_assign.control_number in (2, 9) and v_has_test and v_latest_test.status <> 'inconclusive' then
    if v_latest_test.status = 'pass' and not v_is_test_stale then
      if v_latest_upload = 'accepted' then
        v_next_status := 'verified';
      else
        v_next_status := 'implemented';
      end if;
    else
      -- Failing, error, or stale test: an exception does not override a conclusive failure
      v_next_status := 'in_progress';
    end if;
  else
    -- Design controls, or operation controls with no conclusive test yet
    if v_latest_upload = 'accepted' then
      v_next_status := 'implemented';
    elsif v_has_exception then
      v_next_status := 'implemented';
    elsif v_latest_upload in ('submitted', 'changes_requested') then
      v_next_status := 'in_progress';
    else
      v_next_status := 'not_started';
    end if;
  end if;

  if v_next_status is distinct from v_assign.status then
    update public.control_assignments
       set status = v_next_status,
           completed_at = case
             when v_next_status in ('implemented', 'verified') then coalesce(completed_at, now())
             else null
           end,
           updated_at = now()
     where id = p_assignment_id;
  end if;

  return v_next_status;
end;
$$;

revoke execute on function public.derive_control_status(uuid) from public, anon, authenticated;
grant execute on function public.derive_control_status(uuid) to service_role;

-- 5. Exception audit --------------------------------------------------------

create or replace function public.fn_control_status_exception_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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

  if tg_op = 'INSERT' then
    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      new.org_id,
      new.granted_by,
      'control_status_exception_granted',
      'control_assignment',
      new.control_assignment_id,
      jsonb_build_object(
        'system_id', v_sid,
        'control', v_ctrl,
        'reason', new.reason,
        'approver_name', new.approver_name
      )
    );
  elsif tg_op = 'UPDATE' and new.revoked_at is not null and old.revoked_at is null then
    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      new.org_id,
      new.revoked_by,
      'control_status_exception_revoked',
      'control_assignment',
      new.control_assignment_id,
      jsonb_build_object(
        'system_id', v_sid,
        'control', v_ctrl,
        'reason', new.revoke_reason,
        'approver_name', new.approver_name
      )
    );
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_control_status_exception_audit() from public, anon, authenticated;

drop trigger if exists trg_control_status_exception_audit on public.control_status_exceptions;
create trigger trg_control_status_exception_audit
  after insert or update on public.control_status_exceptions
  for each row
  execute function public.fn_control_status_exception_audit();

-- 6. Client RPCs -------------------------------------------------------------

create or replace function public.grant_control_status_exception(
  p_assignment_id uuid,
  p_reason text,
  p_approver_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_id uuid;
  v_status text;
begin
  select ca.org_id into v_org
  from public.control_assignments ca
  where ca.id = p_assignment_id;

  if v_org is null or not public.can_decide_control_status(v_org) then
    raise exception 'Only an organisation owner or admin can record a status exception';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 20 then
    raise exception 'Give a reason of at least 20 characters';
  end if;
  if char_length(btrim(coalesce(p_approver_name, ''))) < 2 then
    raise exception 'Name the approver';
  end if;
  if exists (
    select 1 from public.control_status_exceptions x
    where x.control_assignment_id = p_assignment_id and x.revoked_at is null
  ) then
    raise exception 'This control already has an active exception';
  end if;
  if public.control_status_evidenced(p_assignment_id) then
    raise exception 'Accepted evidence or a passing automated test already supports this status. No exception is needed';
  end if;

  insert into public.control_status_exceptions (org_id, control_assignment_id, reason, approver_name, granted_by)
  values (v_org, p_assignment_id, btrim(p_reason), btrim(p_approver_name), auth.uid())
  returning id into v_id;

  update public.control_assignments
     set status_mode = 'evidence',
         updated_at = now()
   where id = p_assignment_id;

  v_status := public.derive_control_status(p_assignment_id);

  return jsonb_build_object('exception_id', v_id, 'status', v_status);
end;
$$;

create or replace function public.revoke_control_status_exception(
  p_exception_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_assign uuid;
  v_status text;
begin
  select x.org_id, x.control_assignment_id
    into v_org, v_assign
  from public.control_status_exceptions x
  where x.id = p_exception_id
    and x.revoked_at is null;

  if v_org is null then
    raise exception 'No active exception found';
  end if;
  if not public.can_decide_control_status(v_org) then
    raise exception 'Only an organisation owner or admin can revoke a status exception';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Give a reason of at least 10 characters';
  end if;

  update public.control_status_exceptions
     set revoked_at = now(),
         revoked_by = auth.uid(),
         revoke_reason = btrim(p_reason)
   where id = p_exception_id;

  v_status := public.derive_control_status(v_assign);

  return jsonb_build_object('status', v_status);
end;
$$;

revoke execute on function public.grant_control_status_exception(uuid, text, text) from public, anon;
revoke execute on function public.revoke_control_status_exception(uuid, text) from public, anon;
grant execute on function public.grant_control_status_exception(uuid, text, text) to authenticated, service_role;
grant execute on function public.revoke_control_status_exception(uuid, text) to authenticated, service_role;

-- set_control_status_mode stays for compatibility, but manual status is no longer offered.
create or replace function public.set_control_status_mode(
  p_assignment_id uuid,
  p_mode text
)
returns table (
  status_mode text,
  status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_status text;
begin
  if p_mode <> 'evidence' then
    raise exception 'Status now comes from accepted evidence and automated tests. Manual status is no longer available';
  end if;

  select ca.org_id, ca.status
    into v_org_id, v_status
  from public.control_assignments ca
  where ca.id = p_assignment_id;

  if not found or not public.can_access_org(v_org_id) then
    raise exception 'Not authorised to update this control assignment';
  end if;

  update public.control_assignments
     set status_mode = 'evidence',
         updated_at = now()
   where id = p_assignment_id;

  v_status := public.derive_control_status(p_assignment_id);

  status_mode := 'evidence';
  status := v_status;
  return next;
end;
$$;

-- 7. Backfill: every control is evidence-derived, and implemented without support is downgraded -----

alter table public.control_assignments
  alter column status_mode set default 'evidence';

update public.control_assignments
   set status_mode = 'evidence'
 where status_mode <> 'evidence';

do $$
declare
  r record;
begin
  for r in select id from public.control_assignments where status_mode = 'evidence' loop
    perform public.derive_control_status(r.id);
  end loop;
end;
$$;
