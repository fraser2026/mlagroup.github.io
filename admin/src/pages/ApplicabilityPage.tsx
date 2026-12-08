import { useCallback, useEffect, useState } from 'react'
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
  StatusLabel,
  type StatusTone,
} from '@ra/ui'
import { usePageChrome } from '@ra/ui/shellChrome'
import { sb } from '../lib/supabase'
import styles from './Catalogue.module.css'
import rq from './RequirementsPage.module.css'

type Counts = {
  assets: number
  unset: number
  inferred: number
  confirmed: number
  needs_rescope: number
}

type Sample = {
  id: string
  name: string
  org_name: string
  scoping_status: string
  risk_tier: string | null
  purpose_category: string | null
  would_add: number
  matched: number
  assigned_not_required: number
}

type DiffRow = {
  control_number: number | null
  title: string
  is_org_level: boolean
  action: string
  via_requirements: string[]
  current_status: string | null
  triggered_by: string | null
}

type ReqRow = {
  key: string
  citation: string
  title: string
  match_reason: string
  effective_from: string | null
}

type AssetDetail = {
  asset: {
    id: string
    name: string
    org_id: string
    risk_tier: string | null
    purpose_category: string | null
    system_type: string | null
    scoping_status: string
    scoping_facts: Record<string, unknown>
    effective_facts: Record<string, unknown>
  }
  requirements: ReqRow[]
  diff: DiffRow[]
}

function statusTone(status: string): StatusTone {
  if (status === 'confirmed') return 'ok'
  if (status === 'inferred') return 'info'
  if (status === 'needs_rescope') return 'warn'
  return 'neutral'
}

function actionTone(action: string): StatusTone {
  if (action === 'would_add') return 'warn'
  if (action === 'matched') return 'ok'
  return 'neutral'
}

function actionLabel(action: string) {
  if (action === 'would_add') return 'Would add'
  if (action === 'matched') return 'Matched'
  if (action === 'assigned_not_required') return 'Assigned, not required'
  return action
}

