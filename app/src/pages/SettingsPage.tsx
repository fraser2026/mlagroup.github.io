import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Button,
  Notice,
  PageFrame,
  PageHeader,
  StatusLabel,
  ThemePicker,
  ToastStack,
} from '../ui'
import type { ToastItem } from '../ui'
import { usePageChrome } from '../ui/shellChrome'
import { useAuth } from '../auth/AuthProvider'
import { sb } from '../lib/supabase'
import { APP_ORIGIN } from '../lib/config'
import { MEMBER_ROLE_LABELS } from '../lib/stripe'
import styles from './SettingsPage.module.css'

type EmailPrefKey = 'email_budget_alerts' | 'email_governance_alerts'
type EmailPrefs = Record<EmailPrefKey, boolean>

const EMAIL_PREF_ITEMS: Array<{ key: EmailPrefKey; label: string; description: string }> = [
  {
    key: 'email_budget_alerts',
    label: 'Email me monitoring alerts',
    description:
      'When AI spend reaches a warning level, goes over budget, or is projected to, and when an agent starts using a model or tool it has not used before.',
  },
  {
    key: 'email_governance_alerts',
    label: 'Email me governance alerts',
    description: 'Score drops, overdue controls, and assessments due found by Check now.',
  },
]

export function SettingsPage() {
  const { user, profile, org, role, refreshOrg, signOut } = useAuth()
  const navigate = useNavigate()

  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [department, setDepartment] = useState('')
  const [workPhone, setWorkPhone] = useState('')
  const [pwCurrent, setPwCurrent] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [emailPw, setEmailPw] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailMsg, setEmailMsg] = useState('')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [profileError, setProfileError] = useState('')
  const [pwMsg, setPwMsg] = useState('')
  const [saving, setSaving] = useState(false)
  const [pwBusy, setPwBusy] = useState(false)
  const [signOutBusy, setSignOutBusy] = useState(false)
  const [emailPrefs, setEmailPrefs] = useState<EmailPrefs>({
    email_budget_alerts: false,
    email_governance_alerts: false,
  })
  const [prefsReady, setPrefsReady] = useState(false)
  const [prefBusy, setPrefBusy] = useState<EmailPrefKey | null>(null)
  const [prefError, setPrefError] = useState('')

  function pushToast(text: string) {
    if (!text.trim()) return
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `t-${Date.now()}-${Math.random().toString(16).slice(2)}`
    setToasts((prev) => [...prev, { id, text }])
  }

  function dismissToast(id: string) {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }

  usePageChrome({
    title: 'Settings',
    breadcrumbs: [{ label: 'Settings' }],
  })

  useEffect(() => {
    const first = String(profile?.first_name || '').trim()
    const last = String(profile?.last_name || '').trim()
    if (first || last) {
      setFirstName(first)
      setLastName(last)
    } else {
      const parts = String(profile?.full_name || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
      setFirstName(parts[0] || '')
      setLastName(parts.slice(1).join(' ') || '')
    }
    setJobTitle(String(profile?.job_title || '').trim())
    setDepartment(String(profile?.department || '').trim())
    setWorkPhone(String(profile?.work_phone || '').trim())
  }, [profile])

  useEffect(() => {
    if (!user?.id || !org?.id) return
    let cancelled = false
    void (async () => {
      const { data, error } = await sb
        .from('notification_preferences')
        .select('email_budget_alerts,email_governance_alerts')
        .eq('user_id', user.id)
        .eq('org_id', org.id)
        .maybeSingle()
      if (cancelled) return
      if (error) {
        setPrefError('Notification preferences are unavailable right now.')
      } else {
        setEmailPrefs({
          email_budget_alerts: Boolean(data?.email_budget_alerts),
          email_governance_alerts: Boolean(data?.email_governance_alerts),
        })
      }
      setPrefsReady(true)
    })()
    return () => {
      cancelled = true
    }
  }, [user?.id, org?.id])

  async function toggleEmailPref(key: EmailPrefKey) {
    if (!user?.id || !org?.id) return
    const next = { ...emailPrefs, [key]: !emailPrefs[key] }
    setPrefBusy(key)
    setPrefError('')
    try {
      const { error } = await sb.from('notification_preferences').upsert(
        { user_id: user.id, org_id: org.id, ...next, updated_at: new Date().toISOString() },
        { onConflict: 'user_id,org_id' },
      )
      if (error) throw error
      setEmailPrefs(next)
      pushToast(next[key] ? 'Email alerts turned on.' : 'Email alerts turned off.')
    } catch (e) {
      setPrefError(e instanceof Error ? e.message : 'Could not save notification preferences.')
    } finally {
      setPrefBusy(null)
    }
  }

  async function saveProfile() {
    if (!user?.id) return
    setSaving(true)
    setProfileError('')
    try {
      const first = firstName.trim()
      const last = lastName.trim()
      const full = [first, last].filter(Boolean).join(' ')
      const { error } = await sb.from('profiles').upsert(
        {
          id: user.id,
          first_name: first || null,
          last_name: last || null,
          full_name: full || null,
          job_title: jobTitle.trim() || null,
          department: department.trim() || null,
          work_phone: workPhone.trim() || null,
        },
        { onConflict: 'id' },
      )
      if (error) throw error
      await refreshOrg()
      pushToast('Profile saved.')
    } catch (e) {
      setProfileError(e instanceof Error ? e.message : 'Could not save profile.')
    } finally {
      setSaving(false)
    }
  }

  // Accounts created with Google have no password identity until one is set through reset.
  const hasPasswordLogin = !user?.identities || user.identities.some((i) => i.provider === 'email')

  async function changePassword() {
    setPwMsg('')
    if (!pwCurrent) {
      setPwMsg('Enter your current password.')
      return
    }
    if (pw.length < 8) {
      setPwMsg('Use at least 8 characters.')
      return
    }
    if (pw !== pw2) {
      setPwMsg('Passwords do not match.')
      return
    }
    if (pw === pwCurrent) {
      setPwMsg('Choose a password you have not just used.')
      return
    }
    setPwBusy(true)
    try {
      // Supabase verifies current_password server-side when "Require current password" is on.
      const { error } = await sb.auth.updateUser({ password: pw, current_password: pwCurrent })
      if (error) {
        setPwMsg(/incorrect|invalid|wrong/i.test(error.message) ? 'Your current password is not correct.' : error.message)
        return
      }
      pushToast('Password updated.')
      setPwCurrent('')
      setPw('')
      setPw2('')
    } finally {
      setPwBusy(false)
    }
  }

  async function changeEmail() {
    setEmailMsg('')
    if (!user?.email) return
    const next = newEmail.trim().toLowerCase()
    if (!next || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) {
      setEmailMsg('Enter a valid email address.')
      return
    }
    if (next === user.email.toLowerCase()) {
      setEmailMsg('That is already your sign-in email.')
      return
    }
    if (!emailPw) {
      setEmailMsg('Enter your current password to confirm the change.')
      return
    }
    setEmailBusy(true)
    try {
      // Check the password on the server before any change is requested.
      const { error: checkError } = await sb.auth.signInWithPassword({ email: user.email, password: emailPw })
      if (checkError) {
        setEmailMsg('Your current password is not correct.')
        return
      }
      const { error } = await sb.auth.updateUser(
        { email: next },
        { emailRedirectTo: `${APP_ORIGIN}/settings` },
      )
      if (error) {
        setEmailMsg(error.message)
        return
      }
      setNewEmail('')
      setEmailPw('')
      pushToast('Confirmation sent. Open the link at the new address to finish.')
    } finally {
      setEmailBusy(false)
    }
  }

  async function handleSignOut() {
    setSignOutBusy(true)
    try {
      await signOut()
      navigate('/login', { replace: true })
    } finally {
      setSignOutBusy(false)
    }
  }

  const roleKey = String(role || 'viewer')
  const roleLabel = MEMBER_ROLE_LABELS[roleKey] || roleKey
  const isWorkspaceAdmin = roleKey === 'owner' || roleKey === 'admin'
  const workspaceName = org?.name?.trim() || 'this workspace'

  return (
    <PageFrame
      railItems={[
        { id: 'profile', label: 'Profile' },
        { id: 'access', label: 'Access' },
        { id: 'notifications', label: 'Notifications' },
        { id: 'appearance', label: 'Appearance' },
        { id: 'email', label: 'Sign-in email' },
        { id: 'password', label: 'Password' },
        { id: 'session', label: 'Session' },
      ]}
    >
      <PageHeader
        title="Settings"
        description="Your profile, appearance, and sign-in security for RegAnchor."
      />

      <section id="profile" className={styles.block} aria-labelledby="settings-profile-title">
        <div className={styles.blockCopy}>
          <h2 id="settings-profile-title" className={styles.blockTitle}>
            Your details
          </h2>
          <p className={styles.blockDesc}>
            Shown in Users, on assets you own, and on controls assigned to you. Contact details stay
            in the app and are omitted from dossier exports.
          </p>
        </div>
        <div className={styles.blockBody}>
          <div className={styles.accountRow}>
            <div>
              <div className={styles.accountLabel}>Signed in as</div>
              <div className={styles.accountValue}>{user?.email || '—'}</div>
            </div>
            <StatusLabel tone="ok">Active</StatusLabel>
          </div>

          <div className={styles.fields}>
            <div className={styles.fieldGrid}>
              <label className={styles.field}>
                <span className={styles.label}>First name</span>
                <input
                  className={styles.input}
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  autoComplete="given-name"
                  placeholder="Jane"
                />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Last name</span>
                <input
                  className={styles.input}
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  autoComplete="family-name"
                  placeholder="Smith"
                />
              </label>
            </div>

            <div className={styles.fieldGrid}>
              <label className={styles.field}>
                <span className={styles.label}>Job title</span>
                <input
                  className={styles.input}
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  autoComplete="organization-title"
                  placeholder="Head of Compliance"
                />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Department</span>
                <input
                  className={styles.input}
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  autoComplete="organization"
                  placeholder="Risk and Compliance"
                />
              </label>
            </div>

            <label className={styles.field}>
              <span className={styles.label}>Work phone</span>
              <input
                className={styles.input}
                value={workPhone}
                onChange={(e) => setWorkPhone(e.target.value)}
                autoComplete="tel"
                inputMode="tel"
                placeholder="+44 20 0000 0000"
              />
            </label>
          </div>

          <div className={styles.actions}>
            <Button size="sm" pending={saving} onClick={() => void saveProfile()}>
              Save profile
            </Button>
          </div>
          {profileError ? (
            <Notice tone="risk" title="Could not save">
              {profileError}
            </Notice>
          ) : null}
        </div>
      </section>

      <section id="access" className={styles.block} aria-labelledby="settings-access-title">
        <div className={styles.blockCopy}>
          <h2 id="settings-access-title" className={styles.blockTitle}>
            Workspace access
          </h2>
          <p className={styles.blockDesc}>
            Your role controls who can invite people and change records. It is separate from Business,
            Compliance, and Technical ownership on individual assets, or who is assigned a control.
          </p>
        </div>
        <div className={styles.blockBody}>
          <div className={styles.statusRow}>
            <StatusLabel tone={isWorkspaceAdmin ? 'ok' : 'neutral'}>{roleLabel}</StatusLabel>
            <p className={styles.statusCopy}>Access level for {workspaceName}.</p>
          </div>
          {isWorkspaceAdmin ? (
            <div className={styles.actions}>
              <Link to="/users">
                <Button size="sm" variant="ghost">
                  Manage users
                </Button>
              </Link>
            </div>
          ) : null}
        </div>
      </section>

      <section
        id="notifications"
        className={styles.block}
        aria-labelledby="settings-notifications-title"
      >
        <div className={styles.blockCopy}>
          <h2 id="settings-notifications-title" className={styles.blockTitle}>
            Notifications
          </h2>
          <p className={styles.blockDesc}>
            Alerts always appear in Notifications for {workspaceName}. Email is optional and only
            goes to you.
          </p>
        </div>
        <div className={styles.blockBody}>
          <div className={styles.prefList}>
            {EMAIL_PREF_ITEMS.map((item) => (
              <label key={item.key} className={styles.prefCheck}>
                <input
                  type="checkbox"
                  checked={emailPrefs[item.key]}
                  disabled={!prefsReady || prefBusy !== null}
                  onChange={() => void toggleEmailPref(item.key)}
                />
                <span>
                  <span className={styles.prefLabel}>{item.label}</span>
                  <span className={styles.prefDesc}>{item.description}</span>
                </span>
              </label>
            ))}
          </div>
          {prefError ? <p className={styles.errMsg}>{prefError}</p> : null}
        </div>
      </section>

      <section id="appearance" className={styles.block} aria-labelledby="settings-appearance-title">
        <div className={styles.blockCopy}>
          <h2 id="settings-appearance-title" className={styles.blockTitle}>
            Appearance
          </h2>
          <p className={styles.blockDesc}>Choose light, dark, or match your system setting.</p>
        </div>
        <div className={styles.blockBody}>
          <ThemePicker />
        </div>
      </section>

      <section id="email" className={styles.block} aria-labelledby="settings-email-title">
        <div className={styles.blockCopy}>
          <h2 id="settings-email-title" className={styles.blockTitle}>
            Sign-in email
          </h2>
          <p className={styles.blockDesc}>
            The address you sign in with. We send a confirmation link to the new address, and the change
            only takes effect once you open it.
          </p>
        </div>
        <div className={styles.blockBody}>
          {hasPasswordLogin ? (
            <>
              {user?.new_email ? (
                <Notice tone="quiet" title="Confirmation pending">
                  Open the link we sent to {user.new_email} to finish the change. You keep signing in with{' '}
                  {user.email} until then.
                </Notice>
              ) : null}
              <div className={styles.fieldGrid}>
                <label className={styles.field}>
                  <span className={styles.label}>New email</span>
                  <input
                    type="email"
                    name="new-sign-in-email"
                    className={styles.input}
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    // Off, so the browser does not fill a saved login (for example another admin account) here.
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="you@organisation.com"
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Current password</span>
                  <input
                    type="password"
                    className={styles.input}
                    value={emailPw}
                    onChange={(e) => setEmailPw(e.target.value)}
                    autoComplete="current-password"
                  />
                </label>
              </div>
              <div className={styles.actions}>
                <Button size="sm" pending={emailBusy} onClick={() => void changeEmail()}>
                  Send confirmation
                </Button>
              </div>
              {emailMsg ? <p className={styles.errMsg}>{emailMsg}</p> : null}
            </>
          ) : (
            <Notice tone="quiet">
              Your account signs in with Google, so your email address is managed in your Google account.
            </Notice>
          )}
        </div>
      </section>

      <section id="password" className={styles.block} aria-labelledby="settings-password-title">
        <div className={styles.blockCopy}>
          <h2 id="settings-password-title" className={styles.blockTitle}>
            Password
          </h2>
          <p className={styles.blockDesc}>
            Enter your current password, then choose a new one.
          </p>
        </div>
        <div className={styles.blockBody}>
          {hasPasswordLogin ? (
            <>
          <div className={styles.fieldGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Current password</span>
              <input
                type="password"
                className={styles.input}
                value={pwCurrent}
                onChange={(e) => setPwCurrent(e.target.value)}
                autoComplete="current-password"
              />
            </label>
          </div>
          <div className={styles.fieldGrid}>
            <label className={styles.field}>
              <span className={styles.label}>New password</span>
              <input
                type="password"
                className={styles.input}
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                autoComplete="new-password"
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Confirm password</span>
              <input
                type="password"
                className={styles.input}
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
                autoComplete="new-password"
              />
            </label>
          </div>
          <div className={styles.actions}>
            <Button size="sm" pending={pwBusy} onClick={() => void changePassword()}>
              Update password
            </Button>
          </div>
          {pwMsg ? <p className={styles.errMsg}>{pwMsg}</p> : null}
            </>
          ) : (
            <Notice tone="quiet">
              Your account signs in with Google. To add a password, use Forgot password on the sign-in page.
            </Notice>
          )}
        </div>
      </section>

      <section id="session" className={styles.block} aria-labelledby="settings-session-title">
        <div className={styles.blockCopy}>
          <h2 id="settings-session-title" className={styles.blockTitle}>
            Session
          </h2>
          <p className={styles.blockDesc}>Sign out of RegAnchor on this device.</p>
        </div>
        <div className={styles.blockBody}>
          <Button size="sm" variant="ghost" pending={signOutBusy} onClick={() => void handleSignOut()}>
            Sign out
          </Button>
        </div>
      </section>

      <ToastStack items={toasts} onDismiss={dismissToast} />
    </PageFrame>
  )
}
