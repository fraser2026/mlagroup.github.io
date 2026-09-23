import puppeteer from 'puppeteer'
import { readFileSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let html = readFileSync(join(root, 'dossier-template.html'), 'utf8')
try {
  const swoosh = readFileSync(join(root, 'brand', 'dossier-swoosh.svg'), 'utf8')
  const data = `data:image/svg+xml;base64,${Buffer.from(swoosh).toString('base64')}`
  html = html.replaceAll('src="brand/dossier-swoosh.svg"', `src="${data}"`)
} catch (e) {
  console.warn('swoosh inline skipped', e.message)
}

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
})
const page = await browser.newPage()
await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 })
try {
  await page.evaluateHandle('document.fonts.ready')
} catch (_) { /* ignore */ }
await page.waitForFunction(
  () => document.getElementById('dossier')?.children?.length > 0,
  { timeout: 30000 },
)

await page.emulateMediaType('print')
const printMetrics = await page.evaluate(() => {
  const cover = document.querySelector('.cover')
  const swoosh = document.querySelector('.cover-swoosh')
  const sec = document.querySelector('.section')
  const ftr = document.querySelector('.section .page-ftr')
  const cr = cover.getBoundingClientRect()
  const sr = swoosh.getBoundingClientRect()
  const secr = sec.getBoundingClientRect()
  const fr = ftr.getBoundingClientRect()
  const cs = getComputedStyle(cover)
  const ss = getComputedStyle(sec)
  return {
    coverH: Math.round(cr.height),
    coverHcss: cs.height,
    coverMinH: cs.minHeight,
    swooshFlush: Math.abs(Math.min(sr.bottom, cr.bottom) - cr.bottom) < 2,
    sectionH: Math.round(secr.height),
    sectionMinH: ss.minHeight,
    footerFromSectionBottom: Math.round(secr.bottom - fr.bottom),
    expectedA4: Math.round((297 * 96) / 25.4),
  }
})
console.log('print metrics', printMetrics)

const pdf = await page.pdf({
  format: 'A4',
  printBackground: true,
  preferCSSPageSize: true,
  displayHeaderFooter: false,
  margin: { top: '0', right: '0', bottom: '0', left: '0' },
})
writeFileSync(join(root, 'tools', '_dossier-align-smoke.pdf'), pdf)
console.log('wrote', pdf.length, 'bytes')
await browser.close()
