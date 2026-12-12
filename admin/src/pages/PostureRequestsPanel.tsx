import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BrandLoader,
  Button,
  Drawer,
  EmptyState,
  Ledger,
  LedgerRow,
  Notice,
  SelectMenu,
  StatusLabel,
} from '@ra/ui'
import type { SelectOption } from '@ra/ui'
import { sb } from '../lib/supabase'
import { fmtWhen, loadPeople, type Person } from '../lib/clientWork'
import styles from './ClientWork.module.css'

type PostureRow = {
  id: string
  org_id: string
  request_type: 'prompt_capture'
  status: 'pending' | 'approved' | 'declined' | 'withdrawn'
  payload: { content_retention_days?: number; applied_retention_days?: number } | null
  requester_note: string | null
  requested_by: string | null
  requested_at: string
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
}

type OrgInfo = { id: string; name: string; is_demo: boolean }
type Filter = 'pending' | 'approved' | 'declined' | 'all'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'pending', label: 'Pending' },
  { id: 'approved', label: 'Approved' },
  { id: 'declined', label: 'Declined' },
  { id: 'all', label: 'All' },
]

const RETENTION: SelectOption[] = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' },
]

function statusTone(s: string) {
  if (s === 'pending') return 'warn' as const
  if (s === 'approved') return 'ok' as const
  return 'neutral' as const
}

function statusLabel(s: string) {
  if (s === 'pending') return 'Pending'
  if (s === 'approved') return 'Approved'
  if (s === 'declined') return 'Declined'
  return 'Withdrawn'
}

