-- Phase 5b: review record on evidence uploads.
--
-- 1. A reviewed upload always records who reviewed it and when.
--    A changes request always carries the note the client needs.
--    The reviewer can never be the person who uploaded the file.
-- 2. Every change to review_status or review_note writes an append-only
--    registry_audit_log entry, so an earlier decision is never lost when a
--    reviewer changes it.
-- 3. The evidence state follows the newest upload. An older accepted file
--    does not mark the control reviewed once a newer file is awaiting review.
--
-- Applies to rows that exist today: all seven are submitted with no reviewer,
-- so the constraints hold on the current data.

alter table public.evidence_uploads
  add constraint evidence_uploads_review_stamp_check check (
    review_status = 'submitted'
    or (reviewed_by is not null and reviewed_at is not null)
  ),
  add constraint evidence_uploads_changes_note_check check (
    review_status <> 'changes_requested'
    or nullif(btrim(review_note), '') is not null
  ),
  add constraint evidence_uploads_reviewer_not_uploader_check check (
    reviewed_by is null
    or reviewed_by <> uploaded_by
  );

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
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_evidence_review_audit() from public, anon, authenticated;

drop trigger if exists trg_evidence_review_audit on public.evidence_uploads;
create trigger trg_evidence_review_audit
  after update on public.evidence_uploads
  for each row
  execute function public.fn_evidence_review_audit();

-- Same columns as 5a, so this replaces the function in place.
-- The newest upload decides the state.
create or replace function public.control_evidence_state(p_system_id uuid)
returns table (
  control_assignment_id uuid,
  evidence_state text,
  uploads_total integer,
  uploads_submitted integer,
  uploads_accepted integer,
  uploads_changes_requested integer,
  last_uploaded_at timestamptz,
  last_accepted_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with scope as (
    select s.org_id
    from public.ai_systems s
    where s.id = p_system_id
  )
  select
    ca.id as control_assignment_id,
    case
      when count(eu.id) = 0 then 'none'
      when latest.review_status = 'accepted' then 'reviewed'
      when latest.review_status = 'submitted' then 'awaiting_review'
      else 'changes_requested'
    end as evidence_state,
    count(eu.id)::integer as uploads_total,
    (count(eu.id) filter (where eu.review_status = 'submitted'))::integer as uploads_submitted,
    (count(eu.id) filter (where eu.review_status = 'accepted'))::integer as uploads_accepted,
    (count(eu.id) filter (where eu.review_status = 'changes_requested'))::integer as uploads_changes_requested,
    max(eu.uploaded_at) as last_uploaded_at,
    max(eu.reviewed_at) filter (where eu.review_status = 'accepted') as last_accepted_at
  from public.control_assignments ca
  join scope on scope.org_id = ca.org_id
  left join public.evidence_uploads eu on eu.control_assignment_id = ca.id
  left join lateral (
    select e.review_status
    from public.evidence_uploads e
    where e.control_assignment_id = ca.id
    order by e.uploaded_at desc, e.id desc
    limit 1
  ) latest on true
  where ca.system_id = p_system_id
     or ca.system_id is null
  group by ca.id, latest.review_status;
$$;

revoke execute on function public.control_evidence_state(uuid) from public, anon;
grant execute on function public.control_evidence_state(uuid) to authenticated, service_role;
