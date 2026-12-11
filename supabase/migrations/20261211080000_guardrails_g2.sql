-- Phase G2: Native RegAnchor Rate & Token Limits, Region/Transfer Lock, and Zero-Retention Lock.
--
-- 1. Moves rate_limit enforcement into gateway_enforcement_check (org + per-agent request & token
--    sliding windows, supporting both Flag and Block).
-- 2. Adds region_lock enforcement in gateway_enforcement_check (checks p_infrastructure and
--    p_aws_region against org_guardrails.config allowed_regions / allow_direct_anthropic).
-- 3. Adds zero_retention trigger on org_gateway_settings so capture_content cannot be switched on
--    while zero_retention is set to block.

CREATE OR REPLACE FUNCTION public.fn_org_gateway_settings_zero_retention()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.capture_content = true AND EXISTS (
    SELECT 1
    FROM public.org_guardrails g
    WHERE g.org_id = NEW.org_id
      AND g.key = 'zero_retention'
      AND g.mode = 'block'
  ) THEN
    RAISE EXCEPTION 'Prompt capture cannot be enabled while Zero-retention posture lock is on.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_org_gateway_settings_zero_retention ON public.org_gateway_settings;
CREATE TRIGGER trg_org_gateway_settings_zero_retention
  BEFORE INSERT OR UPDATE ON public.org_gateway_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_org_gateway_settings_zero_retention();

