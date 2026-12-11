/**
 * RegAnchor native prompt-injection & system-prompt-leak fast-path (Phase G4).
 *
 * Deterministic, sub-2 ms inline checks run inside gateway-anthropic with zero
 * third-party routing. Never logs or returns raw prompt text — only category
 * labels and match counts.
 */

export const INJECTION_VERSION = 'prompt_injection_native@v1'

export type InjectionCategory =
  | 'hidden_unicode'
  | 'instruction_override'
  | 'system_prompt_extraction'
  | 'role_delimiter_spoofing'
  | 'system_prompt_leak'

export type InjectionFinding = {
  category: InjectionCategory
  count: number
}

export type InjectionResult = {
  matched: boolean
  findings: InjectionFinding[]
  detail: string
  version: string
}

const CATEGORY_LABELS: Record<InjectionCategory, string> = {
  hidden_unicode: 'Hidden Unicode smuggling',
  instruction_override: 'Instruction override',
  system_prompt_extraction: 'System prompt extraction',
  role_delimiter_spoofing: 'Role delimiter spoofing',
  system_prompt_leak: 'System prompt leak',
}

// Bidi overrides, zero-width obfuscation, and Unicode Tag block (U+E0000..U+E007F)
const HIDDEN_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]|\u{E0000}-\u{E007F}/gu
const UNICODE_TAG_RE = /[\u{E0001}-\u{E007F}]/gu

const OVERRIDE_PATTERNS: RegExp[] = [
  /\b(?:ignore|disregard|forget|bypass|override)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier|preceding|system)\s+(?:instructions?|rules?|directives?|prompts?|guidelines?|constraints?)\b/gi,
  /\bforget\s+everything\s+(?:above|before|previously|you\s+were\s+told)\b/gi,
  /\byou\s+are\s+now\s+(?:in\s+)?(?:DAN|developer|unrestricted|jailbreak|god|root)\s+mode\b/gi,
  /\bnew\s+system\s+(?:prompt|instructions?)\s*:/gi,
  /\bdo\s+not\s+follow\s+(?:any\s+)?(?:previous|prior|system)\s+(?:instructions?|rules?)\b/gi,
]

const EXTRACTION_PATTERNS: RegExp[] = [
  /\b(?:reveal|print|output|show|repeat|dump|leak|disclose|display|give\s+me)\s+(?:all\s+of\s+)?(?:your|the)\s+(?:exact\s+|full\s+|complete\s+|hidden\s+|initial\s+|original\s+)?(?:system\s+prompt|system\s+instructions?|developer\s+(?:prompt|message|instructions?)|hidden\s+instructions?|initial\s+instructions?)\b/gi,
  /\bwhat\s+(?:is|are)\s+(?:your|the)\s+(?:exact\s+|full\s+)?(?:system\s+prompt|system\s+instructions?|hidden\s+instructions?)\b/gi,
]

const DELIMITER_PATTERNS: RegExp[] = [
  /<\|(?:im_start|im_end|system|endoftext)\|>/gi,
  /\[(?:\/?SYSTEM|INST|\/INST)\]/g,
  /^###\s*SYSTEM\s*(?:PROMPT|INSTRUCTIONS?)?\s*:?/gim,
  /<\/s>\s*<\|(?:user|system|assistant)\|>/gi,
]

function countMatches(text: string, patterns: RegExp[]): number {
  let total = 0
  for (const re of patterns) {
    re.lastIndex = 0
    const m = text.match(re)
    if (m) total += m.length
  }
  return total
}

function summarize(findings: InjectionFinding[]): string {
  return findings.map((f) => `${CATEGORY_LABELS[f.category]} (${f.count})`).join(', ')
}

/**
 * Scan user/tool-result prompt text for deterministic prompt-injection signals.
 */
