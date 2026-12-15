import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { clsx } from 'clsx'
import { Plug } from 'lucide-react'
import {
  BrandLoader,
  Button,
  CountUp,
  Drawer,
  EmptyState,
  Ledger,
  LedgerRow,
  Notice,
  PageFrame,
  PageHeader,
  ProgressMeter,
  Section,
  StatusLabel,
  Tabs,
  Timeline,
  ToastStack,
  UsageBars,
} from '../ui'
import type { ToastItem, UsageBar } from '../ui'
import { BrandIcon } from '../icons/BrandIcon'
import { usePageChrome } from '../ui/shellChrome'
import { useAuth } from '../auth/AuthProvider'
import { personDisplayName, personPickerLabel } from '../lib/accountLabel'
import { sb } from '../lib/supabase'
import { invokeEdge } from '../lib/edge'
import { GATEWAY_MESSAGES_URL } from '../lib/config'
import {
  DELETE_REASON_OPTIONS,
  actorName,
  assessmentUrl,
  auditChangesFromUpdate,
  buildAssetPayload,
  connectionLabel,
  controlCode,
  controlFamilyLabel,
  controlHasAutomatedTest,
  ctrlTone,
  deleteRegistryAsset,
  emptyAssetForm,
  fetchDeletePreview,
  fmtProviderTokens,
  formFromAsset,
  formatAuditPlain,
  insightsUsageFetchFailed,
  labelAssessStatus,
  labelCtrlStatus,
  labelPurpose,
  labelLifecycle,
  labelProvider,
  labelRiskBand,
  labelTier,
  loadProviderCatalog,
  modelDisplayName,
  ownershipIncomplete,
  residualRiskBand,
  residualRiskFloor,
  riskBandTone,
  riskTone,
  systemReportUrl,
  validateAssetForm,
  type AssetFormValues,
  type DeletePreview,
  type InitialRiskSnapshot,
  type OrgMemberOption,
  type ProviderCatalogRow,
  type ProviderInsights,
  type RegistryAsset,
} from '../lib/registry'
import {
  fmtUsdExact,
  fmtUsdFull,
  loadGatewaySettings,
  prettyModel,
  type GatewaySettings,
  type GatewaySummary,
} from '../lib/gateway'
import { regionName } from '../lib/aws'
import { AssetFormFields } from './AssetFormFields'
import { BedrockConnection } from './BedrockConnection'
import { GatewayActivity } from './GatewayActivity'
import { AssetGuardrails } from './AssetGuardrails'
import { AssetSecurityEval } from './AssetSecurityEval'
import { AssetRegulatoryChanges } from './AssetRegulatoryChanges'
import { AssetObligationRecords } from './AssetObligationRecords'
import { AssetScopingFacts } from './AssetScopingFacts'
import styles from './RegistryDetailPage.module.css'

type Conn = {
  id: string
  provider_slug?: string | null
  status?: string | null
  last_verified_at?: string | null
  last_error?: string | null
  credential_secret_id?: string | null
  admin_credential_secret_id?: string | null
  metadata?: {
    insights?: ProviderInsights
    capabilities?: {
      governance_tier?: string
      encouragement?: string
      limitations?: string[]
      capabilities?: { key?: string; label?: string; description?: string; available?: boolean }[]
      models_count?: number
    }
  } | null
}

type OrgCred = {
  id: string
  admin_credential_secret_id?: string | null
  last_verified_at?: string | null
  connected_at?: string | null
}

type GatewayToken = {
  id: string
  label?: string | null
  revoked_at?: string | null
  created_at?: string | null
  last_used_at?: string | null
}

type Assessment = {
  id: string
  status?: string | null
  overall_score?: number | null
  risk_band?: string | null
  initial_risk?: InitialRiskSnapshot | null
  sector?: string | null
  requested_at?: string | null
  completed_at?: string | null
  client_notes?: string | null
  mla_notes?: string | null
  requested_by?: string | null
  completed_by?: string | null
  section_scores?: Record<string, { title?: string; score?: number }> | null
  tier_validation?: { mismatch?: boolean; message?: string } | null
}

type ControlAssign = {
  id: string
  status?: string | null
  control_id?: string | null
  system_id?: string | null
  assigned_to?: string | null
  triggered_by?: string | null
  notes?: string | null
  governance_controls?: {
    title?: string | null
    control_number?: string | null
    reference?: string | null
    control_type?: string | null
  } | null
}

// Derived by control_evidence_state (Phase 5a/5c). Read-only; never changes a control's status.
type EvidenceStateRow = {
  control_assignment_id: string
  evidence_state: string
  test_state?: string | null
  test_summary?: string | null
  last_tested_at?: string | null
}

const EVIDENCE_STATE_LABEL: Record<string, string> = {
  none: 'No evidence yet',
  awaiting_review: 'Evidence awaiting review',
  reviewed: 'Evidence reviewed',
  changes_requested: 'Evidence sent back',
}

const TEST_STATE_LABEL: Record<string, string> = {
  passing: 'Test passing',
  failing: 'Test failing',
  stale: 'Test stale',
  inconclusive: 'Not testable',
  error: 'Test error',
}

type AuditEntry = {
  id: string
  action?: string | null
  created_at?: string | null
  user_id?: string | null
  changes?: Record<string, unknown> | null
}

const DETAIL_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'assessment', label: 'Assessment' },
  { id: 'controls', label: 'Controls' },
  { id: 'connection', label: 'Connection' },
  { id: 'audit', label: 'Audit log' },
]

const BAND_LABELS: Record<string, string> = {
  high: 'High Risk',
  medium: 'Medium Risk',
  low: 'Low Risk',
}

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Zero-height bars so the chart frame holds its shape before daily data exists. */
function emptyBars(days: number): UsageBar[] {
  const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())
  return Array.from({ length: days }, (_, i) => ({
    date: new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    value: 0,
  }))
}

