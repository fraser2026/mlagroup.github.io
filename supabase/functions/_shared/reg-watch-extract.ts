/**
 * Registry watcher extraction. Must stay byte-identical with scripts/reg-capture-text.mjs, which
 * captured the stored text: any drift shows up as a false change.
 */
import https from 'node:https'
import { Buffer } from 'node:buffer'

const UA = 'RegAnchor registry capture (MLA Group Ltd)'
const UK_GDPR = 'https://www.legislation.gov.uk/eur/2016/679'
const FETCH_TIMEOUT_MS = 30_000
const SPARQL_TIMEOUT_MS = 45_000
const MAX_PAGE_TEXT = 200_000

export type EuSpec = { type: 'eu'; celex: string; article?: string; para?: number; annex?: string; point?: string; letter?: string }
export type UkSpec = { type: 'uk'; parts: { url: string; id: string }[] }
export type VersionTarget = { key: string; base_celex: string; pinned_celex: string; fingerprint: string | null }
export type EffectsTarget = { key: string; instrument: string; feed_url: string; fingerprint: string | null }
export type FeedTarget = {
  key: string
  source_key: string
  url: string
  kind: 'feed_item' | 'handbook_notice'
  title_includes: string | null
  fingerprint: string | null
}
export type WatchTargets = {
  requirements: { key: string; spec: EuSpec | UkSpec; hash: string | null }[]
  pages: { key: string; url: string; hash: string | null }[]
  versions?: VersionTarget[]
  effects?: EffectsTarget[]
  feeds?: FeedTarget[]
}
export type WatchResult = {
  target: 'requirement' | 'page' | 'version' | 'effects' | 'feed'
  key: string
  ok: boolean
  hash?: string
  text?: string
  url?: string
  error?: string
  kind?: 'feed_item' | 'handbook_notice'
  target_key?: string
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
}

const tidy = (s: string) => s.replace(/[\u00a0\s]+/g, ' ').trim()

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// legislation.gov.uk's firewall answers Deno fetch with an empty 202 challenge but serves HTTP/1.1 clients.
function getHttp1(url: string, accept: string, redirects = 3): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'eng' }, timeout: FETCH_TIMEOUT_MS }, (res) => {
      const status = res.statusCode || 0
      if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
        res.resume()
        getHttp1(new URL(res.headers.location, url).toString(), accept, redirects - 1).then(resolve, reject)
        return
      }
      const chunks: Uint8Array[] = []
      res.on('data', (c: Uint8Array) => chunks.push(c))
      res.on('end', () => resolve({ status, body: Buffer.concat(chunks).toString('utf8') }))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('Timed out')))
    req.on('error', reject)
  })
}

async function get(url: string, accept: string): Promise<string> {
  let last = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'eng' },
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (res.headers.get('x-amzn-waf-action') === 'challenge') {
        await res.body?.cancel()
        const alt = await getHttp1(url, accept)
        if (alt.status === 200 && alt.body.length > 0) return alt.body
        last = `challenged, HTTP/1.1 fallback returned ${alt.status}`
      } else if (res.ok) {
        const body = await res.text()
        if (body.length > 0) return body
        last = 'empty response'
      } else {
        last = `HTTP ${res.status}`
      }
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
    }
    await sleep(1500 * attempt)
  }
  throw new Error(`Fetch failed (${last}): ${url}`)
}

// ------------------------------------------------------------------ EU (CELLAR XHTML)

const euDocs = new Map<string, Promise<string[]>>()
function euLines(celex: string): Promise<string[]> {
  if (!euDocs.has(celex)) {
    euDocs.set(celex, (async () => {
      const html = await get(`http://publications.europa.eu/resource/celex/${celex}`, 'application/xhtml+xml, text/html;q=0.9')
      let h = html.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
      h = h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n').replace(/<td[^>]*>/gi, ' ')
      h = decode(h.replace(/<[^>]+>/g, ''))
      return h
        .split('\n')
        .map((l) => tidy(l.replace(/▼[A-Z]\d*/g, '').replace(/[◄►]/g, '')))
        .filter(Boolean)
    })())
  }
  return euDocs.get(celex)!
}

const ARTICLE_HEAD = /^Article \d+[a-z]?$/
const BLOCK_HEAD = /^(CHAPTER|SECTION|TITLE|ANNEX) [IVXLC\d]+[a-z]?$/i

