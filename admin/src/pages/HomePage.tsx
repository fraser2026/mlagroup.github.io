import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  BrandLoader,
  Button,
  Ledger,
  LedgerRow,
  MetricStrip,
  Notice,
  PageFrame,
  PageHeader,
  Section,
} from '@ra/ui'
import type { Metric } from '@ra/ui'
import { usePageChrome } from '@ra/ui/shellChrome'
import { sb } from '../lib/supabase'
import { fmtWhen, loadPeople, type Person } from '../lib/clientWork'
import styles from './Overview.module.css'

type Counts = {
  clients: number
  demos: number
  pendingPosture: number
  openSupport: number
  evidenceReview: number
}

type RecentAudit = {
  id: string
  actor_id: string | null
  actor_role: string | null
  org_id: string | null
  action: string
  reason: string | null
  created_at: string
}

function auditLabel(action: string) {
  switch (action) {
    case 'posture_request_approved':
      return 'Approved prompt capture request'
    case 'posture_request_declined':
      return 'Declined prompt capture request'
    case 'prompt_capture_enabled':
      return 'Switched on prompt capture'
    case 'prompt_capture_disabled':
      return 'Switched off prompt capture'
    case 'prompt_capture_retention_changed':
      return 'Changed prompt capture retention'
    default:
      return action.replace(/_/g, ' ')
  }
}

