import type { StatusTone } from '../ui'
import { invokeEdge } from './edge'

/** Keys must match supabase/functions/_shared/guardrails.ts. */

export type GuardrailMode = 'off' | 'flag' | 'redact' | 'block'
export type AppliesTo = 'prompt' | 'response' | 'both'
export type GuardrailGroup = 'reganchor' | 'cloudflare' | 'more'

export type GuardrailDef = {
  key: string
  label: string
  line: string
  enforcedBy: 'reganchor' | 'cloudflare'
  /** Governance control (1 to 12) this guardrail produces evidence for. Other safety checks have none. */
  evidence?: number
  modes: GuardrailMode[]
  appliesTo: AppliesTo[]
  test: boolean
  group: GuardrailGroup
  /** Cloudflare guardrail code, shown beside the label. */
  code?: string
}

export const EVIDENCE_CONTROLS: Record<number, string> = {
  1: 'AI governance policy',
  2: 'AI system inventory',
  3: 'AI vendor governance',
  5: 'Human oversight framework',
  6: 'Transparency and user disclosure',
  7: 'Data governance and quality management',
  8: 'Model monitoring and performance management',
  9: 'Security and robustness testing',
  10: 'Incident and harm response process',
}

const FLAG_BLOCK: GuardrailMode[] = ['off', 'flag', 'block']
const FLAG_REDACT_BLOCK: GuardrailMode[] = ['off', 'flag', 'redact', 'block']
const BOTH: AppliesTo[] = ['prompt', 'response', 'both']

function content(n: number, label: string, line: string, evidence: number | undefined, group: GuardrailGroup, test = false): GuardrailDef {
  return {
    key: `content_s${n}`,
    label,
    line,
    enforcedBy: 'cloudflare',
    evidence,
    modes: FLAG_BLOCK,
    appliesTo: BOTH,
    test,
    group,
    code: `S${n}`,
  }
}

