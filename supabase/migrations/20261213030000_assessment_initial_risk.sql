-- Snapshot initial risk at assessment submit (maturity risk_band + drivers).
-- Residual risk stays computed in the app from control posture.

alter table public.registry_assessments
  add column if not exists initial_risk jsonb;

comment on column public.registry_assessments.initial_risk is
  'Initial risk snapshot at submit: { band, overall_score, risk_tier, priority_domains[], captured_at }. Residual is derived live from control assignments.';