function euArticle(lines: string[], n: string): string[] {
  const start = lines.findIndex((l) => l === `Article ${n}`)
  if (start < 0) throw new Error(`Article ${n} not found`)
  let end = start + 1
  while (end < lines.length && !ARTICLE_HEAD.test(lines[end]) && !BLOCK_HEAD.test(lines[end])) end++
  return lines.slice(start, end)
}

function euParagraph(article: string[], p: number): string[] {
  const head = article.slice(0, 2)
  const body = article.slice(2)
  const start = body.findIndex((l) => new RegExp(`^${p}\\.( |$)`).test(l))
  if (start < 0) throw new Error(`Paragraph ${p} not found in ${head[0]}`)
  let end = start + 1
  while (end < body.length && !new RegExp(`^${p + 1}\\.( |$)`).test(body[end])) end++
  return [...head, ...body.slice(start, end)]
}

function euAnnexPoint(lines: string[], annex: string, point: string, letter?: string): string[] {
  const start = lines.findIndex((l) => l === `ANNEX ${annex}`)
  if (start < 0) throw new Error(`Annex ${annex} not found`)
  let end = start + 1
  while (end < lines.length && !/^ANNEX [IVXLC]+$/.test(lines[end])) end++
  const annexLines = lines.slice(start, end)
  const ps = annexLines.findIndex((l) => new RegExp(`^${point}\\.( |$)`).test(l))
  if (ps < 0) throw new Error(`Annex ${annex} point ${point} not found`)
  let pe = ps + 1
  while (pe < annexLines.length && !new RegExp(`^${Number(point) + 1}\\.( |$)`).test(annexLines[pe])) pe++
  const pointLines = annexLines.slice(ps, pe)
  if (!letter) return [`Annex ${annex}`, ...pointLines]
  const next = String.fromCharCode(letter.charCodeAt(0) + 1)
  const firstLetter = pointLines.findIndex((l) => /^\([a-z]\)/.test(l))
  const leadIn = pointLines.slice(0, firstLetter < 0 ? 1 : firstLetter)
  const ls = pointLines.findIndex((l) => l.startsWith(`(${letter})`))
  if (ls < 0) throw new Error(`Annex ${annex} point ${point}(${letter}) not found`)
  let le = ls + 1
  while (le < pointLines.length && !pointLines[le].startsWith(`(${next})`)) le++
  return [`Annex ${annex}`, ...leadIn, ...pointLines.slice(ls, le)]
}

// Paragraph numbers and point letters sit on their own line in some layouts; join them to their text.
function joinEu(lines: string[]): string {
  const out: string[] = []
  for (const l of lines) {
    const prev = out[out.length - 1]
    if (prev !== undefined && /^(\d+\.|\([a-z0-9]+\))$/.test(prev)) out[out.length - 1] = `${prev} ${l}`
    else out.push(l)
  }
  return out.join('\n')
}

async function captureEu(spec: EuSpec): Promise<{ text: string; url: string }> {
  const lines = await euLines(spec.celex)
  let out: string[]
  if (spec.annex) out = euAnnexPoint(lines, spec.annex, String(spec.point), spec.letter)
  else {
    const art = euArticle(lines, String(spec.article))
    out = spec.para ? euParagraph(art, Number(spec.para)) : art
  }
  return { text: joinEu(out), url: `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${spec.celex}` }
}

// ------------------------------------------------------------------ UK (legislation.gov.uk XML)

