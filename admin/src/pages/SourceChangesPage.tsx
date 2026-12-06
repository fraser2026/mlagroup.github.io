import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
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
  type StatusTone,
} from '@ra/ui'
import { usePageChrome } from '@ra/ui/shellChrome'
import { sb } from '../lib/supabase'
import styles from './Catalogue.module.css'
import rq from './RequirementsPage.module.css'
import sc from './SourceChangesPage.module.css'

type ChangeStatus = 'open' | 'accepted' | 'dismissed'
type ChangeKind = 'text_changed' | 'page_changed'

type ChangeRow = {
  id: string
  kind: ChangeKind
  status: ChangeStatus
  source_key: string
  source_title: string
  requirement_key: string | null
  citation: string | null
  title: string | null
  review_state: string | null
  url: string | null
  before_text: string | null
  after_text: string | null
  detected_at: string
  last_seen_at: string
  decided_at: string | null
  decided_by_name: string | null
  note: string | null
  impact: { obligations: number; controls: number; citations: number; assets: number }
}

type WatchRun = {
  started_at: string
  finished_at: string | null
  trigger: 'schedule' | 'manual'
  checked: number
  changed: number
  failed: number
  failures: { target: string; key: string; error: string }[]
}

type WatchStatus = {
  last_run: WatchRun | null
  text_watched: number
  pages_watched: number
  manual_sources: string[]
  unwatched: string[]
  open: number
}

type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }

const STATUS_LABEL: Record<ChangeStatus, string> = { open: 'Open', accepted: 'Accepted', dismissed: 'Dismissed' }
const STATUS_TONE: Record<ChangeStatus, StatusTone> = { open: 'warn', accepted: 'ok', dismissed: 'neutral' }
const KIND_LABEL: Record<ChangeKind, string> = { text_changed: 'Text of the law changed', page_changed: 'Guidance page changed' }

const FILTER_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'dismissed', label: 'Dismissed' },
  { value: 'all', label: 'All changes' },
]

