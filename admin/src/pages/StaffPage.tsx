import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { fmtWhen } from '../lib/clientWork'
import { staffRoleLabel, type StaffRole } from '../lib/staff'
import styles from './Organisations.module.css'

type StaffRow = {
  user_id: string
  email: string | null
  full_name: string | null
  profile_role: string | null
  staff_role: StaffRole | null
  granted_at: string | null
  granted_by: string | null
}

const ROLE_OPTIONS: SelectOption[] = [
  { value: 'director', label: 'Director' },
  { value: 'ops_support', label: 'Ops support' },
  { value: 'regulatory_analyst', label: 'Regulatory analyst' },
]

function roleTone(role: string | null) {
  if (role === 'director') return 'ok' as const
  if (role === 'ops_support') return 'warn' as const
  if (role === 'regulatory_analyst') return 'neutral' as const
  return 'neutral' as const
}

export function StaffPage() {
  usePageChrome({
    title: 'Team & roles',
    breadcrumbs: [{ label: 'Clients' }, { label: 'Team & roles' }],
  })

  const [rows, setRows] = useState<StaffRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [denied, setDenied] = useState(false)
  const [selfId, setSelfId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [mode, setMode] = useState<'assign' | 'revoke'>('assign')
  const [role, setRole] = useState<StaffRole>('ops_support')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [drawerError, setDrawerError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setDenied(false)
    try {
      const { data: authData } = await sb.auth.getUser()
      const uid = authData.user?.id || null
      setSelfId(uid)

      const { data: isDirector, error: dirErr } = await sb.rpc('is_mla_director')
      if (dirErr) throw dirErr
      if (isDirector !== true) {
        setDenied(true)
        setRows([])
        return
      }

      const { data, error: listErr } = await sb.rpc('admin_list_staff')
      if (listErr) throw listErr
      setRows((data as StaffRow[]) || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load staff.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const current = useMemo(() => rows.find((r) => r.user_id === openId) || null, [rows, openId])

  function openAssign(row: StaffRow) {
    setOpenId(row.user_id)
    setMode('assign')
    setRole(row.staff_role && row.staff_role !== 'director' ? row.staff_role : 'ops_support')
    if (row.staff_role === 'director') setRole('director')
    setReason('')
    setDrawerError('')
  }

  function openRevoke(row: StaffRow) {
    setOpenId(row.user_id)
    setMode('revoke')
    setReason('')
    setDrawerError('')
  }

  async function submit() {
    if (!current) return
    if (!reason.trim()) {
      setDrawerError('Enter a reason for this change.')
      return
    }
    setBusy(true)
    setDrawerError('')
    const rpc =
      mode === 'assign'
        ? sb.rpc('assign_mla_staff_role', {
            p_user_id: current.user_id,
            p_role: role,
            p_reason: reason.trim(),
          })
        : sb.rpc('revoke_mla_staff_role', {
            p_user_id: current.user_id,
            p_reason: reason.trim(),
          })
    const { error: rpcErr } = await rpc
    setBusy(false)
    if (rpcErr) {
      setDrawerError(rpcErr.message || 'Could not update staff role.')
      return
    }
    const name = current.full_name || current.email || 'Staff member'
    setNotice(
      mode === 'assign'
        ? `Assigned ${staffRoleLabel(role)} to ${name}.`
        : `Revoked Control Centre role from ${name}.`,
    )
    setOpenId(null)
    await load()
  }

  if (denied) {
    return (
      <PageFrame>
        <PageHeader
          title="Team & roles"
          description="Assign Control Centre roles when you hire."
        />
        <EmptyState
          title="Directors only"
          body="Only a director can assign or revoke Control Centre staff roles."
        />
      </PageFrame>
    )
  }

  return (
    <PageFrame>
      <PageHeader
        title="Team & roles"
        description="Control Centre access for RegAnchor staff. Directors have full client operations; ops support can decide posture requests; regulatory analysts work on methodology and engines."
      />

      {error ? <Notice tone="risk">{error}</Notice> : null}
      {notice ? <Notice tone="quiet">{notice}</Notice> : null}

      {loading ? (
        <BrandLoader fill label="Loading team" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No MLA admin profiles"
          body="Promote a profile to mla_admin in Supabase Auth / profiles first, then assign a staff role here."
        />
      ) : (
        <Ledger>
          {rows.map((r) => {
            const title = r.full_name || r.email || 'Staff member'
            const isSelf = r.user_id === selfId
            return (
              <LedgerRow
                key={r.user_id}
                title={isSelf ? `${title} (you)` : title}
                description={[r.email, r.staff_role ? `Since ${fmtWhen(r.granted_at)}` : 'No staff role yet']
                  .filter(Boolean)
                  .join(' · ')}
                meta={
                  <div className={styles.rowMeta}>
                    <StatusLabel tone={roleTone(r.staff_role)}>{staffRoleLabel(r.staff_role)}</StatusLabel>
                    <Button size="sm" variant="ghost" onClick={() => openAssign(r)}>
                      {r.staff_role ? 'Change role' : 'Assign role'}
                    </Button>
                    {r.staff_role && !isSelf ? (
                      <Button size="sm" variant="ghost" onClick={() => openRevoke(r)}>
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                }
              />
            )
          })}
        </Ledger>
      )}

      <Drawer
        open={!!current}
        title={mode === 'revoke' ? 'Revoke staff role' : 'Assign staff role'}
        description="Applies to Control Centre access only. Clients are unchanged."
        onClose={() => !busy && setOpenId(null)}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setOpenId(null)} disabled={busy}>
              Cancel
            </Button>
            <Button size="sm" pending={busy} disabled={!reason.trim()} onClick={() => void submit()}>
              {mode === 'revoke' ? 'Revoke role' : 'Save role'}
            </Button>
          </>
        }
      >
        {current ? (
          <div className={styles.grid} style={{ gap: 16, paddingTop: 8 }}>
            {drawerError ? <Notice tone="risk">{drawerError}</Notice> : null}

            <dl className={styles.facts}>
              <div>
                <dt>Person</dt>
                <dd>
                  {current.full_name || 'Staff member'}
                  {current.email ? <span className={styles.sub}>{current.email}</span> : null}
                </dd>
              </div>
              <div>
                <dt>Current role</dt>
                <dd>{staffRoleLabel(current.staff_role)}</dd>
              </div>
            </dl>

            {mode === 'assign' ? (
              <div className={styles.block}>
                <div className={styles.blockLabel}>Staff role</div>
                <SelectMenu
                  value={role}
                  options={ROLE_OPTIONS}
                  onChange={(v) => setRole(v as StaffRole)}
                  disabled={busy}
                  aria-label="Staff role"
                />
                <p className={styles.body}>
                  Director: full client operations and staff management. Ops support: posture requests and prompt
                  capture. Regulatory analyst: methodology and engines catalogues.
                </p>
              </div>
            ) : (
              <p className={styles.body}>
                Revoking removes their Control Centre staff role. Their profile can stay mla_admin until you change
                that separately. You cannot revoke your own director role, and the last director cannot be removed.
              </p>
            )}

            <label className={styles.block}>
              <span className={styles.blockLabel}>Reason (recorded in admin audit log)</span>
              <textarea
                className={styles.textarea}
                value={reason}
                maxLength={500}
                placeholder={
                  mode === 'revoke'
                    ? 'Why this person no longer needs Control Centre access.'
                    : 'Why this role is being assigned.'
                }
                onChange={(e) => setReason(e.target.value)}
                disabled={busy}
              />
            </label>
          </div>
        ) : null}
      </Drawer>
    </PageFrame>
  )
}