/** Catalogue label when known, otherwise "claude-opus-5-5" reads as "Claude Opus 5.5". */
function relativeAgo(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

function parseDetailTab(sp: URLSearchParams): string {
  const tabParam = (sp.get('tab') || '').toLowerCase()
  if (DETAIL_TABS.some((t) => t.id === tabParam)) return tabParam
  // Legacy spike deep links land on Connection
  if ((sp.get('module') || '').toLowerCase() === 'operate') return 'connection'
  return 'overview'
}

export function RegistryDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { session, org, profile, canWriteRegistry, canDeleteRegistry, isPaidTier } = useAuth()
  const [asset, setAsset] = useState<RegistryAsset | null>(null)
  const [tab, setTab] = useState(() => parseDetailTab(searchParams))
  const [loading, setLoading] = useState(true)
  const [conn, setConn] = useState<Conn | null>(null)
  const [orgCred, setOrgCred] = useState<OrgCred | null>(null)
  const [tokens, setTokens] = useState<GatewayToken[]>([])
  const [snapshots, setSnapshots] = useState<Record<number, ProviderInsights>>({})
  const [gatewaySettings, setGatewaySettings] = useState<GatewaySettings | null>(null)
  const [gatewaySummary, setGatewaySummary] = useState<GatewaySummary | null>(null)
  const [renameId, setRenameId] = useState('')
  const [renameValue, setRenameValue] = useState('')
  const [assessments, setAssessments] = useState<Assessment[]>([])
  const [controls, setControls] = useState<ControlAssign[]>([])
  /** control_id → applicability diff action (matched | assigned_not_required | would_add) */
  const [applicabilityByControl, setApplicabilityByControl] = useState<Record<string, string>>({})
  const [evidenceByAssignment, setEvidenceByAssignment] = useState<Record<string, EvidenceStateRow>>({})
  const [runTestsBusy, setRunTestsBusy] = useState(false)
  const [assigneeNames, setAssigneeNames] = useState<Record<string, string>>({})
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [orgAudit, setOrgAudit] = useState<AuditEntry[] | null>(null)
  const [includeOrgAudit, setIncludeOrgAudit] = useState(false)
  const [auditNames, setAuditNames] = useState<Record<string, string>>({})
  const [apiKey, setApiKey] = useState('')
  const [tokenLabel, setTokenLabel] = useState('')
  const [onceToken, setOnceToken] = useState('')
  const [insightsWindow, setInsightsWindow] = useState(30)
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [busy, setBusy] = useState('')
  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState<AssetFormValues>(emptyAssetForm())
  const [editError, setEditError] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const [providers, setProviders] = useState<ProviderCatalogRow[]>([])
  const [orgMembers, setOrgMembers] = useState<OrgMemberOption[]>([])
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deletePreview, setDeletePreview] = useState<DeletePreview | null>(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [deleteConfirmName, setDeleteConfirmName] = useState('')
  const [deleteError, setDeleteError] = useState('')

  const name = asset?.name || 'Asset'
  const actor = actorName(profile, session?.user?.email)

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

  useEffect(() => {
    setTab(parseDetailTab(searchParams))
  }, [searchParams])

  usePageChrome({
    title: name,
    breadcrumbs: [{ label: 'Registry', to: '/registry' }, { label: name }],
  })

  async function refresh() {
    if (!id || !session || !org?.id) return
    setLoading(true)
    setError('')
    const { data } = await sb
      .from('ai_systems')
      .select(
        'id,name,asset_kind,risk_tier,risk_tier_rationale,lifecycle,description,provider_slug,model_name,vendor,department,system_owner,business_owner_id,compliance_owner_id,technical_owner_id,purpose_category,system_type,notes,scoping_status,scoping_facts,created_at,updated_at',
      )
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle()

    if (!data) {
      setAsset(null)
      setLoading(false)
      return
    }
    const sys = data as RegistryAsset
    const ownerIds = [
      sys.business_owner_id,
      sys.compliance_owner_id,
      sys.technical_owner_id,
    ].filter(Boolean) as string[]
    if (ownerIds.length) {
      const { data: ownerProfs } = await sb
        .from('profiles')
        .select('id,first_name,last_name,full_name,email')
        .in('id', ownerIds)
      const byId = new Map(
        ((ownerProfs as {
          id: string
          first_name?: string | null
          last_name?: string | null
          full_name?: string | null
          email?: string | null
        }[]) || []).map((p) => [p.id, personPickerLabel(p)]),
      )
      sys.business_owner_name = sys.business_owner_id ? byId.get(sys.business_owner_id) || null : null
      sys.compliance_owner_name = sys.compliance_owner_id
        ? byId.get(sys.compliance_owner_id) || null
        : null
      sys.technical_owner_name = sys.technical_owner_id
        ? byId.get(sys.technical_owner_id) || null
        : null
    }
    setAsset(sys)

    const connectorSlug = sys.provider_slug || ''
    const [
      { data: assessmentsRows },
      { data: auditRows },
      connRes,
      orgCredRes,
      { data: snapshotRows },
      settingsRow,
    ] =
      await Promise.all([
        sb
          .from('registry_assessments')
          .select('*')
          .eq('system_id', id)
          .order('requested_at', { ascending: false }),
        sb.rpc('asset_audit_log', { p_system_id: id }),
        connectorSlug
          ? sb
              .from('provider_connections')
              .select(
                'id,status,provider_slug,last_verified_at,last_error,credential_secret_id,admin_credential_secret_id,org_aws_account_id,metadata',
              )
              .eq('asset_id', id)
              .eq('provider_slug', connectorSlug)
              .neq('status', 'revoked')
              .maybeSingle()
          : Promise.resolve({ data: null }),
        connectorSlug && org.id
          ? sb
              .from('org_provider_credentials')
              .select('id,admin_credential_secret_id,last_verified_at,connected_at')
              .eq('org_id', org.id)
              .eq('provider_slug', connectorSlug)
              .neq('status', 'revoked')
              .maybeSingle()
          : Promise.resolve({ data: null }),
        connectorSlug
          ? sb
              .from('asset_usage_snapshots')
              .select('window_days,payload')
              .eq('asset_id', id)
              .eq('provider_slug', connectorSlug)
          : Promise.resolve({ data: null }),
        loadGatewaySettings(org.id),
      ])

    setAssessments((assessmentsRows as Assessment[]) || [])
    setAudit((auditRows as AuditEntry[]) || [])
    setConn((connRes.data as Conn) || null)
    setOrgCred((orgCredRes.data as OrgCred) || null)
    setGatewaySettings(settingsRow)
    const snaps: Record<number, ProviderInsights> = {}
    for (const row of (snapshotRows as { window_days: number; payload: ProviderInsights }[] | null) || []) {
      if (row.payload) snaps[row.window_days] = row.payload
    }
    setSnapshots(snaps)

    const userIds = [
      ...((auditRows || []).map((e: AuditEntry) => e.user_id).filter(Boolean) as string[]),
      ...((assessmentsRows || []).map((a: Assessment) => a.requested_by).filter(Boolean) as string[]),
      ...((assessmentsRows || []).map((a: Assessment) => a.completed_by).filter(Boolean) as string[]),
    ]
    if (userIds.length) {
      const { data: profiles } = await sb
        .from('profiles')
        .select('id,first_name,last_name,full_name,email')
        .in('id', [...new Set(userIds)])
      const map: Record<string, string> = {}
      for (const p of profiles || []) map[p.id] = personDisplayName(p)
      setAuditNames(map)
    } else setAuditNames({})

    // Controls for this system (+ org-level if assessed)
    const { data: sysAssign } = await sb
      .from('control_assignments')
      .select(
        'id,status,control_id,system_id,assigned_to,triggered_by,notes,governance_controls(title,control_number,reference,control_type)',
      )
      .eq('system_id', id)
      .eq('org_id', org.id)
    let allCtrl = (sysAssign as ControlAssign[]) || []
    if ((assessmentsRows || []).length || allCtrl.length) {
      const { data: orgAssign } = await sb
        .from('control_assignments')
        .select(
          'id,status,control_id,system_id,assigned_to,triggered_by,notes,governance_controls(title,control_number,reference,control_type)',
        )
        .eq('org_id', org.id)
        .is('system_id', null)
      allCtrl = allCtrl.concat((orgAssign as ControlAssign[]) || [])
    }
    setControls(allCtrl)

    const { data: diffRows } = await sb.rpc('asset_applicability_diff', { p_system_id: id })
    const byControl: Record<string, string> = {}
    for (const row of (diffRows as { control_id?: string; action?: string }[] | null) || []) {
      if (row?.control_id && row.action) byControl[row.control_id] = row.action
    }
    setApplicabilityByControl(byControl)

    // Phase 5a: evidence state per assignment. If the function is unavailable the Controls rows simply omit the evidence line.
    const { data: evidenceRows, error: evidenceErr } = await sb.rpc('control_evidence_state', { p_system_id: id })
    const evidenceMap: Record<string, EvidenceStateRow> = {}
    if (!evidenceErr) {
      for (const row of (evidenceRows as EvidenceStateRow[] | null) || []) {
        if (row?.control_assignment_id) evidenceMap[row.control_assignment_id] = row
      }
    }
    setEvidenceByAssignment(evidenceMap)

    const assigneeIds = [
      ...new Set(allCtrl.map((c) => c.assigned_to).filter((v): v is string => Boolean(v))),
    ]
    if (assigneeIds.length) {
      const { data: assigneeProfiles } = await sb
        .from('profiles')
        .select('id,first_name,last_name,full_name,email')
        .in('id', assigneeIds)
      const map: Record<string, string> = {}
      for (const p of assigneeProfiles || []) map[p.id] = personDisplayName(p)
      setAssigneeNames(map)
    } else {
      setAssigneeNames({})
    }

    if (session.access_token && (sys.provider_slug === 'anthropic' || sys.provider_slug === 'bedrock')) {
      try {
        const tokenRes = await invokeEdge<{ tokens?: GatewayToken[] }>(
          'asset-gateway-token',
          { action: 'list', asset_id: id },
          session.access_token,
        )
        setTokens(Array.isArray(tokenRes.tokens) ? tokenRes.tokens : [])
      } catch {
        setTokens([])
      }
    } else {
      setTokens([])
    }

    const insights = (connRes.data as Conn | null)?.metadata?.insights
    if (insights?.window_days) setInsightsWindow(insights.window_days)

    setLoading(false)
  }

  const userId = session?.user?.id
  useEffect(() => {
    void refresh()
  }, [id, userId, org?.id])

  useEffect(() => {
    void loadProviderCatalog().then(setProviders)
  }, [])

  useEffect(() => {
    let cancelled = false
    async function loadMembers() {
      if (!org?.id) {
        setOrgMembers([])
        return
      }
      const { data: mems } = await sb.from('org_members').select('user_id').eq('org_id', org.id)
      const ids = ((mems as { user_id: string }[]) || []).map((m) => m.user_id)
      if (!ids.length) {
        if (!cancelled) setOrgMembers([])
        return
      }
      const { data: profs } = await sb
        .from('profiles')
        .select('id,first_name,last_name,full_name,email,job_title')
        .in('id', ids)
      if (cancelled) return
      setOrgMembers(
        ((profs as {
          id: string
          first_name?: string | null
          last_name?: string | null
          full_name?: string | null
          email?: string | null
          job_title?: string | null
        }[]) || [])
          .map((p) => ({
            id: p.id,
            label: personPickerLabel(p),
            email: (p.email || '').trim(),
            job_title: p.job_title || null,
          }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      )
    }
    void loadMembers()
    return () => {
      cancelled = true
    }
  }, [org?.id])

  const activeTokens = tokens.filter((t) => !t.revoked_at)
  const connected = !!conn?.credential_secret_id || conn?.status === 'connected'
  const provider = asset?.provider_slug || ''
  const providerRow = providers.find((p) => p.slug === provider)
  const connectorReady = !!providerRow?.connector_available
  const isAnthropic = provider === 'anthropic'
  const isBedrock = provider === 'bedrock'
  const gatewayCapable = isAnthropic || isBedrock
  const showConnIntro = !provider || (!connectorReady && !isBedrock)
  const hasOrgAdmin = !!orgCred?.admin_credential_secret_id
  const hasLegacyAdmin = !!conn?.admin_credential_secret_id
  const hasAdmin = hasOrgAdmin || hasLegacyAdmin
  const latestInsights = conn?.metadata?.insights
  const insights =
    snapshots[insightsWindow] ||
    (latestInsights?.window_days === insightsWindow ? latestInsights : undefined)
  const providerBars = useMemo<UsageBar[]>(
    () =>
      (insights?.usage?.daily || []).map((d) => ({
        date: d.date,
        value: d.total_tokens,
        detail: (
          <>
            {fmtProviderTokens(d.input_tokens)} in · {fmtProviderTokens(d.output_tokens)} out
            {d.estimated_usd != null ? <div>{fmtUsdExact(d.estimated_usd)} est.</div> : null}
          </>
        ),
      })),
    [insights],
  )
  const tokenNames = useMemo(() => {
    const map: Record<string, string> = {}
    for (const t of tokens) map[t.id] = t.label || 'Gateway token'
    return map
  }, [tokens])
  const tokenRequests = useMemo(() => {
    const map: Record<string, number> = {}
    for (const t of gatewaySummary?.tokens || []) map[t.token_id] = Number(t.requests) || 0
    return map
  }, [gatewaySummary])
  const summaryDays = gatewaySummary?.since
    ? Math.round((Date.now() - new Date(gatewaySummary.since).getTime()) / 86_400_000)
    : 30
  const summaryWindowLabel = summaryDays <= 1 ? 'in 24 hours' : `in ${summaryDays} days`
  const ctrlDone = controls.filter((c) => c.status === 'implemented' || c.status === 'verified').length
  const ctrlPct = controls.length ? Math.round((ctrlDone / controls.length) * 100) : 0
  const controlsOrdered = useMemo(() => {
    return [...controls].sort((a, b) => {
      const na = Number(a.governance_controls?.control_number)
      const nb = Number(b.governance_controls?.control_number)
      const aN = Number.isFinite(na) ? na : 999
      const bN = Number.isFinite(nb) ? nb : 999
      if (aN !== bN) return aN - bN
      return (a.governance_controls?.title || '').localeCompare(b.governance_controls?.title || '')
    })
  }, [controls])
  const controlGroups = useMemo(() => {
    const order = ['organisation', 'system', 'assurance'] as const
    const buckets = new Map<string, ControlAssign[]>()
    for (const c of controlsOrdered) {
      const key = (c.governance_controls?.control_type || 'system').toLowerCase()
      const list = buckets.get(key) || []
      list.push(c)
      buckets.set(key, list)
    }
    return order
      .filter((k) => (buckets.get(k) || []).length > 0)
      .map((k) => ({ key: k, label: controlFamilyLabel(k), items: buckets.get(k) || [] }))
  }, [controlsOrdered])

  async function runAutomatedTests() {
    if (!id || !org?.id || runTestsBusy) return
    setRunTestsBusy(true)
    try {
      const { data: ran, error: runErr } = await sb.rpc('run_control_tests', {
        p_org_id: org.id,
        p_system_id: id,
        p_source: 'manual',
      })
      if (runErr) {
        pushToast(runErr.message || 'Could not run automated tests.')
        return
      }
      await sb.rpc('run_guardrail_control_tests', {
        p_org_id: org.id,
        p_system_id: id,
        p_source: 'manual',
      })
      const { data: evidenceRows, error: evidenceErr } = await sb.rpc('control_evidence_state', { p_system_id: id })
      if (!evidenceErr) {
        const evidenceMap: Record<string, EvidenceStateRow> = {}
        for (const row of (evidenceRows as EvidenceStateRow[] | null) || []) {
          if (row?.control_assignment_id) evidenceMap[row.control_assignment_id] = row
        }
        setEvidenceByAssignment(evidenceMap)
      }
      const count = Array.isArray(ran) ? ran.length : 0
      pushToast(count > 0 ? `Ran ${count} automated control test${count === 1 ? '' : 's'}.` : 'No automated tests configured for these controls yet.')
    } finally {
      setRunTestsBusy(false)
    }
  }

  function openEdit() {
    if (!asset || !canWriteRegistry) return
    setEditForm(formFromAsset(asset))
    setEditError('')
    setEditOpen(true)
  }

  async function submitEdit() {
    if (!session?.user || !org?.id || !asset) return
    const v = validateAssetForm(editForm)
    if (v) {
      setEditError(v)
      return
    }
    setEditBusy(true)
    setEditError('')
    const payload = buildAssetPayload(editForm, org.id, session.user.id, orgMembers)
    const { error: err } = await sb.from('ai_systems').update(payload).eq('id', asset.id)
    if (err) {
      setEditBusy(false)
      setEditError(err.message)
      return
    }
    const changes = auditChangesFromUpdate(asset, payload, actor)
    await sb.from('registry_audit_log').insert({
      org_id: org.id,
      user_id: session.user.id,
      action: 'system_updated',
      entity_type: 'ai_system',
      entity_id: asset.id,
      changes,
    })
    setEditBusy(false)
    setEditOpen(false)
    pushToast('Asset updated.')
    await refresh()
  }

  async function openDelete() {
    if (!asset || !canDeleteRegistry) return
    setDeleteReason('')
    setDeleteConfirmName('')
    setDeleteError('')
    setDeletePreview(null)
    setDeleteOpen(true)
    try {
      const preview = await fetchDeletePreview(asset.id)
      if (!preview.ok) throw new Error(preview.error || 'Unable to load delete preview.')
      setDeletePreview(preview)
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Unable to load delete preview.')
    }
  }

  async function confirmDelete() {
    if (!asset) return
    if (!deleteReason.trim()) {
      setDeleteError('Select a reason.')
      return
    }
    setBusy('delete')
    setDeleteError('')
    try {
      const data = await deleteRegistryAsset({
        systemId: asset.id,
        reason: deleteReason.trim(),
        confirmName: deleteConfirmName.trim() || null,
      })
      if (!data.ok) throw new Error(data.error || 'Delete failed.')
      setDeleteOpen(false)
      if (data.mode === 'review_requested') {
        pushToast('Deletion request submitted. RegAnchor will review before this asset is removed.')
        await refresh()
      } else {
        navigate('/registry')
      }
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Delete failed.')
    } finally {
      setBusy('')
    }
  }

  async function connectRuntime() {
    if (!id || !session?.access_token || !provider) return
    const key = apiKey.trim()
    if (!key) {
      setError('Paste a runtime API key first.')
      return
    }
    setBusy('connect')
    setError('')
    pushToast('')
    try {
      await invokeEdge(
        'provider-connect',
        { asset_id: id, provider_slug: provider, api_key: key, credential_slot: 'api' },
        session.access_token,
      )
      setApiKey('')
      pushToast('Runtime key stored. Run a live check to verify.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connect failed.')
    } finally {
      setBusy('')
    }
  }

  async function testConnection() {
    if (!id || !session?.access_token || !provider) return
    setBusy('test')
    setError('')
    pushToast('')
    try {
      await invokeEdge(
        'provider-test',
        { asset_id: id, provider_slug: provider, probe_all: true },
        session.access_token,
      )
      pushToast('Live check passed.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live check failed.')
      await refresh()
    } finally {
      setBusy('')
    }
  }

  async function revokeRuntime() {
    if (!id || !session?.access_token || !provider) return
    if (!confirm('Revoke the runtime API key for this asset?')) return
    setBusy('revoke')
    setError('')
    try {
      await invokeEdge(
        'provider-revoke',
        { asset_id: id, provider_slug: provider, credential_slot: 'api' },
        session.access_token,
      )
      pushToast('Runtime key revoked.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Revoke failed.')
    } finally {
      setBusy('')
    }
  }

  async function refreshInsights() {
    if (!id || !session?.access_token || !provider) return
    setBusy('insights')
    setError('')
    try {
      await invokeEdge(
        'provider-insights',
        { asset_id: id, provider_slug: provider, window_days: insightsWindow },
        session.access_token,
      )
      pushToast('Insights refreshed.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not refresh insights.')
    } finally {
      setBusy('')
    }
  }

  async function mintToken() {
    if (!id || !session?.access_token) return
    const label = tokenLabel.trim() || 'Gateway token'
    setBusy('mint')
    setError('')
    setOnceToken('')
    try {
      const data = await invokeEdge<{ token?: string }>(
        'asset-gateway-token',
        { action: 'mint', asset_id: id, label },
        session.access_token,
      )
      if (data.token) setOnceToken(data.token)
      setTokenLabel('')
      pushToast('Token minted. Copy it now. It will not be shown again.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Mint failed.')
    } finally {
      setBusy('')
    }
  }

  async function revokeToken(tokenId: string) {
    if (!id || !session?.access_token) return
    if (!confirm('Revoke this gateway token? Clients using it will lose access immediately.')) return
    setBusy(`revoke-${tokenId}`)
    setError('')
    try {
      await invokeEdge(
        'asset-gateway-token',
        { action: 'revoke', asset_id: id, token_id: tokenId },
        session.access_token,
      )
      pushToast('Gateway token revoked.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Revoke failed.')
    } finally {
      setBusy('')
    }
  }

  async function renameToken(tokenId: string) {
    if (!id || !session?.access_token) return
    const label = renameValue.trim()
    if (!label) return
    setBusy(`rename-${tokenId}`)
    setError('')
    try {
      const data = await invokeEdge<{ token_record?: GatewayToken }>(
        'asset-gateway-token',
        { action: 'rename', asset_id: id, token_id: tokenId, label },
        session.access_token,
      )
      if (data.token_record) {
        setTokens((prev) => prev.map((t) => (t.id === tokenId ? { ...t, ...data.token_record } : t)))
      }
      setRenameId('')
      setRenameValue('')
      pushToast('Token renamed.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Rename failed.')
    } finally {
      setBusy('')
    }
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      pushToast('Copied.')
    } catch {
      setError('Could not copy. Select the text and copy manually.')
    }
  }

  function domainRisk(pct: number) {
    if (pct < 40) return { lbl: 'High', cls: styles.toneRisk }
    if (pct < 70) return { lbl: 'Medium', cls: styles.toneWarn }
    return { lbl: 'Low', cls: styles.toneOk }
  }

  function bandTone(band: string) {
    if (band === 'high') return 'risk' as const
    if (band === 'low') return 'ok' as const
    return 'warn' as const
  }

  const railItems =
    tab === 'connection' && isBedrock
      ? [
          { id: 'connection', label: 'Connection' },
          { id: 'models', label: 'Models' },
        ]
      : tab === 'connection'
      ? [
          { id: 'connection', label: 'Connection' },
          { id: 'usage', label: 'Usage' },
          { id: 'gateway', label: 'Gateway' },
          ...(isAnthropic ? [{ id: 'gateway-activity', label: 'Activity' }] : []),
        ]
      : [
          {
            id: tab,
            label: DETAIL_TABS.find((t) => t.id === tab)?.label || 'Overview',
          },
        ]

  if (loading) {
    return (
      <PageFrame>
        <PageHeader title="Asset" description="Loading registry asset" />
        <BrandLoader fill label="Loading asset" />
      </PageFrame>
    )
  }

  if (!asset) {
    return (
      <PageFrame railItems={DETAIL_TABS.map((t) => ({ id: t.id, label: t.label }))}>
        <PageHeader title="Asset not found" description="This registry asset may have been removed." />
        <EmptyState
          title="Asset not found"
          body="Return to the registry and select an active asset."
          action={
            <Link to="/registry">
              <Button variant="ghost">Back to registry</Button>
            </Link>
          }
        />
      </PageFrame>
    )
  }

  const bedrockRegion = (conn?.metadata as { aws?: { region?: string } } | null | undefined)?.aws?.region || ''
  const bedrockExample = /^(?:[a-z][a-z-]*\.)?anthropic\./.test(asset.model_name || '')
    ? asset.model_name
    : 'global.anthropic.claude-sonnet-5'

  const gatewayCard = (
    <section className={styles.connCard} id="gateway">
      <header className={styles.cardHead}>
        <span className={styles.cardTitle}>Gateway</span>
        {gatewayCapable ? (
          <StatusLabel tone={activeTokens.length ? 'ok' : 'neutral'}>
            {activeTokens.length
              ? `${activeTokens.length} active ${activeTokens.length === 1 ? 'token' : 'tokens'}`
              : 'No tokens'}
          </StatusLabel>
        ) : null}
      </header>
      <div className={styles.cardBody}>
        {!gatewayCapable ? (
          <p className={styles.connHint}>
            Governed Messages routing is available when this asset uses Anthropic or Amazon Bedrock.
          </p>
        ) : (
          <>
            <p className={styles.connHint}>
              Route Messages through RegAnchor with an <code className={styles.inlineCode}>ra_gw_</code> token.{' '}
              {gatewaySettings?.capture_content
                ? `Prompts and responses are captured for this organisation and kept ${gatewaySettings.content_retention_days} days.`
                : 'Only metadata is recorded. Prompts and responses are not stored.'}
            </p>
            {isBedrock ? (
              <p className={styles.connHint}>
                Use a Bedrock model ID, for example <code className={styles.inlineCode}>{bedrockExample}</code>.
                {bedrockRegion ? ` Requests run in your AWS account in ${regionName(bedrockRegion)}.` : ''}
              </p>
            ) : null}
            <div className={styles.endpointRow}>
              <code className={styles.endpoint} title={GATEWAY_MESSAGES_URL}>
                {GATEWAY_MESSAGES_URL.replace(/^https:\/\//, '')}
              </code>
              <Button variant="ghost" size="sm" onClick={() => void copyText(GATEWAY_MESSAGES_URL)}>
                Copy
              </Button>
            </div>

            <div className={styles.cardSection}>
              <div className={styles.sectionLabel}>Tokens</div>
              {activeTokens.length ? (
                <ul className={styles.tokenList}>
                  {activeTokens.map((t) =>
                    renameId === t.id ? (
                      <li key={t.id} className={styles.tokenRow}>
                        <input
                          className={clsx(styles.input, styles.tokenRename)}
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void renameToken(t.id)
                            if (e.key === 'Escape') setRenameId('')
                          }}
                          maxLength={80}
                          aria-label="Token name"
                          autoFocus
                        />
                        <div className={styles.tokenActions}>
                          <Button
                            size="sm"
                            pending={busy === `rename-${t.id}`}
                            disabled={!renameValue.trim()}
                            onClick={() => void renameToken(t.id)}
                          >
                            Save
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setRenameId('')}>
                            Cancel
                          </Button>
                        </div>
                      </li>
                    ) : (
                      <li key={t.id} className={styles.tokenRow}>
                        <div className={styles.tokenMain}>
                          <span className={styles.tokenLabel}>{t.label || 'Gateway token'}</span>
                          {t.created_at ? (
                            <span className={styles.connDate}>Created {fmtDateTime(t.created_at)}</span>
                          ) : null}
                          <span className={styles.connDate}>
                            {t.last_used_at ? `Last used ${relativeAgo(t.last_used_at)}` : 'Not used yet'}
                            {tokenRequests[t.id]
                              ? ` · ${tokenRequests[t.id].toLocaleString('en-GB')} ${tokenRequests[t.id] === 1 ? 'request' : 'requests'} ${summaryWindowLabel}`
                              : ''}
                          </span>
                        </div>
                        {canDeleteRegistry ? (
                          <div className={styles.tokenActions}>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setRenameId(t.id)
                                setRenameValue(t.label || '')
                              }}
                            >
                              Rename
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              pending={busy === `revoke-${t.id}`}
                              onClick={() => void revokeToken(t.id)}
                            >
                              Revoke
                            </Button>
                          </div>
                        ) : null}
                      </li>
                    ),
                  )}
                </ul>
              ) : (
                <p className={styles.connHint}>No active tokens yet.</p>
              )}
              {!connected ? (
                <p className={styles.connHint}>
                  {isBedrock
                    ? 'Link a connected AWS account before minting a token.'
                    : 'Connect and verify the runtime key before minting a token.'}
                </p>
              ) : canDeleteRegistry ? (
                <div className={styles.mintRow}>
                  <input
                    className={styles.input}
                    value={tokenLabel}
                    onChange={(e) => setTokenLabel(e.target.value)}
                    placeholder="Name, for example Production or Staging"
                    maxLength={80}
                    aria-label="Gateway token name"
                  />
                  <Button size="sm" onClick={() => void mintToken()} pending={busy === 'mint'}>
                    Mint token
                  </Button>
                </div>
              ) : null}
              {onceToken ? (
                <div className={styles.once}>
                  <div className={styles.onceLabel}>Copy now. This token will not be shown again.</div>
                  <code className={styles.onceCode}>{onceToken}</code>
                  <Button variant="ghost" size="sm" onClick={() => void copyText(onceToken)}>
                    Copy token
                  </Button>
                </div>
              ) : null}
            </div>

            {org?.id && id ? (
              <AssetGuardrails
                orgId={org.id}
                assetId={id}
                assetName={asset.name}
                accessToken={session?.access_token}
                onToast={pushToast}
              />
            ) : null}

            {org?.id && id ? (
              <AssetSecurityEval
                orgId={org.id}
                assetId={id}
                accessToken={session?.access_token}
                canWrite={canWriteRegistry}
                isDemo={org.is_demo === true}
                c9AssignmentId={
                  controls.find((c) => Number(c.governance_controls?.control_number) === 9)?.id || null
                }
                onToast={pushToast}
              />
            ) : null}

            <div className={styles.cardSection}>
              <div className={styles.connBlockHead}>
                <span className={styles.sectionLabel}>Traffic</span>
                <a href="#gateway-activity" className={styles.cardLink}>
                  View activity
                </a>
              </div>
              <div className={styles.gwTiles}>
                <div className={styles.gwTile}>
                  <div className={styles.connMetaLabel}>Requests</div>
                  <div className={styles.gwValue}>
                    <CountUp
                      value={Number(gatewaySummary?.totals.requests) || 0}
                      format={(n) => Math.round(n).toLocaleString('en-GB')}
                    />
                  </div>
                </div>
                <div className={styles.gwTile}>
                  <div className={styles.connMetaLabel}>Spend</div>
                  <div className={styles.gwValue} title={fmtUsdFull(gatewaySummary?.totals.cost_usd)}>
                    {fmtUsdExact(gatewaySummary?.totals.cost_usd)}
                  </div>
                </div>
                <div className={styles.gwTile}>
                  <div className={styles.connMetaLabel}>Guardrail findings</div>
                  <div className={styles.gwValue}>
                    <CountUp
                      value={Math.max(
                        Number(gatewaySummary?.totals.guardrail_hits) || 0,
                        (Number(gatewaySummary?.totals.flagged) || 0) + (Number(gatewaySummary?.totals.blocked) || 0),
                      )}
                      format={(n) => Math.round(n).toLocaleString('en-GB')}
                    />
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
      {gatewayCapable ? (
        <footer className={styles.cardFoot}>
          <span>{summaryDays <= 1 ? 'Last 24 hours' : `Last ${summaryDays} days`}</span>
          <span>Metered by RegAnchor</span>
        </footer>
      ) : null}
    </section>
  )

  const gatewayActivity =
    gatewayCapable && org?.id && id ? (
      <section className={styles.activity} id="gateway-activity">
        <header className={styles.activityHead}>
          <h3 className={styles.activityTitle}>Gateway activity</h3>
          <p className={styles.connHint}>
            Every request through this asset&apos;s gateway tokens, with exact cost, DLP result and outcome.
          </p>
        </header>
        <GatewayActivity
          orgId={org.id}
          assetId={id}
          provider={provider}
          tokenNames={tokenNames}
          settings={gatewaySettings}
          canViewContent={canDeleteRegistry}
          accessToken={session?.access_token}
          onSummary={setGatewaySummary}
        />
      </section>
    ) : null

  return (
    <PageFrame railItems={railItems}>
      <PageHeader
        title={name}
        description={
          <div className={styles.pageMeta}>
            <StatusLabel badge tone={riskTone(asset?.risk_tier)}>
              {labelTier(asset?.risk_tier)}
            </StatusLabel>
            <span>{labelLifecycle(asset?.lifecycle)}</span>
          </div>
        }
        actions={
          <>
            {canWriteRegistry ? (
              <Button variant="ghost" onClick={openEdit}>
                Edit
              </Button>
            ) : null}
            <Link to="/registry">
              <Button variant="ghost">Back to registry</Button>
            </Link>
          </>
        }
      />

      {error ? <div className={styles.bannerRisk}>{error}</div> : null}

      <Tabs
        items={DETAIL_TABS}
        value={tab}
        onChange={(next) => {
          setTab(next)
          setSearchParams(next === 'overview' ? {} : { tab: next }, { replace: true })
        }}
      />

      {tab === 'overview' ? (
        <Section id="overview">
          {ownershipIncomplete(asset) ? (
            <Notice tone="warn">
              This asset is in production. Assign compliance and technical owners to complete governance
              accountability.
              {canWriteRegistry ? (
                <>
                  {' '}
                  <button type="button" className={styles.inlineLink} onClick={() => openEdit()}>
                    Edit asset
                  </button>
                </>
              ) : null}
            </Notice>
          ) : null}
          <div className={styles.grid}>
              <div className={styles.fieldWide}>
                <div className={styles.label}>Description</div>
                <div className={styles.value}>{asset.description || 'No description provided.'}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Asset ID</div>
                <div className={styles.value}>{asset.id}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Provider</div>
                <div className={styles.provider}>
                  {provider ? <BrandIcon slug={provider} size={14} /> : null}
                  <span>{provider ? labelProvider(provider) : 'Not set'}</span>
                  <button
                    type="button"
                    className={styles.connTag}
                    onClick={() => {
                      setTab('connection')
                      setSearchParams({ tab: 'connection' }, { replace: true })
                    }}
                    aria-label={`${connected ? 'Connected' : 'Not connected'}. Open Connection.`}
                  >
                    <StatusLabel badge tone={connected ? 'ok' : 'warn'}>
                      {connected ? 'Connected' : 'Not connected'}
                    </StatusLabel>
                  </button>
                </div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Model</div>
                <div className={styles.value}>
                  {modelDisplayName(asset.provider_slug, asset.model_name) || 'Not set'}
                </div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Vendor</div>
                <div className={styles.value}>{asset.vendor || 'In-house'}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Department</div>
                <div className={styles.value}>{asset.department || 'Not set'}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Business owner</div>
                <div className={styles.value}>
                  {asset.business_owner_name || asset.system_owner || 'Not set'}
                </div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Compliance / risk owner</div>
                <div className={styles.value}>{asset.compliance_owner_name || 'Not set'}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Technical / model owner</div>
                <div className={styles.value}>{asset.technical_owner_name || 'Not set'}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Lifecycle</div>
                <div className={styles.value}>{labelLifecycle(asset.lifecycle)}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Purpose</div>
                <div className={styles.value}>{labelPurpose(asset.purpose_category)}</div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Risk</div>
                <StatusLabel badge tone={riskTone(asset.risk_tier)}>
                  {labelTier(asset.risk_tier)}
                </StatusLabel>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Registered</div>
                <div className={styles.value}>
                  {asset.created_at ? new Date(asset.created_at).toLocaleDateString('en-GB') : '—'}
                </div>
              </div>
              <div className={styles.field}>
                <div className={styles.label}>Last updated</div>
                <div className={styles.value}>
                  {asset.updated_at ? new Date(asset.updated_at).toLocaleDateString('en-GB') : '—'}
                </div>
              </div>
            </div>
            {id ? (
              <>
                <AssetScopingFacts
                  systemId={id}
                  canWrite={!!canWriteRegistry}
                  scopingStatus={asset.scoping_status || 'unset'}
                  scopingFacts={(asset.scoping_facts as {
                    roles?: string[]
                    jurisdictions?: string[]
                    annex_iii?: string[]
                    personal_data?: boolean
                    special_category_data?: boolean
                    customer_facing?: boolean
                    significant_automated_decision?: boolean
                    prohibited_screen_cleared?: boolean | null
                    accountable_smf_name?: string | null
                    accountable_smf_ref?: string | null
                    intended_purpose?: string | null
                  }) || {}}
                  onSaved={() => void refresh()}
                  onOpenControls={() => {
                    setTab('controls')
                    setSearchParams({ tab: 'controls' }, { replace: true })
                  }}
                />
                <AssetObligationRecords
                  systemId={id}
                  canWrite={!!canWriteRegistry}
                  onSaved={() => void refresh()}
                />
              </>
            ) : null}
        </Section>
      ) : null}

      {tab === 'assessment' ? (
        <Section
          id="assessment"
          title={assessments.length === 0 ? 'Assessment' : undefined}
          description={
            assessments.length === 0
              ? 'Governance maturity history for this asset, plus initial and residual risk.'
              : undefined
          }
        >
          {assessments.length === 0 ? (
            <EmptyState
              title="No assessments yet"
              body="Run an assessment to evaluate this AI system's governance maturity across 7 domains, capture initial risk, and receive recommended controls from scoping."
              action={
                id ? (
                  <a href={assessmentUrl(id)}>
                    <Button>Run assessment</Button>
                  </a>
                ) : undefined
              }
            />
          ) : (
            <>
            {(() => {
              const latest = assessments[0]
              const initialBand = (
                latest?.initial_risk?.band ||
                latest?.risk_band ||
                'medium'
              ).toLowerCase()
              const wouldAddCount = Object.values(applicabilityByControl).filter(
                (a) => a === 'would_add',
              ).length
              // Assessment-recommended gaps count against coverage so residual
              // cannot look "done" while scoping still says controls are missing.
              const residualTotal = controls.length + wouldAddCount
              const residualPct = residualTotal
                ? Math.round((ctrlDone / residualTotal) * 100)
                : 0
              const residualBand = residualRiskBand(
                ctrlDone,
                residualTotal,
                initialBand,
                asset?.risk_tier,
              )
              const floorBand = residualRiskFloor(asset?.risk_tier, initialBand)
              const maturityPct = Math.max(0, Math.min(100, Number(latest?.overall_score) || 0))
              const residualHint =
                residualTotal === 0
                  ? 'Updates as controls and evidence progress'
                  : residualBand === floorBand && residualPct >= 70
                    ? `${ctrlDone} of ${residualTotal} controls · floor from ${labelTier(asset?.risk_tier)} tier`
                    : wouldAddCount > 0
                      ? `${ctrlDone} of ${residualTotal} controls · ${wouldAddCount} still recommended`
                      : `${ctrlDone} of ${controls.length} controls implemented`
              return (
                <>
                  <div className={styles.riskStrip} aria-label="Initial and residual risk">
                    <div className={styles.riskCell}>
                      <span className={styles.label}>Initial risk</span>
                      <span
                        className={clsx(
                          styles.riskWord,
                          riskBandTone(initialBand) === 'ok' && styles.toneOk,
                          riskBandTone(initialBand) === 'warn' && styles.toneWarn,
                          riskBandTone(initialBand) === 'risk' && styles.toneRisk,
                        )}
                      >
                        {labelRiskBand(initialBand)}
                      </span>
                      <div className={styles.riskCoverage}>
                        <ProgressMeter value={maturityPct} bare />
                        <span className={styles.riskHint}>
                          {latest?.overall_score != null
                            ? `Maturity ${Math.round(maturityPct)}%`
                            : 'Maturity not scored'}
                        </span>
                      </div>
                    </div>
                    <div className={styles.riskCell}>
                      <span className={styles.label}>Residual risk</span>
                      <span
                        className={clsx(
                          styles.riskWord,
                          riskBandTone(residualBand) === 'ok' && styles.toneOk,
                          riskBandTone(residualBand) === 'warn' && styles.toneWarn,
                          riskBandTone(residualBand) === 'risk' && styles.toneRisk,
                        )}
                      >
                        {labelRiskBand(residualBand)}
                      </span>
                      {residualTotal > 0 ? (
                        <div className={styles.riskCoverage}>
                          <ProgressMeter value={residualPct} bare />
                          <span className={styles.riskHint}>{residualHint}</span>
                        </div>
                      ) : (
                        <span className={styles.riskHint}>{residualHint}</span>
                      )}
                    </div>
                  </div>
                  {wouldAddCount > 0 ? (
                    <Notice
                      tone="warn"
                      title={`${wouldAddCount} control${wouldAddCount === 1 ? '' : 's'} recommended from scoping`}
                    >
                      These map to your regulatory obligations. Open Overview and choose Add required
                      controls.
                      <div className={styles.riskNoticeAction}>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setTab('overview')
                            setSearchParams({}, { replace: true })
                          }}
                        >
                          Open overview
                        </Button>
                      </div>
                    </Notice>
                  ) : null}
                </>
              )
            })()}
            {id ? <AssetRegulatoryChanges systemId={id} /> : null}
            <div className={styles.assessList}>
              {assessments.map((a, i) => {
                const band = a.risk_band || 'medium'
                const ss = a.section_scores || {}
                return (
                  <div key={a.id} className={styles.assessItem}>
                    <div className={styles.assessCard}>
                      <div className={styles.assessHead}>
                        <div className={styles.assessReading}>
                          <StatusLabel badge tone={bandTone(band)}>
                            {BAND_LABELS[band] || band}
                          </StatusLabel>
                          {i === 0 ? <span className={styles.latestMark}>Latest</span> : null}
                        </div>
                        <div className={styles.assessStatus}>
                          <span className={styles.statusWord}>{labelAssessStatus(a.status)}</span>
                          <span className={styles.assessDate}>
                            {a.requested_at
                              ? new Date(a.requested_at).toLocaleString('en-GB', {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </span>
                        </div>
                      </div>
                      {Object.keys(ss).length ? (
                        <div className={styles.domList}>
                          {Object.entries(ss).map(([k, v], j) => {
                            const pct = Math.max(0, Math.min(100, Number(v.score) || 0))
                            const risk = domainRisk(pct)
                            return (
                              <div key={k} className={styles.domRow}>
                                <span className={styles.domLabel}>{v.title || k}</span>
                                <div className={styles.domTrack}>
                                  <span
                                    className={styles.domFill}
                                    style={{ width: `${pct}%`, '--i': j } as CSSProperties}
                                  />
                                </div>
                                <span className={styles.domPct}>{Math.round(pct)}%</span>
                                <span className={`${styles.domRisk} ${risk.cls}`}>{risk.lbl}</span>
                              </div>
                            )
                          })}
                        </div>
                      ) : null}
                      <div className={styles.assessMeta}>
                        <div className={styles.assessMetaCell}>
                          <span className={styles.label}>Submitted by</span>
                          <span className={styles.value}>
                            {(a.requested_by && auditNames[a.requested_by]) || 'Unknown'}
                          </span>
                        </div>
                        <div className={styles.assessMetaCell}>
                          <span className={styles.label}>Sector</span>
                          <span className={styles.value}>{a.sector || 'Not set'}</span>
                        </div>
                        <div className={styles.assessMetaCell}>
                          <span className={styles.label}>Review state</span>
                          <span className={styles.value}>{labelAssessStatus(a.status)}</span>
                        </div>
                      </div>
                    </div>
                    <aside className={styles.assessFoot}>
                      <div className={styles.assessActions}>
                        {isPaidTier ? (
                          <a href={systemReportUrl(a.id)} target="_blank" rel="noreferrer">
                            <Button size="sm">View report</Button>
                          </a>
                        ) : (
                          <Link to="/plans">
                            <Button variant="ghost" size="sm">
                              Upgrade to view report
                            </Button>
                          </Link>
                        )}
                        {i === 0 && id ? (
                          <a href={assessmentUrl(id)}>
                            <Button variant="ghost" size="sm">
                              New assessment
                            </Button>
                          </a>
                        ) : null}
                      </div>
                      {a.tier_validation?.mismatch ? (
                        <Notice tone="warn">
                          {a.tier_validation.message ||
                            'Risk tier mismatch detected. RegAnchor recommends reviewing the classification.'}
                        </Notice>
                      ) : null}
                      {a.client_notes ? <Notice>{a.client_notes}</Notice> : null}
                      {a.status === 'controls_issued' ? (
                        <Notice title="Assessment reviewed" tone="quiet">
                          {a.mla_notes ||
                            'This assessment was reviewed. Required controls come from confirmed scoping facts on Overview, or from the Controls catalogue.'}
                          {a.completed_at
                            ? ` Completed by ${(a.completed_by && auditNames[a.completed_by]) || 'RegAnchor'}, ${new Date(a.completed_at).toLocaleString('en-GB')}.`
                            : ''}
                        </Notice>
                      ) : null}
                      {a.status === 'submitted' && i === 0 ? (
                        <Notice tone="quiet" title="Next step">
                          Scoping facts from this run are on Overview. Add any recommended controls there, then
                          operate evidence on the Controls tab. Residual risk updates as coverage improves.
                        </Notice>
                      ) : null}
                    </aside>
                  </div>
                )
              })}
            </div>
            </>
          )}
        </Section>
      ) : null}

      {tab === 'controls' ? (
        <Section
          id="controls"
          title={controls.length === 0 ? 'Controls' : undefined}
          description={
            controls.length === 0
              ? 'Controls required for this asset from scoping facts and assessments.'
              : undefined
          }
        >
          {controls.length === 0 ? (
            <EmptyState
              title="No controls yet"
              body="Confirm scoping facts on Overview, then Add required controls (mapped to your regulatory obligations). You can also adopt organisation-level controls from Controls → Catalogue."
              action={
                id ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setTab('overview')
                      setSearchParams({}, { replace: true })
                    }}
                  >
                    Open overview
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className={styles.ctrlStack}>
                {Object.keys(applicabilityByControl).length > 0 ||
                controls.some((c) => c.triggered_by === 'applicability') ? (
                  <Notice tone="quiet" title="Control source">
                    <strong>From scoping</strong> was added for current facts.{' '}
                    <strong>Matches facts</strong> is already required by those facts.{' '}
                    <strong>Extra</strong> stays on the asset but is not required by current facts.{' '}
                    <strong>Added manually</strong> came from the catalogue.
                  </Notice>
                ) : null}
                <div className={styles.ctrlSummary}>
                  <div className={styles.ctrlSummaryRow}>
                    <div className={styles.ctrlPct}>{ctrlPct}%</div>
                    <div className={styles.ctrlCount}>
                      {ctrlDone} of {controls.length} controls implemented
                    </div>
                    {canWriteRegistry &&
                    controls.some((c) => controlHasAutomatedTest(c.governance_controls?.control_number)) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        pending={runTestsBusy}
                        onClick={() => void runAutomatedTests()}
                      >
                        Run tests now
                      </Button>
                    ) : null}
                  </div>
                  <ProgressMeter value={ctrlPct} bare />
                </div>
                {controlGroups.map((group) => (
                  <div key={group.key} className={styles.ctrlGroup}>
                    <div className={styles.ctrlGroupTitle}>{group.label}</div>
                    <Ledger flush>
                      {group.items.map((c) => {
                        const code = controlCode(c.governance_controls?.control_number, c.governance_controls?.reference)
                        const title = c.governance_controls?.title || 'Control'
                        const assignee =
                          (c.assigned_to && assigneeNames[c.assigned_to]) || 'Unassigned'
                        const applyAction = c.control_id ? applicabilityByControl[c.control_id] : undefined
                        const evRow = evidenceByAssignment[c.id]
                        const evidenceState = evRow?.evidence_state
                        const evidenceLabel = evidenceState ? EVIDENCE_STATE_LABEL[evidenceState] || null : null
                        const testState = evRow?.test_state
                        const testLabel =
                          testState && testState !== 'none' ? TEST_STATE_LABEL[testState] || null : null
                        const source =
                          c.triggered_by === 'applicability'
                            ? 'From scoping'
                            : applyAction === 'matched'
                              ? 'Matches facts'
                              : applyAction === 'assigned_not_required'
                                ? c.triggered_by === 'assessment'
                                  ? 'Extra · from assessment'
                                  : c.triggered_by === 'manual'
                                    ? 'Extra · added manually'
                                    : 'Extra'
                                : c.triggered_by === 'assessment'
                                  ? 'From assessment'
                                  : c.triggered_by === 'manual'
                                    ? 'Added manually'
                                    : null
                        return (
                          <LedgerRow
                            key={c.id}
                            title={code ? `${code} ${title}` : title}
                            description={[assignee, source, evidenceLabel, testLabel].filter(Boolean).join(' · ')}
                            meta={<StatusLabel tone={ctrlTone(c.status)}>{labelCtrlStatus(c.status)}</StatusLabel>}
                            onClick={() =>
                              navigate(`/controls/${c.id}`, {
                                state: {
                                  from: 'registry',
                                  assetId: id,
                                  assetName: name,
                                },
                              })
                            }
                          />
                        )
                      })}
                    </Ledger>
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>
      ) : null}

      {tab === 'connection' ? (
        <Section
          id="connection"
          title={showConnIntro ? 'Connection' : undefined}
          description={showConnIntro ? 'Attach the runtime key this asset uses, then verify connectivity.' : undefined}
        >
          {!provider ? (
            <EmptyState
              title="No provider on this asset"
              body="Set a provider on Overview (Edit), then return here to connect a runtime key."
              action={
                canWriteRegistry ? (
                  <Button variant="ghost" onClick={openEdit}>
                    Edit asset
                  </Button>
                ) : undefined
              }
            />
          ) : isBedrock ? (
            <BedrockConnection
              assetId={id || ''}
              assetModel={asset?.model_name}
              assetModelLabel={modelDisplayName(provider, asset?.model_name) || undefined}
              conn={conn}
              canManage={canDeleteRegistry}
              onChanged={refresh}
              onToast={pushToast}
              gateway={gatewayCard}
              activity={gatewayActivity}
            />
          ) : !connectorReady ? (
            <EmptyState
              icon={Plug}
              title="No connector yet"
              body={`${labelProvider(provider, providerRow?.name)} is recorded on this asset. A live key connection isn't available for this provider yet, so set it up from Connect at organisation level.`}
            />
          ) : (
            <div className={styles.connWrap}>
              <div className={styles.connGrid}>
                <section className={styles.connCard} id="connection">
                  <header className={styles.cardHead}>
                    <div className={styles.cardHeadMain}>
                      <BrandIcon slug={provider} size={16} title={labelProvider(provider)} />
                      <span className={styles.cardTitle}>{labelProvider(provider)}</span>
                    </div>
                    <StatusLabel badge tone={connected ? 'ok' : conn?.status === 'error' ? 'risk' : 'warn'}>
                      {connectionLabel(conn?.status)}
                    </StatusLabel>
                  </header>
                  <div className={styles.cardBody}>
                    <dl className={styles.kv}>
                      <dt>Model</dt>
                      <dd>{modelDisplayName(provider, asset?.model_name) || 'Not set'}</dd>
                      <dt>Verified</dt>
                      <dd className={styles.kvNum}>
                        {conn?.last_verified_at ? fmtDateTime(conn.last_verified_at) : 'Not yet'}
                      </dd>
                      {isAnthropic ? (
                        <>
                          <dt>Admin key</dt>
                          <dd className={styles.kvSplit}>
                            <StatusLabel tone={hasAdmin ? 'ok' : 'warn'}>
                              {hasOrgAdmin ? 'Connected' : hasLegacyAdmin ? 'On asset' : 'Not connected'}
                            </StatusLabel>
                            <Link to="/organisation" className={styles.cardLink}>
                              {hasAdmin ? 'Manage' : 'Connect'}
                            </Link>
                          </dd>
                        </>
                      ) : null}
                    </dl>

                    {conn?.last_error ? <Notice tone="risk">{conn.last_error}</Notice> : null}

                    <div className={styles.cardSection}>
                      <div className={styles.sectionLabel}>Runtime key</div>
                      <p className={styles.connHint}>
                        Calls from this asset authenticate with this key. Stored in Vault and never shown again.
                      </p>
                      {canDeleteRegistry ? (
                        <>
                          <input
                            className={styles.secret}
                            type="text"
                            autoComplete="off"
                            spellCheck={false}
                            aria-label="Runtime API key"
                            placeholder={connected ? 'Paste a new key to replace' : 'Paste runtime API key'}
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                          />
                          <div className={styles.actions}>
                            <Button size="sm" onClick={() => void connectRuntime()} pending={busy === 'connect'}>
                              {connected ? 'Replace key' : 'Connect key'}
                            </Button>
                            {connected || conn?.status === 'error' || conn?.status === 'pending' ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void testConnection()}
                                pending={busy === 'test'}
                              >
                                Live check
                              </Button>
                            ) : null}
                            {connected ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void revokeRuntime()}
                                pending={busy === 'revoke'}
                              >
                                Revoke
                              </Button>
                            ) : null}
                          </div>
                        </>
                      ) : (
                        <p className={styles.connHint}>Only Workspace admins and admins can manage runtime keys.</p>
                      )}
                    </div>
                  </div>
                </section>

                <section className={styles.connCard} id="usage">
                  <header className={styles.cardHead}>
                    <span className={styles.cardTitle}>Provider usage</span>
                    {isAnthropic && hasAdmin ? (
                      <div className={styles.insightsActions}>
                        <select
                          className={styles.select}
                          aria-label="Usage window"
                          value={insightsWindow}
                          onChange={(e) => setInsightsWindow(Number(e.target.value))}
                        >
                          {[7, 30, 90].map((d) => (
                            <option key={d} value={d}>
                              {d}d
                            </option>
                          ))}
                        </select>
                        {canDeleteRegistry ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            pending={busy === 'insights'}
                            onClick={() => void refreshInsights()}
                          >
                            Refresh
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </header>
                  <div className={styles.cardBody}>
                    {!isAnthropic ? (
                      <p className={styles.connHint}>Provider usage and spend are available for Anthropic assets today.</p>
                    ) : !hasAdmin ? (
                      <p className={styles.connHint}>
                        Connect an organisation Admin key to see token usage and estimated spend for this asset.
                      </p>
                    ) : !insights ? (
                      <p className={styles.connHint}>
                        No {insightsWindow}-day snapshot yet.{' '}
                        {canDeleteRegistry ? 'Refresh to pull usage from Anthropic.' : 'An admin can refresh it.'}
                      </p>
                    ) : insights.scope !== 'asset' ? (
                      <p className={styles.connHint}>
                        Runtime key not matched yet. Run a live check, send a call, wait a few minutes, then refresh.
                      </p>
                    ) : insightsUsageFetchFailed(insights) &&
                      !(insights.usage && (insights.usage.total_tokens || 0) > 0) ? (
                      <p className={styles.connHint}>Admin usage is temporarily unavailable. Try refresh shortly.</p>
                    ) : (
                      <>
                        <div className={styles.usageStats}>
                          <div>
                            <div className={styles.connMetaLabel}>Tokens</div>
                            <div className={styles.insightValue}>
                              <CountUp value={Number(insights.usage?.total_tokens || 0)} format={fmtProviderTokens} />
                            </div>
                          </div>
                          {insights.estimated_asset_usd != null && insights.estimated_asset_usd !== '' ? (
                            <div>
                              <div className={styles.connMetaLabel}>Est. spend</div>
                              <div className={styles.insightValue}>
                                <CountUp value={Number(insights.estimated_asset_usd) || 0} format={fmtUsdExact} />
                              </div>
                            </div>
                          ) : null}
                        </div>
                        <UsageBars
                          bars={providerBars.length ? providerBars : emptyBars(insightsWindow)}
                          formatValue={fmtProviderTokens}
                          label={`Daily tokens over the last ${insightsWindow} days`}
                          emptyLabel={
                            providerBars.length
                              ? 'No usage in this window'
                              : canDeleteRegistry
                                ? 'Refresh to load daily usage'
                                : 'Daily usage appears after the next refresh'
                          }
                        />
                        {insights.usage?.by_model?.length ? (
                          <div className={styles.cardSection}>
                            <div className={styles.sectionLabel}>Models</div>
                            <ul className={styles.insightList}>
                              {insights.usage.by_model.slice(0, 3).map((row) => (
                                <li key={row.model}>
                                  <span className={styles.gwModel}>{prettyModel(provider, row.model)}</span>
                                  <span className={styles.insightNum}>{fmtProviderTokens(row.total_tokens)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        <p className={styles.connHint}>
                          Anthropic&apos;s own usage report, a few minutes behind and updated when an admin refreshes.
                          Live request figures are on the Monitoring page.
                        </p>
                      </>
                    )}
                  </div>
                  {insights?.refreshed_at ? (
                    <footer className={styles.cardFoot}>
                      <span>List-price estimate</span>
                      <span>Updated {relativeAgo(insights.refreshed_at)}</span>
                    </footer>
                  ) : null}
                </section>

                {gatewayCard}
              </div>

              {gatewayActivity}
            </div>
          )}
        </Section>
      ) : null}

      {tab === 'audit' ? (
        <Section id="audit">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ra-text-2)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeOrgAudit}
                onChange={async (e) => {
                  const next = e.target.checked
                  setIncludeOrgAudit(next)
                  if (next && orgAudit === null && org?.id) {
                    const { data: rows } = await sb
                      .from('registry_audit_log')
                      .select('id,action,entity_type,entity_id,changes,user_id,created_at')
                      .eq('org_id', org.id)
                      .eq('entity_type', 'organisation')
                      .order('created_at', { ascending: false })
                      .limit(30)
                    const list = (rows as AuditEntry[]) || []
                    setOrgAudit(list)
                    const missing = Array.from(
                      new Set(list.map((r) => r.user_id).filter((u): u is string => Boolean(u && !auditNames[u]))),
                    )
                    if (missing.length) {
                      const { data: profiles } = await sb.from('profiles').select('id,full_name,email').in('id', missing)
                      if (profiles?.length) {
                        setAuditNames((prev) => {
                          const merged = { ...prev }
                          for (const p of profiles as Array<{ id: string; full_name?: string | null; email?: string | null }>) {
                            merged[p.id] = p.full_name?.trim() || p.email?.trim() || 'Team member'
                          }
                          return merged
                        })
                      }
                    }
                  }
                }}
              />
              Include organisation policy changes
            </label>
          </div>
          {(() => {
            const combined = includeOrgAudit && orgAudit
              ? [...audit, ...orgAudit].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
              : audit
            if (combined.length === 0) {
              return <EmptyState title="No audit entries" body="Entries are created automatically on system changes." />
            }
            return (
              <Timeline
                items={combined.map((entry) => {
                  const a = formatAuditPlain(entry, auditNames)
                  const isOrg = (entry as AuditEntry & { entity_type?: string | null }).entity_type === 'organisation'
                  return {
                    id: entry.id,
                    title: a.text,
                    meta: [
                      isOrg ? 'Organisation policy' : null,
                      a.who,
                      entry.created_at ? new Date(entry.created_at).toLocaleString('en-GB') : null,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                    tone: 'info' as const,
                  }
                })}
              />
            )
          })()}
        </Section>
      ) : null}

      <Drawer
        open={editOpen}
        title="Edit asset"
        onClose={() => setEditOpen(false)}
        actions={
          <>
            {canDeleteRegistry ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setEditOpen(false)
                  void openDelete()
                }}
              >
                Remove from registry
              </Button>
            ) : null}
            <Button onClick={() => void submitEdit()} pending={editBusy}>
              Save changes
            </Button>
          </>
        }
      >
        <p className={styles.drawerSub}>{asset?.name}</p>
        <AssetFormFields
          form={editForm}
          providers={providers}
          members={orgMembers}
          error={editError}
          onChange={setEditForm}
        />
      </Drawer>

      <Drawer open={deleteOpen} title="Remove from registry" onClose={() => setDeleteOpen(false)}>
        <div className={styles.deletePanel}>
          <p className={styles.slotCopy}>
            {deleteError && !deletePreview
              ? deleteError
              : deletePreview?.pending_request
                ? 'A deletion request is already pending RegAnchor review.'
                : deletePreview?.requires_review
                  ? 'This asset has governance history. Deletion will be submitted to RegAnchor for review. A recoverable archive is kept for 30 days after approval.'
                  : deletePreview
                    ? 'Permanently remove this asset from your active registry. A recoverable archive is kept for 30 days.'
                    : 'Loading…'}
          </p>
          {deletePreview && !deletePreview.pending_request ? (
            <>
              <label className={styles.fieldBlock}>
                <span>Reason</span>
                <select
                  className={styles.input}
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                >
                  <option value="">Select reason</option>
                  {DELETE_REASON_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              {!deletePreview.requires_review ? (
                <label className={styles.fieldBlock}>
                  <span>Type asset name to confirm</span>
                  <input
                    className={styles.input}
                    value={deleteConfirmName}
                    onChange={(e) => setDeleteConfirmName(e.target.value)}
                    placeholder={deletePreview.system_name || asset?.name}
                    autoComplete="off"
                  />
                </label>
              ) : null}
              {deleteError ? <div className={styles.bannerRisk}>{deleteError}</div> : null}
              <Button onClick={() => void confirmDelete()} pending={busy === 'delete'}>
                Confirm deletion
              </Button>
            </>
          ) : null}
        </div>
      </Drawer>

      <ToastStack items={toasts} onDismiss={dismissToast} />
    </PageFrame>
  )
}
