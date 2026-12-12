import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  BrandLoader,
  Button,
  Drawer,
  EmptyState,
  Ledger,
  LedgerRow,
  Notice,
  PageFrame,
  PageHeader,
  SelectMenu,
  StatusLabel,
  Tabs,
} from '@ra/ui'
import type { SelectOption, TabItem } from '@ra/ui'
import { usePageChrome } from '@ra/ui/shellChrome'
import { sb } from '../lib/supabase'
import { fmtWhen, loadPeople, type Person } from '../lib/clientWork'
import styles from './Organisations.module.css'

type OrgRow = {
  id: string
  name: string
  is_demo: boolean
  plan: string | null
  subscription_status: string | null
  sector: string | null
  org_size: string | null
  created_at: string
  stripe_customer_id: string | null
}

type Settings = {
  route_via_ai_gateway: boolean
  fail_mode: string
  capture_content: boolean
  content_retention_days: number
  event_retention_days: number
  cf_gateway_id: string | null
}

type Member = {
  user_id: string
  role: string
  created_at: string | null
}

type PostureRow = {
  id: string
  status: string
  payload: { content_retention_days?: number; applied_retention_days?: number } | null
  requester_note: string | null
  requested_by: string | null
  requested_at: string
  decided_at: string | null
  decision_note: string | null
}

type SupportRow = {
  id: string
  status: string
  subject: string | null
  category: string | null
  requested_at: string | null
  created_at: string
}

type EvidenceRow = {
  id: string
  file_name: string
  review_status: string
  uploaded_at: string | null
}

type AuditRow = {
  id: string
  actor_id: string | null
  actor_role: string | null
  action: string
  reason: string | null
  before_state: Record<string, unknown> | null
  after_state: Record<string, unknown> | null
  created_at: string
}

type Tab = 'overview' | 'gateway' | 'requests' | 'audit'

const TABS: TabItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'gateway', label: 'Gateway & posture' },
  { id: 'requests', label: 'Requests & evidence' },
  { id: 'audit', label: 'Admin log' },
]

const RETENTION: SelectOption[] = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' },
]

const DEFAULT_SETTINGS: Settings = {
  route_via_ai_gateway: false,
  fail_mode: 'open',
  capture_content: false,
  content_retention_days: 30,
  event_retention_days: 400,
  cf_gateway_id: null,
}

function roleLabel(role: string) {
  if (role === 'owner') return 'Owner'
  if (role === 'admin') return 'Admin'
  if (role === 'editor') return 'Editor'
  if (role === 'viewer') return 'Viewer'
  return role
}

