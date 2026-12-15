import { useCallback, useEffect, useMemo, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { Button, DelayTip, Icon, Notice, SelectMenu, StatusLabel, type StatusTone } from '../ui'
import { PURPOSE_OPTIONS, controlCode, labelPurpose } from '../lib/registry'
import { sb } from '../lib/supabase'
import styles from './AssetScopingFacts.module.css'
import overviewStyles from './RegistryDetailPage.module.css'

type ScopingStatus = 'unset' | 'inferred' | 'confirmed' | 'needs_rescope'

type ScopingFacts = {
  roles?: string[]
  jurisdictions?: string[]
  annex_iii?: string[]
  personal_data?: boolean
  special_category_data?: boolean
  customer_facing?: boolean
  significant_automated_decision?: boolean
  prohibited_screen_cleared?: boolean | null
  accountable_smf_name?: string | null
  accountable_smf_ref?: string | null
  intended_purpose?: string | null
}

type DiffRow = {
  control_number: number | null
  title: string
  action: string
  via_requirements: string[]
}

type ApplyResult = {
  added_count: number
  added: { control_number: number | null; title: string }[]
}

const ROLE_OPTS = [
  { id: 'deployer', label: 'Deployer' },
  { id: 'provider', label: 'Provider' },
  { id: 'controller', label: 'Controller' },
]

const JURIS_OPTS = [
  { id: 'UK', label: 'UK' },
  { id: 'EU', label: 'EU' },
]

const ANNEX_OPTS = [
  { id: '4', label: 'Employment and workers' },
  { id: '5b', label: 'Credit scoring' },
  { id: '5c', label: 'Life and health insurance' },
]

const TIPS = {
  jurisdictions: 'Which laws can apply. At least one is needed before controls can be derived.',
  roles: 'Your role under the law for this system. Duties differ for deployers, providers and controllers.',
  annex: 'High-risk use classes under the EU AI Act. Leave blank if none apply.',
  data: 'Facts about data and people affected. These open data-protection and transparency duties.',
  smf: 'For regulated firms: the senior manager accountable for this AI use.',
  purpose: 'How the system is used. Prefer the same purpose as on the asset record.',
} as const

function statusLabel(status: ScopingStatus) {
  if (status === 'needs_rescope') return 'Needs re-scope'
  if (status === 'confirmed') return 'Confirmed'
  if (status === 'inferred') return 'Inferred'
  return 'Not set'
}

function statusTone(status: ScopingStatus): StatusTone {
  if (status === 'confirmed') return 'ok'
  if (status === 'inferred') return 'info'
  if (status === 'needs_rescope') return 'warn'
  return 'neutral'
}

function toggleIn(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}

function sameFacts(a: ScopingFacts, b: ScopingFacts) {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b))
}

function normalize(f: ScopingFacts) {
  return {
    roles: [...(f.roles || [])].sort(),
    jurisdictions: [...(f.jurisdictions || [])].sort(),
    annex_iii: [...(f.annex_iii || [])].sort(),
    personal_data: !!f.personal_data,
    special_category_data: !!f.special_category_data,
    customer_facing: !!f.customer_facing,
    significant_automated_decision: !!f.significant_automated_decision,
    prohibited_screen_cleared: f.prohibited_screen_cleared === true ? true : null,
    accountable_smf_name: String(f.accountable_smf_name || '').trim(),
    accountable_smf_ref: String(f.accountable_smf_ref || '').trim(),
    intended_purpose: String(f.intended_purpose || '').trim(),
  }
}

function controlPhrase(n?: number | null, title?: string | null) {
  const code = controlCode(n)
  const name = (title || '').trim()
  if (code && name) return `${code} ${name}`
  if (code) return code
  return name || 'Control'
}

