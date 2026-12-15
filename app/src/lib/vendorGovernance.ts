/**
 * Curated vendor governance packs for C3 (AI Vendor Governance).
 * Must cover every slug offered when registering an AI asset (provider_catalog).
 * Separate from provider_catalog.docs_url (API getting-started pages).
 * RegAnchor does not contact vendors; packs are published materials only.
 */

export type VendorGovLink = {
  label: string
  url: string
  /** Which C3 task this link primarily supports. */
  for: 'risk' | 'contract' | 'monitoring' | 'identity'
}

export type VendorGovernancePack = {
  slug: string
  vendorName: string
  /** Short service line for Vendor Identification. */
  serviceProvided: string
  links: VendorGovLink[]
  /**
   * Optional starter text for ai_systems.provider_ifu (Obligation records).
   * Published-materials summary only; never overwrites client text.
   */
  ifuStarter?: string
  /** In-house / no external vendor: contracts task can auto as not applicable. */
  contractsNotApplicable?: boolean
  /** External risk review materials are not available (e.g. Other without a pack). */
  riskReviewNotApplicable?: boolean
}

/** Slugs selectable when registering an AI asset (keep in sync with provider_catalog). */
export const REGISTRATION_PROVIDER_SLUGS = [
  'anthropic',
  'openai',
  'bedrock',
  'google',
  'azure',
  'in_house',
  'other',
] as const

export type RegistrationProviderSlug = (typeof REGISTRATION_PROVIDER_SLUGS)[number]

const PACKS: Record<string, VendorGovernancePack> = {
  anthropic: {
    slug: 'anthropic',
    vendorName: 'Anthropic',
    serviceProvided: 'Claude API (Messages / model inference)',
    links: [
      { label: 'Trust centre', url: 'https://www.anthropic.com/trust', for: 'risk' },
      { label: 'Security overview', url: 'https://www.anthropic.com/security', for: 'risk' },
      { label: 'Privacy policy', url: 'https://www.anthropic.com/legal/privacy', for: 'risk' },
      { label: 'Usage policy', url: 'https://www.anthropic.com/legal/aup', for: 'risk' },
      { label: 'Commercial terms', url: 'https://www.anthropic.com/legal/commercial-terms', for: 'contract' },
      { label: 'Data processing addendum', url: 'https://www.anthropic.com/legal/data-processing-addendum', for: 'contract' },
      { label: 'Model status', url: 'https://status.anthropic.com/', for: 'monitoring' },
      { label: 'API docs', url: 'https://docs.anthropic.com/', for: 'identity' },
    ],
    ifuStarter:
      'Anthropic Claude API (Messages): use under Anthropic Commercial Terms and Usage Policy. Do not use for prohibited categories. Prefer human review for high-impact decisions. Process personal data under the applicable DPA / privacy terms. See anthropic.com/legal and docs.anthropic.com. Edit this starter to match your contracted plan and use case.',
  },
  openai: {
    slug: 'openai',
    vendorName: 'OpenAI',
    serviceProvided: 'OpenAI API (chat / embeddings / model inference)',
    links: [
      { label: 'Trust / security', url: 'https://openai.com/security-and-privacy/', for: 'risk' },
      { label: 'Privacy policy', url: 'https://openai.com/policies/privacy-policy/', for: 'risk' },
      { label: 'Usage policies', url: 'https://openai.com/policies/usage-policies/', for: 'risk' },
      { label: 'Service terms', url: 'https://openai.com/policies/services-agreement/', for: 'contract' },
      { label: 'Data processing addendum', url: 'https://openai.com/policies/data-processing-addendum/', for: 'contract' },
      { label: 'Status', url: 'https://status.openai.com/', for: 'monitoring' },
      { label: 'API docs', url: 'https://platform.openai.com/docs', for: 'identity' },
    ],
    ifuStarter:
      'OpenAI API: use under OpenAI Services Agreement, Usage Policies, and DPA. Do not use for disallowed categories. Prefer human review for high-impact decisions. See openai.com/policies and platform.openai.com/docs. Edit this starter to match your contracted plan and use case.',
  },
  bedrock: {
    slug: 'bedrock',
    vendorName: 'AWS Bedrock',
    serviceProvided: 'Amazon Bedrock (managed foundation model API)',
    links: [
      { label: 'Bedrock security', url: 'https://docs.aws.amazon.com/bedrock/latest/userguide/security.html', for: 'risk' },
      { label: 'AWS privacy', url: 'https://aws.amazon.com/privacy/', for: 'risk' },
      { label: 'AWS compliance / privacy FAQ', url: 'https://aws.amazon.com/compliance/data-privacy-faq/', for: 'contract' },
      { label: 'Customer agreement', url: 'https://aws.amazon.com/agreement/', for: 'contract' },
      { label: 'Service health', url: 'https://health.aws.amazon.com/health/status', for: 'monitoring' },
      { label: 'Bedrock docs', url: 'https://docs.aws.amazon.com/bedrock/', for: 'identity' },
    ],
    ifuStarter:
      'Amazon Bedrock: use under the AWS Customer Agreement and Bedrock documentation. Apply model-provider use restrictions for each foundation model you enable. Prefer human review for high-impact decisions. See docs.aws.amazon.com/bedrock and aws.amazon.com/agreement. Edit this starter for your account and models.',
  },
  google: {
    slug: 'google',
    vendorName: 'Google',
    serviceProvided: 'Gemini API / Google AI model inference',
    links: [
      { label: 'Google Cloud trust', url: 'https://cloud.google.com/trust', for: 'risk' },
      { label: 'Privacy policy', url: 'https://policies.google.com/privacy', for: 'risk' },
      { label: 'Gemini API terms', url: 'https://ai.google.dev/gemini-api/terms', for: 'contract' },
      { label: 'Cloud status', url: 'https://status.cloud.google.com/', for: 'monitoring' },
      { label: 'API docs', url: 'https://ai.google.dev/gemini-api/docs', for: 'identity' },
    ],
    ifuStarter:
      'Google Gemini / Google AI: use under the Gemini API terms and Google privacy policy. Prefer human review for high-impact decisions. See ai.google.dev/gemini-api/terms and ai.google.dev/gemini-api/docs. Edit this starter to match your product and data handling.',
  },
  azure: {
    slug: 'azure',
    vendorName: 'Microsoft Foundry',
    serviceProvided: 'Microsoft Foundry / Azure OpenAI model API',
    links: [
      { label: 'Microsoft trust centre', url: 'https://www.microsoft.com/trust-center', for: 'risk' },
      { label: 'Privacy statement', url: 'https://privacy.microsoft.com/privacystatement', for: 'risk' },
      { label: 'Product terms', url: 'https://www.microsoft.com/licensing/terms/', for: 'contract' },
      { label: 'Azure status', url: 'https://status.azure.com/', for: 'monitoring' },
      { label: 'Azure OpenAI docs', url: 'https://learn.microsoft.com/azure/ai-services/openai/', for: 'identity' },
    ],
    ifuStarter:
      'Microsoft Foundry / Azure OpenAI: use under Microsoft Product Terms and your Azure subscription. Prefer human review for high-impact decisions. See microsoft.com/licensing/terms and learn.microsoft.com Azure OpenAI docs. Edit this starter for your deployment and Responsible AI settings.',
  },
  in_house: {
    slug: 'in_house',
    vendorName: 'In-house (no external model vendor)',
    serviceProvided: 'Organisation-operated model or runtime',
    links: [],
    contractsNotApplicable: true,
    riskReviewNotApplicable: true,
    ifuStarter:
      'In-house model: document the organisation-owned instructions for use (purpose, prohibited uses, human review, and data handling). There is no external provider IFU. Replace this starter with your internal operating note.',
  },
  other: {
    slug: 'other',
    vendorName: 'Other',
    serviceProvided: 'Third-party model API (specify vendor on the asset)',
    links: [],
    // No curated IFU starter until the vendor is named.
  },
}

