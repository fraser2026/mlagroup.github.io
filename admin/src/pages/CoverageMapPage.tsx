import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, Minus, Plus, RotateCcw } from 'lucide-react'
import {
  BrandLoader,
  Button,
  Notice,
  PageFrame,
  PageHeader,
  StatusLabel,
  type StatusTone,
} from '@ra/ui'
import { usePageChrome } from '@ra/ui/shellChrome'
import { sb } from '../lib/supabase'
import rq from './RequirementsPage.module.css'
import cm from './CoverageMapPage.module.css'
import {
  buildIsoGraph,
  edgePath,
  frameworkLabel,
  highlightForSelection,
  selectionFromNode,
  stageAccent,
  type CoverageObligation,
  type CoveragePayload,
  type IsoNode,
  type IsoSelection,
} from './coverageIso'

type Surface = 'list' | 'map'
type ListView = 'obligations' | 'controls'

const MIN_ZOOM = 0.6
/** High enough for compact viewports to inspect a single tile; large screens still reset to DEFAULT_ZOOM. */
const MAX_ZOOM = 4
/** First-load framing centered on the three live slabs. */
const DEFAULT_ZOOM = 0.85
const PAN_THRESHOLD_PX = 5

type Camera = { x: number; y: number; zoom: number }

function pct(n: number, d: number) {
  if (!d) return '0%'
  return `${Math.round((n / d) * 100)}%`
}

function clampZoom(z: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
}

function nodeBox(n: IsoNode) {
  const w = n.kind === 'control' ? 56 : 78
  const h = n.kind === 'control' ? 44 : 50
  return { x: n.sx - w / 2, y: n.sy - h / 2, w, h }
}

