-- Phase 5d: opt-in control status derived from evidence + audit trail on manual overrides.
--
-- Principles:
--   1. Default status_mode is 'manual' so no existing client controls change silently.
--   2. Opting a control into 'evidence' derives status from:
--        - Operation controls with automated tests (Control 2, Control 9): fresh passing test -> 'implemented'
--          (or 'verified' if a reviewed document is also accepted); failing/error/stale test -> 'in_progress';
--          inconclusive/untested falls back to reviewed document state.
--        - Design controls (all other controls): reviewed document accepted -> 'implemented';
--          submitted or changes_requested -> 'in_progress'; none -> 'not_started'.
--   3. Every change to control_assignments.status or status_mode is logged to registry_audit_log.

alter table public.control_assignments
  add column if not exists status_mode text not null default 'manual';

alter table public.control_assignments
  drop constraint if exists control_assignments_status_mode_check;

alter table public.control_assignments
  add constraint control_assignments_status_mode_check
  check (status_mode in ('manual', 'evidence'));

create or replace function public.fn_control_status_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status
     or new.status_mode is distinct from old.status_mode then
    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      new.org_id,
      auth.uid(),
      'control_status_updated',
      'control_assignment',
      new.id,
      jsonb_build_object(
        'from_status', old.status,
        'to_status', new.status,
        'from_mode', old.status_mode,
        'to_mode', new.status_mode
      )
    );
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_control_status_audit() from public, anon, authenticated;

drop trigger if exists trg_control_status_audit on public.control_assignments;
create trigger trg_control_status_audit
  after update of status, status_mode on public.control_assignments
  for each row
  execute function public.fn_control_status_audit();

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

  if v_assign.control_number in (2, 9) and v_has_test and v_latest_test.status <> 'inconclusive' then
    if v_latest_test.status = 'pass' and not v_is_test_stale then
      if v_latest_upload = 'accepted' then
        v_next_status := 'verified';
      else
        v_next_status := 'implemented';
      end if;
    else
      -- Failing, error, or stale test
      v_next_status := 'in_progress';
    end if;
  else
    -- Design controls (or operation controls with no conclusive test yet)
    if v_latest_upload = 'accepted' then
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

-- Client-callable RPC to opt a control in or out of evidence-derived status.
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
  if p_mode not in ('manual', 'evidence') then
    raise exception 'Invalid status_mode: %', p_mode;
  end if;

  select ca.org_id, ca.status
    into v_org_id, v_status
  from public.control_assignments ca
  where ca.id = p_assignment_id;

  if not found or not public.can_access_org(v_org_id) then
    raise exception 'Not authorised to update this control assignment';
  end if;

  update public.control_assignments
     set status_mode = p_mode,
         updated_at = now()
   where id = p_assignment_id;

  if p_mode = 'evidence' then
    v_status := public.derive_control_status(p_assignment_id);
  end if;

  status_mode := p_mode;
  status := v_status;
  return next;
end;
$$;

revoke execute on function public.set_control_status_mode(uuid, text) from public, anon;
grant execute on function public.set_control_status_mode(uuid, text) to authenticated, service_role;

-- Re-derive status automatically when an evidence upload is reviewed (no-op unless status_mode = 'evidence').
create or replace function public.fn_evidence_review_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.review_status is distinct from old.review_status
     or new.review_note is distinct from old.review_note then
    insert into public.registry_audit_log (org_id, user_id, action, entity_type, entity_id, changes)
    values (
      new.org_id,
      new.reviewed_by,
      'evidence_reviewed',
      'evidence_upload',
      new.id,
      jsonb_build_object(
        'control_assignment_id', new.control_assignment_id,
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
$$;

revoke execute on function public.fn_evidence_review_audit() from public, anon, authenticated;

-- Also re-derive status automatically whenever a new automated test result is inserted.
create or replace function public.fn_control_test_derive_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.derive_control_status(new.control_assignment_id);
  return new;
end;
$$;

revoke execute on function public.fn_control_test_derive_status() from public, anon, authenticated;

drop trigger if exists trg_control_test_derive_status on public.control_test_results;
create trigger trg_control_test_derive_status
  after insert on public.control_test_results
  for each row
  execute function public.fn_control_test_derive_status();
