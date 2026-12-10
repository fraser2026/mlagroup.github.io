-- Phase 5a: derived evidence state per control assignment.
--
-- Read-only. Nothing here changes a control's status or writes evidence.
-- State is derived from evidence_uploads review_status:
--   none               no evidence uploaded
--   reviewed           at least one upload accepted
--   awaiting_review    uploads exist, none accepted, at least one submitted
--   changes_requested  every upload has been sent back
-- Phase 5c adds dated automated test results as a further input.
--
-- Covers assignments on the asset and org-level assignments (system_id null)
-- for the same organisation, matching what the asset Controls tab lists.
-- security invoker: RLS on control_assignments and evidence_uploads applies.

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
      when count(eu.id) filter (where eu.review_status = 'accepted') > 0 then 'reviewed'
      when count(eu.id) filter (where eu.review_status = 'submitted') > 0 then 'awaiting_review'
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
  where ca.system_id = p_system_id
     or ca.system_id is null
  group by ca.id;
$$;

revoke execute on function public.control_evidence_state(uuid) from public, anon;
grant execute on function public.control_evidence_state(uuid) to authenticated, service_role;