function ukProvision(xml: string, id: string): string {
  const at = xml.indexOf(`id="${id}"`)
  if (at < 0) throw new Error(`${id} not found`)
  const p1 = xml.lastIndexOf('<P1 ', at)
  const p1End = xml.indexOf('</P1>', at)
  const group = xml.lastIndexOf('<P1group', p1)
  const titleMatch = group >= 0 ? /<Title>([\s\S]*?)<\/Title>/.exec(xml.slice(group, p1)) : null
  const title = titleMatch ? tidy(decode(titleMatch[1].replace(/<[^>]+>/g, ''))) : ''
  let body = xml.slice(p1, p1End)
  // Acts omit punctuation attributes; their subsections and paragraphs print in brackets.
  let n = 0
  body = body.replace(/<Pnumber([^>]*)>([\s\S]*?)<\/Pnumber>/g, (_, attrs: string, inner: string) => {
    const first = n++ === 0
    const label = inner.replace(/<[^>]+>/g, '').trim()
    const bare = first || /PuncBefore=|PuncAfter=/.test(attrs) || /[.)]$/.test(label)
    const before = /PuncBefore="([^"]*)"/.exec(attrs)?.[1] ?? (bare ? '' : '(')
    const after = /PuncAfter="([^"]*)"/.exec(attrs)?.[1] ?? (bare ? '' : ')')
    return `\n${before}${label}${after}${first && /^Article /.test(label) ? '\n' : ' '}`
  })
  body = body.replace(/<FootnoteRef[^>]*\/>|<CommentaryRef[^>]*\/>/g, '')
  body = body.replace(/<\/Text>/g, '\n')
  const lines = decode(body.replace(/<[^>]+>/g, '')).split('\n').map(tidy).filter(Boolean)
  const joined: string[] = []
  for (const l of lines) {
    const prev = joined[joined.length - 1]
    if (prev !== undefined && /^(\(?[0-9a-z]+[.)]|\d+[A-Z]?)$/.test(prev)) joined[joined.length - 1] = `${prev} ${l}`
    else joined.push(l)
  }
  return [title, ...joined].filter(Boolean).join('\n')
}

const ukDocs = new Map<string, string>()
async function captureUk(spec: UkSpec): Promise<{ text: string; url: string }> {
  const texts: string[] = []
  for (const p of spec.parts) {
    if (!ukDocs.has(p.url)) {
      ukDocs.set(p.url, await get(`${p.url}/data.xml`, 'application/xml'))
      await sleep(750)
    }
    texts.push(ukProvision(ukDocs.get(p.url)!, p.id))
  }
  return { text: texts.join('\n\n'), url: spec.parts.length === 1 ? spec.parts[0].url : `${UK_GDPR}/chapter/III/section/4A` }
}

// ------------------------------------------------------------------ EU consolidated versions (CELLAR SPARQL)

const SPARQL_URL = 'https://publications.europa.eu/webapi/rdf/sparql'

/** Newest consolidated CELEX for a base such as 02024R1689. Falls back to the pinned id if SPARQL is empty. */
async function latestConsolidation(baseCelex: string, pinnedCelex: string): Promise<string> {
  const query = `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
SELECT DISTINCT ?celex WHERE {
  ?s cdm:resource_legal_id_celex ?celex .
  FILTER(STRSTARTS(STR(?celex), "${baseCelex}"))
}
ORDER BY DESC(?celex)
LIMIT 5`
  const body = `query=${encodeURIComponent(query)}&format=${encodeURIComponent('application/sparql-results+json')}`
  let last = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(SPARQL_URL, {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/sparql-results+json',
        },
        body,
        signal: AbortSignal.timeout(SPARQL_TIMEOUT_MS),
      })
      if (!res.ok) {
        last = `HTTP ${res.status}`
      } else {
        const json = await res.json() as {
          results?: { bindings?: { celex?: { value?: string } }[] }
        }
        const values = (json.results?.bindings || [])
          .map((b) => b.celex?.value)
          .filter((v): v is string => Boolean(v))
        if (values.length) return values[0]
        last = 'no bindings'
        break
      }
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
    }
    await sleep(2000 * attempt)
  }
  if (last && last !== 'no bindings') throw new Error(`CELLAR SPARQL failed (${last}) for ${baseCelex}`)
  return pinnedCelex
}

function versionSummary(base: string, pinned: string, latest: string): string {
  if (latest === pinned) {
    return `Pinned CELEX ${pinned} is still the latest consolidation of ${base}.`
  }
  // Original-act pins (3…) often differ from the matching day-one consolidation (0…-date)
  // without a material amendment. The watcher still records the CELLAR id; humans decide.
  return [
    `CELLAR latest consolidation for ${base}: ${latest}`,
    `Pinned in the registry: ${pinned}`,
    `EUR-Lex: https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${latest}`,
    'Accept only acknowledges this CELEX for the watcher. Re-capture requirement text with scripts/reg-capture-text.mjs before publishing.',
  ].join('\n')
}

// ------------------------------------------------------------------ Atom / RSS (UK effects + regulator feeds)

