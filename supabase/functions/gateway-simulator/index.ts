/**
 * RegAnchor — Demo gateway simulator.
 *
 * Sends a few test requests through the public gateway as the demo organisation's agent, so
 * monitoring, inventory, DLP and the control tests have live traffic to show. Every request is
 * stored as environment = 'simulated' by the database, and simulated traffic is never evidence.
 *
 * Safety:
 *   - Runs only with a Vault-held cron secret (scheduled) or the service role key.
 *   - Refuses to send unless SIMULATOR_GATEWAY_TOKEN belongs to a demo organisation.
 *   - The monthly budget on the demo organisation is the cost cap (the gateway blocks at the cap).
 *   - Reply bodies are discarded. The token is never logged.
 *
 * Secrets: SIMULATOR_GATEWAY_TOKEN (the demo agent's gateway token, set with `supabase secrets set`).
 * Optional: SIMULATOR_REQUESTS_PER_RUN (default 3, maximum 5).
 *
 * Deploy: supabase functions deploy gateway-simulator --remote=hueftewwenjaiagdoqmb --yes
 * verify_jwt is false in config.toml. The cron secret is checked here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const GATEWAY_URL = 'https://gateway.reganchor.com/v1/messages'
const MODEL = 'claude-haiku-4-5-20251001'
const MAX_TOKENS = 60
const DEFAULT_RUNS = 3
const MAX_RUNS = 5
const DLP_CHANCE = 0.25

const PROMPTS = [
  'In one sentence, what does the EU AI Act say about high-risk systems?',
  'Give three questions a buyer should ask before deploying a customer service chatbot.',
  'Summarise the difference between a provider and a deployer under the EU AI Act in two sentences.',
  'What evidence would an auditor expect for human oversight of an AI system? Answer in three bullets.',
  'List two common failure modes of retrieval-augmented generation.',
  'Explain model drift in one sentence.',
]

// Test data only. Exercises RegAnchor native DLP & secrets guardrails; never real customer records.
const DLP_PROMPTS = [
  'Test data only, not a real customer. Card 4111 1111 1111 1111, IBAN GB29 NWBK 6016 1331 9268 19. Reply with OK.',
  'Test data only, not a real patient. NHS 943 476 5919, NI AB 12 34 56 C. Reply with OK.',
  'Test data only, not a real contact. Email test.person@example.com, postcode SW1A 1AA. Reply with OK.',
  'Test data only, not a real key. Dummy AWS example key AKIAIOSFODNN7EXAMPLE. Reply with OK.',
]

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const TOKEN = (Deno.env.get('SIMULATOR_GATEWAY_TOKEN') || '').trim()

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

function clampRuns(raw: string | undefined): number {
  const n = Number.parseInt(raw || '', 10)
  if (!Number.isFinite(n)) return DEFAULT_RUNS
  return Math.min(MAX_RUNS, Math.max(1, n))
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  const cronSecret = req.headers.get('x-cron-secret') || ''
  let authorised = SERVICE_KEY.length > 0 && bearer === SERVICE_KEY
  if (!authorised && cronSecret.length >= 32) {
    const { data, error } = await supabase.rpc('gateway_simulator_cron_ok', { p_secret: cronSecret })
    authorised = !error && data === true
  }
  if (!authorised) return json({ error: 'Unauthorised' }, 401)

  if (!TOKEN) {
    return json({ status: 'skipped', reason: 'SIMULATOR_GATEWAY_TOKEN is not set' })
  }

  const { data: isDemo, error: guardError } = await supabase.rpc('gateway_simulator_token_is_demo', {
    p_token_hash: await sha256(TOKEN),
  })
  if (guardError || isDemo !== true) {
    return json({ status: 'refused', reason: 'The simulator token does not belong to a demo organisation' }, 403)
  }

  const runs = clampRuns(Deno.env.get('SIMULATOR_REQUESTS_PER_RUN'))
  const results: Array<{ http_status?: number; event_id?: string | null; ms: number; error?: string; dlp?: boolean }> = []

  for (let i = 0; i < runs; i++) {
    const useDlp = i === runs - 1 && Math.random() < DLP_CHANCE
    const prompt = useDlp ? pick(DLP_PROMPTS) : pick(PROMPTS)
    const started = Date.now()
    try {
      const res = await fetch(GATEWAY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
          'x-reganchor-gateway-token': TOKEN,
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          messages: [{ role: 'user', content: prompt }],
        }),
        signal: AbortSignal.timeout(60_000),
      })
      const eventId = res.headers.get('x-reganchor-event-id')
      await res.text()
      results.push({ http_status: res.status, event_id: eventId, ms: Date.now() - started, dlp: useDlp })
    } catch {
      results.push({ error: 'request_failed', ms: Date.now() - started, dlp: useDlp })
    }
  }

  return json({ status: 'ok', runs, results })
})
