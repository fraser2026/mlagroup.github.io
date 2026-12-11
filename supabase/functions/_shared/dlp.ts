/**
 * RegAnchor — Native deterministic DLP & secrets scanner + inline redactor.
 *
 * Pure TypeScript, zero external dependencies, sub-10 ms on typical prompts/responses.
 * Every detector is versioned and uses checksum or format validation where applicable so false
 * positives stay low. Matched raw values are NEVER returned in findings or hits.
 */

export type NativeDlpKey = 'dlp_financial' | 'dlp_identifiers' | 'dlp_contact_pii' | 'dlp_secrets'
export type NativeDlpMode = 'flag' | 'redact' | 'block'
export type NativeDlpAppliesTo = 'prompt' | 'response' | 'both'

export type NativeDlpRule = {
  key: NativeDlpKey
  mode: NativeDlpMode
  applies_to: NativeDlpAppliesTo
}

export type DlpMatch = {
  key: NativeDlpKey
  version: string
  entity: string
  start: number
  end: number
}

export type DlpFindingSummary = {
  key: NativeDlpKey
  version: string
  entity: string
  count: number
  action: 'FLAG' | 'REDACT' | 'BLOCK'
  check: 'REQUEST' | 'RESPONSE'
}

export type DlpHit = {
  key: NativeDlpKey
  action: 'FLAG' | 'REDACT' | 'BLOCK'
  check: 'REQUEST' | 'RESPONSE'
  source: 'reganchor'
  detail: string
  version: string
}

export const NATIVE_DLP_KEYS: ReadonlySet<string> = new Set<NativeDlpKey>([
  'dlp_financial',
  'dlp_identifiers',
  'dlp_contact_pii',
  'dlp_secrets',
])

export const DLP_RULE_VERSION: Record<NativeDlpKey, string> = {
  dlp_financial: 'dlp_financial@v1',
  dlp_identifiers: 'dlp_identifiers@v1',
  dlp_contact_pii: 'dlp_contact_pii@v1',
  dlp_secrets: 'dlp_secrets@v1',
}

export const DLP_LABEL: Record<NativeDlpKey, string> = {
  dlp_financial: 'Financial information',
  dlp_identifiers: 'National and health IDs',
  dlp_contact_pii: 'Contact PII',
  dlp_secrets: 'Secrets and credentials',
}

const MAX_SCAN_CHARS = 200_000

const KEY_PRIORITY: Record<NativeDlpKey, number> = {
  dlp_secrets: 4,
  dlp_financial: 3,
  dlp_identifiers: 2,
  dlp_contact_pii: 1,
}

// ---------------------------------------------------------------------------
// Checksum validators
// ---------------------------------------------------------------------------

/** Luhn mod-10 check for payment card numbers. */
export function isValidLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19 || !/^\d+$/.test(digits)) return false
  let sum = 0
  let dbl = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48
    if (dbl) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    dbl = !dbl
  }
  return sum % 10 === 0
}

/** Recognised payment card IIN/BIN prefix + length check. */
function isCardPrefix(digits: string): boolean {
  const len = digits.length
  if (digits.startsWith('4')) return len === 13 || len === 16 || len === 19 // Visa
  const p2 = Number(digits.slice(0, 2))
  const p4 = Number(digits.slice(0, 4))
  if ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) return len === 16 // Mastercard
  if (p2 === 34 || p2 === 37) return len === 15 // Amex
  if (p4 === 6011 || p2 === 65 || (Number(digits.slice(0, 3)) >= 644 && Number(digits.slice(0, 3)) <= 649)) {
    return len === 16 || len === 19 // Discover
  }
  if (p2 === 36 || p2 === 38 || (Number(digits.slice(0, 3)) >= 300 && Number(digits.slice(0, 3)) <= 305)) {
    return len === 14 || len === 16 // Diners
  }
  if (p4 >= 3528 && p4 <= 3589) return len >= 16 && len <= 19 // JCB
  return false
}

