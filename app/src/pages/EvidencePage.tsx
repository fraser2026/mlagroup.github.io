import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import {
  BrandLoader,
  Button,
  EmptyState,
  FilterBar,
  Ledger,
  LedgerRow,
  MetricStrip,
  PageFrame,
  PageHeader,
  Section,
  StatusLabel,
  Tabs,
  ToastStack,
} from '../ui'
import type { Metric, StatusTone, ToastItem } from '../ui'
import { usePageChrome } from '../ui/shellChrome'
import { useAuth } from '../auth/AuthProvider'
import { controlCode } from '../lib/registry'
import { sb } from '../lib/supabase'
import styles from './EvidencePage.module.css'

type AssignmentJoin = {
  id: string
  system_id?: string | null
  governance_controls?: {
    title?: string | null
    control_number?: string | number | null
    reference?: string | null
  } | {
    title?: string | null
    control_number?: string | number | null
    reference?: string | null
  }[] | null
  ai_systems?: { name?: string | null } | { name?: string | null }[] | null
}

type TestResultRow = {
  id: string
  control_assignment_id: string
  test_key: string
  status: 'pass' | 'fail' | 'error' | 'inconclusive'
  summary: string
  checked_at: string
  fresh_until: string
  source: 'scheduled' | 'manual'
  control_assignments?: AssignmentJoin | AssignmentJoin[] | null
}

type UploadRow = {
  id: string
  control_assignment_id: string
  file_name: string
  file_path: string
  uploaded_at?: string | null
  review_status?: 'submitted' | 'accepted' | 'changes_requested' | null
  review_note?: string | null
  reviewed_at?: string | null
  control_assignments?: AssignmentJoin | AssignmentJoin[] | null
}

function asOne<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null
  return Array.isArray(v) ? v[0] || null : v
}

function testBadge(r: TestResultRow): { tone: StatusTone; label: string; state: 'passing' | 'failing' | 'stale' | 'inconclusive' | 'error' } {
  const isStale = (r.status === 'pass' || r.status === 'fail') && new Date(r.fresh_until).getTime() < Date.now()
  if (isStale) return { tone: 'warn', label: 'Stale', state: 'stale' }
  if (r.status === 'pass') return { tone: 'ok', label: 'Passing', state: 'passing' }
  if (r.status === 'fail') return { tone: 'risk', label: 'Failing', state: 'failing' }
  if (r.status === 'error') return { tone: 'risk', label: 'Error', state: 'error' }
  return { tone: 'neutral', label: 'Not testable', state: 'inconclusive' }
}

const UPLOAD_BADGE: Record<string, { tone: StatusTone; label: string }> = {
  accepted: { tone: 'ok', label: 'Accepted' },
  submitted: { tone: 'neutral', label: 'In review' },
  changes_requested: { tone: 'warn', label: 'Changes requested' },
}

function assignmentMeta(raw?: AssignmentJoin | AssignmentJoin[] | null) {
  const a = asOne(raw)
  const gc = asOne(a?.governance_controls)
  const sys = asOne(a?.ai_systems)
  const code = controlCode(gc?.control_number, gc?.reference)
  const title = gc?.title || 'Control'
  const controlLabel = code ? `${code} ${title}` : title
  const scopeLabel = sys?.name || (a?.system_id ? 'Asset control' : 'Organisation-level')
  return { controlLabel, scopeLabel }
}

