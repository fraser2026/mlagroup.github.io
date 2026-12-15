-- Clearer C9 eval_suite_freshness summaries for operators (suite name + Guardrails path).

do $patch$
declare
  src text;
begin
  src := pg_get_functiondef('public.run_control_tests(uuid,uuid,text)'::regprocedure);

  src := replace(
    src,
    'Demo organisation. Evaluation runs here are not evidence, so this test stays inconclusive.',
    'Demo organisation: evaluation runs here are for product learning only and do not count as compliance evidence.'
  );

  src := replace(
    src,
    'No evaluation run recorded for this asset. Run a security evaluation suite to test this control.',
    'No security evaluation run on this asset yet. Turn on prompt injection and Approved tools and action gate under Monitoring → Guardrails, or upload a red-team / pen-test report. Native suite (reganchor_security@v1) is coming next.'
  );

  src := replace(
    src,
    'No evaluation run in the last 30 days (last %s run on %s: %s passed, %s failed). Run an evaluation suite to refresh evidence.',
    'No security evaluation run in the last 30 days (last %s on %s: %s passed, %s failed). Run or refresh a suite, or re-file after a new run.'
  );

  src := replace(
    src,
    'Latest %s evaluation passed (%s passed, 0 failed) on %s.',
    'Latest security evaluation (%s) passed (%s passed, 0 failed) on %s.'
  );

  src := replace(
    src,
    'Latest %s evaluation recorded %s failed and %s errored (%s passed) on %s.',
    'Latest security evaluation (%s) recorded %s failed and %s errored (%s passed) on %s.'
  );

  execute src;
end;
$patch$;