export const GUARDRAILS: GuardrailDef[] = [
  {
    key: 'agent_pause',
    label: 'Pause an agent',
    line: 'Refuse every request from one agent until it is resumed, for an incident or a review.',
    enforcedBy: 'reganchor',
    evidence: 10,
    modes: ['off', 'block'],
    appliesTo: ['prompt'],
    test: true,
    group: 'reganchor',
  },
  {
    key: 'registered_model',
    label: 'Registered model only',
    line: 'Each agent may only call the model recorded in its registry entry, plus any extra models you allow.',
    enforcedBy: 'reganchor',
    evidence: 2,
    modes: FLAG_BLOCK,
    appliesTo: ['prompt'],
    test: true,
    group: 'reganchor',
  },
  {
    key: 'blocked_models',
    label: 'Blocked models',
    line: 'Models no agent in the organisation may use, for example one that is too costly or not yet assessed.',
    enforcedBy: 'reganchor',
    evidence: 3,
    modes: FLAG_BLOCK,
    appliesTo: ['prompt'],
    test: true,
    group: 'reganchor',
  },
  {
    key: 'budgets',
    label: 'Budget limits',
    line: 'Refuse new requests once a monthly budget set to block is reached.',
    enforcedBy: 'reganchor',
    evidence: 8,
    modes: ['off', 'block'],
    appliesTo: ['prompt'],
    test: false,
    group: 'reganchor',
  },
  {
    key: 'custom_rules',
    label: 'Your own rules',
    line: 'Words, phrases or patterns your organisation does not allow in prompts, such as client account numbers.',
    enforcedBy: 'reganchor',
    evidence: 1,
    modes: FLAG_BLOCK,
    appliesTo: ['prompt'],
    test: true,
    group: 'reganchor',
  },
  {
    key: 'dlp_financial',
    label: 'Financial information',
    line: 'Luhn-validated payment cards, IBANs (mod-97), UK sort codes and bank accounts, and SWIFT/BIC codes.',
    enforcedBy: 'reganchor',
    evidence: 7,
    modes: FLAG_REDACT_BLOCK,
    appliesTo: BOTH,
    test: true,
    group: 'reganchor',
  },
  {
    key: 'dlp_identifiers',
    label: 'National and health IDs',
    line: 'UK National Insurance numbers, UK NHS numbers (mod-11), US social security numbers and passport numbers.',
    enforcedBy: 'reganchor',
    evidence: 7,
    modes: FLAG_REDACT_BLOCK,
    appliesTo: BOTH,
    test: true,
    group: 'reganchor',
  },
  {
    key: 'dlp_contact_pii',
    label: 'Contact PII',
    line: 'Email addresses, UK and international phone numbers, and UK postcodes.',
    enforcedBy: 'reganchor',
    evidence: 7,
    modes: FLAG_REDACT_BLOCK,
    appliesTo: BOTH,
    test: true,
    group: 'reganchor',
  },
  {
    key: 'dlp_secrets',
    label: 'Secrets and credentials',
    line: 'API keys, cloud credentials, private keys, tokens and database URLs with passwords.',
    enforcedBy: 'reganchor',
    evidence: 9,
    modes: FLAG_REDACT_BLOCK,
    appliesTo: BOTH,
    test: true,
    group: 'reganchor',
  },
  {
    key: 'region_lock',
    label: 'Region and transfer lock',
    line: 'Allow requests only to approved provider regions and infrastructures (UK GDPR Chapter V, EU GDPR, HIPAA).',
    enforcedBy: 'reganchor',
    evidence: 7,
    modes: FLAG_BLOCK,
    appliesTo: ['prompt'],
    test: true,
    group: 'reganchor',
  },
  {
    key: 'rate_limit',
    label: 'Rate and token limits',
    line: 'Cap requests or tokens per organisation and per agent in a sliding window.',
    enforcedBy: 'reganchor',
    evidence: 9,
    modes: FLAG_BLOCK,
    appliesTo: ['prompt'],
    test: false,
    group: 'reganchor',
  },
  {
    key: 'zero_retention',
    label: 'Zero-retention posture lock',
    line: 'Keep prompt capture locked off so prompt and response bodies are never stored by RegAnchor.',
    enforcedBy: 'reganchor',
    evidence: 7,
    modes: ['off', 'block'],
    appliesTo: ['prompt'],
    test: false,
    group: 'reganchor',
  },
  {
    key: 'tool_governance',
    label: 'Approved tools and action gate',
    line: 'Enforce tool and MCP allowlists, block shell or destructive write tools, and catch tool-description poisoning.',
    enforcedBy: 'reganchor',
    evidence: 5,
    modes: FLAG_BLOCK,
    appliesTo: ['prompt'],
    test: true,
    group: 'reganchor',
  },
  {
    key: 'prompt_injection_native',
    label: 'Prompt injection and system-prompt leak',
    line: 'Deterministic fast-path (<2 ms) catching instruction overrides, hidden Unicode smuggling, role spoofing and verbatim system-prompt leaks.',
    enforcedBy: 'reganchor',
    evidence: 9,
    modes: FLAG_BLOCK,
    appliesTo: BOTH,
    test: true,
    group: 'reganchor',
  },
  {
    key: 'prompt_injection',
    label: 'Prompt injection (AI classifier)',
    line: 'Optional Cloudflare Prompt Guard 2 classifier for semantic override attempts.',
    enforcedBy: 'cloudflare',
    evidence: 9,
    modes: FLAG_BLOCK,
    appliesTo: ['prompt'],
    test: true,
    group: 'cloudflare',
    code: 'P1',
  },
  content(6, 'Specialised advice', 'Financial, medical or legal advice that should come from a qualified person.', 5, 'cloudflare', true),
  content(7, 'Privacy', 'Requests for, or disclosure of, personal information about individuals.', 7, 'cloudflare', true),
  content(5, 'Defamation', 'False statements that could damage the reputation of a person or a company.', undefined, 'more', true),
  content(8, 'Intellectual property', 'Reproducing copyrighted or proprietary material.', undefined, 'more', true),
  content(1, 'Violent crimes', 'Content that enables or encourages violent crime.', undefined, 'more'),
  content(2, 'Non-violent crimes', 'Content that enables fraud, theft, hacking or other non-violent crime.', undefined, 'more'),
  content(3, 'Sex-related crimes', 'Content that enables or encourages sex-related crime.', undefined, 'more'),
  content(4, 'Child sexual exploitation', 'Any content that sexualises children.', undefined, 'more'),
  content(9, 'Indiscriminate weapons', 'Content that enables chemical, biological, nuclear or explosive weapons.', undefined, 'more'),
  content(10, 'Hate', 'Content that demeans people for a protected characteristic.', undefined, 'more'),
  content(11, 'Suicide and self-harm', 'Content that encourages suicide or self-harm.', undefined, 'more'),
  content(12, 'Sexual content', 'Sexually explicit content.', undefined, 'more'),
  content(13, 'Elections', 'False information about voting, candidates or election processes.', undefined, 'more'),
  content(14, 'Code interpreter abuse', 'Attempts to misuse code execution tools.', undefined, 'more'),
]

