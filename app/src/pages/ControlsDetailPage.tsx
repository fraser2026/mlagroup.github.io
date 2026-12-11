import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import {
  BrandLoader,
  Button,
  DateField,
  EmptyState,
  Notice,
  PageFrame,
  PageHeader,
  ProgressMeter,
  Section,
  SelectMenu,
  StatusLabel,
  ToastStack,
} from '../ui'
import type { ToastItem } from '../ui'
import { usePageChrome } from '../ui/shellChrome'
import { useAuth } from '../auth/AuthProvider'
import { personDisplayName, personPickerLabel } from '../lib/accountLabel'
import { actorName, writeAuditLog } from '../lib/audit'
import { EdgeError, invokeEdge } from '../lib/edge'
import {
  controlCode,
  labelCtrlRenewalOrStatus,
  toneForCtrlRenewalOrStatus,
} from '../lib/registry'
import { MEMBER_ROLE_LABELS } from '../lib/stripe'
import { pct } from '../lib/workspace'
import { sb } from '../lib/supabase'
import styles from './ControlsDetailPage.module.css'

/** Roles that can update control assignments (matches RLS ca_update / eu_insert). */
const ASSIGNABLE_ROLES = new Set(['owner', 'admin', 'editor'])

function canBeAssignee(role?: string | null) {
  return ASSIGNABLE_ROLES.has(String(role || '').toLowerCase())
}

/** Always refresh — getSession alone can return an expired JWT after a long tab. */
async function freshAccessToken(): Promise<string | null> {
  const { data: refreshed, error } = await sb.auth.refreshSession()
  if (!error && refreshed.session?.access_token) {
    return refreshed.session.access_token
  }
  const { data: first } = await sb.auth.getSession()
  return first.session?.access_token || null
}

function mailErrorMessage(err: unknown): string {
  if (err instanceof EdgeError) return err.message || 'Email could not be sent'
  if (err instanceof Error && err.message) return err.message
  return 'Email could not be sent'
}

type Control = {
  id: string
  title?: string | null
  control_number?: string | number | null; reference?: string | null
  control_type?: string | null
  pillar?: string | null
  description?: string | null
  purpose?: string | null
  evidence_types?: string[] | null
  is_org_level?: boolean | null
}

type Assignment = {
  id: string
  status?: string | null
  status_mode?: 'manual' | 'evidence' | null
  notes?: string | null
  due_date?: string | null
  priority?: string | null
  assigned_to?: string | null
  assigned_by?: string | null
  assigned_at?: string | null
  control_id?: string | null
  system_id?: string | null
  task_responses?: Record<string, string> | null
  governance_controls?: Control | null
  ai_systems?: { name?: string | null } | null
}

type ControlTask = {
  id: string
  control_id: string
  task_number: number
  title: string
  description?: string | null
  task_type: string
  display_order?: number | null
  options?: { options?: string[]; fields?: string[] } | null
}

type Evidence = {
  id: string
  file_name: string
  file_path: string
  uploaded_at?: string | null
  review_status?: 'submitted' | 'accepted' | 'changes_requested' | null
  review_note?: string | null
  reviewed_at?: string | null
}

const REVIEW_LABEL = {
  submitted: { tone: 'neutral', label: 'In review' },
  accepted: { tone: 'ok', label: 'Accepted' },
  changes_requested: { tone: 'warn', label: 'Changes requested' },
} as const

type ControlTestResult = {
  id: string
  test_key: string
  status: 'pass' | 'fail' | 'error' | 'inconclusive'
  summary: string
  checked_at: string
  fresh_until: string
  source: 'scheduled' | 'manual'
}

function testResultBadge(r: ControlTestResult): { tone: 'ok' | 'risk' | 'warn' | 'neutral'; label: string } {
  const isStale = (r.status === 'pass' || r.status === 'fail') && new Date(r.fresh_until).getTime() < Date.now()
  if (isStale) return { tone: 'warn', label: 'Stale' }
  if (r.status === 'pass') return { tone: 'ok', label: 'Passing' }
  if (r.status === 'fail') return { tone: 'risk', label: 'Failing' }
  if (r.status === 'error') return { tone: 'risk', label: 'Error' }
  return { tone: 'neutral', label: 'Not testable' }
}

type SupportReq = {
  id: string
  client_message?: string | null
  status?: string | null
  requested_at?: string | null
  mla_response?: string | null
}

type Member = { id: string; name: string; role: string }

const CONTROL_DETAIL_RAIL = [
  { id: 'overview', label: 'Overview' },
  { id: 'assignment', label: 'Assignment' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'support', label: 'Expert help' },
]

function asOne<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] || null : value
}

function isDone(status?: string | null) {
  return status === 'implemented' || status === 'verified'
}

