import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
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
import { RequirementAlignPanel } from '../components/RequirementAlignPanel'
import { sb } from '../lib/supabase'
import styles from './Catalogue.module.css'
import rq from './RequirementsPage.module.css'
import sc from './SourceChangesPage.module.css'

type ChangeStatus = 'open' | 'accepted' | 'dismissed'
type ChangeKind =
  | 'text_changed'
  | 'page_changed'
  | 'version_available'
  | 'effects_pending'
  | 'feed_item'
  | 'handbook_notice'

type DraftEdit = { action: string; target: string; detail: string }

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
  draft_summary: string | null
  draft_classification: string | null
  draft_proposed_edits: DraftEdit[] | null
  draft_model: string | null
  drafted_at: string | null
  draft_error: string | null
  published_in_version_id: string | null
  published_version_label: string | null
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
  versions_watched?: number
  effects_watched?: number
  feeds_watched?: number
  manual_sources: string[]
  unwatched: string[]
  open: number
  open_undrafted?: number
}

type PublishStatus = {
  current_version: {
    id: string
    version_label: string
    published_at: string
    catalogue_hash: string
  } | null
  accepted_unpublished: number
  accepted_unpublished_kinds: Record<string, number>
  open: number
}

type ImpactDetail = {
  obligations: {
    id: string
    key: string
    requirement_key: string | null
    title: string
    framework: string
  }[]
  controls: { id: string; number: number | null; title: string; reference: string | null }[]
  assets: { id: string; name: string; org_name: string }[]
  asset_total: number
  citations: { id: string; target_type: string; target_key: string }[]
}

function defaultVersionLabel() {
  const d = new Date()
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }

const STATUS_LABEL: Record<ChangeStatus, string> = { open: 'Open', accepted: 'Accepted', dismissed: 'Dismissed' }
const STATUS_TONE: Record<ChangeStatus, StatusTone> = { open: 'warn', accepted: 'ok', dismissed: 'neutral' }
const KIND_LABEL: Record<ChangeKind, string> = {
  text_changed: 'Text of the law changed',
  page_changed: 'Guidance page changed',
  version_available: 'New consolidated EU version',
  effects_pending: 'UK unapplied effects changed',
  feed_item: 'Regulator feed item',
  handbook_notice: 'FCA Handbook Notice',
}

const CLASS_LABEL: Record<string, string> = {
  editorial: 'Editorial',
  date_change: 'Date change',
  substantive: 'Substantive',
  likely_noise: 'Likely noise',
  unclear: 'Unclear',
}

