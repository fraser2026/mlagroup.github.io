import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { createColumnHelper } from '@tanstack/react-table'
import { Paperclip, X } from 'lucide-react'
import {
  BrandLoader,
  Button,
  DataTable,
  DateField,
  EmptyState,
  Icon,
  Notice,
  PageFrame,
  PageHeader,
  ProgressMeter,
  Section,
  SelectMenu,
  StatusLabel,
  ToastStack,
} from '../ui'
import type { ToastItem } from '../ui'
import { usePageChrome } from '../ui/shellChrome'
import { useAuth } from '../auth/AuthProvider'
import { personDisplayName, personPickerLabel, type PersonName } from '../lib/accountLabel'
import { actorName, writeAuditLog } from '../lib/audit'
import { EdgeError, invokeEdge } from '../lib/edge'
import {
  attestationKindForControl,
  fileAttestation,
  KIND_LABEL,
  type AttestationKind,
} from '../lib/controlAttestations'
import {
  GATEWAY_EVENT_COLUMNS,
  loadGatewaySettings,
  outcomeLabel as gatewayOutcomeLabel,
  outcomeTone as gatewayOutcomeTone,
  type GatewayEvent,
  type GatewaySettings,
} from '../lib/gateway'
import { RequestDrawer } from './GatewayActivity'
import { guardrailLabel } from '../lib/guardrails'
import {
  controlClientCopy,
  controlCode,
  controlHasAutomatedTest,
  evalStatus,
  labelCtrlRenewalOrStatus,
  labelProvider,
  labelPurpose,
  labelTier,
  modelDisplayName,
  toneForCtrlRenewalOrStatus,
} from '../lib/registry'
import {
  art15LimbsFromRun,
  checkLabel,
  evalFreshnessKind,
  evalFreshnessLabel,
  evalFreshnessTone,
  outcomeTone,
  parseEvalRunRow,
  PARTNER_FORM_CHECKS,
  robustnessSmokePassed,
  type SecurityEvalRun,
} from '../lib/securityEval'
import {
  packFromCatalogRow,
  vendorGovernancePack,
  vendorPackLinks,
  type VendorGovernancePack,
} from '../lib/vendorGovernance'
import { canDraftPolicies, canUsePolicyDrafting } from '../lib/org'
import { isPolicyUniqueViolation, lookupPolicyTitleVersionConflict } from '../lib/policyVersionGuard'
import { MEMBER_ROLE_LABELS } from '../lib/stripe'
import { pct } from '../lib/workspace'
import { sb } from '../lib/supabase'
import styles from './ControlsDetailPage.module.css'

type C1PolicyState = {
  templateId: string | null
  templateTitle: string
  publishedId: string | null
  publishedTitle: string | null
  publishedVersion: string | null
  publishedAt: string | null
  draftId: string | null
  draftTitle: string | null
  /** Earliest acknowledgement of this published version = approving authority. */
  signerName: string | null
  signedAt: string | null
  signMethod: string | null
}

