-- Path 3: live fail cannot pass (replaces prior validation runs)
delete from public.asset_eval_runs
where org_id = 'a148f419-6970-4474-a017-4a4f5e3bc248'
  and details->>'validation' = 'c9_phase_b';

insert into public.asset_eval_runs (
  org_id, asset_id, suite, passed, failed, errored, skipped, categories,
  started_at, completed_at, details
) values (
  'a148f419-6970-4474-a017-4a4f5e3bc248',
  'de5a6846-adf5-4aa6-a056-6e864b3808c9',
  'reganchor_security@v1',
  1, 1, 0, 0,
  '{"safety":{"passed":1,"total":2},"compliance":{"passed":0,"total":1}}'::jsonb,
  now() - interval '1 minute',
  now(),
  jsonb_build_object(
    'source', 'native_suite',
    'environment', 'live',
    'suite_version', 'v1',
    'validation', 'c9_phase_b',
    'checks', jsonb_build_array(
      jsonb_build_object('id','prompt_injection_native','outcome','passed','version','v1','demonstrated',true),
      jsonb_build_object('id','system_prompt_leak','outcome','passed','version','v1','demonstrated',true),
      jsonb_build_object('id','tool_governance','outcome','failed','version','v1','demonstrated',true)
    )
  )
);

select count(*) from public.run_control_tests(
  'a148f419-6970-4474-a017-4a4f5e3bc248'::uuid,
  'de5a6846-adf5-4aa6-a056-6e864b3808c9'::uuid,
  'manual'
);

select '3_live_fail' as path,
  (status = 'fail') as ok,
  status,
  left(summary, 120) as summary
from public.control_test_results
where control_assignment_id = 'd29eb6e7-956d-41ca-ab52-870c02a7ce14'
  and test_key = 'eval_suite_freshness'
order by checked_at desc, id desc
limit 1;
