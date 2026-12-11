/**
 * RegAnchor — Captured content purge
 * Deletes captured prompt and response files once their organisation's retention period has ended,
 * then records the purge on the request event so the viewer can explain what happened.
 * Scheduled and manual runs: x-cron-secret checked against Vault (gateway_content_purge_cron).
 * Body { "dry_run": true } previews the next batch without deleting anything.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, getServiceClient, json } from '../_shared/provider-connection.ts'

const CONTENT_BUCKET = 'gateway-content'
const BATCH_SIZE = 200
const MAX_BATCHES_PER_RUN = 10

type ExpiredRow = { event_id: string; org_id: string; content_path: string }

async function authorised(supabase: SupabaseClient, req: Request): Promise<boolean> {
  const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (serviceRole && bearer === serviceRole) return true
  const secret = req.headers.get('x-cron-secret') || ''
  if (secret.length < 32) return false
  const { data, error } = await supabase.rpc('gateway_content_purge_cron_ok', { p_secret: secret })
  return !error && data === true
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)

  try {
    const service = await getServiceClient()
    if (!(await authorised(service, req))) return json({ ok: false, error: 'Not authorised.' }, 403)

    const body = await req.json().catch(() => ({}))
    const dryRun = body?.dry_run === true

    if (dryRun) {
      const { data, error } = await service.rpc('gateway_content_expired', { p_limit: BATCH_SIZE })
      if (error) return json({ ok: false, error: error.message }, 500)
      const rows = (data || []) as ExpiredRow[]
      return json({ ok: true, dry_run: true, next_batch: rows.length, batch_size: BATCH_SIZE })
    }

    let purged = 0
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const { data, error } = await service.rpc('gateway_content_expired', { p_limit: BATCH_SIZE })
      if (error) return json({ ok: false, error: error.message, purged }, 500)
      const rows = (data || []) as ExpiredRow[]
      if (!rows.length) break

      const paths = rows.map((r) => r.content_path)
      const { error: removeError } = await service.storage.from(CONTENT_BUCKET).remove(paths)
      if (removeError) {
        // Nothing is marked for this batch, so the next run retries it.
        return json({ ok: false, error: `Storage removal failed: ${removeError.message}`, purged }, 500)
      }

      const { error: markError } = await service.rpc('gateway_content_purge_mark', {
        p_event_ids: rows.map((r) => r.event_id),
      })
      if (markError) return json({ ok: false, error: markError.message, purged }, 500)

      purged += rows.length
      if (rows.length < BATCH_SIZE) break
    }

    return json({ ok: true, purged })
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : 'Purge failed.' }, 500)
  }
})
