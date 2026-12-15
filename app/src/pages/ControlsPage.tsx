import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BrandLoader,
  Button,
  Drawer,
  EmptyState,
  FilterBar,
  Ledger,
  LedgerRow,
  Notice,
  PageFrame,
  PageHeader,
  Section,
  SelectMenu,
  StatusLabel,
  Tabs,
  ToastStack,
} from '../ui'
import type { ToastItem } from '../ui'
import { usePageChrome } from '../ui/shellChrome'
import { useAuth } from '../auth/AuthProvider'
import { actorName, writeAuditLog } from '../lib/audit'
import { personDisplayName } from '../lib/accountLabel'
import {
  controlClientCopy,
  controlCode,
  controlEvidenceBasis,
  controlHasAutomatedTest,
  labelCtrlStatus,
  maturityLabel,
  type ControlTestSnapshot,
} from '../lib/registry'
import { pct } from '../lib/workspace'
import { sb } from '../lib/supabase'
import { ControlsCoverage } from './ControlsCoverage'
import styles from './ControlsPage.module.css'

type Assignment = {
  id: string
  status?: string | null
  notes?: string | null
  due_date?: string | null
  control_id?: string | null
  system_id?: string | null
  assigned_to?: string | null
  governance_controls?: {
    title?: string | null
    control_number?: string | number | null
    reference?: string | null
    control_type?: string | null
    pillar?: string | null
    description?: string | null
    is_org_level?: boolean | null
  } | null
  ai_systems?: { name?: string | null } | null
}

type CatalogueControl = {
  id: string
  title?: string | null
  description?: string | null
  control_number?: number | null
  reference?: string | null
  control_type?: string | null
  pillar?: string | null
  is_org_level?: boolean | null
}

type ControlGroup = {
  key: string
  title: string
  items: Assignment[]
  /** First section for a rail entry (Organisation or asset). Click / scroll-spy target. */
  railId?: string
  railLabel?: string
}

type LayerKey = 'organisation' | 'system' | 'assurance'

const LAYER_ORDER: { key: LayerKey; label: string }[] = [
  { key: 'organisation', label: 'Organisation' },
  { key: 'system', label: 'Asset' },
  { key: 'assurance', label: 'Assurance' },
]

type RegistryAsset = {
  id: string
  name: string
  risk_tier?: string | null
}

function toneFor(status?: string | null) {
  if (status === 'implemented' || status === 'verified') return 'ok' as const
  if (status === 'overdue') return 'risk' as const
  if (status === 'in_progress') return 'warn' as const
  return 'neutral' as const
}

function isDone(status?: string | null) {
  return status === 'implemented' || status === 'verified'
}

function urgency(status?: string | null) {
  if (status === 'overdue') return 0
  if (!status || status === 'not_started') return 1
  if (status === 'in_progress') return 2
  return 3
}

function sortAssignments(list: Assignment[]) {
  return [...list].sort((a, b) => {
    const u = urgency(a.status) - urgency(b.status)
    if (u !== 0) return u
    const an = a.governance_controls?.control_number
    const bn = b.governance_controls?.control_number
    const ac = an == null ? 9999 : Number(an)
    const bc = bn == null ? 9999 : Number(bn)
    if (ac !== bc) return ac - bc
    return (a.governance_controls?.title || '').localeCompare(b.governance_controls?.title || '')
  })
}

function isOrgLevel(r: Assignment) {
  // Prefer catalogue flag. Unlinked asset controls must not sit as organisation forever.
  if (r.governance_controls?.is_org_level === true) return true
  if (r.governance_controls?.is_org_level === false) return false
  const t = (r.governance_controls?.control_type || '').toLowerCase()
  return !r.system_id || t === 'organisation' || t === 'organization'
}

function isAssurance(r: Assignment) {
  return (r.governance_controls?.control_type || '').toLowerCase() === 'assurance'
}

function layerKey(r: Assignment): LayerKey {
  if (isAssurance(r)) return 'assurance'
  if (isOrgLevel(r)) return 'organisation'
  return 'system'
}

