/**
 * RegAnchor — C9 partner / lab writer (reganchor_security@v1).
 *
 * Records one completed asset_eval_runs row with source partner.
 * The asset snapshot and environment come from the registry, not the client.
 * Demo organisations are forced to simulated and stay learning-only.
 * Tasks are not updated here.
 *
 * verify_jwt: true (portal user). Inserts via service role client from getAuthedUser.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, getAuthedUser, json, parseUuid, writeAudit } from '../_shared/provider-connection.ts'
import {
  buildPartnerRun,
  MANDATORY_CHECK_IDS,
  rollupChecks,
  SECURITY_SUITE_ID,
  type SecuritySuiteDetails,
} from '../_shared/security-suite.ts'

const WRITE_ROLES = new Set(['owner', 'admin', 'editor'])

function bad(message: string, status = 400): never {
  throw new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

async function assertCanWrite(supabase: SupabaseClient, userId: string, orgId: string) {
  const { data } = await supabase
    .from('org_members')
    .select('role')
    .eq('user_id', userId)
    .eq('org_id', orgId)
    .maybeSingle()
  if (!data || !WRITE_ROLES.has(String(data.role || '').toLowerCase())) {
    bad('Only owners, admins, or editors can record a lab result.', 403)
  }
}

function partnerEligible(details: SecuritySuiteDetails) {
  if (details.environment !== 'live') return false
  const byId = new Map(details.checks.map((c) => [c.id, c]))
  for (const id of MANDATORY_CHECK_IDS) {
    const row = byId.get(id)
    if (!row || row.outcome === 'skipped' || row.outcome === 'incomplete') return false
    if (row.outcome === 'passed' && row.demonstrated !== true) return false
  }
  return true
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)

  try {
    const { user, supabase } = await getAuthedUser(req)
    const body = await req.json().catch(() => ({}))
    const assetId = parseUuid(body.asset_id, 'Asset')

    const { data: asset, error: assetErr } = await supabase
      .from('ai_systems')
      .select('id,org_id,name,provider_slug,model_name,lifecycle')
      .eq('id', assetId)
      .is('deleted_at', null)
      .maybeSingle()
    if (assetErr || !asset) bad('Asset not found.', 404)

    await assertCanWrite(supabase, user.id, asset.org_id)

    const { data: org } = await supabase
      .from('organisations')
      .select('id,is_demo')
      .eq('id', asset.org_id)
      .maybeSingle()
    if (!org) bad('Organisation not found.', 404)

    const built = buildPartnerRun({
      isDemo: org.is_demo === true,
      partnerName: body.partner_name,
      reportId: body.report_id,
      checks: body.checks,
      asset: {
        provider_slug: (asset.provider_slug as string | null) || null,
        model_name: (asset.model_name as string | null) || null,
        lifecycle: (asset.lifecycle as string | null) || null,
        name: String(asset.name || 'Asset'),
      },
    })
    if (!built.ok) bad(built.error)

    const details = built.details
    const rollup = rollupChecks(details.checks)
    const now = new Date().toISOString()
    const eligible = partnerEligible(details)

    const { data: run, error: insErr } = await supabase
      .from('asset_eval_runs')
      .insert({
        org_id: asset.org_id,
        asset_id: asset.id,
        suite: SECURITY_SUITE_ID,
        passed: rollup.passed,
        failed: rollup.failed,
        errored: rollup.errored,
        skipped: rollup.skipped,
        categories: rollup.categories,
        started_at: now,
        completed_at: now,
        details,
      })
      .select('id,suite,passed,failed,errored,skipped,completed_at')
      .single()

    if (insErr || !run) {
      console.error('record-partner-eval insert', insErr)
      bad('Could not record the lab result.', 500)
    }

    await writeAudit(supabase, {
      org_id: asset.org_id,
      user_id: user.id,
      action: 'partner_eval_recorded',
      entity_type: 'ai_system',
      entity_id: asset.id,
      changes: {
        _system_name: asset.name,
        suite: SECURITY_SUITE_ID,
        run_id: run.id,
        environment: details.environment,
        partner_id: details.partner?.id,
        report_id: details.partner?.report_id,
        passed: rollup.passed,
        failed: rollup.failed,
        errored: rollup.errored,
        skipped: rollup.skipped,
      },
    })

    try {
      await supabase.rpc('run_control_tests', {
        p_org_id: asset.org_id,
        p_system_id: asset.id,
        p_source: 'manual',
      })
    } catch (e) {
      console.error('record-partner-eval freshness refresh', e)
    }

    const learning = details.environment === 'simulated'
    const cleanPass = rollup.failed === 0 && rollup.errored === 0 && rollup.passed > 0
    return json({
      ok: true,
      run,
      suite: SECURITY_SUITE_ID,
      environment: details.environment,
      compliance_eligible: eligible && cleanPass,
      message: learning
        ? 'Lab result recorded as a learning run. Demo organisations stay inconclusive for Control 9.'
        : eligible && cleanPass
          ? 'Lab result recorded. Check freshness, then file platform evidence if it passes.'
          : 'Lab result recorded. Failed or incomplete checks stay on the suite.',
    })
  } catch (e) {
    if (e instanceof Response) return e
    console.error('record-partner-eval', e)
    return json({ ok: false, error: 'Could not record the lab result.' }, 500)
  }
})
