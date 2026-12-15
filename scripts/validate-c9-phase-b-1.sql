-- Path 1: demo cannot produce compliance pass
select count(*) from public.run_control_tests(
  'c091ef4e-f7f8-4ac4-a04a-35c9bd44aee8'::uuid,
  '90308dec-001a-43ed-b4aa-4a70f730b550'::uuid,
  'manual'
);

select '1_demo' as path,
  (t.status = 'inconclusive') as freshness_ok,
  (ca.status not in ('implemented', 'verified')) as status_ok,
  t.status as freshness,
  ca.status as c9_status,
  left(t.summary, 100) as summary
from public.control_assignments ca
join lateral (
  select status, summary
  from public.control_test_results
  where control_assignment_id = ca.id and test_key = 'eval_suite_freshness'
  order by checked_at desc, id desc
  limit 1
) t on true
where ca.id = '13cd0dd0-1792-44ae-8a6c-2fb7f14a4932';