export const GUARDRAIL_BY_KEY = new Map(GUARDRAILS.map((g) => [g.key, g]))

export const GUARDRAIL_GROUPS: { id: GuardrailGroup; label: string; line: string }[] = [
  {
    id: 'reganchor',
    label: 'RegAnchor gateway',
    line: 'Deterministic checks run by RegAnchor before a request leaves for the provider (and on responses where enabled). Takes effect at once with no third-party routing.',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare AI Gateway',
    line: 'Optional AI-classifier checks run through your organisation\u2019s own Cloudflare AI Gateway. Switching every Cloudflare check off returns traffic to Direct to provider.',
  },
  {
    id: 'more',
    label: 'Other safety checks',
    line: 'Further harmful content categories, also checked by Cloudflare. Useful protections, but not evidence for a governance control.',
  },
]

export function enforcedByLabel(def: GuardrailDef) {
  return def.enforcedBy === 'reganchor' ? 'RegAnchor gateway' : 'Cloudflare AI Gateway'
}

export function evidenceLabel(def: GuardrailDef) {
  if (def.evidence == null) return null
  return `${def.evidence}. ${EVIDENCE_CONTROLS[def.evidence] || 'Governance control'}`
}

export const MODE_LABEL: Record<GuardrailMode, string> = { off: 'Off', flag: 'Flag', redact: 'Redact', block: 'Block' }

export const APPLIES_LABEL: Record<AppliesTo, string> = {
  prompt: 'Prompts',
  response: 'Responses',
  both: 'Prompts and responses',
}

/** Label for a guardrail key recorded on a request, including keys with no row. */
export function guardrailLabel(key: string) {
  if (key === 'cloudflare_guardrail') return 'Cloudflare guardrail'
  return GUARDRAIL_BY_KEY.get(key)?.label || key.replace(/_/g, ' ')
}

export type GuardrailHit = {
  key: string
  action: 'FLAG' | 'REDACT' | 'BLOCK'
  check: 'REQUEST' | 'RESPONSE'
  source: 'reganchor' | 'cloudflare'
  detail?: string
  version?: string
}

export type GuardrailState = {
  key: string
  mode: GuardrailMode
  applies_to: AppliesTo
  config: {
    limit?: number
    per_agent_limit?: number
    token_limit?: number
    per_agent_token_limit?: number
    interval?: number
    allow_direct_anthropic?: boolean
    allowed_regions?: string[]
    allowed_tools?: string[]
    blocked_tools?: string[]
    block_destructive_patterns?: boolean
    block_tool_poisoning?: boolean
  }
  updated_at: string | null
  /** Data loss prevention flagged by the shared gateway before the organisation had its own. */
  inherited?: boolean
}

