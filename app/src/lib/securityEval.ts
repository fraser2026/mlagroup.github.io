/**
 * Client helpers for C9 / reganchor_security@v1 operator UX (Phase C).
 * Server eligibility remains asset_eval_run_compliance_eligible; this mirrors it for UI.
 */

import { evalStatus, type EvalRun } from './registry'

export const SECURITY_SUITE_ID = 'reganchor_security@v1'
export const EVAL_FRESHNESS_DAYS = 30

export type EvalCheckOutcome = 'passed' | 'failed' | 'errored' | 'skipped' | 'incomplete'

export type SecurityEvalCheck = {
  id: string
  outcome: EvalCheckOutcome
  version?: string
  demonstrated?: boolean
  note?: string
}

export type SecurityEvalRun = EvalRun & {
  id?: string
  source?: string | null
  checks?: SecurityEvalCheck[]
  /** Lab display name when the latest run was recorded by a partner. */
  partnerName?: string | null
  partnerReportId?: string | null
}

/** Checks the lab form may send. Adversarial pack is optional and still counts if set. */
export const PARTNER_FORM_CHECKS: Array<{ id: string; label: string; optional?: boolean }> = [
  { id: 'prompt_injection_native', label: 'Prompt injection' },
  { id: 'system_prompt_leak', label: 'System-prompt leak' },
  { id: 'tool_governance', label: 'Tool gate' },
  { id: 'robustness_smoke', label: 'Robustness smoke' },
  { id: 'adversarial_pack', label: 'Adversarial pack', optional: true },
]

const MANDATORY = new Set(['prompt_injection_native', 'tool_governance'])

const CHECK_LABEL: Record<string, string> = {
  prompt_injection_native: 'Prompt injection',
  system_prompt_leak: 'System-prompt leak',
  tool_governance: 'Tool gate',
  robustness_smoke: 'Robustness smoke',
  adversarial_pack: 'Adversarial pack',
}

const CYBER_IDS = new Set(['prompt_injection_native', 'system_prompt_leak', 'tool_governance'])
const ROBUST_IDS = new Set(['robustness_smoke'])

export type Art15LimbKind = 'cybersecurity' | 'robustness' | 'accuracy'

export type Art15LimbState = {
  kind: Art15LimbKind
  label: string
  tone: 'ok' | 'warn' | 'risk' | 'neutral'
  detail: string
}

/** Art. 15 limb rollup from the latest suite run (+ optional C8 monitoring hint). */
export function art15LimbsFromRun(
  run: SecurityEvalRun | null | undefined,
  opts?: { isDemo?: boolean; accuracyHint?: { status: string | null; assignmentId?: string | null } },
): Art15LimbState[] {
  const checks = run?.checks || []
  const cyber = checks.filter((c) => CYBER_IDS.has(c.id))
  const robust = checks.filter((c) => ROBUST_IDS.has(c.id))

  const cyberPass = cyber.length > 0 && cyber.every((c) => c.outcome === 'passed')
  const cyberFail = cyber.some((c) => c.outcome === 'failed')
  const cyberIncomplete = cyber.some((c) => c.outcome === 'incomplete' || c.outcome === 'skipped')

  let cyberTone: Art15LimbState['tone'] = 'neutral'
  let cyberDetail = 'Run the security suite.'
  if (!run) {
    cyberDetail = 'Not run yet.'
  } else if (opts?.isDemo) {
    cyberTone = cyberPass ? 'neutral' : 'warn'
    cyberDetail = cyberPass ? 'Learning only.' : 'Checks did not pass.'
  } else if (cyberPass) {
    cyberTone = 'ok'
    cyberDetail = 'Checks passed.'
  } else if (cyberFail) {
    cyberTone = 'risk'
    cyberDetail = 'Checks failed.'
  } else if (cyberIncomplete) {
    cyberTone = 'warn'
    cyberDetail = 'Incomplete. Enable guardrails and re-run.'
  }

  const robustRow = robust[0]
  let robustTone: Art15LimbState['tone'] = 'neutral'
  let robustDetail = 'Runs with the security suite.'
  if (!run) {
    robustDetail = 'Not run yet.'
  } else if (!robustRow) {
    robustTone = 'warn'
    robustDetail = 'Re-run the security suite.'
  } else if (opts?.isDemo && robustRow.outcome === 'passed') {
    robustTone = 'neutral'
    robustDetail = 'Learning only.'
  } else if (robustRow.outcome === 'passed') {
    robustTone = 'ok'
    robustDetail = 'Smoke passed.'
  } else if (robustRow.outcome === 'failed') {
    robustTone = 'risk'
    robustDetail = 'Smoke failed.'
  } else {
    robustTone = 'warn'
    robustDetail = 'Skipped or incomplete.'
  }

  const acc = opts?.accuracyHint
  let accTone: Art15LimbState['tone'] = 'neutral'
  let accDetail = 'Tracked on Control 8.'
  if (acc?.status === 'pass') {
    accTone = 'neutral'
    accDetail = 'Operational monitoring on Control 8. Not a model benchmark.'
  } else if (acc?.status === 'fail') {
    accTone = 'risk'
    accDetail = 'Control 8 monitoring failing.'
  } else if (acc?.status === 'inconclusive') {
    accTone = 'warn'
    accDetail = 'Control 8 monitoring inconclusive.'
  } else if (acc?.assignmentId) {
    accDetail = 'Open Control 8 for monitoring.'
  }

  return [
    { kind: 'cybersecurity', label: 'Cybersecurity', tone: cyberTone, detail: cyberDetail },
    { kind: 'robustness', label: 'Robustness', tone: robustTone, detail: robustDetail },
    { kind: 'accuracy', label: 'Accuracy', tone: accTone, detail: accDetail },
  ]
}

