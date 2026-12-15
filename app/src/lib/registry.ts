import { personDisplayName } from './accountLabel'
import { guardrailLabel } from './guardrails'
import { sb } from './supabase'

export const TIER_LABELS: Record<string, string> = {
  none: 'Unclassified',
  unclassified: 'Unclassified',
  minimal: 'Minimal',
  limited: 'Limited',
  high: 'High',
  unacceptable: 'Unacceptable',
}

export const LIFECYCLE_LABELS: Record<string, string> = {
  planned: 'Planned',
  development: 'Development',
  pilot: 'Pilot',
  production: 'Production',
  decommissioned: 'Retired',
}

/** @deprecated Use LIFECYCLE_LABELS */
export const STATUS_LABELS = LIFECYCLE_LABELS

export const KIND_LABELS: Record<string, string> = {
  system: 'System',
  agent: 'Agent',
  model: 'Model',
  tool: 'Tool',
}

export const ASSESS_STATUS_LABELS: Record<string, string> = {
  submitted: 'Submitted',
  in_review: 'Under review',
  controls_issued: 'Reviewed',
}

export const CTRL_STATUS_LABELS: Record<string, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  implemented: 'Implemented',
  verified: 'Verified',
}

export const PURPOSE_OPTIONS: { value: string; label: string; group?: string }[] = [
  { value: 'biometric_identification', label: 'Biometric identification', group: 'High risk (Annex III)' },
  { value: 'critical_infrastructure', label: 'Critical infrastructure management', group: 'High risk (Annex III)' },
  { value: 'education_access', label: 'Education and vocational training access', group: 'High risk (Annex III)' },
  { value: 'employment_management', label: 'Employment and worker management', group: 'High risk (Annex III)' },
  { value: 'essential_services_access', label: 'Access to essential services (credit, insurance)', group: 'High risk (Annex III)' },
  { value: 'law_enforcement', label: 'Law enforcement', group: 'High risk (Annex III)' },
  { value: 'migration_border', label: 'Migration and border control', group: 'High risk (Annex III)' },
  { value: 'justice_administration', label: 'Administration of justice', group: 'High risk (Annex III)' },
  { value: 'customer_chatbot', label: 'Customer-facing chatbot / virtual assistant', group: 'Limited risk' },
  { value: 'content_generation', label: 'Content generation (text, image, audio)', group: 'Limited risk' },
  { value: 'emotion_recognition', label: 'Emotion recognition', group: 'Limited risk' },
  { value: 'internal_automation', label: 'Internal process automation', group: 'Minimal risk' },
  { value: 'data_analytics', label: 'Data analytics and reporting', group: 'Minimal risk' },
  { value: 'other', label: 'Other (classify manually)', group: 'Minimal risk' },
]

export const PURPOSE_TIER_MAP: Record<string, string> = {
  biometric_identification: 'high',
  critical_infrastructure: 'high',
  education_access: 'high',
  employment_management: 'high',
  essential_services_access: 'high',
  law_enforcement: 'high',
  migration_border: 'high',
  justice_administration: 'high',
  customer_chatbot: 'limited',
  content_generation: 'limited',
  emotion_recognition: 'limited',
  internal_automation: 'minimal',
  data_analytics: 'minimal',
}

export const DELETE_REASON_OPTIONS = [
  'Registered by mistake',
  'Duplicate entry',
  'Replaced by another asset',
  'Demo or test asset',
  'No longer in use',
] as const

export const DEPLOYMENT_OPTIONS = [
  'planned',
  'development',
  'pilot',
  'production',
  'decommissioned',
] as const

export const DEPLOYMENT_FILTERS = ['all', 'production', 'pilot', 'development', 'planned'] as const

const OTHER_MODEL = { id: 'other', label: 'Other (specify in notes)' }

