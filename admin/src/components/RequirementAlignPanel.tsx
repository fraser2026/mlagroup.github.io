import { useCallback, useEffect, useState } from 'react'
import { BrandLoader, Button, Notice, StatusLabel, type StatusTone } from '@ra/ui'
import { sb } from '../lib/supabase'
import styles from '../pages/Catalogue.module.css'
import rq from '../pages/RequirementsPage.module.css'

type ReviewState = 'draft' | 'approved' | 'retired'

type RequirementRow = {
  key: string
  citation: string
  short_citation: string
  title: string
  summary: string
  evidence_expected: string | null
  penalty: string | null
  effective_from: string | null
  effective_to: string | null
  official_url: string | null
  review_state: ReviewState
  reviewed_at: string | null
  source_url: string
  captured_text: string | null
  captured_at: string | null
  applies_to: string[]
  jurisdictions: string[]
}

type EditableFields = Pick<
  RequirementRow,
  'title' | 'citation' | 'short_citation' | 'summary' | 'evidence_expected' | 'penalty' | 'effective_from' | 'effective_to' | 'official_url'
>

const EDITABLE: (keyof EditableFields)[] = [
  'title',
  'citation',
  'short_citation',
  'summary',
  'evidence_expected',
  'penalty',
  'effective_from',
  'effective_to',
  'official_url',
]

const REVIEW_LABEL: Record<ReviewState, string> = { draft: 'Draft', approved: 'Approved', retired: 'Retired' }
const REVIEW_TONE: Record<ReviewState, StatusTone> = { draft: 'warn', approved: 'ok', retired: 'neutral' }

function formatDate(value: string | null) {
  if (!value) return ''
  return new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/London',
  })
}

function pickEditable(row: RequirementRow): EditableFields {
  return {
    title: row.title,
    citation: row.citation,
    short_citation: row.short_citation,
    summary: row.summary,
    evidence_expected: row.evidence_expected,
    penalty: row.penalty,
    effective_from: row.effective_from,
    effective_to: row.effective_to,
    official_url: row.official_url,
  }
}

type Props = {
  requirementKey: string
  onSaved?: () => void
}