function acceptPrompt(kind: ChangeKind): string {
  switch (kind) {
    case 'text_changed':
      return 'Accept this text as the new captured text? The registry stores it and records the edit. Review the summary, dates and links on the requirement afterwards.'
    case 'page_changed':
      return 'Accept this page as the new reference? Future checks compare against it.'
    case 'version_available':
      return 'Acknowledge this consolidated CELEX for the watcher? Requirement text is not re-captured until you run the capture script.'
    case 'effects_pending':
      return 'Acknowledge this unapplied-effects baseline? The product text is unchanged until you review and re-capture where needed.'
    case 'feed_item':
    case 'handbook_notice':
      return 'Acknowledge these feed items as reviewed? Nothing in the product changes until you edit the registry yourself.'
  }
}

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
  const [publishStatus, setPublishStatus] = useState<PublishStatus | null>(null)
  const [filter, setFilter] = useState('open')
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [publishLabel, setPublishLabel] = useState(defaultVersionLabel)
  const [publishNote, setPublishNote] = useState('')
  const [impactOpen, setImpactOpen] = useState(false)
  const [impactDetail, setImpactDetail] = useState<ImpactDetail | null>(null)
  const [impactLoading, setImpactLoading] = useState(false)
  const [impactError, setImpactError] = useState('')
  const [alignKey, setAlignKey] = useState<string | null>(null)
  const [alignTabs, setAlignTabs] = useState<{ key: string; title: string }[]>([])

  const load = useCallback(async (which: string, opts?: { quiet?: boolean }) => {
    setError('')
    if (opts?.quiet) setRefreshing(true)
    try {
      const [changes, watch, publish] = await Promise.all([
        sb.rpc('reg_admin_changes', { p_status: which === 'all' ? null : which }),
        sb.rpc('reg_admin_watch_status'),
        sb.rpc('reg_admin_publish_status'),
      ])
      if (changes.error) throw changes.error
      if (watch.error) throw watch.error
      if (publish.error) throw publish.error
      setRows((changes.data as ChangeRow[]) || [])
      setStatus(watch.data as WatchStatus)
      setPublishStatus(publish.data as PublishStatus)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load source changes.')
    } finally {
      setLoading(false)
      setRefreshing(false)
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

  async function publishBaseline() {
    const trimmed = publishLabel.trim()
    if (!trimmed) {
      setError('Version label is required.')
      return
    }
    const pending = publishStatus?.accepted_unpublished || 0
    const confirmMsg =
      pending > 0
        ? `Publish methodology version “${trimmed}”? This freezes the live registry and includes ${plural(pending, 'accepted source change')} in the baseline. Clients with a stamped assessment can then see wording updates.`
        : `Publish methodology version “${trimmed}”? This freezes the live registry as the current baseline. No accepted watcher changes are waiting to be included.`
    if (!window.confirm(confirmMsg)) return
    setPublishing(true)
    setError('')
    setNotice('')
    try {
      const { data, error: rpcErr } = await sb.rpc('publish_methodology_version', {
        p_version_label: trimmed,
        p_note: publishNote.trim() || null,
      })
      if (rpcErr) throw rpcErr
      const row = (Array.isArray(data) ? data[0] : data) as { version_label?: string; catalogue_hash?: string } | null
      setNotice(
        row?.version_label
          ? `Published ${row.version_label}${row.catalogue_hash ? ` · catalogue ${row.catalogue_hash}` : ''}.`
          : 'Published methodology baseline.',
      )
      setPublishNote('')
      setPublishLabel(defaultVersionLabel())
      await load(filter)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Publish failed.')
    } finally {
      setPublishing(false)
    }
  }

  async function runDraft(changeId?: string) {
    setDrafting(true)
    setError('')
    setNotice('')
    try {
      const { data, error: fnErr } = await sb.functions.invoke('reg-change-draft', {
        body: changeId ? { id: changeId } : {},
      })
      if (fnErr) throw fnErr
      const result = data as { ok: boolean; error?: string; drafted?: number; failed?: number }
      if (!result.ok) throw new Error(result.error || 'Drafting did not complete.')
      setNotice(
        `Drafted ${plural(result.drafted || 0, 'summary')}` +
          (result.failed ? `, ${result.failed} failed.` : '.'),
      )
      await load(filter)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Drafting did not complete.')
    } finally {
      setDrafting(false)
    }
  }

  function openRow(row: ChangeRow) {
    setOpenId(row.id)
    setNote('')
    setError('')
    setNotice('')
    setImpactOpen(false)
    setImpactDetail(null)
    setImpactError('')
    setAlignKey(null)
    setAlignTabs([])
  }

  function openAlign(requirementKey: string, title?: string) {
    const label = title || requirementKey
    setAlignTabs((prev) =>
      prev.some((t) => t.key === requirementKey) ? prev : [...prev, { key: requirementKey, title: label }],
    )
    setAlignKey(requirementKey)
  }

  function clearAlign() {
    setAlignKey(null)
    setAlignTabs([])
  }

  function closeAlignTab(key: string) {
    setAlignTabs((prev) => {
      const next = prev.filter((t) => t.key !== key)
      setAlignKey((active) => {
        if (active !== key) return active
        return next.length ? next[next.length - 1].key : null
      })
      return next
    })
  }

  /** Close the active obligation tab only (peel one layer). */
  function closeAlign() {
    if (!alignKey) {
      clearAlign()
      return
    }
    closeAlignTab(alignKey)
  }

  /**
   * Leave the source change. Obligation panels close with it so nothing lingers —
   * same end state as a hard lock, without trapping the reviewer.
   */
  function closeChangeDrawer() {
    clearAlign()
    setOpenId(null)
    setImpactOpen(false)
    setImpactDetail(null)
    setImpactError('')
  }

  const alignTitle = alignTabs.find((t) => t.key === alignKey)?.title || alignKey || 'Requirement'

  async function loadImpact(changeId: string) {
    setImpactLoading(true)
    setImpactError('')
    try {
      const { data, error: iErr } = await sb.rpc('reg_admin_change_impact', { p_id: changeId })
      if (iErr) throw iErr
      setImpactDetail(data as ImpactDetail)
    } catch (e) {
      setImpactDetail(null)
      setImpactError(e instanceof Error ? e.message : 'Could not load what this change affects.')
    } finally {
      setImpactLoading(false)
    }
  }

  function toggleImpact() {
    if (!current) return
    if (impactOpen) {
      setImpactOpen(false)
      return
    }
    setImpactOpen(true)
    if (!impactDetail) void loadImpact(current.id)
  }

  async function decide(decision: 'accept' | 'dismiss') {
    if (!current) return
    const prompt =
      decision === 'accept'
        ? acceptPrompt(current.kind)
        : 'Dismiss this change? The same fingerprint will not be raised again.'
    if (!window.confirm(prompt)) return
    const decidedId = current.id
    const decidedTitle = current.title || current.source_title || 'Change'
    const hadDraft = !!current.drafted_at
    const decisionNote = note.trim() || null
    setSaving(true)
    setError('')
    try {
      const { error: dErr } = await sb.rpc('reg_admin_decide_change', {
        p_id: decidedId,
        p_decision: decision,
        p_note: decisionNote,
      })
      if (dErr) throw dErr

      // Leave Open immediately so Accept / Dismiss always have a visible consequence.
      setOpenId(null)
      clearAlign()
      setNote('')
      setRows((prev) => {
        if (filter === 'open') return prev.filter((r) => r.id !== decidedId)
        if (filter === 'all') {
          return prev.map((r) =>
            r.id === decidedId
              ? {
                  ...r,
                  status: (decision === 'accept' ? 'accepted' : 'dismissed') as ChangeStatus,
                  decided_at: new Date().toISOString(),
                  note: decisionNote,
                }
              : r,
          )
        }
        return prev.filter((r) => r.id !== decidedId)
      })
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              open: Math.max(0, (prev.open || 0) - 1),
              open_undrafted:
                prev.open_undrafted != null
                  ? Math.max(0, prev.open_undrafted - (hadDraft ? 0 : 1))
                  : prev.open_undrafted,
            }
          : prev,
      )
      if (decision === 'accept') {
        setPublishStatus((prev) =>
          prev ? { ...prev, accepted_unpublished: (prev.accepted_unpublished || 0) + 1 } : prev,
        )
      }
      setNotice(
        decision === 'accept'
          ? `Accepted “${decidedTitle}”. Removed from Open.`
          : `Dismissed “${decidedTitle}”. Removed from Open.`,
      )
      await load(filter, { quiet: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the decision.')
      await load(filter, { quiet: true })
    } finally {
      setSaving(false)
    }
  }

  async function reopen() {
    if (!current || current.status === 'open') return
    if (current.published_in_version_id) {
      setError(
        current.published_version_label
          ? `This change is already in methodology baseline ${current.published_version_label}. Reopen is not available after publish.`
          : 'This change is already in a methodology baseline. Reopen is not available after publish.',
      )
      return
    }
    const wasAccepted = current.status === 'accepted'
    const prompt = wasAccepted
      ? 'Reopen this accepted change? It returns to Open and any Accept side effects on the watcher baseline are undone.'
      : 'Reopen this dismissed change? It returns to Open so you can accept or dismiss again.'
    if (!window.confirm(prompt)) return
    const reopenId = current.id
    const reopenTitle = current.title || current.source_title || 'Change'
    const reopenNote = note.trim() || null
    setSaving(true)
    setError('')
    try {
      const { error: rErr } = await sb.rpc('reg_admin_reopen_change', {
        p_id: reopenId,
        p_note: reopenNote,
      })
      if (rErr) throw rErr

      setOpenId(null)
      clearAlign()
      setNote('')
      setRows((prev) => {
        if (filter === 'open') return prev
        if (filter === 'all') {
          return prev.map((r) =>
            r.id === reopenId
              ? {
                  ...r,
                  status: 'open' as ChangeStatus,
                  decided_at: null,
                  decided_by_name: null,
                  note: reopenNote || r.note,
                }
              : r,
          )
        }
        return prev.filter((r) => r.id !== reopenId)
      })
      setStatus((prev) => (prev ? { ...prev, open: (prev.open || 0) + 1 } : prev))
      if (wasAccepted) {
        setPublishStatus((prev) =>
          prev
            ? { ...prev, accepted_unpublished: Math.max(0, (prev.accepted_unpublished || 0) - 1) }
            : prev,
        )
      }
      setNotice(`Reopened “${reopenTitle}”. Back in Open.`)
      if (filter === 'accepted' || filter === 'dismissed') setFilter('open')
      else await load(filter, { quiet: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reopen the change.')
      await load(filter, { quiet: true })
    } finally {
      setSaving(false)
    }
  }

  const header = (
    <PageHeader
      title="Source changes"
      description="A weekly check compares the official text behind the registry with what RegAnchor holds. Review and accept here, then publish a methodology baseline so clients can see wording updates against their assessment."
      actions={
        <>
          <Button
            variant="ghost"
            pending={drafting}
            disabled={running || publishing}
            onClick={() => void runDraft()}
          >
            Draft open summaries
          </Button>
          <Button pending={running} disabled={drafting || publishing} onClick={() => void runCheck()}>
            Run check now
          </Button>
        </>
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
      {refreshing ? <Notice tone="quiet">Updating the list…</Notice> : null}
      {running ? <Notice tone="quiet">Reading every watched source. This takes a minute or two.</Notice> : null}
      {drafting ? <Notice tone="quiet">Drafting summaries for open changes.</Notice> : null}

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
              {status.versions_watched != null ? `, ${plural(status.versions_watched, 'EU version')}` : ''}
              {status.effects_watched != null ? `, ${plural(status.effects_watched, 'UK effects feed')}` : ''}
              {status.feeds_watched != null ? `, ${plural(status.feeds_watched, 'regulator feed')}` : ''}
              {status.open_undrafted != null && status.open_undrafted > 0
                ? ` · ${plural(status.open_undrafted, 'open change')} without a draft`
                : ''}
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

      {publishStatus ? (
        <section className={sc.status}>
          <dl className={rq.facts}>
            <dt>Current baseline</dt>
            <dd>
              {publishStatus.current_version
                ? `${publishStatus.current_version.version_label} · ${formatDate(publishStatus.current_version.published_at, true)} · catalogue ${publishStatus.current_version.catalogue_hash}`
                : 'No methodology version is current.'}
            </dd>
            <dt>Ready to publish</dt>
            <dd>
              {publishStatus.accepted_unpublished
                ? `${plural(publishStatus.accepted_unpublished, 'accepted change')} not yet in a baseline`
                : 'No accepted watcher changes waiting. You can still publish to freeze the live registry.'}
            </dd>
          </dl>
          <div className={styles.form} style={{ marginTop: 12, maxWidth: 520 }}>
            <label className={styles.label}>
              Version label
              <input
                className={styles.input}
                value={publishLabel}
                onChange={(e) => setPublishLabel(e.target.value)}
                disabled={publishing}
              />
            </label>
            <label className={styles.label}>
              Note (optional)
              <input
                className={styles.input}
                value={publishNote}
                onChange={(e) => setPublishNote(e.target.value)}
                placeholder="Why this baseline, for the methodology log"
                disabled={publishing}
              />
            </label>
            <Button pending={publishing} disabled={running || drafting} onClick={() => void publishBaseline()}>
              Publish methodology baseline
            </Button>
            <p className={rq.quiet} style={{ marginTop: 8 }}>
              Publishing freezes approved requirements for dossiers and client change notices. Wording updates show for
              assessments stamped with a version 2 baseline. Guidance page and feed accepts do not create client wording
              notices on their own.
            </p>
          </div>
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
              description={[
                KIND_LABEL[row.kind],
                row.draft_classification ? CLASS_LABEL[row.draft_classification] || row.draft_classification : null,
                `Found ${formatDate(row.detected_at)}`,
                impactText(row.impact),
              ]
                .filter(Boolean)
                .join(' · ')}
              meta={<StatusLabel tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</StatusLabel>}
            />
          ))}
        </Ledger>
      )}

      <Drawer
        open={!!openId}
        onClose={closeChangeDrawer}
        closeOnEscape={alignTabs.length === 0}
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
          ) : current && !current.published_in_version_id ? (
            <div className={styles.footer}>
              <Button variant="ghost" pending={saving} onClick={() => void reopen()}>
                Reopen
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
                      <button
                        type="button"
                        className={sc.impactLink}
                        onClick={() => openAlign(current.requirement_key!, current.title || current.requirement_key!)}
                      >
                        <span className={rq.ident}>{current.requirement_key}</span>
                        <span className={sc.impactLinkAction}>Edit</span>
                      </button>
                    </dd>
                  </>
                ) : null}
                <dt>Impact</dt>
                <dd>
                  <div className={sc.impact}>
                    <span>{impactText(current.impact)}</span>
                    {current.impact.obligations ||
                    current.impact.controls ||
                    current.impact.citations ||
                    current.impact.assets ? (
                      <button
                        type="button"
                        className={sc.impactToggle}
                        aria-expanded={impactOpen}
                        onClick={() => toggleImpact()}
                      >
                        <ChevronDown
                          size={14}
                          strokeWidth={1.75}
                          aria-hidden
                          className={impactOpen ? `${sc.impactChevron} ${sc.impactChevronOpen}` : sc.impactChevron}
                        />
                        <span>{impactOpen ? 'Hide what is affected' : 'Show what is affected'}</span>
                      </button>
                    ) : null}
                    {impactOpen ? (
                      <div className={sc.impactDetail}>
                        {impactLoading ? <BrandLoader label="Loading impact" /> : null}
                        {impactError ? <Notice tone="risk">{impactError}</Notice> : null}
                        {impactDetail && !impactLoading ? (
                          <>
                            {impactDetail.obligations.length ? (
                              <div>
                                <div className={sc.impactLabel}>
                                  Obligations
                                  {impactDetail.obligations.length > 1
                                    ? ` · ${impactDetail.obligations.length} to review`
                                    : ''}
                                </div>
                                <ul className={sc.impactList}>
                                  {impactDetail.obligations.map((o) => {
                                    const reqKey = o.requirement_key || o.key
                                    const active = alignKey === reqKey
                                    return (
                                      <li key={o.id}>
                                        {reqKey ? (
                                          <button
                                            type="button"
                                            className={active ? `${sc.impactLink} ${sc.impactLinkActive}` : sc.impactLink}
                                            title={`Edit requirement ${reqKey} beside this change`}
                                            onClick={() => openAlign(reqKey, o.title || reqKey)}
                                          >
                                            <span className={rq.ident}>{reqKey}</span>
                                            {o.title ? <span> · {o.title}</span> : null}
                                            <span className={sc.impactLinkAction}>{active ? 'Open' : 'Edit'}</span>
                                          </button>
                                        ) : (
                                          <>
                                            <span className={rq.ident}>{o.key || o.id}</span>
                                            {o.title ? ` · ${o.title}` : ''}
                                          </>
                                        )}
                                      </li>
                                    )
                                  })}
                                </ul>
                              </div>
                            ) : null}
                            {impactDetail.controls.length ? (
                              <div>
                                <div className={sc.impactLabel}>Controls</div>
                                <ul className={sc.impactList}>
                                  {impactDetail.controls.map((c) => (
                                    <li key={c.id}>
                                      {c.number != null ? (
                                        <span className={rq.ident}>{c.number}</span>
                                      ) : null}
                                      {c.number != null ? ' · ' : ''}
                                      {c.title}
                                      {c.reference ? (
                                        <span className={rq.quiet}> · {c.reference}</span>
                                      ) : null}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {impactDetail.citations.length ? (
                              <div>
                                <div className={sc.impactLabel}>Citations</div>
                                <ul className={sc.impactList}>
                                  {impactDetail.citations.map((c) => (
                                    <li key={c.id}>
                                      <span className={rq.ident}>{c.target_key}</span>
                                      <span className={rq.quiet}> · {c.target_type}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {impactDetail.asset_total > 0 ? (
                              <div>
                                <div className={sc.impactLabel}>
                                  Assets
                                  {impactDetail.asset_total > impactDetail.assets.length
                                    ? ` · showing ${impactDetail.assets.length} of ${impactDetail.asset_total}`
                                    : ` · ${plural(impactDetail.asset_total, 'asset')}`}
                                </div>
                                <ul className={sc.impactList}>
                                  {impactDetail.assets.map((a) => (
                                    <li key={a.id}>
                                      {a.name}
                                      {a.org_name ? (
                                        <span className={rq.quiet}> · {a.org_name}</span>
                                      ) : null}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </dd>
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
                {current.published_in_version_id ? (
                  <>
                    <dt>In baseline</dt>
                    <dd>
                      {current.published_version_label || 'Published'}
                      <span className={rq.quiet}> · reopen is not available after publish</span>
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
              <h3 className={rq.sectionTitle}>Model draft</h3>
              {current.draft_error ? <Notice tone="risk">{current.draft_error}</Notice> : null}
              {current.draft_summary ? (
                <dl className={rq.facts}>
                  {current.draft_classification ? (
                    <>
                      <dt>Classification</dt>
                      <dd>{CLASS_LABEL[current.draft_classification] || current.draft_classification}</dd>
                    </>
                  ) : null}
                  <dt>Summary</dt>
                  <dd className={rq.legal}>{current.draft_summary}</dd>
                  {current.draft_proposed_edits?.length ? (
                    <>
                      <dt>Suggested edits</dt>
                      <dd>
                        <ul className={sc.draftList}>
                          {current.draft_proposed_edits.map((edit, idx) => (
                            <li key={idx}>
                              <span className={rq.ident}>{edit.action}</span>
                              {edit.target ? ` · ${edit.target}` : ''}
                              {edit.detail ? `: ${edit.detail}` : ''}
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </>
                  ) : null}
                  {current.drafted_at ? (
                    <>
                      <dt>Drafted</dt>
                      <dd>
                        {formatDate(current.drafted_at, true)}
                        {current.draft_model ? <span className={rq.quiet}> · {current.draft_model}</span> : null}
                      </dd>
                    </>
                  ) : null}
                </dl>
              ) : (
                <p className={rq.quiet}>
                  No draft yet. Generate one to classify the change and suggest what to do in the registry.
                </p>
              )}
              {current.status === 'open' ? (
                <Button
                  variant="ghost"
                  pending={drafting}
                  disabled={saving || running}
                  onClick={() => void runDraft(current.id)}
                >
                  {current.draft_summary ? 'Re-draft summary' : 'Draft summary'}
                </Button>
              ) : null}
              <p className={rq.quiet}>
                Drafts are advisory. Accepting still only updates the watcher baseline or captured text; it does not
                apply suggested edits automatically.
              </p>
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
              {current.kind === 'version_available' ||
              current.kind === 'effects_pending' ||
              current.kind === 'feed_item' ||
              current.kind === 'handbook_notice' ? (
                <p className={rq.quiet}>
                  Accepting only updates the watcher baseline. Captured requirement text and client notices stay unchanged
                  until a later publish step.
                </p>
              ) : null}
            </section>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={alignTabs.length > 0 && !!openId}
        onClose={closeAlign}
        side="left"
        overlay="clear"
        elevated
        title={alignTitle || 'Requirement'}
        description={
          alignKey
            ? alignTabs.length > 1
              ? `Align wording · ${alignKey} · ${alignTabs.length} open`
              : `Align wording with the source change · ${alignKey}`
            : undefined
        }
        headerMeta={
          alignTabs.length > 1 ? (
            <div className={sc.alignTabs} role="tablist" aria-label="Open requirements">
              {alignTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={tab.key === alignKey}
                  className={tab.key === alignKey ? `${sc.alignTab} ${sc.alignTabActive}` : sc.alignTab}
                  onClick={() => setAlignKey(tab.key)}
                >
                  <span className={rq.ident}>{tab.key}</span>
                </button>
              ))}
            </div>
          ) : undefined
        }
      >
        {alignKey ? <RequirementAlignPanel key={alignKey} requirementKey={alignKey} /> : null}
      </Drawer>
    </PageFrame>
  )
}
