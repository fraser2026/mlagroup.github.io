/**
 * RegAnchor — registry watcher
 * Re-reads watched requirements (CELLAR / legislation.gov.uk), guidance pages, EU consolidated
 * CELEX versions (SPARQL), UK unapplied-effects Atom feeds, and selected regulator RSS feeds,
 * then records differences for MLA admin review (reg_watch_record).
 * Use {"dry": true} to compare fingerprints with the registry without recording anything.
 *
 * Auth: Vault-held cron secret (scheduled), service role, or an MLA admin JWT ("Run check now").
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, getServiceClient, json } from '../_shared/provider-connection.ts'
import { checkTargets, compareWithRegistry, type WatchTargets } from '../_shared/reg-watch-extract.ts'

type Caller = { kind: 'cron' | 'service' | 'admin' }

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)

  const supabase = await getServiceClient()
  const caller = await authorize(supabase, req)
  if (!caller) return json({ ok: false, error: 'Not authorised' }, 401)

  const body = await req.json().catch(() => ({})) as { trigger?: string; dry?: boolean }
  const trigger = caller.kind === 'cron' || body.trigger === 'schedule' ? 'schedule' : 'manual'

  const { data, error: targetsError } = await supabase.rpc('reg_watch_targets')
  if (targetsError || !data) return json({ ok: false, error: targetsError?.message || 'Could not load watch targets' }, 500)
  const targets = data as WatchTargets

  const results = await checkTargets(targets)
  if (body.dry) return json({ ok: true, dry: true, ...compareWithRegistry(targets, results) })

  const { data: recorded, error: recordError } = await supabase.rpc('reg_watch_record', { p_trigger: trigger, p_results: results })
  if (recordError) return json({ ok: false, error: recordError.message }, 500)
  return json({ ok: true, ...recorded })
})
