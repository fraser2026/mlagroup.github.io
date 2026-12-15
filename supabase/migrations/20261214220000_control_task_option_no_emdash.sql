-- Product copy: no em dashes in control task select options (C5 override, C6 disclosure).
-- Remap any saved responses that still hold the old labels.

update public.control_tasks ct
set options = jsonb_build_object(
  'options',
  jsonb_build_array(
    'Yes, built into system',
    'Yes, manual escalation',
    'No override mechanism'
  )
)
from public.governance_controls gc
where ct.control_id = gc.id
  and gc.control_number = 5
  and ct.task_number = 3;

update public.control_tasks ct
set options = jsonb_build_object(
  'options',
  jsonb_build_array(
    'Yes, clearly disclosed',
    'Partially disclosed',
    'Not disclosed'
  )
)
from public.governance_controls gc
where ct.control_id = gc.id
  and gc.control_number = 6
  and ct.task_number = 1;

update public.control_assignments
set task_responses =
  replace(
    replace(
      replace(
        replace(task_responses::text, 'Yes — built into system', 'Yes, built into system'),
        'Yes — manual escalation',
        'Yes, manual escalation'
      ),
      'Yes — clearly disclosed',
      'Yes, clearly disclosed'
    ),
    'Yes – built into system',
    'Yes, built into system'
  )::jsonb
where task_responses::text like '%Yes —%'
   or task_responses::text like '%Yes –%';
