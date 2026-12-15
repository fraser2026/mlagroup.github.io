import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { GatewaySettings } from '../lib/gateway'
import { controlHasAutomatedTest } from '../lib/registry'
import { sb } from '../lib/supabase'
import { PromptCaptureRequest } from './GatewayPostureRequest'
import styles from './GatewayPage.module.css'

type Props = {
  orgId: string
  routed: boolean
  settings: GatewaySettings | null
  canRequest: boolean
  onChanged?: () => void
}

type Bucket = {
  passing: number
  attention: number
  waiting: number
}

const EMPTY: Bucket = { passing: 0, attention: 0, waiting: 0 }

function isStale(status: string | null | undefined, freshUntil: string | null | undefined) {
  if (!freshUntil || (status !== 'pass' && status !== 'fail')) return false
  return new Date(freshUntil).getTime() < Date.now()
}

function classify(status: string | null | undefined, freshUntil: string | null | undefined): keyof Bucket {
  if (status === 'pass' && !isStale(status, freshUntil)) return 'passing'
  if (status === 'fail' || status === 'error') return 'attention'
  return 'waiting'
}

/** Route, capture, retention, and control coverage from monitoring. One strip. */
export function GatewayPosture({ orgId, routed, settings, canRequest, onChanged }: Props) {
  const [bucket, setBucket] = useState<Bucket>(EMPTY)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const { data: assigns } = await sb
        .from('control_assignments')
        .select('id,governance_controls(control_number)')
        .eq('org_id', orgId)
        .limit(250)

      const monitored = ((assigns as Array<{
        id: string
        governance_controls?:
          | { control_number?: string | number | null }
          | { control_number?: string | number | null }[]
          | null
      }>) || []).filter((row) => {
        const gc = Array.isArray(row.governance_controls)
          ? row.governance_controls[0]
          : row.governance_controls
        return controlHasAutomatedTest(gc?.control_number)
      })

      if (!monitored.length) {
        if (!cancelled) setBucket(EMPTY)
        return
      }

      const ids = monitored.map((r) => r.id)
      const { data: tests } = await sb
        .from('control_test_results')
        .select('control_assignment_id,status,fresh_until,checked_at')
        .in('control_assignment_id', ids)
        .order('checked_at', { ascending: false })
        .limit(400)

      const latest = new Map<string, { status?: string | null; fresh_until?: string | null }>()
      for (const t of (tests as Array<{
        control_assignment_id: string
        status?: string | null
        fresh_until?: string | null
      }>) || []) {
        if (!latest.has(t.control_assignment_id)) {
          latest.set(t.control_assignment_id, {
            status: t.status,
            fresh_until: t.fresh_until,
          })
        }
      }

      const next: Bucket = { ...EMPTY }
      for (const row of monitored) {
        const t = latest.get(row.id)
        next[classify(t?.status, t?.fresh_until)] += 1
      }
      if (!cancelled) setBucket(next)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [orgId])

  return (
    <dl className={styles.posture}>
      <div>
        <dt>Route</dt>
        <dd>{routed ? 'Cloudflare AI Gateway' : 'Direct to provider'}</dd>
      </div>
      <div>
        <dt>If the gateway is unavailable</dt>
        <dd>{settings?.fail_mode === 'closed' ? 'Block requests' : 'Send direct, recorded'}</dd>
      </div>
      <div>
        <dt>Prompt capture</dt>
        <dd>{settings?.capture_content ? `On, kept ${settings.content_retention_days} days` : 'Off, metadata only'}</dd>
        <PromptCaptureRequest
          orgId={orgId}
          canRequest={canRequest}
          captureOn={!!settings?.capture_content}
          onChanged={onChanged}
        />
      </div>
      <div>
        <dt>Request records</dt>
        <dd>Kept {settings?.event_retention_days ?? 400} days</dd>
      </div>
      <div>
        <dt>Controls passing</dt>
        <dd className={bucket.passing > 0 ? styles.postureOk : undefined}>
          <span className="ra-num">{bucket.passing}</span>
        </dd>
      </div>
      <div>
        <dt>Needs attention</dt>
        <dd className={bucket.attention > 0 ? styles.postureRisk : undefined}>
          <span className="ra-num">{bucket.attention}</span>
        </dd>
      </div>
      <div>
        <dt>Waiting on data</dt>
        <dd className={bucket.waiting > 0 ? styles.postureWarn : undefined}>
          <span className="ra-num">{bucket.waiting}</span>
        </dd>
        <Link to="/controls" className={styles.link}>
          View controls
        </Link>
      </div>
    </dl>
  )
}