function Chip({
  label,
  on,
  onClick,
  disabled,
}: {
  label: string
  on: boolean
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className={on ? `${styles.chip} ${styles.chipOn}` : styles.chip}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

export function AssetScopingFacts({
  systemId,
  canWrite,
  scopingStatus,
  scopingFacts,
  onSaved,
  onOpenControls,
}: {
  systemId: string
  canWrite: boolean
  scopingStatus: ScopingStatus
  scopingFacts: ScopingFacts | null | undefined
  onSaved: () => void
  onOpenControls?: () => void
}) {
  const initial = useMemo<ScopingFacts>(
    () => ({
      roles: scopingFacts?.roles || [],
      jurisdictions: scopingFacts?.jurisdictions || [],
      annex_iii: scopingFacts?.annex_iii || [],
      personal_data: !!scopingFacts?.personal_data,
      special_category_data: !!scopingFacts?.special_category_data,
      customer_facing: !!scopingFacts?.customer_facing,
      significant_automated_decision: !!scopingFacts?.significant_automated_decision,
      prohibited_screen_cleared: scopingFacts?.prohibited_screen_cleared ?? null,
      accountable_smf_name: scopingFacts?.accountable_smf_name ?? '',
      accountable_smf_ref: scopingFacts?.accountable_smf_ref ?? '',
      intended_purpose: scopingFacts?.intended_purpose ?? '',
    }),
    [scopingFacts],
  )

  const [draft, setDraft] = useState<ScopingFacts>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [diff, setDiff] = useState<DiffRow[]>([])

  useEffect(() => {
    setDraft(initial)
  }, [initial])

  const dirty = !sameFacts(draft, initial)

  const loadDiff = useCallback(async () => {
    const { data, error: err } = await sb.rpc('asset_applicability_diff', { p_system_id: systemId })
    if (err) {
      setDiff([])
      return
    }
    setDiff((data as DiffRow[]) || [])
  }, [systemId])

  useEffect(() => {
    void loadDiff()
  }, [loadDiff, scopingStatus, scopingFacts])

  function patch(next: Partial<ScopingFacts>) {
    setDraft((d) => ({ ...d, ...next }))
    setNotice('')
  }

  async function infer(write: boolean) {
    setBusy(true)
    setError('')
    setNotice('')
    const { error: err } = await sb.rpc('infer_asset_scoping_facts', {
      p_system_id: systemId,
      p_write: write,
    })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setNotice(
      write
        ? 'Facts filled from the latest assessment. Check jurisdictions and high-risk use, then save if you change anything.'
        : 'Inference preview only.',
    )
    if (write) onSaved()
    else await loadDiff()
  }

  async function save() {
    setBusy(true)
    setError('')
    setNotice('')
    const payload = {
      ...draft,
      accountable_smf_name: String(draft.accountable_smf_name || '').trim() || null,
      accountable_smf_ref: String(draft.accountable_smf_ref || '').trim() || null,
      intended_purpose: String(draft.intended_purpose || '').trim() || null,
    }
    const { error: err } = await sb.rpc('set_asset_scoping_facts', {
      p_system_id: systemId,
      p_facts: payload,
      p_status: 'confirmed',
    })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setNotice('Scoping saved. If new controls are required, add them below.')
    onSaved()
  }

  async function applyControls() {
    if (dirty) {
      setError('Save scoping changes before adding controls.')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    const { data, error: err } = await sb.rpc('apply_asset_applicability', {
      p_system_id: systemId,
    })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    const result = data as ApplyResult
    const n = result?.added_count ?? 0
    if (n === 0) {
      setNotice('No new controls to add. Required controls are already on this asset.')
    } else {
      const names = (result.added || [])
        .map((c) => controlPhrase(c.control_number as number, c.title))
        .join('; ')
      setNotice(
        n === 1
          ? `Added ${names}. Open Controls to assign an owner and evidence.`
          : `Added ${n} controls (${names}). Open Controls to assign owners and evidence.`,
      )
    }
    await loadDiff()
    onSaved()
  }

  const wouldAdd = diff.filter((d) => d.action === 'would_add')
  const matched = diff.filter((d) => d.action === 'matched').length
  const retained = diff.filter((d) => d.action === 'assigned_not_required').length
  const canApply = canWrite && !dirty && wouldAdd.length > 0 && scopingStatus !== 'unset'

  const purposeValue = String(draft.intended_purpose || '')
  const purposeKnown = PURPOSE_OPTIONS.some((p) => p.value === purposeValue)
  const purposeGroups = [
    {
      label: 'Purpose',
      options: [
        { value: '', label: 'Select intended purpose' },
        ...PURPOSE_OPTIONS.map((p) => ({ value: p.value, label: p.label })),
      ],
    },
  ]

  function Label({
    children,
    tipKey,
  }: {
    children: string
    tipKey: keyof typeof TIPS
  }) {
    return (
      <div className={styles.labelRow}>
        {/* Same class + element as Overview (Description, Asset ID). */}
        <div className={`${overviewStyles.label} ${styles.labelFlush}`}>{children}</div>
        <DelayTip text={TIPS[tipKey]} mode="always" delayMs={400}>
          <button type="button" className={styles.info} aria-label={`About ${children}`}>
            <Icon icon={CircleHelp} size="sm" />
          </button>
        </DelayTip>
      </div>
    )
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <div className={styles.headCopy}>
          <div className={styles.titleRow}>
            <h3 className={styles.title}>Scoping facts</h3>
            <StatusLabel tone={statusTone(scopingStatus)}>{statusLabel(scopingStatus)}</StatusLabel>
            {dirty ? <span className={styles.dirtyHint}>Unsaved changes</span> : null}
          </div>
          <p className={styles.desc}>
            Record the jurisdictions, roles and use context for this system. RegAnchor uses these facts to determine
            which requirements and controls apply.
          </p>
        </div>
        {canWrite ? (
          <div className={styles.actions}>
            <Button variant="ghost" disabled={busy} onClick={() => void infer(true)}>
              Infer from assessment
            </Button>
            <Button
              variant={dirty ? 'primary' : 'ghost'}
              disabled={busy || !dirty}
              onClick={() => void save()}
            >
              {dirty ? 'Save changes' : 'Saved'}
            </Button>
          </div>
        ) : null}
      </div>

      {error ? (
        <Notice tone="risk" title="Could not update">
          {error}
        </Notice>
      ) : null}
      {notice ? (
        <Notice tone="quiet" title="Updated">
          {notice}{' '}
          {onOpenControls && notice.toLowerCase().includes('added') ? (
            <button type="button" className={styles.textLink} onClick={onOpenControls}>
              Open Controls
            </button>
          ) : null}
        </Notice>
      ) : null}

      <div className={styles.grid}>
        {/* Chip groups stay full-width so they flow like Annex / Data, not trapped in a narrow column. */}
        <div className={styles.fieldWide}>
          <Label tipKey="jurisdictions">Jurisdictions</Label>
          <div className={styles.chips}>
            {JURIS_OPTS.map((o) => (
              <Chip
                key={o.id}
                label={o.label}
                on={(draft.jurisdictions || []).includes(o.id)}
                disabled={!canWrite || busy}
                onClick={() => patch({ jurisdictions: toggleIn(draft.jurisdictions || [], o.id) })}
              />
            ))}
          </div>
        </div>

        <div className={styles.fieldWide}>
          <Label tipKey="roles">Roles</Label>
          <div className={styles.chips}>
            {ROLE_OPTS.map((o) => (
              <Chip
                key={o.id}
                label={o.label}
                on={(draft.roles || []).includes(o.id)}
                disabled={!canWrite || busy}
                onClick={() => patch({ roles: toggleIn(draft.roles || [], o.id) })}
              />
            ))}
          </div>
        </div>

        <div className={styles.fieldWide}>
          <Label tipKey="annex">High-risk use (Annex III)</Label>
          <div className={styles.chips}>
            {ANNEX_OPTS.map((o) => (
              <Chip
                key={o.id}
                label={o.label}
                on={(draft.annex_iii || []).includes(o.id)}
                disabled={!canWrite || busy}
                onClick={() => patch({ annex_iii: toggleIn(draft.annex_iii || [], o.id) })}
              />
            ))}
          </div>
        </div>

        <div className={styles.fieldWide}>
          <Label tipKey="data">Data and use</Label>
          <div className={styles.chips}>
            <Chip
              label="Personal data"
              on={!!draft.personal_data}
              disabled={!canWrite || busy}
              onClick={() => patch({ personal_data: !draft.personal_data })}
            />
            <Chip
              label="Special category data"
              on={!!draft.special_category_data}
              disabled={!canWrite || busy}
              onClick={() => patch({ special_category_data: !draft.special_category_data })}
            />
            <Chip
              label="Customer-facing"
              on={!!draft.customer_facing}
              disabled={!canWrite || busy}
              onClick={() => patch({ customer_facing: !draft.customer_facing })}
            />
            <Chip
              label="Significant automated decision"
              on={!!draft.significant_automated_decision}
              disabled={!canWrite || busy}
              onClick={() =>
                patch({ significant_automated_decision: !draft.significant_automated_decision })
              }
            />
            <Chip
              label="Prohibited practices screened"
              on={draft.prohibited_screen_cleared === true}
              disabled={!canWrite || busy}
              onClick={() =>
                patch({
                  prohibited_screen_cleared: draft.prohibited_screen_cleared === true ? null : true,
                })
              }
            />
          </div>
        </div>

        <div className={styles.field}>
          <Label tipKey="smf">Accountable senior manager</Label>
          <input
            className={styles.input}
            value={String(draft.accountable_smf_name || '')}
            disabled={!canWrite || busy}
            placeholder="Name"
            onChange={(e) => patch({ accountable_smf_name: e.target.value })}
          />
        </div>
        <div className={styles.field}>
          <div className={styles.labelRow}>
            <div className={`${overviewStyles.label} ${styles.labelFlush}`}>SMF reference</div>
          </div>
          <input
            className={styles.input}
            value={String(draft.accountable_smf_ref || '')}
            disabled={!canWrite || busy}
            placeholder="e.g. SMF24"
            onChange={(e) => patch({ accountable_smf_ref: e.target.value })}
          />
        </div>

        <div className={styles.fieldWide}>
          <Label tipKey="purpose">Intended purpose</Label>
          <SelectMenu
            aria-label="Intended purpose"
            value={purposeKnown ? purposeValue : purposeValue ? 'other' : ''}
            disabled={!canWrite || busy}
            onChange={(v) => patch({ intended_purpose: v })}
            placeholder="Select intended purpose"
            groups={purposeGroups}
          />
          {purposeValue && !purposeKnown ? (
            <p className={styles.infoTip}>
              Current value was stored as a code. Choose a purpose above
              {labelPurpose(purposeValue) ? ` (was: ${labelPurpose(purposeValue)})` : ''}.
            </p>
          ) : null}
        </div>
      </div>

      <div className={styles.summary}>
        <div className={styles.summaryCopy}>
          {wouldAdd.length > 0 ? (
            <>
              <p className={styles.summaryText}>
                {wouldAdd.length === 1
                  ? '1 required control is not on this asset yet. Add it here, then open Controls for owner and evidence.'
                  : `${wouldAdd.length} required controls are not on this asset yet. Add them here, then open Controls for owners and evidence.`}
              </p>
              <ul className={styles.missingList} aria-label="Controls to add">
                {wouldAdd.map((d) => (
                  <li key={`${d.control_number}-${d.title}`}>
                    <span className={styles.missingCode}>
                      {controlCode(d.control_number) || '—'}
                    </span>{' '}
                    {d.title}
                  </li>
                ))}
              </ul>
              {(matched > 0 || retained > 0) && (
                <p className={styles.summaryMeta}>
                  {[
                    matched
                      ? `${matched} already match${matched === 1 ? 'es' : ''} these facts`
                      : null,
                    retained
                      ? `${retained} other assignment${retained === 1 ? '' : 's'} kept (not required by current facts)`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {dirty ? ' · Save changes to refresh.' : ''}
                </p>
              )}
            </>
          ) : (
            <>
              <p className={styles.summaryText}>
                {scopingStatus === 'unset' || !(draft.jurisdictions || []).length
                  ? 'Set jurisdictions and save to see which controls these facts require. Nothing is added until you choose Add.'
                  : matched
                    ? `All ${matched} control${matched === 1 ? '' : 's'} required by these facts ${matched === 1 ? 'is' : 'are'} already on this asset.`
                    : 'No controls are required from these facts yet.'}
              </p>
              {retained > 0 || dirty ? (
                <p className={styles.summaryMeta}>
                  {retained
                    ? `${retained} other assignment${retained === 1 ? '' : 's'} on Controls ${retained === 1 ? 'is' : 'are'} kept but not required by current facts.`
                    : null}
                  {dirty ? (retained ? ' · Save changes to refresh.' : 'Save changes to refresh.') : null}
                </p>
              ) : null}
            </>
          )}
        </div>
        <div className={styles.summaryActions}>
          {onOpenControls ? (
            <Button variant="ghost" onClick={onOpenControls}>
              Open Controls
            </Button>
          ) : null}
          {canWrite ? (
            <Button disabled={busy || !canApply} onClick={() => void applyControls()}>
              {wouldAdd.length
                ? `Add ${wouldAdd.length} required control${wouldAdd.length === 1 ? '' : 's'}`
                : 'Nothing to add'}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
