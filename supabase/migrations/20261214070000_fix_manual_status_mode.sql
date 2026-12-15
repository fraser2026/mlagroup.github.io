-- Adopt/Assign briefly inserted status_mode = 'manual', so accepted evidence
-- never moved status (derive_control_status no-ops unless mode is evidence).

update public.control_assignments
set status_mode = 'evidence',
    updated_at = now()
where status_mode = 'manual';

do $$
declare
  r record;
begin
  for r in
    select id from public.control_assignments where status_mode = 'evidence'
  loop
    perform public.derive_control_status(r.id);
  end loop;
end $$;
