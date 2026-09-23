import fs from 'fs'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)

async function loadPdfjs() {
  try {
    return await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch {
    const { execSync } = await import('child_process')
    execSync('npm install --no-save pdfjs-dist@4.10.38', { stdio: 'inherit' })
    return await import('pdfjs-dist/legacy/build/pdf.mjs')
  }
}

const payload = {
  organisation: { id: 't', name: 'Probe Org', sector: 'Test', org_size: '1-10', plan: 'professional', subscription_status: 'active' },
  summary: { composite_score: 44, posture: 'Developing', layers: [], risk: [], counts: { assets: 8 }, observations: ['obs'], score_as_of: new Date().toISOString() },
  assets: Array.from({ length: 8 }, (_, i) => ({
    id: 'a' + i, name: 'Asset ' + i, description: 'd', provider_slug: 'openai', model_name: 'gpt-4.1',
    risk_tier: 'limited', lifecycle: 'production', system_owner: 'Owner', department: 'Dept',
    purpose_category: 'internal_automation', connection_status: 'connected',
  })),
  assessments: [], policies: [], frameworks: { custom: [], custom_controls: [], obligations: [] },
  controls: [], evidence: [], activity: [], members: [],
  accountability: { org_roles: [], asset_owners: [] }, approvals: [],
  meta: {
    dossier_id: 'RAD-PROBE-FIX2', generated_at: new Date().toISOString(),
    snapshot_hash: 'fix2aaaaaaaaaa', catalogue_hash: 'catfix2aaaaaaaa',
    methodology_version_label: '2026.09.16', generator_version: '2.5.2-fix2',
  },
}

const r = await fetch('https://mla-pdf-service.onrender.com/render-dossier', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
})
const buf = Buffer.from(await r.arrayBuffer())
fs.writeFileSync('tools/_live-dossier-fix2.pdf', buf)
console.log('status', r.status, 'bytes', buf.length)
if (r.status !== 200) {
  console.log(buf.toString('utf8').slice(0, 500))
  process.exit(1)
}

const pdfjs = await loadPdfjs()
const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true }).promise
console.log('pages', doc.numPages)
const pageH = (await doc.getPage(2)).getViewport({ scale: 1 }).height

for (const i of [2, 3, Math.min(5, doc.numPages)]) {
  const page = await doc.getPage(i)
  const tc = await page.getTextContent()
  const items = tc.items.map((it) => ({
    str: it.str,
    x: it.transform[4],
    y: it.transform[5],
  }))
  const conf = items.find((it) => /Confidential/i.test(it.str))
  const body = items.find((it) => /Executive|Contents|Organisation|Asset inventory|AI asset/i.test(it.str) && !/Confidential/i.test(it.str))
  const foot = items.find((it) => /^Page$/i.test(it.str) || /out of/i.test(it.str))
  console.log('page', i, {
    pageH: Math.round(pageH),
    confY: conf ? Math.round(conf.y) : null,
    bodyY: body ? Math.round(body.y) : null,
    bodyStr: body?.str?.slice(0, 40),
    gapConfToBody: conf && body ? Math.round(conf.y - body.y) : null,
    // In PDF coords y grows upward; header near top has HIGH y. Body below header has LOWER y.
    // Overlap if bodyY is very close to confY (within ~10pt) or body above conf.
    overlapLikely: conf && body ? Math.abs(conf.y - body.y) < 14 : null,
  })
}
