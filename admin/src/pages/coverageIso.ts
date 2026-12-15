/** Graph + isometric layout for the Coverage map architecture scene. */

export type StageStatus = 'live' | 'reserved'

export type CoverageStage = {
  id: string
  label: string
  status: StageStatus
  blurb: string
}

export type CoverageControlLink = {
  requirement_key: string
  citation: string | null
  obligation_key: string | null
  obligation_title: string | null
  framework: string | null
}

export type CoverageControl = {
  id: string
  control_number: number
  title: string
  pillar: string | null
  reference: string | null
  links: CoverageControlLink[]
}

export type CoverageObligation = {
  id: string
  framework: string
  obligation_key: string
  obligation_title: string
  requirement_key: string | null
  citation: string | null
  control_count: number
  controls: { control_number: number; title: string; pillar: string | null }[]
}

export type CoveragePayload = {
  controls: CoverageControl[]
  obligations: CoverageObligation[]
  unmapped_obligation_keys: string[]
  counts: { controls: number; obligations: number; mapped: number; unmapped: number }
  stages: CoverageStage[]
}

export type IsoPoint = { x: number; y: number }

export type IsoNodeKind = 'framework' | 'control' | 'gap' | 'reserved'

export type IsoNode = {
  id: string
  kind: IsoNodeKind
  plane: string
  label: string
  sub: string
  meta?: string
  gap?: boolean
  /** Local coords on plane top (before iso project) */
  lx: number
  ly: number
  /** World after plane offset */
  wx: number
  wy: number
  wz: number
  /** Screen */
  sx: number
  sy: number
  framework?: string
  obligationKeys?: string[]
  requirementKeys?: string[]
  controlNumbers?: number[]
  controlNumber?: number
}

export type IsoEdge = {
  id: string
  from: string
  to: string
  gap?: boolean
}

export type IsoPlane = {
  id: string
  label: string
  blurb: string
  status: StageStatus
  index: string
  ox: number
  oy: number
  oz: number
  w: number
  d: number
  h: number
  top: IsoPoint[]
  left: IsoPoint[]
  right: IsoPoint[]
  front: IsoPoint[]
  /** Deck grid lines projected onto the top face */
  grid: string[]
  /** Back-right rim: accent bar + flush label */
  rimFrom: IsoPoint
  rimTo: IsoPoint
  rimAngle: number
  labelAt: IsoPoint
}

export type IsoGraph = {
  planes: IsoPlane[]
  nodes: IsoNode[]
  edges: IsoEdge[]
  viewBox: string
}

export const FRAMEWORK_LABEL: Record<string, string> = {
  eu_ai_act: 'EU AI Act',
  uk_gdpr: 'UK GDPR',
  eu_gdpr: 'EU GDPR',
  fca: 'FCA',
  pra: 'PRA',
}

/** Chip-tab names (Palantir Ontology-style edge labels). */
export const TAB_LABEL: Record<string, string> = {
  law: 'Requirements',
  duties: 'Obligations',
  work: 'Controls',
  assurance: 'Assurance',
  monitoring: 'Monitoring',
  outputs: 'Outputs',
}

/** Semantic stage accents — restrained, architectural (not neon). */
export const STAGE_ACCENT: Record<string, string> = {
  law: '#38BDF8',
  duties: '#818CF8',
  work: '#34D399',
  assurance: '#334155',
  monitoring: '#334155',
  outputs: '#334155',
}

export function stageAccent(planeId: string) {
  return STAGE_ACCENT[planeId] || '#94A3B8'
}

export const DEFAULT_STAGES: CoverageStage[] = [
  { id: 'law', label: 'Requirements', status: 'live', blurb: 'Watched sources and requirement keys' },
  { id: 'duties', label: 'Obligations', status: 'live', blurb: 'Duties clients see in frameworks' },
  { id: 'work', label: 'Controls', status: 'live', blurb: 'Work to operate and evidence' },
  { id: 'assurance', label: 'Assurance', status: 'reserved', blurb: 'Tests and validation' },
  { id: 'monitoring', label: 'Monitoring', status: 'reserved', blurb: 'Gateway evidence for controls' },
  { id: 'outputs', label: 'Outputs', status: 'reserved', blurb: 'Dossiers, notices, API' },
]

const COS = 0.8660254037844386
const SIN = 0.5

export function frameworkLabel(key: string) {
  return FRAMEWORK_LABEL[key] || key.replace(/_/g, ' ')
}