export function ApplicabilityPage() {
  usePageChrome({
    title: 'Applicability',
    breadcrumbs: [{ label: 'Methodology' }, { label: 'Applicability' }],
  })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [counts, setCounts] = useState<Counts | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const [detail, setDetail] = useState<AssetDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const { data, error: err } = await sb.rpc('reg_admin_applicability_overview', { p_limit: 40 })
    setLoading(false)
    if (err) {
      setError(err.message)
      return
    }
    const payload = data as { counts: Counts; samples: Sample[] }
    setCounts(payload.counts)
    setSamples(payload.samples || [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function openAsset(id: string) {
    setDetailLoading(true)
    setNotice(null)
    const { data, error: err } = await sb.rpc('reg_admin_applicability_asset', { p_system_id: id })
    setDetailLoading(false)
    if (err) {
      setError(err.message)
      return
    }
    setDetail(data as AssetDetail)
  }

  async function inferFacts(write: boolean) {
    if (!detail) return
    setBusy(true)
    setNotice(null)
    const { error: err } = await sb.rpc('reg_admin_infer_scoping_facts', {
      p_system_id: detail.asset.id,
      p_write: write,
    })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setNotice(write ? 'Scoping facts written from the latest assessment.' : 'Inference preview only; nothing written.')
    await openAsset(detail.asset.id)
    if (write) await load()
  }

  async function setJurisdictions(juris: string[]) {
    if (!detail) return
    setBusy(true)
    setNotice(null)
    const nextFacts = {
      ...(detail.asset.scoping_facts || {}),
      jurisdictions: juris,
    }
    const { error: err } = await sb.rpc('set_asset_scoping_facts', {
      p_system_id: detail.asset.id,
      p_facts: nextFacts,
      p_status: detail.asset.scoping_status === 'unset' ? 'inferred' : detail.asset.scoping_status,
    })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setNotice(`Jurisdictions set to ${juris.join(', ')}. Diff is still dry-run only.`)
    await openAsset(detail.asset.id)
    await load()
  }

  return (
    <PageFrame>
      <PageHeader
        title="Applicability"
        description="Inspect scoping facts and the control diff. Clients add missing controls from the asset Overview. This page does not change their ledger."
        actions={
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
            Refresh
          </Button>
        }
      />

      {error && (
        <Notice tone="risk" title="Could not load">
          {error}
        </Notice>
      )}
      {notice && !error && (
        <Notice tone="quiet" title="Updated">
          {notice}
        </Notice>
      )}

      {loading ? (
        <BrandLoader label="Loading applicability overview" />
      ) : (
        <>
          {counts && (
            <div className={styles.metaRow} style={{ marginBottom: 16, gap: 16, display: 'flex', flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--ra-text-2)', fontSize: 13 }}>
                Assets <strong style={{ color: 'var(--ra-ink)', fontWeight: 500 }}>{counts.assets}</strong>
              </span>
              <span style={{ color: 'var(--ra-text-2)', fontSize: 13 }}>
                Unset <strong style={{ color: 'var(--ra-ink)', fontWeight: 500 }}>{counts.unset}</strong>
              </span>
              <span style={{ color: 'var(--ra-text-2)', fontSize: 13 }}>
                Inferred <strong style={{ color: 'var(--ra-ink)', fontWeight: 500 }}>{counts.inferred}</strong>
              </span>
              <span style={{ color: 'var(--ra-text-2)', fontSize: 13 }}>
                Confirmed <strong style={{ color: 'var(--ra-ink)', fontWeight: 500 }}>{counts.confirmed}</strong>
              </span>
              <span style={{ color: 'var(--ra-text-2)', fontSize: 13 }}>
                Needs rescope{' '}
                <strong style={{ color: 'var(--ra-ink)', fontWeight: 500 }}>{counts.needs_rescope}</strong>
              </span>
            </div>
          )}

          <Notice tone="quiet" title="Decision 2: clients apply from the app">
            Diff is read-only here. Clients add missing required controls from the asset Overview (“Add N required
            controls”). Existing assessment assignments are not removed.
          </Notice>

          {samples.length === 0 ? (
            <EmptyState title="No assets" body="No registry assets to preview." />
          ) : (
            <Ledger>
              {samples.map((s) => (
                <LedgerRow
                  key={s.id}
                  onClick={() => void openAsset(s.id)}
                  title={s.name}
                  meta={
                    <span style={{ color: 'var(--ra-text-2)', fontSize: 12 }}>
                      {s.org_name}
                      {s.risk_tier ? ` · ${s.risk_tier}` : ''}
                      {s.purpose_category ? ` · ${s.purpose_category}` : ''}
                    </span>
                  }
                  trailing={
                    <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <StatusLabel tone={statusTone(s.scoping_status)}>{s.scoping_status}</StatusLabel>
                      <span style={{ color: 'var(--ra-text-2)', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                        +{s.would_add} / {s.matched} match
                      </span>
                    </span>
                  }
                />
              ))}
            </Ledger>
          )}
        </>
      )}

      <Drawer
        open={!!detail || detailLoading}
        onClose={() => setDetail(null)}
        title={detail?.asset.name || 'Asset applicability'}
      >
        {detailLoading && !detail ? (
          <BrandLoader label="Loading asset" />
        ) : detail ? (
          <div className={rq.sections}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              <StatusLabel tone={statusTone(detail.asset.scoping_status)}>
                {detail.asset.scoping_status}
              </StatusLabel>
              {detail.asset.risk_tier && (
                <span style={{ color: 'var(--ra-text-2)', fontSize: 12 }}>{detail.asset.risk_tier}</span>
              )}
            </div>

            <p style={{ margin: '0 0 12px', color: 'var(--ra-text-2)', fontSize: 13, lineHeight: 1.5 }}>
              Effective facts drive requirement match. Set jurisdictions before the diff can populate. Infer maps
              today&apos;s assessment scores where possible; Annex III and SMF stay for a short re-scope.
            </p>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void inferFacts(false)}>
                Preview infer
              </Button>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void inferFacts(true)}>
                Write inferred facts
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setJurisdictions(['UK'])}>
                Jurisdictions: UK
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void setJurisdictions(['UK', 'EU'])}
              >
                UK + EU
              </Button>
            </div>

            <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 500, color: 'var(--ra-ink)' }}>
              Effective facts
            </h3>
            <pre
              style={{
                margin: '0 0 16px',
                padding: 10,
                background: 'var(--ra-paper)',
                border: '1px solid var(--ra-line)',
                borderRadius: 'var(--ra-radius-control)',
                fontSize: 11,
                lineHeight: 1.45,
                overflow: 'auto',
                color: 'var(--ra-text-2)',
                fontFamily: 'var(--ra-font-mono)',
              }}
            >
              {JSON.stringify(detail.asset.effective_facts, null, 2)}
            </pre>

            <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 500, color: 'var(--ra-ink)' }}>
              Applicable requirements ({detail.requirements.length})
            </h3>
            {detail.requirements.length === 0 ? (
              <p style={{ margin: '0 0 16px', color: 'var(--ra-text-3)', fontSize: 12 }}>
                None yet. Usually means jurisdictions are empty or facts do not match seeded rules.
              </p>
            ) : (
              <ul style={{ margin: '0 0 16px', paddingLeft: 18, color: 'var(--ra-text-2)', fontSize: 12, lineHeight: 1.5 }}>
                {detail.requirements.map((r) => (
                  <li key={r.key}>
                    <span style={{ color: 'var(--ra-ink)' }}>{r.citation}</span>
                    {' · '}
                    {r.match_reason}
                  </li>
                ))}
              </ul>
            )}

            <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 500, color: 'var(--ra-ink)' }}>
              Control diff (dry-run)
            </h3>
            {detail.diff.length === 0 ? (
              <EmptyState title="No diff" body="No required or assigned controls to compare." />
            ) : (
              <Ledger>
                {detail.diff.map((d, i) => (
                  <LedgerRow
                    key={`${d.action}-${d.control_number}-${i}`}
                    title={`${d.control_number ?? '—'} · ${d.title}`}
                    meta={
                      <span style={{ color: 'var(--ra-text-2)', fontSize: 12 }}>
                        {d.via_requirements?.length ? d.via_requirements.join(', ') : d.is_org_level ? 'org baseline' : '—'}
                        {d.triggered_by ? ` · was ${d.triggered_by}` : ''}
                      </span>
                    }
                    trailing={<StatusLabel tone={actionTone(d.action)}>{actionLabel(d.action)}</StatusLabel>}
                  />
                ))}
              </Ledger>
            )}
          </div>
        ) : null}
      </Drawer>
    </PageFrame>
  )
}