/** True only when the smoke check was demonstrated on a live run. Simulated passes are learning, not completion. */
export function robustnessSmokePassed(run: SecurityEvalRun | null | undefined) {
  if (!run || run.environment === 'simulated') return false
  const row = (run.checks || []).find((c) => c.id === 'robustness_smoke')
  return row?.outcome === 'passed' && row.demonstrated === true
}

export function checkLabel(id: string) {
  return CHECK_LABEL[id] || 'Recorded check'
}

export function parseEvalRunRow(row: {
  id?: string
  suite?: string | null
  passed?: number | null
  failed?: number | null
  errored?: number | null
  skipped?: number | null
  categories?: EvalRun['categories'] | null
  completed_at?: string | null
  details?: {
    environment?: string
    source?: string
    checks?: SecurityEvalCheck[]
    partner?: { name?: string; report_id?: string }
  } | null
}): SecurityEvalRun | null {
  if (!row?.completed_at) return null
  const partnerName = String(row.details?.partner?.name || '').trim()
  const partnerReportId = String(row.details?.partner?.report_id || '').trim()
  return {
    id: row.id,
    suite: row.suite || null,
    passed: Number(row.passed) || 0,
    failed: Number(row.failed) || 0,
    errored: Number(row.errored) || 0,
    skipped: Number(row.skipped) || 0,
    categories: row.categories || {},
    completed_at: row.completed_at,
    environment: row.details?.environment || null,
    source: row.details?.source || null,
    checks: Array.isArray(row.details?.checks) ? row.details!.checks! : [],
    partnerName: partnerName || null,
    partnerReportId: partnerReportId || null,
  }
}

/**
 * Client mirror of compliance eligibility.
 * Simulated runs, missing mandatory checks, skipped or incomplete mandatory
 * checks, and a lab pass that was not demonstrated are excluded.
 */
export function runLooksComplianceEligible(run: SecurityEvalRun | null | undefined, isDemo?: boolean) {
  if (!run || isDemo) return false
  if (run.environment === 'simulated') return false
  const seen = new Set<string>()
  for (const c of run.checks || []) {
    if (!MANDATORY.has(c.id) || seen.has(c.id)) continue
    if (!c.outcome || c.outcome === 'skipped' || c.outcome === 'incomplete') return false
    if (run.source === 'partner' && c.outcome === 'passed' && c.demonstrated !== true) return false
    seen.add(c.id)
  }
  if (seen.size < MANDATORY.size) return false
  return run.failed === 0 && run.errored === 0 && run.passed > 0
}

export function runIsFresh(run: SecurityEvalRun | null | undefined, withinDays = EVAL_FRESHNESS_DAYS) {
  if (!run?.completed_at) return false
  const ageMs = Date.now() - new Date(run.completed_at).getTime()
  return ageMs >= 0 && ageMs <= withinDays * 864e5
}

export type EvalFreshnessKind = 'none' | 'learning' | 'stale' | 'failing' | 'passing' | 'incomplete'

export function evalFreshnessKind(
  run: SecurityEvalRun | null | undefined,
  opts?: { isDemo?: boolean },
): EvalFreshnessKind {
  if (!run) return 'none'
  if (opts?.isDemo || run.environment === 'simulated') return 'learning'
  if (!runLooksComplianceEligible(run, opts?.isDemo)) {
    return evalStatus(run) === 'failed' ? 'failing' : 'incomplete'
  }
  if (!runIsFresh(run)) return 'stale'
  return evalStatus(run) === 'passed' ? 'passing' : 'failing'
}

export function evalFreshnessLabel(kind: EvalFreshnessKind) {
  switch (kind) {
    case 'none':
      return 'No suite run yet'
    case 'learning':
      return 'Learning only'
    case 'stale':
      return 'Stale (over 30 days)'
    case 'failing':
      return 'Failing'
    case 'incomplete':
      return 'Incomplete'
    case 'passing':
      return 'Fresh pass'
  }
}

export function evalFreshnessTone(
  kind: EvalFreshnessKind,
): 'ok' | 'warn' | 'risk' | 'neutral' {
  switch (kind) {
    case 'passing':
      return 'ok'
    case 'failing':
      return 'risk'
    case 'stale':
    case 'incomplete':
      return 'warn'
    case 'learning':
    case 'none':
      return 'neutral'
  }
}

export function outcomeTone(
  outcome: EvalCheckOutcome,
): 'ok' | 'warn' | 'risk' | 'neutral' {
  if (outcome === 'passed') return 'ok'
  if (outcome === 'failed') return 'risk'
  if (outcome === 'errored' || outcome === 'incomplete') return 'warn'
  return 'neutral'
}
