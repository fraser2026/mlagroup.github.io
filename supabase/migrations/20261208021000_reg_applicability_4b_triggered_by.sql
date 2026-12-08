-- Allow Decision 2 assignments to record triggered_by = applicability.
alter table public.control_assignments
  drop constraint if exists control_assignments_triggered_by_check;

alter table public.control_assignments
  add constraint control_assignments_triggered_by_check
  check (triggered_by = any (array['assessment', 'manual', 'auto', 'applicability']));
