-- Restore demo org flag (migration 20261211050000 only set is_demo while the org had no assets).
-- Without this, native suite runs were tagged environment=live and could satisfy C9 freshness.

update public.organisations
set is_demo = true
where id = 'c091ef4e-f7f8-4ac4-a04a-35c9bd44aee8'
  and name = 'RegAnchor demo (simulated)'
  and coalesce(is_demo, false) = false;

-- Correct the Phase B learning run that was mis-tagged live on that org.
update public.asset_eval_runs
set details = jsonb_set(
  coalesce(details, '{}'::jsonb),
  '{environment}',
  '"simulated"'::jsonb,
  true
)
where org_id = 'c091ef4e-f7f8-4ac4-a04a-35c9bd44aee8'
  and suite = 'reganchor_security@v1'
  and coalesce(details->>'environment', 'live') = 'live';