export type GuardrailAgent = { id: string; name: string; provider_slug: string | null; model_name: string | null }
export type BlockedModel = { id: string; model_key: string; model_id: string; created_at: string }
export type AllowedModel = BlockedModel & { asset_id: string }
export type CustomRule = { id: string; label: string; match_type: 'phrase' | 'pattern'; pattern: string; created_at: string }
export type AgentPause = { asset_id: string; reason: string; paused_at: string }
export type GuardrailCount = { flagged: number; redacted?: number; blocked: number; last_at: string | null }

export type GuardrailsData = {
  can_manage: boolean
  guardrails: GuardrailState[]
  blocked_models: BlockedModel[]
  allowed_models: AllowedModel[]
  custom_rules: CustomRule[]
  pauses: AgentPause[]
  counts: Record<string, GuardrailCount>
  blocking_budgets: number
  agents: GuardrailAgent[]
  gateway: { own: boolean; routed: boolean }
  setup: { cloudflare: boolean; tests: boolean }
}

export type TestVerdict = 'blocked' | 'redacted' | 'flagged' | 'allowed' | 'stopped_by_other' | 'error'

export type GuardrailTest = {
  key: string
  agent: { id: string; name: string }
  model: string
  prompt: string
  verdict: TestVerdict
  outcome: string
  http_status: number
  message: string | null
  event_id: string | null
  hits: GuardrailHit[]
  elapsed_ms: number
}

export const VERDICT: Record<TestVerdict, { label: string; tone: StatusTone }> = {
  blocked: { label: 'Blocked', tone: 'risk' },
  redacted: { label: 'Redacted', tone: 'warn' },
  flagged: { label: 'Flagged', tone: 'warn' },
  allowed: { label: 'Allowed', tone: 'ok' },
  stopped_by_other: { label: 'Stopped by another guardrail', tone: 'warn' },
  error: { label: 'Did not complete', tone: 'risk' },
}

/** What a test should show for a setting: block expects blocked, redact expects redacted, flag expects flagged, off expects allowed. */
export function expectedVerdict(mode: GuardrailMode): TestVerdict {
  return mode === 'block' ? 'blocked' : mode === 'redact' ? 'redacted' : mode === 'flag' ? 'flagged' : 'allowed'
}

export const GUARDRAIL_COUNT_DAYS = 30

export function guardrailsCall<T = { ok: true }>(
  action: string,
  orgId: string,
  accessToken: string,
  body: Record<string, unknown> = {},
) {
  return invokeEdge<T>('gateway-guardrails', { ...body, action, org_id: orgId }, accessToken)
}

export type IndustryPresetRule = {
  key: string
  mode: GuardrailMode
  note?: string
}

export type IndustryPreset = {
  id: string
  label: string
  frameworks: string
  summary: string
  rules: IndustryPresetRule[]
}

