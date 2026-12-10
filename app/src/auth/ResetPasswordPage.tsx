import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { BrandLoader, Button, Notice } from '../ui'
import { authWordmarkSrc, useAuthSurfaceTheme } from '../theme/ThemeProvider'
import { useAuth } from './AuthProvider'
import { MARKETING_ORIGIN } from '../lib/config'
import { sb } from '../lib/supabase'
import styles from './LoginPage.module.css'

/**
 * True only when the session was created by opening a password reset link.
 * Reads the access token's `amr` claim, so it does not depend on the timing of
 * the PASSWORD_RECOVERY event.
 */
export function isRecoverySession(session: Session | null): boolean {
  const token = session?.access_token
  if (!token) return false
  try {
    const part = token.split('.')[1] || ''
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
    const payload = JSON.parse(atob(base64)) as { amr?: Array<{ method?: string }> }
    return (
      Array.isArray(payload.amr) &&
      payload.amr.some((m) => m?.method === 'recovery' || m?.method === 'otp')
    )
  } catch {
    return false
  }
}

export function ResetPasswordPage() {
  const { ready, session, isRecovery } = useAuth()
  const theme = useAuthSurfaceTheme()
  const wordmarkSrc = authWordmarkSrc(theme)
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!ready) return <BrandLoader viewport label="Opening" />

  const recovery = isRecovery || isRecoverySession(session)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const { error: updateError } = await sb.auth.updateUser({ password })
      if (updateError) {
        setError(updateError.message)
        return
      }
      // End every session, including the one from this reset link, so the user signs in with the new password.
      await sb.auth.signOut({ scope: 'global' })
      navigate('/login?reset=ok', { replace: true })
    } finally {
      setBusy(false)
    }
  }

  if (session && !recovery) {
    // Signed in normally: password changes belong in Settings, where the current password is required.
    return <Navigate to="/settings#password" replace />
  }

  return (
    <div className={styles.page}>
      <a className={styles.brand} href={MARKETING_ORIGIN} aria-label="RegAnchor home">
        <img src={wordmarkSrc} alt="" width={140} height={26} decoding="async" />
      </a>

      <div className={styles.card}>
        <div className={styles.ssoKicker}>Account</div>
        <h1 className={styles.ssoTitle}>Set a new password</h1>

        {!recovery ? (
          <>
            <Notice tone="risk">
              This reset link has expired or was already used. Request a new one from the sign-in page.
            </Notice>
            <p className={styles.foot}>
              <Link to="/login">Back to sign in</Link>
            </p>
          </>
        ) : (
          <>
            <p className={styles.ssoLead}>Choose a password of at least 8 characters.</p>
            {error ? <Notice tone="risk">{error}</Notice> : null}
            <form onSubmit={onSubmit} className={styles.form}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="reset-password">
                  New password
                </label>
                <input
                  id="reset-password"
                  className={styles.input}
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  required
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="reset-password-confirm">
                  Confirm new password
                </label>
                <input
                  id="reset-password-confirm"
                  className={styles.input}
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving...' : 'Set new password'}
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
