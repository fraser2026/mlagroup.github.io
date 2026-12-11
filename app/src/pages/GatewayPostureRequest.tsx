import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Drawer, Notice, SelectMenu } from '../ui'
import type { SelectOption } from '../ui'
import { sb } from '../lib/supabase'
import styles from './GatewayPostureRequest.module.css'

type Props = {
  orgId: string
  /** Owners and admins may request; other members see a short note instead. */
  canRequest: boolean
  /** When prompt capture is already on, nothing is shown here. */
  captureOn: boolean
}

type PendingRequest = {
  id: string
  payload: { content_retention_days?: number } | null
  requested_at: string
}

const RETENTION: SelectOption[] = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' },
]

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/**
 * Client side of a prompt capture request. The client never switches capture on; the request is
 * recorded for RegAnchor to review in the Control Centre.
 */
export function PromptCaptureRequest({ orgId, canRequest, captureOn }: Props) {
  const ids = { note: useId(), agree: useId() }
  const [pending, setPending] = useState<PendingRequest | null>(null)
  const [locked, setLocked] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const [days, setDays] = useState('30')
  const [note, setNote] = useState('')
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  async function load() {
    const [req, guard] = await Promise.all([
      sb
        .from('org_posture_requests')
        .select('id,payload,requested_at')
        .eq('org_id', orgId)
        .eq('request_type', 'prompt_capture')
        .eq('status', 'pending')
        .maybeSingle(),
      sb.from('org_guardrails').select('mode').eq('org_id', orgId).eq('key', 'zero_retention').maybeSingle(),
    ])
    setPending((req.data as PendingRequest) || null)
    setLocked(guard.data?.mode === 'block')
    setLoaded(true)
  }

  useEffect(() => {
    if (captureOn) return
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, captureOn])

  function close() {
    if (busy) return
    setOpen(false)
    setError('')
    if (sent) {
      setSent(false)
      setNote('')
      setAgree(false)
      setDays('30')
    }
  }

  async function submit() {
    if (!agree) {
      setError('Confirm the statement above to continue.')
      return
    }
    setBusy(true)
    setError('')
    const { error: rpcError } = await sb.rpc('request_prompt_capture', {
      p_org_id: orgId,
      p_retention_days: Number(days),
      p_note: note.trim() || null,
    })
    setBusy(false)
    if (rpcError) {
      setError(rpcError.message || 'Could not send the request.')
      return
    }
    setSent(true)
    void load()
  }

  if (captureOn || !loaded) return null

  if (pending) {
    const kept = pending.payload?.content_retention_days ?? 30
    return (
      <p className={styles.note}>
        Requested {fmtDate(pending.requested_at)} for {kept} days. Waiting for RegAnchor review.
      </p>
    )
  }

  if (locked) {
    return <p className={styles.note}>Locked by the Zero-retention posture lock in Guardrails.</p>
  }

  if (!canRequest) {
    return <p className={styles.note}>An owner or admin can request prompt capture.</p>
  }

  return (
    <>
      <button type="button" className={styles.link} onClick={() => setOpen(true)}>
        Request prompt capture
      </button>
      {/* Portal: the drawer must not inherit the layout of the strip it is opened from. */}
      {createPortal(
        <Drawer
          open={open}
          title="Request prompt capture"
          description={
            sent ? undefined : 'RegAnchor reviews every request before prompt capture is switched on for your organisation.'
          }
          onClose={close}
          footer={
            sent ? (
              <Button size="sm" onClick={close}>
                Done
              </Button>
            ) : (
              <>
                <Button variant="ghost" size="sm" onClick={close} disabled={busy}>
                  Cancel
                </Button>
                <Button size="sm" pending={busy} onClick={() => void submit()}>
                  Send request
                </Button>
              </>
            )
          }
        >
          {sent ? (
            <div className={styles.sent}>
              <p className={styles.sentTitle}>Request sent</p>
              <p className={styles.body}>
                It shows here until RegAnchor has reviewed it. The request is recorded in your audit trail.
              </p>
            </div>
          ) : (
            <div className={styles.form}>
              {error ? <Notice tone="risk">{error}</Notice> : null}

              <p className={styles.body}>
                Once on, prompts and responses are stored privately for the period you choose. Only owners and admins
                can open them, and each view is recorded in the audit trail. Captured content is not shown after its
                retention period ends.
              </p>

              <div className={styles.field}>
                Keep captured content for
                <SelectMenu
                  value={days}
                  options={RETENTION}
                  onChange={setDays}
                  disabled={busy}
                  aria-label="Retention period"
                />
              </div>

              <label className={styles.field} htmlFor={ids.note}>
                Why you need it (optional)
                <textarea
                  id={ids.note}
                  className={styles.textarea}
                  value={note}
                  maxLength={500}
                  placeholder="For example: reviewing a regulator query about a specific agent."
                  onChange={(e) => setNote(e.target.value)}
                  disabled={busy}
                />
              </label>

              <label className={styles.check} htmlFor={ids.agree}>
                <input
                  id={ids.agree}
                  type="checkbox"
                  checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                  disabled={busy}
                />
                <span>
                  We understand captured prompts and responses can contain personal or confidential information, and
                  that we are responsible for how they are used.
                </span>
              </label>
            </div>
          )}
        </Drawer>,
        document.body,
      )}
    </>
  )
}
