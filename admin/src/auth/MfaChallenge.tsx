import { useState } from 'react'
import { Button, Notice } from '@ra/ui'
import { sb } from '../lib/supabase'
import styles from './MfaChallenge.module.css'

type Props = {
  onVerified: () => void
  onSignOut: () => void
}

export function MfaChallenge({ onVerified, onSignOut }: Props) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function verifyTotp() {
    const trimmed = code.replace(/\s/g, '')
    if (!/^\d{6}$/.test(trimmed)) {
      setError('Enter the 6-digit code from your authenticator app.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const factors = await sb.auth.mfa.listFactors()
      if (factors.error) throw factors.error
      const totp = factors.data.totp.find((f) => f.status === 'verified')
      if (!totp) throw new Error('No authenticator app is enrolled.')
      const challenge = await sb.auth.mfa.challenge({ factorId: totp.id })
      if (challenge.error) throw challenge.error
      const verify = await sb.auth.mfa.verify({
        factorId: totp.id,
        challengeId: challenge.data.id,
        code: trimmed,
      })
      if (verify.error) throw verify.error
      onVerified()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verification failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.card}>
        <h1 className={styles.title}>Confirm it is you</h1>
        <p className={styles.desc}>
          Enter the 6-digit code from your authenticator app to open Control Centre.
        </p>
        {error ? (
          <Notice tone="risk" title="Could not verify">
            {error}
          </Notice>
        ) : null}
        <label className={styles.field}>
          Authentication code
          <input
            className={styles.input}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            autoComplete="one-time-code"
            inputMode="numeric"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void verifyTotp()
              }
            }}
          />
        </label>
        <div className={styles.actions}>
          <Button size="sm" pending={busy} onClick={() => void verifyTotp()}>
            Continue
          </Button>
          <Button variant="ghost" size="sm" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
      </div>
    </div>
  )
}
