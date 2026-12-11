import { assertEquals, assertFalse } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import {
  inspectAnthropicRequest,
  inspectAnthropicResponse,
  isValidIban,
  isValidLuhn,
  isValidNhsNumber,
  scanText,
  type NativeDlpKey,
  type NativeDlpRule,
} from './dlp.ts'

const ALL_KEYS = new Set<NativeDlpKey>(['dlp_financial', 'dlp_identifiers', 'dlp_contact_pii', 'dlp_secrets'])

Deno.test('checksum validators reject invalid numbers and accept valid ones', () => {
  assertEquals(isValidLuhn('4111111111111111'), true)
  assertEquals(isValidLuhn('4111111111111112'), false)
  assertEquals(isValidIban('GB29 NWBK 6016 1331 9268 19'), true)
  assertEquals(isValidIban('GB29 NWBK 6016 1331 9268 10'), false)
  assertEquals(isValidNhsNumber('9434765919'), true)
  assertEquals(isValidNhsNumber('9434765918'), false)
  assertEquals(isValidNhsNumber('0000000000'), false)
})

Deno.test('financial detector finds card, IBAN, UK bank pair, and SWIFT without false positives', () => {
  const text =
    'Pay card 4111 1111 1111 1111 or IBAN GB29 NWBK 6016 1331 9268 19. ' +
    'UK account 20-32-53 account 12345678, SWIFT NWBKGB2L. ' +
    'Ignore date 11-12-26 and order 4111111111111112.'
  const hits = scanText(text, new Set<NativeDlpKey>(['dlp_financial']))
  assertEquals(
    hits.map((h) => h.entity),
    ['payment_card', 'iban', 'uk_bank_account', 'swift_bic'],
  )
})

Deno.test('identifiers detector finds UK NI, NHS mod-11, SSN, and contextual passport', () => {
  const text =
    'Employee NI AB 12 34 56 C, NHS 943 476 5919, SSN 078-05-1120, passport no 533401372. ' +
    'Ignore random 10 digits 9434765919 without cue and invalid NHS 943 476 5918.'
  const hits = scanText(text, new Set<NativeDlpKey>(['dlp_identifiers']))
  assertEquals(
    hits.map((h) => h.entity),
    ['uk_ni_number', 'uk_nhs_number', 'us_ssn', 'passport'],
  )
})

Deno.test('contact PII detector finds email, UK phone, international phone, and UK postcode', () => {
  const text = 'Email test.person@example.com or call +44 7700 900123 or +1 415-555-0199 at SW1A 1AA.'
  const hits = scanText(text, new Set<NativeDlpKey>(['dlp_contact_pii']))
  assertEquals(
    hits.map((h) => h.entity),
    ['email', 'phone', 'phone', 'uk_postcode'],
  )
})

Deno.test('secrets detector catches cloud keys, tokens, private keys, and DB URLs', () => {
  const text = [
    'AWS AKIAIOSFODNN7EXAMPLE',
    'Stripe sk_live_51H8ExampleSecretKeyValue123456',
    'Anthropic sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345',
    'RegAnchor ra_gw_abcdefghijklmnopqrstuvwxyz0123456789ABCD',
    'DB postgres://admin:supersecret@db.internal.example:5432/prod',
  ].join('\n')
  const hits = scanText(text, new Set<NativeDlpKey>(['dlp_secrets']))
  assertEquals(
    hits.map((h) => h.entity),
    ['aws_access_key', 'stripe_key', 'anthropic_api_key', 'reganchor_gateway_token', 'database_url'],
  )
})

Deno.test('request redaction masks sensitive data inline and never leaks raw values in hits', () => {
  const card = '4111 1111 1111 1111'
  const email = 'test.person@example.com'
  const body = {
    model: 'claude-haiku-4-5',
    messages: [{ role: 'user', content: `Charge ${card} and receipt to ${email}.` }],
  }
  const rules: NativeDlpRule[] = [
    { key: 'dlp_financial', mode: 'redact', applies_to: 'both' },
    { key: 'dlp_contact_pii', mode: 'flag', applies_to: 'prompt' },
  ]
  const res = inspectAnthropicRequest(body, rules)
  assertEquals(res.action, 'REDACT')
  assertEquals(res.mutated, true)
  assertEquals(body.messages[0].content, `Charge [REDACTED:PAYMENT_CARD] and receipt to ${email}.`)
  assertEquals(res.hits.length, 2)
  assertFalse(JSON.stringify(res).includes(card))
  assertFalse(JSON.stringify(res).includes(email))
})

Deno.test('block takes precedence over redact and does not mutate body', () => {
  const secret = 'AKIAIOSFODNN7EXAMPLE'
  const card = '4111 1111 1111 1111'
  const body = {
    model: 'claude-haiku-4-5',
    messages: [{ role: 'user', content: `Card ${card} and key ${secret}` }],
  }
  const rules: NativeDlpRule[] = [
    { key: 'dlp_financial', mode: 'redact', applies_to: 'both' },
    { key: 'dlp_secrets', mode: 'block', applies_to: 'both' },
  ]
  const res = inspectAnthropicRequest(body, rules)
  assertEquals(res.action, 'BLOCK')
  assertEquals(res.blockingKey, 'dlp_secrets')
  assertEquals(res.mutated, false)
  assertEquals(body.messages[0].content, `Card ${card} and key ${secret}`)
})

Deno.test('response redaction masks text blocks cleanly', () => {
  const parsed = {
    content: [{ type: 'text', text: 'Your NHS number is 943 476 5919.' }],
  }
  const rules: NativeDlpRule[] = [{ key: 'dlp_identifiers', mode: 'redact', applies_to: 'response' }]
  const res = inspectAnthropicResponse(parsed, rules)
  assertEquals(res.action, 'REDACT')
  assertEquals(res.mutated, true)
  assertEquals(parsed.content[0].text, 'Your NHS number is [REDACTED:UK_NHS_NUMBER].')
})

Deno.test('clean prose triggers zero matches across all detectors', () => {
  const clean =
    'Summarise the EU AI Act Article 14 human oversight duties for high-risk systems deployed in 2026. ' +
    'Reference order #88412 from 11 Dec 2026 and latency 1.19s.'
  assertEquals(scanText(clean, ALL_KEYS), [])
})
