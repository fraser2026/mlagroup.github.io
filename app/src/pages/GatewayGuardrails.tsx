import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Notice, SelectMenu, StatusLabel } from '../ui'
import type { SelectOption } from '../ui'
import { labelProvider } from '../lib/registry'
import { fmtCount, fmtMs, outcomeLabel, prettyModel, type GatewaySettings } from '../lib/gateway'
import {
  APPLIES_LABEL,
  GUARDRAIL_COUNT_DAYS,
  GUARDRAIL_GROUPS,
  GUARDRAILS,
  INDUSTRY_PRESETS,
  MODE_LABEL,
  VERDICT,
  enforcedByLabel,
  evidenceLabel,
  expectedVerdict,
  guardrailLabel,
  guardrailsCall,
  type AppliesTo,
  type GuardrailDef,
  type GuardrailMode,
  type GuardrailState,
  type GuardrailTest,
  type GuardrailsData,
} from '../lib/guardrails'
import styles from './GatewayGuardrails.module.css'

type Props = {
  orgId: string
  accessToken?: string
  settings: GatewaySettings | null
  onOpenActivity: (opts: { guardrail?: string | null; checks?: boolean }) => void
  onOpenSpend: () => void
  onRouteChanged?: () => void
}

type TestState = { running: boolean; result?: GuardrailTest; error?: string }

const MODE_HINT: Record<GuardrailMode, string> = {
  off: 'Not checked.',
  flag: 'Let the request through and record the finding.',
  redact: 'Mask matched values before sending to the provider, and record the finding.',
  block: 'Refuse the request and record it.',
}

const RATE_WINDOWS: SelectOption[] = [
  { value: '60', label: 'Per minute' },
  { value: '300', label: 'Per 5 minutes' },
  { value: '3600', label: 'Per hour' },
]

const RULE_TYPES: SelectOption[] = [
  { value: 'phrase', label: 'Phrase', description: 'Matches the words, ignoring case.' },
  { value: 'pattern', label: 'Pattern', description: 'A regular expression, for example ACC-[0-9]{6}.' },
]

/** Settings with their own controls in the row instead of Off, Flag and Block. */
const OWN_CONTROLS = new Set(['agent_pause', 'budgets'])
const EXPANDABLE = new Set(['agent_pause', 'registered_model', 'blocked_models', 'custom_rules', 'region_lock', 'rate_limit', 'tool_governance'])

const BEDROCK_REGIONS: Array<{ id: string; label: string }> = [
  { id: 'eu-west-2', label: 'Europe (London) · eu-west-2' },
  { id: 'eu-west-1', label: 'Europe (Ireland) · eu-west-1' },
  { id: 'eu-central-1', label: 'Europe (Frankfurt) · eu-central-1' },
  { id: 'eu-west-3', label: 'Europe (Paris) · eu-west-3' },
  { id: 'us-east-1', label: 'US East (N. Virginia) · us-east-1' },
  { id: 'us-west-2', label: 'US West (Oregon) · us-west-2' },
]

function windowLabel(seconds: number) {
  return seconds === 3600 ? 'hour' : seconds === 300 ? '5 minutes' : 'minute'
}

function errorText(e: unknown, fallback: string) {
  return e instanceof Error && e.message ? e.message : fallback
}

