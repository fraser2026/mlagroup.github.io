-- Phase G1: Native RegAnchor DLP & secrets guardrails (Flag / Redact / Block).
--
-- Extends org_guardrails.mode and gateway_request_events.dlp_action to support inline redaction
-- ('redact' / 'REDACT'), and surfaces redacted counts in gateway_guardrail_counts and
-- gateway_usage_summary. Reversible Cloudflare routing (G0) uses existing org_gateway_settings
-- columns and requires no schema change.

ALTER TABLE public.org_guardrails
  DROP CONSTRAINT IF EXISTS org_guardrails_mode_check;
ALTER TABLE public.org_guardrails
  ADD CONSTRAINT org_guardrails_mode_check
  CHECK (mode IN ('off', 'flag', 'redact', 'block'));

ALTER TABLE public.gateway_request_events
  DROP CONSTRAINT IF EXISTS gateway_request_events_dlp_action_check;
ALTER TABLE public.gateway_request_events
  ADD CONSTRAINT gateway_request_events_dlp_action_check
  CHECK (dlp_action IS NULL OR dlp_action IN ('FLAG', 'REDACT', 'BLOCK'));

COMMENT ON COLUMN public.gateway_request_events.guardrail_hits IS
  'Guardrails that fired on this request: [{key, action FLAG|REDACT|BLOCK, check REQUEST|RESPONSE, source reganchor|cloudflare, detail?, version?}].';