export function HomePage() {
  usePageChrome({ title: 'Overview', breadcrumbs: [{ label: 'Overview' }] })
  const navigate = useNavigate()

  const [counts, setCounts] = useState<Counts | null>(null)
  const [recent, setRecent] = useState<RecentAudit[]>([])
  const [orgNames, setOrgNames] = useState<Map<string, string>>(new Map())
  const [people, setPeople] = useState<Map<string, Person>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [auditDenied, setAuditDenied] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [orgsRes, postureRes, supportRes, evidenceRes, auditRes] = await Promise.all([
        sb.from('organisations').select('id,is_demo'),
        sb
          .from('org_posture_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
        sb.from('support_requests').select('id', { count: 'exact', head: true }).eq('status', 'open'),
        sb
          .from('evidence_uploads')
          .select('id', { count: 'exact', head: true })
          .eq('review_status', 'submitted'),
        sb
          .from('admin_audit_log')
          .select('id,actor_id,actor_role,org_id,action,reason,created_at')
          .order('created_at', { ascending: false })
          .limit(8),
      ])

      if (orgsRes.error) throw orgsRes.error
      if (postureRes.error) throw postureRes.error
      if (supportRes.error) throw supportRes.error
      if (evidenceRes.error) throw evidenceRes.error

      const orgs = (orgsRes.data as { id: string; is_demo: boolean }[]) || []
      setCounts({
        clients: orgs.filter((o) => !o.is_demo).length,
        demos: orgs.filter((o) => o.is_demo).length,
        pendingPosture: postureRes.count || 0,
        openSupport: supportRes.count || 0,
        evidenceReview: evidenceRes.count || 0,
      })

      // RLS returns empty for non-founders; confirm role so we hide the section cleanly.
      const { data: authData } = await sb.auth.getUser()
      const uid = authData.user?.id
      let isFounder = false
      if (uid) {
        const { data: roleRow } = await sb
          .from('mla_staff_roles')
          .select('role')
          .eq('user_id', uid)
          .maybeSingle()
        isFounder = roleRow?.role === 'founder'
      }
      if (!isFounder || auditRes.error) {
        setAuditDenied(true)
        setRecent([])
      } else {
        setAuditDenied(false)
        const rows = (auditRes.data as RecentAudit[]) || []
        setRecent(rows)
        const orgIds = [...new Set(rows.map((r) => r.org_id).filter(Boolean))] as string[]
        const [orgMapRes, peopleMap] = await Promise.all([
          orgIds.length
            ? sb.from('organisations').select('id,name').in('id', orgIds)
            : Promise.resolve({ data: [] }),
          loadPeople(rows.map((r) => r.actor_id)),
        ])
        setOrgNames(
          new Map(((orgMapRes.data as { id: string; name: string }[]) || []).map((o) => [o.id, o.name])),
        )
        setPeople(peopleMap)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load overview.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const metrics: Metric[] = counts
    ? [
        {
          id: 'clients',
          label: 'Client organisations',
          value: counts.clients,
          hint: counts.demos ? `${counts.demos} demo` : 'Excluding demos',
        },
        {
          id: 'posture',
          label: 'Posture requests',
          value: counts.pendingPosture,
          hint: 'Pending review',
          tone: counts.pendingPosture ? 'warn' : 'default',
        },
        {
          id: 'support',
          label: 'Support requests',
          value: counts.openSupport,
          hint: 'Open',
          tone: counts.openSupport ? 'warn' : 'default',
        },
        {
          id: 'evidence',
          label: 'Evidence to review',
          value: counts.evidenceReview,
          hint: 'Submitted',
          tone: counts.evidenceReview ? 'warn' : 'default',
        },
      ]
    : []

  const needsAttention =
    !!counts && (counts.pendingPosture > 0 || counts.openSupport > 0 || counts.evidenceReview > 0)

  return (
    <PageFrame>
      <PageHeader
        title="Control Centre"
        description="What needs attention across client organisations, plus the methodology and scoring catalogues that power RegAnchor."
      />

      {error ? <Notice tone="risk">{error}</Notice> : null}

      <Section
        id="attention"
        title="Needs attention"
        description="Live counts across real client work. Demo organisations are excluded from the client total."
      >
        {loading || !counts ? (
          <BrandLoader fill label="Loading overview" />
        ) : (
          <div className={styles.stack}>
            <MetricStrip items={metrics} className={styles.metrics} />
            {!needsAttention ? (
              <p className={styles.body}>Nothing waiting. Open Organisations when you need to inspect a client.</p>
            ) : null}
            <div className={styles.links}>
              {counts.pendingPosture > 0 ? (
                <Button size="sm" onClick={() => navigate('/requests')}>
                  Review posture requests
                </Button>
              ) : null}
              {counts.openSupport > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => navigate('/requests')}>
                  Open support requests
                </Button>
              ) : null}
              {counts.evidenceReview > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => navigate('/evidence')}>
                  Review evidence
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => navigate('/organisations')}>
                Organisations
              </Button>
              {!auditDenied ? (
                <Button size="sm" variant="ghost" onClick={() => navigate('/admin-audit')}>
                  Admin audit log
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </Section>

      {!loading && !auditDenied ? (
        <Section
          id="recent-admin"
          title="Recent admin actions"
          description="Control Centre changes across organisations. Founders can open the full log."
        >
          {recent.length === 0 ? (
            <p className={styles.body}>No admin actions recorded yet.</p>
          ) : (
            <div className={styles.stack}>
              <Ledger>
                {recent.map((r) => {
                  const actor = r.actor_id ? people.get(r.actor_id) : undefined
                  const orgName = r.org_id ? orgNames.get(r.org_id) : undefined
                  return (
                    <LedgerRow
                      key={r.id}
                      title={auditLabel(r.action)}
                      description={[orgName, actor?.name || 'Staff', r.actor_role, r.reason?.slice(0, 100)]
                        .filter(Boolean)
                        .join(' · ')}
                      meta={<span className={styles.when}>{fmtWhen(r.created_at)}</span>}
                    />
                  )
                })}
              </Ledger>
              <div className={styles.links}>
                <Link to="/admin-audit" className={styles.link}>
                  Open full admin audit log
                </Link>
              </div>
            </div>
          )}
        </Section>
      ) : null}

      <Section
        id="methodology"
        title="Methodology"
        description="Controls, frameworks, mappings, and policy templates. Customer app, assessments, and dossiers consume this catalogue."
      >
        <ul className={styles.list}>
          <li>
            <Link to="/controls">Controls</Link> — titles, evidence types, trigger rules
          </li>
          <li>
            <Link to="/frameworks">Frameworks</Link> — obligations and article references
          </li>
          <li>
            <Link to="/mappings">Mappings</Link> — control ↔ obligation join for dossier governance basis
          </li>
          <li>
            <Link to="/policies">Policy templates</Link> — catalogue surface
          </li>
          <li>
            <Link to="/methodology-versions">Versions</Link> — publish named catalogue snapshots for dossier provenance
          </li>
          <li>
            <Link to="/applicability">Applicability</Link> — scoping facts and dry-run control derive
          </li>
        </ul>
      </Section>

      <Section
        id="engines"
        title="Engines"
        description="Scoring products. Kept separate from methodology so diagnostic weights never get mixed into control ↔ article maps."
      >
        <ul className={styles.list}>
          <li>
            <Link to="/diagnostic-scoring">Diagnostic scoring</Link> — section weights and sector multipliers
          </li>
          <li>
            <Link to="/diagnostic-regs">Diagnostic regs</Link> — PDF regulatory overview rows
          </li>
          <li>
            <Link to="/diagnostic-questions">Diagnostic questions</Link> — org-wide risk funnel questionnaire
          </li>
          <li>
            <Link to="/assessment-questions">Asset assessment questions</Link> — per-AI-asset questionnaire
          </li>
        </ul>
      </Section>
    </PageFrame>
  )
}
