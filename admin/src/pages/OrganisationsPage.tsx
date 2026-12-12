import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BrandLoader,
  Button,
  EmptyState,
  Ledger,
  LedgerRow,
  Notice,
  PageFrame,
  PageHeader,
  StatusLabel,
} from '@ra/ui'
import { usePageChrome } from '@ra/ui/shellChrome'
import { sb } from '../lib/supabase'
import styles from './Organisations.module.css'

export type OrgSummary = {
  id: string
  name: string
  is_demo: boolean
  plan: string | null
  subscription_status: string | null
  sector: string | null
  created_at: string
  member_count: number
  asset_count: number
  route_via_ai_gateway: boolean
  capture_content: boolean
  content_retention_days: number
  fail_mode: string
  zero_retention: boolean
  pending_posture: number
  pending_support: number
}

type Filter = 'clients' | 'demo' | 'all'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'clients', label: 'Real clients' },
  { id: 'demo', label: 'Demo & test' },
  { id: 'all', label: 'All' },
]

function planLabel(plan: string | null, status: string | null) {
  const p = (plan || '').trim()
  const s = (status || '').trim()
  if (!p && !s) return 'No plan'
  if (p && s) return `${p} · ${s}`
  return p || s
}

function captureLabel(row: OrgSummary) {
  if (row.zero_retention) return 'Locked off'
  if (row.capture_content) return `On, ${row.content_retention_days}d`
  return 'Off'
}

function captureTone(row: OrgSummary) {
  if (row.zero_retention) return 'warn' as const
  if (row.capture_content) return 'ok' as const
  return 'neutral' as const
}

export function OrganisationsPage() {
  usePageChrome({ title: 'Organisations', breadcrumbs: [{ label: 'Clients' }, { label: 'Organisations' }] })
  const navigate = useNavigate()

  const [rows, setRows] = useState<OrgSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('clients')
  const [search, setSearch] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data, error: qErr } = await sb.rpc('admin_organisation_summary')
      if (qErr) throw qErr
      setRows((data as OrgSummary[]) || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load organisations.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const counts = useMemo(
    () => ({
      clients: rows.filter((r) => !r.is_demo).length,
      demo: rows.filter((r) => r.is_demo).length,
      all: rows.length,
    }),
    [rows],
  )

  const shown = useMemo(() => {
    const base =
      filter === 'clients' ? rows.filter((r) => !r.is_demo) : filter === 'demo' ? rows.filter((r) => r.is_demo) : rows
    const q = search.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.sector || '').toLowerCase().includes(q) ||
        (r.plan || '').toLowerCase().includes(q),
    )
  }, [rows, filter, search])

  return (
    <PageFrame>
      <PageHeader
        title="Organisations"
        description="Every client organisation RegAnchor works with. Open one to review gateway posture, members, requests and the admin audit trail for that organisation only."
      />

      {error ? <Notice tone="risk">{error}</Notice> : null}

      <div className={styles.toolbar}>
        <input
          className={styles.search}
          type="search"
          value={search}
          placeholder="Search by name, sector or plan"
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search organisations"
        />
        <div className={styles.filters} role="tablist" aria-label="Filter organisations">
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
      </div>

      {loading ? (
        <BrandLoader fill label="Loading organisations" />
      ) : shown.length === 0 ? (
        <EmptyState
          title={search.trim() ? 'No matching organisations' : 'No organisations in this view'}
          body="Demo and test organisations are kept separate from real clients so they never mix in day-to-day work."
        />
      ) : (
        <Ledger>
          {shown.map((r) => {
            const openBits = [
              r.pending_posture ? `${r.pending_posture} posture` : null,
              r.pending_support ? `${r.pending_support} support` : null,
            ].filter(Boolean)
            return (
              <LedgerRow
                key={r.id}
                onClick={() => navigate(`/organisations/${r.id}`)}
                title={r.name}
                description={[
                  r.is_demo ? 'Demo' : 'Client',
                  planLabel(r.plan, r.subscription_status),
                  r.route_via_ai_gateway ? 'Cloudflare AI Gateway' : 'Direct to provider',
                  `${r.member_count} member${r.member_count === 1 ? '' : 's'}`,
                  `${r.asset_count} asset${r.asset_count === 1 ? '' : 's'}`,
                  openBits.length ? `Open: ${openBits.join(', ')}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                meta={<StatusLabel tone={captureTone(r)}>{captureLabel(r)}</StatusLabel>}
              />
            )
          })}
        </Ledger>
      )}
    </PageFrame>
  )
}
