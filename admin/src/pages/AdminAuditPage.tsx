import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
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
} from '@ra/ui'
import type { SelectOption } from '@ra/ui'
import { usePageChrome } from '@ra/ui/shellChrome'
import { sb } from '../lib/supabase'
import { fmtWhen, loadPeople, type Person } from '../lib/clientWork'
import styles from './Organisations.module.css'

type AuditRow = {
  id: string
  actor_id: string | null
  actor_role: string | null
  org_id: string | null
  action: string
  target_type: string | null
  target_id: string | null
  reason: string | null
  before_state: Record<string, unknown> | null
  after_state: Record<string, unknown> | null
  created_at: string
}

type OrgInfo = { id: string; name: string; is_demo: boolean }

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

function stateLine(state: Record<string, unknown> | null) {
  if (!state) return '—'
  const capture = state.capture_content
  const days = state.content_retention_days
  const bits: string[] = []
  if (typeof capture === 'boolean') bits.push(capture ? 'Capture on' : 'Capture off')
  if (days != null && days !== '') bits.push(`Kept ${days} days`)
  if (!bits.length) {
    try {
      return JSON.stringify(state)
    } catch {
      return '—'
    }
  }
  return bits.join(' · ')
}

export function AdminAuditPage() {
  usePageChrome({
    title: 'Admin audit',
    breadcrumbs: [{ label: 'Clients' }, { label: 'Admin audit' }],
  })
  const navigate = useNavigate()

  const [rows, setRows] = useState<AuditRow[]>([])
  const [orgs, setOrgs] = useState<Map<string, OrgInfo>>(new Map())
  const [people, setPeople] = useState<Map<string, Person>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [actionFilter, setActionFilter] = useState('all')
  const [orgFilter, setOrgFilter] = useState('all')
  const [actorFilter, setActorFilter] = useState('all')
  const [openId, setOpenId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setDenied(false)
    try {
      const { data: authData } = await sb.auth.getUser()
      const uid = authData.user?.id
      if (uid) {
        const { data: roleRow } = await sb
          .from('mla_staff_roles')
          .select('role')
          .eq('user_id', uid)
          .maybeSingle()
        if (!roleRow || roleRow.role !== 'founder') {
          setDenied(true)
          setRows([])
          return
        }
      }

      const { data, error: qErr } = await sb
        .from('admin_audit_log')
        .select(
          'id,actor_id,actor_role,org_id,action,target_type,target_id,reason,before_state,after_state,created_at',
        )
        .order('created_at', { ascending: false })
        .limit(400)
      if (qErr) throw qErr
      const list = (data as AuditRow[]) || []
      setRows(list)

      const orgIds = [...new Set(list.map((r) => r.org_id).filter(Boolean))] as string[]
      const [orgRes, peopleMap] = await Promise.all([
        orgIds.length
          ? sb.from('organisations').select('id,name,is_demo').in('id', orgIds)
          : Promise.resolve({ data: [] }),
        loadPeople(list.map((r) => r.actor_id)),
      ])
      setOrgs(new Map(((orgRes.data as OrgInfo[]) || []).map((o) => [o.id, o])))
      setPeople(peopleMap)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the admin audit log.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const actionOptions: SelectOption[] = useMemo(() => {
    const actions = [...new Set(rows.map((r) => r.action))].sort()
    return [{ value: 'all', label: 'All actions' }, ...actions.map((a) => ({ value: a, label: auditLabel(a) }))]
  }, [rows])

  const orgOptions: SelectOption[] = useMemo(() => {
    const list = [...orgs.values()].sort((a, b) => a.name.localeCompare(b.name))
    return [
      { value: 'all', label: 'All organisations' },
      ...list.map((o) => ({
        value: o.id,
        label: o.is_demo ? `${o.name} (demo)` : o.name,
      })),
    ]
  }, [orgs])

  const actorOptions: SelectOption[] = useMemo(() => {
    const ids = [...new Set(rows.map((r) => r.actor_id).filter(Boolean))] as string[]
    const opts = ids
      .map((id) => {
        const p = people.get(id)
        return { value: id, label: p?.name || p?.email || 'Staff' }
      })
      .sort((a, b) => a.label.localeCompare(b.label))
    return [{ value: 'all', label: 'All staff' }, ...opts]
  }, [rows, people])

  const shown = useMemo(
    () =>
      rows.filter((r) => {
        if (actionFilter !== 'all' && r.action !== actionFilter) return false
        if (orgFilter !== 'all' && r.org_id !== orgFilter) return false
        if (actorFilter !== 'all' && r.actor_id !== actorFilter) return false
        return true
      }),
    [rows, actionFilter, orgFilter, actorFilter],
  )

  const current = useMemo(() => rows.find((r) => r.id === openId) || null, [rows, openId])
  const currentOrg = current?.org_id ? orgs.get(current.org_id) : undefined
  const currentActor = current?.actor_id ? people.get(current.actor_id) : undefined

  if (denied) {
    return (
      <PageFrame>
        <PageHeader
          title="Admin audit"
          description="Internal Control Centre actions across organisations."
        />
        <EmptyState
          title="Founders only"
          body="The admin audit log is limited to founder staff. Ask a founder if you need a change reviewed."
        />
      </PageFrame>
    )
  }

  return (
    <PageFrame>
      <PageHeader
        title="Admin audit"
        description="Internal log of Control Centre actions: who changed which organisation, why, and what changed. Clients do not see this log; their own audit trail stays in the app."
      />

      {error ? <Notice tone="risk">{error}</Notice> : null}

      <div className={styles.toolbar}>
        <div className={styles.filters} style={{ marginLeft: 0 }}>
          <SelectMenu
            value={actionFilter}
            options={actionOptions}
            onChange={setActionFilter}
            aria-label="Filter by action"
          />
          <SelectMenu
            value={orgFilter}
            options={orgOptions}
            onChange={setOrgFilter}
            aria-label="Filter by organisation"
          />
          <SelectMenu
            value={actorFilter}
            options={actorOptions}
            onChange={setActorFilter}
            aria-label="Filter by staff"
          />
          {(actionFilter !== 'all' || orgFilter !== 'all' || actorFilter !== 'all') && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setActionFilter('all')
                setOrgFilter('all')
                setActorFilter('all')
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <BrandLoader fill label="Loading admin audit" />
      ) : shown.length === 0 ? (
        <EmptyState
          title={rows.length ? 'No matching actions' : 'No admin actions yet'}
          body="Approve or decline posture requests, or change prompt capture on an organisation, to start this log."
        />
      ) : (
        <Ledger>
          {shown.map((r) => {
            const org = r.org_id ? orgs.get(r.org_id) : undefined
            const actor = r.actor_id ? people.get(r.actor_id) : undefined
            return (
              <LedgerRow
                key={r.id}
                onClick={() => setOpenId(r.id)}
                title={auditLabel(r.action)}
                description={[
                  org?.name || (r.org_id ? 'Unknown organisation' : 'No organisation'),
                  org?.is_demo ? 'Demo' : null,
                  actor?.name || 'Staff',
                  r.actor_role,
                  r.reason ? r.reason.slice(0, 90) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                meta={<span className={styles.logWhen}>{fmtWhen(r.created_at)}</span>}
              />
            )
          })}
        </Ledger>
      )}

      <Drawer
        open={!!current}
        title="Admin action"
        headerMeta={current ? <StatusLabel tone="neutral">{current.actor_role || 'staff'}</StatusLabel> : null}
        onClose={() => setOpenId(null)}
        footer={
          current?.org_id ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const id = current.org_id
                setOpenId(null)
                if (id) navigate(`/organisations/${id}`)
              }}
            >
              Open organisation
            </Button>
          ) : null
        }
      >
        {current ? (
          <div className={styles.grid}>
            <dl className={styles.facts}>
              <div>
                <dt>Action</dt>
                <dd>{auditLabel(current.action)}</dd>
              </div>
              <div>
                <dt>When</dt>
                <dd>{fmtWhen(current.created_at)}</dd>
              </div>
              <div>
                <dt>Staff</dt>
                <dd>
                  {currentActor?.name || 'Staff'}
                  {currentActor?.email ? <span className={styles.sub}>{currentActor.email}</span> : null}
                  {current.actor_role ? <span className={styles.sub}>{current.actor_role}</span> : null}
                </dd>
              </div>
              <div>
                <dt>Organisation</dt>
                <dd>
                  {currentOrg ? (
                    <Link to={`/organisations/${currentOrg.id}`}>{currentOrg.name}</Link>
                  ) : (
                    current.org_id || '—'
                  )}
                  {currentOrg?.is_demo ? <span className={styles.sub}>Demo organisation</span> : null}
                </dd>
              </div>
              <div>
                <dt>Before</dt>
                <dd>{stateLine(current.before_state)}</dd>
              </div>
              <div>
                <dt>After</dt>
                <dd>{stateLine(current.after_state)}</dd>
              </div>
            </dl>

            {current.reason ? (
              <div className={styles.block}>
                <div className={styles.blockLabel}>Reason</div>
                <p className={styles.body}>{current.reason}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </PageFrame>
  )
}