function formatDate(value: string | null, withTime = false) {
  if (!value) return ''
  return new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: 'Europe/London',
  })
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`
}

function impactText(impact: ChangeRow['impact']) {
  const parts = [
    impact.obligations ? plural(impact.obligations, 'obligation') : '',
    impact.controls ? plural(impact.controls, 'control') : '',
    impact.citations ? plural(impact.citations, 'citation') : '',
    impact.assets ? plural(impact.assets, 'asset') : '',
  ].filter(Boolean)
  return parts.length ? `Affects ${parts.join(', ')}` : 'Not cited in the product'
}

const MAX_DIFF_LINES = 2500

/** Line diff by longest common subsequence; registry texts are a few hundred lines at most. */
function diffLines(before: string, after: string): DiffLine[] | null {
  const a = before.split('\n')
  const b = after.split('\n')
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return null
  const lcs: Uint16Array[] = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] })
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ kind: 'removed', text: a[i++] })
    } else {
      out.push({ kind: 'added', text: b[j++] })
    }
  }
  while (i < a.length) out.push({ kind: 'removed', text: a[i++] })
  while (j < b.length) out.push({ kind: 'added', text: b[j++] })
  return out
}

/** Changed lines with two lines of context; long unchanged runs fold into a gap marker. */
function withContext(lines: DiffLine[], context = 2): (DiffLine | { kind: 'gap'; count: number })[] {
  const keep = lines.map(() => false)
  lines.forEach((l, idx) => {
    if (l.kind === 'same') return
    for (let k = Math.max(0, idx - context); k <= Math.min(lines.length - 1, idx + context); k++) keep[k] = true
  })
  const out: (DiffLine | { kind: 'gap'; count: number })[] = []
  let gap = 0
  lines.forEach((l, idx) => {
    if (keep[idx]) {
      if (gap) out.push({ kind: 'gap', count: gap })
      gap = 0
      out.push(l)
    } else gap++
  })
  if (gap) out.push({ kind: 'gap', count: gap })
  return out
}

export function SourceChangesPage() {
  usePageChrome({
    title: 'Source changes',
    breadcrumbs: [{ label: 'Source changes' }],
  })

  const [rows, setRows] = useState<ChangeRow[]>([])
  const [status, setStatus] = useState<WatchStatus | null>(null)
  const [filter, setFilter] = useState('open')
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [note, setNote] = useState('')

  const load = useCallback(async (which: string) => {
    setError('')
    try {
      const [changes, watch] = await Promise.all([
        sb.rpc('reg_admin_changes', { p_status: which === 'all' ? null : which }),
        sb.rpc('reg_admin_watch_status'),
      ])
      if (changes.error) throw changes.error
      if (watch.error) throw watch.error
      setRows((changes.data as ChangeRow[]) || [])
      setStatus(watch.data as WatchStatus)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load source changes.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(filter)
  }, [load, filter])

  const current = useMemo(() => rows.find((r) => r.id === openId) || null, [rows, openId])

  const diff = useMemo(() => {
    if (!current?.before_text || !current.after_text) return null
    const lines = diffLines(current.before_text, current.after_text)
    return lines ? withContext(lines) : null
  }, [current])

  async function runCheck() {
    setRunning(true)
    setError('')
    setNotice('')
    try {
      const { data, error: fnErr } = await sb.functions.invoke('reg-watch', { body: { trigger: 'manual' } })
      if (fnErr) throw fnErr
      const result = data as { ok: boolean; error?: string; checked?: number; changed?: number; failed?: number }
      if (!result.ok) throw new Error(result.error || 'The check did not complete.')
      setNotice(
        `Checked ${plural(result.checked || 0, 'source')}. ${plural(result.changed || 0, 'change')} found` +
          (result.failed ? `, ${result.failed} could not be read.` : '.'),
      )
      await load(filter)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The check did not complete.')
    } finally {
      setRunning(false)
    }
  }

  function openRow(row: ChangeRow) {
    setOpenId(row.id)
    setNote('')
    setError('')
    setNotice('')
  }

  async function decide(decision: 'accept' | 'dismiss') {
    if (!current) return
    const prompt =
      decision === 'accept'
        ? current.kind === 'text_changed'
          ? 'Accept this text as the new captured text? The registry stores it and records the edit. Review the summary, dates and links on the requirement afterwards.'
          : 'Accept this page as the new reference? Future checks compare against it.'
        : 'Dismiss this change? The same text will not be raised again.'
    if (!window.confirm(prompt)) return
    setSaving(true)
    setError('')
    try {
      const { error: dErr } = await sb.rpc('reg_admin_decide_change', {
        p_id: current.id,
        p_decision: decision,
        p_note: note.trim() || null,
      })
      if (dErr) throw dErr
      setOpenId(null)
      setNotice(decision === 'accept' ? 'Change accepted.' : 'Change dismissed.')
      await load(filter)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the decision.')
    } finally {
      setSaving(false)
    }
  }

  const header = (
    <PageHeader
      title="Source changes"
      description="A weekly check compares the official text behind the registry with what RegAnchor holds. Differences wait here for review; nothing in the product changes until you accept one."
      actions={
        <Button pending={running} onClick={() => void runCheck()}>
          Run check now
        </Button>
      }
    />
  )

  if (loading) {
    return (
      <PageFrame>
        {header}
        <BrandLoader fill label="Loading source changes" />
      </PageFrame>
    )
  }

  const run = status?.last_run || null

  return (
    <PageFrame>
      {header}
      {error && !openId ? <Notice tone="risk">{error}</Notice> : null}
      {notice && !openId ? <Notice tone="quiet">{notice}</Notice> : null}
      {running ? <Notice tone="quiet">Reading every watched source. This takes a minute or two.</Notice> : null}

      {status ? (
        <section className={sc.status}>
          <dl className={rq.facts}>
            <dt>Last check</dt>
            <dd>
              {run
                ? `${formatDate(run.started_at, true)} · ${run.trigger === 'schedule' ? 'Scheduled' : 'Run by hand'} · ${plural(run.checked, 'source')} read`
                : 'Not run yet. Checks run every Monday at 06:00 UTC.'}
            </dd>
            {run?.failed ? (
              <>
                <dt>Could not read</dt>
                <dd>
                  {run.failures.map((f) => (
                    <div key={`${f.target}-${f.key}`} className={sc.failure}>
                      <span className={rq.ident}>{f.key}</span> <span className={rq.quiet}>{f.error}</span>
                    </div>
                  ))}
                </dd>
              </>
            ) : null}
            <dt>Watched</dt>
            <dd>
              {plural(status.text_watched, 'clause')} by text, {plural(status.pages_watched, 'guidance page')}
            </dd>
            {status.manual_sources.length ? (
              <>
                <dt>Checked by hand</dt>
                <dd>{status.manual_sources.join(', ')}</dd>
              </>
            ) : null}
            {status.unwatched.length ? (
              <>
                <dt>Not watched</dt>
                <dd className={rq.ident}>{status.unwatched.join(', ')}</dd>
              </>
            ) : null}
          </dl>
        </section>
      ) : null}

      <div className={sc.toolbar}>
        <SelectMenu aria-label="Status" value={filter} options={FILTER_OPTIONS} onChange={setFilter} className={rq.filter} />
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title={filter === 'open' ? 'No open changes' : 'No changes'}
          body={filter === 'open' ? 'Every watched source matches the registry.' : 'Nothing has been recorded with this status.'}
        />
      ) : (
        <Ledger>
          {rows.map((row) => (
            <LedgerRow
              key={row.id}
              title={
                <button type="button" className={rq.rowTitle} onClick={() => openRow(row)}>
                  <span>{row.title || row.source_title}</span>
                  {row.citation ? <span className={rq.rowCitation}>{row.citation}</span> : null}
                </button>
              }
              description={[KIND_LABEL[row.kind], `Found ${formatDate(row.detected_at)}`, impactText(row.impact)].join(' · ')}
              meta={<StatusLabel tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</StatusLabel>}
            />
          ))}
        </Ledger>
      )}

      <Drawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={current?.title || current?.source_title || 'Change'}
        description={current ? [current.citation, current.source_title].filter(Boolean).join(' · ') : undefined}
        footer={
          current?.status === 'open' ? (
            <div className={styles.footer}>
              <Button variant="ghost" disabled={saving} onClick={() => void decide('dismiss')}>
                Dismiss
              </Button>
              <Button pending={saving} onClick={() => void decide('accept')}>
                Accept
              </Button>
            </div>
          ) : undefined
        }
      >
        {error ? <Notice tone="risk">{error}</Notice> : null}
        {current ? (
          <div className={rq.sections}>
            <section className={rq.section}>
              <h3 className={rq.sectionTitle}>Change</h3>
              <dl className={rq.facts}>
                <dt>Status</dt>
                <dd>
                  <StatusLabel tone={STATUS_TONE[current.status]}>{STATUS_LABEL[current.status]}</StatusLabel>
                </dd>
                <dt>Kind</dt>
                <dd>{KIND_LABEL[current.kind]}</dd>
                <dt>Found</dt>
                <dd>
                  {formatDate(current.detected_at, true)}
                  {current.last_seen_at !== current.detected_at ? (
                    <span className={rq.quiet}> · last seen {formatDate(current.last_seen_at, true)}</span>
                  ) : null}
                </dd>
                {current.requirement_key ? (
                  <>
                    <dt>Requirement</dt>
                    <dd>
                      <Link to={`/requirements?key=${encodeURIComponent(current.requirement_key)}`} className={sc.link}>
                        <span className={rq.ident}>{current.requirement_key}</span>
                      </Link>
                    </dd>
                  </>
                ) : null}
                <dt>Impact</dt>
                <dd>{impactText(current.impact)}</dd>
                {current.url ? (
                  <>
                    <dt>Source</dt>
                    <dd>
                      <a href={current.url} target="_blank" rel="noreferrer" className={sc.link}>
                        Open the official text
                      </a>
                    </dd>
                  </>
                ) : null}
                {current.decided_at ? (
                  <>
                    <dt>Decided</dt>
                    <dd>
                      {formatDate(current.decided_at, true)}
                      {current.decided_by_name ? ` · ${current.decided_by_name}` : ' · Automatically, the source matched again'}
                    </dd>
                  </>
                ) : null}
                {current.note ? (
                  <>
                    <dt>Note</dt>
                    <dd>{current.note}</dd>
                  </>
                ) : null}
              </dl>
              {current.status === 'open' ? (
                <label className={styles.label}>
                  Note for the review log
                  <input
                    className={styles.input}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="What changed and what you did about it (optional)"
                  />
                </label>
              ) : null}
            </section>

            <section className={rq.section}>
              <h3 className={rq.sectionTitle}>What changed</h3>
              {diff ? (
                diff.some((l) => l.kind === 'added' || l.kind === 'removed') ? (
                  <div className={sc.diff}>
                    {diff.map((l, idx) =>
                      l.kind === 'gap' ? (
                        <div key={idx} className={sc.gap}>
                          {plural(l.count, 'unchanged line')}
                        </div>
                      ) : (
                        <div key={idx} className={sc[l.kind]}>
                          <span className={sc.mark} aria-hidden>
                            {l.kind === 'added' ? '+' : l.kind === 'removed' ? '−' : ''}
                          </span>
                          <span className={sc.lineText}>{l.text || ' '}</span>
                        </div>
                      ),
                    )}
                  </div>
                ) : (
                  <p className={rq.quiet}>Only spacing or line breaks differ.</p>
                )
              ) : current.after_text ? (
                <div className={rq.legal}>{current.after_text}</div>
              ) : (
                <p className={rq.quiet}>No text was stored for this change.</p>
              )}
              {current.kind === 'page_changed' ? (
                <p className={rq.quiet}>
                  Page text is the main content only, without navigation. Check whether the change alters what the registry
                  summarises before accepting.
                </p>
              ) : null}
            </section>
          </div>
        ) : null}
      </Drawer>
    </PageFrame>
  )
}
