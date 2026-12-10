import { useCallback, useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { BrandLoader, Notice, PageHeader } from '@ra/ui'
import { useMlaAuth } from './MlaAuthProvider'
import { MfaChallenge } from './MfaChallenge'
import { sb } from '../lib/supabase'
import styles from './LoginPage.module.css'

export function RequireMlaAdmin({ children }: { children: React.ReactNode }) {
  const { ready, session, profile, isMlaAdmin, signOut } = useMlaAuth()
  const [aalReady, setAalReady] = useState(false)
  const [needsMfa, setNeedsMfa] = useState(false)

  const checkAal = useCallback(async () => {
    if (!session) {
      setNeedsMfa(false)
      setAalReady(true)
      return
    }
    setAalReady(false)
    try {
      const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
      if (error) throw error
      setNeedsMfa(data.nextLevel === 'aal2' && data.currentLevel !== 'aal2')
    } catch {
      setNeedsMfa(false)
    } finally {
      setAalReady(true)
    }
  }, [session])

  useEffect(() => {
    void checkAal()
  }, [checkAal])

  if (!ready || (session && !aalReady)) return <BrandLoader viewport label="Loading Control Centre" />
  if (!session) return <Navigate to="/login" replace />

  if (needsMfa) {
    return (
      <MfaChallenge
        onVerified={() => {
          setNeedsMfa(false)
          void checkAal()
        }}
        onSignOut={() => void signOut()}
      />
    )
  }

  if (!isMlaAdmin) {
    return (
      <div className={styles.page}>
        <div className={styles.card}>
          <PageHeader title="Control Centre" description="MLA methodology workstation." />
          <Notice tone="risk">
            This surface is limited to MLA admins
            {profile?.email ? ` (${profile.email})` : ''}. Your profile role is not mla_admin.
          </Notice>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
