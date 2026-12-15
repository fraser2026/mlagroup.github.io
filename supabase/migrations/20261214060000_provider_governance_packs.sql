-- C3 vendor automation: curated governance packs on every registration provider.
-- Client app falls back to built-in packs; DB is source of truth when present.

ALTER TABLE public.provider_catalog
  ADD COLUMN IF NOT EXISTS governance_pack jsonb NULL;

COMMENT ON COLUMN public.provider_catalog.governance_pack IS
  'Curated C3 vendor governance pack (trust/contract/monitoring links). Published materials only; RegAnchor does not contact vendors.';

UPDATE public.provider_catalog
SET governance_pack = jsonb_build_object(
  'vendorName', 'Anthropic',
  'serviceProvided', 'Claude API (Messages / model inference)',
  'links', jsonb_build_array(
    jsonb_build_object('label', 'Trust centre', 'url', 'https://www.anthropic.com/trust', 'for', 'risk'),
    jsonb_build_object('label', 'Security overview', 'url', 'https://www.anthropic.com/security', 'for', 'risk'),
    jsonb_build_object('label', 'Privacy policy', 'url', 'https://www.anthropic.com/legal/privacy', 'for', 'risk'),
    jsonb_build_object('label', 'Usage policy', 'url', 'https://www.anthropic.com/legal/aup', 'for', 'risk'),
    jsonb_build_object('label', 'Commercial terms', 'url', 'https://www.anthropic.com/legal/commercial-terms', 'for', 'contract'),
    jsonb_build_object('label', 'Data processing addendum', 'url', 'https://www.anthropic.com/legal/data-processing-addendum', 'for', 'contract'),
    jsonb_build_object('label', 'Model status', 'url', 'https://status.anthropic.com/', 'for', 'monitoring'),
    jsonb_build_object('label', 'API docs', 'url', 'https://docs.anthropic.com/', 'for', 'identity')
  )
)
WHERE slug = 'anthropic';

UPDATE public.provider_catalog
SET governance_pack = jsonb_build_object(
  'vendorName', 'OpenAI',
  'serviceProvided', 'OpenAI API (chat / embeddings / model inference)',
  'links', jsonb_build_array(
    jsonb_build_object('label', 'Trust / security', 'url', 'https://openai.com/security-and-privacy/', 'for', 'risk'),
    jsonb_build_object('label', 'Privacy policy', 'url', 'https://openai.com/policies/privacy-policy/', 'for', 'risk'),
    jsonb_build_object('label', 'Usage policies', 'url', 'https://openai.com/policies/usage-policies/', 'for', 'risk'),
    jsonb_build_object('label', 'Service terms', 'url', 'https://openai.com/policies/services-agreement/', 'for', 'contract'),
    jsonb_build_object('label', 'Data processing addendum', 'url', 'https://openai.com/policies/data-processing-addendum/', 'for', 'contract'),
    jsonb_build_object('label', 'Status', 'url', 'https://status.openai.com/', 'for', 'monitoring'),
    jsonb_build_object('label', 'API docs', 'url', 'https://platform.openai.com/docs', 'for', 'identity')
  )
)
WHERE slug = 'openai';

UPDATE public.provider_catalog
SET governance_pack = jsonb_build_object(
  'vendorName', 'AWS Bedrock',
  'serviceProvided', 'Amazon Bedrock (managed foundation model API)',
  'links', jsonb_build_array(
    jsonb_build_object('label', 'Bedrock security', 'url', 'https://docs.aws.amazon.com/bedrock/latest/userguide/security.html', 'for', 'risk'),
    jsonb_build_object('label', 'AWS privacy', 'url', 'https://aws.amazon.com/privacy/', 'for', 'risk'),
    jsonb_build_object('label', 'AWS compliance / privacy FAQ', 'url', 'https://aws.amazon.com/compliance/data-privacy-faq/', 'for', 'contract'),
    jsonb_build_object('label', 'Customer agreement', 'url', 'https://aws.amazon.com/agreement/', 'for', 'contract'),
    jsonb_build_object('label', 'Service health', 'url', 'https://health.aws.amazon.com/health/status', 'for', 'monitoring'),
    jsonb_build_object('label', 'Bedrock docs', 'url', 'https://docs.aws.amazon.com/bedrock/', 'for', 'identity')
  )
)
WHERE slug = 'bedrock';

UPDATE public.provider_catalog
SET governance_pack = jsonb_build_object(
  'vendorName', 'Google',
  'serviceProvided', 'Gemini API / Google AI model inference',
  'links', jsonb_build_array(
    jsonb_build_object('label', 'Google Cloud trust', 'url', 'https://cloud.google.com/trust', 'for', 'risk'),
    jsonb_build_object('label', 'Privacy policy', 'url', 'https://policies.google.com/privacy', 'for', 'risk'),
    jsonb_build_object('label', 'Gemini API terms', 'url', 'https://ai.google.dev/gemini-api/terms', 'for', 'contract'),
    jsonb_build_object('label', 'Cloud status', 'url', 'https://status.cloud.google.com/', 'for', 'monitoring'),
    jsonb_build_object('label', 'API docs', 'url', 'https://ai.google.dev/gemini-api/docs', 'for', 'identity')
  )
)
WHERE slug = 'google';

UPDATE public.provider_catalog
SET
  name = 'Microsoft Foundry',
  governance_pack = jsonb_build_object(
    'vendorName', 'Microsoft Foundry',
    'serviceProvided', 'Microsoft Foundry / Azure OpenAI model API',
    'links', jsonb_build_array(
      jsonb_build_object('label', 'Microsoft trust centre', 'url', 'https://www.microsoft.com/trust-center', 'for', 'risk'),
      jsonb_build_object('label', 'Privacy statement', 'url', 'https://privacy.microsoft.com/privacystatement', 'for', 'risk'),
      jsonb_build_object('label', 'Product terms', 'url', 'https://www.microsoft.com/licensing/terms/', 'for', 'contract'),
      jsonb_build_object('label', 'Azure status', 'url', 'https://status.azure.com/', 'for', 'monitoring'),
      jsonb_build_object('label', 'Azure OpenAI docs', 'url', 'https://learn.microsoft.com/azure/ai-services/openai/', 'for', 'identity')
    )
  )
WHERE slug = 'azure';

UPDATE public.provider_catalog
SET governance_pack = jsonb_build_object(
  'vendorName', 'In-house (no external model vendor)',
  'serviceProvided', 'Organisation-operated model or runtime',
  'links', '[]'::jsonb,
  'contractsNotApplicable', true,
  'riskReviewNotApplicable', true
)
WHERE slug = 'in_house';

UPDATE public.provider_catalog
SET governance_pack = jsonb_build_object(
  'vendorName', 'Other',
  'serviceProvided', 'Third-party model API (specify vendor on the asset)',
  'links', '[]'::jsonb
)
WHERE slug = 'other';

-- Guard: every active registration slug used at asset create must have a pack row.
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(slug, ', ' ORDER BY slug)
  INTO missing
  FROM public.provider_catalog
  WHERE is_active
    AND slug IN ('anthropic', 'openai', 'bedrock', 'google', 'azure', 'in_house', 'other')
    AND (governance_pack IS NULL OR jsonb_typeof(governance_pack) <> 'object');
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'provider_catalog governance_pack missing for: %', missing;
  END IF;
END $$;
