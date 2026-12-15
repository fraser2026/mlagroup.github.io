-- Platform attestations (File platform evidence) are accepted at file time.
-- Manual uploads stay submitted for Control Centre review.
-- Rows remain visible in Evidence review (Accepted / All) for bulk audit.

alter table public.evidence_uploads
  drop constraint if exists evidence_uploads_review_stamp_check;

alter table public.evidence_uploads
  drop constraint if exists evidence_uploads_reviewer_not_uploader_check;

alter table public.evidence_uploads
  add constraint evidence_uploads_review_stamp_check check (
    review_status = 'submitted'
    or (reviewed_by is not null and reviewed_at is not null)
    or (
      review_status = 'accepted'
      and reviewed_at is not null
      and description is not null
      and description like 'Platform attestation:%'
    )
  );

alter table public.evidence_uploads
  add constraint evidence_uploads_reviewer_not_uploader_check check (
    reviewed_by is null
    or reviewed_by <> uploaded_by
    or (
      description is not null
      and description like 'Platform attestation:%'
    )
  );

comment on constraint evidence_uploads_review_stamp_check on public.evidence_uploads is
  'Accepted rows need a reviewer stamp, except platform attestations which auto-accept with reviewed_at only.';

-- Re-derive control status when evidence is filed (submitted or auto-accepted).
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
      'file_name', new.file_name,
      'review_status', new.review_status,
      'platform_attestation',
        new.description is not null and new.description like 'Platform attestation:%'
    )
  );

  if new.control_assignment_id is not null then
    perform public.derive_control_status(new.control_assignment_id);
  end if;

  return new;
end;
$function$;

-- Backfill: accept existing platform attestations that are still awaiting human review.
update public.evidence_uploads
set
  review_status = 'accepted',
  reviewed_at = coalesce(reviewed_at, uploaded_at, now()),
  review_note = coalesce(
    nullif(btrim(review_note), ''),
    'Platform-generated attestation (auto-accepted).'
  )
where review_status = 'submitted'
  and description is not null
  and description like 'Platform attestation:%';