export function project(x: number, y: number, z: number): IsoPoint {
  return {
    x: (x - y) * COS,
    y: (x + y) * SIN - z,
  }
}

function poly(points: IsoPoint[]) {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
}

export function planeFaces(ox: number, oy: number, oz: number, w: number, d: number, h: number) {
  const t0 = project(ox, oy, oz + h)
  const t1 = project(ox + w, oy, oz + h)
  const t2 = project(ox + w, oy + d, oz + h)
  const t3 = project(ox, oy + d, oz + h)
  const b0 = project(ox, oy, oz)
  const b1 = project(ox + w, oy, oz)
  const b2 = project(ox + w, oy + d, oz)
  const b3 = project(ox, oy + d, oz)
  return {
    top: [t0, t1, t2, t3],
    left: [t3, t2, b2, b3],
    right: [t1, t2, b2, b1],
    front: [t0, t1, b1, b0],
    poly,
  }
}

/**
 * Layout: three live slabs in cascade, then three reserved ghosts.
 * Extra top margin so the stack clears the viewport edge.
 */
const PLANE_LAYOUT: Record<
  string,
  { ox: number; oy: number; oz: number; w: number; d: number; h: number }
> = {
  law: { ox: 40, oy: 40, oz: 0, w: 300, d: 280, h: 26 },
  duties: { ox: 400, oy: 100, oz: 0, w: 320, d: 300, h: 26 },
  work: { ox: 780, oy: 160, oz: 0, w: 340, d: 300, h: 26 },
  assurance: { ox: 1180, oy: 60, oz: -8, w: 180, d: 130, h: 8 },
  monitoring: { ox: 1180, oy: 230, oz: -8, w: 180, d: 130, h: 8 },
  outputs: { ox: 1410, oy: 140, oz: -14, w: 160, d: 150, h: 8 },
}

/** Keep tiles clear of the back-right rim label. */
const BACK_RIM_CLEAR = 48

function deckGrid(ox: number, oy: number, oz: number, w: number, d: number, h: number, step = 36): string[] {
  const z = oz + h
  const lines: string[] = []
  for (let x = step; x < w; x += step) {
    const a = project(ox + x, oy + 8, z)
    const b = project(ox + x, oy + d - 8, z)
    lines.push(`M${a.x.toFixed(1)} ${a.y.toFixed(1)} L${b.x.toFixed(1)} ${b.y.toFixed(1)}`)
  }
  for (let y = step; y < d; y += step) {
    const a = project(ox + 8, oy + y, z)
    const b = project(ox + w - 8, oy + y, z)
    lines.push(`M${a.x.toFixed(1)} ${a.y.toFixed(1)} L${b.x.toFixed(1)} ${b.y.toFixed(1)}`)
  }
  return lines
}

/** Back-right rim of the top deck — accent bar + flush label along the far edge. */
function rimLabel(ox: number, oy: number, oz: number, w: number, h: number) {
  const z = oz + h + 0.5
  // Back edge runs ox → ox+w at oy; sit just inside that bezel on the right half
  const rimY = oy + 6
  const from = project(ox + w * 0.38, rimY, z)
  const to = project(ox + w - 10, rimY, z)
  const mid = project(ox + w * 0.7, rimY + 1, z)
  const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI
  return { from, to, mid, angle }
}

function nodeOnPlane(
  planeId: string,
  lx: number,
  ly: number,
  lift = 22,
): { wx: number; wy: number; wz: number; sx: number; sy: number } {
  const p = PLANE_LAYOUT[planeId]
  if (!p) return { wx: lx, wy: ly, wz: lift, sx: 0, sy: 0 }
  const wx = p.ox + lx
  const wy = p.oy + ly
  const wz = p.oz + p.h + lift
  const s = project(wx, wy, wz)
  return { wx, wy, wz, sx: s.x, sy: s.y }
}

