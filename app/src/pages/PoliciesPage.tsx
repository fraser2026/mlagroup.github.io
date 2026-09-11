import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Button,
  EmptyState,
  FilterBar,
  Ledger,
  LedgerRow,
  MetricStrip,
  Notice,
  PageFrame,
  PageHeader,
  Section,
  Skeleton,
  StatusLabel,
} from '../ui'
import { usePageChrome } from '../ui/shellChrome'
import { useAuth } from '../auth/AuthProvider'
import { actorName, writeAuditLog } from '../lib/audit'
import { POLICY_CATS } from '../lib/policyMarkdown'
import { policyCode } from '../lib/registry'
import { sb } from '../lib/supabase'
import styles from './PoliciesPage.module.css'

type Policy = {
  id: string
  title?: string | null
  description?: string | null
  version?: string | null
  category?: string | null
  is_active?: boolean | null
  requires_acknowledgment?: boolean | null
  published_at?: string | null
}

type Template = {
  id: string
  title: string
  description?: string | null
  content_template?: string | null
  category?: string | null
  linked_control_number?: string | null
  display_order?: number | null
}

type Ack = {
  policy_id: string
  version_acknowledged?: string | null
}

export function PoliciesPage() {
  const { session, org, profile } = useAuth()
  const navigate = useNavigate()
  const orgId = org?.id || null
  const userId = session?.user?.id
  const [rows, setRows] = useState<Policy[]>([])
  const [acks, setAcks] = useState<Ack[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  usePageChrome({ title: 'Rules', breadcrumbs: [{ label: 'Rules' }] })

  async function refresh() {
    if (!userId || !orgId) return
    const [{ data: policies }, { data: acknowledgments }, { data: tpls }] = await Promise.all([
      sb
        .from('policy_documents')
        .select('id,title,description,version,category,is_active,requires_acknowledgment,published_at')
        .eq('org_id', orgId)
        .eq('is_active', true)
        .order('created_at', { ascending: true }),
      sb
        .from('policy_acknowledgments')
        .select('policy_id,version_acknowledged')
        .eq('org_id', orgId)
        .eq('user_id', userId),
      sb.from('policy_templates').select('*').eq('is_active', true).order('display_order'),
    ])
    setRows((policies as Policy[]) || [])
    setAcks((acknowledgments as Ack[]) || [])
    setTemplates((tpls as Template[]) || [])
  }

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!userId || !orgId) {
        if (!cancelled) {
          setRows([])
          setLoading(false)
        }
        return
      }
      setLoading(true)
      await refresh()
      if (!cancelled) setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, orgId])

  const published = rows.filter((p) => p.published_at)
  const pending = published.filter((p) => {
    if (!p.requires_acknowledgment) return false
    return !acks.some((a) => a.policy_id === p.id && a.version_acknowledged === p.version)
  })

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return published
    return published.filter((r) => `${r.title || ''} ${r.category || ''}`.toLowerCase().includes(q))
  }, [published, search])

  const policyNumbers = useMemo(() => {
    const map = new Map<string, string>()
    published.forEach((p, i) => {
      const code = policyCode(null, i)
      if (code) map.set(p.id, code)
    })
    return map
  }, [published])

  const adoptedTitles = useMemo(() => {
    const set = new Set<string>()
    for (const p of rows) {
      if (p.title) set.add(p.title)
    }
    return set
  }, [rows])

  const availableTemplates = templates.filter((t) => !adoptedTitles.has(t.title))

  async function adoptTemplate(templateId: string) {
    if (!orgId || !userId) return
    const tpl = templates.find((t) => t.id === templateId)
    if (!tpl) return
    setBusyId(templateId)
    setError('')
    setNotice('')
    const orgName = org?.name || 'Our Organisation'
    const content = (tpl.content_template || '').replace(/\{\{org_name\}\}/g, orgName)
    const { data, error: insertErr } = await sb
      .from('policy_documents')
      .insert({
        org_id: orgId,
        title: tpl.title,
        description: tpl.description,
        content,
        version: '1.0',
        category: tpl.category,
        requires_acknowledgment: true,
        acknowledgment_frequency: 'on_update',
        linked_control_id: null,
        published_at: new Date().toISOString(),
        created_by: userId,
      })
      .select()
      .single()
    if (insertErr) {
      setBusyId('')
      setError(`Error adopting template: ${insertErr.message}`)
      return
    }
    if (tpl.linked_control_number) {
      const { data: ctrl } = await sb
        .from('governance_controls')
        .select('id')
        .eq('control_number', tpl.linked_control_number)
        .maybeSingle()
      if (ctrl?.id && data?.id) {
        await sb.from('policy_documents').update({ linked_control_id: ctrl.id }).eq('id', data.id)
      }
    }
    await writeAuditLog({
      orgId,
      userId,
      action: 'policy_adopted',
      entityType: 'policy',
      entityId: data?.id || null,
      changes: {
        _actor_name: actorName(profile?.full_name, session?.user?.email),
        policy: tpl.title,
      },
    })
    await refresh()
    setBusyId('')
    setNotice(`Adopted "${tpl.title}".`)
  }

  return (
    <PageFrame
      railItems={[
        { id: 'library', label: 'Library' },
        { id: 'templates', label: 'Templates' },
      ]}
    >
      <PageHeader
        title="Rules"
        description="Desired behaviour for your AI assets. Rules are testable; controls remain the safeguards that enforce them."
      />

      {error ? <Notice tone="risk" title="Error">{error}</Notice> : null}
      {notice ? <Notice title="Done">{notice}</Notice> : null}

      <Section id="library" title="Library">
        {loading ? (
          <Skeleton height={60} />
        ) : (
          <MetricStrip
            items={[
              { id: 'total', label: 'Published', value: published.length },
              {
                id: 'acked',
                label: 'Acknowledged',
                value: Math.max(0, published.length - pending.length),
                tone: 'ok',
              },
              { id: 'pending', label: 'Pending', value: pending.length, tone: pending.length ? 'warn' : 'ok' },
            ]}
          />
        )}
        <FilterBar search={search} onSearchChange={setSearch} searchPlaceholder="Search policies" />
        {loading ? (
          <Skeleton height={120} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No policies published yet"
            body="Adopt a template below to create your first governance policy."
          />
        ) : (
          <Ledger>
            {filtered.map((p) => {
              const acked = acks.some((a) => a.policy_id === p.id && a.version_acknowledged === p.version)
              const needsAck = !!p.requires_acknowledgment && !acked
              const code = policyNumbers.get(p.id)
              return (
                <LedgerRow
                  key={p.id}
                  title={code ? `${code} · ${p.title || 'Policy'}` : p.title || 'Policy'}
                  description={
                    [POLICY_CATS[p.category || ''] || p.category, p.version ? `v${p.version}` : null]
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                  meta={
                    <StatusLabel tone={acked ? 'ok' : needsAck ? 'warn' : 'neutral'}>
                      {acked ? 'Acknowledged' : needsAck ? 'Pending' : 'Published'}
                    </StatusLabel>
                  }
                  onClick={() => navigate(`/policies/${p.id}`)}
                />
              )
            })}
          </Ledger>
        )}
      </Section>

      <Section id="templates" title="Templates" description="Adopt a template to publish a policy for your organisation.">
        {loading ? (
          <Skeleton height={100} />
        ) : availableTemplates.length === 0 ? (
          <EmptyState title="No templates left" body="All available templates have been adopted." />
        ) : (
          <div className={styles.panel}>
            {availableTemplates.map((t) => {
              const code = policyCode(t.display_order)
              return (
              <div key={t.id} className={styles.tplRow}>
                <div>
                  <div className={styles.tplTitle}>{code ? `${code} · ${t.title}` : t.title}</div>
                  {t.description ? <div className={styles.tplDesc}>{t.description}</div> : null}
                </div>
                <Button size="sm" variant="ghost" pending={busyId === t.id} onClick={() => void adoptTemplate(t.id)}>
                  Adopt
                </Button>
              </div>
              )
            })}
          </div>
        )}
      </Section>
    </PageFrame>
  )
}