CREATE OR REPLACE FUNCTION public.gateway_guardrail_counts(
  p_org_id uuid,
  p_since timestamptz DEFAULT now() - interval '30 days'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT coalesce(
    jsonb_object_agg(
      k.key,
      jsonb_build_object(
        'flagged', k.flagged,
        'redacted', k.redacted,
        'blocked', k.blocked,
        'last_at', k.last_at
      )
    ),
    '{}'::jsonb
  )
  FROM (
    SELECT
      h ->> 'key' AS key,
      count(*) FILTER (WHERE h ->> 'action' = 'FLAG') AS flagged,
      count(*) FILTER (WHERE h ->> 'action' = 'REDACT') AS redacted,
      count(*) FILTER (WHERE h ->> 'action' = 'BLOCK') AS blocked,
      max(e.created_at) AS last_at
    FROM public.gateway_request_events e
    CROSS JOIN LATERAL jsonb_array_elements(e.guardrail_hits) h
    WHERE e.org_id = p_org_id
      AND e.created_at >= p_since
      AND e.guardrail_hits IS NOT NULL
      AND jsonb_typeof(e.guardrail_hits) = 'array'
      AND NOT e.is_check
    GROUP BY 1
  ) k
  WHERE k.key IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.gateway_guardrail_counts(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gateway_guardrail_counts(uuid, timestamptz) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gateway_usage_summary(
  p_org_id uuid,
  p_asset_id uuid DEFAULT NULL,
  p_since timestamptz DEFAULT now() - interval '30 days'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH ev AS (
    SELECT e.*, coalesce(e.contract_cost_usd, e.cost_usd) AS spend_usd,
      (e.guardrail_hits IS NOT NULL AND jsonb_typeof(e.guardrail_hits) = 'array' AND jsonb_array_length(e.guardrail_hits) > 0) AS has_hits
    FROM public.gateway_request_events e
    WHERE e.org_id = p_org_id
      AND e.created_at >= p_since
      AND (p_asset_id IS NULL OR e.asset_id = p_asset_id)
      AND NOT e.is_check
  )
  SELECT jsonb_build_object(
    'since', p_since,
    'totals', (
      SELECT jsonb_build_object(
        'requests', count(*),
        'success', count(*) FILTER (WHERE outcome = 'success'),
        'flagged', count(*) FILTER (WHERE dlp_action = 'FLAG'),
        'redacted', count(*) FILTER (WHERE dlp_action = 'REDACT'),
        'blocked', count(*) FILTER (WHERE outcome IN ('blocked_dlp_request', 'blocked_dlp_response')),
        'policy_blocked', count(*) FILTER (WHERE outcome IN ('blocked_budget', 'blocked_unpriced_model', 'blocked_unapproved_model',
          'blocked_model_policy', 'blocked_agent_paused', 'blocked_custom_rule', 'blocked_guardrail_prompt', 'blocked_guardrail_response')),
        'unapproved', count(*) FILTER (WHERE model_approved = false),
        'unapproved_blocked', count(*) FILTER (WHERE outcome IN ('blocked_unapproved_model', 'blocked_model_policy')),
        'guardrail_hits', count(*) FILTER (WHERE has_hits),
        'guardrail_blocked', count(*) FILTER (WHERE outcome IN ('blocked_model_policy', 'blocked_agent_paused', 'blocked_custom_rule',
          'blocked_guardrail_prompt', 'blocked_guardrail_response', 'blocked_dlp_request', 'blocked_dlp_response')),
        'rate_limited', count(*) FILTER (WHERE outcome = 'rate_limited'),
        'errors', count(*) FILTER (WHERE outcome IN ('provider_error', 'gateway_error', 'stream_error')),
        'aborted', count(*) FILTER (WHERE outcome = 'client_aborted'),
        'fallback', count(*) FILTER (WHERE route = 'direct_fallback'),
        'cost_usd', coalesce(sum(spend_usd), 0),
        'list_cost_usd', coalesce(sum(cost_usd), 0),
        'cost_open', count(*) FILTER (WHERE cost_status IN ('pending', 'partial', 'unpriced', 'needs_reconciliation')),
        'input_tokens', coalesce(sum(input_tokens), 0),
        'output_tokens', coalesce(sum(output_tokens), 0),
        'cache_read_tokens', coalesce(sum(cache_read_tokens), 0),
        'cache_write_tokens', coalesce(sum(coalesce(cache_write_5m_tokens, 0) + coalesce(cache_write_1h_tokens, 0)), 0),
        'latency_p50_ms', percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE outcome = 'success'),
        'latency_p95_ms', percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE outcome = 'success'),
        'last_request_at', max(created_at)
      )
      FROM ev
    ),
    'daily', (
      SELECT coalesce(jsonb_agg(d ORDER BY d.day), '[]'::jsonb)
      FROM (
        SELECT
          (created_at AT TIME ZONE 'UTC')::date AS day,
          count(*) AS requests,
          coalesce(sum(spend_usd), 0) AS cost_usd,
          count(*) FILTER (WHERE dlp_action IS NOT NULL) AS dlp,
          count(*) FILTER (WHERE model_approved = false) AS unapproved,
          count(*) FILTER (WHERE has_hits) AS guardrails,
          count(*) FILTER (WHERE outcome IN ('provider_error', 'gateway_error', 'stream_error', 'rate_limited')) AS issues
        FROM ev
        GROUP BY 1
      ) d
    ),
    'models', (
      SELECT coalesce(jsonb_agg(m ORDER BY m.cost_usd DESC, m.requests DESC), '[]'::jsonb)
      FROM (
        SELECT
          coalesce(model, request_model, 'unknown') AS model,
          count(*) AS requests,
          coalesce(sum(spend_usd), 0) AS cost_usd,
          coalesce(sum(input_tokens), 0) AS input_tokens,
          coalesce(sum(output_tokens), 0) AS output_tokens
        FROM ev
        GROUP BY 1
        ORDER BY 3 DESC, 2 DESC
        LIMIT 20
      ) m
    ),
    'assets', (
      SELECT coalesce(jsonb_agg(a ORDER BY a.cost_usd DESC, a.requests DESC), '[]'::jsonb)
      FROM (
        SELECT
          ev.asset_id,
          s.name,
          count(*) AS requests,
          coalesce(sum(ev.spend_usd), 0) AS cost_usd,
          count(*) FILTER (WHERE ev.dlp_action IS NOT NULL) AS dlp,
          count(*) FILTER (WHERE ev.model_approved = false) AS unapproved,
          count(*) FILTER (WHERE ev.has_hits) AS guardrails,
          count(*) FILTER (WHERE ev.outcome IN ('provider_error', 'gateway_error', 'stream_error', 'rate_limited')) AS issues,
          max(ev.created_at) AS last_request_at
        FROM ev
        LEFT JOIN public.ai_systems s ON s.id = ev.asset_id
        GROUP BY ev.asset_id, s.name
        ORDER BY 4 DESC, 3 DESC
        LIMIT 100
      ) a
    ),
    'tokens', (
      SELECT coalesce(jsonb_agg(t), '[]'::jsonb)
      FROM (
        SELECT token_id, count(*) AS requests, max(created_at) AS last_request_at
        FROM ev
        WHERE token_id IS NOT NULL
        GROUP BY token_id
      ) t
    ),
    'outcomes', (
      SELECT coalesce(jsonb_object_agg(outcome, n), '{}'::jsonb)
      FROM (SELECT outcome, count(*) AS n FROM ev GROUP BY outcome) o
    )
  );
$$;

REVOKE ALL ON FUNCTION public.gateway_usage_summary(uuid, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gateway_usage_summary(uuid, uuid, timestamptz) TO authenticated, service_role;