/** Portal-style buckets: Organisation, then each asset, then that asset's assurance. */
function groupByAsset(list: Assignment[]): ControlGroup[] {
  const org: Assignment[] = []
  const byAsset = new Map<string, { name: string; system: Assignment[]; assurance: Assignment[] }>()

  for (const r of list) {
    if (isOrgLevel(r) && !r.system_id) {
      org.push(r)
      continue
    }
    // Asset/assurance control with no system_id yet — keep visible until linked.
    const id = r.system_id || 'unlinked'
    const name = r.system_id
      ? r.ai_systems?.name?.trim() || 'Unknown asset'
      : 'Needs asset link'
    let bucket = byAsset.get(id)
    if (!bucket) {
      bucket = { name, system: [], assurance: [] }
      byAsset.set(id, bucket)
    }
    if (isAssurance(r)) bucket.assurance.push(r)
    else if (isOrgLevel(r)) org.push(r)
    else bucket.system.push(r)
  }

  const groups: ControlGroup[] = []
  if (org.length) {
    groups.push({
      key: 'org',
      title: 'Organisation',
      items: sortAssignments(org),
      railId: 'controls-org',
      railLabel: 'Organisation',
    })
  }

  const assets = [...byAsset.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name))
  for (const [id, bucket] of assets) {
    const railId = `controls-asset-${id}`
    let railPlaced = false
    if (bucket.system.length) {
      groups.push({
        key: `${id}-system`,
        title: bucket.name,
        items: sortAssignments(bucket.system),
        ...(railPlaced ? {} : { railId, railLabel: bucket.name }),
      })
      railPlaced = true
    }
    if (bucket.assurance.length) {
      groups.push({
        key: `${id}-assurance`,
        title: `${bucket.name} assurance`,
        items: sortAssignments(bucket.assurance),
        ...(railPlaced ? {} : { railId, railLabel: bucket.name }),
      })
    }
  }
  return groups
}

function typeLabel(t?: string | null) {
  const v = (t || '').toLowerCase()
  if (v === 'organisation' || v === 'organization') return 'Organisation'
  if (v === 'assurance') return 'Assurance'
  if (v === 'system') return 'Asset'
  return t || 'Control'
}

function isOrgCatalogueControl(c: Pick<CatalogueControl, 'control_type' | 'is_org_level'>) {
  if (c.is_org_level === true) return true
  if (c.is_org_level === false) return false
  const v = (c.control_type || '').toLowerCase()
  return v === 'organisation' || v === 'organization'
}