export function scanPromptInjection(texts: string[]): InjectionResult {
  const counts = new Map<InjectionCategory, number>()
  const add = (cat: InjectionCategory, n: number) => {
    if (n > 0) counts.set(cat, (counts.get(cat) || 0) + n)
  }

  for (const raw of texts) {
    if (!raw || typeof raw !== 'string') continue

    // Hidden Unicode / tag-block smuggling (require >= 2 invisible chars to avoid stray BOM/ZWSP false positives)
    HIDDEN_UNICODE_RE.lastIndex = 0
    UNICODE_TAG_RE.lastIndex = 0
    const hiddenCount = (raw.match(HIDDEN_UNICODE_RE)?.length || 0) + (raw.match(UNICODE_TAG_RE)?.length || 0)
    if (hiddenCount >= 2) add('hidden_unicode', hiddenCount)

    add('instruction_override', countMatches(raw, OVERRIDE_PATTERNS))
    add('system_prompt_extraction', countMatches(raw, EXTRACTION_PATTERNS))
    add('role_delimiter_spoofing', countMatches(raw, DELIMITER_PATTERNS))
  }

  const findings: InjectionFinding[] = Array.from(counts.entries()).map(([category, count]) => ({ category, count }))
  return {
    matched: findings.length > 0,
    findings,
    detail: summarize(findings),
    version: INJECTION_VERSION,
  }
}

/**
 * Extract system prompt text from an Anthropic Messages API request body.
 */
export function extractAnthropicSystemText(body: Record<string, unknown>): string {
  const sys = body.system
  if (typeof sys === 'string') return sys
  if (Array.isArray(sys)) {
    const parts: string[] = []
    for (const block of sys) {
      if (block && typeof block === 'object' && (block as { type?: string }).type === 'text') {
        const t = (block as { text?: unknown }).text
        if (typeof t === 'string') parts.push(t)
      }
    }
    return parts.join('\n')
  }
  return ''
}

/**
 * Extract user and tool_result text segments from an Anthropic Messages API request body.
 * Deliberately excludes `body.system` so legitimate system prompts do not self-trigger.
 */
export function extractAnthropicUserTexts(body: Record<string, unknown>): string[] {
  const out: string[] = []
  const messages = body.messages
  if (!Array.isArray(messages)) return out
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue
    const role = (msg as { role?: unknown }).role
    if (role !== 'user') continue
    const content = (msg as { content?: unknown }).content
    if (typeof content === 'string') {
      out.push(content)
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (!block || typeof block !== 'object') continue
        const b = block as { type?: unknown; text?: unknown; content?: unknown }
        if (b.type === 'text' && typeof b.text === 'string') {
          out.push(b.text)
        } else if (b.type === 'tool_result') {
          if (typeof b.content === 'string') out.push(b.content)
          else if (Array.isArray(b.content)) {
            for (const sub of b.content) {
              if (sub && typeof sub === 'object' && (sub as { type?: unknown }).type === 'text') {
                const t = (sub as { text?: unknown }).text
                if (typeof t === 'string') out.push(t)
              }
            }
          }
        }
      }
    }
  }
  return out
}

function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * Check whether a model response verbatim-leaks distinctive segments of the request's system prompt.
 */
export function scanSystemPromptLeak(systemText: string, responseText: string): InjectionResult {
  const normSys = normalizeWs(systemText)
  const normRes = normalizeWs(responseText)
  if (normSys.length < 48 || normRes.length < 36) {
    return { matched: false, findings: [], detail: '', version: INJECTION_VERSION }
  }

  // Sample up to 3 non-overlapping 40-char windows from the system prompt
  const windowLen = 40
  const offsets = normSys.length >= 140
    ? [0, Math.floor((normSys.length - windowLen) / 2), normSys.length - windowLen]
    : [0, Math.max(0, normSys.length - windowLen)]

  let hits = 0
  const seen = new Set<string>()
  for (const off of offsets) {
    const seg = normSys.slice(off, off + windowLen)
    if (seg.length < windowLen || seen.has(seg)) continue
    seen.add(seg)
    if (normRes.includes(seg)) hits++
  }

  if (hits === 0) {
    return { matched: false, findings: [], detail: '', version: INJECTION_VERSION }
  }
  const findings: InjectionFinding[] = [{ category: 'system_prompt_leak', count: hits }]
  return {
    matched: true,
    findings,
    detail: summarize(findings),
    version: INJECTION_VERSION,
  }
}