function fmtDate(iso?: string | null) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function EvidencePage() {
  const navigate = useNavigate()
  const { org, canWriteRegistry } = useAuth()
  const orgId = org?.id || null

  const [tab, setTab] = useState<'tests' | 'documents'>('tests')
  const [search, setSearch] = useState('')
  const [tests, setTests] = useState<TestResultRow[]>([])
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])

  usePageChrome({
    title: 'Evidence',
    breadcrumbs: [{ label: 'Evidence' }],
  })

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

  async function loadAll() {
    if (!orgId) {
      setLoading(false)
      return
    }
    const [{ data: testRows }, { data: uploadRows }] = await Promise.all([
      sb
        .from('control_test_results')
        .select(
          'id,control_assignment_id,test_key,status,summary,checked_at,fresh_until,source,control_assignments(id,system_id,governance_controls(control_number,reference,title),ai_systems(name))',
        )
        .eq('org_id', orgId)
        .order('checked_at', { ascending: false })
        .limit(250),
      sb
        .from('evidence_uploads')
        .select(
          'id,control_assignment_id,file_name,file_path,uploaded_at,review_status,review_note,reviewed_at,control_assignments(id,system_id,governance_controls(control_number,reference,title),ai_systems(name))',
        )
        .eq('org_id', orgId)
        .order('uploaded_at', { ascending: false })
        .limit(250),
    ])

    setTests((testRows as unknown as TestResultRow[]) || [])
    setUploads((uploadRows as unknown as UploadRow[]) || [])
    setLoading(false)
  }

  useEffect(() => {
    void loadAll()
  }, [orgId])

  async function viewDocument(filePath: string) {
    const { data, error: urlErr } = await sb.storage
      .from('governance-reports')
      .createSignedUrl(filePath, 3600)
    if (urlErr || !data?.signedUrl) {
      pushToast(urlErr?.message || 'Could not open document.')
      return
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  async function runAllTests() {
    if (!orgId || !canWriteRegistry || running) return
    setRunning(true)
    try {
      const { data: ran, error: runErr } = await sb.rpc('run_control_tests', {
        p_org_id: orgId,
        p_system_id: null,
        p_source: 'manual',
      })
      if (runErr) {
        pushToast(runErr.message || 'Could not run automated tests.')
        return
      }
      const { data: ranGuardrails } = await sb.rpc('run_guardrail_control_tests', {
        p_org_id: orgId,
        p_system_id: null,
        p_source: 'manual',
      })
      await loadAll()
      const count = (Array.isArray(ran) ? ran.length : 0) + (Array.isArray(ranGuardrails) ? ranGuardrails.length : 0)
      pushToast(
        count > 0
          ? `Ran ${count} automated control test${count === 1 ? '' : 's'}.`
          : 'No automated tests configured for your controls yet.',
      )
    } finally {
      setRunning(false)
    }
  }

  // Latest test result per control assignment (since tests are ordered checked_at desc).
  const latestTests = useMemo(() => {
    const seen = new Set<string>()
    const out: TestResultRow[] = []
    for (const r of tests) {
      if (seen.has(r.control_assignment_id)) continue
      seen.add(r.control_assignment_id)
      out.push(r)
    }
    return out
  }, [tests])

  const metrics: Metric[] = useMemo(() => {
    let passing = 0
    let attention = 0
    for (const r of latestTests) {
      const s = testBadge(r).state
      if (s === 'passing') passing += 1
      else if (s === 'failing' || s === 'stale' || s === 'error') attention += 1
    }
    const accepted = uploads.filter((u) => u.review_status === 'accepted').length
    const pending = uploads.filter((u) => !u.review_status || u.review_status === 'submitted').length
    return [
      { id: 'passing', label: 'Passing tests', value: passing },
      { id: 'attention', label: 'Failing or stale', value: attention },
      { id: 'reviewed', label: 'Reviewed documents', value: accepted },
      { id: 'pending', label: 'Awaiting review', value: pending },
    ]
  }, [latestTests, uploads])

  const filteredTests = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return latestTests
    return latestTests.filter((r) => {
      const { controlLabel, scopeLabel } = assignmentMeta(r.control_assignments)
      const badge = testBadge(r).label
      return `${controlLabel} ${scopeLabel} ${r.summary} ${badge}`.toLowerCase().includes(q)
    })
  }, [latestTests, search])

  const filteredUploads = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return uploads
    return uploads.filter((u) => {
      const { controlLabel, scopeLabel } = assignmentMeta(u.control_assignments)
      const badge = (UPLOAD_BADGE[u.review_status || 'submitted'] || UPLOAD_BADGE.submitted).label
      return `${u.file_name} ${controlLabel} ${scopeLabel} ${badge} ${u.review_note || ''}`
        .toLowerCase()
        .includes(q)
    })
  }, [uploads, search])

  if (loading) {
    return (
      <PageFrame>
        <PageHeader
          title="Evidence"
          description="Automated control test results and uploaded documents across your organisation."
        />
        <BrandLoader fill label="Loading evidence" />
      </PageFrame>
    )
  }

  return (
    <PageFrame>
      <PageHeader
        title="Evidence"
        description="Automated control test results and uploaded documents across your organisation."
        actions={
          canWriteRegistry ? (
            <Button variant="primary" size="md" pending={running} onClick={() => void runAllTests()}>
              Run all tests now
            </Button>
          ) : undefined
        }
      />

      <Section id="summary">
        <MetricStrip items={metrics} />
      </Section>

      <Section id="ledger">
        <div className={styles.controls}>
          <Tabs
            items={[
              { id: 'tests', label: 'Automated tests', count: latestTests.length },
              { id: 'documents', label: 'Uploaded documents', count: uploads.length },
            ]}
            value={tab}
            onChange={(next) => setTab(next as 'tests' | 'documents')}
          />
          <FilterBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder={tab === 'tests' ? 'Filter automated tests…' : 'Filter uploaded documents…'}
          />
        </div>

        {tab === 'tests' ? (
          filteredTests.length === 0 ? (
            <EmptyState
              title={latestTests.length === 0 ? 'No automated tests run yet' : 'No matching tests'}
              body={
                latestTests.length === 0
                  ? 'Run automated tests to check inventory coverage, model monitoring, guardrails and security evaluation suites across your controls.'
                  : 'Try a different search term.'
              }
              action={
                latestTests.length === 0 && canWriteRegistry ? (
                  <Button variant="primary" pending={running} onClick={() => void runAllTests()}>
                    Run all tests now
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Ledger flush>
              {filteredTests.map((r) => {
                const { controlLabel, scopeLabel } = assignmentMeta(r.control_assignments)
                const badge = testBadge(r)
                const when = fmtDate(r.checked_at)
                const src = r.source === 'scheduled' ? 'Scheduled' : 'Manual'
                return (
                  <LedgerRow
                    key={r.id}
                    title={`${controlLabel} · ${scopeLabel}`}
                    description={`${r.summary} · Checked ${when} (${src})`}
                    meta={<StatusLabel tone={badge.tone}>{badge.label}</StatusLabel>}
                    onClick={() => navigate(`/controls/${r.control_assignment_id}`)}
                  />
                )
              })}
            </Ledger>
          )
        ) : filteredUploads.length === 0 ? (
          <EmptyState
            title={uploads.length === 0 ? 'No evidence documents uploaded yet' : 'No matching documents'}
            body={
              uploads.length === 0
                ? 'Open any control to upload policies, procedures, approvals or other supporting documents.'
                : 'Try a different search term.'
            }
            action={
              uploads.length === 0 ? (
                <Button variant="ghost" onClick={() => navigate('/controls')}>
                  Go to controls
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Ledger flush>
            {filteredUploads.map((u) => {
              const { controlLabel, scopeLabel } = assignmentMeta(u.control_assignments)
              const badge = UPLOAD_BADGE[u.review_status || 'submitted'] || UPLOAD_BADGE.submitted
              const parts = [
                controlLabel,
                scopeLabel,
                u.uploaded_at ? `Uploaded ${fmtDate(u.uploaded_at)}` : null,
                u.reviewed_at && u.review_status !== 'submitted'
                  ? `Reviewed ${fmtDate(u.reviewed_at)} by RegAnchor`
                  : null,
                u.review_note || null,
              ].filter(Boolean)
              return (
                <LedgerRow
                  key={u.id}
                  title={u.file_name}
                  description={parts.join(' · ')}
                  meta={
                    <span className={styles.rowMeta}>
                      <StatusLabel tone={badge.tone}>{badge.label}</StatusLabel>
                      <Button variant="ghost" size="sm" onClick={() => void viewDocument(u.file_path)}>
                        View file
                        <ArrowUpRight size={13} aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate(`/controls/${u.control_assignment_id}`)}
                      >
                        Control
                      </Button>
                    </span>
                  }
                />
              )
            })}
          </Ledger>
        )}
      </Section>

      <ToastStack items={toasts} onDismiss={dismissToast} />
    </PageFrame>
  )
}
