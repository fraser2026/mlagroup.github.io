/**
 * Platform pass: field / metric / section labels must use --ra-text-2, not whisper --ra-text-3.
 * Dates, placeholders, chevrons, kbd, disabled, true timestamps stay tertiary.
 */
const fs = require('fs')
const path = require('path')

const roots = [
  path.join(__dirname, '../app/src'),
  path.join(__dirname, '../admin/src'),
]

/** Selectors that are labels / supporting body wrongly parked on tertiary. */
const UPGRADE =
  /(^|[.\s,>+~#])(label|fieldLabel|metaLabel|statLabel|connMetaLabel|groupTitle|ctrlGroupTitle|workSub|workHint|hint|hintBlock|saveNote|uploadNote|desc|description|facts|drawerSub|panelMeta|slotCopy|ctrlCount|groupCount|statHint|tplMeta|dossierQuiet|memberRole|optionDesc|quiet|muted|fieldBlock|fieldControl\s*>\s*span)\b/i

/** Keep tertiary. */
const KEEP =
  /(placeholder|::placeholder|:disabled|chevron|kbd|sep|icon|Date\b|When\b|tipDate|dayMuted|toneNeutral|neutral\b|youMark|you\b|empty\b|foot\b|ssoKicker|headingChevron|blockIcon|recentIcon|searchIcon|sortGlyph|textBtn:disabled|input:disabled)/i

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.statSync(p)
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === 'dist') continue
      walk(p, out)
    } else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

function patchFile(file) {
  const src = fs.readFileSync(file, 'utf8')
  // Split into rough rule blocks: selector { body }
  let changed = 0
  const out = src.replace(/([^{}@][^{]*)\{([^{}]*)\}/g, (full, selRaw, body) => {
    const sel = selRaw.trim()
    if (!sel || sel.startsWith('@')) return full
    if (!body.includes('var(--ra-text-3)')) return full
    if (KEEP.test(sel)) return full
    if (!UPGRADE.test(sel)) return full
    // Only flip color declarations that use text-3 (leave borders etc.)
    if (!/color:\s*var\(--ra-text-3\)/.test(body)) return full
    const nextBody = body.replace(/color:\s*var\(--ra-text-3\)/g, 'color: var(--ra-text-2)')
    if (nextBody === body) return full
    changed++
    return `${selRaw}{${nextBody}}`
  })
  if (changed && out !== src) {
    fs.writeFileSync(file, out)
  }
  return changed
}

let files = 0
let rules = 0
for (const root of roots) {
  for (const file of walk(root)) {
    const n = patchFile(file)
    if (n) {
      files++
      rules += n
      console.log(`${n}\t${path.relative(path.join(__dirname, '..'), file)}`)
    }
  }
}
console.log(`\nUpdated ${rules} rules in ${files} files`)