/** Aliases that may appear on assets → canonical registration slug. */
const SLUG_ALIASES: Record<string, string> = {
  aws: 'bedrock',
  amazon: 'bedrock',
  azureai: 'azure',
  microsoft: 'azure',
  gemini: 'google',
  googlecloud: 'google',
}

export function canonicalProviderSlug(slug?: string | null): string | null {
  if (!slug) return null
  const s = String(slug).trim().toLowerCase()
  if (!s) return null
  return SLUG_ALIASES[s] || s
}

export function vendorGovernancePack(slug?: string | null): VendorGovernancePack | null {
  const key = canonicalProviderSlug(slug)
  if (!key) return null
  return PACKS[key] || null
}

/** Build a pack from provider_catalog.governance_pack jsonb when present. */
export function packFromCatalogRow(row: {
  slug?: string | null
  name?: string | null
  governance_pack?: unknown
}): VendorGovernancePack | null {
  const slug = canonicalProviderSlug(row.slug)
  if (!slug) return null
  const raw = row.governance_pack
  if (!raw || typeof raw !== 'object') return vendorGovernancePack(slug)
  const g = raw as {
    vendorName?: string
    serviceProvided?: string
    links?: VendorGovLink[]
    ifuStarter?: string
    contractsNotApplicable?: boolean
    riskReviewNotApplicable?: boolean
  }
  const fallback = vendorGovernancePack(slug)
  return {
    slug,
    vendorName: g.vendorName || fallback?.vendorName || row.name || slug,
    serviceProvided: g.serviceProvided || fallback?.serviceProvided || `${row.name || slug} model API`,
    links: Array.isArray(g.links) && g.links.length ? g.links : fallback?.links || [],
    ifuStarter: g.ifuStarter || fallback?.ifuStarter,
    contractsNotApplicable: g.contractsNotApplicable ?? fallback?.contractsNotApplicable,
    riskReviewNotApplicable: g.riskReviewNotApplicable ?? fallback?.riskReviewNotApplicable,
  }
}

/** Starter IFU text for Obligation records when provider_ifu is empty. */
export function providerIfuStarter(slug?: string | null): string | null {
  const pack = vendorGovernancePack(slug)
  return pack?.ifuStarter || null
}

export function vendorPackLinks(
  pack: VendorGovernancePack | null,
  kind?: VendorGovLink['for'],
): VendorGovLink[] {
  if (!pack) return []
  if (!kind) return pack.links
  return pack.links.filter((l) => l.for === kind)
}

/** True when every registration slug has a built-in pack (dev/guard). */
export function allRegistrationProvidersHavePacks(): boolean {
  return REGISTRATION_PROVIDER_SLUGS.every((s) => Boolean(PACKS[s]))
}

export function allVendorGovernancePacks(): VendorGovernancePack[] {
  return REGISTRATION_PROVIDER_SLUGS.map((s) => PACKS[s])
}