const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29,
  CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, ES: 24, FI: 18,
  FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HR: 21, HU: 28,
  IE: 22, IL: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LI: 21, LT: 20,
  LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18,
  NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24, SE: 24,
  SI: 19, SK: 24, SM: 27, TN: 24, TR: 26, UA: 29, VG: 24, XK: 20,
}

/** ISO 13616 mod-97 IBAN validation. */
export function isValidIban(raw: string): boolean {
  const clean = raw.replace(/\s+/g, '').toUpperCase()
  const cc = clean.slice(0, 2)
  const expected = IBAN_LENGTHS[cc]
  if (!expected || clean.length !== expected) return false
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(clean)) return false
  const rearranged = clean.slice(4) + clean.slice(0, 4)
  let rem = 0
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i)
    if (code >= 48 && code <= 57) {
      rem = (rem * 10 + (code - 48)) % 97
    } else if (code >= 65 && code <= 90) {
      const val = code - 55 // A=10..Z=35
      rem = (rem * 100 + val) % 97
    } else {
      return false
    }
  }
  return rem === 1
}

/** UK NHS number modulus-11 checksum validation (10 digits). */
export function isValidNhsNumber(digits: string): boolean {
  if (!/^\d{10}$/.test(digits)) return false
  // Reject trivial repeated digits like 0000000000
  if (/^(\d)\1{9}$/.test(digits)) return false
  let sum = 0
  for (let i = 0; i < 9; i++) {
    sum += (digits.charCodeAt(i) - 48) * (10 - i)
  }
  const rem = 11 - (sum % 11)
  const expected = rem === 11 ? 0 : rem
  if (expected === 10) return false
  return expected === digits.charCodeAt(9) - 48
}

// ---------------------------------------------------------------------------
// Detectors by guardrail key
// ---------------------------------------------------------------------------