const ASSET_MODELS: Record<string, { id: string; label: string }[]> = {
  anthropic: [
    { id: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
    { id: 'claude-opus-5', label: 'Claude Opus 5' },
    { id: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
    { id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
    OTHER_MODEL,
  ],
  openai: [
    { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
    { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
    { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
    { id: 'gpt-5.4-pro', label: 'GPT-5.4 Pro' },
    OTHER_MODEL,
  ],
  google: [
    { id: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro' },
    { id: 'gemini-3.0-pro', label: 'Gemini 3.0 Pro' },
    { id: 'gemini-3.0-flash', label: 'Gemini 3.0 Flash' },
    OTHER_MODEL,
  ],
  bedrock: [
    { id: 'anthropic.claude-opus-5', label: 'Claude Opus 5 (Bedrock)' },
    { id: 'anthropic.claude-sonnet-5', label: 'Claude Sonnet 5 (Bedrock)' },
    { id: 'anthropic.claude-fable-5-1', label: 'Claude Fable 5.1 (Bedrock)' },
    { id: 'anthropic.claude-haiku-4-5-20251001-v1', label: 'Claude Haiku 4.5 (Bedrock)' },
    { id: 'amazon.nova-2-pro', label: 'Amazon Nova 2 Pro' },
    { id: 'meta.llama-4-70b', label: 'Meta Llama 4 70B' },
    OTHER_MODEL,
  ],
  azure: [
    { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol (Microsoft Foundry)' },
    { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra (Microsoft Foundry)' },
    OTHER_MODEL,
  ],
  in_house: [
    { id: 'custom', label: 'Custom / proprietary model' },
    { id: 'not_applicable', label: 'Not applicable' },
  ],
  other: [OTHER_MODEL],
}

export type RegistryAsset = {
  id: string
  name: string
  asset_kind?: string | null
  risk_tier?: string | null
  risk_tier_rationale?: string | null
  lifecycle?: string | null
  description?: string | null
  provider_slug?: string | null
  model_name?: string | null
  vendor?: string | null
  department?: string | null
  system_owner?: string | null
  business_owner_id?: string | null
  compliance_owner_id?: string | null
  technical_owner_id?: string | null
  /** Resolved display names for Overview (not DB columns). */
  business_owner_name?: string | null
  compliance_owner_name?: string | null
  technical_owner_name?: string | null
  purpose_category?: string | null
  system_type?: string | null
  notes?: string | null
  scoping_status?: 'unset' | 'inferred' | 'confirmed' | 'needs_rescope' | null
  scoping_facts?: Record<string, unknown> | null
  updated_at?: string | null
  created_at?: string | null
  deleted_at?: string | null
  connection_status?: string | null
  /** Latest assessment overall_score (0-100), or null if not assessed */
  maturity_score?: number | null
  /** Latest completed eval run (not a DB column on ai_systems). */
  eval_run?: EvalRun | null
}

export type EvalCategory = 'quality' | 'safety' | 'performance' | 'cost' | 'compliance'

export type EvalRun = {
  passed: number
  failed: number
  errored: number
  skipped: number
  categories: Partial<Record<EvalCategory, { passed: number; total: number }>>
  completed_at: string
  /** Suite id when present (e.g. reganchor_security@v1). */
  suite?: string | null
  /** Provenance environment from details.environment when present. */
  environment?: 'live' | 'simulated' | string | null
}

export type EvalStatus = 'passed' | 'failed' | 'errored'

const EVAL_CATEGORY_ORDER: EvalCategory[] = ['quality', 'safety', 'performance', 'cost', 'compliance']

/** Worst result wins, like a CI check rollup. Empty totals are not a pass. */
export function evalStatus(run: EvalRun): EvalStatus {
  if (run.failed > 0) return 'failed'
  if (run.errored > 0) return 'errored'
  if (run.passed <= 0) return 'errored'
  return 'passed'
}

export function evalTotal(run: EvalRun) {
  return run.passed + run.failed + run.errored
}

export function evalBreakdown(run: EvalRun) {
  return EVAL_CATEGORY_ORDER.filter((c) => run.categories[c])
    .map((c) => {
      const v = run.categories[c]!
      return `${c[0].toUpperCase()}${c.slice(1)} ${v.passed}/${v.total}`
    })
    .join(' · ')
}

export type AssetFormValues = {
  name: string
  asset_kind: string
  description: string
  provider_slug: string
  model_name: string
  vendor: string
  purpose_category: string
  risk_tier: string
  risk_tier_rationale: string
  lifecycle: string
  business_owner_id: string
  compliance_owner_id: string
  technical_owner_id: string
  department: string
  notes: string
}

export type OrgMemberOption = {
  id: string
  label: string
  email?: string
  job_title?: string | null
}

export type ProviderCatalogRow = {
  slug: string
  name: string
  connector_available?: boolean | null
  docs_url?: string | null
}

export type DeletePreview = {
  ok?: boolean
  error?: string
  system_name?: string
  requires_review?: boolean
  pending_request?: boolean
}

export type DeleteResult = {
  ok?: boolean
  error?: string
  mode?: string
  system_id?: string
}

const RA_LEVELS = [
  { code: 'L1', label: 'Initial', max: 34 },
  { code: 'L2', label: 'Aware', max: 54 },
  { code: 'L3', label: 'Defined', max: 69 },
  { code: 'L4', label: 'Structured', max: 79 },
  { code: 'L5', label: 'Managed', max: 87 },
  { code: 'L6', label: 'Optimised', max: 94 },
  { code: 'L7', label: 'Authoritative', max: 100 },
] as const

export function emptyAssetForm(): AssetFormValues {
  return {
    name: '',
    asset_kind: 'system',
    description: '',
    provider_slug: '',
    model_name: '',
    vendor: '',
    purpose_category: '',
    risk_tier: '',
    risk_tier_rationale: '',
    lifecycle: 'planned',
    business_owner_id: '',
    compliance_owner_id: '',
    technical_owner_id: '',
    department: '',
    notes: '',
  }
}

export function formFromAsset(a: Partial<RegistryAsset>): AssetFormValues {
  return {
    name: a.name || '',
    asset_kind: a.asset_kind || 'system',
    description: a.description || '',
    provider_slug: a.provider_slug || '',
    model_name: a.model_name || '',
    vendor: a.vendor || '',
    purpose_category: a.purpose_category || '',
    risk_tier: a.risk_tier || '',
    risk_tier_rationale: a.risk_tier_rationale || '',
    lifecycle: a.lifecycle || 'planned',
    business_owner_id: a.business_owner_id || '',
    compliance_owner_id: a.compliance_owner_id || '',
    technical_owner_id: a.technical_owner_id || '',
    department: a.department || '',
    notes: a.notes || '',
  }
}

export function modelsForPlatform(slug?: string | null) {
  if (!slug) return []
  return ASSET_MODELS[slug] || []
}

export function modelDisplayName(platformSlug?: string | null, modelId?: string | null) {
  if (!modelId) return ''
  if (modelId === 'other') return OTHER_MODEL.label
  const row = modelsForPlatform(platformSlug).find((m) => m.id === modelId)
  return row ? row.label : modelId
}

export function notesRequired(platformSlug?: string | null, modelId?: string | null) {
  return platformSlug === 'other' || modelId === 'other'
}

export function deriveAssetSystemType(platformSlug?: string | null, vendor?: string | null) {
  if (platformSlug === 'in_house') return 'in_house'
  if (vendor) return 'third_party'
  return 'in_house'
}

/** Portal openAddSystem: professional → unlimited; free/essentials/other → 1. */
export function registryAssetLimit(plan?: string | null) {
  return (plan || 'free') === 'professional' ? 999 : 1
}

export function registryLimitMessage(plan?: string | null) {
  const orgPlan = plan || 'free'
  if (orgPlan === 'essentials') {
    return 'You have reached your Essentials plan limit of 1 AI asset. Upgrade for unlimited assets, multi-user access, and more.'
  }
  if (orgPlan === 'professional') {
    return 'Need more from your governance platform? Enterprise includes unlimited users, dedicated advisory, and more.'
  }
  return 'You have reached your free plan limit of 1 AI asset. Subscribe to unlock more assets, governance certification, and more.'
}

export function suggestedTierForPurpose(purpose?: string | null) {
  if (!purpose) return null
  return PURPOSE_TIER_MAP[purpose] || null
}

export function maturityLevel(score: number | null | undefined) {
  if (score === null || score === undefined || Number.isNaN(Number(score))) return null
  const s = Math.max(0, Math.min(100, Number(score)))
  return RA_LEVELS.find((l) => s <= l.max) || RA_LEVELS[RA_LEVELS.length - 1]
}

export function maturityLabel(score: number | null | undefined) {
  const lvl = maturityLevel(score)
  return lvl ? `${lvl.code} ${lvl.label}` : 'Not assessed'
}

export type RiskBand = 'low' | 'medium' | 'high'

export type InitialRiskSnapshot = {
  band?: string | null
  overall_score?: number | null
  risk_tier?: string | null
  priority_domains?: Array<{ id?: string; title?: string; score?: number }> | null
  captured_at?: string | null
}

const RISK_BAND_LABELS: Record<string, string> = {
  high: 'High risk',
  medium: 'Medium risk',
  low: 'Low risk',
}

export function labelRiskBand(band?: string | null) {
  if (!band) return 'Not set'
  return RISK_BAND_LABELS[band] || band
}

/** Higher = worse. */
function riskBandRank(band?: string | null): number {
  const b = (band || '').toLowerCase()
  if (b === 'high') return 3
  if (b === 'medium') return 2
  if (b === 'low') return 1
  return 3
}

function rankToRiskBand(rank: number): RiskBand {
  if (rank >= 3) return 'high'
  if (rank >= 2) return 'medium'
  return 'low'
}

/**
 * Floor residual cannot beat from inherent exposure (EU AI Act tier) and
 * from how far treatment is allowed to move initial risk (at most one band).
 *
 * High / unacceptable systems stay High residual even at full control coverage.
 * Limited stays at least Medium. Evidencing controls is treatment progress, not
 * a claim that inherent regulatory exposure disappeared.
 */
export function residualRiskFloor(
  riskTier?: string | null,
  initialBand?: string | null,
): RiskBand {
  const tier = (riskTier || '').toLowerCase()
  let tierFloor: RiskBand = 'medium'
  if (tier === 'unacceptable' || tier === 'high') tierFloor = 'high'
  else if (tier === 'limited') tierFloor = 'medium'
  else if (tier === 'minimal') tierFloor = 'low'
  else tierFloor = 'medium'

  // Controls can improve residual by at most one band below initial.
  const initialFloor = rankToRiskBand(Math.max(1, riskBandRank(initialBand) - 1))
  return riskBandRank(tierFloor) >= riskBandRank(initialFloor) ? tierFloor : initialFloor
}

/**
 * Residual risk after treatment.
 *
 * `done` / `total` should be control coverage for the asset. Prefer including
 * assessment-recommended gaps (`would_add`) in `total` so residual cannot look
 * complete while scoping still says controls are missing.
 *
 * Coverage can lower residual toward the floor, never below it, and never above
 * initial (incomplete controls keep residual at initial rather than inventing a
 * worse band).
 */
export function residualRiskBand(
  done: number,
  total: number,
  fallbackInitial?: string | null,
  riskTier?: string | null,
): RiskBand {
  const initial = (fallbackInitial || 'high').toLowerCase()
  const initialBand: RiskBand =
    initial === 'low' || initial === 'medium' ? initial : 'high'
  const floor = residualRiskFloor(riskTier, initialBand)

  if (!total || total < 1) {
    return initialBand
  }

  const p = Math.round((Math.max(0, done) / total) * 100)
  // Coverage implies how far treatment has moved governance risk.
  let treated: RiskBand = 'high'
  if (p >= 70) treated = 'low'
  else if (p >= 40) treated = 'medium'

  // Worse of (treated, floor), then capped so residual is not worse than initial.
  const residualRank = Math.min(
    riskBandRank(initialBand),
    Math.max(riskBandRank(treated), riskBandRank(floor)),
  )
  return rankToRiskBand(residualRank)
}

export function riskBandTone(band?: string | null) {
  if (band === 'high') return 'risk' as const
  if (band === 'low') return 'ok' as const
  return 'warn' as const
}

/** Higher number = higher severity. Used for table sort, not display. */
export function riskSortRank(tier?: string | null) {
  const t = (tier || '').toLowerCase()
  if (t === 'unacceptable') return 4
  if (t === 'high') return 3
  if (t === 'limited') return 2
  if (t === 'minimal') return 1
  return 0
}

/** Connected sorts above not connected when descending. */
export function connectionSortRank(status?: string | null) {
  return status === 'connected' ? 1 : 0
}

export function labelTier(tier?: string | null) {
  if (!tier) return 'Unclassified'
  return TIER_LABELS[tier] || tier
}

export function labelLifecycle(lifecycle?: string | null) {
  if (!lifecycle) return 'Planned'
  return LIFECYCLE_LABELS[lifecycle] || lifecycle
}

/** @deprecated Use labelLifecycle */
export function labelStatus(status?: string | null) {
  return labelLifecycle(status)
}

export function labelKind(kind?: string | null) {
  if (!kind) return 'System'
  return KIND_LABELS[kind] || kind
}

export function labelPurpose(purpose?: string | null) {
  if (!purpose) return 'Not set'
  const row = PURPOSE_OPTIONS.find((p) => p.value === purpose)
  return row?.label || purpose.replace(/_/g, ' ')
}

/** Official model-provider display names (slug → brand casing). */
export const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  bedrock: 'AWS Bedrock',
  aws: 'AWS',
  google: 'Google',
  googlecloud: 'Google Cloud',
  gemini: 'Gemini',
  deepmind: 'DeepMind',
  /** Model provider surface (formerly Azure AI Studio / Azure OpenAI branding). */
  azure: 'Microsoft Foundry',
  azureai: 'Microsoft Foundry',
  microsoft: 'Microsoft',
  meta: 'Meta',
  huggingface: 'Hugging Face',
  groq: 'Groq',
  cerebras: 'Cerebras',
  cohere: 'Cohere',
  cursor: 'Cursor',
  bigquery: 'BigQuery',
  snowflake: 'Snowflake',
  databricks: 'Databricks',
  redshift: 'Redshift',
  postgres: 'Postgres',
  postgresql: 'Postgres',
  in_house: 'In-house',
  other: 'Other',
}

export function labelProvider(slug?: string | null, fallback?: string | null) {
  const s = (slug || '').trim()
  if (!s) return (fallback || '').trim() || 'Not set'
  const known = PROVIDER_LABELS[s.toLowerCase()]
  if (known) return known
  const fb = (fallback || '').trim()
  if (fb) return fb
  // Unknown slug with no vendor fallback: salesforce → Salesforce (never invent a mark).
  return s
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export function labelAssessStatus(status?: string | null) {
  if (!status) return 'Unknown'
  return ASSESS_STATUS_LABELS[status] || status
}

export function labelCtrlStatus(status?: string | null) {
  if (!status) return 'Not started'
  return CTRL_STATUS_LABELS[status] || status
}

/** Controls with an automated test that can satisfy the evidence gate when passing. */
export const AUTOMATED_TEST_CONTROL_NUMBERS = new Set([2, 5, 7, 8, 9])

export function controlHasAutomatedTest(controlNumber?: string | number | null) {
  if (controlNumber == null || controlNumber === '') return false
  return AUTOMATED_TEST_CONTROL_NUMBERS.has(Number(controlNumber))
}

export type ControlTestSnapshot = {
  status?: string | null
  fresh_until?: string | null
  summary?: string | null
}

/** One short line for lists: how this control is evidenced right now. */
export function controlEvidenceBasis(
  controlNumber?: string | number | null,
  status?: string | null,
  latestTest?: ControlTestSnapshot | null,
): string | null {
  const automated = controlHasAutomatedTest(controlNumber)
  const done = status === 'implemented' || status === 'verified'
  const testStatus = latestTest?.status || null
  const stale =
    !!latestTest?.fresh_until &&
    (testStatus === 'pass' || testStatus === 'fail') &&
    new Date(latestTest.fresh_until).getTime() < Date.now()

  if (automated) {
    if (testStatus === 'pass' && !stale) {
      return done ? 'Passing from monitoring' : 'Monitoring test passing'
    }
    if (testStatus === 'fail' || testStatus === 'error') {
      return 'Monitoring test needs attention'
    }
    if (testStatus === 'pass' && stale) return 'Monitoring test is stale'
    if (testStatus === 'inconclusive') return 'Waiting on monitoring data'
    return 'Checked from monitoring when tested'
  }

  if (done) return 'Accepted document or exception'
  return 'Needs a reviewed document'
}

/** Calendar day YYYY-MM-DD in local time (due_date is date-only). */
export function localYmd(d = new Date()) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Normalize stored due_date / ISO to YYYY-MM-DD, or null. */
export function dueDateYmd(dueDate?: string | null) {
  if (!dueDate) return null
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(dueDate.trim())
  return m ? m[1] : null
}

export type DueUrgency = 'overdue' | 'upcoming' | null

/**
 * Display-only renewal urgency from due_date.
 * Does not write status=`overdue` — open work past due / within upcomingDays.
 */
export function dueUrgency(
  dueDate?: string | null,
  status?: string | null,
  upcomingDays = 14,
): DueUrgency {
  if (status === 'implemented' || status === 'verified') return null
  const ymd = dueDateYmd(dueDate)
  if (!ymd) return null
  const today = localYmd()
  if (ymd < today) return 'overdue'
  const limit = new Date()
  limit.setHours(0, 0, 0, 0)
  limit.setDate(limit.getDate() + upcomingDays)
  if (ymd <= localYmd(limit)) return 'upcoming'
  return null
}

/** Quiet list/detail label: Overdue / Due soon, else work status. */
export function labelCtrlRenewalOrStatus(status?: string | null, dueDate?: string | null) {
  const u = dueUrgency(dueDate, status)
  if (u === 'overdue') return 'Overdue'
  if (u === 'upcoming') return 'Due soon'
  return labelCtrlStatus(status)
}

export function toneForCtrlRenewalOrStatus(status?: string | null, dueDate?: string | null) {
  const u = dueUrgency(dueDate, status)
  if (u === 'overdue') return 'risk' as const
  if (u === 'upcoming') return 'warn' as const
  if (status === 'implemented' || status === 'verified') return 'ok' as const
  if (status === 'overdue') return 'risk' as const
  if (status === 'in_progress') return 'warn' as const
  return 'neutral' as const
}

export function formatDueDateLabel(dueDate?: string | null) {
  const ymd = dueDateYmd(dueDate)
  if (!ymd) return null
  const [y, m, d] = ymd.split('-').map(Number)
  if (!y || !m || !d) return null
  return `Due ${new Date(y, m - 1, d).toLocaleDateString()}`
}

/**
 * Honest catalogue sentences for controls whose stored copy still overclaims.
 * The database migration carries the same text. The page uses this until that migration is applied.
 */
const CONTROL_CLIENT_COPY: Record<
  number,
  { description?: string; purpose?: string; taskDescriptions?: Record<number, string> }
> = {
  11: {
    description:
      'Keep a technical record of how this system works. Architecture, training data, and accuracy benchmarks stay with you when RegAnchor does not hold them.',
    purpose:
      'Article 11 technical documentation for providers of high-risk systems. The quality management system is Control 1.',
  },
  12: {
    description:
      'Trace how this system is used through records you can retrieve. The gateway log is not a model decision log, a human override, or an access record.',
    taskDescriptions: {
      1: 'Confirm the logging you can evidence. Decision logs, human overrides, and access records stay with you when the gateway does not hold them.',
    },
  },
}

export function controlClientCopy(controlNumber?: string | number | null) {
  const n = Number(controlNumber)
  if (!Number.isFinite(n)) return null
  return CONTROL_CLIENT_COPY[n] || null
}

/** Catalogue code, e.g. C5. */
export function controlCode(controlNumber?: string | number | null, reference?: string | null) {
  if (controlNumber == null || controlNumber === '') return reference || null
  const n = String(controlNumber).replace(/^c/i, '')
  if (!n) return null
  return `C${n}`
}

/** Portal family label: Asset Controls / Organisation Controls / Assurance Controls. */
export function controlFamilyLabel(controlType?: string | null) {
  const t = (controlType || '').toLowerCase()
  if (t === 'organisation' || t === 'organization') return 'Organisation controls'
  if (t === 'assurance') return 'Assurance controls'
  if (t === 'system') return 'Asset controls'
  return 'Controls'
}

/** Policy catalogue code from display order, e.g. P1. */
export function policyCode(displayOrder?: string | number | null, fallbackIndex?: number) {
  const n = Number(displayOrder)
  if (Number.isFinite(n) && n > 0) return `P${n}`
  if (typeof fallbackIndex === 'number' && fallbackIndex >= 0) return `P${fallbackIndex + 1}`
  return null
}

export function riskTone(tier?: string | null) {
  if (tier === 'high' || tier === 'unacceptable') return 'risk' as const
  if (tier === 'limited') return 'warn' as const
  if (tier === 'minimal') return 'ok' as const
  return 'neutral' as const
}

export function connectionTone(status?: string | null) {
  if (status === 'connected') return 'ok' as const
  if (status === 'error') return 'risk' as const
  if (status === 'pending') return 'warn' as const
  return 'neutral' as const
}

export function connectionLabel(status?: string | null) {
  if (status === 'connected') return 'Connected'
  if (status === 'error') return 'Error'
  if (status === 'pending') return 'Pending'
  if (status === 'revoked') return 'Revoked'
  return 'Not connected'
}

export function ctrlTone(status?: string | null) {
  if (status === 'implemented' || status === 'verified') return 'ok' as const
  if (status === 'in_progress') return 'warn' as const
  if (status === 'overdue') return 'risk' as const
  return 'neutral' as const
}

export function assessTone(status?: string | null) {
  if (status === 'controls_issued') return 'ok' as const
  if (status === 'in_review') return 'warn' as const
  if (status === 'submitted') return 'warn' as const
  return 'neutral' as const
}

export function assetHaystack(a: RegistryAsset) {
  return [
    a.name,
    labelTier(a.risk_tier),
    labelLifecycle(a.lifecycle),
    a.provider_slug,
    a.model_name,
    a.description,
    a.system_owner,
    a.business_owner_name,
    a.compliance_owner_name,
    a.technical_owner_name,
    a.department,
    a.connection_status === 'connected' ? 'connected' : 'not connected',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

export function actorName(
  profile?: {
    first_name?: string | null
    last_name?: string | null
    full_name?: string | null
    email?: string | null
  } | null,
  email?: string | null,
) {
  return personDisplayName({
    first_name: profile?.first_name,
    last_name: profile?.last_name,
    full_name: profile?.full_name,
    email: profile?.email ?? email,
  })
}

export function assessmentUrl(systemId: string) {
  const returnTo = `/registry/${encodeURIComponent(systemId)}?tab=assessment`
  return `/legacy/assessment.html?system_id=${encodeURIComponent(systemId)}&return=${encodeURIComponent(returnTo)}`
}

export function systemReportUrl(assessmentId: string) {
  return `/legacy/system-report.html?aid=${encodeURIComponent(assessmentId)}`
}

export function exportAssetsCsv(rows: RegistryAsset[]) {
  const cols = [
    'id',
    'name',
    'asset_kind',
    'provider_slug',
    'model_name',
    'risk_tier',
    'lifecycle',
    'system_owner',
    'department',
    'description',
  ] as const
  const header = cols.join(',')
  const body = rows
    .map((r) =>
      cols
        .map((c) => {
          const raw = String(r[c] ?? '')
          const escaped = raw.replace(/"/g, '""')
          return `"${escaped}"`
        })
        .join(','),
    )
    .join('\n')
  const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `reganchor-registry-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export function buildAssetPayload(
  form: AssetFormValues,
  orgId: string,
  userId: string,
  members: OrgMemberOption[] = [],
): Record<string, unknown> {
  const vendorVal = form.vendor.trim() || null
  const tier = form.risk_tier || null
  const businessLabel =
    members.find((m) => m.id === form.business_owner_id)?.label?.trim() || null
  return {
    org_id: orgId,
    name: form.name.trim(),
    asset_kind: form.asset_kind || 'system',
    provider_slug: form.provider_slug,
    model_name: form.model_name,
    description: form.description.trim() || null,
    vendor: vendorVal,
    system_type: deriveAssetSystemType(form.provider_slug, vendorVal),
    purpose_category: form.purpose_category || null,
    risk_tier: tier,
    risk_tier_rationale: form.risk_tier_rationale.trim() || null,
    risk_tier_set_by: tier ? userId : null,
    lifecycle: form.lifecycle || 'planned',
    business_owner_id: form.business_owner_id || null,
    compliance_owner_id: form.compliance_owner_id || null,
    technical_owner_id: form.technical_owner_id || null,
    // Legacy column kept in sync with business owner display name.
    system_owner: businessLabel,
    department: form.department.trim() || null,
    notes: form.notes.trim() || null,
  }
}

export function validateAssetForm(form: AssetFormValues): string | null {
  if (!form.name.trim()) return 'Name is required.'
  if (!form.business_owner_id) return 'Business owner is required.'
  if (form.lifecycle === 'production') {
    if (!form.compliance_owner_id || !form.technical_owner_id) {
      return 'Compliance and technical owners are required for production assets.'
    }
  }
  if (!form.provider_slug || !form.model_name) return 'Provider and model are required.'
  if (notesRequired(form.provider_slug, form.model_name) && !form.notes.trim()) {
    return 'Please specify the provider or model in Notes when selecting Other.'
  }
  return null
}

/** True when a production asset is missing compliance or technical ownership. */
export function ownershipIncomplete(a: {
  lifecycle?: string | null
  compliance_owner_id?: string | null
  technical_owner_id?: string | null
  compliance_owner_name?: string | null
  technical_owner_name?: string | null
}) {
  if ((a.lifecycle || '').toLowerCase() !== 'production') return false
  const compliance = a.compliance_owner_id || a.compliance_owner_name
  const technical = a.technical_owner_id || a.technical_owner_name
  return !compliance || !technical
}

export function auditChangesFromPatch(
  prev: RegistryAsset,
  patch: Record<string, unknown>,
  actor: string,
): Record<string, unknown> {
  const changes: Record<string, unknown> = {
    _actor_name: actor,
    _system_name: prev.name,
  }
  for (const [k, newVal] of Object.entries(patch)) {
    const oldVal = (prev as Record<string, unknown>)[k]
    changes[k] = { old: oldVal == null ? '' : oldVal, new: newVal }
  }
  return changes
}

export function auditChangesFromUpdate(
  prev: Partial<RegistryAsset>,
  payload: Record<string, unknown>,
  actor: string,
): Record<string, unknown> {
  const changes: Record<string, unknown> = {
    _actor_name: actor,
    _system_name: (payload.name as string) || prev.name || '',
  }
  for (const [k, newVal] of Object.entries(payload)) {
    if (k === 'org_id' || k === 'created_by' || k === 'risk_tier_set_by') continue
    const oldVal = (prev as Record<string, unknown>)[k]
    const oldS = oldVal == null ? '' : oldVal
    const newS = newVal == null ? '' : newVal
    if (String(oldS) !== String(newS)) changes[k] = { old: oldS, new: newS }
  }
  return changes
}

/** Portal requestRegistryAssessments: write assessment_requested only when latest is not already that. */
export async function requestRegistryAssessments(opts: {
  orgId: string
  userId: string
  actor: string
  systems: { id: string; name: string }[]
}): Promise<{ added: number; error?: string }> {
  const { orgId, userId, actor, systems } = opts
  if (!systems.length) return { added: 0 }
  const { data: existing, error: exErr } = await sb
    .from('registry_audit_log')
    .select('action,entity_id,created_at')
    .eq('org_id', orgId)
    .in('action', ['assessment_requested', 'assessment_submitted'])
    .in(
      'entity_id',
      systems.map((s) => s.id),
    )
    .order('created_at', { ascending: false })
    .limit(200)
  if (exErr) return { added: 0, error: exErr.message }

  const latest: Record<string, string> = {}
  for (const entry of existing || []) {
    if (!entry.entity_id || latest[entry.entity_id]) continue
    latest[entry.entity_id] = entry.action
  }
  const rows = systems
    .filter((s) => latest[s.id] !== 'assessment_requested')
    .map((s) => ({
      org_id: orgId,
      user_id: userId,
      action: 'assessment_requested',
      entity_type: 'ai_system',
      entity_id: s.id,
      changes: { _actor_name: actor, _system_name: s.name },
    }))
  if (!rows.length) return { added: 0 }
  const { error } = await sb.from('registry_audit_log').insert(rows)
  if (error) return { added: 0, error: error.message }
  return { added: rows.length }
}

export async function fetchDeletePreview(systemId: string): Promise<DeletePreview> {
  const { data, error } = await sb.rpc('get_registry_asset_delete_preview', { p_system_id: systemId })
  if (error) throw new Error(error.message)
  return (data || {}) as DeletePreview
}

export async function deleteRegistryAsset(opts: {
  systemId: string
  reason: string
  confirmName?: string | null
}): Promise<DeleteResult> {
  const { data, error } = await sb.rpc('delete_registry_asset', {
    p_system_id: opts.systemId,
    p_reason: opts.reason,
    p_confirm_name: opts.confirmName || null,
  })
  if (error) throw new Error(error.message)
  return (data || {}) as DeleteResult
}

export async function loadProviderCatalog(): Promise<ProviderCatalogRow[]> {
  const { data, error } = await sb
    .from('provider_catalog')
    .select('slug,name,connector_available,docs_url')
    .eq('is_active', true)
    .order('display_order')
  if (error) return []
  return ((data as ProviderCatalogRow[]) || []).map((p) => ({
    ...p,
    name: labelProvider(p.slug, p.name),
  }))
}

export function formatAuditPlain(
  entry: { action?: string | null; changes?: Record<string, unknown> | null; user_id?: string | null },
  namesMap: Record<string, string>,
): { who: string; text: string } {
  const c = (entry.changes || {}) as Record<string, unknown>
  const who =
    (c._is_mla ? 'RegAnchor' : null) ||
    namesMap[entry.user_id || ''] ||
    (typeof c._actor_name === 'string' ? c._actor_name : null) ||
    'System'
  const systemName = String(c._system_name || 'an AI asset')
  let text = (entry.action || '').replace(/_/g, ' ')
  switch (entry.action) {
    case 'system_created':
      text = `Registered new AI asset: ${c.name || systemName}`
      break
    case 'system_updated':
      text = formatSystemUpdatedPlain(c)
      break
    case 'system_deleted':
      text = `Removed ${systemName} from the registry`
      break
    case 'delete_requested':
      text = `Requested deletion of ${systemName}, pending RegAnchor review`
      break
    case 'assessment_requested':
      text = `Requested an assessment of ${systemName}`
      break
    case 'assessment_submitted':
      text = 'Submitted an assessment for review by RegAnchor'
      break
    case 'provider_connected':
      text = `Connected ${labelProvider(String(c.provider_slug || ''))} runtime API key for ${systemName}`
      break
    case 'provider_revoked':
      text = `Revoked ${labelProvider(String(c.provider_slug || ''))} connection for ${systemName}`
      break
    case 'provider_verified':
      text =
        c.verification_ok === false
          ? `Live API check failed for ${labelProvider(String(c.provider_slug || ''))} on ${systemName}`
          : `Live API check passed for ${labelProvider(String(c.provider_slug || ''))} on ${systemName}`
      break
    case 'aws_connected': {
      const region = String(c.region || '')
      const account = /^\d{12}$/.test(String(c.account_id || '')) ? ` ${c.account_id}` : ''
      text =
        c.method === 'api_key'
          ? `Connected a Bedrock API key (${region}) for ${systemName}`
          : `Connected AWS account${account} (${region}) for ${systemName}`
      break
    }
    case 'aws_verified':
      text =
        c.verification_ok === false
          ? `AWS connection check failed for ${systemName}`
          : `AWS connection check passed for ${systemName}`
      break
    case 'aws_linked': {
      const account = String(c.account_label || 'an AWS account')
      text = `Linked ${account} (${String(c.region || '')}) to ${systemName}`
      break
    }
    case 'aws_unlinked':
      text = `Removed the AWS account from ${systemName}`
      break
    case 'aws_disconnected':
      text = c.account_label
        ? `Disconnected ${String(c.account_label)} from the organisation, which removed it from ${systemName}`
        : `Disconnected AWS from ${systemName}`
      break
    case 'provider_insights_refreshed':
      text = `Refreshed governance insights for ${systemName} (${c.window_days || 30}-day window)`
      break
    case 'control_updated':
      text = `Updated progress on ${c.control || 'a control'}`
      break
    case 'control_implemented':
      text = `Marked ${c.control || 'a control'} as implemented`
      break
    case 'scoping_facts_updated': {
      const fields = Array.isArray(c.changed_fields) ? (c.changed_fields as string[]) : []
      const nice = fields.map((f) => f.replace(/_/g, ' '))
      text = nice.length
        ? `Updated scoping facts for ${systemName}: ${nice.join(', ')}`
        : `Confirmed scoping facts for ${systemName}`
      break
    }
    case 'scoping_facts_inferred':
      text = `Inferred scoping facts for ${systemName} from the latest assessment`
      break
    case 'applicability_controls_applied': {
      const n = Number(c.added_count || 0)
      const added = Array.isArray(c.added) ? (c.added as { control_number?: number; title?: string }[]) : []
      const names = added
        .map((x) => (x.control_number != null ? `Control ${x.control_number}: ${x.title || ''}` : x.title || ''))
        .filter(Boolean)
      text = names.length
        ? `Added ${n === 1 ? '1 control' : `${n} controls`} from scoping (${names.join('; ')})`
        : `Added ${n} controls from scoping for ${systemName}`
      break
    }
    case 'control_status_updated': {
      const ctrl = String(c.control || 'a control')
      const modeChanged = c.from_mode && c.to_mode && c.from_mode !== c.to_mode
      const statusChanged = c.from_status !== c.to_status
      const statusLabel = (s: unknown) => String(s || '').replace(/_/g, ' ')
      if (modeChanged && statusChanged) {
        text = `Switched ${ctrl} to ${c.to_mode === 'evidence' ? 'evidence-derived status' : 'manual status'} and updated status from ${statusLabel(c.from_status)} to ${statusLabel(c.to_status)}`
      } else if (modeChanged) {
        text = `Switched ${ctrl} to ${c.to_mode === 'evidence' ? 'evidence-derived status' : 'manual status'}`
      } else {
        text = `Updated ${ctrl} status from ${statusLabel(c.from_status)} to ${statusLabel(c.to_status)}`
      }
      break
    }
    case 'control_status_exception_granted':
      text = `Recorded a status exception for ${String(c.control || 'a control')}, approved by ${String(c.approver_name || 'a named approver')}: ${String(c.reason || '')}`
      break
    case 'control_status_exception_revoked':
      text = `Revoked the status exception for ${String(c.control || 'a control')}, previously approved by ${String(c.approver_name || 'a named approver')}: ${String(c.reason || '')}`
      break
    case 'evidence_uploaded':
      text = `Uploaded evidence "${String(c.file_name || 'file')}" for ${String(c.control || 'a control')}`
      break
    case 'evidence_reviewed': {
      const ctrl = String(c.control || 'a control')
      const file = String(c.file_name || 'evidence')
      const toStatus = String(c.to_status || 'reviewed').replace(/_/g, ' ')
      const note = c.note ? `: ${String(c.note)}` : ''
      text = `Marked "${file}" on ${ctrl} as ${toStatus}${note}`
      break
    }
    case 'mla_review_updated':
      text = `RegAnchor updated assessment status to ${c.status || 'updated'}`
      break
    case 'asset_gateway_token_minted':
      text = `Minted gateway token${c.label ? ` "${c.label}"` : ''} for ${systemName}`
      break
    case 'asset_gateway_token_revoked':
      text = `Revoked gateway token${c.label ? ` "${c.label}"` : ''} for ${systemName}`
      break
    case 'asset_gateway_token_renamed': {
      const label = (c.label || {}) as { from?: string; to?: string }
      text = `Renamed gateway token "${label.from || 'Gateway token'}" to "${label.to || ''}"`
      break
    }
    case 'gateway_budget_set':
    case 'gateway_budget_updated':
    case 'gateway_budget_removed': {
      const scope = c.scope === 'agent' ? systemName : 'the organisation'
      const amount = c.amount_usd as string | { from?: string; to?: string } | undefined
      const usd = (v?: string) => `$${Number(v || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      const mode = (v?: unknown) => (v === 'block' ? 'block new requests at 100%' : 'monitor only')
      if (entry.action === 'gateway_budget_removed') {
        text = `Removed the ${usd(String(amount || ''))} monthly budget for ${scope}`
      } else if (amount && typeof amount === 'object') {
        const warn = (c.warn_at_pct || {}) as { from?: number; to?: number }
        const enforcement = (c.enforcement || {}) as { from?: string; to?: string }
        const parts: string[] = []
        if (Number(amount.from) !== Number(amount.to)) parts.push(`the amount from ${usd(amount.from)} to ${usd(amount.to)}`)
        if (warn.from !== warn.to) parts.push(`the warning level from ${warn.from ?? 80}% to ${warn.to ?? 80}%`)
        if (enforcement.from && enforcement.from !== enforcement.to) parts.push(`it to ${mode(enforcement.to)}`)
        text = parts.length
          ? `Changed the monthly budget for ${scope}: ${parts.join(', ')}`
          : `Saved the monthly budget for ${scope} without changes`
      } else {
        text = `Set a ${usd(String(amount || ''))} monthly budget for ${scope}${c.enforcement === 'block' ? ' that blocks new requests at 100%' : ''}`
      }
      break
    }
    case 'gateway_budget_block_lifted':
    case 'gateway_budget_block_reinstated': {
      const scope = c.scope === 'agent' ? systemName : 'the organisation'
      const month = c.period_start
        ? new Date(`${String(c.period_start)}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
        : 'this month'
      text = entry.action === 'gateway_budget_block_lifted'
        ? `Lifted the budget block for ${scope} for ${month}: ${String(c.reason || '')}`
        : `Reinstated the budget block for ${scope} for ${month}`
      break
    }
    case 'gateway_price_agreement_set':
    case 'gateway_price_agreement_updated':
    case 'gateway_price_agreement_removed': {
      const val = (v: unknown) => (v && typeof v === 'object' && 'to' in (v as object) ? (v as { to?: unknown }).to : v)
      const prev = (v: unknown) => (v && typeof v === 'object' && 'from' in (v as object) ? (v as { from?: unknown }).from : undefined)
      const models = val(c.model_id) ? modelDisplayName('anthropic', String(val(c.model_id))) : 'all Anthropic models'
      const pct = (v: unknown) => `${Number(v || 0).toLocaleString('en-GB', { maximumFractionDigits: 3 })}%`
      const from = String(val(c.effective_from) || '')
      if (entry.action === 'gateway_price_agreement_removed') {
        text = `Removed the ${pct(c.discount_pct)} contracted discount on ${models} from ${from}`
      } else if (entry.action === 'gateway_price_agreement_updated') {
        const before = prev(c.discount_pct)
        text = before != null && Number(before) !== Number(val(c.discount_pct))
          ? `Changed the contracted discount on ${models} from ${pct(before)} to ${pct(val(c.discount_pct))}`
          : `Updated the contracted discount agreement on ${models}`
      } else {
        text = `Recorded a ${pct(val(c.discount_pct))} contracted discount on ${models} from ${from}`
      }
      if (typeof c.repriced_requests === 'number' && c.repriced_requests > 0) {
        text += `; ${c.repriced_requests.toLocaleString('en-GB')} requests re-priced`
      }
      break
    }
    case 'gateway_model_approved':
    case 'gateway_model_approval_removed': {
      const model = modelDisplayName('anthropic', String(c.model_id || c.model_key || 'a model'))
      text = entry.action === 'gateway_model_approved'
        ? `Allowed ${model} as an extra model for ${systemName}`
        : `Removed ${model} from the extra models allowed for ${systemName}`
      break
    }
    case 'gateway_guardrail_changed': {
      const name = guardrailLabel(String(c.guardrail || ''))
      const mode = (c.mode || {}) as { from?: string; to?: string }
      const applies = (c.applies_to || {}) as { from?: string; to?: string }
      const modeWord = (m?: string) => (m === 'block' ? 'block' : m === 'redact' ? 'redact' : m === 'flag' ? 'flag' : 'off')
      const where = (a?: string) => (a === 'both' ? 'prompts and responses' : a === 'response' ? 'responses' : 'prompts')
      const rate = (c.config || {}) as { limit?: number; interval?: number }
      if (mode.to === 'off') {
        text = `Switched off the ${name} guardrail`
      } else if (mode.from === mode.to && applies.from !== applies.to) {
        text = `Set the ${name} guardrail to check ${where(applies.to)}`
      } else {
        text = `Set the ${name} guardrail to ${modeWord(mode.to)}${applies.to && c.guardrail !== 'rate_limit' && applies.to !== 'prompt' ? ` on ${where(applies.to)}` : ''}`
      }
      if (rate.limit) {
        text += `, ${Number(rate.limit).toLocaleString('en-GB')} requests per ${rate.interval === 3600 ? 'hour' : rate.interval === 300 ? '5 minutes' : 'minute'}`
      }
      break
    }
    case 'gateway_posture_requested': {
      const days = Number(c.content_retention_days || 0)
      text = days
        ? `Requested prompt capture for ${days} days, awaiting RegAnchor review`
        : 'Requested prompt capture, awaiting RegAnchor review'
      break
    }
    case 'gateway_posture_approved': {
      const days = Number(c.content_retention_days || 0)
      text = days
        ? `RegAnchor approved prompt capture (kept ${days} days)`
        : 'RegAnchor approved prompt capture'
      break
    }
    case 'gateway_posture_declined': {
      text = 'RegAnchor declined the prompt capture request'
      break
    }
    case 'gateway_posture_disabled': {
      text =
        String(c.source || '') === 'control_centre'
          ? 'RegAnchor turned off prompt capture'
          : 'Turned off prompt capture'
      break
    }
    case 'gateway_posture_enabled': {
      const days = Number(c.content_retention_days || 0)
      text = days
        ? `RegAnchor switched on prompt capture (kept ${days} days)`
        : 'RegAnchor switched on prompt capture'
      break
    }
    case 'gateway_guardrail_preset_applied': {
      const label = String(c.preset_label || c.preset_id || 'industry')
      const rules = Array.isArray(c.rules_applied) ? c.rules_applied.length : 0
      text = `Applied the ${label} guardrail preset${rules ? ` (${rules} native guardrails)` : ''}`
      break
    }
    case 'gateway_agent_paused':
      text = `Paused ${systemName}: ${String(c.reason || '')}`
      break
    case 'gateway_agent_resumed':
      text = `Resumed ${systemName}`
      break
    case 'gateway_model_blocked':
    case 'gateway_model_unblocked': {
      const model = modelDisplayName('anthropic', String(c.model_id || c.model_key || 'a model'))
      text = entry.action === 'gateway_model_blocked'
        ? `Added ${model} to the blocked models`
        : `Removed ${model} from the blocked models`
      break
    }
    case 'gateway_rule_added':
    case 'gateway_rule_removed':
      text = entry.action === 'gateway_rule_added'
        ? `Added the rule "${String(c.label || '')}"`
        : `Removed the rule "${String(c.label || '')}"`
      break
    case 'gateway_guardrail_tested': {
      const verdict = String(c.verdict || '')
      const result = verdict === 'blocked'
        ? 'blocked'
        : verdict === 'redacted'
          ? 'redacted'
          : verdict === 'flagged'
            ? 'flagged'
            : verdict === 'allowed'
              ? 'allowed'
              : verdict === 'stopped_by_other'
                ? 'stopped by another guardrail'
                : 'did not complete'
      text = `Tested the ${guardrailLabel(String(c.guardrail || ''))} guardrail as ${systemName}: ${result}`
      break
    }
    case 'gateway_model_action_changed': {
      const v = (c.unapproved_model_action || {}) as { to?: string }
      text = v.to === 'block'
        ? 'Set requests for unapproved models to be blocked'
        : 'Set requests for unapproved models to be flagged and allowed'
      break
    }
    case 'gateway_content_viewed':
      text = `Viewed captured prompt and response for a gateway request on ${systemName}`
      break
    case 'gateway_reconciliation_run': {
      const range = (c.range || {}) as { start?: string; end?: string }
      const summary = (c.summary || {}) as { days?: number; matched?: number }
      const lastDay = range.end ? new Date(Date.parse(`${range.end}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : ''
      text = c.status === 'completed'
        ? `Checked gateway records against Anthropic from ${range.start || ''} to ${lastDay}, UTC: ${summary.matched ?? 0} of ${summary.days ?? 0} agent days matched`
        : `Ran a reconciliation check against Anthropic (${String(c.status || 'not completed')})`
      break
    }
    default:
      break
  }
  return { who: String(who), text }
}

function formatSystemUpdatedPlain(c: Record<string, unknown>) {
  const parts: string[] = []
  const status = (c.lifecycle || c.deployment_status) as { old?: unknown; new?: unknown } | undefined
  if (status && typeof status === 'object' && ('new' in status || 'old' in status)) {
    if (status.new === 'decommissioned') parts.push('Marked as retired')
    else if (status.old) {
      parts.push(
        `Changed lifecycle from ${labelLifecycle(String(status.old))} to ${labelLifecycle(String(status.new))}`,
      )
    } else parts.push(`Set lifecycle to ${labelLifecycle(String(status.new))}`)
  }
  const owner = c.system_owner as { old?: unknown; new?: unknown } | undefined
  if (owner && typeof owner === 'object' && ('new' in owner || 'old' in owner)) {
    if (owner.old) parts.push(`Reassigned owner from ${owner.old} to ${owner.new}`)
    else parts.push(`Assigned owner to ${owner.new}`)
  }
  const tier = c.risk_tier as { old?: unknown; new?: unknown } | undefined
  if (tier && typeof tier === 'object' && ('new' in tier || 'old' in tier)) {
    parts.push(
      `Reclassified from ${labelTier(tier.old == null || tier.old === '' ? null : String(tier.old))} to ${labelTier(String(tier.new))}`,
    )
  }
  for (const [k, d] of Object.entries(c)) {
    if (k.startsWith('_') || k === 'lifecycle' || k === 'deployment_status' || k === 'system_owner' || k === 'risk_tier') continue
    if (!d || typeof d !== 'object' || !(('old' in d) || ('new' in d))) continue
    const diff = d as { old?: unknown; new?: unknown }
    const from = diff.old == null || diff.old === '' ? 'not set' : String(diff.old)
    const to = diff.new == null || diff.new === '' ? 'not set' : String(diff.new)
    if (from === to) continue
    parts.push(`Updated ${k.replace(/_/g, ' ')} from ${from} to ${to}`)
  }
  return parts.length ? parts.join('. ') : 'Updated system details'
}

export function fmtProviderTokens(n: number | null | undefined) {
  const v = Number(n) || 0
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')}B`
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (v >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return v.toLocaleString('en-GB')
}

export function fmtProviderUsd(s: number | string | null | undefined) {
  const n = parseFloat(String(s ?? 0))
  const v = Number.isFinite(n) ? n : 0
  return `$${v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export type ProviderInsights = {
  window_days?: number
  refreshed_at?: string
  scope?: string
  estimated_asset_usd?: number | string | null
  errors?: string[]
  usage?: {
    total_tokens?: number
    uncached_input_tokens?: number
    cache_read_input_tokens?: number
    cache_creation_tokens?: number
    output_tokens?: number
    by_model?: { model?: string; total_tokens?: number }[]
    daily?: ProviderInsightsDay[]
  }
  organization_usage?: { total_tokens?: number } | null
}

export type ProviderInsightsDay = {
  date: string
  input_tokens: number
  output_tokens: number
  total_tokens: number
  estimated_usd?: string
}

export type GatewayDay = {
  day: string
  input_tokens: number
  output_tokens: number
  events: number
}

export function insightsUsageFetchFailed(insights?: ProviderInsights | null) {
  const errs = insights?.errors || []
  return errs.some((note) =>
    /Could not fetch usage report|Usage report is not available|Zero tokens are not confirmed usage/i.test(
      String(note || ''),
    ),
  )
}