export function PostureRequestsPanel({ onPendingCount }: { onPendingCount?: (n: number) => void }) {
  const [rows, setRows] = useState<PostureRow[]>([])
  const [orgs, setOrgs] = useState<Map<string, OrgInfo>>(new Map())
  const [people, setPeople] = useState<Map<string, Person>>(new Map())
  const [zeroLocked, setZeroLocked] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState<Filter>('pending')
  const [openId, setOpenId] = useState<string | null>(null)
  const [days, setDays] = useState('30')
  const [reason, setReason] = useState('')
  const [confirmName, setConfirmName] = useState('')
  const [busy, setBusy] = useState<'approved' | 'declined' | ''>('')
  const [drawerError, setDrawerError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data, error: qErr } = await sb
        .from('org_posture_requests')
        .select(
          'id,org_id,request_type,status,payload,requester_note,requested_by,requested_at,decided_by,decided_at,decision_note',
        )
        .order('requested_at', { ascending: false })
        .limit(200)
      if (qErr) throw qErr
      const list = (data as PostureRow[]) || []
      setRows(list)
      onPendingCount?.(list.filter((r) => r.status === 'pending').length)

      const orgIds = [...new Set(list.map((r) => r.org_id))]
      const [orgRes, peopleMap, guardRes] = await Promise.all([
        orgIds.length
          ? sb.from('organisations').select('id,name,is_demo').in('id', orgIds)
          : Promise.resolve({ data: [] }),
        loadPeople([...list.map((r) => r.requested_by), ...list.map((r) => r.decided_by)]),
        orgIds.length
          ? sb
              .from('org_guardrails')
              .select('org_id,mode')
              .in('org_id', orgIds)
              .eq('key', 'zero_retention')
              .eq('mode', 'block')
          : Promise.resolve({ data: [] }),
      ])
      setOrgs(new Map(((orgRes.data as OrgInfo[]) || []).map((o) => [o.id, o])))
      setPeople(peopleMap)
      setZeroLocked(new Set(((guardRes.data as { org_id: string }[]) || []).map((g) => g.org_id)))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load posture requests.')
    } finally {
      setLoading(false)
    }
  }, [onPendingCount])

  useEffect(() => {
    void load()
  }, [load])

  const counts = useMemo(
    () => ({
      pending: rows.filter((r) => r.status === 'pending').length,
      approved: rows.filter((r) => r.status === 'approved').length,
      declined: rows.filter((r) => r.status === 'declined').length,
      all: rows.length,
    }),
    [rows],
  )

  const shown = useMemo(
    () => (filter === 'all' ? rows : rows.filter((r) => r.status === filter)),
    [rows, filter],
  )

  const current = useMemo(() => rows.find((r) => r.id === openId) || null, [rows, openId])
  const currentOrg = current ? orgs.get(current.org_id) : undefined
  const currentLocked = current ? zeroLocked.has(current.org_id) : false
  const requester = current?.requested_by ? people.get(current.requested_by) : undefined
  const decider = current?.decided_by ? people.get(current.decided_by) : undefined

  function openRow(row: PostureRow) {
    setOpenId(row.id)
    setDays(String(row.payload?.content_retention_days ?? 30))
    setReason('')
    setConfirmName('')
    setDrawerError('')
  }

  async function decide(decision: 'approved' | 'declined') {
    if (!current) return
    if (!reason.trim()) {
      setDrawerError('Enter a reason for this decision.')
      return
    }
    if (decision === 'approved') {
      const expected = (currentOrg?.name || '').trim()
      if (!expected || confirmName.trim() !== expected) {
        setDrawerError(`Type "${expected}" to confirm switching on prompt capture for this organisation.`)
        return
      }
    }
    setBusy(decision)
    setDrawerError('')
    const { error: rpcErr } = await sb.rpc('decide_posture_request', {
      p_request_id: current.id,
      p_decision: decision,
      p_retention_days: decision === 'approved' ? Number(days) : null,
      p_reason: reason.trim(),
    })
    setBusy('')
    if (rpcErr) {
      setDrawerError(rpcErr.message || 'Could not record decision.')
      return
    }
    let mailWarn = ''
    try {
      const { error: mailErr } = await sb.functions.invoke('send-mail', {
        body: { kind: 'posture-decision', request_id: current.id },
      })
      if (mailErr) mailWarn = ' Could not email the requester.'
    } catch {
      mailWarn = ' Could not email the requester.'
    }
    setNotice(
      (decision === 'approved'
        ? `Approved prompt capture for ${currentOrg?.name || 'organisation'} (${days} days).`
        : `Declined prompt capture request for ${currentOrg?.name || 'organisation'}.`) + mailWarn,
    )
    setOpenId(null)
    await load()
  }

  const nameMatches = !!currentOrg?.name && confirmName.trim() === currentOrg.name.trim()

  return (
    <>
      {error ? <Notice tone="risk">{error}</Notice> : null}
      {notice ? <Notice tone="quiet">{notice}</Notice> : null}

      <div className={styles.filters} role="tablist" aria-label="Filter posture requests">
        {FILTERS.map((f) => (
          <Button
            key={f.id}
            size="sm"
            variant="ghost"
            selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            role="tab"
            aria-selected={filter === f.id}
          >
            {f.label}
            <span className={styles.count}>{counts[f.id]}</span>
          </Button>
        ))}
      </div>

      {loading ? (
        <BrandLoader fill label="Loading posture requests" />
      ) : shown.length === 0 ? (
        <EmptyState
          title={filter === 'pending' ? 'No pending posture requests' : 'Nothing here'}
          body="Prompt capture requests submitted by organisation owners and admins appear here for review."
        />
      ) : (
        <Ledger>
          {shown.map((r) => {
            const org = orgs.get(r.org_id)
            const who = r.requested_by ? people.get(r.requested_by) : undefined
            const kept = r.payload?.applied_retention_days ?? r.payload?.content_retention_days ?? 30
            return (
              <LedgerRow
                key={r.id}
                onClick={() => openRow(r)}
                title={`Prompt capture (${kept} days) — ${org?.name || 'Unknown organisation'}`}
                description={[
                  org?.is_demo ? 'Demo org' : 'Client',
                  who?.name,
                  r.requester_note ? r.requester_note.slice(0, 80) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                meta={
                  <div className={styles.rowMeta}>
                    <span className={styles.when}>{fmtWhen(r.requested_at)}</span>
                    <StatusLabel tone={statusTone(r.status)}>{statusLabel(r.status)}</StatusLabel>
                  </div>
                }
              />
            )
          })}
        </Ledger>
      )}

      <Drawer
        open={!!current}
        title="Prompt capture request"
        headerMeta={
          current ? <StatusLabel tone={statusTone(current.status)}>{statusLabel(current.status)}</StatusLabel> : null
        }
        onClose={() => !busy && setOpenId(null)}
        footer={
          current && current.status === 'pending' ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                pending={busy === 'declined'}
                disabled={!!busy || !reason.trim()}
                onClick={() => void decide('declined')}
              >
                Decline
              </Button>
              <Button
                size="sm"
                pending={busy === 'approved'}
                disabled={!!busy || !reason.trim() || !nameMatches || currentLocked}
                onClick={() => void decide('approved')}
              >
                Approve &amp; apply
              </Button>
            </>
          ) : null
        }
      >
        {current ? (
          <div className={styles.detail}>
            {drawerError ? <Notice tone="risk">{drawerError}</Notice> : null}
            {currentLocked && current.status === 'pending' ? (
              <Notice tone="warn">
                Zero-retention posture lock is currently on for this organisation. Prompt capture cannot be enabled
                until the client switches it off in Guardrails.
              </Notice>
            ) : null}

            <dl className={styles.facts}>
              <div>
                <dt>Organisation</dt>
                <dd>
                  {currentOrg?.name || 'Unknown organisation'}
                  {currentOrg?.is_demo ? <span className={styles.sub}>Demo organisation</span> : null}
                </dd>
              </div>
              <div>
                <dt>Requested by</dt>
                <dd>
                  {requester?.name || 'Unknown user'}
                  {requester?.email ? <span className={styles.sub}>{requester.email}</span> : null}
                </dd>
              </div>
              <div>
                <dt>Requested</dt>
                <dd>{fmtWhen(current.requested_at)}</dd>
              </div>
              <div>
                <dt>Requested retention</dt>
                <dd>{current.payload?.content_retention_days ?? 30} days</dd>
              </div>
              <div>
                <dt>Zero-retention lock</dt>
                <dd>{currentLocked ? 'On (blocks approval)' : 'Off'}</dd>
              </div>
            </dl>

            {current.requester_note ? (
              <div className={styles.block}>
                <div className={styles.blockLabel}>Client note</div>
                <p className={styles.message}>{current.requester_note}</p>
              </div>
            ) : null}

            {current.status === 'pending' ? (
              <>
                <div className={styles.block}>
                  <div className={styles.blockLabel}>Retention period to apply</div>
                  <SelectMenu
                    value={days}
                    options={RETENTION}
                    onChange={setDays}
                    disabled={!!busy}
                    aria-label="Retention period"
                  />
                </div>

                <label className={styles.block}>
                  <span className={styles.blockLabel}>Decision reason (recorded in admin audit log)</span>
                  <textarea
                    className={styles.textarea}
                    value={reason}
                    maxLength={500}
                    placeholder="Why this request is approved or declined."
                    onChange={(e) => setReason(e.target.value)}
                    disabled={!!busy}
                  />
                </label>

                <label className={styles.block}>
                  <span className={styles.blockLabel}>
                    To approve, type <strong>{currentOrg?.name || 'the organisation name'}</strong>
                  </span>
                  <input
                    type="text"
                    className={styles.textarea}
                    style={{ minHeight: 36, height: 36, resize: 'none' }}
                    value={confirmName}
                    placeholder={currentOrg?.name || 'Organisation name'}
                    onChange={(e) => setConfirmName(e.target.value)}
                    disabled={!!busy || currentLocked}
                  />
                </label>
              </>
            ) : (
              <dl className={styles.facts}>
                <div>
                  <dt>Decided by</dt>
                  <dd>
                    {decider?.name || 'RegAnchor staff'}
                    {decider?.email ? <span className={styles.sub}>{decider.email}</span> : null}
                  </dd>
                </div>
                {current.decided_at ? (
                  <div>
                    <dt>Decided</dt>
                    <dd>{fmtWhen(current.decided_at)}</dd>
                  </div>
                ) : null}
                {current.decision_note ? (
                  <div>
                    <dt>Reason</dt>
                    <dd>{current.decision_note}</dd>
                  </div>
                ) : null}
              </dl>
            )}
          </div>
        ) : null}
      </Drawer>
    </>
  )
}