/** Compact requirement editor for side-by-side review with Source changes. */
export function RequirementAlignPanel({ requirementKey, onSaved }: Props) {
  const [row, setRow] = useState<RequirementRow | null>(null)
  const [draft, setDraft] = useState<EditableFields | null>(null)
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async (key: string) => {
    setLoading(true)
    setError('')
    setNotice('')
    try {
      const { data, error: qErr } = await sb.rpc('reg_admin_requirements')
      if (qErr) throw qErr
      const list = (data as RequirementRow[]) || []
      const found =
        list.find((r) => r.key === key) ||
        null
      if (!found) throw new Error(`Requirement “${key}” was not found.`)
      setRow(found)
      setDraft(pickEditable(found))
      setDirty(false)
      setNote('')
    } catch (e) {
      setRow(null)
      setDraft(null)
      setError(e instanceof Error ? e.message : 'Could not load the requirement.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(requirementKey)
  }, [load, requirementKey])

  function patchDraft(partial: Partial<EditableFields>) {
    setDraft((prev) => (prev ? { ...prev, ...partial } : prev))
    setDirty(true)
  }

  async function saveEdits() {
    if (!draft || !row) return
    const patch: Record<string, string | null> = {}
    for (const field of EDITABLE) {
      const next = draft[field] ?? null
      if ((row[field] ?? null) !== next) patch[field] = next
    }
    if (!Object.keys(patch).length) {
      setDirty(false)
      return
    }
    if (
      row.review_state === 'approved' &&
      !window.confirm('This requirement is approved. Products that read the registry will show the new wording immediately. Save?')
    ) {
      return
    }
    setSaving(true)
    setError('')
    try {
      const { error: sErr } = await sb.rpc('reg_admin_save_requirement', {
        p_key: row.key,
        p_patch: patch,
        p_note: note.trim() || null,
      })
      if (sErr) throw sErr
      setDirty(false)
      setNote('')
      setNotice('Changes saved.')
      await load(row.key)
      onSaved?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <BrandLoader label="Loading requirement" />
  if (error && !row) return <Notice tone="risk">{error}</Notice>
  if (!row || !draft) return null

  return (
    <div className={rq.sections}>
      {error ? <Notice tone="risk">{error}</Notice> : null}
      {notice ? <Notice tone="quiet">{notice}</Notice> : null}

      <section className={rq.section}>
        <h3 className={rq.sectionTitle}>Review</h3>
        <dl className={rq.facts}>
          <dt>Status</dt>
          <dd>
            <StatusLabel tone={REVIEW_TONE[row.review_state]}>{REVIEW_LABEL[row.review_state]}</StatusLabel>
          </dd>
          <dt>Key</dt>
          <dd className={rq.ident}>{row.key}</dd>
          <dt>Applies to</dt>
          <dd>{row.applies_to?.join(', ') || 'Not set'}</dd>
          <dt>Jurisdiction</dt>
          <dd>{row.jurisdictions?.join(', ') || 'Not set'}</dd>
          {row.reviewed_at ? (
            <>
              <dt>Last reviewed</dt>
              <dd>{formatDate(row.reviewed_at)}</dd>
            </>
          ) : null}
        </dl>
        <label className={styles.label}>
          Note for the review log
          <input
            className={styles.input}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Why this decision or edit (optional)"
          />
        </label>
      </section>

      <section className={rq.section}>
        <h3 className={rq.sectionTitle}>Wording</h3>
        <div className={styles.form}>
          <label className={styles.label}>
            Title
            <input className={styles.input} value={draft.title} onChange={(e) => patchDraft({ title: e.target.value })} />
          </label>
          <div className={styles.row2}>
            <label className={styles.label}>
              Citation
              <input className={styles.input} value={draft.citation} onChange={(e) => patchDraft({ citation: e.target.value })} />
            </label>
            <label className={styles.label}>
              Short citation
              <input
                className={styles.input}
                value={draft.short_citation}
                onChange={(e) => patchDraft({ short_citation: e.target.value })}
              />
            </label>
          </div>
          <label className={styles.label}>
            Summary
            <textarea
              className={rq.prose}
              rows={4}
              value={draft.summary}
              onChange={(e) => patchDraft({ summary: e.target.value })}
            />
          </label>
          <label className={styles.label}>
            Evidence expected
            <textarea
              className={rq.prose}
              rows={2}
              value={draft.evidence_expected || ''}
              onChange={(e) => patchDraft({ evidence_expected: e.target.value })}
            />
          </label>
          <label className={styles.label}>
            Penalty
            <input
              className={styles.input}
              value={draft.penalty || ''}
              onChange={(e) => patchDraft({ penalty: e.target.value })}
            />
          </label>
          <div className={styles.row2}>
            <label className={styles.label}>
              Applies from
              <input
                className={styles.input}
                type="date"
                value={draft.effective_from || ''}
                onChange={(e) => patchDraft({ effective_from: e.target.value || null })}
              />
            </label>
            <label className={styles.label}>
              Applies until
              <input
                className={styles.input}
                type="date"
                value={draft.effective_to || ''}
                onChange={(e) => patchDraft({ effective_to: e.target.value || null })}
              />
            </label>
          </div>
          <label className={styles.label}>
            Official link
            <input
              className={styles.input}
              value={draft.official_url || ''}
              onChange={(e) => patchDraft({ official_url: e.target.value })}
              placeholder={row.source_url}
            />
          </label>
        </div>
      </section>

      {row.captured_text ? (
        <section className={rq.section}>
          <h3 className={rq.sectionTitle}>Text of the law</h3>
          <div className={rq.legal}>{row.captured_text}</div>
          <p className={rq.quiet}>Captured {formatDate(row.captured_at)}.</p>
        </section>
      ) : null}

      <div className={rq.actions}>
        <Button pending={saving} disabled={!dirty} onClick={() => void saveEdits()}>
          Save changes
        </Button>
      </div>
    </div>
  )
}