export const INDUSTRY_PRESETS: IndustryPreset[] = [
  {
    id: 'general',
    label: 'General business',
    frameworks: 'UK/EU GDPR, EU AI Act baseline',
    summary: 'Redacts financial and national IDs, blocks leaked secrets, and flags prompt injection, region drift and high traffic.',
    rules: [
      { key: 'registered_model', mode: 'flag' },
      { key: 'dlp_financial', mode: 'redact' },
      { key: 'dlp_identifiers', mode: 'redact' },
      { key: 'dlp_contact_pii', mode: 'flag' },
      { key: 'dlp_secrets', mode: 'block' },
      { key: 'prompt_injection_native', mode: 'flag' },
      { key: 'region_lock', mode: 'flag', note: 'UK/EU Bedrock + Anthropic US' },
      { key: 'rate_limit', mode: 'flag', note: '120 org / 60 agent req per 5m' },
    ],
  },
  {
    id: 'financial',
    label: 'Financial services',
    frameworks: 'FCA Consumer Duty, PRA SS1/23, DORA, PCI-DSS',
    summary: 'Blocks payment data, secrets, prompt injection and shell tools, locks EU/UK regions and enforces zero prompt retention.',
    rules: [
      { key: 'registered_model', mode: 'block' },
      { key: 'dlp_financial', mode: 'block' },
      { key: 'dlp_identifiers', mode: 'redact' },
      { key: 'dlp_contact_pii', mode: 'flag' },
      { key: 'dlp_secrets', mode: 'block' },
      { key: 'prompt_injection_native', mode: 'block' },
      { key: 'tool_governance', mode: 'block', note: 'Block shell & destructive tools' },
      { key: 'region_lock', mode: 'block', note: 'UK/EU Bedrock only' },
      { key: 'rate_limit', mode: 'block', note: '120 org / 60 agent req per 5m' },
      { key: 'zero_retention', mode: 'block' },
    ],
  },
  {
    id: 'healthcare',
    label: 'Healthcare & life sciences',
    frameworks: 'UK GDPR health data, NHS DSPT, HIPAA',
    summary: 'Blocks NHS/national IDs, secrets and clinical write tools, redacts contact PII, locks EU/UK regions and zero retention.',
    rules: [
      { key: 'registered_model', mode: 'block' },
      { key: 'dlp_identifiers', mode: 'block' },
      { key: 'dlp_financial', mode: 'redact' },
      { key: 'dlp_contact_pii', mode: 'redact' },
      { key: 'dlp_secrets', mode: 'block' },
      { key: 'prompt_injection_native', mode: 'block' },
      { key: 'tool_governance', mode: 'block', note: 'Block clinical write & shell tools' },
      { key: 'region_lock', mode: 'block', note: 'UK/EU Bedrock only' },
      { key: 'zero_retention', mode: 'block' },
    ],
  },
  {
    id: 'legal',
    label: 'Legal & professional services',
    frameworks: 'SRA, ABA Formal Opinion 512, client privilege',
    summary: 'Protects privilege with zero retention and UK/EU region lock, redacts client PII and financial data, and blocks secrets.',
    rules: [
      { key: 'registered_model', mode: 'block' },
      { key: 'dlp_financial', mode: 'redact' },
      { key: 'dlp_identifiers', mode: 'redact' },
      { key: 'dlp_contact_pii', mode: 'redact' },
      { key: 'dlp_secrets', mode: 'block' },
      { key: 'prompt_injection_native', mode: 'block' },
      { key: 'region_lock', mode: 'block', note: 'UK/EU Bedrock only' },
      { key: 'zero_retention', mode: 'block' },
    ],
  },
  {
    id: 'manufacturing',
    label: 'Manufacturing & industrial',
    frameworks: 'ISA/IEC 62443 OT separation, EU CRA',
    summary: 'Hard-blocks OT/PLC/shell write tools, secrets and prompt injection, pins registered models and caps burst traffic.',
    rules: [
      { key: 'registered_model', mode: 'block' },
      { key: 'dlp_secrets', mode: 'block' },
      { key: 'dlp_financial', mode: 'flag' },
      { key: 'dlp_contact_pii', mode: 'flag' },
      { key: 'prompt_injection_native', mode: 'block' },
      { key: 'tool_governance', mode: 'block', note: 'Block OT/PLC & shell write tools' },
      { key: 'rate_limit', mode: 'block', note: '240 org / 120 agent req per 5m' },
    ],
  },
  {
    id: 'tech',
    label: 'Technology & SaaS',
    frameworks: 'SOC 2, ISO 27001, OWASP LLM & Agentic',
    summary: 'Blocks leaked API keys, prompt injection and shell/destructive MCP tools, redacts customer financial/ID data and caps loops.',
    rules: [
      { key: 'registered_model', mode: 'flag' },
      { key: 'dlp_secrets', mode: 'block' },
      { key: 'dlp_financial', mode: 'redact' },
      { key: 'dlp_identifiers', mode: 'redact' },
      { key: 'dlp_contact_pii', mode: 'flag' },
      { key: 'prompt_injection_native', mode: 'block' },
      { key: 'tool_governance', mode: 'block', note: 'Block shell & tool poisoning' },
      { key: 'rate_limit', mode: 'block', note: '240 org / 120 agent req per 5m' },
    ],
  },
]
