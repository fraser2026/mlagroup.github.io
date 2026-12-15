import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, StatusLabel } from '../ui'
import { sb } from '../lib/supabase'
import { EdgeError, invokeEdge } from '../lib/edge'
import { evalBreakdown, evalStatus, evalTotal } from '../lib/registry'
import {
  SECURITY_SUITE_ID,
  checkLabel,
  evalFreshnessKind,
  evalFreshnessLabel,
  evalFreshnessTone,
  outcomeTone,
  parseEvalRunRow,
  type SecurityEvalRun,
} from '../lib/securityEval'
import styles from './RegistryDetailPage.module.css'

type Props = {
  orgId: string
  assetId: string
  accessToken?: string
  canWrite: boolean
  isDemo?: boolean
  /** Optional C9 assignment id when already known. */
  c9AssignmentId?: string | null
  /** Connection card nests under a work card; panel is flush if reused elsewhere. */
  surface?: 'card' | 'panel'
  onToast: (text: string) => void
}

async function freshAccessToken(): Promise<string | null> {
  const { data } = await sb.auth.getSession()
  return data.session?.access_token || null
}

/** Asset-level security eval summary: suite breakdown, freshness, run, open C9 for upload. */
export function AssetSecurityEval({
  orgId,
  assetId,
  accessToken,
  canWrite,
  isDemo = false,
  c9AssignmentId: c9Prop,
  surface = 'card',
  onToast,
}: Props) {
  const [run, setRun] = useState<SecurityEvalRun | null>(null)
  const [c9Id, setC9Id] = useState<string | null>(c9Prop || null)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    const [{ data: evalRow }, { data: assignRow }] = await Promise.all([
      sb
        .from('asset_eval_runs')
        .select('id,suite,passed,failed,errored,skipped,categories,completed_at,details')
        .eq('org_id', orgId)
        .eq('asset_id', assetId)
        .not('completed_at', 'is', null)
        .order('completed_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      c9Prop
        ? Promise.resolve({ data: { id: c9Prop } })
        : sb
            .from('control_assignments')
            .select('id,governance_controls!inner(control_number)')
            .eq('org_id', orgId)
            .eq('system_id', assetId)
            .eq('governance_controls.control_number', 9)
            .limit(1)
            .maybeSingle(),
    ])
    setRun(parseEvalRunRow((evalRow as Parameters<typeof parseEvalRunRow>[0]) || {}))
    const assignId =
      c9Prop ||
      (assignRow && typeof assignRow === 'object' && 'id' in assignRow
        ? String((assignRow as { id: string }).id)
        : null)
    setC9Id(assignId)
    setLoaded(true)
  }, [orgId, assetId, c9Prop])

  useEffect(() => {
    void load()
  }, [load])

  async function runSuite() {
    if (!canWrite || busy) return
    setBusy(true)
    try {
      const token = accessToken || (await freshAccessToken())
      if (!token) throw new Error('Sign in again to run the security suite.')
      const res = await invokeEdge<{
        ok?: boolean
        error?: string
        message?: string
        environment?: string
        compliance_eligible?: boolean
      }>('run-security-suite', { asset_id: assetId }, token)
      await sb.rpc('run_control_tests', {
        p_org_id: orgId,
        p_system_id: assetId,
        p_source: 'manual',
      })
      await load()
      onToast(res.message || 'Security suite recorded.')
    } catch (e) {
      const msg = e instanceof EdgeError ? e.message : e instanceof Error ? e.message : 'Could not run security suite.'
      onToast(msg)
    } finally {
      setBusy(false)
    }
  }

  if (!loaded) return null

  const kind = evalFreshnessKind(run, { isDemo })
  const statusKey = run ? evalStatus(run) : 'none'
  const statusLabel =
    statusKey === 'passed' ? 'Passed' : statusKey === 'failed' ? 'Failed' : statusKey === 'errored' ? 'Errored' : 'Untested'

  return (
    <div className={surface === 'panel' ? styles.evalPanel : styles.cardSection}>
      <div className={styles.connBlockHead}>
        <span className={styles.sectionLabel}>Security evaluation</span>
        {c9Id ? (
          <Link to={`/controls/${c9Id}#evidence`} className={styles.cardLink}>
            Open C9
          </Link>
        ) : (
          <Link to="/controls" className={styles.cardLink}>
            Controls
          </Link>
        )}
      </div>

      <div className={styles.evalStatusRow}>
        <StatusLabel tone={run ? (statusKey === 'passed' ? 'ok' : statusKey === 'failed' ? 'risk' : 'warn') : 'neutral'}>
          {statusLabel}
        </StatusLabel>
        <StatusLabel tone={evalFreshnessTone(kind)}>{evalFreshnessLabel(kind)}</StatusLabel>
      </div>

      {run ? (
        <>
          <p className={styles.connHint}>
            {[
              run.suite || SECURITY_SUITE_ID,
              run.environment === 'simulated'
                ? 'Simulated (not compliance evidence)'
                : run.environment === 'live'
                  ? 'Live'
                  : null,
              run.partnerName ? `Lab, ${run.partnerName}` : null,
              `${run.passed}/${evalTotal(run)} checks passed`,
              evalBreakdown(run) || null,
              `Last run ${new Date(run.completed_at).toLocaleString()}`,
            ]
              .filter(Boolean)
              .join(', ')}
          </p>
          {run.checks && run.checks.length > 0 ? (
            <ul className={styles.evalCheckList}>
              {run.checks.map((c) => (
                <li key={c.id} className={styles.evalCheckItem}>
                  <span className={styles.evalCheckName}>{checkLabel(c.id)}</span>
                  <StatusLabel tone={outcomeTone(c.outcome)}>
                    {c.outcome.replace(/_/g, ' ')}
                  </StatusLabel>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className={styles.connHint}>
          No {SECURITY_SUITE_ID} run on this asset yet. Enable prompt injection and Approved tools under Monitoring →
          Guardrails, then run the native suite.
        </p>
      )}

      {isDemo ? (
        <p className={styles.connHint}>
          Demo organisation: suite runs here are for product learning only and do not count as compliance evidence.
        </p>
      ) : null}

      <div className={styles.actions}>
        {canWrite ? (
          <Button variant="ghost" size="sm" pending={busy} onClick={() => void runSuite()}>
            Run native security suite
          </Button>
        ) : null}
        {c9Id ? (
          <Link to={`/controls/${c9Id}#evidence`} className={styles.cardLink}>
            Upload red-team report
          </Link>
        ) : (
          <span className={styles.connHint}>Assign Control 9 to this asset to file evidence or upload a report.</span>
        )}
      </div>
    </div>
  )
}
