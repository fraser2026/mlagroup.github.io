/**
 * RegAnchor — draft summaries for open registry changes.
 * Uses the RegAnchor-owned ANTHROPIC_API_KEY (same as draft-policy). No org AI credits.
 * Writes draft_summary / classification / proposed_edits onto reg.changes; never publishes.
 *
 * Auth: Vault cron secret, service role, or MLA admin JWT.
 * Body: { id?: uuid } — one change, or every open undrafted change (max 20).
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, getServiceClient, json } from '../_shared/provider-connection.ts'

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_VERSION = '2023-06-01'
const MODEL = Deno.env.get('REG_WATCH_DRAFT_MODEL') || Deno.env.get('AI_DRAFT_MODEL_ECO') || 'claude-haiku-4-5'
const MAX_TEXT = 10_000
const CLASSIFICATIONS = new Set(['editorial', 'date_change', 'substantive', 'likely_noise', 'unclear'])

type Caller = { kind: 'cron' | 'service' | 'admin' }

type DraftPayload = {
  id: string
  kind: string
  url: string | null
  before_text: string | null
  after_text: string | null
  detected_at: string
  source_key: string
  source_title: string
  requirement_key: string | null
  citation: string | null
  requirement_title: string | null
  requirement_summary: string | null
  impact: { obligations: number; controls: number; citations: number; assets: number }
}

type DraftEdit = { action: string; target: string; detail: string }

type DraftResult = {
  classification: string
  summary: string
  proposed_edits: DraftEdit[]
  reviewer_hint: string
}

async function authorize(supabase: SupabaseClient, req: Request): Promise<Caller | null> {
  const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (serviceRole && bearer === serviceRole) return { kind: 'service' }

  const secret = req.headers.get('x-cron-secret') || ''
  if (secret.length >= 32) {
    const { data, error } = await supabase.rpc('reg_watch_cron_ok', { p_secret: secret })
    return !error && data === true ? { kind: 'cron' } : null
  }

  if (!bearer) return null
  const { data: { user }, error } = await supabase.auth.getUser(bearer)
  if (error || !user) return null
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  return profile?.role === 'mla_admin' ? { kind: 'admin' } : null
}

function clip(text: string | null, max = MAX_TEXT): string {
  if (!text) return ''
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n… [truncated ${text.length - max} characters]`
}

function buildPrompt(row: DraftPayload): string {
  const impact = row.impact || { obligations: 0, controls: 0, citations: 0, assets: 0 }
  return `You help MLA Group review regulatory registry changes for RegAnchor.
Draft for a human admin. Never invent law. Prefer "likely_noise" when the diff looks like page chrome, related links, or navigation.

Return ONLY valid JSON with this shape:
{
  "classification": "editorial" | "date_change" | "substantive" | "likely_noise" | "unclear",
  "summary": "2 to 5 plain sentences, British English, sentence case, no em dashes",
  "proposed_edits": [{"action":"review|update_summary|re_capture|acknowledge|dismiss","target":"requirement key, source key, or registry","detail":"what to do"}],
  "reviewer_hint": "one short sentence on what to check before accepting"
}

Change metadata:
- kind: ${row.kind}
- source: ${row.source_key} — ${row.source_title}
- requirement: ${row.requirement_key || 'none'}
- citation: ${row.citation || 'none'}
- requirement title: ${row.requirement_title || 'none'}
- requirement summary (ours): ${row.requirement_summary || 'none'}
- url: ${row.url || 'none'}
- detected_at: ${row.detected_at}
- impact counts: obligations=${impact.obligations}, controls=${impact.controls}, citations=${impact.citations}, assets=${impact.assets}

BEFORE text:
${clip(row.before_text) || '(empty)'}

AFTER text:
${clip(row.after_text) || '(empty)'}`
}

function parseDraft(raw: string): DraftResult {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('Model did not return JSON')
  const parsed = JSON.parse(raw.slice(start, end + 1)) as Partial<DraftResult>
  const classification = String(parsed.classification || 'unclear')
  if (!CLASSIFICATIONS.has(classification)) throw new Error(`Unexpected classification: ${classification}`)
  const summary = String(parsed.summary || '').trim()
  if (summary.length < 20) throw new Error('Summary too short')
  const proposed = Array.isArray(parsed.proposed_edits) ? parsed.proposed_edits : []
  const proposed_edits: DraftEdit[] = proposed.slice(0, 8).map((e) => ({
    action: String((e as DraftEdit).action || 'review').slice(0, 40),
    target: String((e as DraftEdit).target || 'registry').slice(0, 120),
    detail: String((e as DraftEdit).detail || '').slice(0, 500),
  })).filter((e) => e.detail)
  const reviewer_hint = String(parsed.reviewer_hint || '').trim().slice(0, 300)
  return { classification, summary: summary.slice(0, 4000), proposed_edits, reviewer_hint }
}

async function draftOne(row: DraftPayload, apiKey: string): Promise<DraftResult> {
  const upstream = await fetch(ANTHROPIC_MESSAGES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1200,
      temperature: 0,
      system: 'You are a careful regulatory change analyst for a compliance product. Output JSON only.',
      messages: [{ role: 'user', content: buildPrompt(row) }],
    }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => '')
    throw new Error(`Provider HTTP ${upstream.status}: ${errText.slice(0, 200)}`)
  }
  const body = await upstream.json() as { content?: { type?: string; text?: string }[] }
  const text = (body.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('\n')
  return parseDraft(text)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)

  const supabase = await getServiceClient()
  const caller = await authorize(supabase, req)
  if (!caller) return json({ ok: false, error: 'Not authorised' }, 401)

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY') || ''
  if (!apiKey) {
    console.error('reg-change-draft: ANTHROPIC_API_KEY is not configured')
    return json({ ok: false, error: 'Drafting is temporarily unavailable (provider key not configured)' }, 503)
  }

  const body = await req.json().catch(() => ({})) as { id?: string }
  const { data, error } = await supabase.rpc('reg_watch_draft_payload', { p_id: body.id || null })
  if (error) return json({ ok: false, error: error.message }, 500)
  const rows = (data as DraftPayload[]) || []
  if (!rows.length) return json({ ok: true, drafted: 0, failed: 0, results: [] })

  const results: { id: string; ok: boolean; classification?: string; error?: string }[] = []
  let drafted = 0
  let failed = 0

  for (const row of rows) {
    try {
      const draft = await draftOne(row, apiKey)
      const summary = draft.reviewer_hint
        ? `${draft.summary}\n\nReviewer hint: ${draft.reviewer_hint}`
        : draft.summary
      const { error: saveError } = await supabase.rpc('reg_watch_draft_save', {
        p_id: row.id,
        p_summary: summary,
        p_classification: draft.classification,
        p_proposed_edits: draft.proposed_edits,
        p_model: MODEL,
        p_error: null,
      })
      if (saveError) throw new Error(saveError.message)
      drafted++
      results.push({ id: row.id, ok: true, classification: draft.classification })
    } catch (e) {
      failed++
      const message = e instanceof Error ? e.message : String(e)
      await supabase.rpc('reg_watch_draft_save', {
        p_id: row.id,
        p_summary: null,
        p_classification: null,
        p_proposed_edits: null,
        p_model: MODEL,
        p_error: message.slice(0, 500),
      })
      // Ignore save errors; the primary failure is already recorded in results.
      results.push({ id: row.id, ok: false, error: message.slice(0, 300) })
    }
  }

  return json({ ok: true, drafted, failed, model: MODEL, results })
})