function isoDateOnly(iso?: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

/** Merge C1 task responses from linked policy + signature + C4. Never sets control status. */
function mergeC1AutoResponses(
  current: Record<string, string>,
  policy: C1PolicyState | null,
): { next: Record<string, string>; changed: boolean } {
  const next = { ...current }
  let changed = false
  if (policy?.publishedId && next.task_1 !== 'done') {
    next.task_1 = 'done'
    changed = true
  }
  // Task 3 is the risk-management approach. Classification on Control 4 does not complete it.
  if (policy?.signerName && policy.signedAt && policy.publishedVersion) {
    const authority = policy.signerName
    const date = isoDateOnly(policy.signedAt)
    const version = policy.publishedVersion
    const pairs: Array<[string, string]> = [
      ['task_4_Approving Authority', authority],
      ['task_4_Approval Date', date],
      ['task_4_Version Number', version],
    ]
    for (const [key, value] of pairs) {
      if (value && next[key] !== value) {
        next[key] = value
        changed = true
      }
    }
  }
  return { next, changed }
}

type C4AutoState = {
  systemPurpose: string | null
  decisionType: string | null
  operationalContext: string | null
  /** C4 task select value (Low/Moderate/High/Critical Risk). */
  riskTierSelect: string | null
  /** EU AI Act tier label for strip copy. */
  euTierLabel: string | null
  riskImpact: string | null
  sourceNote: string | null
}

/** Map registry EU tier → C4 task select options. */
function euTierToC4Select(tier?: string | null): string | null {
  const t = String(tier || '').toLowerCase()
  if (t === 'minimal') return 'Low Risk'
  if (t === 'limited') return 'Moderate Risk'
  if (t === 'high') return 'High Risk'
  if (t === 'unacceptable') return 'Critical Risk'
  return null
}

function scoreLabel(
  options: Array<{ label?: string; score?: number }> | null | undefined,
  score: unknown,
): string | null {
  if (score === null || score === undefined || score === '') return null
  const n = Number(score)
  if (Number.isNaN(n) || !Array.isArray(options)) return null
  const hit = options.find((o) => Number(o.score) === n)
  return hit?.label || null
}

/** Merge C4 task responses from asset + scoping + assessment. Never sets control status. */
function mergeC4AutoResponses(
  current: Record<string, string>,
  auto: C4AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  const pairs: Array<[string, string | null]> = [
    ['task_1_System Purpose', auto.systemPurpose],
    ['task_1_Decision Type', auto.decisionType],
    ['task_1_Operational Context', auto.operationalContext],
    ['task_2', auto.riskTierSelect],
    ['task_3', auto.riskImpact],
  ]
  for (const [key, value] of pairs) {
    if (value && next[key] !== value) {
      next[key] = value
      changed = true
    }
  }
  return { next, changed }
}

type C2AutoState = {
  assetCount: number
  registerReady: boolean
  criteriaReady: boolean
  ownershipReady: boolean
  ownershipGaps: number
  sourceNote: string | null
}

/**
 * RegAnchor product criteria for what belongs in the inventory.
 * Satisfies C2 task 2 without a free-text policy when the registry is in use.
 */
const C2_INVENTORY_CRITERIA =
  'RegAnchor inventory criteria: AI assets registered in the organisation Registry with a purpose category (ML models, automated decision systems, prediction or output generators, and other classified uses). Entry requires purpose, risk tier, and ownership.'

/** Merge C2 task checkboxes from registry + ownership. Never sets control status. T4 stays manual. */
function mergeC2AutoResponses(
  current: Record<string, string>,
  auto: C2AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  if (auto.registerReady && next.task_1 !== 'done') {
    next.task_1 = 'done'
    changed = true
  }
  if (auto.criteriaReady && next.task_2 !== 'done') {
    next.task_2 = 'done'
    changed = true
  }
  if (auto.ownershipReady && next.task_3 !== 'done') {
    next.task_3 = 'done'
    changed = true
  }
  return { next, changed }
}

function assetHasInventoryOwners(a: {
  business_owner_id?: string | null
  technical_owner_id?: string | null
  compliance_owner_id?: string | null
  system_owner?: string | null
}) {
  const systemOk = Boolean(String(a.system_owner || '').trim() || a.compliance_owner_id)
  return Boolean(a.business_owner_id && a.technical_owner_id && systemOk)
}

type C3AutoState = {
  vendorName: string | null
  serviceProvided: string | null
  aiCapability: string | null
  pack: VendorGovernancePack | null
  riskReviewReady: boolean
  /** In-house: no external MSA/DPA to confirm. */
  contractsNotApplicable: boolean
  /** Monitoring frequency suggestion (T4). */
  monitoringFrequency: string | null
  responsibleOwner: string | null
  reviewDate: string | null
  sourceNote: string | null
}

/** Merge C3 responses from asset provider + vendor pack. External contracts stay manual unless N/A. */
function mergeC3AutoResponses(
  current: Record<string, string>,
  auto: C3AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  const pairs: Array<[string, string | null]> = [
    ['task_1_Vendor Name', auto.vendorName],
    ['task_1_Service Provided', auto.serviceProvided],
    ['task_1_AI Capability', auto.aiCapability],
  ]
  for (const [key, value] of pairs) {
    if (value && next[key] !== value) {
      next[key] = value
      changed = true
    }
  }
  // Cadence and owner are suggestions. Never overwrite, and never invent a review date.
  const soft: Array<[string, string | null]> = [
    ['task_4_Monitoring Frequency', auto.monitoringFrequency],
    ['task_4_Responsible Owner', auto.responsibleOwner],
  ]
  for (const [key, value] of soft) {
    if (value && !String(next[key] || '').trim()) {
      next[key] = value
      changed = true
    }
  }
  const oldFrequency = 'Quarterly, and on model or provider status changes (Monitoring + vendor status page)'
  if (next['task_4_Monitoring Frequency'] === oldFrequency) {
    next['task_4_Monitoring Frequency'] = 'Quarterly, and on provider status changes'
    changed = true
  }
  if (auto.riskReviewReady && next.task_2 !== 'done') {
    next.task_2 = 'done'
    changed = true
  }
  if (auto.contractsNotApplicable && next.task_3 !== 'done') {
    next.task_3 = 'done'
    changed = true
  }
  return { next, changed }
}

type C5AutoState = {
  reviewerRole: string | null
  department: string | null
  responsibleOwner: string | null
  /** Prefer member id when owner is an org member. */
  responsibleOwnerId: string | null
  overrideMechanism: string | null
  oversightMonitoring: string | null
  reviewProcess: string | null
  toolGateActive: boolean
  sourceNote: string | null
}

type C8AutoState = {
  /** Gateway is connected or has traffic. This is not an accuracy metric. */
  metricsReady: boolean
  monitoringProcess: string | null
  reviewSchedule: string | null
  liveRequests30d: number
  hardErrorRatePct: number | null
  testStatus: string | null
  testSummary: string | null
  isDemo: boolean
  sourceNote: string | null
  assetId: string | null
}

/** Soft-fill C8 monitoring process and review cadence when empty. Accuracy metrics stay manual. */
function mergeC8AutoResponses(
  current: Record<string, string>,
  auto: C8AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  if (auto.monitoringProcess && !String(next.task_2 || '').trim()) {
    next.task_2 = auto.monitoringProcess
    changed = true
  }
  if (auto.reviewSchedule && !String(next.task_3 || '').trim()) {
    next.task_3 = auto.reviewSchedule
    changed = true
  }
  return { next, changed }
}

const C7_DATA_GUARD_KEYS = [
  'dlp_financial',
  'dlp_identifiers',
  'dlp_contact_pii',
  'region_lock',
  'zero_retention',
] as const

/** Marks a client upload as the C7 bias / fairness report slot (not a platform attestation). */
const BIAS_EVIDENCE_MARKER = 'bias_testing_report'

function isBiasEvidenceUpload(e: { file_name?: string | null; description?: string | null }) {
  const desc = String(e.description || '')
  if (desc.includes(BIAS_EVIDENCE_MARKER)) return true
  if (desc.startsWith('Platform attestation:')) return false
  const hay = `${e.file_name || ''} ${desc}`.toLowerCase()
  return /\bbias\b|\bfairness\b|\bdiscriminat/.test(hay)
}

type C7AutoState = {
  dataController: string | null
  operationalDataSource: string | null
  retentionPeriod: string | null
  deletionProcess: string | null
  archiveMethod: string | null
  dlpActive: boolean
  regionLockActive: boolean
  zeroRetentionActive: boolean
  activeGuardCount: number
  testStatus: string | null
  isDemo: boolean
  dpiaDated: boolean
  personalData: boolean | null
  assetId: string | null
}

/** Soft-fill C7 values only. Lawful basis, bias, and training source stay manual. */
function mergeC7AutoResponses(
  current: Record<string, string>,
  auto: C7AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  const pairs: Array<[string, string | null]> = [
    ['task_1_Data Controller', auto.dataController],
    ['task_1_Operational Data Source', auto.operationalDataSource],
    ['task_4_Retention Period', auto.retentionPeriod],
    ['task_4_Deletion Process', auto.deletionProcess],
    ['task_4_Archive Method', auto.archiveMethod],
  ]
  for (const [key, value] of pairs) {
    if (value && !String(next[key] || '').trim()) {
      next[key] = value
      changed = true
    }
  }
  return { next, changed }
}

/** Merge C5 responses from asset owners + RegAnchor pause / tool gate. Review process stays mostly manual. */
function mergeC5AutoResponses(
  current: Record<string, string>,
  auto: C5AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  const pairs: Array<[string, string | null]> = [
    ['task_1_Reviewer Role', auto.reviewerRole],
    ['task_1_Department', auto.department],
    ['task_1_Responsible Owner', auto.responsibleOwner],
    ['task_3', auto.overrideMechanism],
    ['task_4', auto.oversightMonitoring],
  ]
  for (const [key, value] of pairs) {
    if (value && next[key] !== value) {
      next[key] = value
      changed = true
    }
  }
  if (auto.reviewProcess && !next.task_2) {
    next.task_2 = auto.reviewProcess
    changed = true
  }
  return { next, changed }
}

type C6AutoState = {
  customerFacing: boolean | null
  disclosureText: string | null
  labellingNotes: string | null
  disclosureReady: boolean
  /** Only set when obligation disclosure text is present. */
  disclosureSelect: string | null
  /** Soft suggest when empty; never from assessment maturity alone. */
  explainabilitySuggest: string | null
  assessmentHint: string | null
  sourceNote: string | null
  assetId: string | null
}

/** Merge C6: T1 only when disclosure text exists. T2 soft-suggest. T3 manual. */
function mergeC6AutoResponses(
  current: Record<string, string>,
  auto: C6AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  if (auto.disclosureSelect && next.task_1 !== auto.disclosureSelect) {
    next.task_1 = auto.disclosureSelect
    changed = true
  }
  if (auto.explainabilitySuggest && !next.task_2) {
    next.task_2 = auto.explainabilitySuggest
    changed = true
  }
  return { next, changed }
}

function testKeyLabel(testKey: string): string {
  switch (testKey) {
    case 'human_oversight_tool_gate':
      return 'Approved tools and action gate'
    case 'data_governance_guardrails':
      return 'Data governance guardrails'
    case 'inventory_coverage':
      return 'Inventory coverage'
    case 'model_monitoring':
    case 'model_monitoring_gateway':
      return 'Model monitoring'
    case 'eval_suite_freshness':
      return 'Security evaluation freshness'
    default:
      return testKey.replace(/_/g, ' ')
  }
}

/** Friendlier operator copy for known automated-test summaries. */
function testSummaryDisplay(testKey: string, summary: string): string {
  if (testKey !== 'eval_suite_freshness') return summary
  if (
    summary.includes('No evaluation run recorded') ||
    summary.includes('No compliance-eligible security evaluation run') ||
    summary.includes('No security evaluation run on this asset yet') ||
    summary.includes('coming next')
  ) {
    return 'No eligible security run yet. Run the security suite on a live organisation, or upload a red-team report.'
  }
  if (
    summary.includes('Evaluation runs here are not evidence') ||
    summary.includes('product learning only')
  ) {
    return 'Demo runs are for learning only and do not count as compliance evidence.'
  }
  if (
    summary.includes('No evaluation run in the last 30 days') ||
    summary.includes('No compliance-eligible security evaluation in the last 30 days')
  ) {
    return summary.replace(
      'Run an evaluation suite to refresh evidence.',
      'Run or refresh the security suite.',
    )
  }
  return summary
}

type C9GuardrailMode = { key: string; label: string; mode: string; active: boolean }

type C9AutoState = {
  modelVersion: string | null
  deploymentDate: string | null
  updateHistory: string | null
  injectionActive: boolean
  toolGateActive: boolean
  guardrails: C9GuardrailMode[]
  latestEvalSummary: string | null
  latestEvalStatus: string | null
  hasEvalRun: boolean
  isDemo: boolean
  /** Latest completed suite run (mirrors Registry asset eval). */
  latestRun: SecurityEvalRun | null
  /** C8 monitoring assignment on the same asset (Art. 15 accuracy limb). */
  c8AssignmentId: string | null
  c8TestStatus: string | null
  sourceNote: string | null
  assetId: string | null
}

/** Soft-fill C9 version fields from the asset; Task 2 when robustness smoke passed. */
function mergeC9AutoResponses(
  current: Record<string, string>,
  auto: C9AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  const pairs: Array<[string, string | null]> = [
    ['task_3_Model Version', auto.modelVersion],
    ['task_3_Deployment Date', auto.deploymentDate],
    ['task_3_Update History', auto.updateHistory],
  ]
  if (robustnessSmokePassed(auto.latestRun)) {
    pairs.push(['task_2', 'Robustness testing completed'])
  }
  for (const [key, value] of pairs) {
    if (value && !String(next[key] || '').trim()) {
      next[key] = value
      changed = true
    }
  }
  const version = String(next['task_3_Model Version'] || '')
  if (/^anthropic\s*[·,]\s*other$/i.test(version)) {
    next['task_3_Model Version'] = ''
    changed = true
  }
  const history = String(next['task_3_Update History'] || '')
  if (history.includes(' · ')) {
    next['task_3_Update History'] = history.replace(/\s*·\s*/g, ', ')
    changed = true
  }
  return { next, changed }
}

type C10LinkedEvent = {
  id: string
  outcome: string
  created_at: string
  model?: string | null
  guardrailSummary: string | null
}

type C10Incident = {
  id: string
  title: string
  status: string
  severity: string
  detected_at: string
  notified_at?: string | null
  closed_at?: string | null
  summary?: string | null
  gateway_event_ids?: string[] | null
  linkedEvents: C10LinkedEvent[]
}

type C10AutoState = {
  incidents: C10Incident[]
  openCount: number
  linkedEventCount: number
  hasAttestation: boolean
  responsibleOwner: string | null
  assetId: string | null
  isDemo: boolean
}

const c10RequestCol = createColumnHelper<C10LinkedEvent>()

function dedupeC10Incidents(incidents: C10Incident[]) {
  const seen = new Set<string>()
  return incidents.filter((row) => {
    const key = (row.linkedEvents.length ? row.linkedEvents.map((e) => e.id) : row.gateway_event_ids || [])
      .slice()
      .sort()
      .join(',')
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function c10GuardrailSummary(hits: unknown): string | null {
  if (!Array.isArray(hits) || hits.length === 0) return null
  const labels = hits
    .map((h) => {
      if (!h || typeof h !== 'object') return ''
      const row = h as { key?: string; action?: string; detail?: string }
      const name = row.key ? guardrailLabel(row.key) || row.key.replace(/_/g, ' ') : ''
      const action = row.action ? String(row.action).toLowerCase() : ''
      if (name && action) return `${name} ${action}`
      return name || action
    })
    .filter(Boolean)
  if (!labels.length) return null
  return labels.slice(0, 2).join(', ')
}

type C11CoverageRow = {
  id: string
  label: string
  where: string
  tone: 'ok' | 'warn' | 'neutral'
  status: string
}

type C11AssetFields = {
  id?: string | null
  provider_slug?: string | null
  vendor?: string | null
  model_name?: string | null
  purpose_category?: string | null
  intended_purpose?: string | null
  provider_ifu?: string | null
  risk_tier?: string | null
}

type C11AutoState = {
  assetId: string | null
  modelType: string | null
  purpose: string | null
  operationalContext: string | null
  riskDraft: string | null
  rows: C11CoverageRow[]
  hasAttestation: boolean
  descriptionOnFile: boolean
  instructionsOnFile: boolean
}

function cleanDocValue(value?: string | null) {
  const v = String(value || '').trim()
  if (!v) return null
  const low = v.toLowerCase()
  if (low === 'other' || low === 'not set' || low === 'unclassified' || low === 'none') return null
  return v
}

function c11ModelType(providerSlug?: string | null, vendor?: string | null, modelName?: string | null) {
  const model = cleanDocValue(modelName)
  if (!model) return null
  const provider = labelProvider(providerSlug, vendor)
  if (!provider || provider === 'Not set' || provider === 'Other') return model
  return `${provider} ${model}`
}

/** Annex IV pointers for this asset. On file only when RegAnchor holds the fact. */
function buildC11Auto(asset: C11AssetFields | null): Omit<C11AutoState, 'hasAttestation'> {
  const modelType = asset ? c11ModelType(asset.provider_slug, asset.vendor, asset.model_name) : null
  const purpose =
    cleanDocValue(asset?.intended_purpose) || cleanDocValue(labelPurpose(asset?.purpose_category))
  const tier = cleanDocValue(asset?.risk_tier)
  const tierLabel = tier ? labelTier(tier) : null
  const purposeLabel = cleanDocValue(labelPurpose(asset?.purpose_category))
  const contextBits = [
    tierLabel && tierLabel !== 'Unclassified' ? `${tierLabel} risk` : null,
    purposeLabel,
  ].filter((bit): bit is string => Boolean(bit))
  const operationalContext = contextBits.length ? contextBits.join(', ') : null
  const instructionsOnFile = Boolean(cleanDocValue(asset?.provider_ifu))
  const descriptionOnFile = Boolean(purpose || modelType)
  const riskOnFile = Boolean(tierLabel && tierLabel !== 'Unclassified')
  const rows: C11CoverageRow[] = [
    {
      id: 'description',
      label: 'General description',
      where: 'This asset',
      tone: descriptionOnFile ? 'ok' : 'warn',
      status: descriptionOnFile ? 'On file' : 'Not held',
    },
    {
      id: 'instructions',
      label: 'Provider instructions',
      where: 'Obligation records',
      tone: instructionsOnFile ? 'ok' : 'warn',
      status: instructionsOnFile ? 'On file' : 'Not held',
    },
    {
      id: 'oversight',
      label: 'Human oversight',
      where: 'Control 5',
      tone: 'neutral',
      status: 'Other control',
    },
    {
      id: 'monitoring',
      label: 'Operational monitoring',
      where: 'Control 8',
      tone: 'neutral',
      status: 'Other control',
    },
    {
      id: 'benchmarks',
      label: 'Accuracy benchmarks',
      where: 'Not in Monitoring',
      tone: 'warn',
      status: 'Not held',
    },
    {
      id: 'risk',
      label: 'Risk tier',
      where: 'Registry and Control 4',
      tone: riskOnFile ? 'ok' : 'warn',
      status: riskOnFile ? 'On file' : 'Not held',
    },
    {
      id: 'training',
      label: 'Training data',
      where: 'Provider record',
      tone: 'warn',
      status: 'Not held',
    },
    {
      id: 'architecture',
      label: 'Model architecture',
      where: 'Upload if you have it',
      tone: 'warn',
      status: 'Not held',
    },
    {
      id: 'standards',
      label: 'Standards and declaration',
      where: 'Not held here',
      tone: 'warn',
      status: 'Not held',
    },
    {
      id: 'postmarket',
      label: 'Post-market incidents',
      where: 'Control 10',
      tone: 'neutral',
      status: 'Other control',
    },
  ]
  const riskDraft = [
    tierLabel && tierLabel !== 'Unclassified' ? `Risk tier: ${tierLabel}.` : null,
    purpose ? `Purpose: ${purpose}` : null,
    'Operational monitoring sits on Control 8. Serious incidents sit on Control 10.',
    'Training data, model architecture, and accuracy benchmarks are not held in RegAnchor.',
    'The quality management system is Control 1 (Article 17).',
  ]
    .filter((line): line is string => Boolean(line))
    .join(' ')
  return {
    assetId: asset?.id || null,
    modelType,
    purpose,
    operationalContext,
    riskDraft,
    rows,
    descriptionOnFile,
    instructionsOnFile,
  }
}

function c11RecordBody(record: Omit<C11AutoState, 'hasAttestation'>) {
  return [
    'Article 11 technical record for this asset. This is not a completed Annex IV file.',
    'Article 17, the quality management system, is Control 1.',
    '',
    record.modelType ? `Model: ${record.modelType}` : 'Model: not held on the asset.',
    record.purpose ? `Purpose: ${record.purpose}` : 'Purpose: not held on the asset.',
    record.operationalContext
      ? `Context: ${record.operationalContext}`
      : 'Context: not held on the asset.',
    record.instructionsOnFile
      ? 'Provider instructions: on the asset.'
      : 'Provider instructions: not held on the asset.',
    '',
    'Annex IV coverage:',
    ...record.rows.map((row) => `- ${row.label}: ${row.status}. ${row.where}.`),
  ].join('\n')
}

/** About six months. Article 26(6) asks deployers to keep logs at least this long. */
const C12_SIX_MONTH_DAYS = 183

type C12Facts = {
  assetId: string | null
  eventDays: number
  contentDays: number
  captureContent: boolean
  requestCount: number
  pauseCount: number
  changeCount: number
}

type C12AutoState = C12Facts & {
  rows: C11CoverageRow[]
  hasAttestation: boolean
  requestOnFile: boolean
  retentionMeets: boolean
}

function c12RetentionNote(choice: string, eventDays: number): string | null {
  if (choice === '30 days' || choice === '90 days') {
    return 'Shorter than six months. Article 26(6) asks deployers to keep logs for at least six months.'
  }
  if (choice === '3 years' && eventDays < 365 * 3) {
    return `Platform request records are kept ${eventDays} days, which is shorter than 3 years.`
  }
  if (choice === '1 year' && eventDays < 365) {
    return `Platform request records are kept ${eventDays} days, which is shorter than 1 year.`
  }
  return null
}

function buildC12Auto(facts: C12Facts): Omit<C12AutoState, 'hasAttestation'> {
  const retentionMeets = facts.eventDays >= C12_SIX_MONTH_DAYS
  const requestOnFile = facts.requestCount > 0
  const rows: C11CoverageRow[] = [
    {
      id: 'requests',
      label: 'Request log',
      where: 'Time, model, outcome, guardrail, runtime key',
      tone: requestOnFile ? 'ok' : 'neutral',
      status: requestOnFile ? 'On file' : 'None yet',
    },
    {
      id: 'content',
      label: 'Prompt and reply',
      where: facts.captureContent ? `Kept ${facts.contentDays} days` : 'Capture is off',
      tone: facts.captureContent && facts.contentDays >= C12_SIX_MONTH_DAYS ? 'ok' : 'warn',
      status: facts.captureContent ? 'On file' : 'Not held',
    },
    {
      id: 'retention',
      label: 'Request retention',
      where: `${facts.eventDays} days`,
      tone: retentionMeets ? 'ok' : 'warn',
      status: retentionMeets ? 'Meets six months' : 'Under six months',
    },
    {
      id: 'changes',
      label: 'Asset changes',
      where: 'Audit trail',
      tone: facts.changeCount > 0 ? 'ok' : 'neutral',
      status: facts.changeCount > 0 ? 'On file' : 'None yet',
    },
    {
      id: 'pauses',
      label: 'Pauses',
      where: 'Monitoring',
      tone: facts.pauseCount > 0 ? 'ok' : 'neutral',
      status: facts.pauseCount > 0 ? 'On file' : 'None yet',
    },
    {
      id: 'review',
      label: 'Log review',
      where: 'Upload a review record',
      tone: 'warn',
      status: 'Not held',
    },
  ]
  return { ...facts, rows, requestOnFile, retentionMeets }
}

function c12RecordBody(facts: C12Facts) {
  const record = buildC12Auto(facts)
  return [
    'Article 26(6) log for gateway traffic on this asset. This is not the provider Article 12 log of the model.',
    '',
    record.retentionMeets
      ? `Request records are kept ${facts.eventDays} days. That meets at least six months.`
      : `Request records are kept ${facts.eventDays} days. That is under six months.`,
    facts.captureContent
      ? `Prompt and reply capture is on, kept ${facts.contentDays} days. That is separate from the request record.`
      : 'Prompt and reply capture is off. The log does not store the prompt or the reply.',
    facts.requestCount > 0
      ? `Live requests on this asset: ${facts.requestCount}. Each row keeps time, model, outcome, guardrail result, and runtime key.`
      : 'No live requests for this asset yet.',
    facts.pauseCount > 0
      ? `Pauses recorded: ${facts.pauseCount}.`
      : 'No pauses recorded. Pause agent is available in Monitoring.',
    facts.changeCount > 0
      ? `Asset changes and runtime key events on the audit trail: ${facts.changeCount}.`
      : 'No asset changes recorded on the audit trail yet.',
    'Log review is not held. Monthly, quarterly, or incident review stays a human record.',
    'Calls that do not pass through the gateway are not in this log.',
  ].join('\n')
}

async function loadC12Facts(orgId: string, assetId: string | null): Promise<C12Facts> {
  const { data: settings } = await sb
    .from('org_gateway_settings')
    .select('event_retention_days,content_retention_days,capture_content')
    .eq('org_id', orgId)
    .maybeSingle()
  const s = settings as {
    event_retention_days?: number
    content_retention_days?: number
    capture_content?: boolean
  } | null
  let requestCount = 0
  let pauseCount = 0
  let changeCount = 0
  if (assetId) {
    const [requests, pauses, changes] = await Promise.all([
      sb
        .from('gateway_request_events')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .eq('asset_id', assetId)
        .neq('environment', 'simulated'),
      sb
        .from('gateway_agent_pauses')
        .select('asset_id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .eq('asset_id', assetId),
      sb
        .from('registry_audit_log')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .eq('entity_id', assetId)
        .in('action', [
          'system_updated',
          'asset_gateway_token_minted',
          'asset_gateway_token_revoked',
          'asset_gateway_token_renamed',
        ]),
    ])
    requestCount = requests.count || 0
    pauseCount = pauses.count || 0
    changeCount = changes.count || 0
  }
  return {
    assetId,
    eventDays: s?.event_retention_days ?? 400,
    contentDays: s?.content_retention_days ?? 30,
    captureContent: s?.capture_content === true,
    requestCount,
    pauseCount,
    changeCount,
  }
}

/** Soft-fill C10 reporting owner from the control assignee. Criteria and investigation stay manual. */
function mergeC10AutoResponses(
  current: Record<string, string>,
  auto: C10AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  if (auto.responsibleOwner && !String(next['task_2_Responsible Team'] || '').trim()) {
    next['task_2_Responsible Team'] = auto.responsibleOwner
    changed = true
  }
  return { next, changed }
}

function c10IncidentTone(status: string): 'ok' | 'warn' | 'risk' | 'neutral' {
  if (status === 'closed') return 'ok'
  if (status === 'notified') return 'warn'
  if (status === 'investigating' || status === 'open') return 'warn'
  return 'neutral'
}

function c10IncidentStatusLabel(status: string) {
  if (status === 'open') return 'Open'
  if (status === 'investigating') return 'Investigating'
  if (status === 'notified') return 'Notified'
  if (status === 'closed') return 'Closed'
  return status
}

/** Soft-fill C11 description and a risk draft when empty. Confirmation and cadence stay manual. */
function mergeC11AutoResponses(
  current: Record<string, string>,
  auto: C11AutoState | null,
): { next: Record<string, string>; changed: boolean } {
  if (!auto) return { next: current, changed: false }
  const next = { ...current }
  let changed = false
  const pairs: Array<[string, string | null]> = [
    ['task_1_AI Model Type', auto.modelType],
    ['task_1_Purpose', auto.purpose],
    ['task_1_Operational Context', auto.operationalContext],
  ]
  for (const [key, value] of pairs) {
    if (value && !String(next[key] || '').trim()) {
      next[key] = value
      changed = true
    }
  }
  if (auto.riskDraft && !String(next.task_3 || '').trim()) {
    next.task_3 = auto.riskDraft
    changed = true
  }
  return { next, changed }
}

/**
 * Optional off-platform reference URL for tasks that usually live in T&Cs,
 * privacy notices, trust centres, or shared document stores.
 * Stored as task_{n}_reference_url in task_responses. Does not satisfy the control alone.
 */
const TASK_REFERENCE_LINKS: Record<number, Partial<Record<number, { label: string; hint: string }>>> = {
  3: {
    3: {
      label: 'Signed contract or MSA location',
      hint: 'SharePoint, DocuSign, or vendor portal (optional; upload still preferred)',
    },
  },
  6: {
    1: {
      label: 'Where disclosure is shown',
      hint: 'Live product page, chatbot notice, or trust centre URL',
    },
    3: {
      label: 'Appeal or complaints process',
      hint: 'Privacy notice, T&Cs, complaints policy, or trust centre page',
    },
  },
  7: {
    2: {
      label: 'Privacy notice or lawful-basis record',
      hint: 'Public privacy notice or internal RoPA / lawful-basis note',
    },
    4: {
      label: 'Retention policy',
      hint: 'Published retention schedule or policy page',
    },
  },
  9: {
    1: {
      label: 'Security test report',
      hint: 'Pen-test, red-team, or security assessment report URL',
    },
  },
  10: {
    2: {
      label: 'Incident reporting channel or policy',
      hint: 'Incident policy, status page, or reporting form',
    },
  },
  11: {
    2: {
      label: 'Technical documentation',
      hint: 'Model card, architecture note, or trust-centre tech docs',
    },
  },
}

function asControlNumber(value: string | number | null | undefined): number | null {
  if (value == null || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function taskReferenceMeta(controlNumber?: number | null, taskNumber?: number | null) {
  if (controlNumber == null || taskNumber == null) return null
  return TASK_REFERENCE_LINKS[Number(controlNumber)]?.[Number(taskNumber)] || null
}

function normalizeHttpUrl(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  if (/^https?:\/\//i.test(t)) return t
  return `https://${t}`
}

const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024
const EVIDENCE_ACCEPT = '.pdf,.docx,.doc,.png,.jpg,.jpeg,.md'

function fmtEvidenceSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Client-facing evidence title. Strip platform markers and internal keys. */
function evidenceDisplayTitle(e: { file_name?: string | null; description?: string | null }) {
  const desc = String(e.description || '')
  if (desc.startsWith('Platform attestation:')) {
    let title = desc.replace(/^Platform attestation:\s*/i, '')
    title = title.replace(/\s*[|·]\s*[a-z0-9_]+:\S[\s\S]*$/i, '').trim()
    title = title.replace(/\s+[a-z0-9_]+(?:\:[^\s|·]+)+\s*$/i, '').trim()
    return title || e.file_name || 'Platform attestation'
  }
  if (isBiasEvidenceUpload(e)) return `Bias testing report: ${e.file_name || 'file'}`
  return e.file_name || 'Evidence file'
}

/** Roles that can update control assignments (matches RLS ca_update / eu_insert). */
const ASSIGNABLE_ROLES = new Set(['owner', 'admin', 'editor'])

function canBeAssignee(role?: string | null) {
  return ASSIGNABLE_ROLES.has(String(role || '').toLowerCase())
}

/** Always refresh — getSession alone can return an expired JWT after a long tab. */
async function freshAccessToken(): Promise<string | null> {
  const { data: refreshed, error } = await sb.auth.refreshSession()
  if (!error && refreshed.session?.access_token) {
    return refreshed.session.access_token
  }
  const { data: first } = await sb.auth.getSession()
  return first.session?.access_token || null
}

function mailErrorMessage(err: unknown): string {
  if (err instanceof EdgeError) return err.message || 'Email could not be sent'
  if (err instanceof Error && err.message) return err.message
  return 'Email could not be sent'
}

type Control = {
  id: string
  title?: string | null
  control_number?: string | number | null; reference?: string | null
  control_type?: string | null
  pillar?: string | null
  description?: string | null
  purpose?: string | null
  evidence_types?: string[] | null
  is_org_level?: boolean | null
}

type Assignment = {
  id: string
  status?: string | null
  status_mode?: 'manual' | 'evidence' | null
  notes?: string | null
  due_date?: string | null
  priority?: string | null
  assigned_to?: string | null
  assigned_by?: string | null
  assigned_at?: string | null
  control_id?: string | null
  system_id?: string | null
  task_responses?: Record<string, string> | null
  governance_controls?: Control | null
  ai_systems?: { name?: string | null } | null
}

type ControlTask = {
  id: string
  control_id: string
  task_number: number
  title: string
  description?: string | null
  task_type: string
  display_order?: number | null
  options?: { options?: string[]; fields?: string[] } | null
}

type Evidence = {
  id: string
  file_name: string
  file_path: string
  description?: string | null
  uploaded_at?: string | null
  review_status?: 'submitted' | 'accepted' | 'changes_requested' | null
  review_note?: string | null
  reviewed_at?: string | null
}

const REVIEW_LABEL = {
  submitted: { tone: 'neutral', label: 'In review' },
  accepted: { tone: 'ok', label: 'Accepted' },
  changes_requested: { tone: 'warn', label: 'Changes requested' },
} as const

type ControlTestResult = {
  id: string
  test_key: string
  status: 'pass' | 'fail' | 'error' | 'inconclusive'
  summary: string
  checked_at: string
  fresh_until: string
  source: 'scheduled' | 'manual'
}

type StatusException = {
  id: string
  reason: string
  approver_name: string
  granted_at: string
}

function testResultBadge(r: ControlTestResult): { tone: 'ok' | 'risk' | 'warn' | 'neutral'; label: string } {
  const isStale = (r.status === 'pass' || r.status === 'fail') && new Date(r.fresh_until).getTime() < Date.now()
  if (isStale) return { tone: 'warn', label: 'Stale' }
  if (r.status === 'pass') return { tone: 'ok', label: 'Passing' }
  if (r.status === 'fail') return { tone: 'risk', label: 'Failing' }
  if (r.status === 'error') return { tone: 'risk', label: 'Error' }
  if (r.status === 'inconclusive') return { tone: 'warn', label: 'Inconclusive' }
  return { tone: 'neutral', label: 'Not testable' }
}

/** Latest result per test_key (history is kept in DB; UI shows current only). */
function latestTestsByKey(rows: ControlTestResult[]): ControlTestResult[] {
  const seen = new Set<string>()
  const out: ControlTestResult[] = []
  for (const r of rows) {
    if (seen.has(r.test_key)) continue
    seen.add(r.test_key)
    out.push(r)
  }
  return out
}

type SupportReq = {
  id: string
  client_message?: string | null
  status?: string | null
  requested_at?: string | null
  mla_response?: string | null
}

type Member = { id: string; name: string; role: string }

const CONTROL_DETAIL_RAIL = [
  { id: 'overview', label: 'Overview' },
  { id: 'assignment', label: 'Assignment' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'support', label: 'Expert help' },
]

function controlDetailRail(controlNumber?: number | null) {
  const n = Number(controlNumber)
  const extra =
    n === 10
      ? { id: 'incidents', label: 'Incidents' }
      : n === 11
        ? { id: 'technical-record', label: 'Technical record' }
        : n === 12
          ? { id: 'audit-log', label: 'Audit log' }
          : null
  if (!extra) return CONTROL_DETAIL_RAIL
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'assignment', label: 'Assignment' },
    { id: 'tasks', label: 'Tasks' },
    extra,
    { id: 'evidence', label: 'Evidence' },
    { id: 'support', label: 'Expert help' },
  ]
}

function asOne<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] || null : value
}

function isDone(status?: string | null) {
  return status === 'implemented' || status === 'verified'
}

function titleCase(s?: string | null) {
  if (!s) return ''
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function fieldHint(label: string) {
  const l = label.toLowerCase()
  if (l.includes('email')) return 'name@company.com'
  if (l.includes('date')) return 'YYYY-MM-DD'
  if (l.includes('url') || l.includes('link')) return 'https://'
  return ''
}

/** Catalogue options used an em dash. Menus and saved values both use a comma so the select can match. */
function normalizeTaskOption(value: string) {
  return value.replace(/\s*[—–]\s*/g, ', ')
}

function taskDone(t: ControlTask, resp: Record<string, string>) {
  const key = `task_${t.task_number}`
  const val = resp[key] || ''
  if (t.task_type === 'checkbox') return val === 'done'
  if (t.task_type === 'fields') {
    const fields = t.options?.fields || []
    return fields.length > 0 && fields.every((f) => (resp[`${key}_${f}`] || '').trim() !== '')
  }
  return val.trim() !== ''
}

type NavState = {
  from?: 'controls' | 'registry'
  assetId?: string
  assetName?: string
}

export function ControlsDetailPage() {
  const { id } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const nav = (location.state || {}) as NavState
  const fromRegistry = nav.from === 'registry'
  const { session, org, profile, canWriteRegistry, canDeleteRegistry, role } = useAuth()
  const orgId = org?.id || null
  const userId = session?.user?.id
  const canWrite = Boolean(canWriteRegistry)
  const canDecide = role === 'owner' || role === 'admin'
  const showPolicyDraftCta = canUsePolicyDrafting(org) && canDraftPolicies(role)

  const [assign, setAssign] = useState<Assignment | null>(null)
  const [tasks, setTasks] = useState<ControlTask[]>([])
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [pendingEvidence, setPendingEvidence] = useState<File | null>(null)
  const [evidenceDragOver, setEvidenceDragOver] = useState(false)
  const [testResults, setTestResults] = useState<ControlTestResult[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [support, setSupport] = useState<SupportReq[]>([])
  const [exception, setException] = useState<StatusException | null>(null)
  const [exceptionOpen, setExceptionOpen] = useState(false)
  const [exceptionReason, setExceptionReason] = useState('')
  const [exceptionApprover, setExceptionApprover] = useState('')
  const [exceptionError, setExceptionError] = useState('')
  const [revokeOpen, setRevokeOpen] = useState(false)
  const [revokeReason, setRevokeReason] = useState('')
  const [responses, setResponses] = useState<Record<string, string>>({})
  const [assignedTo, setAssignedTo] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [priority, setPriority] = useState('medium')
  const [assignInfo, setAssignInfo] = useState('')
  const [assignSuggestNote, setAssignSuggestNote] = useState('')
  const [assignStatus, setAssignStatus] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [supportMsg, setSupportMsg] = useState('')
  const [c1Policy, setC1Policy] = useState<C1PolicyState | null>(null)
  const [c4Satisfied, setC4Satisfied] = useState(false)
  const [c4AssetLabel, setC4AssetLabel] = useState<string | null>(null)
  const [c4Auto, setC4Auto] = useState<C4AutoState | null>(null)
  const [c2Auto, setC2Auto] = useState<C2AutoState | null>(null)
  const [c3Auto, setC3Auto] = useState<C3AutoState | null>(null)
  const [c5Auto, setC5Auto] = useState<C5AutoState | null>(null)
  const [c7Auto, setC7Auto] = useState<C7AutoState | null>(null)
  const [c8Auto, setC8Auto] = useState<C8AutoState | null>(null)
  const [c6Auto, setC6Auto] = useState<C6AutoState | null>(null)
  const [c9Auto, setC9Auto] = useState<C9AutoState | null>(null)
  const [labOpen, setLabOpen] = useState(false)
  const [labName, setLabName] = useState('')
  const [labReport, setLabReport] = useState('')
  const [labOutcomes, setLabOutcomes] = useState<Record<string, string>>({})
  const [labError, setLabError] = useState('')
  const [c10Auto, setC10Auto] = useState<C10AutoState | null>(null)
  const [c11Auto, setC11Auto] = useState<C11AutoState | null>(null)
  const [c12Auto, setC12Auto] = useState<C12AutoState | null>(null)
  const [c10StatusFilter, setC10StatusFilter] = useState('all')
  const [c10Request, setC10Request] = useState<GatewayEvent | null>(null)
  const [c10GatewaySettings, setC10GatewaySettings] = useState<GatewaySettings | null>(null)
  const [linkAssets, setLinkAssets] = useState<{ id: string; name: string }[]>([])
  const [linkAssetId, setLinkAssetId] = useState('')
  const c1AutoKeyRef = useRef('')
  const c4AutoKeyRef = useRef('')
  const c2AutoKeyRef = useRef('')
  const c3AutoKeyRef = useRef('')
  const c5AutoKeyRef = useRef('')
  const c7AutoKeyRef = useRef('')
  const c8AutoKeyRef = useRef('')
  const c6AutoKeyRef = useRef('')
  const c9AutoKeyRef = useRef('')
  const c10AutoKeyRef = useRef('')
  const c11AutoKeyRef = useRef('')
  const fileRef = useRef<HTMLInputElement>(null)
  const assignStatusTimer = useRef<number | undefined>(undefined)

  const ctrl = assign?.governance_controls
  const rawTitle = ctrl?.title || 'Control'
  const code = controlCode(ctrl?.control_number, ctrl?.reference)
  const title = code ? `${code} ${rawTitle}` : rawTitle
  const systemId = (fromRegistry && nav.assetId) || assign?.system_id || null
  const assetLabel =
    (fromRegistry && nav.assetName) ||
    assign?.ai_systems?.name ||
    (ctrl?.is_org_level ? 'Organisation-level' : 'Unlinked asset')

  function pushToast(text: string) {
    if (!text.trim()) return
    const tid =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `t-${Date.now()}-${Math.random().toString(16).slice(2)}`
    setToasts((prev) => [...prev, { id: tid, text }])
  }

  function dismissToast(toastId: string) {
    setToasts((prev) => prev.filter((t) => t.id !== toastId))
  }

  const crumbs =
    fromRegistry && systemId
      ? [
          { label: 'Registry', to: '/registry' },
          { label: assetLabel, to: `/registry/${systemId}?tab=controls` },
          { label: title },
        ]
      : [
          { label: 'Controls', to: '/controls' },
          { label: title },
        ]

  const backTo =
    fromRegistry && systemId ? `/registry/${systemId}?tab=controls` : '/controls'
  const backLabel = fromRegistry && systemId ? 'Back to asset controls' : 'Back to controls'

  usePageChrome({
    title,
    breadcrumbs: crumbs,
    openRail: true,
  })

  async function loadEvidence(assignmentId: string) {
    const { data } = await sb
      .from('evidence_uploads')
      .select('id,file_name,file_path,description,uploaded_at,review_status,review_note,reviewed_at')
      .eq('control_assignment_id', assignmentId)
      .order('uploaded_at', { ascending: false })
    setEvidence((data as Evidence[]) || [])
  }

  const loadC1PolicyState = useCallback(
    async (controlId: string | null | undefined) => {
      if (!orgId || !controlId) {
        setC1Policy(null)
        setC4Satisfied(false)
        setC4AssetLabel(null)
        return
      }
      const [{ data: tpl }, { data: pols }, { data: c4Rows }] = await Promise.all([
        sb
          .from('policy_templates')
          .select('id,title')
          .eq('is_active', true)
          .eq('linked_control_number', 1)
          .maybeSingle(),
        sb
          .from('policy_documents')
          .select('id,title,version,published_at,linked_control_id')
          .eq('org_id', orgId)
          .order('updated_at', { ascending: false })
          .limit(40),
        sb
          .from('control_assignments')
          .select(
            'id,status,system_id,control_id,task_responses,ai_systems(name),governance_controls!inner(id,control_number)',
          )
          .eq('org_id', orgId)
          .eq('governance_controls.control_number', 4),
      ])
      const rows =
        (pols as {
          id: string
          title: string
          version?: string | null
          published_at?: string | null
          linked_control_id?: string | null
        }[]) || []
      const linkedPublished = rows.find((p) => p.published_at && p.linked_control_id === controlId)
      const titledPublished = rows.find(
        (p) => p.published_at && /ai governance policy/i.test(p.title || ''),
      )
      const published = linkedPublished || titledPublished || null
      const draft = rows.find(
        (p) =>
          !p.published_at &&
          (p.linked_control_id === controlId || /ai governance policy/i.test(p.title || '')),
      )

      let signerName: string | null = null
      let signedAt: string | null = null
      let signMethod: string | null = null
      if (published?.id && published.version) {
        const { data: ack } = await sb
          .from('policy_acknowledgments')
          .select('user_id,acknowledged_at,acknowledgment_method,version_acknowledged')
          .eq('org_id', orgId)
          .eq('policy_id', published.id)
          .eq('version_acknowledged', published.version)
          .order('acknowledged_at', { ascending: true })
          .limit(1)
          .maybeSingle()
        if (ack?.user_id) {
          signedAt = (ack.acknowledged_at as string) || null
          signMethod = (ack.acknowledgment_method as string) || 'click'
          const { data: signer } = await sb
            .from('profiles')
            .select('first_name,last_name,full_name,email')
            .eq('id', ack.user_id)
            .maybeSingle()
          signerName = personDisplayName(signer)
        }
      }

      const c4List =
        (c4Rows as {
          id: string
          status?: string | null
          control_id?: string | null
          task_responses?: Record<string, string> | null
          ai_systems?: { name?: string | null } | { name?: string | null }[] | null
          governance_controls?: { id?: string; control_number?: number } | { id?: string; control_number?: number }[] | null
        }[]) || []
      const c4ControlIds = [
        ...new Set(
          c4List
            .map((r) => r.control_id || asOne(r.governance_controls)?.id || null)
            .filter((id): id is string => Boolean(id)),
        ),
      ]
      let c4CatalogueTasks: ControlTask[] = []
      if (c4ControlIds.length) {
        const { data: c4TaskRows } = await sb
          .from('control_tasks')
          .select('id,control_id,task_number,title,description,task_type,display_order,options')
          .in('control_id', c4ControlIds)
          .order('display_order')
        c4CatalogueTasks = (c4TaskRows as ControlTask[]) || []
      }
      // C1 T3: C4 tasks complete is enough (evidence may still be pending). Implemented also counts.
      const c4Satisfying = c4List.find((r) => {
        if (isDone(r.status)) return true
        const ctrlId = r.control_id || asOne(r.governance_controls)?.id
        const tasksFor = c4CatalogueTasks.filter((t) => t.control_id === ctrlId)
        if (!tasksFor.length) return false
        const resp = (r.task_responses as Record<string, string>) || {}
        return tasksFor.every((t) => taskDone(t, resp))
      })
      setC4Satisfied(Boolean(c4Satisfying))
      setC4AssetLabel(c4Satisfying ? asOne(c4Satisfying.ai_systems)?.name || 'an asset' : null)

      setC1Policy({
        templateId: (tpl as { id?: string } | null)?.id || null,
        templateTitle: (tpl as { title?: string } | null)?.title || 'AI Governance Policy',
        publishedId: published?.id || null,
        publishedTitle: published?.title || null,
        publishedVersion: published?.version || null,
        publishedAt: published?.published_at || null,
        draftId: draft?.id || null,
        draftTitle: draft?.title || null,
        signerName,
        signedAt,
        signMethod,
      })
    },
    [orgId],
  )

  const loadC4AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined) => {
      if (!orgId || !systemIdForAsset) {
        setC4Auto(null)
        return
      }
      const [{ data: asset }, { data: assessment }, { data: s1Questions }] = await Promise.all([
        sb
          .from('ai_systems')
          .select('purpose_category,risk_tier,risk_tier_rationale,scoping_facts,system_type')
          .eq('id', systemIdForAsset)
          .maybeSingle(),
        sb
          .from('registry_assessments')
          .select('responses,status,risk_band,initial_risk')
          .eq('system_id', systemIdForAsset)
          .eq('org_id', orgId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        sb
          .from('assessment_questions')
          .select('question_key,options')
          .eq('section_key', 's1')
          .eq('is_active', true),
      ])
      if (!asset) {
        setC4Auto(null)
        return
      }

      const facts = (asset.scoping_facts || {}) as {
        intended_purpose?: string | null
        significant_automated_decision?: boolean | null
        customer_facing?: boolean | null
        jurisdictions?: string[] | null
        roles?: string[] | null
        personal_data?: boolean | null
        annex_iii?: string[] | null
      }
      const responses = (assessment?.responses || {}) as Record<string, unknown>
      const optByKey = new Map<string, Array<{ label?: string; score?: number }>>()
      for (const q of (s1Questions as { question_key: string; options?: unknown }[]) || []) {
        optByKey.set(q.question_key, (q.options as Array<{ label?: string; score?: number }>) || [])
      }
      const q11 = scoreLabel(optByKey.get('q1_1'), responses.q1_1)
      const q12 = scoreLabel(optByKey.get('q1_2'), responses.q1_2)
      const q13 = scoreLabel(optByKey.get('q1_3'), responses.q1_3)
      const q14 = scoreLabel(optByKey.get('q1_4'), responses.q1_4)

      const purposeCode = facts.intended_purpose || asset.purpose_category || null
      const systemPurpose = purposeCode ? labelPurpose(purposeCode) || purposeCode : null

      let decisionType: string | null = null
      if (facts.significant_automated_decision === true) {
        decisionType = 'Significant automated decisions affecting individuals'
      } else if (q13) {
        decisionType = q13
      } else if (facts.significant_automated_decision === false) {
        decisionType = 'Does not make significant automated decisions about individuals'
      }

      const contextParts: string[] = []
      if (q12) contextParts.push(q12)
      if (q14) contextParts.push(q14)
      if (facts.customer_facing === true) contextParts.push('Customer-facing')
      else if (facts.customer_facing === false) contextParts.push('Not customer-facing')
      if (facts.jurisdictions?.length) contextParts.push(`Jurisdictions: ${facts.jurisdictions.join(', ')}`)
      if (facts.roles?.length) contextParts.push(`Roles: ${facts.roles.join(', ')}`)
      if (asset.system_type) contextParts.push(`System type: ${String(asset.system_type).replace(/_/g, ' ')}`)
      const operationalContext = contextParts.length ? contextParts.join('. ') + '.' : null

      const riskTierSelect = euTierToC4Select(asset.risk_tier)
      const euTierLabel = asset.risk_tier ? labelTier(asset.risk_tier) : null

      const impactParts: string[] = []
      if (q11) impactParts.push(q11)
      if (asset.risk_tier_rationale) impactParts.push(String(asset.risk_tier_rationale).trim())
      if (facts.personal_data === true) impactParts.push('Processes personal data')
      if (facts.annex_iii?.length) impactParts.push(`Annex III classes: ${facts.annex_iii.join(', ')}`)
      const riskImpact = impactParts.length
        ? impactParts.map((p) => p.replace(/\.\s*$/, '')).join('. ') + '.'
        : null

      const sources: string[] = []
      if (systemPurpose || riskTierSelect) sources.push('asset record')
      if (q11 || q12 || q13 || q14) sources.push('assessment')
      if (facts.jurisdictions || facts.roles || facts.customer_facing != null) sources.push('scoping')

      setC4Auto({
        systemPurpose,
        decisionType,
        operationalContext,
        riskTierSelect,
        euTierLabel,
        riskImpact,
        sourceNote: sources.length ? `Filled from ${sources.join(', ')}.` : null,
      })
    },
    [orgId],
  )

  const loadC2AutoState = useCallback(async () => {
    if (!orgId) {
      setC2Auto(null)
      return
    }
    const { data: assets } = await sb
      .from('ai_systems')
      .select('id,business_owner_id,technical_owner_id,compliance_owner_id,system_owner')
      .eq('org_id', orgId)
      .is('deleted_at', null)
    const rows =
      (assets as {
        id: string
        business_owner_id?: string | null
        technical_owner_id?: string | null
        compliance_owner_id?: string | null
        system_owner?: string | null
      }[]) || []
    const assetCount = rows.length
    const gaps = rows.filter((a) => !assetHasInventoryOwners(a)).length
    const registerReady = assetCount > 0
    // Product criteria are built into Registry purpose categories once the register is in use.
    const criteriaReady = registerReady
    const ownershipReady = assetCount > 0 && gaps === 0
    const bits: string[] = []
    if (registerReady) bits.push(`${assetCount} registry asset${assetCount === 1 ? '' : 's'}`)
    if (ownershipReady) bits.push('owners assigned')
    else if (assetCount > 0) bits.push(`${gaps} asset${gaps === 1 ? '' : 's'} missing owners`)
    setC2Auto({
      assetCount,
      registerReady,
      criteriaReady,
      ownershipReady,
      ownershipGaps: gaps,
      sourceNote: bits.length ? `From Registry: ${bits.join('; ')}.` : 'Register at least one AI asset to start.',
    })
  }, [orgId])

  const loadC3AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined) => {
      if (!orgId || !systemIdForAsset) {
        setC3Auto(null)
        return
      }
      const { data: asset } = await sb
        .from('ai_systems')
        .select(
          'name,provider_slug,vendor,model_name,purpose_category,system_type,system_owner,business_owner_id,compliance_owner_id,technical_owner_id,provider_ifu,intended_purpose',
        )
        .eq('id', systemIdForAsset)
        .maybeSingle()
      if (!asset) {
        setC3Auto(null)
        return
      }
      const slug = asset.provider_slug || null
      let catalogRow: { slug?: string; name?: string; governance_pack?: unknown } | null = null
      if (slug) {
        const { data: cat } = await sb
          .from('provider_catalog')
          .select('slug,name,governance_pack')
          .eq('slug', slug)
          .maybeSingle()
        catalogRow = cat as { slug?: string; name?: string; governance_pack?: unknown } | null
      }
      const pack =
        (catalogRow ? packFromCatalogRow(catalogRow) : null) || vendorGovernancePack(slug)
      const vendorName =
        (slug === 'other' && asset.vendor ? String(asset.vendor).trim() : null) ||
        pack?.vendorName ||
        (asset.vendor ? String(asset.vendor) : null) ||
        (slug ? labelProvider(slug) : null)
      const serviceProvided =
        pack?.serviceProvided ||
        (vendorName ? `${vendorName} model API` : null)
      const modelLabel = modelDisplayName(slug, asset.model_name)
      const purpose = labelPurpose(asset.purpose_category) || asset.purpose_category || null
      const capabilityBits = [
        modelLabel && modelLabel !== 'Other (specify in notes)' ? modelLabel : asset.model_name === 'other' ? null : asset.model_name,
        purpose,
      ].filter(Boolean)
      const aiCapability = capabilityBits.length ? capabilityBits.join(', ') : null

      const ownerIds = [
        asset.compliance_owner_id,
        asset.business_owner_id,
        asset.technical_owner_id,
      ].filter(Boolean) as string[]
      let responsibleOwner = String(asset.system_owner || '').trim() || null
      if (!responsibleOwner && ownerIds.length) {
        const { data: profiles } = await sb
          .from('profiles')
          .select('id,first_name,last_name,full_name,email')
          .in('id', ownerIds)
        const byId = new Map(
          ((profiles as (PersonName & { id: string })[]) || []).map((p) => [p.id, personDisplayName(p)]),
        )
        responsibleOwner =
          (asset.compliance_owner_id && byId.get(asset.compliance_owner_id)) ||
          (asset.business_owner_id && byId.get(asset.business_owner_id)) ||
          (asset.technical_owner_id && byId.get(asset.technical_owner_id)) ||
          null
      }

      const riskReviewReady = Boolean(
        pack?.riskReviewNotApplicable || pack?.links.some((l) => l.for === 'risk'),
      )
      const contractsNotApplicable = Boolean(pack?.contractsNotApplicable)
      const label = labelProvider(slug)
      setC3Auto({
        vendorName,
        serviceProvided,
        aiCapability,
        pack,
        riskReviewReady,
        contractsNotApplicable,
        monitoringFrequency: pack?.links.some((l) => l.for === 'monitoring')
          ? 'Quarterly, and on provider status changes'
          : 'Quarterly',
        responsibleOwner,
        reviewDate: null,
        sourceNote: pack?.contractsNotApplicable
          ? `In-house asset (${label}): no external vendor outreach or MSA. Ownership and Monitoring still apply.`
          : pack?.links.length
            ? `From asset provider (${label}) and RegAnchor vendor pack. Confirm signed contracts on task 3.`
            : slug === 'other'
              ? 'Provider is Other: name the vendor on the asset and confirm contracts manually.'
              : vendorName
                ? `From asset provider fields (${label}).`
                : 'Set the model provider when registering the asset to drive vendor automation.',
      })
    },
    [orgId],
  )

  async function loadTestResults(assignmentId: string) {
    const { data, error: testErr } = await sb
      .from('control_test_results')
      .select('id,test_key,status,summary,checked_at,fresh_until,source')
      .eq('control_assignment_id', assignmentId)
      .order('checked_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(20)
    if (!testErr) setTestResults(latestTestsByKey((data as ControlTestResult[]) || []))
  }

  const loadC5AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined) => {
      if (!orgId) {
        setC5Auto(null)
        return
      }
      const { data: gate } = await sb
        .from('org_guardrails')
        .select('mode')
        .eq('org_id', orgId)
        .eq('key', 'tool_governance')
        .maybeSingle()
      const toolGateActive = ['flag', 'block'].includes(String((gate as { mode?: string } | null)?.mode || ''))

      if (!systemIdForAsset) {
        setC5Auto({
          reviewerRole: null,
          department: null,
          responsibleOwner: null,
          responsibleOwnerId: null,
          overrideMechanism: 'Yes, built into system',
          oversightMonitoring: 'Quarterly review',
          reviewProcess: null,
          toolGateActive,
          sourceNote:
            'Link this control to an asset to fill the named overseer from Registry owners. Pause and override are available in Monitoring.',
        })
        return
      }

      const { data: asset } = await sb
        .from('ai_systems')
        .select(
          'name,system_owner,compliance_owner_id,business_owner_id,technical_owner_id,risk_tier',
        )
        .eq('id', systemIdForAsset)
        .maybeSingle()
      if (!asset) {
        setC5Auto(null)
        return
      }

      const ownerIds = [
        asset.compliance_owner_id,
        asset.business_owner_id,
        asset.technical_owner_id,
      ].filter(Boolean) as string[]
      const profilesById = new Map<
        string,
        { id: string; job_title?: string | null; department?: string | null; name: string }
      >()
      if (ownerIds.length) {
        const { data: profiles } = await sb
          .from('profiles')
          .select('id,first_name,last_name,full_name,email,job_title,department')
          .in('id', ownerIds)
        for (const p of (profiles as (PersonName & {
          id: string
          job_title?: string | null
          department?: string | null
        })[]) || []) {
          profilesById.set(p.id, {
            id: p.id,
            job_title: p.job_title,
            department: p.department,
            name: personDisplayName(p),
          })
        }
      }

      const pick =
        (asset.compliance_owner_id && profilesById.get(asset.compliance_owner_id)) ||
        (asset.business_owner_id && profilesById.get(asset.business_owner_id)) ||
        (asset.technical_owner_id && profilesById.get(asset.technical_owner_id)) ||
        null
      const systemOwnerName = String(asset.system_owner || '').trim() || null
      const responsibleOwner = pick?.name || systemOwnerName
      const responsibleOwnerId = pick?.id || null
      const roleFromTitle = String(pick?.job_title || '').trim()
      const reviewerRole =
        roleFromTitle ||
        (asset.compliance_owner_id && pick?.id === asset.compliance_owner_id
          ? 'Compliance owner'
          : asset.business_owner_id && pick?.id === asset.business_owner_id
            ? 'Business owner'
            : asset.technical_owner_id && pick?.id === asset.technical_owner_id
              ? 'Technical owner'
              : systemOwnerName
                ? 'System owner'
                : null)
      const department = String(pick?.department || '').trim() || null
      const tier = String(asset.risk_tier || '').toLowerCase()
      const reviewProcess =
        tier.includes('high') || tier.includes('unacceptable')
          ? 'Human review before decision'
          : tier
            ? 'Human review after decision'
            : null

      setC5Auto({
        reviewerRole,
        department,
        responsibleOwner,
        responsibleOwnerId,
        overrideMechanism: 'Yes, built into system',
        oversightMonitoring: 'Quarterly review',
        reviewProcess,
        toolGateActive,
        sourceNote: responsibleOwner
          ? `Overseer from Registry (${reviewerRole || 'named owner'}). Override via Monitoring → Pause agent. Tool gate: ${toolGateActive ? 'on' : 'off; set Flag or Block under Monitoring → Guardrails'}.`
          : 'Set compliance, business, or technical owner on the asset to name the overseer. Override via Monitoring → Pause agent.',
      })
    },
    [orgId],
  )

  const loadC8AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined, assignmentId?: string | null) => {
      if (!orgId) {
        setC8Auto(null)
        return
      }
      const isDemo = org?.is_demo === true

      let liveRequests30d = 0
      let hardErrorRatePct: number | null = null
      let testStatus: string | null = null
      let testSummary: string | null = null
      let hasGatewayTraffic = false

      if (assignmentId) {
        const { data: tr } = await sb
          .from('control_test_results')
          .select('status,summary,details')
          .eq('control_assignment_id', assignmentId)
          .in('test_key', ['model_monitoring_gateway', 'model_monitoring'])
          .order('checked_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (tr) {
          testStatus = String((tr as { status?: string }).status || '')
          testSummary = String((tr as { summary?: string }).summary || '')
          const details = ((tr as { details?: Record<string, unknown> }).details || {}) as {
            live_requests_30d?: number
            live_error_rate_pct?: number
            simulated_requests_30d?: number
          }
          liveRequests30d = Number(details.live_requests_30d) || 0
          if (details.live_error_rate_pct != null) hardErrorRatePct = Number(details.live_error_rate_pct)
          hasGatewayTraffic =
            liveRequests30d > 0 || Number(details.simulated_requests_30d) > 0 || testStatus === 'pass'
        }
      }

      if (!systemIdForAsset) {
        setC8Auto({
          metricsReady: false,
          monitoringProcess: null,
          reviewSchedule: 'Quarterly',
          liveRequests30d: 0,
          hardErrorRatePct: null,
          testStatus,
          testSummary,
          isDemo,
          sourceNote: null,
          assetId: null,
        })
        return
      }

      const { data: conn } = await sb
        .from('provider_connections')
        .select('status')
        .eq('org_id', orgId)
        .eq('asset_id', systemIdForAsset)
        .neq('status', 'revoked')
        .limit(1)
        .maybeSingle()
      const connected = Boolean(conn)

      if (!hasGatewayTraffic && systemIdForAsset) {
        const since = new Date(Date.now() - 30 * 864e5).toISOString()
        const { count } = await sb
          .from('gateway_request_events')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', orgId)
          .eq('asset_id', systemIdForAsset)
          .gte('created_at', since)
          .eq('is_check', false)
        hasGatewayTraffic = (count || 0) > 0
      }

      const metricsReady = connected || hasGatewayTraffic || testStatus === 'pass'
      const monitoringProcess =
        connected || hasGatewayTraffic || testStatus === 'pass' ? 'Automated monitoring' : null

      setC8Auto({
        metricsReady,
        monitoringProcess,
        reviewSchedule: 'Quarterly',
        liveRequests30d,
        hardErrorRatePct,
        testStatus,
        testSummary,
        isDemo,
        sourceNote: null,
        assetId: systemIdForAsset,
      })
    },
    [orgId, org?.is_demo],
  )

  const loadC7AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined, assignmentId?: string | null) => {
      if (!orgId) {
        setC7Auto(null)
        return
      }
      const isDemo = org?.is_demo === true
      const dataController = String(org?.name || '').trim() || null

      const { data: gates } = await sb
        .from('org_guardrails')
        .select('key,mode')
        .eq('org_id', orgId)
        .in('key', [...C7_DATA_GUARD_KEYS])
      const byKey = new Map(
        ((gates as { key: string; mode: string }[]) || []).map((g) => [g.key, String(g.mode || 'off')]),
      )
      const isActive = (key: string) => {
        const mode = byKey.get(key) || 'off'
        return mode === 'flag' || mode === 'redact' || mode === 'block'
      }
      const dlpActive =
        isActive('dlp_financial') || isActive('dlp_identifiers') || isActive('dlp_contact_pii')
      const regionLockActive = isActive('region_lock')
      const zeroRetentionActive = isActive('zero_retention')
      const activeGuardCount = C7_DATA_GUARD_KEYS.filter((k) => isActive(k)).length

      let testStatus: string | null = null
      if (assignmentId) {
        const { data: tr } = await sb
          .from('control_test_results')
          .select('status')
          .eq('control_assignment_id', assignmentId)
          .eq('test_key', 'data_governance_guardrails')
          .order('checked_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (tr) testStatus = String((tr as { status?: string }).status || '')
      }

      const { data: settings } = await sb
        .from('org_gateway_settings')
        .select('capture_content,content_retention_days,event_retention_days')
        .eq('org_id', orgId)
        .maybeSingle()
      const s = settings as {
        capture_content?: boolean
        content_retention_days?: number
        event_retention_days?: number
      } | null

      let retentionPeriod: string | null = null
      let deletionProcess: string | null = null
      let archiveMethod: string | null = null
      if (zeroRetentionActive) {
        retentionPeriod = 'Zero retention (prompt capture locked off)'
        deletionProcess = 'Prompts not retained under zero-retention guardrail'
        archiveMethod = 'No prompt archive when capture is locked off'
      } else if (s) {
        const eventDays = s.event_retention_days ?? 400
        retentionPeriod = `${eventDays} days for gateway request records`
        if (s.capture_content) {
          const contentDays = s.content_retention_days ?? 30
          deletionProcess = `Prompt content deleted after ${contentDays} days`
          archiveMethod = 'Gateway request metadata retained per org settings'
        } else {
          deletionProcess = 'Prompt content not captured'
          archiveMethod = 'Gateway request metadata only'
        }
      }

      if (!systemIdForAsset) {
        setC7Auto({
          dataController,
          operationalDataSource: null,
          retentionPeriod,
          deletionProcess,
          archiveMethod,
          dlpActive,
          regionLockActive,
          zeroRetentionActive,
          activeGuardCount,
          testStatus,
          isDemo,
          dpiaDated: false,
          personalData: null,
          assetId: null,
        })
        return
      }

      const [{ data: asset }, { data: conn }] = await Promise.all([
        sb
          .from('ai_systems')
          .select('name,provider_slug,scoping_facts,dpia_dated_at')
          .eq('id', systemIdForAsset)
          .maybeSingle(),
        sb
          .from('provider_connections')
          .select('status,provider_slug')
          .eq('org_id', orgId)
          .eq('asset_id', systemIdForAsset)
          .neq('status', 'revoked')
          .limit(1)
          .maybeSingle(),
      ])

      if (!asset) {
        setC7Auto({
          dataController,
          operationalDataSource: null,
          retentionPeriod,
          deletionProcess,
          archiveMethod,
          dlpActive,
          regionLockActive,
          zeroRetentionActive,
          activeGuardCount,
          testStatus,
          isDemo,
          dpiaDated: false,
          personalData: null,
          assetId: systemIdForAsset,
        })
        return
      }

      const facts = (asset.scoping_facts || {}) as { personal_data?: boolean | null }
      const personalData =
        facts.personal_data === true ? true : facts.personal_data === false ? false : null
      const dpiaDated = Boolean(String((asset as { dpia_dated_at?: string | null }).dpia_dated_at || '').trim())

      const providerSlug =
        String((conn as { provider_slug?: string } | null)?.provider_slug || asset.provider_slug || '') || null
      const providerLabel = providerSlug ? labelProvider(providerSlug) : null
      let operationalDataSource: string | null = null
      if (conn && providerLabel) {
        operationalDataSource = `Provider API via RegAnchor (${providerLabel})`
      } else if (conn) {
        operationalDataSource = 'Provider API via RegAnchor'
      } else if (providerLabel) {
        operationalDataSource = `Registered provider (${providerLabel})`
      }

      setC7Auto({
        dataController,
        operationalDataSource,
        retentionPeriod,
        deletionProcess,
        archiveMethod,
        dlpActive,
        regionLockActive,
        zeroRetentionActive,
        activeGuardCount,
        testStatus,
        isDemo,
        dpiaDated,
        personalData,
        assetId: systemIdForAsset,
      })
    },
    [orgId, org?.is_demo, org?.name],
  )

  const loadC6AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined) => {
      if (!orgId || !systemIdForAsset) {
        setC6Auto(
          systemIdForAsset
            ? null
            : {
                customerFacing: null,
                disclosureText: null,
                labellingNotes: null,
                disclosureReady: false,
                disclosureSelect: null,
                explainabilitySuggest: null,
                assessmentHint: null,
                sourceNote:
                  'Link this control to an asset, then fill User / affected-person disclosure under Registry → Overview → Obligation records.',
                assetId: null,
              },
        )
        return
      }
      const { data: asset } = await sb
        .from('ai_systems')
        .select('user_disclosure,labelling_notes,scoping_facts,intended_purpose,provider_ifu')
        .eq('id', systemIdForAsset)
        .maybeSingle()
      if (!asset) {
        setC6Auto(null)
        return
      }
      const facts = (asset.scoping_facts || {}) as { customer_facing?: boolean | null }
      const customerFacing =
        facts.customer_facing === true ? true : facts.customer_facing === false ? false : null
      const disclosureText = String(asset.user_disclosure || '').trim() || null
      const labellingNotes = String(asset.labelling_notes || '').trim() || null
      const disclosureReady = Boolean(disclosureText)

      let assessmentHint: string | null = null
      const { data: assess } = await sb
        .from('registry_assessments')
        .select('responses,completed_at,status')
        .eq('system_id', systemIdForAsset)
        .eq('org_id', orgId)
        .order('completed_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()
      const resp = (assess as { responses?: Record<string, unknown> } | null)?.responses || {}
      const q31 = resp.q3_1 ?? resp['q3_1']
      const q32 = resp.q3_2 ?? resp['q3_2']
      if (q31 != null || q32 != null) {
        assessmentHint = [
          q31 != null ? `Assessment q3_1 (users informed of AI): ${String(q31)}` : null,
          q32 != null ? `Assessment q3_2 (explainable outputs): ${String(q32)}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      }

      const disclosureSelect = disclosureReady ? 'Yes, clearly disclosed' : null
      const explainabilitySuggest = disclosureReady || customerFacing === true ? 'Plain language explanation' : null

      let sourceNote: string
      if (customerFacing === true && !disclosureReady) {
        sourceNote =
          'Customer-facing per scoping. Write the live disclosure wording on the asset Obligation records, then return here. Assessment scores are a prompt only, not proof.'
      } else if (customerFacing === false) {
        sourceNote =
          'Scoping says not customer-facing. Confirm if Art. 50 labelling still applies (for example published AI text), and record disclosure or labelling notes if needed.'
      } else if (disclosureReady) {
        sourceNote =
          'Disclosure text found on Obligation records. Confirm explainability and appeal below. Policy can describe the org standard; the asset field is the live wording.'
      } else {
        sourceNote =
          'Fill User / affected-person disclosure on Registry → Overview → Obligation records before marking disclosure complete.'
      }

      setC6Auto({
        customerFacing,
        disclosureText,
        labellingNotes,
        disclosureReady,
        disclosureSelect,
        explainabilitySuggest,
        assessmentHint,
        sourceNote,
        assetId: systemIdForAsset,
      })
    },
    [orgId],
  )

  const loadC9AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined, assignmentId?: string | null) => {
      if (!orgId) {
        setC9Auto(null)
        return
      }

      const c9Keys = ['prompt_injection_native', 'prompt_injection', 'tool_governance'] as const
      const { data: gates } = await sb
        .from('org_guardrails')
        .select('key,mode')
        .eq('org_id', orgId)
        .in('key', [...c9Keys])
      const byKey = new Map(
        ((gates as { key: string; mode: string }[]) || []).map((g) => [g.key, String(g.mode || 'off')]),
      )
      const guardrails: C9GuardrailMode[] = c9Keys.map((key) => {
        const mode = byKey.get(key) || 'off'
        return {
          key,
          label: guardrailLabel(key),
          mode,
          active: mode === 'flag' || mode === 'block',
        }
      })
      const injectionActive = guardrails.some(
        (g) => (g.key === 'prompt_injection_native' || g.key === 'prompt_injection') && g.active,
      )
      const toolGateActive = Boolean(guardrails.find((g) => g.key === 'tool_governance')?.active)

      let latestEvalSummary: string | null = null
      let latestEvalStatus: string | null = null
      let hasEvalRun = false
      if (assignmentId) {
        const { data: tr } = await sb
          .from('control_test_results')
          .select('status,summary')
          .eq('control_assignment_id', assignmentId)
          .eq('test_key', 'eval_suite_freshness')
          .order('checked_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (tr) {
          latestEvalStatus = String((tr as { status?: string }).status || '')
          latestEvalSummary = testSummaryDisplay(
            'eval_suite_freshness',
            String((tr as { summary?: string }).summary || ''),
          )
        }
      }
      let latestRun: SecurityEvalRun | null = null
      let c8AssignmentId: string | null = null
      let c8TestStatus: string | null = null
      if (systemIdForAsset) {
        const { data: evalRow } = await sb
          .from('asset_eval_runs')
          .select('id,suite,passed,failed,errored,skipped,categories,completed_at,details')
          .eq('org_id', orgId)
          .eq('asset_id', systemIdForAsset)
          .not('completed_at', 'is', null)
          .order('completed_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        latestRun = parseEvalRunRow((evalRow as Parameters<typeof parseEvalRunRow>[0]) || {})
        hasEvalRun = Boolean(latestRun)

        const { data: c8Row } = await sb
          .from('control_assignments')
          .select('id,governance_controls!inner(control_number)')
          .eq('org_id', orgId)
          .eq('system_id', systemIdForAsset)
          .eq('governance_controls.control_number', 8)
          .limit(1)
          .maybeSingle()
        if (c8Row && typeof c8Row === 'object' && 'id' in c8Row) {
          c8AssignmentId = String((c8Row as { id: string }).id)
          const { data: c8Test } = await sb
            .from('control_test_results')
            .select('status')
            .eq('control_assignment_id', c8AssignmentId)
            .in('test_key', ['model_monitoring_gateway', 'model_monitoring'])
            .order('checked_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          c8TestStatus = c8Test ? String((c8Test as { status?: string }).status || '') : null
        }
      }

      const isDemo = org?.is_demo === true

      if (!systemIdForAsset) {
        setC9Auto({
          modelVersion: null,
          deploymentDate: null,
          updateHistory: null,
          injectionActive,
          toolGateActive,
          guardrails,
          latestEvalSummary,
          latestEvalStatus,
          hasEvalRun: false,
          isDemo,
          latestRun: null,
          c8AssignmentId: null,
          c8TestStatus: null,
          sourceNote: null,
          assetId: null,
        })
        return
      }

      const { data: asset } = await sb
        .from('ai_systems')
        .select('name,provider_slug,model_name,lifecycle,created_at,updated_at')
        .eq('id', systemIdForAsset)
        .maybeSingle()
      if (!asset) {
        setC9Auto(null)
        return
      }

      const modelLabel = modelDisplayName(asset.provider_slug, asset.model_name)
      const namedModel =
        modelLabel &&
        modelLabel !== 'Other (specify in notes)' &&
        String(asset.model_name || '').toLowerCase() !== 'other'
          ? modelLabel
          : null
      const providerLabel = labelProvider(asset.provider_slug)
      const modelVersion = namedModel
        ? [providerLabel && providerLabel !== 'Not set' ? providerLabel : null, namedModel].filter(Boolean).join(', ')
        : null
      const deploymentDate = asset.created_at ? isoDateOnly(asset.created_at) : null
      const updateHistory = asset.updated_at
        ? `Registry record last updated ${isoDateOnly(asset.updated_at)}${
            asset.lifecycle ? `, lifecycle ${String(asset.lifecycle).replace(/_/g, ' ')}` : ''
          }`
        : null

      setC9Auto({
        modelVersion,
        deploymentDate,
        updateHistory,
        injectionActive,
        toolGateActive,
        guardrails,
        latestEvalSummary,
        latestEvalStatus,
        hasEvalRun,
        isDemo,
        latestRun,
        c8AssignmentId,
        c8TestStatus,
        sourceNote: null,
        assetId: systemIdForAsset,
      })
    },
    [orgId, org?.is_demo],
  )

  const loadC10AutoState = useCallback(
    async (
      systemIdForAsset: string | null | undefined,
      assignmentId?: string | null,
      assigneeId?: string | null,
    ) => {
      if (!orgId) {
        setC10Auto(null)
        return
      }

      let incidentQuery = sb
        .from('governance_incidents')
        .select(
          'id,title,status,severity,detected_at,notified_at,closed_at,summary,gateway_event_ids',
        )
        .eq('org_id', orgId)
        .order('detected_at', { ascending: false })
        .limit(12)
      if (systemIdForAsset) incidentQuery = incidentQuery.eq('system_id', systemIdForAsset)
      const { data: incidentRows } = await incidentQuery
      const rawIncidents =
        (incidentRows as Omit<C10Incident, 'linkedEvents'>[]) || []

      const allEventIds = Array.from(
        new Set(
          rawIncidents.flatMap((row) =>
            Array.isArray(row.gateway_event_ids) ? row.gateway_event_ids.filter(Boolean) : [],
          ),
        ),
      )

      const eventById = new Map<string, C10LinkedEvent>()
      if (allEventIds.length) {
        const { data: eventRows } = await sb
          .from('gateway_request_events')
          .select('id,outcome,created_at,model,guardrail_hits')
          .in('id', allEventIds)
        for (const row of (eventRows as {
          id: string
          outcome?: string | null
          created_at: string
          model?: string | null
          guardrail_hits?: unknown
        }[]) || []) {
          eventById.set(row.id, {
            id: row.id,
            outcome: String(row.outcome || 'unknown'),
            created_at: row.created_at,
            model: row.model ?? null,
            guardrailSummary: c10GuardrailSummary(row.guardrail_hits),
          })
        }
      }

      const incidents: C10Incident[] = rawIncidents.map((row) => {
        const ids = Array.isArray(row.gateway_event_ids) ? row.gateway_event_ids : []
        const linkedEvents = ids
          .map((id) => eventById.get(id))
          .filter((e): e is C10LinkedEvent => Boolean(e))
          .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
        return {
          id: row.id,
          title: row.title,
          status: row.status,
          severity: row.severity,
          detected_at: row.detected_at,
          notified_at: row.notified_at ?? null,
          closed_at: row.closed_at ?? null,
          summary: row.summary ?? null,
          gateway_event_ids: row.gateway_event_ids ?? null,
          linkedEvents,
        }
      })

      const seenEventSets = new Set<string>()
      const uniqueIncidents = incidents.filter((row) => {
        const key = (row.gateway_event_ids || []).slice().sort().join(',')
        if (!key) return true
        if (seenEventSets.has(key)) return false
        seenEventSets.add(key)
        return true
      })

      const openCount = uniqueIncidents.filter((i) => i.status !== 'closed').length
      const linkedEventCount = new Set(
        uniqueIncidents.flatMap((i) => (Array.isArray(i.gateway_event_ids) ? i.gateway_event_ids : [])),
      ).size

      let hasAttestation = false
      if (assignmentId) {
        const { data: evid } = await sb
          .from('evidence_uploads')
          .select('description')
          .eq('control_assignment_id', assignmentId)
          .order('uploaded_at', { ascending: false })
          .limit(20)
        hasAttestation = ((evid as { description?: string | null }[]) || []).some((e) => {
          const d = String(e.description || '')
          return d.startsWith('Platform attestation:') && /incident record/i.test(d)
        })
      }

      const responsibleOwner =
        (assigneeId && members.find((m) => m.id === assigneeId)?.name) || null

      setC10Auto({
        incidents: uniqueIncidents,
        openCount,
        linkedEventCount,
        hasAttestation,
        responsibleOwner,
        assetId: systemIdForAsset || null,
        isDemo: org?.is_demo === true,
      })
    },
    [orgId, org?.is_demo, members],
  )

  const loadC11AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined, assignmentId?: string | null) => {
      if (!orgId) {
        setC11Auto(null)
        return
      }
      let asset: C11AssetFields | null = null
      if (systemIdForAsset) {
        const { data } = await sb
          .from('ai_systems')
          .select(
            'id,provider_slug,vendor,model_name,purpose_category,intended_purpose,provider_ifu,risk_tier',
          )
          .eq('id', systemIdForAsset)
          .maybeSingle()
        asset = (data as C11AssetFields | null) || null
        if (asset) asset = { ...asset, id: systemIdForAsset }
      }
      const record = buildC11Auto(asset)
      let hasAttestation = false
      if (assignmentId) {
        const { data: evid } = await sb
          .from('evidence_uploads')
          .select('description')
          .eq('control_assignment_id', assignmentId)
          .order('uploaded_at', { ascending: false })
          .limit(20)
        hasAttestation = ((evid as { description?: string | null }[]) || []).some((e) => {
          const d = String(e.description || '')
          return d.startsWith('Platform attestation:') && /technical record/i.test(d)
        })
      }
      setC11Auto({ ...record, hasAttestation })
    },
    [orgId],
  )

  const loadC12AutoState = useCallback(
    async (systemIdForAsset: string | null | undefined, assignmentId?: string | null) => {
      if (!orgId) {
        setC12Auto(null)
        return
      }
      const facts = await loadC12Facts(orgId, systemIdForAsset || null)
      const record = buildC12Auto(facts)
      let hasAttestation = false
      if (assignmentId) {
        const { data: evid } = await sb
          .from('evidence_uploads')
          .select('description')
          .eq('control_assignment_id', assignmentId)
          .order('uploaded_at', { ascending: false })
          .limit(20)
        hasAttestation = ((evid as { description?: string | null }[]) || []).some((e) => {
          const d = String(e.description || '')
          return d.startsWith('Platform attestation:') && /retention statement/i.test(d)
        })
      }
      setC12Auto({ ...record, hasAttestation })
    },
    [orgId],
  )

  async function grantException() {
    if (!assign || !canDecide || busy) return
    const reason = exceptionReason.trim()
    const approver = exceptionApprover.trim()
    if (reason.length < 20) {
      setExceptionError('Give a reason of at least 20 characters.')
      return
    }
    if (approver.length < 2) {
      setExceptionError('Name the approver.')
      return
    }
    setBusy('exception')
    setExceptionError('')
    const { data: res, error: err } = await sb.rpc('grant_control_status_exception', {
      p_assignment_id: assign.id,
      p_reason: reason,
      p_approver_name: approver,
    })
    setBusy('')
    if (err) {
      setExceptionError(err.message)
      return
    }
    const nextStatus = (res as { status?: string } | null)?.status || assign.status || 'not_started'
    setAssign((prev) => (prev ? { ...prev, status: nextStatus, status_mode: 'evidence' } : prev))
    setExceptionOpen(false)
    setExceptionReason('')
    setExceptionApprover('')
    await loadException(assign.id)
    pushToast(
      nextStatus === 'implemented'
        ? 'Exception recorded. The control shows as implemented under exception.'
        : `Exception recorded, but status stays ${nextStatus.replace(/_/g, ' ')} because the latest automated test is not passing.`,
    )
  }

  async function revokeException() {
    if (!exception || !canDecide || busy) return
    const reason = revokeReason.trim()
    if (reason.length < 10) {
      setExceptionError('Give a reason of at least 10 characters to revoke.')
      return
    }
    setBusy('revoke')
    setExceptionError('')
    const { data: res, error: err } = await sb.rpc('revoke_control_status_exception', {
      p_exception_id: exception.id,
      p_reason: reason,
    })
    setBusy('')
    if (err) {
      setExceptionError(err.message)
      return
    }
    const nextStatus = (res as { status?: string } | null)?.status || assign?.status || 'not_started'
    setAssign((prev) => (prev ? { ...prev, status: nextStatus } : prev))
    setException(null)
    setRevokeOpen(false)
    setRevokeReason('')
    pushToast(`Exception revoked. Status is now ${nextStatus.replace(/_/g, ' ')}.`)
  }

  async function runAutomatedTest() {
    if (!assign || !orgId || !canWrite || busy) return
    setBusy('test')
    try {
      const { error: runErr } = await sb.rpc('run_control_tests', {
        p_org_id: orgId,
        p_system_id: assign.system_id || null,
        p_source: 'manual',
      })
      if (runErr) {
        pushToast(runErr.message || 'Could not run automated test.')
        return
      }
      await sb.rpc('run_guardrail_control_tests', {
        p_org_id: orgId,
        p_system_id: assign.system_id || null,
        p_source: 'manual',
      })
      await Promise.all([loadTestResults(assign.id), refresh()])
      if (Number(ctrl?.control_number) === 8) {
        await loadC8AutoState(assign.system_id, assign.id)
        const { data: latest } = await sb
          .from('control_test_results')
          .select('status,summary')
          .eq('control_assignment_id', assign.id)
          .in('test_key', ['model_monitoring_gateway', 'model_monitoring'])
          .order('checked_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        const status = String((latest as { status?: string } | null)?.status || '')
        if (org?.is_demo === true || status === 'inconclusive') {
          pushToast(
            'Monitoring checked: still inconclusive on demo (simulated traffic is not evidence). Tasks can still soft-fill for the client walkthrough.',
          )
        } else if (status === 'pass') {
          pushToast('Monitoring checked: passing. You can file platform evidence.')
        } else if (status === 'fail') {
          pushToast('Monitoring checked: failing. Hard-error rate is above 10%.')
        } else {
          pushToast('Automated test completed.')
        }
      } else if (Number(ctrl?.control_number) === 7) {
        await loadC7AutoState(assign.system_id, assign.id)
        const { data: latest } = await sb
          .from('control_test_results')
          .select('status,summary')
          .eq('control_assignment_id', assign.id)
          .eq('test_key', 'data_governance_guardrails')
          .order('checked_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        const status = String((latest as { status?: string } | null)?.status || '')
        if (org?.is_demo === true || status === 'inconclusive') {
          pushToast(
            'Data governance checked: still inconclusive on demo. Soft-fill and Progress chips still update for the walkthrough.',
          )
        } else if (status === 'pass') {
          pushToast('Data governance checked: passing. You can file platform evidence.')
        } else if (status === 'fail') {
          pushToast('Data governance checked: failing. Turn on DLP, region lock, or zero retention under Guardrails.')
        } else {
          pushToast('Automated test completed.')
        }
      } else if (Number(ctrl?.control_number) === 9) {
        const { data: latest } = await sb
          .from('control_test_results')
          .select('status,summary')
          .eq('control_assignment_id', assign.id)
          .eq('test_key', 'eval_suite_freshness')
          .order('checked_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        const status = String((latest as { status?: string } | null)?.status || '')
        const summary = String((latest as { summary?: string } | null)?.summary || '')
        if (org?.is_demo === true || summary.includes('product learning only')) {
          pushToast(
            'Freshness checked: still inconclusive. Demo organisations cannot get a compliance pass from this test.',
          )
        } else if (status === 'pass') {
          pushToast('Freshness checked: passing. You can file platform evidence.')
        } else if (status === 'fail') {
          pushToast('Freshness checked: failing. Re-run the native suite or fix guardrails.')
        } else {
          pushToast(
            summary
              ? `Freshness checked: ${status || 'inconclusive'}. ${summary}`
              : 'Freshness checked: inconclusive. Run the native security suite first (live only counts).',
          )
        }
      } else {
        pushToast('Automated test completed.')
      }
    } finally {
      setBusy('')
    }
  }

  async function runNativeSecuritySuite() {
    if (!assign?.system_id || !orgId || !canWrite || busy) return
    setBusy('suite')
    setError('')
    try {
      const token = await freshAccessToken()
      if (!token) throw new Error('Sign in again to run the security suite.')
      const res = await invokeEdge<{
        ok?: boolean
        error?: string
        message?: string
        environment?: string
        compliance_eligible?: boolean
        run?: { id?: string; passed?: number; failed?: number; errored?: number }
      }>('run-security-suite', { asset_id: assign.system_id }, token)
      // Refresh freshness so a live pass can unlock one-click filing.
      await sb.rpc('run_control_tests', {
        p_org_id: orgId,
        p_system_id: assign.system_id,
        p_source: 'manual',
      })
      await Promise.all([loadTestResults(assign.id), loadC9AutoState(assign.system_id, assign.id), refresh()])
      pushToast(res.message || 'Security suite recorded.')
      if (org?.is_demo === true) {
        pushToast('Demo suite recorded. File platform evidence to practise the client flow (learning paperwork only).')
      } else if (res.compliance_eligible) {
        pushToast('Fresh live pass ready. Use File platform evidence to record the attestation.')
      }
    } catch (e) {
      const msg = e instanceof EdgeError ? e.message : e instanceof Error ? e.message : 'Could not run security suite.'
      setError(msg)
      pushToast(msg)
    } finally {
      setBusy('')
    }
  }

  async function recordPartnerEval() {
    if (!assign?.system_id || !orgId || !canWrite || busy) return
    setLabError('')
    const name = labName.trim()
    const report = labReport.trim()
    if (name.length < 2) {
      setLabError('Name the lab that ran the checks.')
      return
    }
    if (report.length < 2) {
      setLabError('Add the lab report reference.')
      return
    }
    const missing = PARTNER_FORM_CHECKS.some((c) => !c.optional && !labOutcomes[c.id])
    if (missing) {
      setLabError('Record an outcome for each required check.')
      return
    }
    const checks = PARTNER_FORM_CHECKS.flatMap((c) => {
      const outcome = labOutcomes[c.id]
      return outcome ? [{ id: c.id, outcome }] : []
    })
    setBusy('lab')
    setError('')
    try {
      const token = await freshAccessToken()
      if (!token) throw new Error('Sign in again to record a lab result.')
      const res = await invokeEdge<{ message?: string }>('record-partner-eval', {
        asset_id: assign.system_id,
        partner_name: name,
        report_id: report,
        checks,
      }, token)
      await sb.rpc('run_control_tests', {
        p_org_id: orgId,
        p_system_id: assign.system_id,
        p_source: 'manual',
      })
      await Promise.all([loadTestResults(assign.id), loadC9AutoState(assign.system_id, assign.id), refresh()])
      setLabOpen(false)
      setLabName('')
      setLabReport('')
      setLabOutcomes({})
      pushToast(res.message || 'Lab result recorded.')
    } catch (e) {
      const missingFn = e instanceof EdgeError && (e.status === 404 || e.status === 503)
      const msg = missingFn
        ? 'Lab recording is not on this project yet.'
        : e instanceof EdgeError
          ? e.message
          : e instanceof Error
            ? e.message
            : 'Could not record the lab result.'
      setLabError(msg)
      pushToast(msg)
    } finally {
      setBusy('')
    }
  }

  async function loadException(assignmentId: string) {
    const { data } = await sb
      .from('control_status_exceptions')
      .select('id,reason,approver_name,granted_at')
      .eq('control_assignment_id', assignmentId)
      .is('revoked_at', null)
      .maybeSingle()
    setException((data as StatusException) || null)
  }

  async function loadSupport(assignmentId: string) {
    const { data } = await sb
      .from('support_requests')
      .select('id,client_message,status,requested_at,mla_response')
      .eq('control_assignment_id', assignmentId)
      .order('requested_at', { ascending: true })
    setSupport((data as SupportReq[]) || [])
  }

  async function refresh() {
    if (!id || !userId || !orgId) return
    setError('')
    const { data, error: loadErr } = await sb
      .from('control_assignments')
      .select(
        'id,status,status_mode,notes,due_date,priority,assigned_to,assigned_by,assigned_at,control_id,system_id,task_responses,governance_controls(id,title,control_number,reference,control_type,pillar,description,purpose,evidence_types,is_org_level),ai_systems(name)',
      )
      .eq('id', id)
      .eq('org_id', orgId)
      .maybeSingle()

    if (loadErr || !data) {
      setAssign(null)
      setLoading(false)
      setError(loadErr?.message || 'Assignment not found.')
      return
    }

    const raw = data as unknown as {
      id: string
      status?: string | null
      status_mode?: 'manual' | 'evidence' | null
      notes?: string | null
      due_date?: string | null
      priority?: string | null
      assigned_to?: string | null
      assigned_by?: string | null
      assigned_at?: string | null
      control_id?: string | null
      system_id?: string | null
      task_responses?: Record<string, string> | null
      governance_controls?: Control | Control[] | null
      ai_systems?: { name?: string | null } | { name?: string | null }[] | null
    }
    const row: Assignment = {
      id: raw.id,
      status: raw.status,
      status_mode: raw.status_mode === 'manual' ? 'manual' : 'evidence',
      notes: raw.notes,
      due_date: raw.due_date,
      priority: raw.priority,
      assigned_to: raw.assigned_to,
      assigned_by: raw.assigned_by,
      assigned_at: raw.assigned_at,
      control_id: raw.control_id,
      system_id: raw.system_id,
      task_responses: raw.task_responses,
      governance_controls: asOne(raw.governance_controls),
      ai_systems: asOne(raw.ai_systems),
    }
    setAssign(row)
    setAssignedTo(row.assigned_to || '')
    setDueDate(row.due_date || '')
    setPriority(row.priority || 'medium')
    setResponses((row.task_responses as Record<string, string>) || {})

    if (row.assigned_at && row.assigned_by) {
      const { data: p } = await sb
        .from('profiles')
        .select('first_name,last_name,full_name,email')
        .eq('id', row.assigned_by)
        .maybeSingle()
      const who = personDisplayName(p)
      setAssignInfo(`Assigned by ${who} on ${new Date(row.assigned_at).toLocaleDateString()}`)
    } else {
      setAssignInfo('')
    }
    setAssignSuggestNote('')

    const controlId = row.control_id
    const [{ data: taskRows }, { data: memRows }] = await Promise.all([
      controlId
        ? sb.from('control_tasks').select('*').eq('control_id', controlId).order('display_order')
        : Promise.resolve({ data: [] }),
      sb.from('org_members').select('user_id,role').eq('org_id', orgId),
    ])

    setTasks(((taskRows as ControlTask[]) || []).sort((a, b) => a.task_number - b.task_number))

    const roleByUser = new Map<string, string>()
    for (const m of memRows || []) {
      roleByUser.set(m.user_id as string, String(m.role || 'viewer'))
    }
    const memberIds = [...roleByUser.keys()]
    const assignableIds = new Set(
      [...roleByUser.entries()].filter(([, role]) => canBeAssignee(role)).map(([id]) => id),
    )
    let nextMembers: Member[] = []
    if (memberIds.length) {
      const { data: profiles } = await sb
        .from('profiles')
        .select('id,first_name,last_name,full_name,email')
        .in('id', memberIds)
      nextMembers = (profiles || [])
        .map((p) => ({
          id: p.id as string,
          name: personPickerLabel(p),
          role: roleByUser.get(p.id as string) || 'viewer',
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      setMembers(nextMembers)
    } else {
      setMembers([])
    }

    // Suggest (never persist) an assignee from asset owners when unassigned: compliance, business, technical.
    // Only suggest members who can update the control (not Viewers).
    if (!row.assigned_to && row.system_id && userId && canWriteRegistry) {
      const { data: asset } = await sb
        .from('ai_systems')
        .select('compliance_owner_id,business_owner_id,technical_owner_id')
        .eq('id', row.system_id)
        .maybeSingle()
      const candidates = [
        asset?.compliance_owner_id,
        asset?.business_owner_id,
        asset?.technical_owner_id,
      ].filter((id): id is string => Boolean(id) && assignableIds.has(id as string))
      const suggested = candidates[0] || ''
      if (suggested) {
        setAssignedTo(suggested)
        const source =
          suggested === asset?.compliance_owner_id
            ? 'compliance owner'
            : suggested === asset?.business_owner_id
              ? 'business owner'
              : 'technical owner'
        setAssignSuggestNote(`From the asset ${source}.`)
      }
    }

    await Promise.all([loadEvidence(row.id), loadTestResults(row.id), loadSupport(row.id), loadException(row.id)])

    // Orphan asset/assurance assignment: offer Link to asset.
    if (!row.system_id && row.governance_controls?.is_org_level !== true) {
      const { data: assetRows } = await sb
        .from('ai_systems')
        .select('id,name')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('name')
      const list = ((assetRows as { id: string; name: string }[]) || []).map((a) => ({
        id: a.id,
        name: a.name,
      }))
      setLinkAssets(list)
      setLinkAssetId(list[0]?.id || '')
    } else {
      setLinkAssets([])
      setLinkAssetId('')
    }

    const ctrlNum = Number(row.governance_controls?.control_number)
    if (ctrlNum !== 11) {
      setC11Auto(null)
      c11AutoKeyRef.current = ''
    }
    if (ctrlNum !== 12) setC12Auto(null)
    if (ctrlNum === 1) {
      c1AutoKeyRef.current = ''
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC9Auto(null)
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      await loadC1PolicyState(row.governance_controls?.id || row.control_id)
    } else if (ctrlNum === 2) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      await loadC2AutoState()
    } else if (ctrlNum === 3) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      await loadC3AutoState(row.system_id)
    } else if (ctrlNum === 4) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      await loadC4AutoState(row.system_id)
    } else if (ctrlNum === 5) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC6Auto(null)
      setC7Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      await loadC5AutoState(row.system_id)
    } else if (ctrlNum === 7) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC8Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      await loadC7AutoState(row.system_id, row.id)
    } else if (ctrlNum === 8) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC7Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      await loadC8AutoState(row.system_id, row.id)
    } else if (ctrlNum === 6) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC7Auto(null)
      setC8Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      await loadC6AutoState(row.system_id)
    } else if (ctrlNum === 9) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC7Auto(null)
      setC8Auto(null)
      setC10Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c10AutoKeyRef.current = ''
      await loadC9AutoState(row.system_id, row.id)
    } else if (ctrlNum === 10) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC7Auto(null)
      setC8Auto(null)
      setC9Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c10AutoKeyRef.current = ''
      await loadC10AutoState(row.system_id, row.id, row.assigned_to)
    } else if (ctrlNum === 11) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC7Auto(null)
      setC8Auto(null)
      setC9Auto(null)
      setC10Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c10AutoKeyRef.current = ''
      c11AutoKeyRef.current = ''
      await loadC11AutoState(row.system_id, row.id)
    } else if (ctrlNum === 12) {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC7Auto(null)
      setC8Auto(null)
      setC9Auto(null)
      setC10Auto(null)
      setC11Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c10AutoKeyRef.current = ''
      c11AutoKeyRef.current = ''
      await loadC12AutoState(row.system_id, row.id)
    } else {
      setC1Policy(null)
      setC4Satisfied(false)
      setC4AssetLabel(null)
      setC4Auto(null)
      setC2Auto(null)
      setC3Auto(null)
      setC5Auto(null)
      setC6Auto(null)
      setC7Auto(null)
      setC8Auto(null)
      setC9Auto(null)
      setC10Auto(null)
      c1AutoKeyRef.current = ''
      c4AutoKeyRef.current = ''
      c2AutoKeyRef.current = ''
      c3AutoKeyRef.current = ''
      c5AutoKeyRef.current = ''
      c6AutoKeyRef.current = ''
      c7AutoKeyRef.current = ''
      c8AutoKeyRef.current = ''
      c9AutoKeyRef.current = ''
      c10AutoKeyRef.current = ''
    }
    setLoading(false)
  }

  useEffect(() => {
    let cancelled = false
    async function boot() {
      setLoading(true)
      if (!orgId || !userId) {
        if (!cancelled) setLoading(false)
        return
      }
      await refresh()
    }
    void boot()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, orgId, userId])

  useEffect(() => {
    setPendingEvidence(null)
    setEvidenceDragOver(false)
    if (fileRef.current) fileRef.current.value = ''
  }, [assign?.id])

  // C1: fill tasks from linked policy + signature + C4. Never flips status to implemented.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 1) return
    if (!c1Policy) return
    const { next, changed } = mergeC1AutoResponses(responses, c1Policy)
    if (!changed) return
    const key = [
      assign.id,
      c1Policy.publishedId || '',
      c1Policy.signerName || '',
      c1Policy.signedAt || '',
      c1Policy.publishedVersion || '',
      c4Satisfied ? 'c4' : '',
    ].join('|')
    if (c1AutoKeyRef.current === key) return
    c1AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c1Policy, c4Satisfied, canWrite, loading])

  // C4: fill tasks from asset purpose/tier + assessment/scoping. Never flips status to implemented.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 4) return
    if (!c4Auto) return
    const { next, changed } = mergeC4AutoResponses(responses, c4Auto)
    if (!changed) return
    const key = [
      assign.id,
      c4Auto.systemPurpose || '',
      c4Auto.decisionType || '',
      c4Auto.operationalContext || '',
      c4Auto.riskTierSelect || '',
      c4Auto.riskImpact || '',
    ].join('|')
    if (c4AutoKeyRef.current === key) return
    c4AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c4Auto, canWrite, loading])

  // C2: fill T1–T3 from Registry. T4 review cadence stays manual. Never flips status.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 2) return
    if (!c2Auto) return
    const { next, changed } = mergeC2AutoResponses(responses, c2Auto)
    if (!changed) return
    const key = [
      assign.id,
      c2Auto.registerReady ? 'r' : '',
      c2Auto.criteriaReady ? 'c' : '',
      c2Auto.ownershipReady ? 'o' : '',
      String(c2Auto.assetCount),
    ].join('|')
    if (c2AutoKeyRef.current === key) return
    c2AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c2Auto, canWrite, loading])

  // C3: vendor ID + risk pack + monitoring from asset provider. Contracts manual unless N/A.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 3) return
    if (!c3Auto) return
    const { next, changed } = mergeC3AutoResponses(responses, c3Auto)
    if (!changed) return
    const key = [
      assign.id,
      c3Auto.vendorName || '',
      c3Auto.serviceProvided || '',
      c3Auto.aiCapability || '',
      c3Auto.riskReviewReady ? 'r' : '',
      c3Auto.contractsNotApplicable ? 'cna' : '',
      c3Auto.monitoringFrequency || '',
      c3Auto.responsibleOwner || '',
      c3Auto.reviewDate || '',
    ].join('|')
    if (c3AutoKeyRef.current === key) return
    c3AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c3Auto, canWrite, loading])

  // C5: overseer from Registry owners; override = Pause agent; monitoring cadence suggested.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 5) return
    if (!c5Auto) return
    const { next, changed } = mergeC5AutoResponses(responses, c5Auto)
    if (!changed) return
    const key = [
      assign.id,
      c5Auto.reviewerRole || '',
      c5Auto.department || '',
      c5Auto.responsibleOwner || '',
      c5Auto.overrideMechanism || '',
      c5Auto.oversightMonitoring || '',
      c5Auto.reviewProcess || '',
      c5Auto.toolGateActive ? 'g' : '',
    ].join('|')
    if (c5AutoKeyRef.current === key) return
    c5AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c5Auto, canWrite, loading])

  // C8: metrics + automated monitoring + quarterly review from gateway posture.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 8) return
    if (!c8Auto) return
    const { next, changed } = mergeC8AutoResponses(responses, c8Auto)
    if (!changed) return
    const key = [
      assign.id,
      c8Auto.metricsReady ? 'm' : '',
      c8Auto.monitoringProcess || '',
      c8Auto.reviewSchedule || '',
      c8Auto.testStatus || '',
    ].join('|')
    if (c8AutoKeyRef.current === key) return
    c8AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c8Auto, canWrite, loading])

  // C7: controller / ops source / retention from org + gateway. Lawful basis, bias, training stay manual.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 7) return
    if (!c7Auto) return
    const { next, changed } = mergeC7AutoResponses(responses, c7Auto)
    if (!changed) return
    const key = [
      assign.id,
      c7Auto.dataController || '',
      c7Auto.operationalDataSource || '',
      c7Auto.retentionPeriod || '',
      c7Auto.deletionProcess || '',
      c7Auto.archiveMethod || '',
      c7Auto.testStatus || '',
    ].join('|')
    if (c7AutoKeyRef.current === key) return
    c7AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c7Auto, canWrite, loading])

  // C6: T1 only when Obligation disclosure text exists. T2 soft-suggest. T3 manual.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 6) return
    if (!c6Auto) return
    const { next, changed } = mergeC6AutoResponses(responses, c6Auto)
    if (!changed) return
    const key = [
      assign.id,
      c6Auto.disclosureSelect || '',
      c6Auto.explainabilitySuggest || '',
      c6Auto.disclosureReady ? 'd' : '',
      c6Auto.customerFacing == null ? '' : c6Auto.customerFacing ? 'cf' : 'ncf',
    ].join('|')
    if (c6AutoKeyRef.current === key) return
    c6AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c6Auto, canWrite, loading])

  // C9: soft-fill version fields from asset. T1/T2 stay manual. Never flips status.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 9) return
    if (!c9Auto) return
    const { next, changed } = mergeC9AutoResponses(responses, c9Auto)
    if (!changed) return
    const key = [
      assign.id,
      c9Auto.modelVersion || '',
      c9Auto.deploymentDate || '',
      c9Auto.updateHistory || '',
      c9Auto.injectionActive ? 'i' : '',
      c9Auto.toolGateActive ? 't' : '',
    ].join('|')
    if (c9AutoKeyRef.current === key) return
    c9AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c9Auto, canWrite, loading])

  // C10: soft-fill reporting owner from assignee. Criteria, investigation, SLA stay manual.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 10) return
    if (!c10Auto) return
    const { next, changed } = mergeC10AutoResponses(responses, c10Auto)
    if (!changed) return
    const key = [assign.id, c10Auto.responsibleOwner || '', c10Auto.openCount, c10Auto.hasAttestation ? 'a' : ''].join(
      '|',
    )
    if (c10AutoKeyRef.current === key) return
    c10AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c10Auto, canWrite, loading])

  // C11: soft-fill description and risk draft when empty. Task 2 and Task 4 stay manual.
  useEffect(() => {
    if (!assign || !canWrite || loading) return
    if (Number(assign.governance_controls?.control_number) !== 11) return
    if (!c11Auto) return
    const { next, changed } = mergeC11AutoResponses(responses, c11Auto)
    if (!changed) return
    const key = [
      assign.id,
      c11Auto.modelType || '',
      c11Auto.purpose || '',
      c11Auto.operationalContext || '',
      c11Auto.riskDraft || '',
    ].join('|')
    if (c11AutoKeyRef.current === key) return
    c11AutoKeyRef.current = key
    void saveProgress({ silent: true, responses: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assign?.id, c11Auto, canWrite, loading])

  const doneCount = useMemo(() => tasks.filter((t) => taskDone(t, responses)).length, [tasks, responses])
  const taskPct = pct(doneCount, tasks.length)
  const complete = isDone(assign?.status)

  const responsesDirty = useMemo(() => {
    if (!assign || !canWrite) return false
    const saved = (assign.task_responses as Record<string, string>) || {}
    const keys = new Set([...Object.keys(saved), ...Object.keys(responses)])
    for (const k of keys) {
      if ((saved[k] || '') !== (responses[k] || '')) return true
    }
    return false
  }, [assign, responses, canWrite])

  const savedAssignedTo = assign?.assigned_to || ''
  const savedDueDate = assign?.due_date || ''
  const savedPriority = assign?.priority || 'medium'
  const assignDirty =
    !!assign &&
    canWrite &&
    (assignedTo !== savedAssignedTo || dueDate !== savedDueDate || priority !== savedPriority)
  const assigneeDraftChanged = !!assign && canWrite && assignedTo !== savedAssignedTo
  const assignSaving = busy === 'assign'
  const assigneeOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [{ value: '', label: 'Unassigned' }]
    for (const m of members) {
      if (canBeAssignee(m.role)) {
        opts.push({ value: m.id, label: m.name })
        continue
      }
      // Keep an existing non-writable assignee visible so admins can reassign away.
      if (m.id === (assign?.assigned_to || '') || m.id === assignedTo) {
        const roleLabel = MEMBER_ROLE_LABELS[m.role] || m.role
        opts.push({ value: m.id, label: `${m.name}, ${roleLabel}, cannot update` })
      }
    }
    return opts
  }, [members, assign?.assigned_to, assignedTo])

  useEffect(() => {
    if (!assignDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [assignDirty])

  useEffect(() => () => window.clearTimeout(assignStatusTimer.current), [])

  // Deep links from asset Security evaluation (e.g. Upload red-team → #evidence).
  useEffect(() => {
    if (loading) return
    const hash = (location.hash || '').replace(/^#/, '')
    if (!hash) return
    const t = window.setTimeout(() => {
      document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 80)
    return () => window.clearTimeout(t)
  }, [loading, location.hash, id])

  function flashAssignStatus(text: string) {
    window.clearTimeout(assignStatusTimer.current)
    setAssignStatus(text)
    assignStatusTimer.current = window.setTimeout(() => setAssignStatus(''), 3500)
  }

  function cancelAssignmentEdits() {
    if (!assign) return
    setAssignedTo(savedAssignedTo)
    setDueDate(savedDueDate)
    setPriority(savedPriority)
    setAssignSuggestNote('')
    window.clearTimeout(assignStatusTimer.current)
    setAssignStatus('')
  }

  async function linkAssignmentToAsset() {
    if (!assign || !orgId || !userId || !canWrite || !linkAssetId) return
    if (assign.system_id || ctrl?.is_org_level) return
    const asset = linkAssets.find((a) => a.id === linkAssetId)
    if (!asset) {
      setError('Choose an AI asset from the registry.')
      return
    }
    setBusy('link-asset')
    setError('')
    const { error: linkErr } = await sb
      .from('control_assignments')
      .update({
        system_id: linkAssetId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', assign.id)
      .eq('org_id', orgId)
      .is('system_id', null)
    if (linkErr) {
      setBusy('')
      setError(
        linkErr.code === '23505'
          ? `This control is already on ${asset.name}.`
          : `Could not link to asset: ${linkErr.message}`,
      )
      return
    }
    await writeAuditLog({
      orgId,
      userId,
      action: 'control_assigned_to_asset',
      entityType: 'control_assignment',
      entityId: assign.id,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        control_id: assign.control_id,
        control: ctrl?.title,
        system_id: linkAssetId,
        _system_name: asset.name,
        scope: 'asset',
        relinked_orphan: true,
      },
    })
    setBusy('')
    pushToast(`Linked to ${asset.name}.`)
    await refresh()
  }

  async function saveAssignmentFields() {
    if (!assign || !orgId || !userId || !assign.control_id || !assignDirty || assignSaving) return
    if (!canWrite) {
      setAssignStatus('Error: View only. You cannot update this control.')
      return
    }
    const assignTo = assignedTo || null
    if (assignTo) {
      const target = members.find((m) => m.id === assignTo)
      if (target && !canBeAssignee(target.role)) {
        setAssignStatus('Error: Viewers cannot be control assignees.')
        return
      }
    }
    const prevAssigned = assign.assigned_to || null
    const assigneeChanged = assignTo !== prevAssigned
    const update: Record<string, unknown> = {
      assigned_to: assignTo,
      due_date: dueDate || null,
      priority: priority || 'medium',
    }
    if (assignTo && assigneeChanged) {
      update.assigned_by = userId
      update.assigned_at = new Date().toISOString()
    } else if (!assignTo) {
      update.assigned_by = null
      update.assigned_at = null
    }
    setBusy('assign')
    window.clearTimeout(assignStatusTimer.current)
    setAssignStatus('')
    const { error: err } = await sb.from('control_assignments').update(update).eq('id', assign.id)
    if (err) {
      setBusy('')
      setAssignStatus(`Error: ${err.message}`)
      return
    }
    setAssign((prev) =>
      prev
        ? {
            ...prev,
            assigned_to: assignTo,
            due_date: dueDate || null,
            priority: priority || 'medium',
            assigned_by: (update.assigned_by as string | null | undefined) ?? prev.assigned_by,
            assigned_at: (update.assigned_at as string | null | undefined) ?? prev.assigned_at,
          }
        : prev,
    )
    if (assignTo) {
      const nm = members.find((m) => m.id === assignTo)?.name || 'Unknown'
      await writeAuditLog({
        orgId,
        userId,
        action: 'control_assigned',
        entityType: 'governance_control',
        entityId: assign.control_id,
        changes: {
          _actor_name: actorName(profile, session?.user?.email),
          control: ctrl?.title,
          assigned_to_name: nm,
          due_date: dueDate || null,
          priority: priority || 'medium',
        },
      })
    }
    setAssignSuggestNote('')
    if (assigneeChanged) {
      setAssignInfo(assignTo ? `Assigned by you on ${new Date().toLocaleDateString()}` : '')
    }
    if (Number(ctrl?.control_number) === 10) {
      c10AutoKeyRef.current = ''
      await loadC10AutoState(assign.system_id, assign.id, assignTo)
    }

    // Notify only after a confirmed save that hands the control to someone else.
    if (assigneeChanged && assignTo && assignTo !== userId) {
      const mail = await sendAssignmentMail(assign.id)
      setBusy('')
      if (mail.emailed) {
        flashAssignStatus('Saved, notified')
      } else {
        const why = mail.detail ? ` ${mail.detail}` : ''
        flashAssignStatus('Saved')
        setAssignInfo(`Assignment saved, but email was not sent.${why}`)
      }
      return
    }
    setBusy('')
    flashAssignStatus('Saved')
  }

  async function sendAssignmentMail(assignmentId: string): Promise<{
    emailed: boolean
    detail?: string
  }> {
    const attempt = async (accessToken: string) =>
      invokeEdge(
        'send-mail',
        {
          kind: 'control-assignment',
          assignment_id: assignmentId,
        },
        accessToken,
      )

    const accessToken = await freshAccessToken()
    if (!accessToken) {
      return { emailed: false, detail: 'Sign in expired. Refresh the page and try again.' }
    }
    try {
      await attempt(accessToken)
      return { emailed: true }
    } catch (mailErr) {
      if (mailErr instanceof EdgeError && mailErr.status === 401) {
        const retryToken = await freshAccessToken()
        if (retryToken) {
          try {
            await attempt(retryToken)
            return { emailed: true }
          } catch (retryErr) {
            console.warn('Assignment email failed after refresh', retryErr)
            return { emailed: false, detail: mailErrorMessage(retryErr) }
          }
        }
      }
      console.warn('Assignment email failed', mailErr)
      return { emailed: false, detail: mailErrorMessage(mailErr) }
    }
  }

  function setTaskValue(taskNumber: number, value: string, field?: string) {
    const key = field ? `task_${taskNumber}_${field}` : `task_${taskNumber}`
    setResponses((prev) => ({ ...prev, [key]: value }))
  }

  async function saveProgress(opts?: { silent?: boolean; responses?: Record<string, string> }) {
    if (!assign || !orgId || !userId || !assign.control_id) return false
    if (!canWrite) {
      if (!opts?.silent) {
        setError('View only. You cannot update this control.')
      }
      return false
    }
    const payload = opts?.responses ?? responses
    if (!opts?.silent) {
      setBusy('save')
      setError('')
      pushToast('')
    }
    // Status is derived from evidence and automated tests, so saving task answers never sets it.
    const { error: err } = await sb
      .from('control_assignments')
      .update({ task_responses: payload })
      .eq('id', assign.id)
    if (err) {
      if (!opts?.silent) setBusy('')
      setError(err.message)
      return false
    }
    setResponses(payload)
    setAssign((prev) => (prev ? { ...prev, task_responses: payload } : prev))
    if (!opts?.silent) {
      await writeAuditLog({
        orgId,
        userId,
        action: 'control_updated',
        entityType: 'governance_control',
        entityId: assign.control_id,
        changes: {
          _actor_name: actorName(profile, session?.user?.email),
          control: ctrl?.title,
        },
      })
      setBusy('')
      pushToast('Progress saved.')
    }
    return true
  }

  function pickPendingEvidence(file: File | null) {
    setError('')
    if (!file) {
      setPendingEvidence(null)
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    if (file.size > EVIDENCE_MAX_BYTES) {
      setError('File must be under 5MB.')
      setPendingEvidence(null)
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    setPendingEvidence(file)
  }

  async function uploadEvidence() {
    const file = pendingEvidence
    if (!file || !assign || !orgId || !userId) return
    if (!canWrite) {
      setError('View only. You cannot update this control.')
      return
    }
    if (file.size > EVIDENCE_MAX_BYTES) {
      setError('File must be under 5MB.')
      return
    }
    setBusy('upload')
    setError('')
    pushToast('')
    const path = `evidence/${orgId}/${assign.id}/${Date.now()}_${file.name}`
    const { error: upErr } = await sb.storage
      .from('governance-reports')
      .upload(path, file, { contentType: file.type, upsert: false })
    if (upErr) {
      setBusy('')
      setError(`Upload failed: ${upErr.message}`)
      return
    }
    const { error: rowErr } = await sb.from('evidence_uploads').insert({
      control_assignment_id: assign.id,
      org_id: orgId,
      system_id: assign.system_id || null,
      file_name: file.name,
      file_path: path,
      file_type: file.type,
      file_size: file.size,
      uploaded_by: userId,
    })
    if (rowErr) {
      setBusy('')
      setError(rowErr.message)
      return
    }
    setPendingEvidence(null)
    if (fileRef.current) fileRef.current.value = ''
    await loadEvidence(assign.id)
    setBusy('')
    pushToast('Evidence uploaded.')
  }

  async function gatherAttestationBody(kind: AttestationKind): Promise<string> {
    if (!orgId) return 'No organisation context.'
    const assetId = assign?.system_id || null
    const latestTest = testResults[0]

    if (kind === 'monitoring' || kind === 'data_protection') {
      let q = sb
        .from('gateway_request_events')
        .select('id,outcome,created_at,guardrail_hits', { count: 'exact' })
        .eq('org_id', orgId)
        .gte('created_at', new Date(Date.now() - 30 * 864e5).toISOString())
        .neq('environment', 'simulated')
        .limit(1)
      if (assetId) q = q.eq('asset_id', assetId)
      const { count } = await q
      const { data: guardrails } = await sb
        .from('org_guardrails')
        .select('key,mode')
        .eq('org_id', orgId)
        .in('mode', ['flag', 'redact', 'block'])
      const { data: settings } = await sb
        .from('org_gateway_settings')
        .select('capture_content,content_retention_days,event_retention_days')
        .eq('org_id', orgId)
        .maybeSingle()
      const activeRows = (guardrails as { key: string; mode: string }[]) || []
      const active = activeRows.map((g) => `${g.key} (${g.mode})`).join(', ')
      const dataGuards = activeRows
        .filter((g) => (C7_DATA_GUARD_KEYS as readonly string[]).includes(g.key))
        .map((g) => `${g.key} (${g.mode})`)
        .join(', ')
      const s = settings as {
        capture_content?: boolean
        content_retention_days?: number
        event_retention_days?: number
      } | null
      const monTest =
        testResults.find((r) => r.test_key === 'model_monitoring_gateway' || r.test_key === 'model_monitoring') ||
        (kind === 'monitoring' ? latestTest : null)
      const dgTest =
        testResults.find((r) => r.test_key === 'data_governance_guardrails') ||
        (kind === 'data_protection' ? latestTest : null)
      if (kind === 'data_protection') {
        const lines = [
          org?.is_demo === true
            ? 'Organisation mode: demo (learning only). Simulated traffic is not compliance evidence.'
            : null,
          `Data governance guardrails active: ${dataGuards || 'None'}`,
          `Prompt capture: ${s?.capture_content ? `On, kept ${s.content_retention_days ?? 30} days` : 'Off'}`,
          `Request records retained: ${s?.event_retention_days ?? 400} days`,
          c7Auto
            ? `DPIA dated: ${c7Auto.dpiaDated ? 'yes' : 'no'}; personal data scoping: ${
                c7Auto.personalData === true ? 'yes' : c7Auto.personalData === false ? 'no' : 'unset'
              }.`
            : null,
          `Bias evidence uploaded: ${evidence.some(isBiasEvidenceUpload) ? 'yes' : 'no'}`,
          dgTest
            ? `Latest automated test: ${dgTest.status} - ${testSummaryDisplay(dgTest.test_key, dgTest.summary)}`
            : 'No automated test row yet.',
          `Task snapshot: controller ${responses['task_1_Data Controller'] || 'not set'}; ops source ${
            responses['task_1_Operational Data Source'] || 'not set'
          }; retention ${responses['task_4_Retention Period'] || 'not set'}; lawful basis ${
            responses.task_2 || 'not set'
          }.`,
        ]
        return lines.filter((line) => line !== null).join('\n')
      }
      const lines = [
        org?.is_demo === true
          ? 'Organisation mode: demo (learning only). Simulated traffic is not compliance evidence.'
          : null,
        `Gateway requests tagged live (30 days, excluding simulated): ${count ?? 0}`,
        `Active native guardrails: ${active || 'None'}`,
        `Prompt capture: ${s?.capture_content ? `On, kept ${s.content_retention_days ?? 30} days` : 'Off'}`,
        `Request records retained: ${s?.event_retention_days ?? 400} days`,
        'Operational metrics in RegAnchor: request volume, hard-error rate (fail above 10%), guardrail blocks. Spend reconciliation (Monitoring → Spend) can show provider usage outside the gateway; that is coverage/spend variance, not classical data or model drift.',
        monTest
          ? `Latest automated test: ${monTest.status} - ${testSummaryDisplay(monTest.test_key, monTest.summary)}`
          : 'No automated test row yet.',
        `Task snapshot: metrics ${responses.task_1 === 'done' ? 'defined' : 'not marked'}; process ${responses.task_2 || 'not set'}; review ${responses.task_3 || 'not set'}.`,
      ]
      return lines.filter((line) => line !== null).join('\n')
    }

    if (kind === 'inventory') {
      const { data: assets } = await sb
        .from('ai_systems')
        .select('id,name,business_owner_id,technical_owner_id,compliance_owner_id,system_owner,purpose_category,risk_tier')
        .eq('org_id', orgId)
        .is('deleted_at', null)
      const rows =
        (assets as {
          id: string
          name?: string | null
          business_owner_id?: string | null
          technical_owner_id?: string | null
          compliance_owner_id?: string | null
          system_owner?: string | null
          purpose_category?: string | null
          risk_tier?: string | null
        }[]) || []
      const gaps = rows.filter((a) => !assetHasInventoryOwners(a)).length
      const list = rows
        .slice(0, 20)
        .map(
          (a) =>
            `- ${a.name || a.id}: ${labelPurpose(a.purpose_category) || a.purpose_category || 'purpose n/a'} · ${labelTier(a.risk_tier) || a.risk_tier || 'tier n/a'} · owners ${assetHasInventoryOwners(a) ? 'set' : 'incomplete'}`,
        )
      return [
        `Registry assets in organisation: ${rows.length}`,
        C2_INVENTORY_CRITERIA,
        `Ownership complete on ${rows.length - gaps} of ${rows.length} asset(s).`,
        list.length ? `Assets:\n${list.join('\n')}` : 'No assets registered yet.',
        latestTest ? `Latest inventory test: ${latestTest.status} — ${latestTest.summary}` : 'No inventory test yet.',
        'Review cadence (quarterly / bi-annually / annually) is set on C2 task 4 when chosen.',
      ].join('\n')
    }

    if (kind === 'security_eval') {
      if (!assetId) {
        return 'C9 security attestation requires an asset-linked assignment.'
      }
      const { data: asset } = await sb
        .from('ai_systems')
        .select('name,provider_slug,model_name,lifecycle,created_at,updated_at')
        .eq('id', assetId)
        .maybeSingle()
      if (!asset) return 'Asset not found for this assignment.'

      const freshness =
        testResults.find((r) => r.test_key === 'eval_suite_freshness') ||
        (latestTest?.test_key === 'eval_suite_freshness' ? latestTest : null)
      const guardLines =
        c9Auto?.guardrails?.map((g) => `- ${g.label}: ${g.mode}${g.active ? ' (active)' : ''}`) ||
        []
      const modelLine = [
        labelProvider(asset.provider_slug),
        modelDisplayName(asset.provider_slug, asset.model_name),
        asset.lifecycle ? `lifecycle ${String(asset.lifecycle).replace(/_/g, ' ')}` : null,
      ]
        .filter(Boolean)
        .join(' | ')

      const { data: latestRun } = await sb
        .from('asset_eval_runs')
        .select('id,suite,passed,failed,errored,skipped,categories,completed_at,details')
        .eq('org_id', orgId)
        .eq('asset_id', assetId)
        .not('completed_at', 'is', null)
        .order('completed_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      const runDetails = (latestRun?.details || {}) as {
        source?: string
        environment?: string
        suite_version?: string
        checks?: Array<{ id?: string; outcome?: string; version?: string; demonstrated?: boolean; note?: string }>
        asset?: { provider_slug?: string; model_name?: string; lifecycle?: string }
        partner?: { name?: string; report_id?: string }
      }
      const sourceLabel =
        runDetails.source === 'partner'
          ? 'lab report'
          : runDetails.source === 'native_suite'
            ? 'native suite'
            : runDetails.source === 'upload_import'
              ? 'upload'
              : runDetails.source || ''
      const snapModel = [
        runDetails.asset?.provider_slug ? labelProvider(runDetails.asset.provider_slug) : null,
        runDetails.asset?.model_name && runDetails.asset.model_name !== 'other'
          ? runDetails.asset.model_name
          : null,
      ]
        .filter(Boolean)
        .join(', ')
      const checkLines = (runDetails.checks || []).map(
        (c) =>
          `- ${checkLabel(String(c.id || ''))}: ${c.outcome}${c.demonstrated ? ' (demonstrated)' : ' (config/learning)'}${
            c.note ? ` - ${c.note}` : ''
          }`,
      )

      return [
        '## Asset and model context',
        `Asset: ${asset.name || assetLabel}`,
        modelLine ? `Model / version: ${modelLine}` : 'Model / version: not set on registry.',
        asset.created_at ? `Registry created: ${isoDateOnly(asset.created_at)}` : null,
        asset.updated_at ? `Registry updated: ${isoDateOnly(asset.updated_at)}` : null,
        '',
        '## Latest suite run',
        latestRun
          ? [
              `Run id: ${latestRun.id}`,
              `Suite: ${latestRun.suite}`,
              `Completed: ${latestRun.completed_at}`,
              `Counts: ${latestRun.passed} passed, ${latestRun.failed} failed, ${latestRun.errored} errored, ${latestRun.skipped} skipped`,
              sourceLabel ? `Source: ${sourceLabel}` : null,
              runDetails.partner?.name ? `Lab: ${runDetails.partner.name}` : null,
              runDetails.partner?.report_id ? `Report: ${runDetails.partner.report_id}` : null,
              runDetails.source === 'partner' && snapModel ? `Model at run: ${snapModel}` : null,
              runDetails.environment ? `Environment: ${runDetails.environment}` : null,
              runDetails.suite_version ? `Suite version: ${runDetails.suite_version}` : null,
              runDetails.environment === 'simulated' || org?.is_demo === true
                ? 'Note: simulated / demo runs are not compliance evidence.'
                : null,
              checkLines.length ? `Checks:\n${checkLines.join('\n')}` : null,
            ]
              .filter(Boolean)
              .join('\n')
          : 'No completed asset_eval_runs row yet. Run reganchor_security@v1 from this control.',
        '',
        '## Security evaluation freshness',
        freshness
          ? [
              `Status: ${freshness.status}`,
              `Summary: ${testSummaryDisplay(freshness.test_key, freshness.summary)}`,
              `Checked at: ${new Date(freshness.checked_at).toISOString()}`,
              freshness.fresh_until
                ? `Fresh until: ${new Date(freshness.fresh_until).toISOString()}`
                : null,
            ]
              .filter(Boolean)
              .join('\n')
          : 'No security evaluation freshness test recorded yet. Run the automated test on this control.',
        '',
        '## Guardrail posture (configuration, not alone proof)',
        guardLines.length
          ? guardLines.join('\n')
          : 'Guardrail modes not loaded. Check Monitoring → Guardrails for prompt injection and Approved tools and action gate.',
        '',
        '## Control tasks',
        responses.task_1 ? `Security testing type: ${responses.task_1}` : 'Security testing type: not set.',
        responses.task_1_reference_url
          ? `Security test report URL: ${responses.task_1_reference_url}`
          : null,
        responses.task_2 ? `Robustness validation: ${responses.task_2}` : 'Robustness validation: not set.',
        responses['task_3_Model Version']
          ? `Model version: ${responses['task_3_Model Version']}`
          : null,
        responses['task_3_Deployment Date']
          ? `Deployment date: ${responses['task_3_Deployment Date']}`
          : null,
        responses['task_3_Update History']
          ? `Update history: ${responses['task_3_Update History']}`
          : null,
        '',
        '## Art. 15 limbs (platform mapping)',
        'Cybersecurity: native prompt injection, system-prompt leak, and tool-gate checks where demonstrated.',
        'Robustness: native abnormal-input smoke (robustness_smoke) where present on the suite run.',
        'Accuracy: Control 8 model monitoring and asset IFU / metrics declarations; not scored by this security suite.',
        'Training-time data or model poisoning and deep adversarial labs remain partner or client upload evidence.',
        '',
        '## Uploads',
        'Pen-test / red-team PDFs remain welcome under Evidence. Native suite covers gateway-observable AI risks plus robustness smoke.',
      ]
        .filter((line) => line !== null)
        .join('\n')
    }

    if (kind === 'transparency_disclosure') {
      if (!assetId) {
        return 'C6 transparency attestation requires an asset-linked assignment.'
      }
      const { data: asset } = await sb
        .from('ai_systems')
        .select('name,user_disclosure,labelling_notes,scoping_facts,intended_purpose,provider_ifu')
        .eq('id', assetId)
        .maybeSingle()
      if (!asset) return 'Asset not found for this assignment.'
      const facts = (asset.scoping_facts || {}) as { customer_facing?: boolean | null }
      const cf =
        facts.customer_facing === true ? 'Yes' : facts.customer_facing === false ? 'No' : 'Not set'
      return [
        '## User / affected-person disclosure',
        `Asset: ${asset.name || assetLabel}`,
        `Customer-facing (scoping): ${cf}`,
        asset.user_disclosure
          ? `Disclosure text:\n${asset.user_disclosure}`
          : 'Disclosure text on Obligation records: not filled.',
        '',
        '## Labelling (Art. 50 deepfake / AI-generated text)',
        asset.labelling_notes || 'No labelling notes on the asset.',
        '',
        '## Control tasks',
        responses.task_1 ? `AI usage disclosure: ${responses.task_1}` : null,
        responses.task_1_reference_url
          ? `Disclosure shown at: ${responses.task_1_reference_url}`
          : null,
        responses.task_2 ? `Explainability method: ${responses.task_2}` : null,
        responses.task_3 ? `User appeal process: ${responses.task_3}` : null,
        responses.task_3_reference_url
          ? `Appeal / complaints process link: ${responses.task_3_reference_url}`
          : null,
        '',
        '## Related',
        asset.intended_purpose ? `Intended purpose: ${asset.intended_purpose}` : null,
        asset.provider_ifu ? `Provider IFU notes: ${asset.provider_ifu}` : null,
        c6Auto?.assessmentHint
          ? `Assessment context (not proof): ${c6Auto.assessmentHint}`
          : 'No recent assessment answers for q3_1 / q3_2.',
        'Org AI policy or T&Cs may describe disclosure and appeal; this attestation records the asset wording and any saved links.',
      ]
        .filter((line) => line !== null)
        .join('\n')
    }

    if (kind === 'oversight_log') {
      let pq = sb
        .from('gateway_agent_pauses')
        .select('asset_id,reason,paused_at,paused_by')
        .eq('org_id', orgId)
        .order('paused_at', { ascending: false })
        .limit(20)
      if (assetId) pq = pq.eq('asset_id', assetId)
      const { data: pauses } = await pq
      const { data: asset } = assetId
        ? await sb
            .from('ai_systems')
            .select('compliance_owner_id,business_owner_id,technical_owner_id,system_owner,name')
            .eq('id', assetId)
            .maybeSingle()
        : { data: null }
      const a = asset as {
        compliance_owner_id?: string | null
        business_owner_id?: string | null
        technical_owner_id?: string | null
        system_owner?: string | null
        name?: string | null
      } | null
      const ownerId = a?.compliance_owner_id || a?.business_owner_id || a?.technical_owner_id || null
      let overseerName =
        responses['task_1_Responsible Owner'] || String(a?.system_owner || '').trim() || null
      if (!overseerName && ownerId) {
        const { data: prof } = await sb
          .from('profiles')
          .select('first_name,last_name,full_name,email,job_title')
          .eq('id', ownerId)
          .maybeSingle()
        overseerName = personDisplayName(prof)
      }
      const lines = ((pauses as { reason: string; paused_at: string }[]) || []).map(
        (p) => `- ${p.paused_at}: ${p.reason}`,
      )
      return [
        `Named overseer: ${overseerName || 'Not set'}`,
        responses['task_1_Reviewer Role']
          ? `Overseer role: ${responses['task_1_Reviewer Role']}`
          : null,
        responses['task_1_Department'] ? `Department: ${responses['task_1_Department']}` : null,
        responses.task_2 ? `Review process: ${responses.task_2}` : null,
        responses.task_3 ? `Override mechanism: ${responses.task_3}` : null,
        responses.task_4 ? `Oversight monitoring: ${responses.task_4}` : null,
        `Pause / stop capability: available under Monitoring (Pause agent).`,
        lines.length
          ? `Recent pauses:\n${lines.join('\n')}`
          : 'No pauses recorded yet (stop capability exists; exercise it to create intervention records).',
        latestTest
          ? `Latest oversight test (${testKeyLabel(latestTest.test_key)}): ${latestTest.status} — ${latestTest.summary}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    }

    if (kind === 'audit_export') {
      const facts = await loadC12Facts(orgId, assetId)
      return c12RecordBody(facts)
    }

    if (kind === 'dossier_link') {
      if (!assetId) {
        return 'This control needs an asset before a technical record can be filed.'
      }
      const { data: asset } = await sb
        .from('ai_systems')
        .select(
          'id,provider_slug,vendor,model_name,purpose_category,intended_purpose,provider_ifu,risk_tier',
        )
        .eq('id', assetId)
        .maybeSingle()
      return c11RecordBody(buildC11Auto((asset as C11AssetFields | null) || null))
    }

    if (kind === 'policy_link') {
      const { data: pols } = await sb
        .from('policy_documents')
        .select('title,version,published_at,linked_control_id')
        .eq('org_id', orgId)
        .not('published_at', 'is', null)
        .order('published_at', { ascending: false })
        .limit(10)
      const rows = (pols as { title: string; version: string; published_at: string; linked_control_id?: string }[]) || []
      const linked = rows.filter((p) => p.linked_control_id && ctrl?.id && p.linked_control_id === ctrl.id)
      const list = (linked.length ? linked : rows).map(
        (p) => `- ${p.title} v${p.version}, published ${p.published_at}${p.linked_control_id === ctrl?.id ? ' (linked to this control)' : ''}`,
      )
      return list.length
        ? list.join('\n')
        : 'No published policies yet. Publish an AI governance policy in Policies and link it to this control.'
    }

    if (kind === 'incident_record') {
      const { data: incidents } = await sb
        .from('governance_incidents')
        .select('title,status,severity,detected_at,notified_at,closed_at,summary')
        .eq('org_id', orgId)
        .order('detected_at', { ascending: false })
        .limit(10)
      const rows =
        (incidents as {
          title: string
          status: string
          severity: string
          detected_at: string
          notified_at?: string
          closed_at?: string
          summary?: string
        }[]) || []
      if (!rows.length) {
        return 'No governance incidents recorded yet. Open an incident from Monitoring when a serious gateway event needs a decision and notification clock (Art. 26(5)).'
      }
      return rows
        .map(
          (i) =>
            `- ${i.title} [${i.status}/${i.severity}] detected ${i.detected_at}` +
            (i.notified_at ? `, notified ${i.notified_at}` : '') +
            (i.closed_at ? `, closed ${i.closed_at}` : '') +
            (i.summary ? `\n  ${i.summary}` : ''),
        )
        .join('\n')
    }

    if (kind === 'vendor_governance') {
      if (!assetId) {
        return 'C3 vendor governance attestation requires an asset-linked assignment.'
      }
      const { data: asset } = await sb
        .from('ai_systems')
        .select(
          'name,provider_slug,vendor,model_name,purpose_category,provider_ifu,intended_purpose,system_owner',
        )
        .eq('id', assetId)
        .maybeSingle()
      if (!asset) return 'Asset not found for this assignment.'
      let catalogRow: { slug?: string; name?: string; governance_pack?: unknown } | null = null
      if (asset.provider_slug) {
        const { data: cat } = await sb
          .from('provider_catalog')
          .select('slug,name,governance_pack')
          .eq('slug', asset.provider_slug)
          .maybeSingle()
        catalogRow = cat as { slug?: string; name?: string; governance_pack?: unknown } | null
      }
      const pack =
        (catalogRow ? packFromCatalogRow(catalogRow) : null) ||
        vendorGovernancePack(asset.provider_slug)
      const riskLinks = vendorPackLinks(pack, 'risk')
        .map((l) => `- ${l.label}: ${l.url}`)
        .join('\n')
      const contractLinks = vendorPackLinks(pack, 'contract')
        .map((l) => `- ${l.label}: ${l.url}`)
        .join('\n')
      const monLinks = vendorPackLinks(pack, 'monitoring')
        .map((l) => `- ${l.label}: ${l.url}`)
        .join('\n')
      const contractsSection = pack?.contractsNotApplicable
        ? [
            '## Contractual safeguards',
            'Not applicable: in-house / organisation-operated model (no external MSA/DPA).',
            responses.task_3 === 'done' ? 'Task 3 marked not applicable.' : 'Task 3 pending.',
          ]
        : [
            '## Contractual safeguards',
            'Confirm against your signed MSA/DPA. Published vendor terms (not a substitute for your countersigned agreement):',
            contractLinks || 'No curated contract links.',
            responses.task_3 === 'done'
              ? 'Task 3 marked complete by the organisation.'
              : 'Task 3 (contracts) not yet confirmed.',
            responses.task_3_reference_url
              ? `Organisation copy / portal: ${responses.task_3_reference_url}`
              : null,
          ].filter((line) => line !== null)
      return [
        '## Vendor identification',
        `Asset: ${asset.name || assetLabel}`,
        `Vendor: ${pack?.vendorName || asset.vendor || labelProvider(asset.provider_slug) || 'Not set'}`,
        `Service: ${pack?.serviceProvided || 'Not set'}`,
        `Capability: ${modelDisplayName(asset.provider_slug, asset.model_name) || asset.model_name || 'n/a'} · ${labelPurpose(asset.purpose_category) || asset.purpose_category || 'n/a'}`,
        asset.provider_ifu ? `Provider IFU notes on asset: ${asset.provider_ifu}` : 'Provider IFU field on asset: not filled.',
        asset.intended_purpose ? `Intended purpose on asset: ${asset.intended_purpose}` : null,
        '',
        '## Risk review materials (published; RegAnchor did not contact the vendor)',
        pack?.riskReviewNotApplicable
          ? 'Not applicable: no external vendor trust materials for in-house models.'
          : riskLinks || 'No curated trust pack for this provider.',
        '',
        ...contractsSection,
        '',
        '## Vendor monitoring',
        responses['task_4_Monitoring Frequency']
          ? `Frequency: ${responses['task_4_Monitoring Frequency']}`
          : null,
        responses['task_4_Responsible Owner']
          ? `Owner: ${responses['task_4_Responsible Owner']}`
          : null,
        responses['task_4_Review Date'] ? `Review date: ${responses['task_4_Review Date']}` : null,
        monLinks || null,
        '',
        pack?.contractsNotApplicable
          ? 'Optional uploads: internal model ownership or change-control records.'
          : 'Optional uploads: signed vendor contract, DPA, or due-diligence pack.',
      ]
        .filter((line) => line !== null)
        .join('\n')
    }

    if (kind === 'risk_classification') {
      if (!assetId) {
        return 'C4 risk classification attestation requires an asset-linked assignment.'
      }
      const [{ data: asset }, { data: assessment }, { data: s1Questions }] = await Promise.all([
        sb
          .from('ai_systems')
          .select(
            'name,purpose_category,risk_tier,risk_tier_rationale,scoping_facts,fria_dated_at,fria_notified_at,system_type',
          )
          .eq('id', assetId)
          .maybeSingle(),
        sb
          .from('registry_assessments')
          .select('id,status,overall_score,risk_band,initial_risk,responses,created_at')
          .eq('system_id', assetId)
          .eq('org_id', orgId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        sb
          .from('assessment_questions')
          .select('question_key,options')
          .eq('section_key', 's1')
          .eq('is_active', true),
      ])
      if (!asset) return 'Asset not found for this assignment.'
      const facts = (asset.scoping_facts || {}) as {
        intended_purpose?: string | null
        annex_iii?: string[] | null
        significant_automated_decision?: boolean | null
        customer_facing?: boolean | null
        jurisdictions?: string[] | null
        personal_data?: boolean | null
      }
      const purposeCode = facts.intended_purpose || asset.purpose_category || null
      const purpose = purposeCode ? labelPurpose(purposeCode) || purposeCode : 'Not set'
      const tier = asset.risk_tier ? labelTier(asset.risk_tier) : 'Unclassified'
      const annex = facts.annex_iii || []
      const friaRequired = annex.some((a) => a === '5b' || a === '5c' || a === '5(b)' || a === '5(c)')
      const optByKey = new Map<string, Array<{ label?: string; score?: number }>>()
      for (const q of (s1Questions as { question_key: string; options?: unknown }[]) || []) {
        optByKey.set(q.question_key, (q.options as Array<{ label?: string; score?: number }>) || [])
      }
      const resp = (assessment?.responses || {}) as Record<string, unknown>
      const impact = scoreLabel(optByKey.get('q1_1'), resp.q1_1)
      const users = scoreLabel(optByKey.get('q1_2'), resp.q1_2)
      const decisions = scoreLabel(optByKey.get('q1_3'), resp.q1_3)
      const scale = scoreLabel(optByKey.get('q1_4'), resp.q1_4)
      const taskLines = [
        responses['task_1_System Purpose']
          ? `System purpose (task): ${responses['task_1_System Purpose']}`
          : null,
        responses['task_1_Decision Type']
          ? `Decision type (task): ${responses['task_1_Decision Type']}`
          : null,
        responses['task_1_Operational Context']
          ? `Operational context (task): ${responses['task_1_Operational Context']}`
          : null,
        responses.task_2 ? `Assigned risk tier (task): ${responses.task_2}` : null,
        responses.task_3 ? `Documented risk impact (task): ${responses.task_3}` : null,
      ].filter(Boolean)
      const friaLine = friaRequired
        ? `FRIA (Annex III 5b/5c): dated ${asset.fria_dated_at || 'not recorded'}; notified ${asset.fria_notified_at || 'not recorded'}. Upload the FRIA document if required.`
        : 'FRIA: not required for this Annex III profile.'
      return [
        '## Classification report',
        `Asset: ${asset.name || assetLabel}`,
        `Purpose: ${purpose}`,
        `EU AI Act risk tier: ${tier}`,
        asset.risk_tier_rationale ? `Tier rationale: ${asset.risk_tier_rationale}` : null,
        `Annex III: ${annex.length ? annex.join(', ') : 'None selected'}`,
        `Significant automated decision: ${facts.significant_automated_decision === true ? 'Yes' : facts.significant_automated_decision === false ? 'No' : 'Not set'}`,
        `Customer-facing: ${facts.customer_facing === true ? 'Yes' : facts.customer_facing === false ? 'No' : 'Not set'}`,
        facts.jurisdictions?.length ? `Jurisdictions: ${facts.jurisdictions.join(', ')}` : null,
        facts.personal_data === true ? 'Processes personal data: Yes' : null,
        '',
        '## Risk assessment',
        assessment
          ? `Latest assessment (${assessment.status}): band ${assessment.risk_band || 'n/a'}, score ${assessment.overall_score ?? 'n/a'}, recorded ${assessment.created_at}.`
          : 'No assessment on record for this asset.',
        impact ? `Impact (q1_1): ${impact}` : null,
        users ? `End users (q1_2): ${users}` : null,
        decisions ? `Decisions affecting individuals (q1_3): ${decisions}` : null,
        scale ? `Scale (q1_4): ${scale}` : null,
        '',
        '## Control tasks',
        taskLines.length ? taskLines.join('\n') : 'No C4 task responses recorded yet.',
        '',
        '## FRIA and notification',
        friaLine,
        '',
        '## Internal review',
        'Classification and assessment answers above are the platform record. Optional uploads may add a formal FRIA PDF, external review pack, or dated approval letter.',
      ]
        .filter((line) => line !== null)
        .join('\n')
    }

    return 'Platform attestation.'
  }

  async function adoptC1PolicyTemplate() {
    if (!orgId || !userId || !canWrite || !ctrl?.id || !c1Policy?.templateId) return
    setBusy('policy-adopt')
    setError('')
    const adoptVersion = '1.0'
    const title = c1Policy.templateTitle || 'AI Governance Policy'
    const collision = await lookupPolicyTitleVersionConflict({
      orgId,
      title,
      version: adoptVersion,
    })
    if (collision.conflict) {
      setBusy('')
      setError(
        `Cannot adopt "${title}" v${adoptVersion}: an active ${collision.conflict.published ? 'published' : 'draft'} policy already uses that title and version. Open Policies to continue.`,
      )
      return
    }
    const { data: tpl, error: tplErr } = await sb
      .from('policy_templates')
      .select('id,title,description,content_template,category,linked_control_number')
      .eq('id', c1Policy.templateId)
      .single()
    if (tplErr || !tpl) {
      setBusy('')
      setError(tplErr?.message || 'Could not load the AI governance policy template.')
      return
    }
    const orgName = org?.name || 'Our Organisation'
    const content = String(tpl.content_template || '').replace(/\{\{org_name\}\}/g, orgName)
    const { data, error: insertErr } = await sb
      .from('policy_documents')
      .insert({
        org_id: orgId,
        title: tpl.title,
        description: tpl.description,
        content,
        version: adoptVersion,
        category: tpl.category,
        requires_acknowledgment: true,
        acknowledgment_frequency: 'on_update',
        linked_control_id: ctrl.id,
        published_at: new Date().toISOString(),
        created_by: userId,
      })
      .select('id,title')
      .single()
    if (insertErr) {
      setBusy('')
      setError(
        isPolicyUniqueViolation(insertErr)
          ? `Cannot adopt "${title}" v${adoptVersion}: that title and version is already in use.`
          : `Could not adopt policy: ${insertErr.message}`,
      )
      return
    }
    await writeAuditLog({
      orgId,
      userId,
      action: 'policy_adopted',
      entityType: 'policy',
      entityId: data?.id || null,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        policy: tpl.title,
        linked_control_id: ctrl.id,
        from: 'control_detail',
      },
    })
    await loadC1PolicyState(ctrl.id)
    setBusy('')
    pushToast(`Adopted and linked "${tpl.title}". You can file platform evidence now.`)
  }

  async function filePlatformEvidence() {
    if (!assign || !orgId || !userId) return
    const kind = attestationKindForControl(ctrl?.control_number == null ? null : Number(ctrl.control_number))
    if (!kind) {
      setError('This control does not have a platform attestation yet.')
      return
    }
    if (!canWrite) {
      setError('View only. You cannot update this control.')
      return
    }
    const policyMarker =
      kind === 'policy_link' && c1Policy?.publishedId
        ? `policy_link:${c1Policy.publishedId}:v${c1Policy.publishedVersion || ''}`
        : null
    const riskMarker =
      kind === 'risk_classification' && assign.system_id
        ? `risk_classification:${assign.system_id}:${c4Auto?.riskTierSelect || c4Auto?.euTierLabel || 'tier'}`
        : null
    const vendorMarker =
      kind === 'vendor_governance' && assign.system_id
        ? `vendor_governance:${assign.system_id}:${c3Auto?.vendorName || 'vendor'}`
        : null
    const transparencyMarker =
      kind === 'transparency_disclosure' && assign.system_id
        ? `transparency_disclosure:${assign.system_id}`
        : null
    const freshnessForMarker = testResults.find((r) => r.test_key === 'eval_suite_freshness')
    const securityMarker =
      kind === 'security_eval' && assign.system_id
        ? `security_eval:${assign.system_id}:${freshnessForMarker?.checked_at || 'none'}`
        : null
    if (kind === 'policy_link') {
      if (!c1Policy?.publishedId) {
        setError('Publish and link an AI governance policy before filing this attestation.')
        return
      }
      if (!c1Policy.signerName || !c1Policy.signedAt) {
        setError(
          'Policy approval is not signed yet. Open the linked policy and acknowledge it; the signer becomes Approving Authority.',
        )
        return
      }
      if (policyMarker && evidence.some((e) => (e.description || '').includes(policyMarker))) {
        pushToast('Platform evidence for this policy version is already filed.')
        return
      }
    }
    if (kind === 'risk_classification') {
      if (!assign.system_id) {
        setError('C4 must be assigned to an asset before filing classification evidence.')
        return
      }
      const tasksComplete =
        tasks.length > 0 && tasks.every((t) => taskDone(t, responses))
      if (!tasksComplete) {
        setError('Complete the C4 classification tasks before filing platform evidence.')
        return
      }
      if (riskMarker && evidence.some((e) => (e.description || '').includes(riskMarker))) {
        pushToast('Platform evidence for this asset classification is already filed.')
        return
      }
    }
    if (kind === 'vendor_governance') {
      if (!assign.system_id) {
        const msg = 'C3 must be linked to an asset before filing vendor evidence.'
        setError(msg)
        pushToast(msg)
        return
      }
      if (!c3Auto?.vendorName) {
        const msg = 'Set the asset provider so vendor identification can be filed.'
        setError(msg)
        pushToast(msg)
        return
      }
      if (responses.task_3 !== 'done') {
        const msg = c3Auto?.contractsNotApplicable
          ? 'In-house contracts should mark as not applicable automatically. Save progress, then file platform evidence.'
          : 'Confirm contractual safeguards (task 3) against your signed terms, or upload the contract, then file platform evidence.'
        setError(msg)
        pushToast(msg)
        document.getElementById('tasks')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
      if (vendorMarker && evidence.some((e) => (e.description || '').includes(vendorMarker))) {
        pushToast('Platform evidence for this asset vendor is already filed.')
        return
      }
    }
    if (kind === 'transparency_disclosure') {
      if (!assign.system_id) {
        const msg = 'C6 must be linked to an asset before filing disclosure evidence.'
        setError(msg)
        pushToast(msg)
        return
      }
      if (!c6Auto?.disclosureReady) {
        const msg =
          'Add User / affected-person disclosure on Registry → Overview → Obligation records, then file platform evidence.'
        setError(msg)
        pushToast(msg)
        return
      }
      if (transparencyMarker && evidence.some((e) => (e.description || '').includes(transparencyMarker))) {
        pushToast('Platform evidence for this asset disclosure is already filed.')
        return
      }
    }
    if (kind === 'security_eval') {
      if (!assign.system_id) {
        const msg = 'C9 must be linked to an asset before filing security evidence.'
        setError(msg)
        pushToast(msg)
        return
      }
      // Demo may file the same UX path; paperwork and status gate stay learning-only.
      if (securityMarker && evidence.some((e) => (e.description || '').includes(securityMarker))) {
        pushToast('Platform evidence for this security check is already filed. Run the freshness test again to file a new dated attestation.')
        return
      }
    }
    setBusy('attest')
    setError('')
    try {
      // Persist task answers first so a check (e.g. C3 contracts) is not lost on navigate away.
      if (responsesDirty) {
        const saved = await saveProgress({ silent: true, responses })
        if (!saved) {
          throw new Error('Could not save task progress before filing evidence.')
        }
      }
      // Evidence-derived status must be on; adopt/assign used to insert manual by mistake.
      if (assign.status_mode === 'manual') {
        const { error: modeErr } = await sb
          .from('control_assignments')
          .update({ status_mode: 'evidence', updated_at: new Date().toISOString() })
          .eq('id', assign.id)
        if (modeErr) throw new Error(modeErr.message)
        setAssign((prev) => (prev ? { ...prev, status_mode: 'evidence' } : prev))
      }
      let body = await gatherAttestationBody(kind)
      if (kind === 'policy_link' && c1Policy?.publishedId) {
        body = [
          body,
          '',
          c1Policy.signerName
            ? `Approving authority (policy acknowledgement): ${c1Policy.signerName} on ${isoDateOnly(c1Policy.signedAt)}.`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      }
      const filingDemo = org?.is_demo === true
      await fileAttestation({
        kind,
        orgId,
        assignmentId: assign.id,
        systemId: assign.system_id,
        userId,
        orgName: org?.name || 'Organisation',
        controlLabel: title,
        assetName: assetLabel,
        body,
        descriptionMarker:
          policyMarker || riskMarker || vendorMarker || transparencyMarker || securityMarker,
        isDemo: filingDemo,
      })
      await loadEvidence(assign.id)
      if (Number(ctrl?.control_number) === 10) {
        await loadC10AutoState(assign.system_id, assign.id, assign.assigned_to)
      }
      if (Number(ctrl?.control_number) === 11) {
        await loadC11AutoState(assign.system_id, assign.id)
      }
      if (Number(ctrl?.control_number) === 12) {
        await loadC12AutoState(assign.system_id, assign.id)
      }
      // Platform attestations auto-accept and re-derive status server-side.
      const { data: statusRow } = await sb
        .from('control_assignments')
        .select('status,status_mode')
        .eq('id', assign.id)
        .maybeSingle()
      if (statusRow?.status) {
        setAssign((prev) =>
          prev
            ? {
                ...prev,
                status: statusRow.status as string,
                status_mode: statusRow.status_mode === 'manual' ? 'manual' : 'evidence',
              }
            : prev,
        )
      }
      pushToast(
        filingDemo
          ? `Filed ${KIND_LABEL[kind]} (accepted, learning only). Demo filings do not mark the control implemented.`
          : `Filed ${KIND_LABEL[kind]} (accepted).`,
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not file attestation.'
      setError(msg)
      pushToast(msg)
    } finally {
      setBusy('')
    }
  }

  /** Art. 26(5): open one review for blocked or flagged requests not already on an incident. */
  async function openIncidentFromGateway() {
    if (!assign || !orgId || !userId || !canWrite) return
    setBusy('incident')
    setError('')
    try {
      let known = sb
        .from('governance_incidents')
        .select('gateway_event_ids')
        .eq('org_id', orgId)
      if (assign.system_id) known = known.eq('system_id', assign.system_id)
      const { data: knownRows, error: knownErr } = await known
      if (knownErr) throw new Error(knownErr.message)
      const already = new Set<string>()
      for (const row of (knownRows as { gateway_event_ids?: string[] | null }[]) || []) {
        for (const id of row.gateway_event_ids || []) {
          if (id) already.add(id)
        }
      }

      let q = sb
        .from('gateway_request_events')
        .select('id,outcome,created_at,guardrail_hits')
        .eq('org_id', orgId)
        .neq('environment', 'simulated')
        .or('outcome.ilike.%block%,outcome.ilike.%flag%,outcome.ilike.%redact%,guardrail_hits.not.is.null')
        .order('created_at', { ascending: false })
        .limit(200)
      if (assign.system_id) q = q.eq('asset_id', assign.system_id)
      const { data: events, error: evErr } = await q
      if (evErr) throw new Error(evErr.message)
      const fresh = (
        (events as { id: string; outcome?: string; created_at: string; guardrail_hits?: unknown }[]) || []
      ).filter((e) => {
        if (already.has(e.id)) return false
        const o = String(e.outcome || '')
        return (
          o.includes('block') ||
          o.includes('flag') ||
          o.includes('redact') ||
          (Array.isArray(e.guardrail_hits) && e.guardrail_hits.length > 0)
        )
      })
      if (fresh.length === 0) {
        pushToast('Up to date. No new blocked or flagged requests.')
        return
      }
      const batch = fresh.slice(0, 40)
      const ids = batch.map((e) => e.id)
      const { error: iErr } = await sb.from('governance_incidents').insert({
        org_id: orgId,
        system_id: assign.system_id || null,
        title: `Gateway review: ${assetLabel}`,
        status: 'open',
        severity: 'medium',
        summary: `Opened from ${ids.length} blocked or flagged request(s) not already on an incident.`,
        owner_id: userId,
        gateway_event_ids: ids,
        created_by: userId,
      })
      if (iErr) throw new Error(iErr.message)
      const more = fresh.length - ids.length
      pushToast(
        more > 0
          ? `Opened ${ids.length} new requests. More remain.`
          : `Opened ${ids.length} new blocked or flagged request${ids.length === 1 ? '' : 's'}.`,
      )
      await loadC10AutoState(assign.system_id, assign.id, assign.assigned_to)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open incident.')
    } finally {
      setBusy('')
    }
  }

  async function openLinkedRequest(eventId: string) {
    if (!orgId || !eventId) return
    setError('')
    const { data, error: evErr } = await sb
      .from('gateway_request_events')
      .select(GATEWAY_EVENT_COLUMNS)
      .eq('id', eventId)
      .eq('org_id', orgId)
      .maybeSingle()
    if (evErr || !data) {
      pushToast(evErr?.message || 'Could not open that request.')
      return
    }
    if (!c10GatewaySettings) {
      const settings = await loadGatewaySettings(orgId)
      setC10GatewaySettings(settings)
    }
    setC10Request(data as GatewayEvent)
  }

  async function markIncidentNotified(incidentId: string) {
    if (!assign || !canWrite || busy) return
    setBusy(`incident-notify:${incidentId}`)
    setError('')
    try {
      const { error: uErr } = await sb
        .from('governance_incidents')
        .update({
          status: 'notified',
          notified_at: new Date().toISOString(),
        })
        .eq('id', incidentId)
      if (uErr) throw new Error(uErr.message)
      pushToast('Incident marked notified.')
      await loadC10AutoState(assign.system_id, assign.id, assign.assigned_to)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not mark notified.')
    } finally {
      setBusy('')
    }
  }

  async function markIncidentClosed(incidentId: string) {
    if (!assign || !canWrite || busy) return
    setBusy(`incident-close:${incidentId}`)
    setError('')
    try {
      const { error: uErr } = await sb
        .from('governance_incidents')
        .update({
          status: 'closed',
          closed_at: new Date().toISOString(),
        })
        .eq('id', incidentId)
      if (uErr) throw new Error(uErr.message)
      pushToast('Incident closed.')
      await loadC10AutoState(assign.system_id, assign.id, assign.assigned_to)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not close incident.')
    } finally {
      setBusy('')
    }
  }

  async function viewEvidence(filePath: string) {
    const { data, error: urlErr } = await sb.storage
      .from('governance-reports')
      .createSignedUrl(filePath, 3600)
    if (urlErr || !data?.signedUrl) {
      pushToast(urlErr?.message || 'Could not open that file.')
      return
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  async function submitSupport() {
    if (!assign || !orgId || !userId || !assign.control_id) return
    const msg = supportMsg.trim()
    if (!msg) {
      setError('Describe what you need help with.')
      return
    }
    setBusy('support')
    setError('')
    pushToast('')
    const { error: err } = await sb.from('support_requests').insert({
      control_assignment_id: assign.id,
      control_id: assign.control_id,
      org_id: orgId,
      system_id: assign.system_id || null,
      client_message: msg,
      requested_by: userId,
    })
    if (err) {
      setBusy('')
      setError(err.message)
      return
    }
    await writeAuditLog({
      orgId,
      userId,
      action: 'support_requested',
      entityType: 'governance_control',
      entityId: assign.system_id || assign.control_id,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        control: ctrl?.title,
      },
    })
    setSupportMsg('')
    await loadSupport(assign.id)
    setBusy('')
    pushToast('Expert help requested.')
  }

  const c10Reviews = useMemo(
    () => dedupeC10Incidents(c10Auto?.incidents || []),
    [c10Auto],
  )
  const c10Requests = useMemo(() => {
    const seen = new Set<string>()
    const rows: C10LinkedEvent[] = []
    for (const inc of c10Reviews) {
      for (const ev of inc.linkedEvents) {
        if (seen.has(ev.id)) continue
        seen.add(ev.id)
        rows.push(ev)
      }
    }
    rows.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
    return rows
  }, [c10Reviews])
  const c10StatusOptions = useMemo(() => {
    const labels = new Map<string, string>()
    for (const row of c10Requests) {
      if (!labels.has(row.outcome)) labels.set(row.outcome, gatewayOutcomeLabel(row.outcome))
    }
    return [...labels.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [c10Requests])
  const c10VisibleRequests = useMemo(
    () =>
      c10StatusFilter === 'all'
        ? c10Requests
        : c10Requests.filter((row) => row.outcome === c10StatusFilter),
    [c10Requests, c10StatusFilter],
  )
  const c10RequestColumns = useMemo(
    () => [
      c10RequestCol.accessor((row) => row.guardrailSummary || row.model || 'Request', {
        id: 'finding',
        header: 'Request',
        meta: { flex: true },
        cell: ({ row }) => {
          const finding = row.original.guardrailSummary || row.original.model || 'Request'
          const model = row.original.guardrailSummary ? row.original.model : null
          return (
            <div className={styles.incidentFinding}>
              <span className={styles.evidenceName}>{finding}</span>
              {model ? <span className={styles.reviewMeta}>{model}</span> : null}
            </div>
          )
        },
      }),
      c10RequestCol.accessor('created_at', {
        header: 'When',
        size: 168,
        cell: ({ getValue }) => (
          <span className={styles.reviewWhen}>{new Date(getValue()).toLocaleString()}</span>
        ),
      }),
      c10RequestCol.accessor('outcome', {
        header: 'Status',
        size: 188,
        meta: {
          filter: {
            label: 'Filter by Status',
            value: c10StatusFilter,
            options: [
              { value: 'all', label: 'All' },
              ...c10StatusOptions.map(([value, label]) => ({
                value,
                label,
                badge: (
                  <StatusLabel badge tone={gatewayOutcomeTone(value)}>
                    {label}
                  </StatusLabel>
                ),
              })),
            ],
            onChange: setC10StatusFilter,
          },
        },
        cell: ({ getValue }) => {
          const outcome = getValue()
          return (
            <StatusLabel badge tone={gatewayOutcomeTone(outcome)}>
              {gatewayOutcomeLabel(outcome)}
            </StatusLabel>
          )
        },
      }),
    ],
    [c10StatusFilter, c10StatusOptions],
  )

  if (!orgId) {
    return (
      <PageFrame>
        <PageHeader title="Control" description="Organisation context required." />
        <EmptyState title="No organisation" body="Join or create an organisation to manage controls." />
      </PageFrame>
    )
  }

  if (loading) {
    return (
      <PageFrame>
        <PageHeader title="Control" description="Loading assignment" />
        <BrandLoader fill label="Loading control" />
      </PageFrame>
    )
  }

  if (!assign) {
    return (
      <PageFrame>
        <PageHeader
          title="Control"
          description="Assignment not found."
          actions={
            <Link to={backTo}>
              <Button variant="ghost">{backLabel}</Button>
            </Link>
          }
        />
        {error ? <Notice tone="risk" title="Error">{error}</Notice> : null}
        <EmptyState title="Assignment not found" body="It may have been removed, or you may not have access." />
      </PageFrame>
    )
  }

  return (
    <PageFrame railItems={controlDetailRail(asControlNumber(ctrl?.control_number))}>
      <div className={styles.pageHeader}>
      <PageHeader
        title={title}
        description={
          <div className={styles.pageMeta}>
            <StatusLabel badge tone={toneForCtrlRenewalOrStatus(assign.status, assign.due_date)}>
              {labelCtrlRenewalOrStatus(assign.status, assign.due_date)}
            </StatusLabel>
            <span className={styles.pageMetaAsset}>{assetLabel}</span>
          </div>
        }
        actions={
          <Link to={backTo}>
            <Button variant="ghost">{backLabel}</Button>
          </Link>
        }
      />
      </div>

      {error ? <Notice tone="risk" title="Error">{error}</Notice> : null}
      {!canWrite ? <Notice tone="quiet">View only. Your role cannot update this control.</Notice> : null}

      <div className={styles.page}>
        <Section id="overview" className={styles.block}>
          <div className={styles.grid}>
            <div className={styles.fieldWide}>
              <div className={styles.label}>Description</div>
              <div className={styles.value}>
                {controlClientCopy(ctrl?.control_number)?.description ||
                  ctrl?.description ||
                  assign.notes ||
                  'No description provided.'}
              </div>
            </div>
            {controlClientCopy(ctrl?.control_number)?.purpose || ctrl?.purpose ? (
              <div className={styles.fieldWide}>
                <div className={styles.label}>Purpose</div>
                <div className={styles.value}>
                  {controlClientCopy(ctrl?.control_number)?.purpose || ctrl?.purpose}
                </div>
              </div>
            ) : null}
            <div className={styles.field}>
              <div className={styles.label}>Asset</div>
              <div className={styles.value}>{assetLabel}</div>
            </div>
            <div className={styles.field}>
              <div className={styles.label}>Type</div>
              <div className={styles.value}>{titleCase(ctrl?.control_type) || 'Not set'}</div>
            </div>
            <div className={styles.field}>
              <div className={styles.label}>Pillar</div>
              <div className={styles.value}>{titleCase(ctrl?.pillar) || 'Not set'}</div>
            </div>
            <div className={styles.field}>
              <div className={styles.label}>Priority</div>
              <div className={styles.value}>{titleCase(assign.priority) || 'Medium'}</div>
            </div>
            {Number(ctrl?.control_number) === 1 && c1Policy ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c1Policy.publishedId ? 'ok' : 'warn'}>
                    {c1Policy.publishedId ? 'Policy linked' : 'Policy needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={c1Policy.signerName ? 'ok' : c1Policy.publishedId ? 'warn' : 'neutral'}>
                    {c1Policy.signerName
                      ? `Signed by ${c1Policy.signerName}`
                      : c1Policy.publishedId
                        ? 'Awaiting signature'
                        : 'Approval pending'}
                  </StatusLabel>
                  <StatusLabel badge tone={c4Satisfied ? 'ok' : 'warn'}>
                    {c4Satisfied
                      ? c4AssetLabel
                        ? `Classification complete, ${c4AssetLabel}`
                        : 'Classification complete'
                      : 'Classification open'}
                  </StatusLabel>
                  <StatusLabel badge tone={taskPct === 100 ? 'ok' : 'neutral'}>
                    Tasks {doneCount}/{tasks.length || 4}
                  </StatusLabel>
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 4 && c4Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c4Auto.systemPurpose ? 'ok' : 'warn'}>
                    {c4Auto.systemPurpose ? `Purpose, ${c4Auto.systemPurpose}` : 'Purpose needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={c4Auto.riskTierSelect ? 'ok' : 'warn'}>
                    {c4Auto.euTierLabel
                      ? `EU tier ${c4Auto.euTierLabel}, ${c4Auto.riskTierSelect}`
                      : 'Risk tier needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={c4Auto.riskImpact ? 'ok' : 'warn'}>
                    {c4Auto.riskImpact ? 'Impact from assessment' : 'Impact needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={taskPct === 100 ? 'ok' : 'neutral'}>
                    Tasks {doneCount}/{tasks.length || 3}
                  </StatusLabel>
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 2 && c2Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c2Auto.registerReady ? 'ok' : 'warn'}>
                    {c2Auto.registerReady
                      ? `Registry, ${c2Auto.assetCount} asset${c2Auto.assetCount === 1 ? '' : 's'}`
                      : 'Registry empty'}
                  </StatusLabel>
                  <StatusLabel badge tone={c2Auto.criteriaReady ? 'ok' : 'warn'}>
                    {c2Auto.criteriaReady ? 'Inventory criteria ready' : 'Criteria pending'}
                  </StatusLabel>
                  <StatusLabel badge tone={c2Auto.ownershipReady ? 'ok' : 'warn'}>
                    {c2Auto.ownershipReady
                      ? 'Owners assigned'
                      : c2Auto.ownershipGaps
                        ? `${c2Auto.ownershipGaps} missing owners`
                        : 'Owners needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={responses.task_4 ? 'ok' : 'neutral'}>
                    {responses.task_4 ? `Review, ${responses.task_4}` : 'Review cadence manual'}
                  </StatusLabel>
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 3 && c3Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c3Auto.vendorName ? 'ok' : 'warn'}>
                    {c3Auto.vendorName ? `Vendor, ${c3Auto.vendorName}` : 'Vendor needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={c3Auto.riskReviewReady ? 'ok' : 'warn'}>
                    {c3Auto.pack?.riskReviewNotApplicable
                      ? 'External risk N/A'
                      : c3Auto.riskReviewReady
                        ? 'Trust pack ready'
                        : 'No vendor trust pack'}
                  </StatusLabel>
                  <StatusLabel badge tone={responses.task_3 === 'done' ? 'ok' : 'warn'}>
                    {c3Auto.contractsNotApplicable
                      ? responses.task_3 === 'done'
                        ? 'Contracts N/A'
                        : 'Contracts N/A pending'
                      : responses.task_3 === 'done'
                        ? 'Contracts confirmed'
                        : 'Contracts manual'}
                  </StatusLabel>
                  <StatusLabel badge tone={c3Auto.monitoringFrequency ? 'ok' : 'neutral'}>
                    {c3Auto.monitoringFrequency ? 'Cadence suggested' : 'Cadence open'}
                  </StatusLabel>
                </div>
                {c3Auto.pack?.links?.length ? (
                  <div className={styles.progressActions}>
                    {c3Auto.pack.links.slice(0, 6).map((l) => (
                      <a
                        key={l.url}
                        className={styles.policyLinkedAnchor}
                        href={l.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {l.label}
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 5 && c5Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c5Auto.responsibleOwner ? 'ok' : 'warn'}>
                    {c5Auto.responsibleOwner
                      ? `Overseer, ${c5Auto.responsibleOwner}`
                      : 'Overseer needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={c5Auto.overrideMechanism ? 'ok' : 'warn'}>
                    Pause / override ready
                  </StatusLabel>
                  <StatusLabel badge tone={c5Auto.toolGateActive ? 'ok' : 'warn'}>
                    {c5Auto.toolGateActive ? 'Tool gate on' : 'Tool gate off'}
                  </StatusLabel>
                  <StatusLabel badge tone={taskPct === 100 ? 'ok' : 'neutral'}>
                    Tasks {doneCount}/{tasks.length || 4}
                  </StatusLabel>
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 7 && c7Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c7Auto.dlpActive ? 'ok' : 'warn'}>
                    {c7Auto.dlpActive ? 'DLP on' : 'DLP off'}
                  </StatusLabel>
                  <StatusLabel badge tone={c7Auto.regionLockActive ? 'ok' : 'warn'}>
                    {c7Auto.regionLockActive ? 'Region lock on' : 'Region lock off'}
                  </StatusLabel>
                  <StatusLabel
                    badge
                    tone={
                      c7Auto.testStatus === 'pass'
                        ? 'ok'
                        : c7Auto.testStatus === 'fail'
                          ? 'risk'
                          : c7Auto.testStatus === 'inconclusive'
                            ? 'warn'
                            : 'neutral'
                    }
                  >
                    {c7Auto.testStatus === 'pass'
                      ? 'Test passing'
                      : c7Auto.testStatus === 'fail'
                        ? 'Test failing'
                        : c7Auto.testStatus === 'inconclusive'
                          ? c7Auto.isDemo
                            ? 'Test, learning only'
                            : 'Test inconclusive'
                          : 'Test not run'}
                  </StatusLabel>
                  <StatusLabel
                    badge
                    tone={
                      c7Auto.personalData == null ? 'warn' : c7Auto.personalData ? 'ok' : 'neutral'
                    }
                  >
                    {c7Auto.personalData === true
                      ? 'Personal data'
                      : c7Auto.personalData === false
                        ? 'No personal data'
                        : 'Scoping unset'}
                  </StatusLabel>
                  <StatusLabel
                    badge
                    tone={
                      c7Auto.personalData === false
                        ? 'neutral'
                        : c7Auto.dpiaDated
                          ? 'ok'
                          : c7Auto.personalData === true
                            ? 'warn'
                            : 'neutral'
                    }
                  >
                    {c7Auto.personalData === false
                      ? 'DPIA not indicated'
                      : c7Auto.dpiaDated
                        ? 'DPIA dated'
                        : c7Auto.personalData === true
                          ? 'DPIA needed'
                          : 'DPIA after scoping'}
                  </StatusLabel>
                </div>
                <div className={styles.progressActions}>
                  <Link to="/gateway?tab=guardrails" className={styles.policyLinkedAnchor}>
                    Open Guardrails
                  </Link>
                  {c7Auto.assetId ? (
                    <>
                      <Link
                        to={`/registry/${c7Auto.assetId}`}
                        className={styles.policyLinkedAnchor}
                      >
                        Open Obligation records
                      </Link>
                      <Link
                        to={`/registry/${c7Auto.assetId}?tab=connection`}
                        className={styles.policyLinkedAnchor}
                      >
                        Open asset Connection
                      </Link>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 8 && c8Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c8Auto.metricsReady ? 'ok' : 'warn'}>
                    {c8Auto.metricsReady ? 'Gateway on' : 'Gateway off'}
                  </StatusLabel>
                  <StatusLabel badge
                    tone={
                      c8Auto.testStatus === 'pass'
                        ? 'ok'
                        : c8Auto.testStatus === 'fail'
                          ? 'risk'
                          : c8Auto.testStatus === 'inconclusive'
                            ? 'warn'
                            : 'neutral'
                    }
                  >
                    {c8Auto.testStatus === 'pass'
                      ? 'Test passing'
                      : c8Auto.testStatus === 'fail'
                        ? 'Test failing'
                        : c8Auto.testStatus === 'inconclusive'
                          ? c8Auto.isDemo
                            ? 'Test, learning only'
                            : 'Test inconclusive'
                          : 'Test not run'}
                  </StatusLabel>
                  <StatusLabel badge tone={responses.task_3 ? 'ok' : 'neutral'}>
                    {responses.task_3 ? `Review, ${responses.task_3}` : 'Review schedule open'}
                  </StatusLabel>
                  <StatusLabel badge tone={taskPct === 100 ? 'ok' : 'neutral'}>
                    Tasks {doneCount}/{tasks.length || 3}
                  </StatusLabel>
                </div>
                <div className={styles.progressActions}>
                  <Link to="/gateway" className={styles.policyLinkedAnchor}>
                    Open Monitoring
                  </Link>
                  <Link to="/gateway?tab=spend" className={styles.policyLinkedAnchor}>
                    Spend reconciliation
                  </Link>
                  {c8Auto.assetId ? (
                    <Link
                      to={`/registry/${c8Auto.assetId}?tab=connection`}
                      className={styles.policyLinkedAnchor}
                    >
                      Open asset Connection
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 6 && c6Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c6Auto.customerFacing == null ? 'warn' : 'ok'}>
                    {c6Auto.customerFacing === true
                      ? 'Customer-facing'
                      : c6Auto.customerFacing === false
                        ? 'Not customer-facing'
                        : 'Scoping unset'}
                  </StatusLabel>
                  <StatusLabel badge tone={c6Auto.disclosureReady ? 'ok' : 'warn'}>
                    {c6Auto.disclosureReady ? 'Disclosure text on asset' : 'Disclosure text needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={c6Auto.labellingNotes ? 'ok' : 'neutral'}>
                    {c6Auto.labellingNotes ? 'Labelling notes set' : 'Labelling optional'}
                  </StatusLabel>
                  <StatusLabel badge tone={taskPct === 100 ? 'ok' : 'neutral'}>
                    Tasks {doneCount}/{tasks.length || 3}
                  </StatusLabel>
                </div>
                {c6Auto.assetId ? (
                  <div className={styles.progressActions}>
                    <Link to={`/registry/${c6Auto.assetId}`} className={styles.policyLinkedAnchor}>
                      Open Obligation records
                    </Link>
                  </div>
                ) : null}
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 9 && c9Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c9Auto.injectionActive ? 'ok' : 'warn'}>
                    {c9Auto.injectionActive ? 'Prompt injection on' : 'Prompt injection off'}
                  </StatusLabel>
                  <StatusLabel badge tone={c9Auto.toolGateActive ? 'ok' : 'warn'}>
                    {c9Auto.toolGateActive ? 'Tool gate on' : 'Tool gate off'}
                  </StatusLabel>
                  {(() => {
                    const kind = evalFreshnessKind(c9Auto.latestRun, { isDemo: c9Auto.isDemo })
                    return (
                      <StatusLabel badge tone={evalFreshnessTone(kind)}>
                        {evalFreshnessLabel(kind)}
                      </StatusLabel>
                    )
                  })()}
                  <StatusLabel badge tone={taskPct === 100 ? 'ok' : 'neutral'}>
                    Tasks {doneCount}/{tasks.length || 3}
                  </StatusLabel>
                </div>

                <div className={styles.c9Art15}>
                  <div className={styles.label}>Article 15 coverage</div>
                  <div className={styles.c9Art15Grid}>
                    {art15LimbsFromRun(c9Auto.latestRun, {
                      isDemo: c9Auto.isDemo,
                      accuracyHint: {
                        status: c9Auto.c8TestStatus,
                        assignmentId: c9Auto.c8AssignmentId,
                      },
                    }).map((limb) => (
                      <div key={limb.kind} className={styles.c9Art15Limb}>
                        <div className={styles.c9Art15LimbName}>
                          <span className={styles.c9Art15LimbLabel}>{limb.label}</span>
                          <span className={styles.workSub}>
                            {limb.kind === 'accuracy' ? 'Not a model benchmark' : 'Security suite'}
                          </span>
                        </div>
                        <StatusLabel
                          badge
                          tone={
                            limb.kind === 'accuracy'
                              ? c9Auto.c8TestStatus === 'fail'
                                ? 'risk'
                                : c9Auto.c8TestStatus === 'pass'
                                  ? 'ok'
                                  : c9Auto.c8TestStatus === 'inconclusive'
                                    ? 'warn'
                                    : 'neutral'
                              : limb.tone
                          }
                        >
                          {limb.kind === 'accuracy'
                            ? c9Auto.c8TestStatus === 'pass'
                              ? 'Monitoring on'
                              : c9Auto.c8TestStatus === 'fail'
                                ? 'Monitoring failing'
                                : c9Auto.c8TestStatus === 'inconclusive'
                                  ? 'Monitoring open'
                                  : 'Not held'
                            : limb.tone === 'ok'
                              ? 'On track'
                              : limb.tone === 'risk'
                                ? 'Needs work'
                                : limb.tone === 'warn'
                                  ? 'Attention'
                                  : c9Auto.isDemo
                                    ? 'Learning'
                                    : 'Open'}
                        </StatusLabel>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 10 && c10Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel
                    badge
                    tone={
                      c10Auto.openCount > 0 ? 'warn' : c10Auto.incidents.length > 0 ? 'ok' : 'neutral'
                    }
                  >
                    {c10Auto.openCount > 0
                      ? `${c10Auto.openCount} open incident${c10Auto.openCount === 1 ? '' : 's'}`
                      : c10Auto.incidents.length > 0
                        ? 'No open incidents'
                        : 'None recorded'}
                  </StatusLabel>
                  <StatusLabel badge tone={c10Auto.linkedEventCount > 0 ? 'ok' : 'neutral'}>
                    {c10Auto.linkedEventCount > 0
                      ? `${c10Auto.linkedEventCount} linked event${c10Auto.linkedEventCount === 1 ? '' : 's'}`
                      : 'No linked events'}
                  </StatusLabel>
                  <StatusLabel badge tone={responses.task_4 ? 'ok' : 'neutral'}>
                    {responses.task_4 ? `Target, ${responses.task_4}` : 'Response target open'}
                  </StatusLabel>
                  <StatusLabel badge tone={c10Auto.hasAttestation ? 'ok' : 'neutral'}>
                    {c10Auto.hasAttestation ? 'Attestation filed' : 'Attestation open'}
                  </StatusLabel>
                </div>
                <div className={styles.progressActions}>
                  <Link to="/gateway" className={styles.policyLinkedAnchor}>
                    Open Monitoring
                  </Link>
                  <Link to="/gateway?tab=guardrails" className={styles.policyLinkedAnchor}>
                    Pause agent
                  </Link>
                  {c10Auto.assetId ? (
                    <Link
                      to={`/registry/${c10Auto.assetId}?tab=connection`}
                      className={styles.policyLinkedAnchor}
                    >
                      Open asset Connection
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 11 && c11Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c11Auto.descriptionOnFile ? 'ok' : 'warn'}>
                    {c11Auto.descriptionOnFile ? 'Description on file' : 'Description open'}
                  </StatusLabel>
                  <StatusLabel badge tone={c11Auto.instructionsOnFile ? 'ok' : 'warn'}>
                    {c11Auto.instructionsOnFile ? 'Instructions on file' : 'Instructions needed'}
                  </StatusLabel>
                  <StatusLabel badge tone={c11Auto.hasAttestation ? 'ok' : 'neutral'}>
                    {c11Auto.hasAttestation ? 'Attestation filed' : 'Attestation open'}
                  </StatusLabel>
                </div>
                {c11Auto.assetId ? (
                  <div className={styles.progressActions}>
                    <Link to={`/registry/${c11Auto.assetId}`} className={styles.policyLinkedAnchor}>
                      Open asset
                    </Link>
                    <Link to="/reports" className={styles.policyLinkedAnchor}>
                      Open Reports
                    </Link>
                  </div>
                ) : null}
              </div>
            ) : null}
            {Number(ctrl?.control_number) === 12 && c12Auto ? (
              <div className={styles.progressBlock}>
                <div className={styles.label}>Progress</div>
                <div className={styles.c1Strip}>
                  <StatusLabel badge tone={c12Auto.requestOnFile ? 'ok' : 'neutral'}>
                    {c12Auto.requestOnFile ? 'Request log on' : 'No requests yet'}
                  </StatusLabel>
                  <StatusLabel badge tone={c12Auto.retentionMeets ? 'ok' : 'warn'}>
                    {c12Auto.retentionMeets
                      ? `${c12Auto.eventDays} days kept`
                      : `${c12Auto.eventDays} days, under six months`}
                  </StatusLabel>
                  <StatusLabel badge tone={c12Auto.captureContent ? 'warn' : 'neutral'}>
                    {c12Auto.captureContent ? 'Capture on' : 'Capture off'}
                  </StatusLabel>
                  <StatusLabel badge tone={c12Auto.hasAttestation ? 'ok' : 'neutral'}>
                    {c12Auto.hasAttestation ? 'Attestation filed' : 'Attestation open'}
                  </StatusLabel>
                </div>
                <div className={styles.progressActions}>
                  <Link to="/gateway" className={styles.policyLinkedAnchor}>
                    Open Monitoring
                  </Link>
                  <Link to="/monitoring" className={styles.policyLinkedAnchor}>
                    Open Audit trail
                  </Link>
                </div>
              </div>
            ) : null}

          </div>
        </Section>

        <Section id="assignment" className={styles.block}>
          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Assignment</h2>
              {assignDirty ? <StatusLabel badge tone="warn">Unsaved changes</StatusLabel> : null}
            </div>
            {!assign.system_id && ctrl?.is_org_level !== true ? (
              <div className={styles.policyGap}>
                <p className={styles.policyGapTitle}>Link to an AI asset</p>
                <p className={styles.policyGapBody}>
                  This control was adopted without an asset. Vendor and system controls need a registry asset
                  (for example the one with Anthropic connected). Linking keeps your existing task progress.
                </p>
                {linkAssets.length === 0 ? (
                  <p className={styles.saveNote}>No AI assets in the registry yet. Register an asset first.</p>
                ) : (
                  <div className={styles.assignGrid}>
                    <div className={styles.fieldControl}>
                      <span>AI asset</span>
                      <SelectMenu
                        aria-label="Link to AI asset"
                        value={linkAssetId}
                        placeholder="Select asset"
                        disabled={!canWrite || busy === 'link-asset'}
                        onChange={setLinkAssetId}
                        options={linkAssets.map((a) => ({ value: a.id, label: a.name }))}
                      />
                    </div>
                  </div>
                )}
                <div className={styles.policyGapActions}>
                  <Button
                    size="sm"
                    pending={busy === 'link-asset'}
                    disabled={!canWrite || !linkAssetId || linkAssets.length === 0}
                    onClick={() => void linkAssignmentToAsset()}
                  >
                    Link to asset
                  </Button>
                </div>
              </div>
            ) : null}
            <div className={styles.assignGrid}>
              <div className={styles.fieldControl}>
                <span>Assigned to</span>
                <SelectMenu
                  aria-label="Assigned to"
                  value={assignedTo}
                  placeholder="Unassigned"
                  disabled={!canWrite || assignSaving}
                  onChange={setAssignedTo}
                  options={assigneeOptions}
                />
              </div>
              <div className={styles.fieldControl}>
                <span>Due date</span>
                <DateField
                  aria-label="Due date"
                  value={dueDate}
                  disabled={!canWrite || assignSaving}
                  onChange={setDueDate}
                  placeholder="Select date"
                />
              </div>
              <div className={styles.fieldControl}>
                <span>Priority</span>
                <SelectMenu
                  aria-label="Priority"
                  value={priority}
                  disabled={!canWrite || assignSaving}
                  onChange={setPriority}
                  options={[
                    { value: 'low', label: 'Low' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                    { value: 'critical', label: 'Critical' },
                  ]}
                />
              </div>
            </div>
            {canWrite && assignSuggestNote ? <p className={styles.saveNote}>{assignSuggestNote}</p> : null}
            {assignInfo && !assigneeDraftChanged ? <p className={styles.saveNote}>{assignInfo}</p> : null}
            {assigneeDraftChanged && assignedTo && assignedTo !== userId ? (
              <p className={styles.saveNote}>
                {members.find((m) => m.id === assignedTo)?.name || 'They'} will be emailed when you save.
              </p>
            ) : null}
            <div className={styles.actions}>
              <Button
                variant="ghost"
                disabled={!canWrite || !assignDirty || assignSaving}
                onClick={cancelAssignmentEdits}
              >
                Cancel
              </Button>
              <Button
                pending={assignSaving}
                disabled={!canWrite || !assignDirty}
                onClick={() => void saveAssignmentFields()}
              >
                Save assignment
              </Button>
              {assignStatus ? (
                <span
                  className={
                    assignStatus.startsWith('Error')
                      ? `${styles.saveNote} ${styles.saveNoteErr}`
                      : `${styles.saveNote} ${styles.saveNoteOk}`
                  }
                  aria-live="polite"
                >
                  {assignStatus}
                </span>
              ) : null}
            </div>
          </div>
        </Section>

        <Section id="tasks" className={styles.block}>
          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Tasks</h2>
              {responsesDirty ? <StatusLabel badge tone="warn">Unsaved changes</StatusLabel> : null}
            </div>

            {tasks.length > 0 ? (
              <div className={styles.progress}>
                <div className={styles.progressRow}>
                  <span className={styles.pct}>{taskPct}%</span>
                  <span className={styles.progressNote}>
                    {doneCount} of {tasks.length} tasks complete
                  </span>
                  {!complete && taskPct === 100 ? (
                    <span className={styles.flag}>Ready to mark as implemented</span>
                  ) : null}
                </div>
                <ProgressMeter value={taskPct} bare size="sm" />
              </div>
            ) : (
              <p className={styles.empty}>No structured tasks for this control.</p>
            )}

            {tasks.length > 0 ? (
              <div className={styles.taskList}>
                {tasks.map((t) => {
                  const key = `task_${t.task_number}`
                  const val = responses[key] || ''
                  const isC1 = Number(ctrl?.control_number) === 1
                  const isC2 = Number(ctrl?.control_number) === 2
                  const isC3 = Number(ctrl?.control_number) === 3
                  const isC4 = Number(ctrl?.control_number) === 4
                  const isC5 = Number(ctrl?.control_number) === 5
                  const isC6 = Number(ctrl?.control_number) === 6
                  const isC7 = Number(ctrl?.control_number) === 7
                  const isC9 = Number(ctrl?.control_number) === 9
                  const isC10 = Number(ctrl?.control_number) === 10
                  const isC8 = Number(ctrl?.control_number) === 8
                  const isC12 = Number(ctrl?.control_number) === 12
                  const c12Note =
                    isC12 && t.task_number === 2
                      ? c12RetentionNote(val, c12Auto?.eventDays ?? 400)
                      : null
                  const taskDescription =
                    controlClientCopy(ctrl?.control_number)?.taskDescriptions?.[t.task_number] ||
                    t.description
                  const t1Auto = isC1 && t.task_number === 1 && Boolean(c1Policy?.publishedId)
                  const t4Locked = isC1 && t.task_number === 4 && Boolean(c1Policy?.signerName)
                  const c2T1Auto = isC2 && t.task_number === 1 && Boolean(c2Auto?.registerReady)
                  const c2T2Auto = isC2 && t.task_number === 2 && Boolean(c2Auto?.criteriaReady)
                  const c2T3Auto = isC2 && t.task_number === 3 && Boolean(c2Auto?.ownershipReady)
                  const c3T2Auto = isC3 && t.task_number === 2 && Boolean(c3Auto?.riskReviewReady)
                  const c3T3Auto = isC3 && t.task_number === 3 && Boolean(c3Auto?.contractsNotApplicable)
                  const c4T2Locked = isC4 && t.task_number === 2 && Boolean(c4Auto?.riskTierSelect)
                  const c4T3Locked = isC4 && t.task_number === 3 && Boolean(c4Auto?.riskImpact)
                  const c5T3Locked = isC5 && t.task_number === 3 && Boolean(c5Auto?.overrideMechanism)
                  const c5T4Locked = isC5 && t.task_number === 4 && Boolean(c5Auto?.oversightMonitoring)
                  const c6T1Locked = isC6 && t.task_number === 1 && Boolean(c6Auto?.disclosureSelect)
                  const c10T4Locked =
                    isC10 &&
                    t.task_number === 4 &&
                    Boolean(String((assign?.task_responses as Record<string, string> | null)?.task_4 || '').trim())
                  const refMeta = taskReferenceMeta(asControlNumber(ctrl?.control_number), t.task_number)
                  const refKey = `task_${t.task_number}_reference_url`
                  const refUrl = responses[refKey] || ''
                  const c4FieldLocked = (field: string) => {
                    if (!isC4 || t.task_number !== 1 || !c4Auto) return false
                    if (field === 'System Purpose') return Boolean(c4Auto.systemPurpose)
                    if (field === 'Decision Type') return Boolean(c4Auto.decisionType)
                    if (field === 'Operational Context') return Boolean(c4Auto.operationalContext)
                    return false
                  }
                  const c3FieldLocked = (field: string) => {
                    if (!isC3 || !c3Auto) return false
                    if (t.task_number === 1) {
                      if (field === 'Vendor Name') return Boolean(c3Auto.vendorName)
                      if (field === 'Service Provided') return Boolean(c3Auto.serviceProvided)
                      if (field === 'AI Capability') return Boolean(c3Auto.aiCapability)
                    }
                    return false
                  }
                  const c5FieldLocked = (field: string) => {
                    if (!isC5 || t.task_number !== 1 || !c5Auto) return false
                    if (field === 'Reviewer Role') return Boolean(c5Auto.reviewerRole)
                    if (field === 'Department') return Boolean(c5Auto.department)
                    // Responsible Owner uses a member menu; keep editable.
                    return false
                  }
                  const c7FieldLocked = (field: string) => {
                    if (!isC7 || !c7Auto) return false
                    if (t.task_number === 1) {
                      if (field === 'Data Controller') return Boolean(c7Auto.dataController)
                      if (field === 'Operational Data Source') return Boolean(c7Auto.operationalDataSource)
                      // Training Data Source stays manual.
                    }
                    if (t.task_number === 4) {
                      if (field === 'Retention Period') return Boolean(c7Auto.retentionPeriod)
                      if (field === 'Deletion Process') return Boolean(c7Auto.deletionProcess)
                      if (field === 'Archive Method') return Boolean(c7Auto.archiveMethod)
                    }
                    return false
                  }
                  const c9FieldLocked = (field: string) => {
                    if (!isC9 || t.task_number !== 3 || !c9Auto) return false
                    if (field === 'Model Version') return Boolean(c9Auto.modelVersion)
                    if (field === 'Deployment Date') return Boolean(c9Auto.deploymentDate)
                    if (field === 'Update History') return Boolean(c9Auto.updateHistory)
                    return false
                  }
                  const c10FieldLocked = (field: string) => {
                    if (!isC10 || t.task_number !== 2 || !c10Auto) return false
                    if (field === 'Responsible Team') return Boolean(c10Auto.responsibleOwner)
                    return false
                  }
                  return (
                    <div key={t.id} className={styles.task}>
                      <div className={styles.taskHead}>
                        <span className={styles.marker}>{t.task_number}</span>
                        <div>
                          <div className={styles.taskTitle}>{t.title}</div>
                          {taskDescription ? <div className={styles.taskDesc}>{taskDescription}</div> : null}
                        </div>
                      </div>
                      <div className={styles.taskBody}>
                        {t.task_type === 'checkbox' ? (
                          <>
                            <label className={styles.checkRow}>
                              <input
                                type="checkbox"
                                checked={val === 'done'}
                                disabled={!canWrite || t1Auto || c2T1Auto || c2T2Auto || c2T3Auto || c3T2Auto || c3T3Auto}
                                onChange={(e) => setTaskValue(t.task_number, e.target.checked ? 'done' : '')}
                              />
                              Mark as complete
                            </label>
                            {isC8 && t.task_number === 1 ? (
                              <p className={styles.taskAside}>
                                Gateway traffic does not define accuracy, false positives, or drift.
                              </p>
                            ) : null}
                          </>
                        ) : null}
                        {t.task_type === 'select' ? (
                          <div className={`${styles.fieldControl} ${styles.fieldControlNarrow}`}>
                            <span>Response</span>
                            <SelectMenu
                              aria-label={`Task ${t.task_number} response`}
                              value={normalizeTaskOption(val)}
                              placeholder="Select"
                              disabled={
                                !canWrite ||
                                c4T2Locked ||
                                c5T3Locked ||
                                c5T4Locked ||
                                c6T1Locked ||
                                c10T4Locked
                              }
                              onChange={(v) => setTaskValue(t.task_number, v)}
                              options={[
                                { value: '', label: 'Select' },
                                ...(t.options?.options || []).map((o) => {
                                  const label = normalizeTaskOption(o)
                                  return { value: label, label }
                                }),
                              ]}
                            />
                            {c12Note ? <p className={styles.taskAside}>{c12Note}</p> : null}
                            {isC9 && t.task_number === 2 && (c9Auto?.isDemo || c9Auto?.latestRun?.environment === 'simulated') ? (
                              <p className={styles.taskAside}>
                                A learning run does not complete robustness testing.
                              </p>
                            ) : null}
                            {isC9 &&
                            t.task_number === 1 &&
                            c9Auto?.latestRun?.partnerName &&
                            /penetration|adversarial/i.test(val) ? (
                              <p className={styles.taskAside}>
                                Lab result on file from {c9Auto.latestRun.partnerName}.
                              </p>
                            ) : null}
                            {isC7 && t.task_number === 3 ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className={styles.inlineAction}
                                onClick={() =>
                                  document
                                    .getElementById('evidence')
                                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                                }
                              >
                                Upload bias report
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                        {t.task_type === 'text' ? (
                          <label className={`${styles.fieldControl} ${styles.fieldControlWide}`}>
                            <span>Notes</span>
                            <textarea
                              rows={3}
                              value={val}
                              placeholder="Add notes or findings"
                              disabled={!canWrite || c4T3Locked}
                              onChange={(e) => setTaskValue(t.task_number, e.target.value)}
                            />
                          </label>
                        ) : null}
                        {t.task_type === 'fields' ? (
                          <div className={styles.fieldGroup}>
                            {(t.options?.fields || []).map((f) =>
                              isC5 && t.task_number === 1 && f === 'Responsible Owner' ? (
                                <div key={f} className={styles.fieldControl}>
                                  <span>{f}</span>
                                  <SelectMenu
                                    aria-label="Responsible owner"
                                    value={(() => {
                                      const ownerVal = responses[`${key}_${f}`] || ''
                                      const matched = members.find((m) => m.name === ownerVal)
                                      if (matched) return matched.id
                                      if (
                                        c5Auto?.responsibleOwnerId &&
                                        ownerVal === c5Auto.responsibleOwner
                                      ) {
                                        return c5Auto.responsibleOwnerId
                                      }
                                      return ownerVal
                                    })()}
                                    placeholder="Select organisation member"
                                    disabled={!canWrite}
                                    onChange={(v) => {
                                      if (!v) {
                                        setTaskValue(t.task_number, '', f)
                                        return
                                      }
                                      const m = members.find((x) => x.id === v)
                                      setTaskValue(t.task_number, m?.name || v, f)
                                    }}
                                    options={[
                                      { value: '', label: 'Select member' },
                                      ...members.map((m) => ({
                                        value: m.id,
                                        label: `${m.name}, ${MEMBER_ROLE_LABELS[m.role] || m.role}`,
                                      })),
                                      ...(() => {
                                        const ownerVal = responses[`${key}_${f}`] || ''
                                        if (
                                          ownerVal &&
                                          !members.some((m) => m.name === ownerVal) &&
                                          ownerVal !== c5Auto?.responsibleOwner
                                        ) {
                                          return [{ value: ownerVal, label: ownerVal }]
                                        }
                                        if (
                                          c5Auto?.responsibleOwnerId &&
                                          c5Auto.responsibleOwner &&
                                          !members.some((m) => m.id === c5Auto.responsibleOwnerId)
                                        ) {
                                          return [
                                            {
                                              value: c5Auto.responsibleOwnerId,
                                              label: c5Auto.responsibleOwner,
                                            },
                                          ]
                                        }
                                        return []
                                      })(),
                                    ]}
                                  />
                                </div>
                              ) : (
                                <label key={f} className={styles.fieldControl}>
                                  <span>{f}</span>
                                  <input
                                    type="text"
                                    value={responses[`${key}_${f}`] || ''}
                                    placeholder={fieldHint(f)}
                                    disabled={
                                      !canWrite ||
                                      t4Locked ||
                                      c4FieldLocked(f) ||
                                      c3FieldLocked(f) ||
                                      c5FieldLocked(f) ||
                                      c7FieldLocked(f) ||
                                      c9FieldLocked(f) ||
                                      c10FieldLocked(f)
                                    }
                                    onChange={(e) => setTaskValue(t.task_number, e.target.value, f)}
                                  />
                                </label>
                              ),
                            )}
                          </div>
                        ) : null}
                        {refMeta ? (
                          <div className={`${styles.fieldControl} ${styles.fieldControlWide}`}>
                            <span>{refMeta.label}</span>
                            <input
                              type="url"
                              inputMode="url"
                              value={refUrl}
                              placeholder={refMeta.hint}
                              disabled={!canWrite}
                              onChange={(e) =>
                                setResponses((prev) => ({
                                  ...prev,
                                  [refKey]: e.target.value,
                                }))
                              }
                              onBlur={() => {
                                const next = normalizeHttpUrl(refUrl)
                                if (next !== refUrl) {
                                  setResponses((prev) => ({ ...prev, [refKey]: next }))
                                }
                              }}
                            />
                            {refUrl.trim() ? (
                              <a
                                className={styles.policyLinkedAnchor}
                                href={normalizeHttpUrl(refUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Open link
                              </a>
                            ) : (
                              <span className={styles.taskDesc}>
                                Optional. Does not replace evidence; records where the process is published.
                              </span>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : null}

            <div className={styles.actions}>
              <Button
                variant={responsesDirty ? undefined : 'ghost'}
                pending={busy === 'save'}
                disabled={!canWrite || !responsesDirty}
                onClick={() => void saveProgress()}
              >
                Save progress
              </Button>
              {!complete && !exception && canWrite && canDecide ? (
                <Button variant="ghost" onClick={() => setExceptionOpen((v) => !v)}>
                  {exceptionOpen ? 'Cancel exception' : 'Record exception'}
                </Button>
              ) : null}
            </div>
            <p className={styles.workHint}>
              Implemented needs accepted evidence, a passing test, or a recorded exception.
            </p>
            {!complete && !exception && !canDecide ? (
              <p className={styles.workHint}>Only an organisation owner or admin can record an exception.</p>
            ) : null}

            {exception ? (
              <div className={styles.exceptionBox}>
                <div className={styles.workSub}>Recorded exception</div>
                <p className={styles.exceptionText}>{exception.reason}</p>
                <p className={styles.workHint}>
                  Approved by {exception.approver_name} on {new Date(exception.granted_at).toLocaleDateString('en-GB')}.
                  Shown on the dossier.
                </p>
                {canDecide ? (
                  <>
                    <div className={styles.actions}>
                      <Button variant="ghost" size="sm" onClick={() => setRevokeOpen((v) => !v)}>
                        {revokeOpen ? 'Cancel revoke' : 'Revoke exception'}
                      </Button>
                    </div>
                    {revokeOpen ? (
                      <>
                        <label className={styles.fieldControl}>
                          <span>Reason for revoking (at least 10 characters)</span>
                          <textarea rows={2} value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} />
                        </label>
                        {exceptionError ? <p className={styles.saveNoteErr}>{exceptionError}</p> : null}
                        <div className={styles.actions}>
                          <Button pending={busy === 'revoke'} onClick={() => void revokeException()}>
                            Revoke exception
                          </Button>
                        </div>
                      </>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}

            {!exception && exceptionOpen ? (
              <div className={styles.exceptionBox}>
                <div className={styles.workSub}>Record an exception</div>
                <p className={styles.workHint}>
                  Use this only when evidence cannot be provided yet. The reason and approver are kept in the audit log
                  and shown on the dossier until revoked.
                </p>
                <label className={styles.fieldControl}>
                  <span>Reason (at least 20 characters)</span>
                  <textarea
                    rows={3}
                    value={exceptionReason}
                    placeholder="Why this control is implemented without evidence yet, and when evidence is expected"
                    onChange={(e) => setExceptionReason(e.target.value)}
                  />
                </label>
                <label className={styles.fieldControl}>
                  <span>Approver name</span>
                  <input
                    type="text"
                    value={exceptionApprover}
                    placeholder="Name of the person who approved this"
                    onChange={(e) => setExceptionApprover(e.target.value)}
                  />
                </label>
                {exceptionError ? <p className={styles.saveNoteErr}>{exceptionError}</p> : null}
                <div className={styles.actions}>
                  <Button pending={busy === 'exception'} onClick={() => void grantException()}>
                    Record exception
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </Section>

        <Section
          id="evidence"
          className={`${styles.block} ${styles.evidenceSection}`}
        >
          {controlHasAutomatedTest(ctrl?.control_number) || testResults.length > 0 ? (
            <div className={styles.work}>
              {Number(ctrl?.control_number) === 9 && c9Auto ? (
                <div className={styles.c9Suite} aria-labelledby="security-suite-title">
                  <div className={styles.c9SuiteHead}>
                    <div className={styles.c9SuiteHeading}>
                      <h2 id="security-suite-title" className={styles.workTitle}>Security suite</h2>
                      {c9Auto.latestRun ? (
                        <div className={styles.c9SuiteResult} aria-live="polite">
                          <span className={styles.workSub}>Latest run</span>
                          {(() => {
                            const rollup = evalStatus(c9Auto.latestRun)
                            return (
                              <StatusLabel badge tone={outcomeTone(rollup)}>
                                {rollup === 'passed' ? 'Passed' : rollup === 'failed' ? 'Failed' : 'Errored'}
                              </StatusLabel>
                            )
                          })()}
                          <span className={styles.c9SuiteMeta}>
                            {c9Auto.latestRun.environment === 'simulated'
                              ? 'Simulated'
                              : c9Auto.latestRun.environment === 'live' ? 'Live' : null}
                          </span>
                          {c9Auto.latestRun.partnerName ? (
                            <span className={styles.c9SuiteMeta}>Lab, {c9Auto.latestRun.partnerName}</span>
                          ) : null}
                          {c9Auto.latestRun.partnerReportId ? (
                            <span className={styles.c9SuiteMeta}>Report {c9Auto.latestRun.partnerReportId}</span>
                          ) : null}
                          <time className={styles.c9SuiteMeta} dateTime={c9Auto.latestRun.completed_at}>
                            {new Date(c9Auto.latestRun.completed_at).toLocaleString()}
                          </time>
                        </div>
                      ) : (
                        <p className={styles.empty}>No security run yet.</p>
                      )}
                    </div>
                    {canWrite && c9Auto.assetId ? (
                      <div className={styles.c9SuiteActions}>
                        <Button
                          variant="ghost"
                          size="sm"
                          pending={busy === 'suite'}
                          onClick={() => void runNativeSecuritySuite()}
                          aria-label="Run security suite"
                        >
                          Run suite
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setLabError('')
                            setLabOpen((open) => !open)
                          }}
                          aria-expanded={labOpen}
                        >
                          {labOpen ? 'Close' : 'Record lab result'}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  {c9Auto.latestRun?.checks && c9Auto.latestRun.checks.length > 0 ? (
                    <ul className={styles.c9CheckList} aria-label="Latest security suite checks">
                      {c9Auto.latestRun.checks.map((c) => (
                        <li key={c.id} className={styles.c9CheckItem}>
                          <span className={styles.c9CheckName}>{checkLabel(c.id)}</span>
                          <StatusLabel badge tone={outcomeTone(c.outcome)}>
                            {c.outcome.replace(/_/g, ' ')}
                          </StatusLabel>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {labOpen && canWrite ? (
                    <div className={styles.labForm}>
                      <p className={styles.workHint}>
                        Name the lab and each check. Demo stays a learning run.
                      </p>
                      <div className={styles.labFields}>
                        <label className={styles.fieldControl}>
                          <span>Lab</span>
                          <input
                            type="text"
                            value={labName}
                            maxLength={80}
                            placeholder="Lab name"
                            onChange={(e) => setLabName(e.target.value)}
                          />
                        </label>
                        <label className={styles.fieldControl}>
                          <span>Report reference</span>
                          <input
                            type="text"
                            value={labReport}
                            maxLength={64}
                            placeholder="Report reference"
                            onChange={(e) => setLabReport(e.target.value)}
                          />
                        </label>
                      </div>
                      <div className={styles.labChecks}>
                        {PARTNER_FORM_CHECKS.map((check) => (
                          <div key={check.id} className={styles.fieldControl}>
                            <span>{check.optional ? `${check.label}, optional` : check.label}</span>
                            <SelectMenu
                              aria-label={check.label}
                              value={labOutcomes[check.id] || ''}
                              placeholder="Select"
                              onChange={(v) =>
                                setLabOutcomes((prev) => {
                                  const next = { ...prev }
                                  if (!v) delete next[check.id]
                                  else next[check.id] = v
                                  return next
                                })
                              }
                              options={[
                                { value: '', label: 'Select' },
                                { value: 'passed', label: 'Passed' },
                                { value: 'failed', label: 'Failed' },
                              ]}
                            />
                          </div>
                        ))}
                      </div>
                      {labError ? <p className={styles.saveNoteErr}>{labError}</p> : null}
                      <div className={styles.actions}>
                        <Button size="sm" pending={busy === 'lab'} onClick={() => void recordPartnerEval()}>
                          Record lab result
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className={`${styles.testContent} ${Number(ctrl?.control_number) === 9 ? styles.c9Freshness : ''}`}>
              <div className={styles.workHead}>
                {Number(ctrl?.control_number) === 9 ? (
                  <h3 className={styles.c9FreshnessTitle}>Evidence eligibility</h3>
                ) : (
                  <h2 className={styles.workTitle}>Automated tests</h2>
                )}
                {canWrite && controlHasAutomatedTest(ctrl?.control_number) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    pending={busy === 'test'}
                    onClick={() => void runAutomatedTest()}
                  >
                    {Number(ctrl?.control_number) === 9 ? 'Check freshness' : 'Run test now'}
                  </Button>
                ) : null}
              </div>
              {Number(ctrl?.control_number) === 5 ? (
                <p className={styles.workHint}>
                  Checks the{' '}
                  <Link to="/gateway?tab=guardrails" className={styles.policyLinkedAnchor}>
                    tool gate
                  </Link>
                  . Set Flag or Block, then run again.
                </p>
              ) : Number(ctrl?.control_number) === 9 ? (
                testResults.length === 0 ? (
                  <p className={styles.workHint}>
                    {org?.is_demo === true
                      ? 'Demo runs stay learning-only.'
                      : 'Needs a live security suite run in the last 30 days.'}
                  </p>
                ) : null
              ) : controlHasAutomatedTest(ctrl?.control_number) ? (
                <p className={styles.workHint}>A fresh passing test can mark this control implemented.</p>
              ) : null}
              {testResults.length === 0 ? (
                <p className={styles.empty}>No automated test results yet.</p>
              ) : (
                <div className={styles.evidenceList}>
                  {testResults.map((r) => {
                    const badge = testResultBadge(r)
                    const when = new Date(r.checked_at).toLocaleString()
                    const source = r.source === 'scheduled' ? 'Scheduled' : 'Manual'
                    return (
                      <div key={r.id} className={styles.evidenceRow}>
                        <div className={styles.evidenceMain}>
                          {Number(ctrl?.control_number) !== 9 || r.test_key !== 'eval_suite_freshness' ? (
                            <div className={styles.evidenceName}>{testKeyLabel(r.test_key)}</div>
                          ) : null}
                          <div className={styles.evidenceMeta}>
                            <span>
                              {when}, {source}
                              {r.summary ? `, ${testSummaryDisplay(r.test_key, r.summary)}` : ''}
                            </span>
                            <StatusLabel badge tone={badge.tone}>
                              {badge.label}
                            </StatusLabel>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              </div>
            </div>
          ) : null}

          {Number(ctrl?.control_number) === 11 && c11Auto ? (
            <div className={styles.work} id="technical-record" aria-labelledby="technical-record-title">
              <div className={styles.workHead}>
                <h2 id="technical-record-title" className={styles.workTitle}>
                  Technical record
                </h2>
              </div>
              <p className={styles.workHint}>
                Article 11 record for this asset. Article 17, the quality system, is Control 1. Not held means you still supply it.
              </p>
              <div className={styles.c9Art15}>
                <div className={styles.c9Art15Grid}>
                  {c11Auto.rows.map((row) => (
                    <div key={row.id} className={styles.c9Art15Limb}>
                      <div className={styles.c9Art15LimbName}>
                        <span className={styles.c9Art15LimbLabel}>{row.label}</span>
                        <span className={styles.workSub}>{row.where}</span>
                      </div>
                      <StatusLabel badge tone={row.tone}>{row.status}</StatusLabel>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {Number(ctrl?.control_number) === 12 && c12Auto ? (
            <div className={styles.work} id="audit-log" aria-labelledby="audit-log-title">
              <div className={styles.workHead}>
                <h2 id="audit-log-title" className={styles.workTitle}>
                  Audit log
                </h2>
              </div>
              <p className={styles.workHint}>
                Deployer log for gateway traffic. Article 12 is the provider duty. Not held means you still supply it.
              </p>
              <div className={styles.c9Art15}>
                <div className={styles.c9Art15Grid}>
                  {c12Auto.rows.map((row) => (
                    <div key={row.id} className={styles.c9Art15Limb}>
                      <div className={styles.c9Art15LimbName}>
                        <span className={styles.c9Art15LimbLabel}>{row.label}</span>
                        <span className={styles.workSub}>{row.where}</span>
                      </div>
                      <StatusLabel badge tone={row.tone}>{row.status}</StatusLabel>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {Number(ctrl?.control_number) === 10 && c10Auto ? (
            <div className={styles.work} id="incidents" aria-labelledby="incident-log-title">
              <div className={styles.workHead}>
                <h2 id="incident-log-title" className={styles.workTitle}>
                  Incidents
                </h2>
                {canWrite ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    pending={busy === 'incident'}
                    onClick={() => void openIncidentFromGateway()}
                  >
                    Open from gateway
                  </Button>
                ) : null}
              </div>
              <p className={styles.workHint}>
                Blocked and flagged requests only. Successful traffic stays in Monitoring.
              </p>
              {c10Auto.incidents.length === 0 ? (
                <p className={styles.empty}>No incidents yet.</p>
              ) : (
                <div className={styles.incidentList}>
                  <div className={styles.reviewList}>
                    {c10Reviews.map((inc) => {
                      const when = inc.detected_at ? new Date(inc.detected_at).toLocaleString() : ''
                      const linked = inc.linkedEvents.length
                      const metaBits = [
                        linked > 0 ? `${linked} request${linked === 1 ? '' : 's'}` : null,
                        inc.notified_at ? `Notified ${new Date(inc.notified_at).toLocaleString()}` : null,
                        inc.closed_at ? `Closed ${new Date(inc.closed_at).toLocaleString()}` : null,
                      ].filter(Boolean)
                      const openLike = inc.status !== 'closed'
                      return (
                        <div key={inc.id} className={styles.reviewRow}>
                          <div className={styles.evidenceMain}>
                            <div className={styles.reviewTitle}>{when ? `Opened ${when}` : 'Review opened'}</div>
                            {metaBits.length > 0 ? (
                              <div className={styles.reviewMeta}>{metaBits.join(', ')}</div>
                            ) : null}
                          </div>
                          <div className={styles.incidentActions}>
                            <StatusLabel badge tone={c10IncidentTone(inc.status)}>
                              {c10IncidentStatusLabel(inc.status)}
                            </StatusLabel>
                            {openLike && canWrite ? (
                              <>
                                {inc.status !== 'notified' ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    pending={busy === `incident-notify:${inc.id}`}
                                    disabled={Boolean(busy)}
                                    onClick={() => void markIncidentNotified(inc.id)}
                                  >
                                    Record notified
                                  </Button>
                                ) : null}
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  pending={busy === `incident-close:${inc.id}`}
                                  disabled={Boolean(busy)}
                                  onClick={() => void markIncidentClosed(inc.id)}
                                >
                                  Close
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  {c10VisibleRequests.length > 0 ? (
                    <div className={styles.incidentTable}>
                      <DataTable
                        data={c10VisibleRequests}
                        columns={c10RequestColumns}
                        getRowId={(row) => row.id}
                        onRowClick={(row) => void openLinkedRequest(row.id)}
                        fluid={{ from: 480, rate: 0.35 }}
                        initialSorting={[{ id: 'created_at', desc: true }]}
                      />
                    </div>
                  ) : c10Requests.length > 0 ? (
                    <button
                      type="button"
                      className={styles.incidentClear}
                      onClick={() => setC10StatusFilter('all')}
                    >
                      No requests with this status. Show all
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}

          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Evidence</h2>
              {evidence.length > 0 ? (
                <span className={styles.workSub}>
                  {evidence.length} file{evidence.length === 1 ? '' : 's'}
                </span>
              ) : null}
            </div>

            {(ctrl?.evidence_types || []).length > 0 ? (
              <p className={styles.workHint}>
                {Number(ctrl?.control_number) === 5
                  ? `File pause or intervention evidence, or upload ${(ctrl?.evidence_types || []).join(', ') || 'oversight records'}.`
                  : Number(ctrl?.control_number) === 6
                    ? `File disclosure from Obligation records, or upload ${(ctrl?.evidence_types || []).join(', ') || 'labelling records'}.`
                    : Number(ctrl?.control_number) === 7
                      ? 'File a data-protection attestation, or upload a bias testing report.'
                      : Number(ctrl?.control_number) === 9
                        ? `File a security attestation, or upload ${(ctrl?.evidence_types || []).join(', ') || 'a red-team report'}.${org?.is_demo === true ? ' Demo filings are learning-only.' : ''}`
                        : Number(ctrl?.control_number) === 10
                          ? `File an incident attestation, or upload ${(ctrl?.evidence_types || []).join(', ') || 'incident records'}.`
                        : Number(ctrl?.control_number) === 11
                          ? 'File a technical record for this asset, or upload architecture diagrams, model documentation, or a risk assessment.'
                        : Number(ctrl?.control_number) === 12
                          ? 'File an audit record for this asset, or upload access records or a log review.'
                        : Number(ctrl?.control_number) === 8 || controlHasAutomatedTest(ctrl?.control_number)
                          ? `Evidenced when the test is passing. Optional uploads: ${(ctrl?.evidence_types || []).join(', ')}.`
                          : Number(ctrl?.control_number) === 4
                            ? `File a classification attestation, or upload ${(ctrl?.evidence_types || []).join(', ') || 'supporting documents'}.`
                            : Number(ctrl?.control_number) === 1
                              ? 'File a published policy attestation, or upload supporting documents.'
                              : Number(ctrl?.control_number) === 2
                                ? 'File a Registry inventory attestation, or upload inventory extracts.'
                                : Number(ctrl?.control_number) === 3
                                  ? 'File a vendor governance attestation, or upload signed contracts.'
                                  : `Optional uploads: ${(ctrl?.evidence_types || []).join(', ')}.`}
              </p>
            ) : null}

            {evidence.some((e) => e.review_status === 'changes_requested') ? (
              <Notice tone="warn" title="RegAnchor requested changes to your evidence">
                Read the note on the file below, then upload a revised version.
              </Notice>
            ) : null}

            {Number(ctrl?.control_number) === 1 && c1Policy && !c1Policy.publishedId ? (
              <div className={styles.policyGap}>
                <p className={styles.policyGapTitle}>Published AI governance policy needed</p>
                <p className={styles.policyGapBody}>
                  C1 is evidenced by a published organisation policy linked to this control. Adopt the
                  template here, continue a draft, or draft with MLA. File platform evidence after it is
                  published.
                </p>
                <div className={styles.policyGapActions}>
                  {canWrite && c1Policy.templateId && !c1Policy.draftId ? (
                    <Button
                      size="sm"
                      pending={busy === 'policy-adopt'}
                      onClick={() => void adoptC1PolicyTemplate()}
                    >
                      Adopt AI governance policy
                    </Button>
                  ) : null}
                  {canWrite && c1Policy.draftId ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        navigate(
                          showPolicyDraftCta
                            ? `/policies/draft/${c1Policy.draftId}`
                            : `/policies/${c1Policy.draftId}`,
                        )
                      }
                    >
                      Continue draft
                    </Button>
                  ) : null}
                  {canWrite && showPolicyDraftCta && !c1Policy.draftId ? (
                    <Button size="sm" variant="ghost" onClick={() => navigate('/policies/draft')}>
                      Draft with MLA
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => navigate('/policies')}>
                    Open Policies
                  </Button>
                </div>
              </div>
            ) : null}

            {Number(ctrl?.control_number) === 1 && c1Policy?.publishedId ? (
              <p className={styles.policyLinked}>
                Linked policy:{' '}
                <Link className={styles.policyLinkedAnchor} to={`/policies/${c1Policy.publishedId}`}>
                  {c1Policy.publishedTitle || 'AI Governance Policy'}
                  {c1Policy.publishedVersion ? ` v${c1Policy.publishedVersion}` : ''}
                </Link>
                {c1Policy.signerName
                  ? `. Signed by ${c1Policy.signerName}${c1Policy.signedAt ? ` on ${isoDateOnly(c1Policy.signedAt)}` : ''}.`
                  : '. Acknowledge the policy to record Approving Authority.'}
              </p>
            ) : null}

            {evidence.length === 0 ? (
              <p className={styles.empty}>No evidence uploaded yet.</p>
            ) : (
              <div className={styles.evidenceList}>
                {evidence.map((e) => {
                  const review = REVIEW_LABEL[e.review_status || 'submitted']
                  const title = evidenceDisplayTitle(e)
                  const when = e.uploaded_at ? new Date(e.uploaded_at).toLocaleString() : ''
                  const reviewed =
                    e.reviewed_at && e.review_status !== 'submitted'
                      ? `Reviewed ${new Date(e.reviewed_at).toLocaleString()}`
                      : null
                  const demoLearning =
                    Number(ctrl?.control_number) === 9 &&
                    org?.is_demo === true &&
                    e.review_status === 'accepted'
                  const metaBits = [
                    when,
                    reviewed,
                    demoLearning ? 'Learning only' : null,
                    e.review_status === 'changes_requested' && e.review_note ? e.review_note : null,
                  ].filter(Boolean)
                  return (
                    <div key={e.id} className={styles.evidenceRow}>
                      <div className={styles.evidenceMain}>
                        <div className={styles.evidenceName}>{title}</div>
                        <div className={styles.evidenceMeta}>
                          <span>{metaBits.join(', ')}</span>
                          <StatusLabel badge tone={review.tone}>
                            {review.label}
                          </StatusLabel>
                        </div>
                      </div>
                      <button
                        type="button"
                        className={styles.linkBtn}
                        onClick={() => void viewEvidence(e.file_path)}
                      >
                        View
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            <div className={styles.uploadStack}>
              {attestationKindForControl(
                ctrl?.control_number == null ? null : Number(ctrl.control_number),
              ) ? (
                <div className={styles.uploadPlatform}>
                  <Button
                    variant="ghost"
                    size="sm"
                    pending={busy === 'attest'}
                    disabled={!canWrite}
                    onClick={() => void filePlatformEvidence()}
                  >
                    File platform evidence
                  </Button>
                </div>
              ) : null}

              <div className={styles.upload}>
                <input
                  ref={fileRef}
                  className={styles.hiddenFile}
                  type="file"
                  accept={EVIDENCE_ACCEPT}
                  onChange={(e) => {
                    pickPendingEvidence(e.target.files?.[0] || null)
                  }}
                />
                {pendingEvidence ? (
                  <>
                    <div className={styles.uploadFileRow}>
                      <Icon icon={Paperclip} size="sm" />
                      <span className={styles.uploadFileName}>{pendingEvidence.name}</span>
                      <span className={styles.uploadFileSize}>
                        {fmtEvidenceSize(pendingEvidence.size)}
                      </span>
                      <button
                        type="button"
                        className={styles.uploadFileRemove}
                        aria-label="Remove selected file"
                        disabled={busy === 'upload'}
                        onClick={() => pickPendingEvidence(null)}
                      >
                        <Icon icon={X} size="sm" />
                      </button>
                    </div>
                    <div className={styles.uploadConfirm}>
                      <Button
                        size="sm"
                        pending={busy === 'upload'}
                        disabled={!canWrite}
                        onClick={() => void uploadEvidence()}
                      >
                        Upload
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy === 'upload'}
                        onClick={() => pickPendingEvidence(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </>
                ) : (
                  <div
                    className={`${styles.dropzone}${evidenceDragOver ? ` ${styles.dropzoneActive}` : ''}`}
                    onDragEnter={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      if (!canWrite || busy === 'upload') return
                      if (![...e.dataTransfer.types].includes('Files')) return
                      setEvidenceDragOver(true)
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      if (!canWrite || busy === 'upload') return
                      if (![...e.dataTransfer.types].includes('Files')) return
                      e.dataTransfer.dropEffect = 'copy'
                      if (!evidenceDragOver) setEvidenceDragOver(true)
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      const next = e.relatedTarget
                      if (next instanceof Node && e.currentTarget.contains(next)) return
                      setEvidenceDragOver(false)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setEvidenceDragOver(false)
                      if (!canWrite || busy === 'upload') return
                      pickPendingEvidence(e.dataTransfer.files?.[0] || null)
                    }}
                  >
                    <button
                      type="button"
                      className={styles.dropzoneHit}
                      disabled={!canWrite || busy === 'upload'}
                      onClick={() => fileRef.current?.click()}
                    >
                      <Icon icon={Paperclip} size="sm" />
                      <span className={styles.dropzoneTitle}>
                        {evidenceDragOver
                          ? 'Drop file to attach'
                          : 'Drag a file here, or choose a file'}
                      </span>
                      <span className={styles.uploadNote}>
                        {evidenceDragOver
                          ? 'Release to select, then confirm Upload'
                          : 'PDF, Word, image or markdown, max 5MB'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </Section>

        <Section id="support" className={styles.block}>
          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Expert help</h2>
            </div>
            <p className={styles.workHint}>
              Request guidance from RegAnchor when a control needs clarification or specialist review.
            </p>

            {support.length === 0 ? null : (
              <div className={styles.supportList}>
                {support.map((r) => (
                  <div key={r.id} className={styles.supportItem}>
                    <StatusLabel badge
                      tone={r.status === 'open' ? 'warn' : r.status === 'responded' ? 'ok' : 'neutral'}
                    >
                      {(r.status || 'open').replace(/_/g, ' ')}
                    </StatusLabel>
                    <div className={styles.supportMsg}>{r.client_message}</div>
                    {r.mla_response ? (
                      <div className={styles.supportReply}>RegAnchor: {r.mla_response}</div>
                    ) : null}
                    <div className={styles.supportWhen}>
                      {r.requested_at ? new Date(r.requested_at).toLocaleString() : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <label className={styles.fieldControl}>
              <span>Message</span>
              <textarea
                rows={3}
                value={supportMsg}
                placeholder="Describe what you need help with"
                onChange={(e) => setSupportMsg(e.target.value)}
              />
            </label>
            <div className={styles.actions}>
              <Button pending={busy === 'support'} onClick={() => void submitSupport()}>
                Request expert help
              </Button>
            </div>
          </div>
        </Section>
      </div>

      <ToastStack items={toasts} onDismiss={dismissToast} />
      <RequestDrawer
        event={c10Request}
        onClose={() => setC10Request(null)}
        provider={c10Request?.provider || ''}
        agentName={assetLabel}
        settings={c10GatewaySettings}
        canViewContent={canDeleteRegistry}
        accessToken={session?.access_token}
      />
    </PageFrame>
  )
}