CREATE OR REPLACE FUNCTION public.gateway_enforcement_check(
  p_org_id uuid,
  p_asset_id uuid,
  p_model text,
  p_provider text DEFAULT 'anthropic',
  p_at timestamptz DEFAULT now(),
  p_infrastructure text DEFAULT 'anthropic_api',
  p_aws_region text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_period date := date_trunc('month', p_at AT TIME ZONE 'UTC')::date;
  v_key text := public.gateway_model_key(p_model);
  b record;
  spend numeric;
  enforced boolean := false;
  priced boolean;
  v_modes jsonb;
  v_configs jsonb;
  v_mode text;
  v_cfg jsonb;
  v_allowed text[];
  v_model_approved boolean;
  v_hits jsonb := '[]'::jsonb;
  v_custom jsonb;
  -- region_lock
  v_allow_direct boolean;
  v_allowed_regions text[];
  v_region_ok boolean;
  v_region_detail text;
  -- rate_limit
  v_interval int;
  v_org_req_limit int;
  v_agent_req_limit int;
  v_org_tok_limit bigint;
  v_agent_tok_limit bigint;
  v_org_reqs bigint;
  v_agent_reqs bigint;
  v_org_toks bigint;
  v_agent_toks bigint;
  v_rate_detail text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.gateway_agent_pauses p WHERE p.asset_id = p_asset_id AND p.org_id = p_org_id) THEN
    RETURN jsonb_build_object(
      'allowed', false, 'reason', 'agent_paused', 'model_approved', NULL,
      'hits', jsonb_build_array(jsonb_build_object('key', 'agent_pause', 'action', 'BLOCK', 'check', 'REQUEST', 'source', 'reganchor')));
  END IF;

  SELECT
    coalesce(jsonb_object_agg(g.key, g.mode), '{}'::jsonb),
    coalesce(jsonb_object_agg(g.key, g.config), '{}'::jsonb)
  INTO v_modes, v_configs
  FROM public.org_guardrails g
  WHERE g.org_id = p_org_id AND g.mode <> 'off';

  -- Blocked models
  v_mode := v_modes ->> 'blocked_models';
  IF v_mode IS NOT NULL AND v_key IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.gateway_blocked_models m WHERE m.org_id = p_org_id AND m.model_key = v_key
  ) THEN
    IF v_mode = 'block' THEN
      RETURN jsonb_build_object(
        'allowed', false, 'reason', 'blocked_model', 'model_approved', NULL,
        'hits', jsonb_build_array(jsonb_build_object('key', 'blocked_models', 'action', 'BLOCK', 'check', 'REQUEST', 'source', 'reganchor')));
    END IF;
    v_hits := v_hits || jsonb_build_object('key', 'blocked_models', 'action', 'FLAG', 'check', 'REQUEST', 'source', 'reganchor');
  END IF;

  -- Registered model only
  v_mode := v_modes ->> 'registered_model';
  IF v_mode IS NOT NULL THEN
    SELECT array_remove(array_agg(DISTINCT k), NULL) INTO v_allowed
    FROM (
      SELECT public.gateway_model_key(s.model_name) AS k
      FROM public.ai_systems s WHERE s.id = p_asset_id AND s.org_id = p_org_id
      UNION ALL
      SELECT a.model_key FROM public.gateway_approved_models a
      WHERE a.org_id = p_org_id AND a.asset_id = p_asset_id
    ) keys;
    IF cardinality(v_allowed) > 0 THEN
      v_model_approved := coalesce(v_key = ANY (v_allowed), false);
      IF NOT v_model_approved THEN
        IF v_mode = 'block' THEN
          RETURN jsonb_build_object(
            'allowed', false, 'reason', 'unregistered_model', 'model_approved', false,
            'hits', v_hits || jsonb_build_object('key', 'registered_model', 'action', 'BLOCK', 'check', 'REQUEST', 'source', 'reganchor'));
        END IF;
        v_hits := v_hits || jsonb_build_object('key', 'registered_model', 'action', 'FLAG', 'check', 'REQUEST', 'source', 'reganchor');
      END IF;
    END IF;
  END IF;

  -- Region and transfer lock
  v_mode := v_modes ->> 'region_lock';
  IF v_mode IS NOT NULL THEN
    v_cfg := coalesce(v_configs -> 'region_lock', '{}'::jsonb);
    v_allow_direct := coalesce((v_cfg ->> 'allow_direct_anthropic')::boolean, false);
    SELECT coalesce(array_agg(r), ARRAY[]::text[]) INTO v_allowed_regions
    FROM jsonb_array_elements_text(coalesce(v_cfg -> 'allowed_regions', '[]'::jsonb)) r;

    IF p_infrastructure = 'aws_bedrock' THEN
      v_region_ok := p_aws_region IS NOT NULL AND p_aws_region = ANY (v_allowed_regions);
      v_region_detail := coalesce('aws_bedrock:' || p_aws_region, 'aws_bedrock:unknown');
    ELSE
      v_region_ok := v_allow_direct;
      v_region_detail := 'anthropic_api (US)';
    END IF;

    IF NOT v_region_ok THEN
      IF v_mode = 'block' THEN
        RETURN jsonb_build_object(
          'allowed', false, 'reason', 'unapproved_region', 'detail', v_region_detail, 'model_approved', v_model_approved,
          'hits', v_hits || jsonb_build_object('key', 'region_lock', 'action', 'BLOCK', 'check', 'REQUEST', 'source', 'reganchor', 'detail', v_region_detail));
      END IF;
      v_hits := v_hits || jsonb_build_object('key', 'region_lock', 'action', 'FLAG', 'check', 'REQUEST', 'source', 'reganchor', 'detail', v_region_detail);
    END IF;
  END IF;

  -- Native rate and token limits (sliding window)
  v_mode := v_modes ->> 'rate_limit';
  IF v_mode IS NOT NULL THEN
    v_cfg := coalesce(v_configs -> 'rate_limit', '{}'::jsonb);
    v_interval := greatest(60, least(3600, coalesce((v_cfg ->> 'interval')::int, 60)));
    v_org_req_limit := NULLIF((v_cfg ->> 'limit')::int, 0);
    v_agent_req_limit := NULLIF((v_cfg ->> 'per_agent_limit')::int, 0);
    v_org_tok_limit := NULLIF((v_cfg ->> 'token_limit')::bigint, 0);
    v_agent_tok_limit := NULLIF((v_cfg ->> 'per_agent_token_limit')::bigint, 0);

    IF v_org_req_limit IS NOT NULL OR v_agent_req_limit IS NOT NULL OR v_org_tok_limit IS NOT NULL OR v_agent_tok_limit IS NOT NULL THEN
      SELECT
        count(*),
        count(*) FILTER (WHERE e.asset_id = p_asset_id),
        coalesce(sum(coalesce(e.input_tokens, 0) + coalesce(e.output_tokens, 0)), 0),
        coalesce(sum(coalesce(e.input_tokens, 0) + coalesce(e.output_tokens, 0)) FILTER (WHERE e.asset_id = p_asset_id), 0)
      INTO v_org_reqs, v_agent_reqs, v_org_toks, v_agent_toks
      FROM public.gateway_request_events e
      WHERE e.org_id = p_org_id
        AND e.created_at >= p_at - make_interval(secs => v_interval)
        AND NOT e.is_check;

      IF v_agent_req_limit IS NOT NULL AND v_agent_reqs >= v_agent_req_limit THEN
        v_rate_detail := format('agent %s/%s req per %ss', v_agent_reqs, v_agent_req_limit, v_interval);
      ELSIF v_org_req_limit IS NOT NULL AND v_org_reqs >= v_org_req_limit THEN
        v_rate_detail := format('org %s/%s req per %ss', v_org_reqs, v_org_req_limit, v_interval);
      ELSIF v_agent_tok_limit IS NOT NULL AND v_agent_toks >= v_agent_tok_limit THEN
        v_rate_detail := format('agent %s/%s tokens per %ss', v_agent_toks, v_agent_tok_limit, v_interval);
      ELSIF v_org_tok_limit IS NOT NULL AND v_org_toks >= v_org_tok_limit THEN
        v_rate_detail := format('org %s/%s tokens per %ss', v_org_toks, v_org_tok_limit, v_interval);
      END IF;

      IF v_rate_detail IS NOT NULL THEN
        IF v_mode = 'block' THEN
          RETURN jsonb_build_object(
            'allowed', false, 'reason', 'rate_limited', 'detail', v_rate_detail, 'model_approved', v_model_approved,
            'hits', v_hits || jsonb_build_object('key', 'rate_limit', 'action', 'BLOCK', 'check', 'REQUEST', 'source', 'reganchor', 'detail', v_rate_detail));
        END IF;
        v_hits := v_hits || jsonb_build_object('key', 'rate_limit', 'action', 'FLAG', 'check', 'REQUEST', 'source', 'reganchor', 'detail', v_rate_detail);
      END IF;
    END IF;
  END IF;

  -- Custom rules (returned for gateway-anthropic to match on prompt text)
  v_mode := v_modes ->> 'custom_rules';
  IF v_mode IS NOT NULL THEN
    SELECT jsonb_build_object('mode', v_mode, 'rules', jsonb_agg(jsonb_build_object(
      'id', r.id, 'label', r.label, 'match_type', r.match_type, 'pattern', r.pattern) ORDER BY r.created_at))
    INTO v_custom
    FROM public.gateway_custom_rules r
    WHERE r.org_id = p_org_id
    HAVING count(*) > 0;
  END IF;

  -- Budgets
  FOR b IN
    SELECT g.id, g.asset_id, g.amount_usd
    FROM public.gateway_budgets g
    WHERE g.org_id = p_org_id
      AND g.enforcement = 'block'
      AND (g.asset_id IS NULL OR g.asset_id = p_asset_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.gateway_budget_lifts l
        WHERE l.budget_id = g.id AND l.period_start = v_period AND l.ended_at IS NULL
      )
    ORDER BY g.asset_id IS NULL
  LOOP
    enforced := true;
    SELECT coalesce(sum(c.spend_usd), 0) INTO spend
    FROM public.gateway_spend_counters c
    WHERE c.org_id = p_org_id
      AND c.period_start = v_period
      AND (b.asset_id IS NULL OR c.asset_id = b.asset_id);
    IF spend >= b.amount_usd THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'budget_reached',
        'scope', CASE WHEN b.asset_id IS NULL THEN 'organisation' ELSE 'agent' END,
        'budget_id', b.id,
        'model_approved', v_model_approved,
        'hits', v_hits
      );
    END IF;
  END LOOP;

  IF enforced THEN
    priced := CASE WHEN p_infrastructure = 'aws_bedrock'
      THEN p_aws_region IS NOT NULL AND public.gateway_bedrock_model_priced(p_aws_region, p_model, p_at)
      ELSE public.gateway_model_price_id(p_provider, p_model, p_at) IS NOT NULL
    END;
    IF NOT priced THEN
      RETURN jsonb_build_object('allowed', false, 'reason', 'unpriced_model', 'model_approved', v_model_approved, 'hits', v_hits);
    END IF;
  END IF;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'allowed', true,
    'enforced', enforced,
    'model_approved', v_model_approved,
    'hits', v_hits,
    'custom_rules', v_custom,
    'zero_retention', (v_modes ->> 'zero_retention') = 'block'
  )) || jsonb_build_object('model_approved', v_model_approved);
END;
$$;

REVOKE ALL ON FUNCTION public.gateway_enforcement_check(uuid, uuid, text, text, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gateway_enforcement_check(uuid, uuid, text, text, timestamptz, text, text) TO service_role;