function scanFinancial(text: string, out: DlpMatch[]) {
  const version = DLP_RULE_VERSION.dlp_financial

  // 1. Payment cards (Luhn + known IIN prefix)
  const cardRe = /(?<![A-Za-z0-9])(?:\d[ -]?){13,19}(?![A-Za-z0-9])/g
  for (const m of text.matchAll(cardRe)) {
    const raw = m[0].trim()
    const digits = raw.replace(/[ -]/g, '')
    if (!isCardPrefix(digits) || !isValidLuhn(digits)) continue
    const start = (m.index ?? 0) + m[0].indexOf(raw)
    out.push({ key: 'dlp_financial', version, entity: 'payment_card', start, end: start + raw.length })
  }

  // 2. IBAN (ISO 13616 mod-97 + country length)
  const ibanRe = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/gi
  for (const m of text.matchAll(ibanRe)) {
    const raw = m[0]
    if (!isValidIban(raw)) continue
    const start = m.index ?? 0
    out.push({ key: 'dlp_financial', version, entity: 'iban', start, end: start + raw.length })
  }

  // 3. UK sort code + 8-digit account number (contextual or paired)
  const ukBankPairRe = /\b\d{2}-\d{2}-\d{2}\b(?:\s*(?:account(?:\s*(?:no\.?|number|#))?|acct|acc)?[\s:#,/()-]{0,16}\b\d{8}\b)/gi
  for (const m of text.matchAll(ukBankPairRe)) {
    const start = m.index ?? 0
    out.push({ key: 'dlp_financial', version, entity: 'uk_bank_account', start, end: start + m[0].length })
  }
  const sortCodeCtxRe = /\bsort\s*code[\s:#-]{1,6}(\d{2}[ -]?\d{2}[ -]?\d{2})\b/gi
  for (const m of text.matchAll(sortCodeCtxRe)) {
    const code = m[1]
    const start = (m.index ?? 0) + m[0].lastIndexOf(code)
    out.push({ key: 'dlp_financial', version, entity: 'uk_sort_code', start, end: start + code.length })
  }

  // 4. Contextual SWIFT/BIC
  const swiftRe = /\b(?:swift|bic)(?:\s*code)?[\s:#-]{1,6}([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/gi
  for (const m of text.matchAll(swiftRe)) {
    const code = m[1]
    const start = (m.index ?? 0) + m[0].lastIndexOf(code)
    out.push({ key: 'dlp_financial', version, entity: 'swift_bic', start, end: start + code.length })
  }
}

function scanIdentifiers(text: string, out: DlpMatch[]) {
  const version = DLP_RULE_VERSION.dlp_identifiers

  // 1. UK National Insurance number (strict HMRC prefix rules)
  const ninoRe = /\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/gi
  for (const m of text.matchAll(ninoRe)) {
    const start = m.index ?? 0
    out.push({ key: 'dlp_identifiers', version, entity: 'uk_ni_number', start, end: start + m[0].length })
  }

  // 2. UK NHS number (mod-11 validated; formatted xxx xxx xxxx OR preceded by health/NHS cue)
  const nhsRe = /\b(\d{3})([\s-]?)(\d{3})\2(\d{4})\b/g
  const nhsCueRe = /\b(?:nhs|patient|medical|health|clinic|hospital|chi|gp)\b/i
  for (const m of text.matchAll(nhsRe)) {
    const digits = m[1] + m[3] + m[4]
    if (!isValidNhsNumber(digits)) continue
    const start = m.index ?? 0
    const formatted = m[2].length > 0
    const context = text.slice(Math.max(0, start - 32), start)
    if (!formatted && !nhsCueRe.test(context)) continue
    out.push({ key: 'dlp_identifiers', version, entity: 'uk_nhs_number', start, end: start + m[0].length })
  }

  // 3. US Social Security Number
  const ssnRe = /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g
  for (const m of text.matchAll(ssnRe)) {
    const start = m.index ?? 0
    out.push({ key: 'dlp_identifiers', version, entity: 'us_ssn', start, end: start + m[0].length })
  }
  const ssnCtxRe = /\b(?:ssn|social\s+security(?:\s*(?:no\.?|number|#))?)[\s:#-]{1,6}((?!000|666|9\d\d)\d{3}[\s]?(?!00)\d{2}[\s]?(?!0000)\d{4})\b/gi
  for (const m of text.matchAll(ssnCtxRe)) {
    const val = m[1]
    const start = (m.index ?? 0) + m[0].lastIndexOf(val)
    out.push({ key: 'dlp_identifiers', version, entity: 'us_ssn', start, end: start + val.length })
  }

  // 4. Contextual passport number (must contain at least 4 digits)
  const passportRe = /\bpassport(?:\s*(?:no\.?|number|#))?[\s:#-]{1,6}([A-Z0-9]{6,10})\b/gi
  for (const m of text.matchAll(passportRe)) {
    const val = m[1]
    if ((val.match(/\d/g) || []).length < 4) continue
    const start = (m.index ?? 0) + m[0].lastIndexOf(val)
    out.push({ key: 'dlp_identifiers', version, entity: 'passport', start, end: start + val.length })
  }
}

function scanContactPii(text: string, out: DlpMatch[]) {
  const version = DLP_RULE_VERSION.dlp_contact_pii

  // 1. Email addresses
  const emailRe = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}\b/g
  for (const m of text.matchAll(emailRe)) {
    const start = m.index ?? 0
    out.push({ key: 'dlp_contact_pii', version, entity: 'email', start, end: start + m[0].length })
  }

  // 2. UK and international phone numbers
  const ukPhoneRe = /(?<!\d)(?:\+44\s?(?:\(0\)\s?)?|0)(?:7\d{3}|1\d{3}|2\d{2}|3\d{2})[\s-]?\d{3}[\s-]?\d{3,4}(?!\d)/g
  for (const m of text.matchAll(ukPhoneRe)) {
    const digits = m[0].replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 13) continue
    const start = m.index ?? 0
    out.push({ key: 'dlp_contact_pii', version, entity: 'phone', start, end: start + m[0].length })
  }
  const intlPhoneRe = /(?<![A-Za-z0-9])\+[1-9]\d{0,2}[\s.-](?:\(\d{1,4}\)[\s.-]?)?\d{2,4}[\s.-]\d{3,4}(?:[\s.-]\d{2,4})?(?!\d)/g
  for (const m of text.matchAll(intlPhoneRe)) {
    const digits = m[0].replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 15) continue
    const start = m.index ?? 0
    out.push({ key: 'dlp_contact_pii', version, entity: 'phone', start, end: start + m[0].length })
  }

  // 3. UK postcodes (strict Royal Mail outward + space + inward)
  const postcodeRe = /\b(?:GIR\s0AA|(?:[A-PR-UWYZ][0-9][0-9]?|[A-PR-UWYZ][A-HK-Y][0-9][0-9]?|[A-PR-UWYZ][0-9][A-HJKPS-UW]|[A-PR-UWYZ][A-HK-Y][0-9][ABEHMNPRV-Y])\s[0-9][ABD-HJLNP-UW-Z]{2})\b/gi
  for (const m of text.matchAll(postcodeRe)) {
    const start = m.index ?? 0
    out.push({ key: 'dlp_contact_pii', version, entity: 'uk_postcode', start, end: start + m[0].length })
  }
}

const SECRET_PATTERNS: ReadonlyArray<{ entity: string; re: () => RegExp }> = [
  { entity: 'anthropic_api_key', re: () => /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{20,200}\b/g },
  { entity: 'openai_api_key', re: () => /\bsk-(?:proj-|svcacct-)?(?!ant-)[A-Za-z0-9_-]{32,200}\b/g },
  { entity: 'aws_access_key', re: () => /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { entity: 'github_token', re: () => /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,100}|github_pat_[A-Za-z0-9_]{30,120})\b/g },
  { entity: 'stripe_key', re: () => /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,120}\b/g },
  { entity: 'slack_token', re: () => /\bxox[baprs]-[A-Za-z0-9-]{20,120}\b/g },
  { entity: 'google_api_key', re: () => /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { entity: 'reganchor_gateway_token', re: () => /\bra_gw_[A-Za-z0-9_-]{20,120}\b/g },
  { entity: 'private_key', re: () => /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----(?:[\s\S]{0,8000}?-----END (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----)?/g },
  { entity: 'jwt', re: () => /\beyJ[A-Za-z0-9_-]{10,500}\.eyJ[A-Za-z0-9_-]{10,1500}\.[A-Za-z0-9_-]{10,500}\b/g },
  { entity: 'database_url', re: () => /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[^:\s/@]{1,80}:[^@\s/]{1,120}@[^\s"'`<>]{1,200}/gi },
]

function scanSecrets(text: string, out: DlpMatch[]) {
  const version = DLP_RULE_VERSION.dlp_secrets
  for (const { entity, re } of SECRET_PATTERNS) {
    for (const m of text.matchAll(re())) {
      const start = m.index ?? 0
      out.push({ key: 'dlp_secrets', version, entity, start, end: start + m[0].length })
    }
  }
}

// ---------------------------------------------------------------------------
// Resolution & redaction
// ---------------------------------------------------------------------------

/** Removes overlapping matches, preferring higher-priority guardrail keys then longer spans. */
function resolveOverlaps(matches: DlpMatch[]): DlpMatch[] {
  if (matches.length <= 1) return matches
  const sorted = [...matches].sort((a, b) => {
    const prio = KEY_PRIORITY[b.key] - KEY_PRIORITY[a.key]
    if (prio !== 0) return prio
    const len = (b.end - b.start) - (a.end - a.start)
    if (len !== 0) return len
    return a.start - b.start
  })
  const kept: DlpMatch[] = []
  for (const m of sorted) {
    if (kept.some((k) => m.start < k.end && m.end > k.start)) continue
    kept.push(m)
  }
  return kept.sort((a, b) => a.start - b.start)
}

export function scanText(text: string, enabledKeys: ReadonlySet<NativeDlpKey>): DlpMatch[] {
  if (!text || enabledKeys.size === 0) return []
  const slice = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text
  const raw: DlpMatch[] = []
  if (enabledKeys.has('dlp_secrets')) scanSecrets(slice, raw)
  if (enabledKeys.has('dlp_financial')) scanFinancial(slice, raw)
  if (enabledKeys.has('dlp_identifiers')) scanIdentifiers(slice, raw)
  if (enabledKeys.has('dlp_contact_pii')) scanContactPii(slice, raw)
  return resolveOverlaps(raw)
}

function redactMatches(text: string, matches: DlpMatch[]): string {
  if (!matches.length) return text
  let result = text
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i]
    const placeholder = `[REDACTED:${m.entity.toUpperCase()}]`
    result = result.slice(0, m.start) + placeholder + result.slice(m.end)
  }
  return result
}

// ---------------------------------------------------------------------------
// Anthropic request & response inspection
// ---------------------------------------------------------------------------

export type InspectionResult = {
  action: 'NONE' | 'FLAG' | 'REDACT' | 'BLOCK'
  mutated: boolean
  blockingKey: NativeDlpKey | null
  redactedKeys: NativeDlpKey[]
  hits: DlpHit[]
  findings: DlpFindingSummary[]
}

function rulesForDirection(rules: NativeDlpRule[], check: 'REQUEST' | 'RESPONSE'): Map<NativeDlpKey, NativeDlpMode> {
  const map = new Map<NativeDlpKey, NativeDlpMode>()
  for (const r of rules) {
    if (check === 'REQUEST' && r.applies_to === 'response') continue
    if (check === 'RESPONSE' && r.applies_to === 'prompt') continue
    map.set(r.key, r.mode)
  }
  return map
}

function actionRank(action: 'NONE' | 'FLAG' | 'REDACT' | 'BLOCK'): number {
  return action === 'BLOCK' ? 3 : action === 'REDACT' ? 2 : action === 'FLAG' ? 1 : 0
}

function modeToAction(mode: NativeDlpMode): 'FLAG' | 'REDACT' | 'BLOCK' {
  return mode === 'block' ? 'BLOCK' : mode === 'redact' ? 'REDACT' : 'FLAG'
}

type TextSlot = {
  get: () => string
  set: (next: string) => void
}

function collectRequestSlots(body: Record<string, unknown>): TextSlot[] {
  const slots: TextSlot[] = []
  const visitContent = (container: { content?: unknown }) => {
    if (typeof container.content === 'string') {
      slots.push({ get: () => container.content as string, set: (v) => { container.content = v } })
    } else if (Array.isArray(container.content)) {
      const arr = container.content as unknown[]
      for (let i = 0; i < arr.length; i++) {
        const block = arr[i]
        if (typeof block === 'string') {
          const idx = i
          slots.push({ get: () => arr[idx] as string, set: (v) => { arr[idx] = v } })
        } else if (block && typeof block === 'object') {
          const b = block as { type?: string; text?: unknown; content?: unknown }
          if (typeof b.text === 'string') {
            slots.push({ get: () => b.text as string, set: (v) => { b.text = v } })
          }
          if (b.type === 'tool_result') visitContent(b)
        }
      }
    }
  }

  if (typeof body.system === 'string') {
    slots.push({ get: () => body.system as string, set: (v) => { body.system = v } })
  } else if (Array.isArray(body.system)) {
    for (const block of body.system as unknown[]) {
      if (block && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string') {
        const b = block as { text: string }
        slots.push({ get: () => b.text, set: (v) => { b.text = v } })
      }
    }
  }

  if (Array.isArray(body.messages)) {
    for (const msg of body.messages as Array<{ content?: unknown }>) {
      if (msg && typeof msg === 'object') visitContent(msg)
    }
  }
  return slots
}

function collectResponseSlots(parsed: { content?: unknown }): TextSlot[] {
  const slots: TextSlot[] = []
  if (!Array.isArray(parsed.content)) return slots
  for (const block of parsed.content as unknown[]) {
    if (block && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string') {
      const b = block as { text: string }
      slots.push({ get: () => b.text, set: (v) => { b.text = v } })
    }
  }
  return slots
}

function inspectSlots(
  slots: TextSlot[],
  rules: NativeDlpRule[],
  check: 'REQUEST' | 'RESPONSE',
  allowMutate: boolean,
): InspectionResult {
  const active = rulesForDirection(rules, check)
  if (active.size === 0 || slots.length === 0) {
    return { action: 'NONE', mutated: false, blockingKey: null, redactedKeys: [], hits: [], findings: [] }
  }
  const enabledKeys = new Set<NativeDlpKey>(active.keys())

  const counts = new Map<string, { key: NativeDlpKey; version: string; entity: string; count: number; action: 'FLAG' | 'REDACT' | 'BLOCK' }>()
  const slotMatches: Array<{ slot: TextSlot; toRedact: DlpMatch[] }> = []

  let topAction: 'NONE' | 'FLAG' | 'REDACT' | 'BLOCK' = 'NONE'
  let blockingKey: NativeDlpKey | null = null
  const redactedSet = new Set<NativeDlpKey>()

  for (const slot of slots) {
    const text = slot.get()
    if (!text) continue
    const matches = scanText(text, enabledKeys)
    if (!matches.length) continue
    const toRedact: DlpMatch[] = []
    for (const m of matches) {
      const mode = active.get(m.key)!
      const action = modeToAction(mode)
      if (actionRank(action) > actionRank(topAction)) topAction = action
      if (action === 'BLOCK' && !blockingKey) blockingKey = m.key
      if (action === 'REDACT') {
        redactedSet.add(m.key)
        toRedact.push(m)
      }
      const bucket = `${m.key}:${m.entity}`
      const prev = counts.get(bucket)
      if (prev) {
        prev.count += 1
      } else {
        counts.set(bucket, { key: m.key, version: m.version, entity: m.entity, count: 1, action })
      }
    }
    if (toRedact.length) slotMatches.push({ slot, toRedact })
  }

  let mutated = false
  if (allowMutate && topAction !== 'BLOCK' && slotMatches.length > 0) {
    for (const { slot, toRedact } of slotMatches) {
      const next = redactMatches(slot.get(), toRedact)
      if (next !== slot.get()) {
        slot.set(next)
        mutated = true
      }
    }
  }

  const findings: DlpFindingSummary[] = [...counts.values()].map((c) => ({
    key: c.key,
    version: c.version,
    entity: c.entity,
    count: c.count,
    action: c.action,
    check,
  }))

  // Aggregate hits per guardrail key (one hit per key per direction, with concise entity breakdown).
  const byKey = new Map<NativeDlpKey, { action: 'FLAG' | 'REDACT' | 'BLOCK'; version: string; parts: string[] }>()
  for (const f of findings) {
    const prev = byKey.get(f.key)
    const part = `${f.entity.replace(/_/g, ' ')} (${f.count})`
    if (prev) {
      if (actionRank(f.action) > actionRank(prev.action)) prev.action = f.action
      prev.parts.push(part)
    } else {
      byKey.set(f.key, { action: f.action, version: f.version, parts: [part] })
    }
  }
  const hits: DlpHit[] = [...byKey.entries()].map(([key, info]) => ({
    key,
    action: info.action,
    check,
    source: 'reganchor',
    detail: info.parts.join(', '),
    version: info.version,
  }))

  return {
    action: topAction,
    mutated,
    blockingKey,
    redactedKeys: [...redactedSet],
    hits,
    findings,
  }
}

export function inspectAnthropicRequest(body: Record<string, unknown>, rules: NativeDlpRule[]): InspectionResult {
  return inspectSlots(collectRequestSlots(body), rules, 'REQUEST', true)
}

export function inspectAnthropicResponse(parsed: { content?: unknown }, rules: NativeDlpRule[]): InspectionResult {
  return inspectSlots(collectResponseSlots(parsed), rules, 'RESPONSE', true)
}

/** Post-stream inspection: never mutates or blocks (stream already sent); records findings as FLAG. */
export function inspectStreamedResponseText(text: string, rules: NativeDlpRule[]): InspectionResult {
  const flagOnly: NativeDlpRule[] = rules
    .filter((r) => r.applies_to !== 'prompt')
    .map((r) => ({ ...r, mode: 'flag' }))
  let val = text
  return inspectSlots([{ get: () => val, set: (v) => { val = v } }], flagOnly, 'RESPONSE', false)
}