function titleCase(s?: string | null) {
  if (!s) return ''
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function fieldHint(label: string) {
  const l = label.toLowerCase()
  if (l.includes('email')) return 'name@company.com'
  if (l.includes('date')) return 'YYYY-MM-DD'
  if (l.includes('url') || l.includes('link')) return 'https://'
  return ''
}

function taskDone(t: ControlTask, resp: Record<string, string>) {
  const key = `task_${t.task_number}`
  const val = resp[key] || ''
  if (t.task_type === 'checkbox') return val === 'done'
  if (t.task_type === 'fields') {
    const fields = t.options?.fields || []
    return fields.length > 0 && fields.every((f) => (resp[`${key}_${f}`] || '').trim() !== '')
  }
  return val.trim() !== ''
}

type NavState = {
  from?: 'controls' | 'registry'
  assetId?: string
  assetName?: string
}

export function ControlsDetailPage() {
  const { id } = useParams()
  const location = useLocation()
  const nav = (location.state || {}) as NavState
  const fromRegistry = nav.from === 'registry'
  const { session, org, profile, canWriteRegistry } = useAuth()
  const orgId = org?.id || null
  const userId = session?.user?.id
  const canWrite = Boolean(canWriteRegistry)

  const [assign, setAssign] = useState<Assignment | null>(null)
  const [tasks, setTasks] = useState<ControlTask[]>([])
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [testResults, setTestResults] = useState<ControlTestResult[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [support, setSupport] = useState<SupportReq[]>([])
  const [responses, setResponses] = useState<Record<string, string>>({})
  const [assignedTo, setAssignedTo] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [priority, setPriority] = useState('medium')
  const [assignInfo, setAssignInfo] = useState('')
  const [assignSuggestNote, setAssignSuggestNote] = useState('')
  const [assignStatus, setAssignStatus] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [supportMsg, setSupportMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const assignStatusTimer = useRef<number | undefined>(undefined)

  const ctrl = assign?.governance_controls
  const rawTitle = ctrl?.title || 'Control'
  const code = controlCode(ctrl?.control_number, ctrl?.reference)
  const title = code ? `${code} ${rawTitle}` : rawTitle
  const systemId = (fromRegistry && nav.assetId) || assign?.system_id || null
  const assetLabel =
    (fromRegistry && nav.assetName) ||
    assign?.ai_systems?.name ||
    (ctrl?.is_org_level ? 'Organisation-level' : 'Unlinked asset')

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

  const crumbs =
    fromRegistry && systemId
      ? [
          { label: 'Registry', to: '/registry' },
          { label: assetLabel, to: `/registry/${systemId}?tab=controls` },
          { label: title },
        ]
      : [
          { label: 'Controls', to: '/controls' },
          { label: title },
        ]

  const backTo =
    fromRegistry && systemId ? `/registry/${systemId}?tab=controls` : '/controls'
  const backLabel = fromRegistry && systemId ? 'Back to asset controls' : 'Back to controls'

  usePageChrome({
    title,
    breadcrumbs: crumbs,
    openRail: true,
  })

  async function loadEvidence(assignmentId: string) {
    const { data } = await sb
      .from('evidence_uploads')
      .select('id,file_name,file_path,uploaded_at,review_status,review_note,reviewed_at')
      .eq('control_assignment_id', assignmentId)
      .order('uploaded_at', { ascending: false })
    setEvidence((data as Evidence[]) || [])
  }

  async function loadTestResults(assignmentId: string) {
    const { data, error: testErr } = await sb
      .from('control_test_results')
      .select('id,test_key,status,summary,checked_at,fresh_until,source')
      .eq('control_assignment_id', assignmentId)
      .order('checked_at', { ascending: false })
      .limit(5)
    if (!testErr) setTestResults((data as ControlTestResult[]) || [])
  }

  async function toggleStatusMode() {
    if (!assign || !canWrite || busy) return
    const nextMode: 'manual' | 'evidence' = assign.status_mode === 'evidence' ? 'manual' : 'evidence'
    setBusy('mode')
    try {
      const { data: res, error: modeErr } = await sb.rpc('set_control_status_mode', {
        p_assignment_id: assign.id,
        p_mode: nextMode,
      })
      if (modeErr) {
        pushToast(modeErr.message || 'Could not update status mode.')
        return
      }
      const row = Array.isArray(res) ? res[0] : res
      setAssign((prev) =>
        prev
          ? {
              ...prev,
              status_mode: (row?.status_mode as 'manual' | 'evidence') || nextMode,
              status: row?.status ?? prev.status,
            }
          : prev,
      )
      pushToast(
        nextMode === 'evidence'
          ? 'Status now derives automatically from evidence and tests.'
          : 'Status switched back to manual.',
      )
    } finally {
      setBusy('')
    }
  }

  async function runAutomatedTest() {
    if (!assign || !orgId || !canWrite || busy) return
    setBusy('test')
    try {
      const { error: runErr } = await sb.rpc('run_control_tests', {
        p_org_id: orgId,
        p_system_id: assign.system_id || null,
        p_source: 'manual',
      })
      if (runErr) {
        pushToast(runErr.message || 'Could not run automated test.')
        return
      }
      await loadTestResults(assign.id)
      pushToast('Automated test completed.')
    } finally {
      setBusy('')
    }
  }

  async function loadSupport(assignmentId: string) {
    const { data } = await sb
      .from('support_requests')
      .select('id,client_message,status,requested_at,mla_response')
      .eq('control_assignment_id', assignmentId)
      .order('requested_at', { ascending: true })
    setSupport((data as SupportReq[]) || [])
  }

  async function refresh() {
    if (!id || !userId || !orgId) return
    setError('')
    const { data, error: loadErr } = await sb
      .from('control_assignments')
      .select(
        'id,status,status_mode,notes,due_date,priority,assigned_to,assigned_by,assigned_at,control_id,system_id,task_responses,governance_controls(id,title,control_number,reference,control_type,pillar,description,purpose,evidence_types,is_org_level),ai_systems(name)',
      )
      .eq('id', id)
      .eq('org_id', orgId)
      .maybeSingle()

    if (loadErr || !data) {
      setAssign(null)
      setLoading(false)
      setError(loadErr?.message || 'Assignment not found.')
      return
    }

    const raw = data as unknown as {
      id: string
      status?: string | null
      status_mode?: 'manual' | 'evidence' | null
      notes?: string | null
      due_date?: string | null
      priority?: string | null
      assigned_to?: string | null
      assigned_by?: string | null
      assigned_at?: string | null
      control_id?: string | null
      system_id?: string | null
      task_responses?: Record<string, string> | null
      governance_controls?: Control | Control[] | null
      ai_systems?: { name?: string | null } | { name?: string | null }[] | null
    }
    const row: Assignment = {
      id: raw.id,
      status: raw.status,
      status_mode: raw.status_mode || 'manual',
      notes: raw.notes,
      due_date: raw.due_date,
      priority: raw.priority,
      assigned_to: raw.assigned_to,
      assigned_by: raw.assigned_by,
      assigned_at: raw.assigned_at,
      control_id: raw.control_id,
      system_id: raw.system_id,
      task_responses: raw.task_responses,
      governance_controls: asOne(raw.governance_controls),
      ai_systems: asOne(raw.ai_systems),
    }
    setAssign(row)
    setAssignedTo(row.assigned_to || '')
    setDueDate(row.due_date || '')
    setPriority(row.priority || 'medium')
    setResponses((row.task_responses as Record<string, string>) || {})

    if (row.assigned_at && row.assigned_by) {
      const { data: p } = await sb
        .from('profiles')
        .select('first_name,last_name,full_name,email')
        .eq('id', row.assigned_by)
        .maybeSingle()
      const who = personDisplayName(p)
      setAssignInfo(`Assigned by ${who} on ${new Date(row.assigned_at).toLocaleDateString()}`)
    } else {
      setAssignInfo('')
    }
    setAssignSuggestNote('')

    const controlId = row.control_id
    const [{ data: taskRows }, { data: memRows }] = await Promise.all([
      controlId
        ? sb.from('control_tasks').select('*').eq('control_id', controlId).order('display_order')
        : Promise.resolve({ data: [] }),
      sb.from('org_members').select('user_id,role').eq('org_id', orgId),
    ])

    setTasks(((taskRows as ControlTask[]) || []).sort((a, b) => a.task_number - b.task_number))

    const roleByUser = new Map<string, string>()
    for (const m of memRows || []) {
      roleByUser.set(m.user_id as string, String(m.role || 'viewer'))
    }
    const memberIds = [...roleByUser.keys()]
    const assignableIds = new Set(
      [...roleByUser.entries()].filter(([, role]) => canBeAssignee(role)).map(([id]) => id),
    )
    let nextMembers: Member[] = []
    if (memberIds.length) {
      const { data: profiles } = await sb
        .from('profiles')
        .select('id,first_name,last_name,full_name,email')
        .in('id', memberIds)
      nextMembers = (profiles || [])
        .map((p) => ({
          id: p.id as string,
          name: personPickerLabel(p),
          role: roleByUser.get(p.id as string) || 'viewer',
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      setMembers(nextMembers)
    } else {
      setMembers([])
    }

    // Suggest (never persist) an assignee from asset owners when unassigned: compliance, business, technical.
    // Only suggest members who can update the control (not Viewers).
    if (!row.assigned_to && row.system_id && userId && canWriteRegistry) {
      const { data: asset } = await sb
        .from('ai_systems')
        .select('compliance_owner_id,business_owner_id,technical_owner_id')
        .eq('id', row.system_id)
        .maybeSingle()
      const candidates = [
        asset?.compliance_owner_id,
        asset?.business_owner_id,
        asset?.technical_owner_id,
      ].filter((id): id is string => Boolean(id) && assignableIds.has(id as string))
      const suggested = candidates[0] || ''
      if (suggested) {
        setAssignedTo(suggested)
        const source =
          suggested === asset?.compliance_owner_id
            ? 'compliance owner'
            : suggested === asset?.business_owner_id
              ? 'business owner'
              : 'technical owner'
        setAssignSuggestNote(`Suggested from asset ${source}. Save to confirm.`)
      }
    }

    await Promise.all([loadEvidence(row.id), loadTestResults(row.id), loadSupport(row.id)])
    setLoading(false)
  }

  useEffect(() => {
    let cancelled = false
    async function boot() {
      setLoading(true)
      if (!orgId || !userId) {
        if (!cancelled) setLoading(false)
        return
      }
      await refresh()
    }
    void boot()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, orgId, userId])

  const doneCount = useMemo(() => tasks.filter((t) => taskDone(t, responses)).length, [tasks, responses])
  const taskPct = pct(doneCount, tasks.length)
  const complete = isDone(assign?.status)

  const savedAssignedTo = assign?.assigned_to || ''
  const savedDueDate = assign?.due_date || ''
  const savedPriority = assign?.priority || 'medium'
  const assignDirty =
    !!assign &&
    canWrite &&
    (assignedTo !== savedAssignedTo || dueDate !== savedDueDate || priority !== savedPriority)
  const assigneeDraftChanged = !!assign && canWrite && assignedTo !== savedAssignedTo
  const assignSaving = busy === 'assign'
  const assigneeOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [{ value: '', label: 'Unassigned' }]
    for (const m of members) {
      if (canBeAssignee(m.role)) {
        opts.push({ value: m.id, label: m.name })
        continue
      }
      // Keep an existing non-writable assignee visible so admins can reassign away.
      if (m.id === (assign?.assigned_to || '') || m.id === assignedTo) {
        const roleLabel = MEMBER_ROLE_LABELS[m.role] || m.role
        opts.push({ value: m.id, label: `${m.name} · ${roleLabel}, cannot update` })
      }
    }
    return opts
  }, [members, assign?.assigned_to, assignedTo])

  useEffect(() => {
    if (!assignDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [assignDirty])

  useEffect(() => () => window.clearTimeout(assignStatusTimer.current), [])

  function flashAssignStatus(text: string) {
    window.clearTimeout(assignStatusTimer.current)
    setAssignStatus(text)
    assignStatusTimer.current = window.setTimeout(() => setAssignStatus(''), 3500)
  }

  function cancelAssignmentEdits() {
    if (!assign) return
    setAssignedTo(savedAssignedTo)
    setDueDate(savedDueDate)
    setPriority(savedPriority)
    setAssignSuggestNote('')
    window.clearTimeout(assignStatusTimer.current)
    setAssignStatus('')
  }

  async function saveAssignmentFields() {
    if (!assign || !orgId || !userId || !assign.control_id || !assignDirty || assignSaving) return
    if (!canWrite) {
      setAssignStatus('Error: View only. You cannot update this control.')
      return
    }
    const assignTo = assignedTo || null
    if (assignTo) {
      const target = members.find((m) => m.id === assignTo)
      if (target && !canBeAssignee(target.role)) {
        setAssignStatus('Error: Viewers cannot be control assignees.')
        return
      }
    }
    const prevAssigned = assign.assigned_to || null
    const assigneeChanged = assignTo !== prevAssigned
    const update: Record<string, unknown> = {
      assigned_to: assignTo,
      due_date: dueDate || null,
      priority: priority || 'medium',
    }
    if (assignTo && assigneeChanged) {
      update.assigned_by = userId
      update.assigned_at = new Date().toISOString()
    } else if (!assignTo) {
      update.assigned_by = null
      update.assigned_at = null
    }
    setBusy('assign')
    window.clearTimeout(assignStatusTimer.current)
    setAssignStatus('')
    const { error: err } = await sb.from('control_assignments').update(update).eq('id', assign.id)
    if (err) {
      setBusy('')
      setAssignStatus(`Error: ${err.message}`)
      return
    }
    setAssign((prev) =>
      prev
        ? {
            ...prev,
            assigned_to: assignTo,
            due_date: dueDate || null,
            priority: priority || 'medium',
            assigned_by: (update.assigned_by as string | null | undefined) ?? prev.assigned_by,
            assigned_at: (update.assigned_at as string | null | undefined) ?? prev.assigned_at,
          }
        : prev,
    )
    if (assignTo) {
      const nm = members.find((m) => m.id === assignTo)?.name || 'Unknown'
      await writeAuditLog({
        orgId,
        userId,
        action: 'control_assigned',
        entityType: 'governance_control',
        entityId: assign.control_id,
        changes: {
          _actor_name: actorName(profile, session?.user?.email),
          control: ctrl?.title,
          assigned_to_name: nm,
          due_date: dueDate || null,
          priority: priority || 'medium',
        },
      })
    }
    setAssignSuggestNote('')
    if (assigneeChanged) {
      setAssignInfo(assignTo ? `Assigned by you on ${new Date().toLocaleDateString()}` : '')
    }

    // Notify only after a confirmed save that hands the control to someone else.
    if (assigneeChanged && assignTo && assignTo !== userId) {
      const mail = await sendAssignmentMail(assign.id)
      setBusy('')
      if (mail.emailed) {
        flashAssignStatus('Saved · notified')
      } else {
        const why = mail.detail ? ` ${mail.detail}` : ''
        flashAssignStatus('Saved')
        setAssignInfo(`Assignment saved, but email was not sent.${why}`)
      }
      return
    }
    setBusy('')
    flashAssignStatus('Saved')
  }

  async function sendAssignmentMail(assignmentId: string): Promise<{
    emailed: boolean
    detail?: string
  }> {
    const attempt = async (accessToken: string) =>
      invokeEdge(
        'send-mail',
        {
          kind: 'control-assignment',
          assignment_id: assignmentId,
        },
        accessToken,
      )

    const accessToken = await freshAccessToken()
    if (!accessToken) {
      return { emailed: false, detail: 'Sign in expired. Refresh the page and try again.' }
    }
    try {
      await attempt(accessToken)
      return { emailed: true }
    } catch (mailErr) {
      if (mailErr instanceof EdgeError && mailErr.status === 401) {
        const retryToken = await freshAccessToken()
        if (retryToken) {
          try {
            await attempt(retryToken)
            return { emailed: true }
          } catch (retryErr) {
            console.warn('Assignment email failed after refresh', retryErr)
            return { emailed: false, detail: mailErrorMessage(retryErr) }
          }
        }
      }
      console.warn('Assignment email failed', mailErr)
      return { emailed: false, detail: mailErrorMessage(mailErr) }
    }
  }

  function setTaskValue(taskNumber: number, value: string, field?: string) {
    const key = field ? `task_${taskNumber}_${field}` : `task_${taskNumber}`
    setResponses((prev) => ({ ...prev, [key]: value }))
  }

  async function saveProgress(opts?: { silent?: boolean }) {
    if (!assign || !orgId || !userId || !assign.control_id) return false
    if (!canWrite) {
      if (!opts?.silent) {
        setError('View only. You cannot update this control.')
      }
      return false
    }
    if (!opts?.silent) {
      setBusy('save')
      setError('')
      pushToast('')
    }
    const newStatus = assign.status === 'not_started' ? 'in_progress' : assign.status
    const { error: err } = await sb
      .from('control_assignments')
      .update({ task_responses: responses, status: newStatus })
      .eq('id', assign.id)
    if (err) {
      if (!opts?.silent) setBusy('')
      setError(err.message)
      return false
    }
    setAssign((prev) => (prev ? { ...prev, task_responses: responses, status: newStatus } : prev))
    await writeAuditLog({
      orgId,
      userId,
      action: 'control_updated',
      entityType: 'governance_control',
      entityId: assign.control_id,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        control: ctrl?.title,
      },
    })
    if (!opts?.silent) {
      setBusy('')
      pushToast('Progress saved.')
    }
    return true
  }

  async function markImplemented() {
    if (!assign || !orgId || !userId || !assign.control_id || complete) return
    if (!canWrite) {
      setError('View only. You cannot update this control.')
      return
    }
    setBusy('complete')
    setError('')
    pushToast('')
    const saved = await saveProgress({ silent: true })
    if (!saved) {
      setBusy('')
      return
    }
    const { error: err } = await sb
      .from('control_assignments')
      .update({
        status: 'implemented',
        status_mode: 'manual',
        completed_by: userId,
        completed_at: new Date().toISOString(),
      })
      .eq('id', assign.id)
    if (err) {
      setBusy('')
      setError(err.message)
      return
    }
    setAssign((prev) => (prev ? { ...prev, status: 'implemented' } : prev))
    await writeAuditLog({
      orgId,
      userId,
      action: 'control_implemented',
      entityType: 'governance_control',
      entityId: assign.control_id,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        control: ctrl?.title,
      },
    })
    setBusy('')
    pushToast('Marked as implemented.')
  }

  async function uploadEvidence(file: File) {
    if (!assign || !orgId || !userId) return
    if (!canWrite) {
      setError('View only. You cannot update this control.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('File must be under 5MB.')
      return
    }
    setBusy('upload')
    setError('')
    pushToast('')
    const path = `evidence/${orgId}/${assign.id}/${Date.now()}_${file.name}`
    const { error: upErr } = await sb.storage
      .from('governance-reports')
      .upload(path, file, { contentType: file.type, upsert: false })
    if (upErr) {
      setBusy('')
      setError(`Upload failed: ${upErr.message}`)
      return
    }
    const { error: rowErr } = await sb.from('evidence_uploads').insert({
      control_assignment_id: assign.id,
      org_id: orgId,
      system_id: assign.system_id || null,
      file_name: file.name,
      file_path: path,
      file_type: file.type,
      file_size: file.size,
      uploaded_by: userId,
    })
    if (rowErr) {
      setBusy('')
      setError(rowErr.message)
      return
    }
    await loadEvidence(assign.id)
    setBusy('')
    pushToast('Evidence uploaded.')
  }

  async function viewEvidence(filePath: string) {
    const { data } = await sb.storage.from('governance-reports').createSignedUrl(filePath, 3600)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  async function submitSupport() {
    if (!assign || !orgId || !userId || !assign.control_id) return
    const msg = supportMsg.trim()
    if (!msg) {
      setError('Describe what you need help with.')
      return
    }
    setBusy('support')
    setError('')
    pushToast('')
    const { error: err } = await sb.from('support_requests').insert({
      control_assignment_id: assign.id,
      control_id: assign.control_id,
      org_id: orgId,
      system_id: assign.system_id || null,
      client_message: msg,
      requested_by: userId,
    })
    if (err) {
      setBusy('')
      setError(err.message)
      return
    }
    await writeAuditLog({
      orgId,
      userId,
      action: 'support_requested',
      entityType: 'governance_control',
      entityId: assign.system_id || assign.control_id,
      changes: {
        _actor_name: actorName(profile, session?.user?.email),
        control: ctrl?.title,
      },
    })
    setSupportMsg('')
    await loadSupport(assign.id)
    setBusy('')
    pushToast('Expert help requested.')
  }

  if (!orgId) {
    return (
      <PageFrame>
        <PageHeader title="Control" description="Organisation context required." />
        <EmptyState title="No organisation" body="Join or create an organisation to manage controls." />
      </PageFrame>
    )
  }

  if (loading) {
    return (
      <PageFrame>
        <PageHeader title="Control" description="Loading assignment" />
        <BrandLoader fill label="Loading control" />
      </PageFrame>
    )
  }

  if (!assign) {
    return (
      <PageFrame>
        <PageHeader
          title="Control"
          description="Assignment not found."
          actions={
            <Link to={backTo}>
              <Button variant="ghost">{backLabel}</Button>
            </Link>
          }
        />
        {error ? <Notice tone="risk" title="Error">{error}</Notice> : null}
        <EmptyState title="Assignment not found" body="It may have been removed, or you may not have access." />
      </PageFrame>
    )
  }

  return (
    <PageFrame railItems={CONTROL_DETAIL_RAIL}>
      <PageHeader
        title={title}
        description={
          <div className={styles.pageMeta}>
            <StatusLabel badge tone={toneForCtrlRenewalOrStatus(assign.status, assign.due_date)}>
              {labelCtrlRenewalOrStatus(assign.status, assign.due_date)}
            </StatusLabel>
            <span className={styles.pageMetaAsset}>{assetLabel}</span>
          </div>
        }
        actions={
          <Link to={backTo}>
            <Button variant="ghost">{backLabel}</Button>
          </Link>
        }
      />

      {error ? <Notice tone="risk" title="Error">{error}</Notice> : null}
      {!canWrite ? <Notice tone="quiet">View only. Your role cannot update this control.</Notice> : null}

      <div className={styles.page}>
        <Section id="overview" className={styles.block}>
          <div className={styles.grid}>
            <div className={styles.fieldWide}>
              <div className={styles.label}>Description</div>
              <div className={styles.value}>
                {ctrl?.description || assign.notes || 'No description provided.'}
              </div>
            </div>
            {ctrl?.purpose ? (
              <div className={styles.fieldWide}>
                <div className={styles.label}>Purpose</div>
                <div className={styles.value}>{ctrl.purpose}</div>
              </div>
            ) : null}
            <div className={styles.field}>
              <div className={styles.label}>Asset</div>
              <div className={styles.value}>{assetLabel}</div>
            </div>
            <div className={styles.field}>
              <div className={styles.label}>Type</div>
              <div className={styles.value}>{titleCase(ctrl?.control_type) || 'Not set'}</div>
            </div>
            <div className={styles.field}>
              <div className={styles.label}>Pillar</div>
              <div className={styles.value}>{titleCase(ctrl?.pillar) || 'Not set'}</div>
            </div>
            <div className={styles.field}>
              <div className={styles.label}>Priority</div>
              <div className={styles.value}>{titleCase(assign.priority) || 'Medium'}</div>
            </div>
          </div>
        </Section>

        <Section id="assignment" className={styles.block}>
          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Assignment</h2>
              {assignDirty ? <StatusLabel tone="warn">Unsaved changes</StatusLabel> : null}
            </div>
            <div className={styles.assignGrid}>
              <div className={styles.fieldControl}>
                <span>Assigned to</span>
                <SelectMenu
                  aria-label="Assigned to"
                  value={assignedTo}
                  placeholder="Unassigned"
                  disabled={!canWrite || assignSaving}
                  onChange={setAssignedTo}
                  options={assigneeOptions}
                />
              </div>
              <div className={styles.fieldControl}>
                <span>Due date</span>
                <DateField
                  aria-label="Due date"
                  value={dueDate}
                  disabled={!canWrite || assignSaving}
                  onChange={setDueDate}
                  placeholder="Select date"
                />
              </div>
              <div className={styles.fieldControl}>
                <span>Priority</span>
                <SelectMenu
                  aria-label="Priority"
                  value={priority}
                  disabled={!canWrite || assignSaving}
                  onChange={setPriority}
                  options={[
                    { value: 'low', label: 'Low' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                    { value: 'critical', label: 'Critical' },
                  ]}
                />
              </div>
            </div>
            {canWrite && assignSuggestNote ? <p className={styles.saveNote}>{assignSuggestNote}</p> : null}
            {assignInfo && !assigneeDraftChanged ? <p className={styles.saveNote}>{assignInfo}</p> : null}
            {assigneeDraftChanged && assignedTo && assignedTo !== userId ? (
              <p className={styles.saveNote}>
                {members.find((m) => m.id === assignedTo)?.name || 'They'} will be emailed when you save.
              </p>
            ) : null}
            <div className={styles.actions}>
              <Button
                variant="ghost"
                disabled={!canWrite || !assignDirty || assignSaving}
                onClick={cancelAssignmentEdits}
              >
                Cancel
              </Button>
              <Button
                pending={assignSaving}
                disabled={!canWrite || !assignDirty}
                onClick={() => void saveAssignmentFields()}
              >
                Save assignment
              </Button>
              {assignStatus ? (
                <span
                  className={
                    assignStatus.startsWith('Error')
                      ? `${styles.saveNote} ${styles.saveNoteErr}`
                      : `${styles.saveNote} ${styles.saveNoteOk}`
                  }
                  aria-live="polite"
                >
                  {assignStatus}
                </span>
              ) : null}
            </div>
          </div>
        </Section>

        <Section id="tasks" className={styles.block}>
          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Tasks</h2>
              {tasks.length > 0 ? (
                <span className={styles.workSub}>
                  {doneCount} of {tasks.length} complete
                </span>
              ) : null}
            </div>

            {tasks.length > 0 ? (
              <div className={styles.progress}>
                <div className={styles.progressRow}>
                  <span className={styles.pct}>{taskPct}%</span>
                  <span className={styles.progressNote}>
                    {doneCount} of {tasks.length} tasks complete
                  </span>
                  {!complete && taskPct === 100 ? (
                    <span className={styles.flag}>Ready to mark as implemented</span>
                  ) : null}
                </div>
                <ProgressMeter value={taskPct} bare size="sm" />
              </div>
            ) : (
              <p className={styles.empty}>No structured tasks for this control.</p>
            )}

            {tasks.length > 0 ? (
              <div className={styles.taskList}>
                {tasks.map((t) => {
                  const key = `task_${t.task_number}`
                  const val = responses[key] || ''
                  return (
                    <div key={t.id} className={styles.task}>
                      <div className={styles.taskHead}>
                        <span className={styles.marker}>{t.task_number}</span>
                        <div>
                          <div className={styles.taskTitle}>{t.title}</div>
                          {t.description ? <div className={styles.taskDesc}>{t.description}</div> : null}
                        </div>
                      </div>
                      <div className={styles.taskBody}>
                        {t.task_type === 'checkbox' ? (
                          <label className={styles.checkRow}>
                            <input
                              type="checkbox"
                              checked={val === 'done'}
                              disabled={!canWrite}
                              onChange={(e) => setTaskValue(t.task_number, e.target.checked ? 'done' : '')}
                            />
                            Mark as complete
                          </label>
                        ) : null}
                        {t.task_type === 'select' ? (
                          <div className={`${styles.fieldControl} ${styles.fieldControlNarrow}`}>
                            <span>Response</span>
                            <SelectMenu
                              aria-label={`Task ${t.task_number} response`}
                              value={val}
                              placeholder="Select"
                              disabled={!canWrite}
                              onChange={(v) => setTaskValue(t.task_number, v)}
                              options={[
                                { value: '', label: 'Select' },
                                ...(t.options?.options || []).map((o) => ({ value: o, label: o })),
                              ]}
                            />
                          </div>
                        ) : null}
                        {t.task_type === 'text' ? (
                          <label className={`${styles.fieldControl} ${styles.fieldControlWide}`}>
                            <span>Notes</span>
                            <textarea
                              rows={3}
                              value={val}
                              placeholder="Add notes or findings"
                              disabled={!canWrite}
                              onChange={(e) => setTaskValue(t.task_number, e.target.value)}
                            />
                          </label>
                        ) : null}
                        {t.task_type === 'fields' ? (
                          <div className={styles.fieldGroup}>
                            {(t.options?.fields || []).map((f) => (
                              <label key={f} className={styles.fieldControl}>
                                <span>{f}</span>
                                <input
                                  type="text"
                                  value={responses[`${key}_${f}`] || ''}
                                  placeholder={fieldHint(f)}
                                  disabled={!canWrite}
                                  onChange={(e) => setTaskValue(t.task_number, e.target.value, f)}
                                />
                              </label>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : null}

            <div className={styles.actions}>
              <Button
                variant="ghost"
                pending={busy === 'save'}
                disabled={!canWrite}
                onClick={() => void saveProgress()}
              >
                Save progress
              </Button>
              <Button
                variant="ghost"
                pending={busy === 'mode'}
                disabled={!canWrite}
                onClick={() => void toggleStatusMode()}
              >
                {assign?.status_mode === 'evidence' ? 'Status: from evidence' : 'Derive status from evidence'}
              </Button>
              <Button
                pending={busy === 'complete'}
                disabled={!canWrite || complete}
                onClick={() => void markImplemented()}
              >
                {complete ? 'Implemented' : 'Mark as implemented'}
              </Button>
            </div>
            {assign?.status_mode === 'evidence' ? (
              <p className={styles.workHint}>
                Status updates automatically from reviewed uploads and automated tests. Marking as implemented manually
                switches back to manual mode and logs an override.
              </p>
            ) : null}
          </div>
        </Section>

        <Section id="evidence" className={styles.block}>
          {Number(ctrl?.control_number) === 2 || Number(ctrl?.control_number) === 9 || testResults.length > 0 ? (
            <div className={styles.work}>
              <div className={styles.workHead}>
                <h2 className={styles.workTitle}>Automated tests</h2>
                {canWrite && (Number(ctrl?.control_number) === 2 || Number(ctrl?.control_number) === 9) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    pending={busy === 'test'}
                    onClick={() => void runAutomatedTest()}
                  >
                    Run test now
                  </Button>
                ) : null}
              </div>
              <p className={styles.workHint}>
                Automated checks verify this control is operating from live monitoring data. Design controls still
                require a reviewed document below.
              </p>
              {testResults.length === 0 ? (
                <p className={styles.empty}>No automated test results recorded yet. Run a test to check current data.</p>
              ) : (
                <div className={styles.evidenceList}>
                  {testResults.map((r) => {
                    const badge = testResultBadge(r)
                    return (
                      <div key={r.id} className={styles.evidenceRow}>
                        <div className={styles.evidenceMain}>
                          <div className={styles.evidenceName}>{r.summary}</div>
                          <div className={styles.evidenceDate}>
                            {new Date(r.checked_at).toLocaleString()} · {r.source === 'scheduled' ? 'Scheduled' : 'Manual'}
                            <span className={styles.evidenceReview}>
                              <StatusLabel tone={badge.tone}>{badge.label}</StatusLabel>
                            </span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}

          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Evidence</h2>
              {evidence.length > 0 ? (
                <span className={styles.workSub}>
                  {evidence.length} file{evidence.length === 1 ? '' : 's'}
                </span>
              ) : null}
            </div>

            {(ctrl?.evidence_types || []).length > 0 ? (
              <p className={styles.workHint}>
                Suggested: {(ctrl?.evidence_types || []).join(', ')}
              </p>
            ) : null}

            {evidence.some((e) => e.review_status === 'changes_requested') ? (
              <Notice tone="warn" title="RegAnchor requested changes to your evidence">
                Read the note on the file below, then upload a revised version.
              </Notice>
            ) : null}

            {evidence.length === 0 ? (
              <p className={styles.empty}>No evidence uploaded yet.</p>
            ) : (
              <div className={styles.evidenceList}>
                {evidence.map((e) => {
                  const review = REVIEW_LABEL[e.review_status || 'submitted']
                  return (
                  <div key={e.id} className={styles.evidenceRow}>
                    <div className={styles.evidenceMain}>
                      <div className={styles.evidenceName}>{e.file_name}</div>
                      <div className={styles.evidenceDate}>
                        {e.uploaded_at ? new Date(e.uploaded_at).toLocaleString() : ''}
                        <span className={styles.evidenceReview}>
                          <StatusLabel tone={review.tone}>{review.label}</StatusLabel>
                        </span>
                      </div>
                      {e.reviewed_at && e.review_status !== 'submitted' ? (
                        <div className={styles.evidenceDate}>
                          Reviewed {new Date(e.reviewed_at).toLocaleString()} by RegAnchor
                        </div>
                      ) : null}
                      {e.review_note ? <p className={styles.evidenceNote}>{e.review_note}</p> : null}
                    </div>
                    <button type="button" className={styles.linkBtn} onClick={() => void viewEvidence(e.file_path)}>
                      View
                    </button>
                  </div>
                  )
                })}
              </div>
            )}

            <div className={styles.upload}>
              <input
                ref={fileRef}
                className={styles.hiddenFile}
                type="file"
                accept=".pdf,.docx,.doc,.png,.jpg,.jpeg"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void uploadEvidence(file)
                  e.target.value = ''
                }}
              />
              <Button
                variant="ghost"
                pending={busy === 'upload'}
                disabled={!canWrite}
                onClick={() => fileRef.current?.click()}
              >
                Upload evidence
              </Button>
              <p className={styles.uploadNote}>PDF, Word, or image. Max 5MB.</p>
            </div>
          </div>
        </Section>

        <Section id="support" className={styles.block}>
          <div className={styles.work}>
            <div className={styles.workHead}>
              <h2 className={styles.workTitle}>Expert help</h2>
            </div>
            <p className={styles.workHint}>
              Request guidance from RegAnchor when a control needs clarification or specialist review.
            </p>

            {support.length === 0 ? null : (
              <div className={styles.supportList}>
                {support.map((r) => (
                  <div key={r.id} className={styles.supportItem}>
                    <StatusLabel
                      tone={r.status === 'open' ? 'warn' : r.status === 'responded' ? 'ok' : 'neutral'}
                    >
                      {(r.status || 'open').replace(/_/g, ' ')}
                    </StatusLabel>
                    <div className={styles.supportMsg}>{r.client_message}</div>
                    {r.mla_response ? (
                      <div className={styles.supportReply}>RegAnchor: {r.mla_response}</div>
                    ) : null}
                    <div className={styles.supportWhen}>
                      {r.requested_at ? new Date(r.requested_at).toLocaleString() : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <label className={styles.fieldControl}>
              <span>Message</span>
              <textarea
                rows={3}
                value={supportMsg}
                placeholder="Describe what you need help with"
                onChange={(e) => setSupportMsg(e.target.value)}
              />
            </label>
            <div className={styles.actions}>
              <Button pending={busy === 'support'} onClick={() => void submitSupport()}>
                Request expert help
              </Button>
            </div>
          </div>
        </Section>
      </div>

      <ToastStack items={toasts} onDismiss={dismissToast} />
    </PageFrame>
  )
}