export function buildIsoGraph(data: CoveragePayload): IsoGraph {
  const stages = data.stages?.length ? data.stages : DEFAULT_STAGES

  const planes: IsoPlane[] = stages.map((stage, i) => {
    const L = PLANE_LAYOUT[stage.id] || {
      ox: 40 + i * 200,
      oy: 40,
      oz: 0,
      w: 160,
      d: 120,
      h: 12,
    }
    const faces = planeFaces(L.ox, L.oy, L.oz, L.w, L.d, L.h)
    const tabName = TAB_LABEL[stage.id] || stage.label
    const rim = rimLabel(L.ox, L.oy, L.oz, L.w, L.h)
    const grid =
      stage.status === 'live' ? deckGrid(L.ox, L.oy, L.oz, L.w, L.d, L.h) : []
    return {
      id: stage.id,
      label: tabName,
      blurb: stage.blurb,
      status: stage.status,
      index: String(i + 1).padStart(2, '0'),
      ox: L.ox,
      oy: L.oy,
      oz: L.oz,
      w: L.w,
      d: L.d,
      h: L.h,
      top: faces.top,
      left: faces.left,
      right: faces.right,
      front: faces.front,
      grid,
      rimFrom: rim.from,
      rimTo: rim.to,
      rimAngle: rim.angle,
      labelAt: rim.mid,
    }
  })

  const byFw = new Map<string, CoverageObligation[]>()
  for (const o of data.obligations) {
    const list = byFw.get(o.framework) || []
    list.push(o)
    byFw.set(o.framework, list)
  }
  const frameworks = [...byFw.keys()].sort((a, b) => a.localeCompare(b))

  const nodes: IsoNode[] = []
  const edges: IsoEdge[] = []

  // Law + Duties: one framework node each
  frameworks.forEach((fw, i) => {
    const rows = byFw.get(fw) || []
    const mapped = rows.filter((r) => r.control_count > 0).length
    const gaps = rows.length - mapped
    const reqKeys = [
      ...new Set(rows.map((r) => r.requirement_key || r.obligation_key).filter(Boolean)),
    ] as string[]
    const oblKeys = rows.map((r) => r.obligation_key)
    const ctrlNums = [
      ...new Set(rows.flatMap((r) => r.controls.map((c) => c.control_number))),
    ]

    // 2-wide grid behind the front label strip (keeps framework tiles readable)
    const cols = 2
    const col = i % cols
    const row = Math.floor(i / cols)
    const lawLx = 48 + col * 110
    const lawLy = BACK_RIM_CLEAR + 40 + row * 78
    const dutyLx = 52 + col * 118
    const dutyLy = BACK_RIM_CLEAR + 44 + row * 82

    const lawPos = nodeOnPlane('law', lawLx, lawLy, 28)
    nodes.push({
      id: `fw-law:${fw}`,
      kind: 'framework',
      plane: 'law',
      label: frameworkLabel(fw),
      sub: `${reqKeys.length} req`,
      meta: `${rows.length} duties`,
      framework: fw,
      obligationKeys: oblKeys,
      requirementKeys: reqKeys,
      controlNumbers: ctrlNums,
      lx: lawLx,
      ly: lawLy,
      ...lawPos,
    })

    const dutyPos = nodeOnPlane('duties', dutyLx, dutyLy, 28)
    nodes.push({
      id: `fw-duties:${fw}`,
      kind: gaps === rows.length ? 'gap' : 'framework',
      plane: 'duties',
      label: frameworkLabel(fw),
      sub: `${mapped}/${rows.length} mapped`,
      meta: gaps ? `${gaps} gap` : undefined,
      gap: gaps > 0,
      framework: fw,
      obligationKeys: oblKeys,
      requirementKeys: reqKeys,
      controlNumbers: ctrlNums,
      lx: dutyLx,
      ly: dutyLy,
      ...dutyPos,
    })

    edges.push({
      id: `e-fw-${fw}`,
      from: `fw-law:${fw}`,
      to: `fw-duties:${fw}`,
      gap: mapped === 0,
    })
  })

  // Work: control tiles in a grid behind the front label strip
  const controls = [...data.controls].sort((a, b) => a.control_number - b.control_number)
  const ctrlCols = 4
  controls.forEach((c, i) => {
    const col = i % ctrlCols
    const row = Math.floor(i / ctrlCols)
    const lx = 40 + col * 68
    const ly = BACK_RIM_CLEAR + 44 + row * 68
    const pos = nodeOnPlane('work', lx, ly, 30)
    const fwSet = new Set(
      c.links.map((l) => l.framework).filter(Boolean) as string[],
    )
    const oblKeys = c.links.map((l) => l.obligation_key).filter(Boolean) as string[]
    const reqKeys = c.links.map((l) => l.requirement_key).filter(Boolean)

    nodes.push({
      id: `ctrl:${c.control_number}`,
      kind: 'control',
      plane: 'work',
      label: `C${c.control_number}`,
      sub: c.title,
      meta: `${c.links.length} link${c.links.length === 1 ? '' : 's'}`,
      controlNumber: c.control_number,
      obligationKeys: oblKeys,
      requirementKeys: reqKeys,
      controlNumbers: [c.control_number],
      framework: [...fwSet][0],
      lx,
      ly,
      ...pos,
    })

    for (const fw of fwSet) {
      edges.push({
        id: `e-duty-${fw}-c${c.control_number}`,
        from: `fw-duties:${fw}`,
        to: `ctrl:${c.control_number}`,
      })
    }
  })

  // Reserved planes stay empty — titles alone mark the stage (no fake slot tiles).

  // Compute viewBox from projected extents (include front-lip titles)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const padX = 56
  const padY = 40
  for (const pl of planes) {
    for (const p of [...pl.top, ...pl.left, ...pl.right, ...pl.front, pl.rimFrom, pl.rimTo, pl.labelAt]) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  }
  for (const n of nodes) {
    minX = Math.min(minX, n.sx - 36)
    minY = Math.min(minY, n.sy - 28)
    maxX = Math.max(maxX, n.sx + 36)
    maxY = Math.max(maxY, n.sy + 28)
  }

  const vbX = minX - padX
  const vbY = minY - padY - 12
  const vbW = maxX - minX + padX * 2
  const vbH = maxY - minY + padY * 2 + 28

  return {
    planes,
    nodes,
    edges,
    viewBox: `${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`,
  }
}