type FeedEntry = { id: string; title: string; link: string; updated: string; categories: string[] }

function xmlTag(block: string, tag: string): string {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block)
  if (!m) return ''
  return tidy(decode(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')))
}

function xmlAttr(block: string, tag: string, attr: string): string {
  const m = new RegExp(`<${tag}[^>]*\\s${attr}="([^"]+)"`, 'i').exec(block)
  return m?.[1] || ''
}

function parseFeedEntries(xml: string): FeedEntry[] {
  const chunks = xml.match(/<entry\b[\s\S]*?<\/entry>|<item\b[\s\S]*?<\/item>/gi) || []
  return chunks.map((block, i) => {
    const id = xmlTag(block, 'id') || xmlTag(block, 'guid') || xmlAttr(block, 'link', 'href') || xmlTag(block, 'link') || `entry-${i}`
    const title = xmlTag(block, 'title') || 'Untitled'
    const link = xmlAttr(block, 'link', 'href') || xmlTag(block, 'link') || ''
    const updated = xmlTag(block, 'updated') || xmlTag(block, 'published') || xmlTag(block, 'pubDate') || ''
    const categories = [...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)]
      .map((m) => tidy(decode(m[1].replace(/<[^>]+>/g, ' '))))
      .filter(Boolean)
    return { id, title, link, updated, categories }
  })
}

function filterEntries(entries: FeedEntry[], titleIncludes: string | null): FeedEntry[] {
  if (!titleIncludes) return entries
  const needle = titleIncludes.toLowerCase()
  return entries.filter((e) => {
    if (e.title.toLowerCase().includes(needle)) return true
    return e.categories.some((c) => c.toLowerCase().includes(needle))
  })
}

function feedFingerprint(entries: FeedEntry[]): Promise<string> {
  const ids = [...new Set(entries.map((e) => e.id))].sort()
  return sha256(ids.join('\n'))
}

function feedSummary(heading: string, entries: FeedEntry[], limit = 25): string {
  const lines = [`${heading} (${entries.length} entr${entries.length === 1 ? 'y' : 'ies'})`]
  for (const e of entries.slice(0, limit)) {
    lines.push(`- ${e.title}${e.updated ? ` · ${e.updated}` : ''}${e.link ? `\n  ${e.link}` : ''}`)
  }
  if (entries.length > limit) lines.push(`… and ${entries.length - limit} more`)
  return lines.join('\n')
}

// ------------------------------------------------------------------ guidance pages

/** Main text of a regulator page, one block per line, without navigation, forms or scripts. */
function pageText(html: string): string {
  const h = html.replace(/<(script|style|noscript|svg|head|nav|header|footer|form)\b[\s\S]*?<\/\1>/gi, ' ')
  // Without <main>, the longest <article> is the document; shorter ones are carousels and teasers.
  const textLength = (s: string) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, '').length
  const main = /<main\b[\s\S]*?<\/main>/i.exec(h)?.[0] ??
    (h.match(/<article\b[\s\S]*?<\/article>/gi) || []).sort((a, b) => textLength(b) - textLength(a))[0]
  if (!main) throw new Error('No main content found on the page')
  const blocks = main
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h\d|table|section|dd|dt|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  const text = decode(blocks).split('\n').map(tidy).filter(Boolean).join('\n')
  if (text.length < 200) throw new Error(`Page text suspiciously short (${text.length} chars)`)
  return text.slice(0, MAX_PAGE_TEXT)
}

// ------------------------------------------------------------------ run

