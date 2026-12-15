import { useEffect, useMemo, useState } from 'react'
import { Button, Notice } from '../ui'
import { labelProvider } from '../lib/registry'
import { providerIfuStarter } from '../lib/vendorGovernance'
import { sb } from '../lib/supabase'
import styles from './AssetScopingFacts.module.css'

type Props = {
  systemId: string
  canWrite: boolean
  onSaved?: () => void
}

type Fields = {
  provider_ifu: string
  intended_purpose: string
  user_disclosure: string
  labelling_notes: string
  dpia_dated_at: string
  fria_dated_at: string
  fria_notified_at: string
}

const EMPTY: Fields = {
  provider_ifu: '',
  intended_purpose: '',
  user_disclosure: '',
  labelling_notes: '',
  dpia_dated_at: '',
  fria_dated_at: '',
  fria_notified_at: '',
}

/** Dated obligation fields that close Art. 26(1), 50, DPIA and FRIA gaps. */
export function AssetObligationRecords({ systemId, canWrite, onSaved }: Props) {
  const [fields, setFields] = useState<Fields>(EMPTY)
  const [providerSlug, setProviderSlug] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      const { data, error: qErr } = await sb
        .from('ai_systems')
        .select(
          'provider_slug,provider_ifu,intended_purpose,user_disclosure,labelling_notes,dpia_dated_at,fria_dated_at,fria_notified_at',
        )
        .eq('id', systemId)
        .maybeSingle()
      if (cancelled) return
      if (qErr) {
        setError(qErr.message)
        setLoading(false)
        return
      }
      const row = (data || {}) as Record<string, string | null>
      setProviderSlug(row.provider_slug || null)
      setFields({
        provider_ifu: row.provider_ifu || '',
        intended_purpose: row.intended_purpose || '',
        user_disclosure: row.user_disclosure || '',
        labelling_notes: row.labelling_notes || '',
        dpia_dated_at: row.dpia_dated_at || '',
        fria_dated_at: row.fria_dated_at || '',
        fria_notified_at: row.fria_notified_at || '',
      })
      setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [systemId])

  const ifuStarter = useMemo(() => providerIfuStarter(providerSlug), [providerSlug])

  const canApplyIfuStarter =
    canWrite && Boolean(ifuStarter) && !String(fields.provider_ifu || '').trim()

  async function save() {
    if (!canWrite) return
    setBusy(true)
    setError('')
    setNotice('')
    const { error: uErr } = await sb
      .from('ai_systems')
      .update({
        provider_ifu: fields.provider_ifu.trim() || null,
        intended_purpose: fields.intended_purpose.trim() || null,
        user_disclosure: fields.user_disclosure.trim() || null,
        labelling_notes: fields.labelling_notes.trim() || null,
        dpia_dated_at: fields.dpia_dated_at || null,
        fria_dated_at: fields.fria_dated_at || null,
        fria_notified_at: fields.fria_notified_at || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', systemId)
    setBusy(false)
    if (uErr) {
      setError(uErr.message)
      return
    }
    setNotice('Obligation records saved.')
    onSaved?.()
  }

  if (loading) return null

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <div className={styles.headCopy}>
          <h2 className={styles.title}>Obligation records</h2>
          <p className={styles.desc}>
            Structured fields for deployer duties: provider instructions, disclosure, DPIA and FRIA dates. File the
            full DPIA or FRIA under the related control when required.
          </p>
        </div>
        {canWrite ? (
          <div className={styles.actions}>
            <Button size="sm" pending={busy} onClick={() => void save()}>
              Save obligation records
            </Button>
          </div>
        ) : null}
      </div>
      {error ? <Notice tone="risk">{error}</Notice> : null}
      {notice ? <Notice tone="quiet">{notice}</Notice> : null}
      <div className={styles.grid}>
        <label className={styles.fieldWide}>
          <span className={styles.labelFlush}>Provider instructions for use</span>
          <textarea
            className={styles.input}
            rows={3}
            disabled={!canWrite}
            value={fields.provider_ifu}
            onChange={(e) => setFields((f) => ({ ...f, provider_ifu: e.target.value }))}
            placeholder="Summary of the provider IFU or link reference"
          />
          {canApplyIfuStarter ? (
            <div className={styles.actions} style={{ marginTop: 8 }}>
              <Button
                size="sm"
                variant="ghost"
                type="button"
                onClick={() => {
                  if (!ifuStarter) return
                  setFields((f) => ({ ...f, provider_ifu: ifuStarter }))
                  setNotice(
                    `Applied ${labelProvider(providerSlug)} IFU starter. Edit if needed, then save. Intended purpose, disclosure, and labelling stay manual.`,
                  )
                }}
              >
                Apply {labelProvider(providerSlug)} starter
              </Button>
              <span className={styles.desc}>
                From the registration provider pack. Published materials only; not legal advice.
              </span>
            </div>
          ) : null}
          {!canApplyIfuStarter && providerSlug === 'other' && !String(fields.provider_ifu || '').trim() ? (
            <p className={styles.desc} style={{ marginTop: 8 }}>
              Provider is Other: paste the vendor IFU summary manually once the vendor is named.
            </p>
          ) : null}
        </label>
        <label className={styles.fieldWide}>
          <span className={styles.labelFlush}>Intended purpose</span>
          <textarea
            className={styles.input}
            rows={2}
            disabled={!canWrite}
            value={fields.intended_purpose}
            onChange={(e) => setFields((f) => ({ ...f, intended_purpose: e.target.value }))}
            placeholder="How your organisation uses this asset (always manual)"
          />
        </label>
        <label className={styles.fieldWide}>
          <span className={styles.labelFlush}>User / affected-person disclosure</span>
          <textarea
            className={styles.input}
            rows={3}
            disabled={!canWrite}
            value={fields.user_disclosure}
            onChange={(e) => setFields((f) => ({ ...f, user_disclosure: e.target.value }))}
            placeholder="Live wording shown to users (always manual)"
          />
        </label>
        <label className={styles.fieldWide}>
          <span className={styles.labelFlush}>Deepfake / AI-text labelling notes</span>
          <textarea
            className={styles.input}
            rows={2}
            disabled={!canWrite}
            value={fields.labelling_notes}
            onChange={(e) => setFields((f) => ({ ...f, labelling_notes: e.target.value }))}
            placeholder="How AI-generated content is labelled (always manual)"
          />
        </label>
        <label className={styles.field}>
          <span className={styles.labelFlush}>DPIA dated</span>
          <input
            className={styles.input}
            type="date"
            disabled={!canWrite}
            value={fields.dpia_dated_at}
            onChange={(e) => setFields((f) => ({ ...f, dpia_dated_at: e.target.value }))}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.labelFlush}>FRIA dated</span>
          <input
            className={styles.input}
            type="date"
            disabled={!canWrite}
            value={fields.fria_dated_at}
            onChange={(e) => setFields((f) => ({ ...f, fria_dated_at: e.target.value }))}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.labelFlush}>FRIA notified</span>
          <input
            className={styles.input}
            type="date"
            disabled={!canWrite}
            value={fields.fria_notified_at}
            onChange={(e) => setFields((f) => ({ ...f, fria_notified_at: e.target.value }))}
          />
        </label>
      </div>
    </div>
  )
}