export function edgePath(from: IsoNode, to: IsoNode) {
  const x1 = from.sx
  const y1 = from.sy
  const x2 = to.sx
  const y2 = to.sy
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2 + 18
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`
}

export type IsoSelection =
  | { kind: 'framework'; framework: string; plane: 'law' | 'duties' }
  | { kind: 'control'; number: number }
  | { kind: 'reserved'; id: string }
  | null

/** Derive a selection payload from a graph node (click or hover preview). */
export function selectionFromNode(n: IsoNode): IsoSelection {
  if (n.kind === 'control' && n.controlNumber != null) {
    return { kind: 'control', number: n.controlNumber }
  }
  if (n.framework) {
    return {
      kind: 'framework',
      framework: n.framework,
      plane: n.plane === 'law' ? 'law' : 'duties',
    }
  }
  if (n.kind === 'reserved' && n.plane) {
    return { kind: 'reserved', id: n.plane }
  }
  return null
}

export function highlightForSelection(
  graph: IsoGraph,
  selection: IsoSelection,
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>()
  const edgeIds = new Set<string>()
  if (!selection) return { nodeIds, edgeIds }

  if (selection.kind === 'framework') {
    const law = `fw-law:${selection.framework}`
    const duties = `fw-duties:${selection.framework}`
    nodeIds.add(law)
    nodeIds.add(duties)
    for (const e of graph.edges) {
      if (e.from === law || e.to === duties || e.from === duties) {
        if (e.from.startsWith('fw-') || e.to.startsWith('ctrl:')) {
          if (e.from === law || e.from === duties || e.to === law || e.to === duties) {
            edgeIds.add(e.id)
            nodeIds.add(e.from)
            nodeIds.add(e.to)
          }
        }
      }
    }
    for (const e of graph.edges) {
      if (e.from === duties && e.to.startsWith('ctrl:')) {
        edgeIds.add(e.id)
        nodeIds.add(e.to)
      }
      if (e.from === law && e.to === duties) edgeIds.add(e.id)
    }
  } else if (selection.kind === 'control') {
    const id = `ctrl:${selection.number}`
    nodeIds.add(id)
    for (const e of graph.edges) {
      if (e.to === id || e.from === id) {
        edgeIds.add(e.id)
        nodeIds.add(e.from)
        nodeIds.add(e.to)
        // also light law twin of duties framework
        if (e.from.startsWith('fw-duties:')) {
          const fw = e.from.slice('fw-duties:'.length)
          nodeIds.add(`fw-law:${fw}`)
          const bridge = graph.edges.find((x) => x.id === `e-fw-${fw}`)
          if (bridge) edgeIds.add(bridge.id)
        }
      }
    }
  } else if (selection.kind === 'reserved') {
    nodeIds.add(`slot:${selection.id}`)
  }

  return { nodeIds, edgeIds }
}