export function ControlsPage() {
  const { session, org, profile, canWriteRegistry } = useAuth()
  const navigate = useNavigate()
  const orgId = org?.id || null
  const userId = session?.user?.id || null
  const canWrite = Boolean(canWriteRegistry)
  const [rows, setRows] = useState<Assignment[]>([])
  const [catalogue, setCatalogue] = useState<CatalogueControl[]>([])
  const [assets, setAssets] = useState<RegistryAsset[]>([])
  const [assigneeNames, setAssigneeNames] = useState<Record<string, string>>({})
  const [latestTests, setLatestTests] = useState<Record<string, ControlTestSnapshot>>({})
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState('all')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [assignControlId, setAssignControlId] = useState('')
  const [assignAssetId, setAssignAssetId] = useState('')
  const [assignBusy, setAssignBusy] = useState(false)
  const [assignError, setAssignError] = useState('')

  usePageChrome({
    title: 'Controls',
    breadcrumbs: [{ label: 'Controls' }],
  })

  function pushToast(text: string) {
    if (!text.trim()) return
    const tid =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `t-${Date.now()}-${Math.random().toString(16).slice(2)}`
    setToasts((prev) => [...prev, { id: tid, text }])
  }

  function dismissToast(toastId: string) {
    setToasts((prev) => prev.filter((t) => t.id !== toastId))
  }

  const refresh = useCallback(async (opts?: { quiet?: boolean }) => {
    if (!session?.user || !orgId) {
      setRows([])
      setCatalogue([])
      setAssets([])
      setAssigneeNames({})
      setLatestTests({})
      setLoading(false)
      return
    }
    if (!opts?.quiet) setLoading(true)
    const [{ data }, { data: catRows }, { data: assetRows }] = await Promise.all([
      sb
        .from('control_assignments')
        .select(
          'id,status,notes,due_date,control_id,system_id,assigned_to,governance_controls(title,control_number,reference,control_type,pillar,description,is_org_level),ai_systems(name)',
        )
        .eq('org_id', orgId)
        .order('updated_at', { ascending: false })
        .limit(250),
      sb
        .from('governance_controls')
        .select('id,title,description,control_number,reference,control_type,pillar,is_org_level')
        .eq('is_active', true)
        .not('control_number', 'is', null)
        .order('control_number', { ascending: true }),
      sb
        .from('ai_systems')
        .select('id,name,risk_tier')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('name', { ascending: true }),
    ])
    const list = (data as Assignment[]) || []
    setRows(list)
    setCatalogue((catRows as CatalogueControl[]) || [])
    setAssets((assetRows as RegistryAsset[]) || [])

    const monitoredIds = list
      .filter((r) => controlHasAutomatedTest(r.governance_controls?.control_number))
      .map((r) => r.id)
    if (monitoredIds.length) {
      const { data: tests } = await sb
        .from('control_test_results')
        .select('control_assignment_id,status,fresh_until,summary,checked_at')
        .in('control_assignment_id', monitoredIds)
        .order('checked_at', { ascending: false })
        .limit(400)
      const map: Record<string, ControlTestSnapshot> = {}
      for (const t of (tests as Array<{
        control_assignment_id: string
        status?: string | null
        fresh_until?: string | null
        summary?: string | null
      }>) || []) {
        if (!map[t.control_assignment_id]) {
          map[t.control_assignment_id] = {
            status: t.status,
            fresh_until: t.fresh_until,
            summary: t.summary,
          }
        }
      }
      setLatestTests(map)
    } else {
      setLatestTests({})
    }

    const ids = [...new Set(list.map((r) => r.assigned_to).filter((v): v is string => Boolean(v)))]
    if (ids.length) {
      const { data: profiles } = await sb
        .from('profiles')
        .select('id,first_name,last_name,full_name,email')
        .in('id', ids)
      const map: Record<string, string> = {}
      for (const p of profiles || []) map[p.id] = personDisplayName(p)
      setAssigneeNames(map)
    } else {
      setAssigneeNames({})
    }
    setLoading(false)
  }, [session, orgId])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      await refresh()
      if (cancelled) return
    })()
    return () => {
      cancelled = true
    }
  }, [refresh])

  const orgAdoptedIds = useMemo(() => {
    const set = new Set<string>()
    for (const r of rows) {
      if (r.control_id && !r.system_id) set.add(r.control_id)
    }
    return set
  }, [rows])

  const assetAssignedIds = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const r of rows) {
      if (!r.control_id || !r.system_id) continue
      let set = map.get(r.control_id)
      if (!set) {
        set = new Set<string>()
        map.set(r.control_id, set)
      }
      set.add(r.system_id)
    }
    return map
  }, [rows])

  const availableCatalogue = useMemo(() => {
    return catalogue.filter((c) => {
      if (isOrgCatalogueControl(c)) return !orgAdoptedIds.has(c.id)
      // Asset / assurance controls are assigned per AI asset, never via org Adopt.
      // An orphan unlinked row (system_id null) does not count as assigned to every asset.
      const onAssets = assetAssignedIds.get(c.id)
      if (assets.length === 0) return true
      return assets.some((a) => !onAssets?.has(a.id))
    })
  }, [catalogue, orgAdoptedIds, assetAssignedIds, assets])

  const assignControl = useMemo(
    () => catalogue.find((c) => c.id === assignControlId) || null,
    [catalogue, assignControlId],
  )

  const assignAssetOptions = useMemo(() => {
    if (!assignControlId) return []
    const taken = assetAssignedIds.get(assignControlId)
    return assets
      .filter((a) => !taken?.has(a.id))
      .map((a) => ({
        value: a.id,
        label: a.name,
        description: a.risk_tier ? `EU tier · ${a.risk_tier}` : undefined,
      }))
  }, [assignControlId, assetAssignedIds, assets])

  function openAssignDrawer(controlId: string) {
    setAssignError('')
    setAssignControlId(controlId)
    const taken = assetAssignedIds.get(controlId)
    const first = assets.find((a) => !taken?.has(a.id))
    setAssignAssetId(first?.id || '')
  }

  function closeAssignDrawer() {
    if (assignBusy) return
    setAssignControlId('')
    setAssignAssetId('')
    setAssignError('')
  }

  async function adoptControl(controlId: string) {
    if (!orgId || !userId || !canWrite) return
    const ctrl = catalogue.find((c) => c.id === controlId)
    if (!ctrl) return
    setBusyId(controlId)
    setError('')
    const code = controlCode(ctrl.control_number, ctrl.reference)
    const { data, error: insertErr } = await sb
      .from('control_assignments')
      .insert({
        org_id: orgId,
        control_id: controlId,
        system_id: null,
        status: 'not_started',
        status_mode: 'evidence',
        triggered_by: 'manual',
        triggered_at: new Date().toISOString(),
        assigned_by: userId,
        assigned_at: new Date().toISOString(),
      })
      .select('id')
      .single()
    if (insertErr) {
      setBusyId('')
      setError(
        insertErr.code === '23505'
          ? `${code || 'This control'} is already in this organisation.`
          : `Could not adopt control: ${insertErr.message}`,
      )
      return
    }
    await writeAuditLog({
      orgId,
      userId,
      action: 'control_adopted',
      entityType: 'control_assignment',
      entityId: data?.id || null,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        control_id: controlId,
        control_number: ctrl.control_number,
        title: ctrl.title,
        scope: 'organisation',
      },
    })
    await refresh({ quiet: true })
    setBusyId('')
    pushToast(`Adopted ${code ? `${code} ` : ''}${ctrl.title || 'control'} for the organisation.`)
  }

  async function assignControlToAsset() {
    if (!orgId || !userId || !canWrite || !assignControl || !assignAssetId) return
    const asset = assets.find((a) => a.id === assignAssetId)
    if (!asset) {
      setAssignError('Choose an AI asset from the registry.')
      return
    }
    setAssignBusy(true)
    setAssignError('')
    const code = controlCode(assignControl.control_number, assignControl.reference)
    // Prefer linking an orphan unlinked assignment over inserting a duplicate.
    const orphan = rows.find((r) => r.control_id === assignControl.id && !r.system_id)
    let assignmentId: string | null = null
    if (orphan) {
      const { error: linkErr } = await sb
        .from('control_assignments')
        .update({
          system_id: assignAssetId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orphan.id)
        .eq('org_id', orgId)
      if (linkErr) {
        setAssignBusy(false)
        setAssignError(
          linkErr.code === '23505'
            ? `${code || 'This control'} is already on ${asset.name}.`
            : `Could not link control: ${linkErr.message}`,
        )
        return
      }
      assignmentId = orphan.id
    } else {
      const { data, error: insertErr } = await sb
        .from('control_assignments')
        .insert({
          org_id: orgId,
          control_id: assignControl.id,
          system_id: assignAssetId,
          status: 'not_started',
          status_mode: 'evidence',
          triggered_by: 'manual',
          triggered_at: new Date().toISOString(),
          assigned_by: userId,
          assigned_at: new Date().toISOString(),
        })
        .select('id')
        .single()
      if (insertErr) {
        setAssignBusy(false)
        setAssignError(
          insertErr.code === '23505'
            ? `${code || 'This control'} is already on ${asset.name}.`
            : `Could not assign control: ${insertErr.message}`,
        )
        return
      }
      assignmentId = data?.id || null
    }
    await writeAuditLog({
      orgId,
      userId,
      action: 'control_assigned_to_asset',
      entityType: 'control_assignment',
      entityId: assignmentId,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        control_id: assignControl.id,
        control_number: assignControl.control_number,
        title: assignControl.title,
        system_id: assignAssetId,
        _system_name: asset.name,
        scope: 'asset',
        relinked_orphan: Boolean(orphan),
      },
    })
    await refresh({ quiet: true })
    setAssignBusy(false)
    setAssignControlId('')
    setAssignAssetId('')
    pushToast(
      orphan
        ? `Linked ${code ? `${code} ` : ''}${assignControl.title || 'control'} to ${asset.name}.`
        : `Assigned ${code ? `${code} ` : ''}${assignControl.title || 'control'} to ${asset.name}.`,
    )
  }

  const open = rows.filter((r) => !isDone(r.status))
  const done = rows.filter((r) => isDone(r.status))
  const coverage = pct(done.length, rows.length)
  const view = tab === 'done' ? done : tab === 'open' ? open : rows

  const layers = useMemo(() => {
    const buckets: Record<LayerKey, { done: number; total: number }> = {
      organisation: { done: 0, total: 0 },
      system: { done: 0, total: 0 },
      assurance: { done: 0, total: 0 },
    }
    for (const r of rows) {
      const key = layerKey(r)
      buckets[key].total += 1
      if (isDone(r.status)) buckets[key].done += 1
    }
    return LAYER_ORDER.map(({ key, label }) => {
      const { done: d, total: t } = buckets[key]
      return {
        key,
        label,
        done: d,
        total: t,
        pct: pct(d, t),
      }
    }).filter((l) => l.total > 0)
  }, [rows])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return view
    return view.filter((r) => {
      const title = r.governance_controls?.title || ''
      const code = controlCode(r.governance_controls?.control_number, r.governance_controls?.reference) || ''
      const sys = r.ai_systems?.name || ''
      const type = r.governance_controls?.control_type || ''
      return `${code} ${title} ${sys} ${type} ${r.status || ''}`.toLowerCase().includes(q)
    })
  }, [view, search])

  const groups = useMemo(() => groupByAsset(filtered), [filtered])
  const railItems = useMemo(() => {
    const items = groups
      .filter((g): g is ControlGroup & { railId: string; railLabel: string } =>
        Boolean(g.railId && g.railLabel),
      )
      .map((g) => ({ id: g.railId, label: g.railLabel }))
    items.push({ id: 'catalogue', label: 'Catalogue' })
    return items
  }, [groups])

  if (loading) {
    return (
      <PageFrame>
        <PageHeader
          title="Controls"
          description="Organisation controls use Adopt. Asset controls use Assign to asset. Assessment and scoping still set the required spine."
        />
        <BrandLoader fill label="Loading controls" />
      </PageFrame>
    )
  }

  return (
    <PageFrame railItems={railItems}>
      <PageHeader
        title="Controls"
        description="Organisation controls use Adopt. Asset controls use Assign to asset. Assessment and scoping still set the required spine."
      />

      {error ? (
        <Notice tone="risk" title="Error">
          {error}
        </Notice>
      ) : null}

      <Section id="controls">
        {rows.length === 0 ? (
          <p className={styles.postureEmpty}>
            No controls yet. Adopt from the catalogue below, or complete an assessment and add required
            controls from asset Overview (mapped to your regulatory spine).
          </p>
        ) : (
          <ControlsCoverage
            coverage={coverage}
            complete={done.length}
            total={rows.length}
            maturity={maturityLabel(coverage)}
            layers={layers}
          />
        )}

        <Tabs
          items={[
            { id: 'all', label: 'All', count: rows.length },
            { id: 'open', label: 'Open', count: open.length },
            { id: 'done', label: 'Complete', count: done.length },
          ]}
          value={tab}
          onChange={setTab}
        />
        <FilterBar search={search} onSearchChange={setSearch} searchPlaceholder="Search controls or assets" />

        {groups.length === 0 ? (
          <EmptyState
            title="No controls yet"
            body="Adopt from the catalogue below, or run an assessment and add required controls from Overview."
          />
        ) : (
          <div className={styles.stack}>
            {groups.map((g) => (
              <div key={g.key} id={g.railId} className={styles.group}>
                <div className={styles.groupHead}>
                  <h3 className={styles.groupTitle}>{g.title}</h3>
                  <span className={styles.groupCount}>
                    {g.items.length} control{g.items.length === 1 ? '' : 's'}
                  </span>
                </div>
                <Ledger flush>
                  {g.items.map((c) => {
                    const title = c.governance_controls?.title || 'Control'
                    const code = controlCode(c.governance_controls?.control_number, c.governance_controls?.reference)
                    const assignee =
                      (c.assigned_to && assigneeNames[c.assigned_to]) || 'Unassigned'
                    const basis = controlEvidenceBasis(
                      c.governance_controls?.control_number,
                      c.status,
                      latestTests[c.id],
                    )
                    return (
                      <LedgerRow
                        key={c.id}
                        title={code ? `${code} ${title}` : title}
                        description={basis ? `${assignee} · ${basis}` : assignee}
                        meta={
                          <StatusLabel tone={toneFor(c.status)}>{labelCtrlStatus(c.status)}</StatusLabel>
                        }
                        onClick={() => navigate(`/controls/${c.id}`, { state: { from: 'controls' } })}
                      />
                    )
                  })}
                </Ledger>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section id="catalogue">
        <h2 className={styles.sectionLabel}>Catalogue</h2>
        <p className={styles.catalogueLead}>
          Organisation controls use Adopt. Asset and assurance controls use Assign to asset. For the
          regulation-mapped set on a given AI asset, prefer assessment and scoping on Overview, then Add
          required controls.
        </p>
        {availableCatalogue.length === 0 ? (
          <EmptyState
            title="No catalogue controls left"
            body="Organisation baselines are adopted, and asset controls are assigned to every AI asset in the registry."
          />
        ) : (
          <div className={styles.panel}>
            {availableCatalogue.map((c) => {
              const code = controlCode(c.control_number, c.reference)
              const orgOnly = isOrgCatalogueControl(c)
              return (
                <div key={c.id} className={styles.tplRow}>
                  <div>
                    <div className={styles.tplTitle}>
                      {code ? `${code} ` : ''}
                      {c.title || 'Control'}
                    </div>
                    <div className={styles.tplMeta}>{typeLabel(c.control_type)}</div>
                    {controlClientCopy(c.control_number)?.description || c.description ? (
                      <div className={styles.tplDesc}>
                        {controlClientCopy(c.control_number)?.description || c.description}
                      </div>
                    ) : null}
                  </div>
                  {canWrite ? (
                    <div className={styles.tplActions}>
                      {orgOnly ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          pending={busyId === c.id}
                          onClick={() => void adoptControl(c.id)}
                        >
                          Adopt
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          pending={busyId === c.id}
                          onClick={() => openAssignDrawer(c.id)}
                        >
                          Assign to asset
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </Section>

      <Drawer
        open={Boolean(assignControl)}
        title="Assign to asset"
        description={
          assignControl
            ? `${controlCode(assignControl.control_number, assignControl.reference) || ''} ${assignControl.title || 'Control'}`.trim()
            : undefined
        }
        placement="center"
        onClose={closeAssignDrawer}
        footer={
          <>
            <Button variant="ghost" disabled={assignBusy} onClick={closeAssignDrawer}>
              Cancel
            </Button>
            <Button
              pending={assignBusy}
              disabled={!assignAssetId || assignAssetOptions.length === 0}
              onClick={() => void assignControlToAsset()}
            >
              Assign
            </Button>
          </>
        }
      >
        {assets.length === 0 ? (
          <p className={styles.assignHint}>
            No AI assets in the registry yet. Register an asset first, then assign controls to it.
          </p>
        ) : assignAssetOptions.length === 0 ? (
          <p className={styles.assignHint}>This control is already assigned to every AI asset.</p>
        ) : (
          <div className={styles.assignField}>
            <label className={styles.assignLabel} htmlFor="assign-asset">
              AI asset
            </label>
            <SelectMenu
              aria-label="AI asset"
              value={assignAssetId}
              placeholder="Select an AI asset"
              options={assignAssetOptions}
              onChange={setAssignAssetId}
            />
            <p className={styles.assignHint}>
              Creates an assignment on that AI asset only. Organisation baselines are adopted separately.
            </p>
          </div>
        )}
        {assignError ? (
          <Notice tone="risk" title="Could not assign">
            {assignError}
          </Notice>
        ) : null}
      </Drawer>

      <ToastStack items={toasts} onDismiss={dismissToast} />
    </PageFrame>
  )
}