function auditActionLabel(action: string) {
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

export function OrganisationDetailPage() {
  const { orgId = '' } = useParams()
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>('overview')
  const [org, setOrg] = useState<OrgRow | null>(null)
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [zeroLocked, setZeroLocked] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [people, setPeople] = useState<Map<string, Person>>(new Map())
  const [assetCount, setAssetCount] = useState(0)
  const [posture, setPosture] = useState<PostureRow[]>([])
  const [support, setSupport] = useState<SupportRow[]>([])
  const [evidence, setEvidence] = useState<EvidenceRow[]>([])
  const [audit, setAudit] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [drawer, setDrawer] = useState<'on' | 'off' | 'retention' | null>(null)
  const [days, setDays] = useState('30')
  const [reason, setReason] = useState('')
  const [confirmName, setConfirmName] = useState('')
  const [busy, setBusy] = useState(false)
  const [drawerError, setDrawerError] = useState('')

  usePageChrome({
    title: org?.name || 'Organisation',
    breadcrumbs: [
      { label: 'Clients' },
      { label: 'Organisations', to: '/organisations' },
      { label: org?.name || 'Organisation' },
    ],
  })

  const load = useCallback(async () => {
    if (!orgId) return
    setLoading(true)
    setError('')
    try {
      const [orgRes, settingsRes, guardRes, membersRes, assetsRes, postureRes, supportRes, evidenceRes, auditRes] =
        await Promise.all([
          sb
            .from('organisations')
            .select('id,name,is_demo,plan,subscription_status,sector,org_size,created_at,stripe_customer_id')
            .eq('id', orgId)
            .maybeSingle(),
          sb
            .from('org_gateway_settings')
            .select(
              'route_via_ai_gateway,fail_mode,capture_content,content_retention_days,event_retention_days,cf_gateway_id',
            )
            .eq('org_id', orgId)
            .maybeSingle(),
          sb.from('org_guardrails').select('mode').eq('org_id', orgId).eq('key', 'zero_retention').maybeSingle(),
          sb.from('org_members').select('user_id,role,created_at').eq('org_id', orgId).order('created_at'),
          sb
            .from('ai_systems')
            .select('id', { count: 'exact', head: true })
            .eq('org_id', orgId)
            .is('deleted_at', null),
          sb
            .from('org_posture_requests')
            .select('id,status,payload,requester_note,requested_by,requested_at,decided_at,decision_note')
            .eq('org_id', orgId)
            .order('requested_at', { ascending: false })
            .limit(50),
          sb
            .from('support_requests')
            .select('id,status,subject,category,requested_at,created_at')
            .eq('org_id', orgId)
            .order('requested_at', { ascending: false })
            .limit(50),
          sb
            .from('evidence_uploads')
            .select('id,file_name,review_status,uploaded_at')
            .eq('org_id', orgId)
            .order('uploaded_at', { ascending: false })
            .limit(50),
          sb
            .from('admin_audit_log')
            .select('id,actor_id,actor_role,action,reason,before_state,after_state,created_at')
            .eq('org_id', orgId)
            .order('created_at', { ascending: false })
            .limit(100),
        ])

      if (orgRes.error) throw orgRes.error
      if (!orgRes.data) throw new Error('Organisation not found.')
      setOrg(orgRes.data as OrgRow)
      setSettings({ ...DEFAULT_SETTINGS, ...((settingsRes.data as Settings | null) || {}) })
      setZeroLocked(guardRes.data?.mode === 'block')
      setMembers((membersRes.data as Member[]) || [])
      setAssetCount(assetsRes.count || 0)
      setPosture((postureRes.data as PostureRow[]) || [])
      setSupport((supportRes.data as SupportRow[]) || [])
      setEvidence((evidenceRes.data as EvidenceRow[]) || [])
      setAudit((auditRes.data as AuditRow[]) || [])

      const peopleMap = await loadPeople([
        ...((membersRes.data as Member[]) || []).map((m) => m.user_id),
        ...((postureRes.data as PostureRow[]) || []).map((r) => r.requested_by),
        ...((auditRes.data as AuditRow[]) || []).map((r) => r.actor_id),
      ])
      setPeople(peopleMap)
      setDays(String((settingsRes.data as Settings | null)?.content_retention_days ?? 30))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load organisation.')
      setOrg(null)
    } finally {
      setLoading(false)
    }
  }, [orgId])

  useEffect(() => {
    void load()
  }, [load])

  const nameMatches = !!org?.name && confirmName.trim() === org.name.trim()

  function openDrawer(kind: 'on' | 'off' | 'retention') {
    setDrawer(kind)
    setReason('')
    setConfirmName('')
    setDrawerError('')
    setDays(String(settings.content_retention_days || 30))
  }

  function closeDrawer() {
    if (busy) return
    setDrawer(null)
    setDrawerError('')
  }

  async function applyCapture() {
    if (!org || !drawer) return
    if (!reason.trim()) {
      setDrawerError('Enter a reason for this change.')
      return
    }
    if (!nameMatches) {
      setDrawerError(`Type "${org.name}" to confirm this change for this organisation only.`)
      return
    }
    const enabled = drawer !== 'off'
    setBusy(true)
    setDrawerError('')
    const { data, error: rpcErr } = await sb.rpc('set_org_prompt_capture', {
      p_org_id: org.id,
      p_enabled: enabled,
      p_retention_days: enabled ? Number(days) : null,
      p_reason: reason.trim(),
    })
    setBusy(false)
    if (rpcErr) {
      setDrawerError(rpcErr.message || 'Could not update prompt capture.')
      return
    }
    const result = (data || {}) as { unchanged?: boolean; content_retention_days?: number }
    setDrawer(null)
    if (result.unchanged) {
      setNotice('No change was needed; prompt capture was already in that state.')
    } else if (drawer === 'off') {
      setNotice(`Prompt capture turned off for ${org.name}.`)
    } else if (drawer === 'retention') {
      setNotice(`Retention set to ${result.content_retention_days ?? days} days for ${org.name}.`)
    } else {
      setNotice(`Prompt capture switched on for ${org.name} (${result.content_retention_days ?? days} days).`)
    }
    await load()
  }

  const captureStatus = useMemo(() => {
    if (zeroLocked) return { label: 'Locked off by zero-retention', tone: 'warn' as const }
    if (settings.capture_content) {
      return { label: `On, kept ${settings.content_retention_days} days`, tone: 'ok' as const }
    }
    return { label: 'Off, metadata only', tone: 'neutral' as const }
  }, [settings, zeroLocked])

  if (loading) {
    return (
      <PageFrame>
        <PageHeader title="Organisation" description="Loading organisation details." />
        <BrandLoader fill label="Loading organisation" />
      </PageFrame>
    )
  }

  if (!org) {
    return (
      <PageFrame>
        <PageHeader title="Organisation" description="This organisation could not be opened." />
        {error ? <Notice tone="risk">{error}</Notice> : null}
        <EmptyState
          title="Organisation not found"
          body="It may have been removed, or you may not have access."
          action={
            <Button size="sm" variant="ghost" onClick={() => navigate('/organisations')}>
              Back to organisations
            </Button>
          }
        />
      </PageFrame>
    )
  }

  return (
    <PageFrame>
      <PageHeader
        title={org.name}
        description={[
          org.is_demo ? 'Demo organisation' : 'Client organisation',
          org.sector,
          org.plan || org.subscription_status
            ? [org.plan, org.subscription_status].filter(Boolean).join(' · ')
            : 'No plan',
        ]
          .filter(Boolean)
          .join(' · ')}
      />

      {error ? <Notice tone="risk">{error}</Notice> : null}
      {notice ? <Notice tone="quiet">{notice}</Notice> : null}

      <Tabs items={TABS} value={tab} onChange={(id) => setTab(id as Tab)} className={styles.tabs} />

      {tab === 'overview' ? (
        <div className={styles.grid}>
          <dl className={styles.facts}>
            <div>
              <dt>Type</dt>
              <dd>{org.is_demo ? 'Demo & test' : 'Real client'}</dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>{fmtWhen(org.created_at)}</dd>
            </div>
            <div>
              <dt>Sector</dt>
              <dd>{org.sector || 'Not set'}</dd>
            </div>
            <div>
              <dt>Size</dt>
              <dd>{org.org_size || 'Not set'}</dd>
            </div>
            <div>
              <dt>Plan</dt>
              <dd>
                {[org.plan, org.subscription_status].filter(Boolean).join(' · ') || 'No plan'}
                {org.stripe_customer_id ? (
                  <span className={styles.sub}>Stripe customer {org.stripe_customer_id}</span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>AI assets</dt>
              <dd>{assetCount}</dd>
            </div>
            <div>
              <dt>Prompt capture</dt>
              <dd>
                <StatusLabel tone={captureStatus.tone}>{captureStatus.label}</StatusLabel>
              </dd>
            </div>
          </dl>

          <div>
            <h3 className={styles.h3}>Members</h3>
            {members.length === 0 ? (
              <p className={styles.body}>No members recorded for this organisation.</p>
            ) : (
              <div className={styles.memberList}>
                {members.map((m) => {
                  const person = people.get(m.user_id)
                  return (
                    <div key={m.user_id} className={styles.memberRow}>
                      <div>
                        <div className={styles.memberName}>{person?.name || 'Unknown member'}</div>
                        {person?.email ? <div className={styles.memberEmail}>{person.email}</div> : null}
                      </div>
                      <div className={styles.memberRole}>{roleLabel(m.role)}</div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'gateway' ? (
        <div className={styles.grid}>
          <dl className={styles.facts}>
            <div>
              <dt>Route</dt>
              <dd>{settings.route_via_ai_gateway ? 'Cloudflare AI Gateway' : 'Direct to provider'}</dd>
            </div>
            <div>
              <dt>If gateway unavailable</dt>
              <dd>{settings.fail_mode === 'closed' ? 'Block requests' : 'Send direct, recorded'}</dd>
            </div>
            <div>
              <dt>Cloudflare gateway id</dt>
              <dd>{settings.cf_gateway_id || 'Shared / none'}</dd>
            </div>
            <div>
              <dt>Prompt capture</dt>
              <dd>
                <StatusLabel tone={captureStatus.tone}>{captureStatus.label}</StatusLabel>
              </dd>
            </div>
            <div>
              <dt>Content retention</dt>
              <dd>{settings.content_retention_days} days</dd>
            </div>
            <div>
              <dt>Request records</dt>
              <dd>Kept {settings.event_retention_days} days</dd>
            </div>
            <div>
              <dt>Zero-retention lock</dt>
              <dd>{zeroLocked ? 'On (blocks enabling capture)' : 'Off'}</dd>
            </div>
          </dl>

          {zeroLocked ? (
            <Notice tone="warn">
              The client has the Zero-retention posture lock on. Prompt capture cannot be switched on until they turn
              that guardrail off.
            </Notice>
          ) : null}

          <p className={styles.body}>
            Changes apply to this organisation only. You must type the organisation name and enter a reason. Both the
            Control Centre admin log and the client audit trail are updated.
          </p>

          <div className={styles.actions}>
            {settings.capture_content ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => openDrawer('retention')}>
                  Change retention
                </Button>
                <Button size="sm" onClick={() => openDrawer('off')}>
                  Turn off prompt capture
                </Button>
              </>
            ) : (
              <Button size="sm" disabled={zeroLocked} onClick={() => openDrawer('on')}>
                Switch on prompt capture
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'requests' ? (
        <div className={styles.grid}>
          <div>
            <h3 className={styles.h3}>Posture requests</h3>
            {posture.length === 0 ? (
              <p className={styles.body}>No prompt capture requests for this organisation.</p>
            ) : (
              <Ledger>
                {posture.map((r) => {
                  const who = r.requested_by ? people.get(r.requested_by) : undefined
                  const kept = r.payload?.applied_retention_days ?? r.payload?.content_retention_days ?? 30
                  return (
                    <LedgerRow
                      key={r.id}
                      title={`Prompt capture (${kept} days)`}
                      description={[who?.name, r.requester_note?.slice(0, 80)].filter(Boolean).join(' · ')}
                      meta={
                        <div className={styles.rowMeta}>
                          <span className={styles.logWhen}>{fmtWhen(r.requested_at)}</span>
                          <StatusLabel
                            tone={
                              r.status === 'pending' ? 'warn' : r.status === 'approved' ? 'ok' : 'neutral'
                            }
                          >
                            {r.status}
                          </StatusLabel>
                        </div>
                      }
                    />
                  )
                })}
              </Ledger>
            )}
            <p className={styles.body} style={{ marginTop: 12 }}>
              Decide pending requests from <Link to="/requests">Clients → Requests</Link>.
            </p>
          </div>

          <div>
            <h3 className={styles.h3}>Support requests</h3>
            {support.length === 0 ? (
              <p className={styles.body}>No support requests for this organisation.</p>
            ) : (
              <Ledger>
                {support.map((r) => (
                  <LedgerRow
                    key={r.id}
                    title={r.subject || 'Support request'}
                    description={[r.category, r.status].filter(Boolean).join(' · ')}
                    meta={<span className={styles.logWhen}>{fmtWhen(r.requested_at || r.created_at)}</span>}
                  />
                ))}
              </Ledger>
            )}
          </div>

          <div>
            <h3 className={styles.h3}>Evidence uploads</h3>
            {evidence.length === 0 ? (
              <p className={styles.body}>No evidence uploads for this organisation.</p>
            ) : (
              <Ledger>
                {evidence.map((r) => (
                  <LedgerRow
                    key={r.id}
                    title={r.file_name}
                    description={r.review_status.replace(/_/g, ' ')}
                    meta={<span className={styles.logWhen}>{fmtWhen(r.uploaded_at)}</span>}
                  />
                ))}
              </Ledger>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'audit' ? (
        <div className={styles.grid}>
          {audit.length === 0 ? (
            <EmptyState
              title="No admin actions yet"
              body="Control Centre changes for this organisation appear here for founders."
            />
          ) : (
            <Ledger>
              {audit.map((r) => {
                const actor = r.actor_id ? people.get(r.actor_id) : undefined
                return (
                  <LedgerRow
                    key={r.id}
                    title={auditActionLabel(r.action)}
                    description={[
                      actor?.name || 'Staff',
                      r.actor_role,
                      r.reason ? r.reason.slice(0, 120) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    meta={<span className={styles.logWhen}>{fmtWhen(r.created_at)}</span>}
                  />
                )
              })}
            </Ledger>
          )}
        </div>
      ) : null}

      <Drawer
        open={!!drawer}
        title={
          drawer === 'off'
            ? 'Turn off prompt capture'
            : drawer === 'retention'
              ? 'Change retention'
              : 'Switch on prompt capture'
        }
        description="Applies to this organisation only. Never a global setting."
        onClose={closeDrawer}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={closeDrawer} disabled={busy}>
              Cancel
            </Button>
            <Button size="sm" pending={busy} disabled={!reason.trim() || !nameMatches} onClick={() => void applyCapture()}>
              {drawer === 'off' ? 'Turn off' : drawer === 'retention' ? 'Save retention' : 'Switch on'}
            </Button>
          </>
        }
      >
        <div className={styles.grid} style={{ gap: 16, paddingTop: 8 }}>
          {drawerError ? <Notice tone="risk">{drawerError}</Notice> : null}

          <p className={styles.body}>
            {drawer === 'off'
              ? 'New prompts and responses will stop being stored. Content already captured stays private until its retention period ends.'
              : drawer === 'retention'
                ? 'Updates how long newly captured prompts and responses are kept for this organisation.'
                : 'Stores prompts and responses privately for the retention period you choose. The client can turn this off themselves from Monitoring.'}
          </p>

          {drawer !== 'off' ? (
            <div className={styles.block}>
              <div className={styles.blockLabel}>Keep captured content for</div>
              <SelectMenu value={days} options={RETENTION} onChange={setDays} disabled={busy} aria-label="Retention" />
            </div>
          ) : null}

          <label className={styles.block}>
            <span className={styles.blockLabel}>Reason (recorded in admin audit log)</span>
            <textarea
              className={styles.textarea}
              value={reason}
              maxLength={500}
              placeholder="Why this organisation's prompt capture is changing."
              onChange={(e) => setReason(e.target.value)}
              disabled={busy}
            />
          </label>

          <label className={styles.block}>
            <span className={styles.blockLabel}>
              Type <strong>{org.name}</strong> to confirm
            </span>
            <input
              type="text"
              className={styles.input}
              value={confirmName}
              placeholder={org.name}
              onChange={(e) => setConfirmName(e.target.value)}
              disabled={busy}
            />
          </label>
        </div>
      </Drawer>
    </PageFrame>
  )
}