export async function checkTargets(targets: WatchTargets): Promise<WatchResult[]> {
  // A warm worker keeps module state; every run must read the sources afresh.
  euDocs.clear()
  ukDocs.clear()
  const results: WatchResult[] = []

  const eu = targets.requirements.filter((r) => r.spec?.type === 'eu')
  const uk = targets.requirements.filter((r) => r.spec?.type === 'uk')

  await Promise.all(eu.map(async (r) => {
    try {
      const { text, url } = await captureEu(r.spec as EuSpec)
      if (text.length < 80) throw new Error(`Suspiciously short (${text.length} chars)`)
      results.push({ target: 'requirement', key: r.key, ok: true, hash: await sha256(text), text, url })
    } catch (e) {
      results.push({ target: 'requirement', key: r.key, ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  }))

  // legislation.gov.uk asks for gentle access: one request at a time.
  for (const r of uk) {
    try {
      const { text, url } = await captureUk(r.spec as UkSpec)
      if (text.length < 80) throw new Error(`Suspiciously short (${text.length} chars)`)
      results.push({ target: 'requirement', key: r.key, ok: true, hash: await sha256(text), text, url })
    } catch (e) {
      results.push({ target: 'requirement', key: r.key, ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  }

  await Promise.all(targets.pages.map(async (p) => {
    try {
      const text = pageText(await get(p.url, 'text/html'))
      results.push({ target: 'page', key: p.key, ok: true, hash: await sha256(text), text, url: p.url })
    } catch (e) {
      results.push({ target: 'page', key: p.key, ok: false, url: p.url, error: e instanceof Error ? e.message : String(e) })
    }
  }))

  for (const v of targets.versions || []) {
    try {
      const latest = await latestConsolidation(v.base_celex, v.pinned_celex)
      const text = versionSummary(v.base_celex, v.pinned_celex, latest)
      results.push({
        target: 'version',
        key: v.key,
        ok: true,
        hash: latest,
        text,
        url: `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${latest}`,
        target_key: v.base_celex,
      })
    } catch (e) {
      results.push({
        target: 'version',
        key: v.key,
        ok: false,
        target_key: v.base_celex,
        error: e instanceof Error ? e.message : String(e),
      })
    }
  }

  for (const e of targets.effects || []) {
    try {
      const xml = await get(e.feed_url, 'application/atom+xml, application/xml, text/xml;q=0.9,*/*;q=0.8')
      const entries = parseFeedEntries(xml)
      const hash = await feedFingerprint(entries)
      results.push({
        target: 'effects',
        key: e.key,
        ok: true,
        hash,
        text: feedSummary(`Unapplied effects for ${e.instrument}`, entries),
        url: e.feed_url,
        target_key: e.instrument,
      })
      await sleep(750)
    } catch (err) {
      results.push({
        target: 'effects',
        key: e.key,
        ok: false,
        url: e.feed_url,
        target_key: e.instrument,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  for (const f of targets.feeds || []) {
    try {
      const xml = await get(f.url, 'application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9,*/*;q=0.8')
      const entries = filterEntries(parseFeedEntries(xml), f.title_includes)
      const hash = await feedFingerprint(entries)
      const label = f.kind === 'handbook_notice'
        ? `FCA Handbook Notices from ${f.url}`
        : `Feed items from ${f.url}`
      results.push({
        target: 'feed',
        key: f.key,
        ok: true,
        hash,
        text: feedSummary(label, entries),
        url: f.url,
        kind: f.kind,
      })
      await sleep(500)
    } catch (err) {
      results.push({
        target: 'feed',
        key: f.key,
        ok: false,
        url: f.url,
        kind: f.kind,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return results
}

export type WatchComparison = {
  summary: { match: number; differs: number; no_baseline: number; failed: number }
  rows: { target: string; key: string; status: 'match' | 'differs' | 'no_baseline' | 'failed'; length?: number; error?: string }[]
}

export function compareWithRegistry(targets: WatchTargets, results: WatchResult[]): WatchComparison {
  const stored = new Map<string, string | null>()
  for (const r of targets.requirements) stored.set(`requirement:${r.key}`, r.hash)
  for (const p of targets.pages) stored.set(`page:${p.key}`, p.hash)
  for (const v of targets.versions || []) stored.set(`version:${v.key}`, v.fingerprint)
  for (const e of targets.effects || []) stored.set(`effects:${e.key}`, e.fingerprint)
  for (const f of targets.feeds || []) stored.set(`feed:${f.key}`, f.fingerprint)
  const rows = results.map((r) => {
    const was = stored.get(`${r.target}:${r.key}`) ?? null
    const status = !r.ok ? 'failed' as const : was === null ? 'no_baseline' as const : was === r.hash ? 'match' as const : 'differs' as const
    return { target: r.target, key: r.key, status, length: r.text?.length, error: r.error }
  })
  const count = (s: string) => rows.filter((r) => r.status === s).length
  return {
    summary: { match: count('match'), differs: count('differs'), no_baseline: count('no_baseline'), failed: count('failed') },
    rows: rows.sort((a, b) => a.key.localeCompare(b.key)),
  }
}