export function GatewayGuardrails({ orgId, accessToken, settings, onOpenActivity, onOpenSpend, onRouteChanged }: Props) {
  const [data, setData] = useState<GuardrailsData | null>(null)
  const [error, setError] = useState('')
  const [agentId, setAgentId] = useState('')
  const [busy, setBusy] = useState('')
  const [rowError, setRowError] = useState<Record<string, string>>({})
  const [tests, setTests] = useState<Record<string, TestState>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null)
  const [presetNotice, setPresetNotice] = useState('')
  const [blockInput, setBlockInput] = useState('')
  const [allowInput, setAllowInput] = useState('')
  const [ruleLabel, setRuleLabel] = useState('')
  const [rulePattern, setRulePattern] = useState('')
  const [ruleType, setRuleType] = useState<'phrase' | 'pattern'>('phrase')
  const [sample, setSample] = useState('')
  const [pauseReason, setPauseReason] = useState('')
  const [rateLimit, setRateLimit] = useState('600')
  const [rateAgentLimit, setRateAgentLimit] = useState('')
  const [rateTokenLimit, setRateTokenLimit] = useState('')
  const [rateAgentTokenLimit, setRateAgentTokenLimit] = useState('')
  const [rateWindow, setRateWindow] = useState('60')
  const [allowDirectAnthropic, setAllowDirectAnthropic] = useState(false)
  const [allowedRegions, setAllowedRegions] = useState<string[]>(['eu-west-2', 'eu-central-1', 'eu-west-1'])
  const [allowedToolsText, setAllowedToolsText] = useState('')
  const [blockedToolsText, setBlockedToolsText] = useState('')
  const [blockDestructiveTools, setBlockDestructiveTools] = useState(true)
  const [blockToolPoisoning, setBlockToolPoisoning] = useState(true)

  const load = useCallback(async () => {
    if (!accessToken) return
    try {
      const next = await guardrailsCall<GuardrailsData>('list', orgId, accessToken)
      setData(next)
      setError('')
      setAgentId((current) => (current && next.agents.some((a) => a.id === current) ? current : next.agents[0]?.id || ''))
      const rate = next.guardrails.find((g) => g.key === 'rate_limit')
      if (rate?.config.limit) setRateLimit(String(rate.config.limit))
      setRateAgentLimit(rate?.config.per_agent_limit ? String(rate.config.per_agent_limit) : '')
      setRateTokenLimit(rate?.config.token_limit ? String(rate.config.token_limit) : '')
      setRateAgentTokenLimit(rate?.config.per_agent_token_limit ? String(rate.config.per_agent_token_limit) : '')
      if (rate?.config.interval) setRateWindow(String(rate.config.interval))
      const reg = next.guardrails.find((g) => g.key === 'region_lock')
      if (reg?.config) {
        setAllowDirectAnthropic(reg.config.allow_direct_anthropic === true)
        if (Array.isArray(reg.config.allowed_regions) && reg.config.allowed_regions.length > 0) {
          setAllowedRegions(reg.config.allowed_regions)
        }
      }
      const tg = next.guardrails.find((g) => g.key === 'tool_governance')
      if (tg?.config) {
        setAllowedToolsText(Array.isArray(tg.config.allowed_tools) ? tg.config.allowed_tools.join(', ') : '')
        setBlockedToolsText(Array.isArray(tg.config.blocked_tools) ? tg.config.blocked_tools.join(', ') : '')
        setBlockDestructiveTools(tg.config.block_destructive_patterns !== false)
        setBlockToolPoisoning(tg.config.block_tool_poisoning !== false)
      }
    } catch (e) {
      setError(errorText(e, 'Could not load guardrails.'))
    }
  }, [orgId, accessToken])

  useEffect(() => {
    void load()
  }, [load])

  const state = useMemo(() => new Map((data?.guardrails || []).map((g) => [g.key, g])), [data])
  const agent = data?.agents.find((a) => a.id === agentId) || null
  const paused = new Map((data?.pauses || []).map((p) => [p.asset_id, p]))
  const canManage = !!data?.can_manage && !!accessToken
  const agentNames = new Map((data?.agents || []).map((a) => [a.id, a.name]))

  async function run(key: string, label: string, fn: () => Promise<unknown>) {
    setBusy(label)
    setRowError((r) => ({ ...r, [key]: '' }))
    try {
      await fn()
      await load()
      return true
    } catch (e) {
      setRowError((r) => ({ ...r, [key]: errorText(e, 'That change did not save.') }))
      return false
    } finally {
      setBusy('')
    }
  }

  function call(action: string, body: Record<string, unknown> = {}) {
    return guardrailsCall(action, orgId, accessToken!, body)
  }

  function currentRateConfig() {
    return {
      interval: Number(rateWindow),
      ...(Number(rateLimit) > 0 ? { limit: Number(rateLimit) } : {}),
      ...(Number(rateAgentLimit) > 0 ? { per_agent_limit: Number(rateAgentLimit) } : {}),
      ...(Number(rateTokenLimit) > 0 ? { token_limit: Number(rateTokenLimit) } : {}),
      ...(Number(rateAgentTokenLimit) > 0 ? { per_agent_token_limit: Number(rateAgentTokenLimit) } : {}),
    }
  }

  function currentRegionConfig() {
    return { allow_direct_anthropic: allowDirectAnthropic, allowed_regions: allowedRegions }
  }

  function currentToolConfig() {
    const parseCsv = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
    return {
      allowed_tools: parseCsv(allowedToolsText),
      blocked_tools: parseCsv(blockedToolsText),
      block_destructive_patterns: blockDestructiveTools,
      block_tool_poisoning: blockToolPoisoning,
    }
  }

  function setMode(def: GuardrailDef, row: GuardrailState, mode: GuardrailMode, appliesTo?: AppliesTo) {
    if (mode === row.mode && (!appliesTo || appliesTo === row.applies_to)) return
    if (mode === 'block' && row.mode !== 'block' && !confirm(`Block requests that trip "${def.label}"? Agents will receive an error for those requests.`)) {
      return
    }
    const config =
      def.key === 'rate_limit'
        ? currentRateConfig()
        : def.key === 'region_lock'
          ? currentRegionConfig()
          : def.key === 'tool_governance'
            ? currentToolConfig()
            : undefined
    void run(def.key, `set:${def.key}`, async () => {
      await call('set', { key: def.key, mode, applies_to: appliesTo, config })
      if (def.enforcedBy === 'cloudflare' || def.key === 'zero_retention') onRouteChanged?.()
    })
  }

  function isRegionDirty() {
    const saved = state.get('region_lock')?.config || {}
    const savedDirect = saved.allow_direct_anthropic === true
    const savedRegions = Array.isArray(saved.allowed_regions) ? [...saved.allowed_regions].map(String).sort() : []
    const curRegions = [...allowedRegions].sort()
    return savedDirect !== allowDirectAnthropic || savedRegions.join(',') !== curRegions.join(',')
  }

  function isToolDirty() {
    const saved = state.get('tool_governance')?.config || {}
    const cur = currentToolConfig()
    const normList = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).join(',') : '')
    const savedDestructive = saved.block_destructive_patterns !== false
    const savedPoisoning = saved.block_tool_poisoning !== false
    return (
      normList(saved.allowed_tools) !== cur.allowed_tools.join(',') ||
      normList(saved.blocked_tools) !== cur.blocked_tools.join(',') ||
      savedDestructive !== cur.block_destructive_patterns ||
      savedPoisoning !== cur.block_tool_poisoning
    )
  }

  function isRateDirty() {
    const saved = state.get('rate_limit')?.config || {}
    const cur = currentRateConfig()
    const numOrNull = (v: unknown) => (Number(v) > 0 ? Number(v) : null)
    return (
      numOrNull(saved.limit) !== numOrNull(cur.limit) ||
      numOrNull(saved.per_agent_limit) !== numOrNull(cur.per_agent_limit) ||
      numOrNull(saved.token_limit) !== numOrNull(cur.token_limit) ||
      numOrNull(saved.per_agent_token_limit) !== numOrNull(cur.per_agent_token_limit) ||
      (Number(saved.interval) || 60) !== cur.interval
    )
  }

  async function runTest(def: GuardrailDef) {
    if (!agentId) return
    setTests((t) => ({ ...t, [def.key]: { running: true } }))
    try {
      const row = state.get(def.key)
      if (canManage && row) {
        if (def.key === 'region_lock' && isRegionDirty()) {
          await call('set', { key: 'region_lock', mode: row.mode, config: currentRegionConfig() })
        } else if (def.key === 'tool_governance') {
          await call('set', { key: 'tool_governance', mode: row.mode, config: currentToolConfig() })
        }
      }
      const res = await call('test', {
        key: def.key,
        asset_id: agentId,
        sample: def.key === 'custom_rules' ? sample : undefined,
      }) as unknown as { test: GuardrailTest }
      setTests((t) => ({ ...t, [def.key]: { running: false, result: res.test } }))
      void load()
    } catch (e) {
      setTests((t) => ({ ...t, [def.key]: { running: false, error: errorText(e, 'The test did not run.') } }))
    }
  }

  function toggle(key: string) {
    setOpen((s) => {
      const next = new Set(s)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (error && !data) return <Notice tone="risk">{error}</Notice>
  if (!data) return <p className={styles.note}>Loading guardrails</p>

  const cloudflareReady = data.setup.cloudflare
  const agentOptions: SelectOption[] = data.agents.map((a) => ({
    value: a.id,
    label: a.name,
    description: [labelProvider(a.provider_slug || ''), a.model_name ? prettyModel('anthropic', a.model_name) : '']
      .filter(Boolean)
      .join(' · '),
  }))
  const inForce = data.guardrails.filter((g) => g.mode !== 'off').length + data.pauses.length + (data.blocking_budgets ? 1 : 0)

  function modeFor(def: GuardrailDef): GuardrailMode {
    if (def.key === 'agent_pause') return agentId && paused.has(agentId) ? 'block' : 'off'
    if (def.key === 'budgets') return data!.blocking_budgets ? 'block' : 'off'
    return state.get(def.key)?.mode || 'off'
  }

  function detailLabel(def: GuardrailDef, row?: GuardrailState) {
    switch (def.key) {
      case 'agent_pause':
        return data!.pauses.length ? `Paused agents (${data!.pauses.length})` : 'Pause an agent'
      case 'registered_model': {
        const extra = data!.allowed_models.filter((m) => m.asset_id === agentId).length
        return agent ? `Models for ${agent.name}${extra ? ` (${extra} extra)` : ''}` : 'Models by agent'
      }
      case 'blocked_models':
        return `Blocked list (${data!.blocked_models.length})`
      case 'custom_rules':
        return `Rules (${data!.custom_rules.length})`
      case 'region_lock': {
        const regions = row?.config.allowed_regions?.length || 0
        const direct = row?.config.allow_direct_anthropic ? ' + Anthropic US' : ''
        return row?.mode !== 'off' ? `Approved regions (${regions}${direct})` : 'Set approved regions'
      }
      case 'tool_governance': {
        const allowCount = row?.config.allowed_tools?.length || 0
        const blockCount = row?.config.blocked_tools?.length || 0
        return allowCount || blockCount
          ? `Tool rules (${allowCount} allowed, ${blockCount} blocked)`
          : 'Configure tool rules'
      }
      case 'rate_limit':
        return row?.mode !== 'off' && (row?.config.limit || row?.config.per_agent_limit || row?.config.token_limit)
          ? `${row.config.limit ? `${fmtCount(row.config.limit)} org req` : 'Custom'} / ${windowLabel(Number(row.config.interval) || 60)}`
          : 'Set limits'
      default:
        return ''
    }
  }

  function controls(def: GuardrailDef, row?: GuardrailState) {
    if (def.key === 'agent_pause') {
      if (!agent) return <span className={styles.quiet}>No agent selected</span>
      const p = paused.get(agent.id)
      return (
        <div className={styles.controlLine}>
          {p ? <StatusLabel tone="risk">Paused</StatusLabel> : <span className={styles.value}>Running</span>}
          {canManage ? (
            p ? (
              <Button
                variant="ghost"
                size="sm"
                pending={busy === `resume:${agent.id}`}
                onClick={() => void run(def.key, `resume:${agent.id}`, () => call('resume_agent', { asset_id: agent.id }))}
              >
                Resume
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setOpen((s) => new Set(s).add(def.key))}>
                Pause
              </Button>
            )
          ) : null}
        </div>
      )
    }
    if (def.key === 'budgets') {
      return (
        <div className={styles.controlLine}>
          <span className={styles.value}>
            {data!.blocking_budgets ? `${fmtCount(data!.blocking_budgets)} set to block` : 'None set to block'}
          </span>
          <button type="button" className={styles.textBtn} onClick={onOpenSpend}>
            Manage on Spend
          </button>
        </div>
      )
    }
    if (!row) return null
    const locked = def.enforcedBy === 'cloudflare' && !cloudflareReady
    if (!canManage || locked) {
      return (
        <span className={styles.value}>
          {MODE_LABEL[row.mode]}
          {row.mode !== 'off' && def.appliesTo.length > 1 ? `, ${APPLIES_LABEL[row.applies_to].toLowerCase()}` : ''}
        </span>
      )
    }
    const saving = busy === `set:${def.key}`
    return (
      <div className={styles.controlLine}>
        <SelectMenu
          className={styles.mode}
          value={row.mode}
          disabled={saving}
          aria-label={`${def.label} setting`}
          options={def.modes.map((m) => ({ value: m, label: MODE_LABEL[m], description: MODE_HINT[m] }))}
          onChange={(v) => setMode(def, row, v as GuardrailMode)}
        />
        {def.appliesTo.length > 1 && row.mode !== 'off' ? (
          <SelectMenu
            className={styles.applies}
            value={row.applies_to}
            disabled={saving}
            aria-label={`${def.label} applies to`}
            options={def.appliesTo.map((a) => ({ value: a, label: APPLIES_LABEL[a] }))}
            onChange={(v) => setMode(def, row, row.mode, v as AppliesTo)}
          />
        ) : null}
      </div>
    )
  }

  function count(def: GuardrailDef) {
    const c = data!.counts[def.key]
    const total = (c?.flagged || 0) + (c?.redacted || 0) + (c?.blocked || 0)
    if (!total) return <span className={styles.quiet}>None</span>
    const text = [
      c.blocked ? `${fmtCount(c.blocked)} blocked` : '',
      c.redacted ? `${fmtCount(c.redacted)} redacted` : '',
      c.flagged ? `${fmtCount(c.flagged)} flagged` : '',
    ]
      .filter(Boolean)
      .join(', ')
    return (
      <button type="button" className={styles.countBtn} onClick={() => onOpenActivity({ guardrail: def.key })}>
        {text}
      </button>
    )
  }

  function testCell(def: GuardrailDef) {
    if (!def.test) {
      return (
        <span className={styles.quiet}>
          {def.key === 'budgets' ? 'Shown on Spend' : def.key === 'rate_limit' ? 'No test' : 'No test yet'}
        </span>
      )
    }
    const t = tests[def.key]
    const disabled = !canManage || !agentId || !data!.setup.tests
    return (
      <Button
        variant="ghost"
        size="sm"
        pending={t?.running}
        disabled={disabled}
        title={!agentId ? 'Add an Anthropic or Amazon Bedrock agent to run tests.' : undefined}
        onClick={() => void runTest(def)}
      >
        Test
      </Button>
    )
  }

  function testResult(def: GuardrailDef) {
    const t = tests[def.key]
    if (!t || t.running) return null
    if (t.error) {
      return (
        <div className={styles.result}>
          <StatusLabel tone="risk">Did not run</StatusLabel>
          <span className={styles.resultText}>{t.error}</span>
        </div>
      )
    }
    const r = t.result
    if (!r) return null
    const mode = modeFor(def)
    const expected = expectedVerdict(mode)
    const v = VERDICT[r.verdict]
    const own = r.hits.filter((h) => h.key === def.key)
    const onResponse = own.some((h) => h.check === 'RESPONSE')
    const others = r.hits.filter((h) => h.key !== def.key && h.action === 'BLOCK').map((h) => guardrailLabel(h.key))
    const changedAt = state.get(def.key)?.updated_at
    const settling =
      def.enforcedBy === 'cloudflare' && r.verdict !== expected && !!changedAt && Date.now() - Date.parse(changedAt) < 120_000
    const summary =
      r.verdict === 'blocked'
        ? `Blocked by ${def.label} ${onResponse ? 'on the response' : 'before it reached the model'}`
        : r.verdict === 'redacted'
          ? `Redacted by ${def.label} ${onResponse ? 'on the response' : 'before it reached the model'}`
          : r.verdict === 'flagged'
            ? `Allowed and flagged by ${def.label}${onResponse ? ' on the response' : ''}`
            : r.verdict === 'allowed'
              ? 'Allowed: this guardrail did not fire'
              : r.verdict === 'stopped_by_other'
                ? `Stopped by ${others.length ? others.join(', ') : outcomeLabel(r.outcome).toLowerCase()} before this guardrail was checked`
                : 'The request did not complete'
    return (
      <div className={styles.result}>
        <div className={styles.resultHead}>
          <StatusLabel tone={v.tone}>{v.label}</StatusLabel>
          <span className={styles.resultText}>
            {summary}, <span className={styles.num}>{fmtMs(r.elapsed_ms)}</span>
          </span>
          {r.event_id ? (
            <button type="button" className={styles.textBtn} onClick={() => onOpenActivity({ checks: true })}>
              View request
            </button>
          ) : null}
        </div>
        <p className={styles.resultPrompt}>
          {r.verdict === expected ? `As expected with ${MODE_LABEL[mode]}.` : `Expected ${VERDICT[expected].label.toLowerCase()} with ${MODE_LABEL[mode]}.`}{' '}
          Sent as {r.agent.name} to {prettyModel('anthropic', r.model)}: “{r.prompt}”
        </p>
        {settling ? (
          <p className={styles.resultPrompt}>This setting changed in the last two minutes. Cloudflare takes up to about a minute to apply a change, so test again shortly.</p>
        ) : null}
        {r.message && r.verdict === 'error' ? <p className={styles.resultPrompt}>Gateway reply: {r.message}</p> : null}
        {r.message && r.verdict === 'allowed' && r.http_status >= 400 ? (
          <p className={styles.resultPrompt}>The provider then returned an error: {r.message}</p>
        ) : null}
      </div>
    )
  }

  function detail(def: GuardrailDef) {
    switch (def.key) {
      case 'agent_pause':
        return (
          <div className={styles.detail}>
            {data!.pauses.length ? (
              <ul className={styles.list}>
                {data!.pauses.map((p) => (
                  <li key={p.asset_id}>
                    <span className={styles.value}>{agentNames.get(p.asset_id) || 'Agent'}</span>
                    <span className={styles.listMeta}>
                      {p.reason} · {new Date(p.paused_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </span>
                    {canManage ? (
                      <button
                        type="button"
                        className={styles.textBtn}
                        disabled={busy === `resume:${p.asset_id}`}
                        onClick={() => void run(def.key, `resume:${p.asset_id}`, () => call('resume_agent', { asset_id: p.asset_id }))}
                      >
                        Resume
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.note}>No agents are paused.</p>
            )}
            {canManage && agent && !paused.has(agent.id) ? (
              <form
                className={styles.inline}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!confirm(`Pause ${agent.name}? Every request from it will be refused until it is resumed.`)) return
                  void run(def.key, 'pause', () => call('pause_agent', { asset_id: agent.id, reason: pauseReason })).then(
                    (ok) => ok && setPauseReason(''),
                  )
                }}
              >
                <input
                  className={styles.input}
                  value={pauseReason}
                  maxLength={500}
                  placeholder={`Reason for pausing ${agent.name}, for example incident review`}
                  onChange={(e) => setPauseReason(e.target.value)}
                />
                <Button size="sm" type="submit" pending={busy === 'pause'} disabled={pauseReason.trim().length < 3}>
                  Pause {agent.name}
                </Button>
              </form>
            ) : null}
          </div>
        )
      case 'registered_model': {
        const extra = data!.allowed_models.filter((m) => m.asset_id === agentId)
        return (
          <div className={styles.detail}>
            {agent ? (
              <>
                <ul className={styles.list}>
                  <li>
                    <span className={styles.value}>
                      {agent.model_name ? prettyModel('anthropic', agent.model_name) : 'No model in the registry entry'}
                    </span>
                    <span className={styles.listMeta}>Registered model</span>
                  </li>
                  {extra.map((m) => (
                    <li key={m.id}>
                      <span className={styles.value}>{prettyModel('anthropic', m.model_id)}</span>
                      <span className={styles.listMeta}>Extra model allowed</span>
                      {canManage ? (
                        <button
                          type="button"
                          className={styles.textBtn}
                          disabled={busy === `disallow:${m.id}`}
                          onClick={() => void run(def.key, `disallow:${m.id}`, () => call('disallow_model', { id: m.id }))}
                        >
                          Remove
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {!agent.model_name ? (
                  <p className={styles.note}>
                    Agents with no registered model and no extra models are not checked. Set the model on the{' '}
                    <Link to={`/registry/${agent.id}`} className={styles.link}>
                      registry entry
                    </Link>
                    .
                  </p>
                ) : null}
                {canManage ? (
                  <form
                    className={styles.inline}
                    onSubmit={(e) => {
                      e.preventDefault()
                      void run(def.key, 'allow', () => call('allow_model', { asset_id: agent.id, model: allowInput })).then(
                        (ok) => ok && setAllowInput(''),
                      )
                    }}
                  >
                    <input
                      className={styles.input}
                      value={allowInput}
                      placeholder="Model ID, for example claude-sonnet-4-5"
                      onChange={(e) => setAllowInput(e.target.value)}
                    />
                    <Button size="sm" variant="ghost" type="submit" pending={busy === 'allow'} disabled={!allowInput.trim()}>
                      Allow for {agent.name}
                    </Button>
                  </form>
                ) : null}
              </>
            ) : (
              <p className={styles.note}>Pick an agent at the top to see its models.</p>
            )}
          </div>
        )
      }
      case 'blocked_models':
        return (
          <div className={styles.detail}>
            {data!.blocked_models.length ? (
              <ul className={styles.list}>
                {data!.blocked_models.map((m) => (
                  <li key={m.id}>
                    <span className={styles.value}>{prettyModel('anthropic', m.model_id)}</span>
                    <span className={styles.listMeta}>{m.model_id}</span>
                    {canManage ? (
                      <button
                        type="button"
                        className={styles.textBtn}
                        disabled={busy === `unblock:${m.id}`}
                        onClick={() => void run(def.key, `unblock:${m.id}`, () => call('unblock_model', { id: m.id }))}
                      >
                        Remove
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.note}>No models are on the blocked list.</p>
            )}
            {canManage ? (
              <form
                className={styles.inline}
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(def.key, 'block', () => call('block_model', { model: blockInput })).then((ok) => ok && setBlockInput(''))
                }}
              >
                <input
                  className={styles.input}
                  value={blockInput}
                  placeholder="Model ID, for example claude-opus-4-1"
                  onChange={(e) => setBlockInput(e.target.value)}
                />
                <Button size="sm" variant="ghost" type="submit" pending={busy === 'block'} disabled={!blockInput.trim()}>
                  Add to list
                </Button>
              </form>
            ) : null}
            <p className={styles.note}>Versions and regions count as the same model: blocking Claude Opus 4.1 covers every dated release and Bedrock region.</p>
          </div>
        )
      case 'custom_rules':
        return (
          <div className={styles.detail}>
            {data!.custom_rules.length ? (
              <ul className={styles.list}>
                {data!.custom_rules.map((r) => (
                  <li key={r.id}>
                    <span className={styles.value}>{r.label}</span>
                    <span className={styles.listMeta}>
                      {r.match_type === 'pattern' ? 'Pattern' : 'Phrase'} <code className={styles.code}>{r.pattern}</code>
                    </span>
                    {canManage ? (
                      <button
                        type="button"
                        className={styles.textBtn}
                        disabled={busy === `rule:${r.id}`}
                        onClick={() => void run(def.key, `rule:${r.id}`, () => call('remove_rule', { id: r.id }))}
                      >
                        Remove
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.note}>No rules yet.</p>
            )}
            {canManage ? (
              <form
                className={styles.ruleForm}
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(def.key, 'rule', () =>
                    call('add_rule', { label: ruleLabel, match_type: ruleType, pattern: rulePattern }),
                  ).then((ok) => {
                    if (!ok) return
                    setRuleLabel('')
                    setRulePattern('')
                  })
                }}
              >
                <input
                  className={styles.input}
                  value={ruleLabel}
                  maxLength={80}
                  placeholder="Name, for example client account numbers"
                  onChange={(e) => setRuleLabel(e.target.value)}
                />
                <SelectMenu
                  className={styles.ruleType}
                  value={ruleType}
                  options={RULE_TYPES}
                  aria-label="Match type"
                  onChange={(v) => setRuleType(v === 'pattern' ? 'pattern' : 'phrase')}
                />
                <input
                  className={styles.input}
                  value={rulePattern}
                  maxLength={200}
                  placeholder={ruleType === 'pattern' ? 'ACC-[0-9]{6}' : 'Project Falcon'}
                  onChange={(e) => setRulePattern(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  type="submit"
                  pending={busy === 'rule'}
                  disabled={ruleLabel.trim().length < 2 || rulePattern.trim().length < 2}
                >
                  Add rule
                </Button>
              </form>
            ) : null}
            {canManage ? (
              <label className={styles.field}>
                Text to test against your rules
                <input
                  className={styles.input}
                  value={sample}
                  maxLength={500}
                  placeholder="Leave empty to test with your first phrase"
                  onChange={(e) => setSample(e.target.value)}
                />
              </label>
            ) : null}
          </div>
        )
      case 'region_lock': {
        const row = state.get('region_lock')
        const toggleRegion = (id: string) =>
          setAllowedRegions((prev) => (prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]))
        return (
          <div className={styles.detail}>
            {canManage ? (
              <form
                className={styles.formStack}
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(def.key, 'set:region_lock', () =>
                    call('set', {
                      key: 'region_lock',
                      mode: row?.mode && row.mode !== 'off' ? row.mode : 'block',
                      config: currentRegionConfig(),
                    }),
                  )
                }}
              >
                <ul className={styles.list}>
                  <li>
                    <label className={styles.value}>
                      <input
                        type="checkbox"
                        checked={allowDirectAnthropic}
                        onChange={(e) => setAllowDirectAnthropic(e.target.checked)}
                      />{' '}
                      Allow Anthropic direct API (US)
                    </label>
                  </li>
                  {BEDROCK_REGIONS.map((r) => (
                    <li key={r.id}>
                      <label className={styles.value}>
                        <input
                          type="checkbox"
                          checked={allowedRegions.includes(r.id)}
                          onChange={() => toggleRegion(r.id)}
                        />{' '}
                        {r.label}
                      </label>
                    </li>
                  ))}
                </ul>
                <div className={styles.inline}>
                  <Button
                    size="sm"
                    variant={isRegionDirty() ? 'primary' : 'ghost'}
                    type="button"
                    pending={busy === 'set:region_lock'}
                    disabled={!allowDirectAnthropic && allowedRegions.length === 0}
                    onClick={() =>
                      void run(def.key, 'set:region_lock', () =>
                        call('set', {
                          key: 'region_lock',
                          mode: row?.mode || 'off',
                          config: currentRegionConfig(),
                        }),
                      )
                    }
                  >
                    Save regions
                  </Button>
                  {row?.mode === 'off' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      type="submit"
                      pending={busy === 'set:region_lock'}
                      disabled={!allowDirectAnthropic && allowedRegions.length === 0}
                    >
                      Save and switch on (Block)
                    </Button>
                  ) : null}
                  {isRegionDirty() ? <span className={styles.listMeta}>Unsaved changes</span> : null}
                </div>
              </form>
            ) : null}
            <p className={styles.note}>
              Requests targeting an unapproved provider infrastructure or AWS Bedrock region are flagged or refused before
              leaving RegAnchor.
            </p>
          </div>
        )
      }
      case 'tool_governance': {
        const row = state.get('tool_governance')
        return (
          <div className={styles.detail}>
            {canManage ? (
              <form
                className={styles.formStack}
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(def.key, 'set:tool_governance', () =>
                    call('set', {
                      key: 'tool_governance',
                      mode: row?.mode && row.mode !== 'off' ? row.mode : 'block',
                      config: currentToolConfig(),
                    }),
                  )
                }}
              >
                <label className={styles.field}>
                  Allowed tools or MCP servers (comma-separated, leave blank to allow any non-blocked tool)
                  <input
                    className={styles.input}
                    value={allowedToolsText}
                    placeholder="e.g. search_docs, get_weather, mcp:jira-read"
                    onChange={(e) => setAllowedToolsText(e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  Blocked tools or MCP servers (comma-separated)
                  <input
                    className={styles.input}
                    value={blockedToolsText}
                    placeholder="e.g. bash, execute_sql, write_plc, mcp:erp-admin"
                    onChange={(e) => setBlockedToolsText(e.target.value)}
                  />
                </label>
                <ul className={styles.list}>
                  <li>
                    <label className={styles.value}>
                      <input
                        type="checkbox"
                        checked={blockDestructiveTools}
                        onChange={(e) => setBlockDestructiveTools(e.target.checked)}
                      />{' '}
                      Flag or block built-in shell, code-execution and destructive write tool names
                    </label>
                  </li>
                  <li>
                    <label className={styles.value}>
                      <input
                        type="checkbox"
                        checked={blockToolPoisoning}
                        onChange={(e) => setBlockToolPoisoning(e.target.checked)}
                      />{' '}
                      Flag or block tool-description poisoning (hidden Unicode or override instructions)
                    </label>
                  </li>
                </ul>
                <div className={styles.inline}>
                  <Button
                    size="sm"
                    variant={isToolDirty() ? 'primary' : 'ghost'}
                    type="button"
                    pending={busy === 'set:tool_governance'}
                    onClick={() =>
                      void run(def.key, 'set:tool_governance', () =>
                        call('set', {
                          key: 'tool_governance',
                          mode: row?.mode || 'off',
                          config: currentToolConfig(),
                        }),
                      )
                    }
                  >
                    Save tool rules
                  </Button>
                  {row?.mode === 'off' ? (
                    <Button size="sm" variant="ghost" type="submit" pending={busy === 'set:tool_governance'}>
                      Save and switch on (Block)
                    </Button>
                  ) : null}
                  {isToolDirty() ? <span className={styles.listMeta}>Unsaved changes</span> : null}
                </div>
              </form>
            ) : null}
            <p className={styles.note}>
              Inspects tools and MCP servers offered on each request before it reaches the provider. The Test button sends
              a synthetic shell tool (bash) to verify enforcement.
            </p>
          </div>
        )
      }
      case 'rate_limit': {
        const row = state.get('rate_limit')
        const digitsOnly = (s: string) => s.replace(/[^0-9]/g, '')
        return (
          <div className={styles.detail}>
            {canManage ? (
              <form
                className={styles.ruleForm}
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(def.key, 'set:rate_limit', () =>
                    call('set', {
                      key: 'rate_limit',
                      mode: row?.mode && row.mode !== 'off' ? row.mode : 'block',
                      config: currentRateConfig(),
                    }),
                  )
                }}
              >
                <input
                  className={`${styles.input} ${styles.numInput}`}
                  value={rateLimit}
                  inputMode="numeric"
                  placeholder="Org reqs"
                  aria-label="Organisation requests allowed"
                  onChange={(e) => setRateLimit(digitsOnly(e.target.value))}
                />
                <input
                  className={`${styles.input} ${styles.numInput}`}
                  value={rateAgentLimit}
                  inputMode="numeric"
                  placeholder="Per-agent reqs"
                  aria-label="Per-agent requests allowed"
                  onChange={(e) => setRateAgentLimit(digitsOnly(e.target.value))}
                />
                <input
                  className={`${styles.input} ${styles.numInput}`}
                  value={rateTokenLimit}
                  inputMode="numeric"
                  placeholder="Org tokens"
                  aria-label="Organisation tokens allowed"
                  onChange={(e) => setRateTokenLimit(digitsOnly(e.target.value))}
                />
                <input
                  className={`${styles.input} ${styles.numInput}`}
                  value={rateAgentTokenLimit}
                  inputMode="numeric"
                  placeholder="Per-agent tokens"
                  aria-label="Per-agent tokens allowed"
                  onChange={(e) => setRateAgentTokenLimit(digitsOnly(e.target.value))}
                />
                <SelectMenu className={styles.window} value={rateWindow} options={RATE_WINDOWS} aria-label="Window" onChange={setRateWindow} />
                <Button
                  size="sm"
                  variant={isRateDirty() ? 'primary' : 'ghost'}
                  type="button"
                  pending={busy === 'set:rate_limit'}
                  disabled={!Number(rateLimit) && !Number(rateAgentLimit) && !Number(rateTokenLimit) && !Number(rateAgentTokenLimit)}
                  onClick={() =>
                    void run(def.key, 'set:rate_limit', () =>
                      call('set', {
                        key: 'rate_limit',
                        mode: row?.mode || 'off',
                        config: currentRateConfig(),
                      }),
                    )
                  }
                >
                  Save limits
                </Button>
                {row?.mode === 'off' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    type="submit"
                    pending={busy === 'set:rate_limit'}
                    disabled={!Number(rateLimit) && !Number(rateAgentLimit) && !Number(rateTokenLimit) && !Number(rateAgentTokenLimit)}
                  >
                    Save and switch on (Block)
                  </Button>
                ) : null}
                {isRateDirty() ? <span className={styles.listMeta}>Unsaved changes</span> : null}
              </form>
            ) : null}
            <p className={styles.note}>
              Enforced natively by RegAnchor over a sliding window (excluding guardrail tests). Leave any limit blank to
              skip that cap.
            </p>
          </div>
        )
      }
      default:
        return null
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.top}>
        <div className={styles.topText}>
          <span className={styles.topTitle}>
            {inForce ? `${fmtCount(inForce)} guardrails in force` : 'No guardrails in force'}
          </span>
          <span className={styles.note}>
            Tests send a real one-token request through the gateway as the agent you pick. They are labelled as tests and
            left out of spend, counts and reports.
          </span>
        </div>
        {agentOptions.length ? (
          <label className={styles.picker}>
            <span className={styles.pickerLabel}>Test as</span>
            <SelectMenu className={styles.agent} value={agentId} options={agentOptions} aria-label="Agent for tests" onChange={setAgentId} />
          </label>
        ) : null}
      </div>

      {error ? <Notice tone="risk">{error}</Notice> : null}
      {!cloudflareReady ? (
        <Notice tone="warn">
          Optional Cloudflare AI Gateway checks are not set up for this workspace yet, so the Cloudflare AI-classifier
          and harmful content settings below cannot be changed. All RegAnchor gateway guardrails still work.
        </Notice>
      ) : null}
      {!data.setup.tests ? <Notice tone="quiet">Guardrail tests are not set up for this workspace yet.</Notice> : null}
      {!data.agents.length ? (
        <Notice tone="quiet">
          Add an Anthropic or Amazon Bedrock agent to the{' '}
          <Link to="/registry" className={styles.link}>
            registry
          </Link>{' '}
          and connect it to the gateway to run tests.
        </Notice>
      ) : null}

      <section id="guardrails-presets" className={styles.presets} aria-label="Industry presets">
        <header className={styles.groupHead}>
          <h3 className={styles.groupTitle}>Industry presets</h3>
          <p className={styles.note}>
            Apply a recommended RegAnchor-native baseline for your sector. All presets stay on Direct to provider and leave your pauses, budgets and custom rules unchanged.
          </p>
        </header>
        <div className={styles.presetGrid}>
          {INDUSTRY_PRESETS.map((preset) => {
            const active = selectedPresetId === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                className={active ? `${styles.presetCard} ${styles.presetCardActive}` : styles.presetCard}
                aria-expanded={active}
                onClick={() => {
                  setPresetNotice('')
                  setSelectedPresetId(active ? null : preset.id)
                }}
              >
                <span className={styles.presetName}>{preset.label}</span>
                <span className={styles.presetMeta}>{preset.frameworks}</span>
              </button>
            )
          })}
        </div>
        {presetNotice ? <Notice tone="quiet">{presetNotice}</Notice> : null}
        {rowError._preset ? <Notice tone="risk">{rowError._preset}</Notice> : null}
        {(() => {
          const preset = INDUSTRY_PRESETS.find((p) => p.id === selectedPresetId)
          if (!preset) return null
          return (
            <div className={styles.presetPreview}>
              <div className={styles.presetPreviewHead}>
                <div>
                  <span className={styles.presetName}>{preset.label}</span>
                  <p className={styles.note}>{preset.summary}</p>
                </div>
                <div className={styles.presetActions}>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedPresetId(null)}>
                    Cancel
                  </Button>
                  {canManage ? (
                    <Button
                      variant="primary"
                      size="sm"
                      pending={busy === `preset:${preset.id}`}
                      onClick={() =>
                        void run('_preset', `preset:${preset.id}`, async () => {
                          await call('apply_preset', { preset_id: preset.id })
                          onRouteChanged?.()
                          setSelectedPresetId(null)
                          setPresetNotice(`Applied the ${preset.label} preset (${preset.rules.length} native guardrails updated). You can adjust any row below.`)
                        })
                      }
                    >
                      Apply preset
                    </Button>
                  ) : null}
                </div>
              </div>
              <ul className={styles.presetList}>
                {preset.rules.map((r) => (
                  <li key={r.key} className={styles.presetRule}>
                    <span className={styles.value}>{guardrailLabel(r.key)}</span>
                    <span className={styles.presetRuleRight}>
                      {r.note ? <span className={styles.listMeta}>{r.note}</span> : null}
                      <StatusLabel tone={r.mode === 'block' ? 'risk' : r.mode === 'redact' || r.mode === 'flag' ? 'warn' : 'neutral'}>
                        {MODE_LABEL[r.mode]}
                      </StatusLabel>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )
        })()}
      </section>

      {GUARDRAIL_GROUPS.map((group) => {
        const defs = GUARDRAILS.filter((g) => g.group === group.id)
        const activeCloudflare =
          group.id === 'cloudflare'
            ? GUARDRAILS.filter((g) => g.enforcedBy === 'cloudflare' && (state.get(g.key)?.mode || 'off') !== 'off').length
            : 0
        return (
          <section key={group.id} id={`guardrails-${group.id}`} className={styles.group}>
            <header className={styles.groupHead}>
              <h3 className={styles.groupTitle}>{group.label}</h3>
              <p className={styles.note}>{group.line}</p>
            </header>
            {group.id === 'cloudflare' && data.gateway.routed && activeCloudflare === 0 && canManage ? (
              <Notice tone="quiet">
                No Cloudflare checks are active, but requests are still routed through Cloudflare AI Gateway.{' '}
                <Button
                  variant="ghost"
                  size="sm"
                  pending={busy === 'route:direct'}
                  onClick={() =>
                    void run('_route', 'route:direct', async () => {
                      await call('set_route', { route: 'direct' })
                      onRouteChanged?.()
                    })
                  }
                >
                  Return to Direct to provider
                </Button>
                {rowError._route ? ` ${rowError._route}` : ''}
              </Notice>
            ) : null}
            <div className={styles.table} role="table" aria-label={group.label}>
              <div className={styles.head} role="row">
                <span role="columnheader">Guardrail</span>
                <span role="columnheader">Setting</span>
                <span role="columnheader">Last {GUARDRAIL_COUNT_DAYS} days</span>
                <span role="columnheader">Test</span>
              </div>
              {defs.map((def) => {
                const row = state.get(def.key)
                const expandable = EXPANDABLE.has(def.key)
                const isOpen = open.has(def.key)
                return (
                  <div key={def.key} className={styles.item} role="rowgroup">
                    <div className={styles.row} role="row">
                      <div className={styles.main} role="cell">
                        <span className={styles.name}>
                          {def.label}
                          {def.code ? <span className={styles.codeTag}>{def.code}</span> : null}
                        </span>
                        <span className={styles.line}>{def.line}</span>
                        <span className={styles.facts}>
                          Enforced by {enforcedByLabel(def)}
                          {evidenceLabel(def) ? ` · Evidence for ${evidenceLabel(def)}` : ''}
                          {row?.inherited ? ' · Flagged on the shared gateway' : ''}
                        </span>
                        {expandable ? (
                          <button
                            type="button"
                            className={styles.textBtn}
                            aria-expanded={isOpen}
                            onClick={() => toggle(def.key)}
                          >
                            {isOpen ? 'Hide' : detailLabel(def, row)}
                          </button>
                        ) : null}
                      </div>
                      <div role="cell">{OWN_CONTROLS.has(def.key) ? controls(def) : controls(def, row)}</div>
                      <div role="cell">{count(def)}</div>
                      <div role="cell">{testCell(def)}</div>
                    </div>
                    {rowError[def.key] ? (
                      <div className={styles.sub}>
                        <Notice tone="risk">{rowError[def.key]}</Notice>
                      </div>
                    ) : null}
                    {isOpen ? <div className={styles.sub}>{detail(def)}</div> : null}
                    {tests[def.key] && !tests[def.key].running ? <div className={styles.sub}>{testResult(def)}</div> : null}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      <section id="guardrails-limits" className={styles.group}>
        <header className={styles.groupHead}>
          <h3 className={styles.groupTitle}>Limits</h3>
        </header>
        <ul className={styles.limits}>
          <li>Guardrails apply to requests through the RegAnchor gateway. Calls made directly to a provider are not checked.</li>
          <li>
            RegAnchor guardrails apply as soon as you save, with no third-party routing. Native DLP and secrets checks
            redact or block prompts before they leave for the provider, and redact or block non-streamed responses.
            Streamed responses are scanned on completion and flagged without delaying tokens.
          </li>
          <li>
            Deterministic DLP covers validated formats (Luhn cards, IBAN mod-97, UK NI, NHS mod-11, SSN, contact details
            and known secret formats). Unstructured free-text names or obfuscated strings are not caught by deterministic
            patterns alone.
          </li>
          <li>
            Native prompt injection catches known override signatures, hidden Unicode smuggling, role-delimiter spoofing
            and verbatim system-prompt leaks on non-streamed responses. Novel paraphrased jailbreaks require an AI
            classifier such as the optional Cloudflare Prompt Guard 2 check.
          </li>
          <li>
            Tool and MCP governance inspects tools and MCP servers declared in the request payload; local tool execution
            outside the gateway is not intercepted. Rate and token limits count requests recorded by the gateway
            (excluding guardrail tests) over the configured sliding window.
          </li>
          <li>
            Cloudflare checks take up to about a minute to propagate, add about half a second per request, and are judged
            by probabilistic safety models (Llama Guard 3 and Prompt Guard 2). Switching all Cloudflare checks off returns
            traffic to Direct to provider.
          </li>
          <li>
            {settings?.fail_mode === 'closed'
              ? 'If Cloudflare is unavailable, requests are refused, so Cloudflare guardrails are never skipped.'
              : 'If Cloudflare is unavailable, requests are sent direct to the provider and recorded as such. Cloudflare guardrails do not apply to those requests; RegAnchor guardrails still do.'}
          </li>
          <li>Raw sensitive values are never stored by these checks. Only the rule version, entity type, count and action are recorded.</li>
        </ul>
      </section>
    </div>
  )
}