export function CoverageMapPage() {
  usePageChrome({
    title: 'Coverage map',
    breadcrumbs: [{ label: 'Coverage map' }],
  })

  const [data, setData] = useState<CoveragePayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [surface, setSurface] = useState<Surface>('map')
  const [listView, setListView] = useState<ListView>('obligations')
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [selection, setSelection] = useState<IsoSelection>(null)
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null)
  const [listObligation, setListObligation] = useState<string | null>(null)
  const [listControl, setListControl] = useState<number | null>(null)
  const [zoomPct, setZoomPct] = useState(Math.round(DEFAULT_ZOOM * 100))
  const [isPanning, setIsPanning] = useState(false)
  const [flowPulses, setFlowPulses] = useState<{ id: string; d: string; nonce: number }[]>([])

  const boardRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: DEFAULT_ZOOM })
  const nodesByIdRef = useRef<Map<string, IsoNode>>(new Map())
  const edgesRef = useRef<{ id: string; from: string; to: string }[]>([])
  const suppressClickRef = useRef(false)
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lockSelectionRef = useRef<(next: IsoSelection, withPulse: boolean) => void>(() => {})
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
    nodeId: string | null
    planeId: string | null
  } | null>(null)

  const applyCamera = useCallback(() => {
    const c = cameraRef.current
    const el = worldRef.current
    if (!el) return
    el.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.zoom})`
    setZoomPct(Math.round(c.zoom * 100))
  }, [])

  const centerCamera = useCallback(
    (zoom = DEFAULT_ZOOM) => {
      const board = boardRef.current
      const z = clampZoom(zoom)
      if (!board) {
        cameraRef.current = { x: 0, y: 0, zoom: z }
        applyCamera()
        return
      }
      const w = board.clientWidth
      const h = board.clientHeight
      // Bias slightly up so the Requirements→Controls cascade clears the HUD
      cameraRef.current = {
        zoom: z,
        x: ((1 - z) * w) / 2,
        y: ((1 - z) * h) / 2 - h * 0.06,
      }
      applyCamera()
    },
    [applyCamera],
  )

  const setZoomAround = useCallback(
    (nextZoom: number, originClientX?: number, originClientY?: number) => {
      const board = boardRef.current
      const c = cameraRef.current
      const zoom = clampZoom(nextZoom)
      if (!board) {
        c.zoom = zoom
        applyCamera()
        return
      }
      const rect = board.getBoundingClientRect()
      const mx = originClientX != null ? originClientX - rect.left : rect.width / 2
      const my = originClientY != null ? originClientY - rect.top : rect.height / 2
      const wx = (mx - c.x) / c.zoom
      const wy = (my - c.y) / c.zoom
      c.zoom = zoom
      c.x = mx - wx * zoom
      c.y = my - wy * zoom
      applyCamera()
    },
    [applyCamera],
  )

  const resetCamera = useCallback(() => {
    centerCamera(DEFAULT_ZOOM)
  }, [centerCamera])

  const onBoardPointerDown = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return
    const target = ev.target as Element
    if (target.closest(`.${cm.isoHud}`)) return
    const nodeEl = target.closest('[data-iso-node]')
    const planeEl = target.closest('[data-iso-plane]')
    suppressClickRef.current = false
    dragRef.current = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      originX: cameraRef.current.x,
      originY: cameraRef.current.y,
      moved: false,
      nodeId: nodeEl?.getAttribute('data-iso-node') ?? null,
      planeId: planeEl?.getAttribute('data-iso-plane') ?? null,
    }
    // Capture only after the pan threshold so tile clicks are not swallowed.
  }, [])

  const onBoardPointerMove = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== ev.pointerId) return
    const dx = ev.clientX - drag.startX
    const dy = ev.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) > PAN_THRESHOLD_PX) {
      drag.moved = true
      suppressClickRef.current = true
      setIsPanning(true)
      try {
        ev.currentTarget.setPointerCapture(ev.pointerId)
      } catch {
        /* ignore */
      }
    }
    if (!drag.moved) return
    cameraRef.current.x = drag.originX + dx
    cameraRef.current.y = drag.originY + dy
    const el = worldRef.current
    if (el) {
      const c = cameraRef.current
      el.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.zoom})`
    }
  }, [])

  const onBoardPointerUp = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== ev.pointerId) return
    const wasPan = drag.moved
    const { nodeId, planeId } = drag
    dragRef.current = null
    setIsPanning(false)
    if (ev.currentTarget.hasPointerCapture?.(ev.pointerId)) {
      try {
        ev.currentTarget.releasePointerCapture(ev.pointerId)
      } catch {
        /* already released */
      }
    }
    if (wasPan) return
    if (nodeId) {
      const node = nodesByIdRef.current.get(nodeId)
      if (node) {
        const next = selectionFromNode(node)
        if (next) lockSelectionRef.current(next, true)
      }
      return
    }
    if (planeId) {
      lockSelectionRef.current({ kind: 'reserved', id: planeId }, false)
      return
    }
    lockSelectionRef.current(null, false)
    setHoverNodeId(null)
    setFlowPulses([])
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data: raw, error: qErr } = await sb.rpc('reg_admin_coverage_map')
      if (qErr) throw qErr
      const map = raw as CoveragePayload
      setData(map)
      const frameworks = Array.from(new Set(map.obligations.map((o) => o.framework)))
      setOpenGroups(Object.fromEntries(frameworks.map((f) => [f, true])))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the coverage map.')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const graph = useMemo(() => (data ? buildIsoGraph(data) : null), [data])

  useEffect(() => {
    nodesByIdRef.current = new Map((graph?.nodes ?? []).map((n) => [n.id, n]))
    edgesRef.current = graph?.edges ?? []
  }, [graph])

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current)
    }
  }, [])

  const fireLineagePulse = useCallback((next: IsoSelection) => {
    if (!next || !graph) return
    const lit = highlightForSelection(graph, next)
    const nonce = Date.now()
    const pulses: { id: string; d: string; nonce: number }[] = []
    for (const e of graph.edges) {
      if (!lit.edgeIds.has(e.id)) continue
      const from = nodesByIdRef.current.get(e.from)
      const to = nodesByIdRef.current.get(e.to)
      if (!from || !to) continue
      pulses.push({ id: e.id, d: edgePath(from, to), nonce })
    }
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current)
    setFlowPulses(pulses)
    pulseTimerRef.current = setTimeout(() => setFlowPulses([]), 900)
  }, [graph])

  const lockSelection = useCallback(
    (next: IsoSelection, withPulse: boolean) => {
      setSelection(next)
      if (withPulse && next) fireLineagePulse(next)
    },
    [fireLineagePulse],
  )
  lockSelectionRef.current = lockSelection

  useEffect(() => {
    if (surface !== 'map' || !graph) return
    centerCamera(DEFAULT_ZOOM)
  }, [centerCamera, graph, surface])

  useEffect(() => {
    if (surface !== 'map') return
    const board = boardRef.current
    if (!board) return
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault()
      const factor = ev.deltaY < 0 ? 1.08 : 1 / 1.08
      setZoomAround(cameraRef.current.zoom * factor, ev.clientX, ev.clientY)
    }
    board.addEventListener('wheel', onWheel, { passive: false })
    return () => board.removeEventListener('wheel', onWheel)
  }, [setZoomAround, surface, graph])

  const highlight = useMemo(
    () => (graph ? highlightForSelection(graph, selection) : { nodeIds: new Set<string>(), edgeIds: new Set<string>() }),
    [graph, selection],
  )

  const hoverSelection = useMemo(() => {
    if (!graph || !hoverNodeId) return null
    const node = graph.nodes.find((n) => n.id === hoverNodeId)
    return node ? selectionFromNode(node) : null
  }, [graph, hoverNodeId])

  const hoverHighlight = useMemo(
    () =>
      graph && hoverSelection
        ? highlightForSelection(graph, hoverSelection)
        : { nodeIds: new Set<string>(), edgeIds: new Set<string>() },
    [graph, hoverSelection],
  )

  const byFramework = useMemo(() => {
    if (!data) return [] as [string, CoverageObligation[]][]
    const map = new Map<string, CoverageObligation[]>()
    for (const o of data.obligations) {
      const list = map.get(o.framework) || []
      list.push(o)
      map.set(o.framework, list)
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [data])

  const selectedFw =
    selection?.kind === 'framework'
      ? data?.obligations.filter((o) => o.framework === selection.framework) || []
      : []
  const selectedCtrl =
    selection?.kind === 'control'
      ? data?.controls.find((c) => c.control_number === selection.number) || null
      : null
  const selectedOblList = listObligation
    ? data?.obligations.find((o) => o.obligation_key === listObligation) || null
    : null
  const selectedCtrlList = listControl
    ? data?.controls.find((c) => c.control_number === listControl) || null
    : null

  const header = (
    <PageHeader
      title="Coverage map"
      description="Architecture view of how law becomes duties and work. Map is the living diagram; List is the catalogue. Assurance, monitoring and outputs stay reserved until automation lands."
      actions={
        <Button variant="ghost" onClick={() => void load()}>
          Refresh
        </Button>
      }
    />
  )

  if (loading) {
    return (
      <PageFrame>
        {header}
        <BrandLoader fill label="Loading coverage map" />
      </PageFrame>
    )
  }

  if (!data || !graph) {
    return (
      <PageFrame>
        {header}
        {error ? <Notice tone="risk">{error}</Notice> : null}
      </PageFrame>
    )
  }

  const counts = data.counts

  function toggleGroup(key: string) {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function toggleExpand(key: string) {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function onNodeClick(
    n: IsoNode,
    ev: ReactMouseEvent | { stopPropagation: () => void },
    withPulse = false,
  ) {
    ev.stopPropagation()
    if (suppressClickRef.current) return
    const next = selectionFromNode(n)
    // Mouse lock pulses from pointerup; keyboard passes withPulse.
    if (next) lockSelection(next, withPulse)
  }

  function onPlaneClick(planeId: string, status: 'live' | 'reserved', ev: ReactMouseEvent) {
    ev.stopPropagation()
    if (suppressClickRef.current) return
    if (status !== 'reserved') return
    lockSelection({ kind: 'reserved', id: planeId }, false)
  }

  const mapInspector: ReactNode =
    selection?.kind === 'framework' ? (
      <>
        <StatusLabel tone={selectedFw.some((o) => o.control_count === 0) ? 'warn' : 'ok'}>
          {frameworkLabel(selection.framework)}
        </StatusLabel>
        <h3 className={cm.detailTitle}>{frameworkLabel(selection.framework)}</h3>
        <dl className={rq.facts}>
          <dt>Duties</dt>
          <dd>{selectedFw.length}</dd>
          <dt>Mapped</dt>
          <dd>{selectedFw.filter((o) => o.control_count > 0).length}</dd>
          <dt>Gaps</dt>
          <dd>{selectedFw.filter((o) => o.control_count === 0).length}</dd>
          <dt>Sample</dt>
          <dd>
            {selectedFw
              .slice(0, 4)
              .map((o) => o.obligation_title)
              .join(' · ') || '—'}
          </dd>
        </dl>
        <div className={cm.detailActions}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSurface('list')
              setListView('obligations')
            }}
          >
            Open in list
          </Button>
          <Link to="/mappings">
            <Button size="sm">Edit mappings</Button>
          </Link>
        </div>
      </>
    ) : selectedCtrl ? (
      <>
        <StatusLabel tone="ok">Control</StatusLabel>
        <h3 className={cm.detailTitle}>
          {selectedCtrl.control_number}. {selectedCtrl.title}
        </h3>
        <dl className={rq.facts}>
          <dt>Pillar</dt>
          <dd>{selectedCtrl.pillar || '—'}</dd>
          <dt>Linked duties</dt>
          <dd>
            {selectedCtrl.links.length
              ? selectedCtrl.links
                  .map((l) => l.obligation_key || l.requirement_key)
                  .filter(Boolean)
                  .join(' · ')
              : 'None'}
          </dd>
        </dl>
        <div className={cm.detailActions}>
          <Link to="/controls">
            <Button size="sm">Open controls</Button>
          </Link>
          <Link to="/mappings">
            <Button size="sm" variant="ghost">
              Edit mappings
            </Button>
          </Link>
        </div>
        <p className={cm.emptyDetail} style={{ marginTop: 12 }}>
          Monitoring will later attach gateway evidence to this control. Ghost plane is reserved on the diagram.
        </p>
      </>
    ) : selection?.kind === 'reserved' ? (
      <>
        <StatusLabel tone="neutral">Reserved</StatusLabel>
        <h3 className={cm.detailTitle}>
          {selection.id.charAt(0).toUpperCase() + selection.id.slice(1)}
        </h3>
        <p className={cm.emptyDetail}>
          Slot on the architecture for when this stage connects into the catalogue. No invented counts in v1.
        </p>
      </>
    ) : (
      <p className={cm.emptyDetail}>
        Select a plane node to light its path through the methodology. Gaps stay visible as warn-edged tiles with no
        track into Work.
      </p>
    )

  const listInspector: ReactNode = selectedOblList ? (
    <>
      <StatusLabel tone={(selectedOblList.control_count ? 'ok' : 'warn') as StatusTone}>
        {selectedOblList.control_count ? 'Mapped' : 'Gap'}
      </StatusLabel>
      <h3 className={cm.detailTitle}>{selectedOblList.obligation_title}</h3>
      <dl className={rq.facts}>
        <dt>Framework</dt>
        <dd>{frameworkLabel(selectedOblList.framework)}</dd>
        <dt>Obligation</dt>
        <dd className={rq.ident}>{selectedOblList.obligation_key}</dd>
        <dt>Requirement</dt>
        <dd className={rq.ident}>{selectedOblList.requirement_key || '—'}</dd>
        <dt>Controls</dt>
        <dd>
          {selectedOblList.controls.length
            ? selectedOblList.controls.map((c) => `${c.control_number}. ${c.title}`).join(' · ')
            : 'None mapped'}
        </dd>
      </dl>
      <div className={cm.detailActions}>
        {selectedOblList.requirement_key ? (
          <Link to={`/requirements?key=${encodeURIComponent(selectedOblList.requirement_key)}`}>
            <Button size="sm">Open requirement</Button>
          </Link>
        ) : null}
        <Link to="/mappings">
          <Button size="sm" variant="ghost">
            Edit mappings
          </Button>
        </Link>
      </div>
    </>
  ) : selectedCtrlList ? (
    <>
      <StatusLabel tone="ok">Control</StatusLabel>
      <h3 className={cm.detailTitle}>
        {selectedCtrlList.control_number}. {selectedCtrlList.title}
      </h3>
      <dl className={rq.facts}>
        <dt>Pillar</dt>
        <dd>{selectedCtrlList.pillar || '—'}</dd>
        <dt>Linked duties</dt>
        <dd>
          {selectedCtrlList.links.length
            ? selectedCtrlList.links
                .map((l) => l.obligation_key || l.requirement_key)
                .filter(Boolean)
                .join(' · ')
            : 'None'}
        </dd>
      </dl>
      <div className={cm.detailActions}>
        <Link to="/controls">
          <Button size="sm">Open controls</Button>
        </Link>
        <Link to="/mappings">
          <Button size="sm" variant="ghost">
            Edit mappings
          </Button>
        </Link>
      </div>
    </>
  ) : (
    <p className={cm.emptyDetail}>
      Expand a row to inspect a duty or control. Unmapped obligations are the first gaps to close.
    </p>
  )

  const active = highlight.nodeIds.size > 0
  /** Hover preview stays available while a selection is locked (does not overwrite it). */
  const hoverPreviewing = hoverHighlight.nodeIds.size > 0

  function gradientId(edgeId: string) {
    return `raFlowGrad-${edgeId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  }

  function renderFlowPath(
    key: string,
    edgeId: string,
    from: IsoNode,
    to: IsoNode,
    tone: 'active' | 'hover',
  ) {
    const d = edgePath(from, to)
    const gid = gradientId(edgeId)
    const pinFrom = stageAccent(from.plane)
    const pinTo = stageAccent(to.plane)
    return (
      <g key={key} pointerEvents="none">
        <path className={cm.trackFlowBase} d={d} stroke={`url(#${gid})`} />
        <path
          className={tone === 'active' ? cm.trackFlowDash : cm.trackFlowDashHover}
          d={d}
          stroke={`url(#${gid})`}
        />
        <circle cx={from.sx} cy={from.sy} r={2.5} fill={pinFrom} className={cm.trackPin} />
        <circle cx={to.sx} cy={to.sy} r={2.5} fill={pinTo} className={cm.trackPin} />
      </g>
    )
  }

  function planeToneClass(planeId: string) {
    if (planeId === 'law') return cm.toneLaw
    if (planeId === 'duties') return cm.toneDuties
    if (planeId === 'work') return cm.toneWork
    return cm.toneReserved
  }

  function tileBevel(box: { x: number; y: number; w: number; h: number }) {
    const { x, y, w, h } = box
    const r = 4
    return {
      specular: `M${(x + r).toFixed(1)} ${y.toFixed(1)} L${(x + w - r).toFixed(1)} ${y.toFixed(1)} M${x.toFixed(1)} ${(y + r).toFixed(1)} L${x.toFixed(1)} ${(y + h - r).toFixed(1)}`,
      shadow: `M${(x + w).toFixed(1)} ${(y + r).toFixed(1)} L${(x + w).toFixed(1)} ${(y + h - r).toFixed(1)} M${(x + r).toFixed(1)} ${(y + h).toFixed(1)} L${(x + w - r).toFixed(1)} ${(y + h).toFixed(1)}`,
      gapTop: `M${(x + 2).toFixed(1)} ${(y + 0.75).toFixed(1)} L${(x + w - 2).toFixed(1)} ${(y + 0.75).toFixed(1)}`,
    }
  }

  return (
    <PageFrame>
      {header}
      {error ? <Notice tone="risk">{error}</Notice> : null}

      <div className={cm.stats}>
        <div className={cm.stat}>
          <div className={cm.statValue}>{counts.controls}</div>
          <div className={cm.statLabel}>Platform controls</div>
        </div>
        <div className={cm.stat}>
          <div className={cm.statValue}>{counts.obligations}</div>
          <div className={cm.statLabel}>Active obligations</div>
        </div>
        <div className={cm.stat}>
          <div className={cm.statValue}>{pct(counts.mapped, counts.obligations)}</div>
          <div className={cm.statLabel}>Mapped to a control</div>
        </div>
        <div className={cm.stat}>
          <div className={cm.statValue}>{counts.unmapped}</div>
          <div className={cm.statLabel}>Unmapped gaps</div>
        </div>
      </div>

      <div className={cm.toolbar}>
        <div className={cm.modeSwitch} role="group" aria-label="Coverage view">
          <button
            type="button"
            className={surface === 'map' ? `${cm.modeBtn} ${cm.modeBtnActive}` : cm.modeBtn}
            onClick={() => setSurface('map')}
          >
            Map
          </button>
          <button
            type="button"
            className={surface === 'list' ? `${cm.modeBtn} ${cm.modeBtnActive}` : cm.modeBtn}
            onClick={() => setSurface('list')}
          >
            List
          </button>
        </div>
        {surface === 'list' ? (
          <>
            <Button
              size="sm"
              variant={listView === 'obligations' ? undefined : 'ghost'}
              onClick={() => setListView('obligations')}
            >
              By obligation
            </Button>
            <Button
              size="sm"
              variant={listView === 'controls' ? undefined : 'ghost'}
              onClick={() => setListView('controls')}
            >
              By control
            </Button>
          </>
        ) : null}
      </div>

      {surface === 'map' ? (
        <>
          <p className={cm.mapHint}>
            Requirements → Obligations → Controls as layered slates. Click a tile to light its path. Reserved stages
            stay empty until assurance and monitoring connect.
          </p>
          <div className={cm.isoShell}>
            <div
              ref={boardRef}
              className={`${cm.isoBoard} ${cm.isoDark}${isPanning ? ` ${cm.isoBoardPanning}` : ''}`}
              data-coverage-map-dark="true"
              onPointerDown={onBoardPointerDown}
              onPointerMove={onBoardPointerMove}
              onPointerUp={onBoardPointerUp}
              onPointerCancel={onBoardPointerUp}
            >
              <div ref={worldRef} className={cm.isoWorld}>
                <svg
                  className={cm.isoSvg}
                  viewBox={graph.viewBox}
                  preserveAspectRatio="xMidYMid meet"
                  role="img"
                  aria-label="Methodology architecture"
                >
                  <defs>
                    <linearGradient id="raTileFace" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="rgba(255,255,255,0.12)" />
                      <stop offset="45%" stopColor="rgba(255,255,255,0.03)" />
                      <stop offset="100%" stopColor="rgba(0,0,0,0.22)" />
                    </linearGradient>
                    {graph.edges.map((e) => {
                      const from = graph.nodes.find((n) => n.id === e.from)
                      const to = graph.nodes.find((n) => n.id === e.to)
                      if (!from || !to) return null
                      return (
                        <linearGradient
                          key={`grad-${e.id}`}
                          id={gradientId(e.id)}
                          gradientUnits="userSpaceOnUse"
                          x1={from.sx}
                          y1={from.sy}
                          x2={to.sx}
                          y2={to.sy}
                        >
                          <stop offset="0%" stopColor={stageAccent(from.plane)} />
                          <stop offset="100%" stopColor={stageAccent(to.plane)} />
                        </linearGradient>
                      )
                    })}
                  </defs>

                  {[...graph.planes]
                    .sort((a, b) => a.oy + a.ox - (b.oy + b.ox))
                    .map((pl) => {
                      const reserved = pl.status === 'reserved'
                      const top = pl.top.map((p) => `${p.x},${p.y}`).join(' ')
                      const left = pl.left.map((p) => `${p.x},${p.y}`).join(' ')
                      const right = pl.right.map((p) => `${p.x},${p.y}`).join(' ')
                      const front = pl.front.map((p) => `${p.x},${p.y}`).join(' ')
                      // Top-face specular (back→right) + bevel (front edge)
                      const specular = `M${pl.top[0].x.toFixed(1)} ${pl.top[0].y.toFixed(1)} L${pl.top[1].x.toFixed(1)} ${pl.top[1].y.toFixed(1)}`
                      const bevel = `M${pl.top[1].x.toFixed(1)} ${pl.top[1].y.toFixed(1)} L${pl.top[2].x.toFixed(1)} ${pl.top[2].y.toFixed(1)} L${pl.top[3].x.toFixed(1)} ${pl.top[3].y.toFixed(1)}`
                      return (
                        <g
                          key={pl.id}
                          data-iso-plane={pl.id}
                          className={[
                            reserved ? cm.planeReserved : '',
                            planeToneClass(pl.id),
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onClick={
                            reserved ? (ev) => onPlaneClick(pl.id, pl.status, ev) : undefined
                          }
                          style={reserved ? { cursor: 'pointer' } : undefined}
                        >
                          <polygon className={cm.planeSide} points={left} />
                          <polygon className={`${cm.planeSide} ${cm.planeSideRight}`} points={right} />
                          <polygon className={`${cm.planeSide} ${cm.planeFront}`} points={front} />
                          <polygon
                            className={reserved ? cm.planeTop : `${cm.planeTop} ${cm.planeTopLive}`}
                            points={top}
                          />
                          {pl.grid.map((d, gi) => (
                            <path key={`${pl.id}-g${gi}`} className={cm.planeGrid} d={d} />
                          ))}
                          {!reserved ? (
                            <>
                              <path className={cm.planeSpecular} d={specular} />
                              <path className={cm.planeBevel} d={bevel} />
                            </>
                          ) : null}
                        </g>
                      )
                    })}

                  {(() => {
                    const work = graph.planes.find((p) => p.id === 'work')
                    const ass = graph.planes.find((p) => p.id === 'assurance')
                    const mon = graph.planes.find((p) => p.id === 'monitoring')
                    const out = graph.planes.find((p) => p.id === 'outputs')
                    if (!work || !ass || !mon) return null
                    const origin = work.top[1]
                    const assMid = {
                      x: (ass.top[0].x + ass.top[2].x) / 2,
                      y: (ass.top[0].y + ass.top[2].y) / 2,
                    }
                    const monMid = {
                      x: (mon.top[0].x + mon.top[2].x) / 2,
                      y: (mon.top[0].y + mon.top[2].y) / 2,
                    }
                    return (
                      <>
                        <path
                          className={cm.trackGhost}
                          d={`M${origin.x} ${origin.y} Q${(origin.x + assMid.x) / 2} ${(origin.y + assMid.y) / 2 - 16} ${assMid.x} ${assMid.y}`}
                        />
                        <path
                          className={cm.trackGhost}
                          d={`M${origin.x} ${origin.y} Q${(origin.x + monMid.x) / 2} ${(origin.y + monMid.y) / 2 + 16} ${monMid.x} ${monMid.y}`}
                        />
                        {out ? (
                          <path
                            className={cm.trackGhost}
                            d={`M${((assMid.x + monMid.x) / 2).toFixed(1)} ${((assMid.y + monMid.y) / 2).toFixed(1)} Q${(((assMid.x + monMid.x) / 2 + out.top[0].x) / 2).toFixed(1)} ${(((assMid.y + monMid.y) / 2 + out.top[0].y) / 2).toFixed(1)} ${out.top[0].x.toFixed(1)} ${out.top[0].y.toFixed(1)}`}
                          />
                        ) : null}
                      </>
                    )
                  })()}

                  {/* Ambient structural lineage (always on, ultra-subtle gradients) */}
                  {graph.edges.map((e) => {
                    const from = graph.nodes.find((n) => n.id === e.from)
                    const to = graph.nodes.find((n) => n.id === e.to)
                    if (!from || !to) return null
                    return (
                      <path
                        key={`amb-${e.id}`}
                        className={cm.trackAmbient}
                        d={edgePath(from, to)}
                        stroke={`url(#${gradientId(e.id)})`}
                      />
                    )
                  })}

                  {/* Hover preview flow (does not clear a locked selection) */}
                  {hoverPreviewing
                    ? graph.edges.map((e) => {
                        if (!hoverHighlight.edgeIds.has(e.id)) return null
                        if (active && highlight.edgeIds.has(e.id)) return null
                        const from = graph.nodes.find((n) => n.id === e.from)
                        const to = graph.nodes.find((n) => n.id === e.to)
                        if (!from || !to) return null
                        return renderFlowPath(`hov-${e.id}`, e.id, from, to, 'hover')
                      })
                    : null}

                  {/* Locked selection flow */}
                  {active
                    ? graph.edges.map((e) => {
                        if (!highlight.edgeIds.has(e.id)) return null
                        const from = graph.nodes.find((n) => n.id === e.from)
                        const to = graph.nodes.find((n) => n.id === e.to)
                        if (!from || !to) return null
                        return renderFlowPath(`act-${e.id}`, e.id, from, to, 'active')
                      })
                    : null}

                  {/* One-shot click pulse traveling Requirements → Controls */}
                  {flowPulses.map((p) => (
                    <circle
                      key={`pulse-${p.id}-${p.nonce}`}
                      r={2.5}
                      fill="#F8FAFC"
                      className={cm.flowPulse}
                      pointerEvents="none"
                    >
                      <animateMotion dur="0.75s" path={p.d} fill="freeze" rotate="auto" />
                      <animate
                        attributeName="opacity"
                        values="1;1;0"
                        keyTimes="0;0.72;1"
                        dur="0.75s"
                        fill="freeze"
                      />
                    </circle>
                  ))}

                  {graph.nodes.map((n) => {
                    const box = nodeBox(n)
                    const inThread = active && highlight.nodeIds.has(n.id)
                    const inPreview = hoverPreviewing && hoverHighlight.nodeIds.has(n.id)
                    const isPrimary =
                      (selection?.kind === 'framework' &&
                        n.framework === selection.framework &&
                        ((selection.plane === 'law' && n.plane === 'law') ||
                          (selection.plane === 'duties' && n.plane === 'duties'))) ||
                      (selection?.kind === 'control' && n.controlNumber === selection.number)
                    const linked = (inThread || inPreview) && !isPrimary
                    const dim = active
                      ? !highlight.nodeIds.has(n.id)
                      : hoverPreviewing && !hoverHighlight.nodeIds.has(n.id)
                    const reserved = n.kind === 'reserved'
                    const gap = !!n.gap
                    const bevel = tileBevel(box)
                    const title =
                      n.kind === 'control'
                        ? n.label
                        : n.label.length > 16
                          ? `${n.label.slice(0, 15)}…`
                          : n.label
                    return (
                      <g
                        key={n.id}
                        data-iso-node={n.id}
                        className={`${cm.nodeHit} ${planeToneClass(n.plane)}`}
                        onClick={(ev) => onNodeClick(n, ev)}
                        onPointerEnter={() => setHoverNodeId(n.id)}
                        onPointerLeave={() =>
                          setHoverNodeId((cur) => (cur === n.id ? null : cur))
                        }
                        role="button"
                        tabIndex={0}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter' || ev.key === ' ') {
                            ev.preventDefault()
                            onNodeClick(n, ev, true)
                          }
                        }}
                      >
                        <rect
                          className={[
                            cm.nodeBlock,
                            isPrimary ? cm.nodeBlockSelected : '',
                            linked ? cm.nodeBlockLinked : '',
                            dim ? cm.nodeBlockDim : '',
                            gap ? cm.nodeBlockGap : '',
                            reserved ? cm.nodeBlockReserved : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          x={box.x}
                          y={box.y}
                          width={box.w}
                          height={box.h}
                          rx={4}
                        />
                        {isPrimary ? (
                          <rect
                            className={cm.nodeBlockSelectedRing}
                            x={box.x + 1.5}
                            y={box.y + 1.5}
                            width={box.w - 3}
                            height={box.h - 3}
                            rx={3}
                          />
                        ) : null}
                        <rect
                          className={cm.nodeFace}
                          x={box.x}
                          y={box.y}
                          width={box.w}
                          height={box.h}
                          rx={4}
                          fill="url(#raTileFace)"
                          pointerEvents="none"
                        />
                        <path className={cm.tileSpecular} d={bevel.specular} />
                        <path className={cm.tileBevel} d={bevel.shadow} />
                        {gap ? (
                          <>
                            <path className={cm.gapEdge} d={bevel.gapTop} />
                            <circle
                              className={cm.gapDot}
                              cx={box.x + box.w - 7}
                              cy={box.y + 7}
                              r={3.2}
                            />
                          </>
                        ) : null}
                        <text
                          className={`${cm.nodeLabel}${dim ? ` ${cm.nodeDimText}` : ''}`}
                          x={n.sx}
                          y={n.sy - 2}
                          textAnchor="middle"
                        >
                          {title}
                        </text>
                        <text
                          className={`${cm.nodeSub}${dim ? ` ${cm.nodeDimText}` : ''}`}
                          x={n.sx}
                          y={n.sy + 13}
                          textAnchor="middle"
                        >
                          {n.meta || n.sub}
                        </text>
                      </g>
                    )
                  })}

                  {graph.planes.map((pl) => {
                    const reserved = pl.status === 'reserved'
                    const accent = stageAccent(pl.id)
                    return (
                      <g key={`rim-${pl.id}`} pointerEvents="none" className={planeToneClass(pl.id)}>
                        <line
                          className={reserved ? `${cm.rimAccent} ${cm.rimAccentReserved}` : cm.rimAccent}
                          x1={pl.rimFrom.x}
                          y1={pl.rimFrom.y}
                          x2={pl.rimTo.x}
                          y2={pl.rimTo.y}
                          stroke={accent}
                        />
                        <text
                          className={reserved ? `${cm.rimLabel} ${cm.rimLabelReserved}` : cm.rimLabel}
                          x={pl.labelAt.x}
                          y={pl.labelAt.y}
                          dy={reserved ? '-0.15em' : '-0.4em'}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          transform={`rotate(${pl.rimAngle.toFixed(2)} ${pl.labelAt.x.toFixed(1)} ${pl.labelAt.y.toFixed(1)})`}
                        >
                          {pl.label.toUpperCase()}
                        </text>
                      </g>
                    )
                  })}
                </svg>
              </div>

              <div className={cm.isoHud} role="toolbar" aria-label="Map camera">
                <button
                  type="button"
                  className={cm.hudBtn}
                  aria-label="Zoom in"
                  onClick={() => setZoomAround(cameraRef.current.zoom * 1.12)}
                >
                  <Plus size={14} strokeWidth={2} />
                </button>
                <button
                  type="button"
                  className={cm.hudBtn}
                  aria-label="Zoom out"
                  onClick={() => setZoomAround(cameraRef.current.zoom / 1.12)}
                >
                  <Minus size={14} strokeWidth={2} />
                </button>
                <button type="button" className={cm.hudBtn} aria-label="Reset view" onClick={resetCamera}>
                  <RotateCcw size={13} strokeWidth={2} />
                  <span>Reset</span>
                </button>
                <span className={cm.hudZoom}>{zoomPct}%</span>
              </div>
            </div>
            <aside className={cm.detail}>{mapInspector}</aside>
          </div>
        </>
      ) : (
        <div className={cm.panel}>
          <div className={cm.list}>
            {listView === 'obligations'
              ? byFramework.map(([fw, rows]) => {
                  const gapN = rows.filter((r) => r.control_count === 0).length
                  const open = openGroups[fw] !== false
                  return (
                    <div key={fw}>
                      <button type="button" className={cm.groupHead} onClick={() => toggleGroup(fw)}>
                        <span>{frameworkLabel(fw)}</span>
                        <span className={cm.groupMeta}>
                          {rows.length - gapN}/{rows.length} mapped
                          {gapN ? ` · ${gapN} gap` : ''}
                        </span>
                      </button>
                      {open
                        ? rows.map((row) => {
                            const key = row.obligation_key
                            const isOpen = !!expanded[key]
                            const isGap = row.control_count === 0
                            const activeRow = listObligation === key
                            return (
                              <div key={key} className={cm.row}>
                                <button
                                  type="button"
                                  className={activeRow ? `${cm.rowBtn} ${cm.rowBtnActive}` : cm.rowBtn}
                                  onClick={() => {
                                    toggleExpand(key)
                                    setListObligation(key)
                                    setListControl(null)
                                  }}
                                >
                                  <ChevronDown
                                    size={14}
                                    strokeWidth={1.75}
                                    className={isOpen ? `${cm.chevron} ${cm.chevronOpen}` : cm.chevron}
                                    aria-hidden
                                  />
                                  <span>
                                    <div className={cm.rowTitle}>{row.obligation_title}</div>
                                    <div className={cm.rowKey}>
                                      {row.requirement_key || row.obligation_key}
                                    </div>
                                  </span>
                                  <span className={isGap ? `${cm.rowSide} ${cm.rowGap}` : cm.rowSide}>
                                    {isGap
                                      ? 'No control'
                                      : `${row.control_count} control${row.control_count === 1 ? '' : 's'}`}
                                  </span>
                                </button>
                                {isOpen ? (
                                  <div className={cm.child}>
                                    {row.citation ? (
                                      <div className={cm.childQuiet}>{row.citation}</div>
                                    ) : null}
                                    {row.controls.length === 0 ? (
                                      <div className={cm.childQuiet}>
                                        No control maps to this duty yet. Add a mapping under Mappings when ready.
                                      </div>
                                    ) : (
                                      row.controls.map((c) => (
                                        <button
                                          key={c.control_number}
                                          type="button"
                                          className={cm.childItem}
                                          onClick={() => {
                                            setListControl(c.control_number)
                                            setListObligation(null)
                                            setListView('controls')
                                            setExpanded((prev) => ({
                                              ...prev,
                                              [`c-${c.control_number}`]: true,
                                            }))
                                          }}
                                        >
                                          Control {c.control_number} · {c.title}
                                        </button>
                                      ))
                                    )}
                                  </div>
                                ) : null}
                              </div>
                            )
                          })
                        : null}
                    </div>
                  )
                })
              : data.controls.map((ctrl) => {
                  const key = `c-${ctrl.control_number}`
                  const isOpen = !!expanded[key]
                  const activeRow = listControl === ctrl.control_number
                  return (
                    <div key={ctrl.id} className={cm.row}>
                      <button
                        type="button"
                        className={[cm.rowBtn, activeRow ? cm.rowBtnActive : '']
                          .filter(Boolean)
                          .join(' ')}
                        style={{ paddingLeft: 12 }}
                        onClick={() => {
                          toggleExpand(key)
                          setListControl(ctrl.control_number)
                          setListObligation(null)
                        }}
                      >
                        <ChevronDown
                          size={14}
                          strokeWidth={1.75}
                          className={isOpen ? `${cm.chevron} ${cm.chevronOpen}` : cm.chevron}
                          aria-hidden
                        />
                        <span>
                          <div className={cm.rowTitle}>
                            {ctrl.control_number}. {ctrl.title}
                          </div>
                          <div className={cm.rowKey}>{ctrl.pillar || 'Control'}</div>
                        </span>
                        <span className={cm.rowSide}>
                          {ctrl.links.length} link{ctrl.links.length === 1 ? '' : 's'}
                        </span>
                      </button>
                      {isOpen ? (
                        <div className={cm.child}>
                          {ctrl.links.length === 0 ? (
                            <div className={cm.childQuiet}>No requirements mapped to this control.</div>
                          ) : (
                            ctrl.links.map((l, i) => (
                              <div key={`${l.requirement_key}-${i}`}>
                                <button
                                  type="button"
                                  className={cm.childItem}
                                  onClick={() => {
                                    if (l.obligation_key) {
                                      setListObligation(l.obligation_key)
                                      setListControl(null)
                                      setListView('obligations')
                                      setExpanded((prev) => ({
                                        ...prev,
                                        [l.obligation_key!]: true,
                                      }))
                                    }
                                  }}
                                >
                                  <span className={rq.ident}>{l.requirement_key}</span>
                                  {l.obligation_title ? ` · ${l.obligation_title}` : ''}
                                </button>
                                {l.framework ? (
                                  <div className={cm.childQuiet}>{frameworkLabel(l.framework)}</div>
                                ) : null}
                              </div>
                            ))
                          )}
                        </div>
                      ) : null}
                    </div>
                  )
                })}
          </div>
          <aside className={cm.detail}>{listInspector}</aside>
        </div>
      )}
    </PageFrame>
  )
}
