/**
 * RegAnchor outbound mail — Resend on verified reganchor.com.
 *
 * verify_jwt is OFF at the gateway because public contact / demo / enterprise
 * and diagnostic forms have no user JWT (same pattern as create-checkout-session).
 * Sending is locked down here instead:
 *   - From is server-chosen per kind; client cannot set From
 *   - ops / ack / portal / admin-reply: RegAnchor <info@reganchor.com>
 *   - org-invite: RegAnchor <no-reply@reganchor.com> (reply-To info@)
 *   - control-assignment: RegAnchor <no-reply@reganchor.com> (reply-To info@)
 *   - budget-alert: database-initiated (x-cron-secret checked against Vault); budget and new model / tool
 *     alerts; To = every org member who opted in to monitoring alert emails; one message per recipient; the alert is claimed first
 *     so retries never send twice
 *   - help-request: RegAnchor <info@reganchor.com> (ops kind); To info@; reply-To requester;
 *     requires JWT; request must belong to caller (support_requests.requested_by)
 *   - help-request-ack (sent inside help-request, after ops send; best-effort):
 *     RegAnchor <info@reganchor.com>, reply-To info@; To = requester profile email
 *   - ops kinds (contact, demo, enterprise, diagnostic-lead): To always info@;
 *     reply-To is the form email; any client `to` is ignored
 *   - diagnostic-ack: To comes from diagnostic_results.respondent_email for the
 *     given result_id (service role lookup); client To/email is not the destination
 *   - portal-alert: requires a real user JWT; To = that user's email
 *   - admin-reply: requires a real user JWT whose profiles.role is mla_admin;
 *     To may be the client to_email (admin → customer path)
 *   - org-invite: requires JWT owner/admin for the invite's org; To = invite email
 *     from org_invites (client to ignored); invite_url host allowlisted
 *   - control-assignment: requires JWT org member; To = assignee profile email;
 *     skips self-assign; open URL built server-side; Resend template when set
 *   - HTML is generated server-side from escaped values; client HTML is ignored
 *
 * DEPLOY (after merge — Pages does not ship Edge Functions):
 *   supabase functions deploy send-mail --no-verify-jwt --project-ref hueftewwenjaiagdoqmb
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const FROM_OPS = 'RegAnchor <info@reganchor.com>'
const FROM_NOREPLY = 'RegAnchor <no-reply@reganchor.com>'
const OPS = 'info@reganchor.com'
const BUY_REPORT_BASE = 'https://reganchor.com/buy-report.html'
const APP_ORIGIN = 'https://app.reganchor.com'
const ADMIN_REQUESTS_URL = 'https://admin.reganchor.com/requests'
/** Client app has no dedicated help/requests page yet (see app/src/App.tsx routes) */
const CLIENT_REQUESTS_URL = APP_ORIGIN
/** Published Resend template: Control assignment */
const CONTROL_ASSIGNMENT_TEMPLATE_ID = '58344186-6538-45dc-8ea4-c26e15b754c2'
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/

type Kind =
  | 'contact'
  | 'diagnostic-ack'
  | 'diagnostic-lead'
  | 'demo'
  | 'enterprise'
  | 'portal-alert'
  | 'admin-reply'
  | 'org-invite'
  | 'control-assignment'
  | 'help-request'
  | 'budget-alert'
  | 'posture-decision'

const KINDS: Kind[] = [
  'help-request',
  'budget-alert',
  'posture-decision',
  'contact',
  'diagnostic-ack',
  'diagnostic-lead',
  'demo',
  'enterprise',
  'portal-alert',
  'admin-reply',
  'org-invite',
  'control-assignment',
]

const ROLE_LABELS: Record<string, string> = {
  owner: 'Workspace admin',
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
}

const OPS_KINDS: Kind[] = ['contact', 'demo', 'enterprise', 'diagnostic-lead']

type Row = { label: string; value: string }

function clip(v: unknown, n = 2000): string {
  if (v == null) return ''
  return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n)
}

function emailOk(v: string): boolean {
  return EMAIL_RE.test(v) && v.length <= 254 && !v.includes('..')
}

function fmt(v: unknown, n = 4000): string {
  if (v == null) return ''
  if (Array.isArray(v)) {
    return v
      .map((x) => {
        if (x == null) return ''
        if (typeof x === 'object') return clip(JSON.stringify(x), 400)
        return clip(x, 400)
      })
      .filter(Boolean)
      .join(', ')
  }
  if (typeof v === 'object') return clip(JSON.stringify(v), n)
  return clip(v, n)
}

function humanKey(k: string): string {
  return k
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function pick(body: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = fmt(body[k])
    if (v) return v
  }
  return ''
}

function fieldRows(body: Record<string, unknown>, known: [string, string[]][]): Row[] {
  const used = new Set<string>(['kind', 'to', 'to_email', 'html', 'text', 'from'])
  const rows: Row[] = []
  for (const [label, keys] of known) {
    for (const k of keys) used.add(k)
    const value = pick(body, keys)
    rows.push({ label, value: value || '—' })
  }
  for (const [k, v] of Object.entries(body)) {
    if (used.has(k)) continue
    const value = fmt(v)
    if (!value) continue
    rows.push({ label: humanKey(k), value })
  }
  return rows
}

function rowsText(rows: Row[]): string {
  return rows.map((r) => `${r.label}: ${r.value}`).join('\n')
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function nl2br(s: string): string {
  return esc(s).replace(/\r\n|\n|\r/g, '<br>')
}

function shell(title: string, inner: string, opts: { preheader?: string } = {}): string {
  const pre = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(opts.preheader)}</div>`
    : ''
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<title>${esc(title)}</title>
</head>
<body style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;background-color:#F6F9FC;" bgcolor="#F6F9FC">
${pre}
<div lang="en" dir="ltr">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F6F9FC" style="background-color:#F6F9FC;">
  <tr>
    <td align="center" style="padding-top:32px;padding-bottom:32px;padding-left:16px;padding-right:16px;">
      <!--[if mso]>
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td>
      <![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:#FFFFFF;" bgcolor="#FFFFFF">
        <tr>
          <td bgcolor="#533AFD" style="background-color:#533AFD;height:4px;font-size:0;line-height:0;">&nbsp;</td>
        </tr>
        <tr>
          <td style="padding-top:28px;padding-right:32px;padding-bottom:8px;padding-left:32px;">
            <a href="https://reganchor.com"><img src="https://reganchor.com/brand/wordmark-text.png" width="193" height="36" alt="RegAnchor" style="display:block;border:0;outline:none;text-decoration:none;width:193px;height:36px;"></a>
          </td>
        </tr>
        <tr>
          <td style="padding-top:8px;padding-right:32px;padding-bottom:32px;padding-left:32px;">
            ${inner}
          </td>
        </tr>
        <tr>
          <td style="padding-top:16px;padding-right:32px;padding-bottom:24px;padding-left:32px;border-top-width:1px;border-top-style:solid;border-top-color:#E4E7EC;">
            <p style="margin-top:0;margin-bottom:4px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#6B7280;">MLA Group Ltd</p>
            <p style="margin-top:0;margin-bottom:4px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#6B7280;"><a href="mailto:info@reganchor.com" style="color:#533AFD;text-decoration:none;">info@reganchor.com</a></p>
            <p style="margin-top:0;margin-bottom:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#6B7280;">&copy; 2026 RegAnchor</p>
          </td>
        </tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td>
  </tr>
</table>
</div>
</body>
</html>`
}

function fieldTable(rows: Row[]): string {
  const trs = rows
    .map(
      (r) => `
    <tr>
      <td valign="top" style="padding-top:8px;padding-bottom:8px;padding-right:16px;width:160px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#6B7280;">${esc(r.label)}</td>
      <td valign="top" style="padding-top:8px;padding-bottom:8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#0A0E14;">${nl2br(r.value)}</td>
    </tr>`,
    )
    .join('')
  return `<table width="100%" cellpadding="0" cellspacing="0" border="0">${trs}</table>`
}

function h1(t: string): string {
  return `<h1 style="margin-top:0;margin-bottom:16px;font-family:Arial,Helvetica,sans-serif;font-size:22px;line-height:1.3;color:#0A0E14;font-weight:bold;">${esc(t)}</h1>`
}

function para(t: string): string {
  return `<p style="margin-top:0;margin-bottom:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#0A0E14;">${esc(t)}</p>`
}

function cta(href: string, label: string): string {
  return `<table cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;margin-bottom:8px;">
  <tr>
    <td bgcolor="#533AFD" style="background-color:#533AFD;border-radius:4px;">
      <a href="${esc(href)}" style="display:inline-block;padding-top:12px;padding-bottom:12px;padding-left:24px;padding-right:24px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.4;color:#FFFFFF;text-decoration:none;font-weight:bold;">${esc(label)}</a>
    </td>
  </tr>
</table>`
}

function quietContext(org: string, band: string): string {
  const bits = [org, band].filter(Boolean)
  if (!bits.length) return ''
  return `<p style="margin-top:0;margin-bottom:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#0A0E14;">${esc(bits.join(' · '))}</p>`
}

function buyUrl(resultId: string): string {
  return `${BUY_REPORT_BASE}?rid=${encodeURIComponent(resultId)}`
}

function opsMail(heading: string, rows: Row[]) {
  return {
    text: `${heading}\n\n${rowsText(rows)}`,
    html: shell(heading, h1(heading) + fieldTable(rows)),
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function serviceClient() {
  return createClient(
    Deno.env.get('SUPABASE_URL') || '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  )
}

async function requireUser(req: Request) {
  const authHeader = req.headers.get('Authorization') || ''
  const token = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!token) return { error: json({ error: 'Sign in required' }, 401) }
  const supabase = serviceClient()
  const { data: { user }, error } = await supabase.auth.getUser(token)
  if (error || !user) return { error: json({ error: 'Sign in required' }, 401) }
  return { user, supabase }
}

function formEmail(body: Record<string, unknown>): string {
  return clip(body.email || body.to_email, 254).toLowerCase()
}

function buildOps(kind: Kind, body: Record<string, unknown>) {
  const name = clip(body.name || body.client_name || body.to_name, 120)
  const email = formEmail(body)
  const company = clip(body.company || body.organisation || body.organization, 200)

  switch (kind) {
    case 'contact': {
      if (!emailOk(email)) throw new Error('Valid email is required')
      const rows = fieldRows(body, [
        ['First name', ['first']],
        ['Last name', ['last']],
        ['Name', ['name', 'client_name', 'to_name']],
        ['Email', ['email', 'to_email']],
        ['Phone', ['phone']],
        ['Organisation', ['organisation', 'organization', 'company']],
        ['Role', ['role', 'client_role']],
        ['Sector', ['sector']],
        ['Interests', ['interests']],
        ['Message', ['message']],
      ])
      const built = opsMail('New contact enquiry', rows)
      return {
        to: OPS,
        replyTo: email,
        subject: `Contact: ${name || email}${company ? ' - ' + company : ''}`,
        ...built,
      }
    }
    case 'demo': {
      if (!emailOk(email)) throw new Error('Valid email is required')
      const first = clip(body.first, 80)
      const last = clip(body.last, 80)
      const who = [first, last].filter(Boolean).join(' ') || name
      const rows = fieldRows(body, [
        ['First name', ['first']],
        ['Last name', ['last']],
        ['Name', ['name']],
        ['Email', ['email']],
        ['Phone', ['phone']],
        ['Company', ['company', 'organisation', 'organization']],
        ['Industry', ['industry']],
        ['Message', ['message', 'note']],
      ])
      const built = opsMail('New demo request', rows)
      return {
        to: OPS,
        replyTo: email,
        subject: `Demo request: ${company || who || email}`,
        ...built,
      }
    }
    case 'enterprise': {
      if (!emailOk(email)) throw new Error('Valid email is required')
      const rows = fieldRows(body, [
        ['Name', ['name']],
        ['Role', ['role']],
        ['Email', ['email']],
        ['Organisation', ['organisation', 'organization', 'company']],
        ['AI systems', ['systems', 'system_count']],
        ['Requirements', ['requirements']],
        ['Message', ['message']],
      ])
      const built = opsMail('New enterprise inquiry', rows)
      return {
        to: OPS,
        replyTo: email,
        subject: `Enterprise inquiry: ${name || company || email}`,
        ...built,
      }
    }
    case 'diagnostic-lead': {
      if (!emailOk(email)) throw new Error('Valid email is required')
      const band = clip(body.risk_band, 40)
      const org = company || '—'
      const rows = fieldRows(body, [
        ['Name', ['name']],
        ['Email', ['email']],
        ['Organisation', ['organisation', 'organization', 'company']],
        ['Role', ['role']],
        ['Sector', ['sector']],
        ['Org size', ['org_size']],
        ['Risk band', ['risk_band']],
        ['Score', ['risk_score']],
        ['Weighted', ['weighted_score']],
        ['Multiplier', ['multiplier']],
        ['Flags', ['flags']],
        ['Recommendations', ['recommendations']],
        ['Summary', ['risk_summary']],
        ['Framework', ['framework_version']],
        ['Date', ['report_date']],
        ['Result id', ['result_id', 'rid']],
      ])
      const built = opsMail('New diagnostic submission', rows)
      return {
        to: OPS,
        replyTo: email,
        subject: `New RegAnchor diagnostic: ${band || 'result'} - ${org}`,
        ...built,
      }
    }
    default:
      throw new Error('Unknown kind')
  }
}

function quote(t: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:0;margin-bottom:16px;">
  <tr>
    <td style="border-left-width:3px;border-left-style:solid;border-left-color:#533AFD;padding-top:4px;padding-bottom:4px;padding-left:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#374151;">${nl2br(t)}</td>
  </tr>
</table>`
}

function buildHelpAck(opts: {
  to: string
  firstName: string
  subject: string
  topic: string
  page: string
  message: string
}) {
  const { to, firstName } = opts
  const reqSubject = clip(opts.subject, 120)
  const msg = clip(opts.message, 600)
  const excerpt = msg.length >= 600 ? msg.slice(0, 280).trimEnd() + '…' : msg.length > 280 ? msg.slice(0, 280).trimEnd() + '…' : msg
  const greeting = `Dear ${firstName || 'there'},`
  const l1 = `Thank you for getting in touch. This is to confirm that we have received your request.`
  const l2 = 'For your reference, you wrote:'
  const quoted = [reqSubject, excerpt].filter(Boolean).join('\n\n')
  const l4 = 'Should you wish to add anything in the meantime, simply reply to this email.'
  const signoff = 'With kind regards,'
  const heading = "We've received your request"
  const subject = reqSubject ? `We've received your request: ${reqSubject}` : "We've received your request"
  const inner = [
    h1(heading),
    para(greeting),
    para(l1),
    quoted ? para(l2) + quote(quoted) : '',
    para(l4),
    cta(CLIENT_REQUESTS_URL, 'View your request'),
    `<p style="margin-top:24px;margin-bottom:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#0A0E14;">${esc(signoff)}<br>The RegAnchor team</p>`,
  ].join('')
  const text = [
    greeting, '', l1, '',
    ...(quoted ? [l2, '', quoted.split('\n').map((x) => '> ' + x).join('\n'), ''] : []),
    l4, '',
    `View your request: ${CLIENT_REQUESTS_URL}`, '',
    signoff, 'The RegAnchor team', '', 'RegAnchor', OPS,
  ].join('\n')
  return {
    to,
    replyTo: OPS,
    subject,
    text,
    html: shell(heading, inner, {
      preheader: reqSubject
        ? `Thank you, we have received "${reqSubject}".`
        : 'Thank you, we have received your request.',
    }),
  }
}

function buildAck(opts: {
  to: string
  name: string
  company: string
  band: string
  resultId: string
}) {
  const { to, name, company, band, resultId } = opts
  const href = buyUrl(resultId)
  const parts = [
    `Hello ${name || 'there'},`,
    '',
    'Thank you for completing the RegAnchor AI Risk Diagnostic.',
  ]
  if (company || band) {
    parts.push('', [company, band].filter(Boolean).join(' · '))
  }
  parts.push('', 'The full report is £295. It covers domain findings, regulatory mapping, and a board-ready PDF.')
  parts.push('', href)
  parts.push('', 'RegAnchor', OPS)
  const inner = [
    h1('Your RegAnchor diagnostic'),
    para(`Hello ${name || 'there'},`),
    para('Thank you for completing the RegAnchor AI Risk Diagnostic.'),
    quietContext(company, band),
    para('The full report is £295. It covers domain findings, regulatory mapping, and a board-ready PDF.'),
    cta(href, 'Access Full Exposure Report'),
  ].join('')
  const subject = company
    ? `AI Risk Diagnostic Complete: ${company}`
    : 'AI Risk Diagnostic Complete'
  const preheader = company
    ? `Diagnostic summary complete for ${company}. Access the full Exposure Report.`
    : 'Diagnostic summary complete. Access the full Exposure Report.'
  return {
    to,
    replyTo: OPS,
    subject,
    text: parts.join('\n'),
    html: shell('Your RegAnchor diagnostic', inner, { preheader }),
  }
}

function buildPortalAlert(to: string, body: Record<string, unknown>) {
  const name = clip(body.to_name || body.name, 120)
  const title = clip(body.alert_title || body.subject, 200)
  const message = clip(body.alert_body || body.message, 8000)
  const heading = title || 'RegAnchor alert'
  const inner = h1(heading) + para(`Hello ${name || 'there'},`) + para(message || '')
  return {
    to,
    replyTo: OPS,
    subject: heading,
    text: `Hello ${name || 'there'},\n\n${title}\n\n${message}\n\nRegAnchor\n${OPS}`,
    html: shell(heading, inner),
  }
}

const BUDGET_ALERT_TYPES = ['budget_warning', 'budget_over', 'budget_projected']
const INVENTORY_ALERT_TYPES = ['gateway_new_model', 'gateway_new_tool']
const MONITORING_ALERT_TYPES = [...BUDGET_ALERT_TYPES, ...INVENTORY_ALERT_TYPES]

function buildBudgetAlert(to: string, name: string, title: string, message: string, alertType: string) {
  const inventory = INVENTORY_ALERT_TYPES.includes(alertType)
  const heading = title || (inventory ? 'Monitoring alert' : 'Budget alert')
  const openUrl = `${APP_ORIGIN}/gateway#${inventory ? 'inventory' : 'budgets'}`
  const footer = 'You receive this because you turned on monitoring alert emails in RegAnchor Settings.'
  const inner = [
    h1(heading),
    para(`Hello ${name || 'there'},`),
    para(message),
    cta(openUrl, 'Open Monitoring'),
    `<p style="margin-top:16px;margin-bottom:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#6B7280;">${esc(footer)}</p>`,
  ].join('')
  return {
    from: FROM_NOREPLY,
    to,
    replyTo: OPS,
    subject: heading,
    text: `Hello ${name || 'there'},\n\n${message}\n\nOpen Monitoring: ${openUrl}\n\n${footer}\n\nRegAnchor`,
    html: shell(heading, inner, { preheader: message.slice(0, 140) }),
  }
}

async function sendBudgetAlert(req: Request, body: Record<string, unknown>, apiKey: string) {
  const supabase = serviceClient()
  const secret = req.headers.get('x-cron-secret') || ''
  if (secret.length < 32) return json({ error: 'Not allowed' }, 401)
  const { data: allowed } = await supabase.rpc('alert_mail_secret_ok', { p_secret: secret })
  if (allowed !== true) return json({ error: 'Not allowed' }, 401)

  const alertId = clip(body.alert_id, 36)
  if (!UUID_RE.test(alertId)) return json({ error: 'Valid alert_id is required' }, 400)
  const { data: alert } = await supabase
    .from('governance_alerts')
    .select('id,org_id,alert_type,title,body,email_sent')
    .eq('id', alertId)
    .maybeSingle()
  if (!alert || !MONITORING_ALERT_TYPES.includes(alert.alert_type)) return json({ error: 'Alert not found' }, 404)

  const { data: claimed } = await supabase
    .from('governance_alerts')
    .update({ email_sent: true, email_sent_at: new Date().toISOString() })
    .eq('id', alertId)
    .eq('email_sent', false)
    .select('id')
  if (!claimed?.length) return json({ ok: true, sent: 0, already_sent: true })

  const { data: prefs } = await supabase
    .from('notification_preferences')
    .select('user_id')
    .eq('org_id', alert.org_id)
    .eq('email_budget_alerts', true)
  const optedIn = (prefs || []).map((p) => p.user_id as string)
  const { data: members } = optedIn.length
    ? await supabase.from('org_members').select('user_id').eq('org_id', alert.org_id).in('user_id', optedIn)
    : { data: [] as Array<{ user_id: string }> }
  const memberIds = (members || []).map((m) => m.user_id as string)
  const { data: people } = memberIds.length
    ? await supabase.from('profiles').select('id,email,full_name').in('id', memberIds)
    : { data: [] as Array<{ id: string; email?: string; full_name?: string }> }

  let sent = 0
  let attempted = 0
  for (const person of people || []) {
    const to = clip(person.email, 254).toLowerCase()
    if (!emailOk(to)) continue
    attempted++
    const mail = buildBudgetAlert(
      to,
      clip(person.full_name, 120).split(/\s+/)[0] || '',
      clip(alert.title, 200),
      clip(alert.body, 4000),
      alert.alert_type,
    )
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: mail.from,
        to: [mail.to],
        reply_to: mail.replyTo,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
    })
    if (res.ok) sent++
    else console.error('[send-mail] budget-alert send failed', await res.json().catch(() => ({})))
  }

  if (attempted > 0 && sent === 0) {
    await supabase.from('governance_alerts').update({ email_sent: false, email_sent_at: null }).eq('id', alertId)
    return json({ error: 'Send failed' }, 502)
  }
  return json({ ok: true, sent })
}

function buildAdminReply(to: string, body: Record<string, unknown>) {
  const name = clip(body.to_name || body.name, 120)
  const title = clip(body.alert_title || body.subject, 200)
  const message = clip(body.alert_body || body.message, 8000)
  const heading = title || 'RegAnchor support'
  const inner =
    h1(heading) +
    para(`Hello ${name || 'there'},`) +
    `<p style="margin-top:0;margin-bottom:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#0A0E14;">${nl2br(message || '')}</p>`
  return {
    to,
    replyTo: OPS,
    subject: heading,
    text: `Hello ${name || 'there'},\n\n${message}\n\nRegAnchor\n${OPS}`,
    html: shell(heading, inner),
  }
}

function inviteUrlOk(raw: string): boolean {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    const host = u.hostname.toLowerCase()
    const allowed =
      host === 'app.reganchor.com' ||
      host === 'reganchor.com' ||
      host === 'www.reganchor.com' ||
      host === 'localhost' ||
      host.endsWith('.workers.dev')
    if (!allowed) return false
    const path = u.pathname.replace(/\/+$/, '') || '/'
    const isInvitePath = path === '/invite' || path.endsWith('/invite')
    const isLegacyLogin = path.includes('/login')
    if (!isInvitePath && !isLegacyLogin) return false
    const token = u.searchParams.get('token') || u.searchParams.get('invite') || ''
    return token.length >= 16 && token.length <= 200
  } catch {
    return false
  }
}

function buildOrgInvite(opts: {
  to: string
  orgName: string
  role: string
  inviteUrl: string
  inviterName: string
}) {
  const { to, orgName, role, inviteUrl, inviterName } = opts
  const roleLabel = ROLE_LABELS[role] || role
  const who = inviterName || 'A teammate'
  const heading = `Join ${orgName} on RegAnchor`
  const text = [
    `Hello,`,
    '',
    `${who} invited you to join ${orgName} on RegAnchor as ${roleLabel}.`,
    '',
    `Open the link below with ${to} to accept. If you are new, create a password there:`,
    inviteUrl,
    '',
    'This link expires in 14 days. If you were not expecting this, you can ignore it.',
    '',
    'RegAnchor',
  ].join('\n')
  const inner = [
    h1(heading),
    para('Hello,'),
    para(`${who} invited you to join ${orgName} on RegAnchor as ${roleLabel}.`),
    para(`Continue with ${to}. New to RegAnchor? Create a password on the next screen.`),
    cta(inviteUrl, 'Accept invite'),
    para('This link expires in 14 days. If you were not expecting this, you can ignore it.'),
  ].join('')
  return {
    from: FROM_NOREPLY,
    to,
    replyTo: OPS,
    subject: `You're invited to ${orgName} on RegAnchor`,
    text,
    html: shell(heading, inner),
  }
}

function formatDueLine(dueDate?: string | null) {
  const raw = clip(dueDate, 32)
  if (!raw) return 'No due date set.'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw)
  if (!m) return `Due ${raw}.`
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (!y || !mo || !d) return `Due ${raw}.`
  const label = new Date(y, mo - 1, d).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  return `Due ${label}.`
}

function buildControlAssignment(opts: {
  to: string
  controlTitle: string
  dueDate?: string | null
  openUrl: string
  assignerName: string
  orgName: string
}) {
  const { to, controlTitle, dueDate, openUrl, assignerName, orgName } = opts
  const who = assignerName || 'A teammate'
  const title = controlTitle || 'a control'
  const dueLine = formatDueLine(dueDate)
  const heading = "You've been assigned a control"
  const text = [
    'Hello,',
    '',
    `${who} assigned you ${title} in ${orgName}.`,
    '',
    dueLine,
    '',
    `Open the control: ${openUrl}`,
    '',
    'This appears under My work in RegAnchor.',
    '',
    'RegAnchor',
  ].join('\n')
  const inner = [
    h1(heading),
    para('Hello,'),
    para(`${who} assigned you ${title} in ${orgName}.`),
    para(dueLine),
    cta(openUrl, 'Open control'),
    `<p style="margin-top:16px;margin-bottom:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#6B7280;">This appears under My work in RegAnchor.</p>`,
  ].join('')
  return {
    from: FROM_NOREPLY,
    to,
    replyTo: OPS,
    subject: `You've been assigned ${title}`,
    text,
    html: shell(heading, inner),
    template: {
      id: CONTROL_ASSIGNMENT_TEMPLATE_ID,
      variables: {
        CONTROL_TITLE: title,
        DUE_LINE: dueLine,
        OPEN_URL: openUrl,
        ASSIGNER_NAME: who,
        ORG_NAME: orgName,
      },
    },
  }
}

function buildPostureDecision(opts: {
  to: string
  firstName: string
  orgName: string
  decision: 'approved' | 'declined'
  retentionDays: number
  note: string
}) {
  const { to, firstName, orgName, decision, retentionDays, note } = opts
  const openUrl = `${APP_ORIGIN}/gateway`
  const greeting = `Hello ${firstName || 'there'},`
  const approved = decision === 'approved'
  const heading = approved ? 'Prompt capture is on' : 'Prompt capture request declined'
  const subject = approved
    ? `Prompt capture approved for ${orgName}`
    : `Prompt capture request declined for ${orgName}`
  const summary = approved
    ? `RegAnchor approved your prompt capture request for ${orgName}. Prompts and responses will be kept for ${retentionDays} days, then deleted automatically.`
    : `RegAnchor declined your prompt capture request for ${orgName}. Prompt capture remains off (metadata only).`
  const followUp = approved
    ? 'You can turn prompt capture off at any time from Monitoring.'
    : 'Reply to this email if you have questions or want to discuss alternatives.'
  const inner = [
    h1(heading),
    para(greeting),
    para(summary),
    note ? para('Note from RegAnchor:') + quote(note) : '',
    para(followUp),
    cta(openUrl, 'Open Monitoring'),
  ].join('')
  const text = [
    greeting,
    '',
    summary,
    ...(note ? ['', 'Note from RegAnchor:', ...note.split('\n').map((x) => '> ' + x)] : []),
    '',
    followUp,
    '',
    `Open Monitoring: ${openUrl}`,
    '',
    'RegAnchor',
    OPS,
  ].join('\n')
  return {
    from: FROM_NOREPLY,
    to,
    replyTo: OPS,
    subject,
    text,
    html: shell(heading, inner, { preheader: summary.slice(0, 140) }),
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const apiKey = Deno.env.get('RESEND_API_KEY')
  if (!apiKey) return json({ error: 'Mail is not configured' }, 503)

  try {
    const body = (await req.json()) as Record<string, unknown>
    const kind = clip(body.kind, 40) as Kind
    if (!KINDS.includes(kind)) return json({ error: 'Unknown kind' }, 400)
    if (kind === 'budget-alert') return await sendBudgetAlert(req, body, apiKey)

    let helpAck: { to: string; replyTo: string; subject: string; text: string; html: string } | null = null
    let mail: {
      from?: string
      to: string
      replyTo: string
      subject: string
      text: string
      html: string
      template?: {
        id: string
        variables: Record<string, string>
      }
    }

    if (OPS_KINDS.includes(kind)) {
      mail = buildOps(kind, body)
    } else if (kind === 'diagnostic-ack') {
      const resultId = clip(body.result_id || body.rid, 36)
      if (!UUID_RE.test(resultId)) {
        return json({ error: 'Valid result_id is required' }, 400)
      }
      const supabase = serviceClient()
      const { data: row, error } = await supabase
        .from('diagnostic_results')
        .select('id, respondent_email, respondent_name, organisation, risk_band')
        .eq('id', resultId)
        .maybeSingle()
      if (error) {
        console.error('[send-mail] diagnostic-ack lookup', error.message)
        return json({ error: 'Send failed' }, 500)
      }
      if (!row) return json({ error: 'Diagnostic result not found' }, 400)
      const to = clip(row.respondent_email, 254).toLowerCase()
      if (!emailOk(to)) return json({ error: 'Valid email is required' }, 400)

      // Display from the row; payload may fill blanks (e.g. human band label).
      // Never trust payload email for To.
      const name =
        clip(row.respondent_name, 120) ||
        clip(body.name || body.client_name || body.to_name, 120)
      const company =
        clip(row.organisation, 200) ||
        clip(body.company || body.organisation || body.organization, 200)
      const band = clip(body.risk_band, 40) || clip(row.risk_band, 40)

      mail = buildAck({ to, name, company, band, resultId: row.id })
    } else if (kind === 'help-request') {
      const auth = await requireUser(req)
      if ('error' in auth && auth.error) return auth.error
      const requestId = clip(body.request_id, 36)
      if (!UUID_RE.test(requestId)) return json({ error: 'Valid request_id is required' }, 400)
      const { data: hr } = await auth.supabase!
        .from('support_requests')
        .select('id,org_id,requested_by,subject,category,client_message,page_title,page_path,attachment_name')
        .eq('id', requestId)
        .maybeSingle()
      if (!hr || hr.requested_by !== auth.user!.id) return json({ error: 'Request not found' }, 404)
      const [{ data: org }, { data: who }] = await Promise.all([
        auth.supabase!.from('organisations').select('name').eq('id', hr.org_id).maybeSingle(),
        auth.supabase!.from('profiles').select('full_name,email').eq('id', auth.user!.id).maybeSingle(),
      ])
      const requester = clip(who?.full_name, 120) || clip(who?.email || auth.user!.email, 254)
      const replyTo = clip(who?.email || auth.user!.email, 254).toLowerCase()
      const rows: Row[] = [
        { label: 'Name', value: requester },
        { label: 'Email', value: replyTo },
        { label: 'Organisation', value: clip(org?.name, 200) },
        { label: 'Topic', value: clip(hr.category, 60) },
        { label: 'Page', value: [clip(hr.page_title, 120), clip(hr.page_path, 300)].filter(Boolean).join(' · ') },
        { label: 'Request subject', value: clip(hr.subject, 200) },
        { label: 'Message', value: clip(hr.client_message, 4000) },
        {
          label: 'Attachment',
          value: hr.attachment_name ? `${clip(hr.attachment_name, 200)} (view in Control Centre)` : '',
        },
      ].filter((r) => r.value)
      const orgName = clip(org?.name, 120)
      const heading = 'New client help request'
      // Client acknowledgement, sent after the ops email succeeds (best-effort)
      if (emailOk(replyTo)) {
        helpAck = buildHelpAck({
          to: replyTo,
          firstName: clip(who?.full_name, 120).split(/\s+/)[0] || '',
          subject: clip(hr.subject, 120),
          topic: clip(hr.category, 60),
          page: clip(hr.page_title, 120) || clip(hr.page_path, 300),
          message: clip(hr.client_message, 4000),
        })
      }
      mail = {
        to: OPS,
        replyTo: emailOk(replyTo) ? replyTo : OPS,
        // House pattern '<Kind>: <Name> - <Org>' (as Contact)
        subject: `Help request: ${requester}${orgName ? ' - ' + orgName : ''}`,
        text: `${heading}\n\n${rowsText(rows)}\n\nOpen in Control Centre: ${ADMIN_REQUESTS_URL}`,
        html: shell(heading, h1(heading) + fieldTable(rows) + cta(ADMIN_REQUESTS_URL, 'Open in Control Centre'), {
          preheader: [requester, orgName, clip(hr.subject, 120)].filter(Boolean).join(' · '),
        }),
      }
    } else if (kind === 'portal-alert') {
      const auth = await requireUser(req)
      if ('error' in auth && auth.error) return auth.error
      const userEmail = clip(auth.user!.email, 254).toLowerCase()
      if (!emailOk(userEmail)) return json({ error: 'Valid email is required' }, 400)
      mail = buildPortalAlert(userEmail, body)
    } else if (kind === 'admin-reply') {
      const auth = await requireUser(req)
      if ('error' in auth && auth.error) return auth.error
      const { data: profile } = await auth.supabase!
        .from('profiles')
        .select('role')
        .eq('id', auth.user!.id)
        .maybeSingle()
      if (!profile || profile.role !== 'mla_admin') {
        return json({ error: 'Admin access required' }, 403)
      }
      const to = clip(body.to_email || body.email, 254).toLowerCase()
      if (!emailOk(to)) return json({ error: 'Valid email is required' }, 400)
      mail = buildAdminReply(to, body)
    } else if (kind === 'org-invite') {
      const auth = await requireUser(req)
      if ('error' in auth && auth.error) return auth.error
      const inviteId = clip(body.invite_id, 36)
      if (!UUID_RE.test(inviteId)) return json({ error: 'Valid invite_id is required' }, 400)
      const inviteUrl = clip(body.invite_url, 2000)
      if (!inviteUrlOk(inviteUrl)) {
        return json(
          {
            error:
              'Invite link was rejected. Use https://app.reganchor.com/invite?token=… (or legacy /login?invite=).',
          },
          400,
        )
      }

      const { data: invite, error: inviteErr } = await auth.supabase!
        .from('org_invites')
        .select('id, org_id, email, role, expires_at, accepted_at, revoked_at, invited_by')
        .eq('id', inviteId)
        .maybeSingle()
      if (inviteErr) {
        console.error('[send-mail] org-invite lookup', inviteErr.message)
        return json({ error: 'Send failed' }, 500)
      }
      if (!invite) return json({ error: 'Invite not found' }, 404)
      if (invite.accepted_at || invite.revoked_at) {
        return json({ error: 'Invite is no longer active' }, 400)
      }
      if (invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now()) {
        return json({ error: 'Invite has expired' }, 400)
      }

      const { data: membership } = await auth.supabase!
        .from('org_members')
        .select('role')
        .eq('org_id', invite.org_id)
        .eq('user_id', auth.user!.id)
        .maybeSingle()
      if (!membership || !['owner', 'admin'].includes(membership.role)) {
        return json({ error: 'Admin access required' }, 403)
      }

      const to = clip(invite.email, 254).toLowerCase()
      if (!emailOk(to)) return json({ error: 'Valid email is required' }, 400)

      const [{ data: org }, { data: inviter }] = await Promise.all([
        auth.supabase!.from('organisations').select('name').eq('id', invite.org_id).maybeSingle(),
        invite.invited_by
          ? auth.supabase!
              .from('profiles')
              .select('full_name, email')
              .eq('id', invite.invited_by)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ])
      const orgName = clip(org?.name, 120) || 'your organisation'
      const inviterName =
        clip(inviter?.full_name, 120) || clip(inviter?.email, 120) || clip(auth.user!.email, 120)

      mail = buildOrgInvite({
        to,
        orgName,
        role: clip(invite.role, 40),
        inviteUrl,
        inviterName,
      })
    } else if (kind === 'control-assignment') {
      const auth = await requireUser(req)
      if ('error' in auth && auth.error) return auth.error
      const assignmentId = clip(body.assignment_id, 36)
      if (!UUID_RE.test(assignmentId)) {
        return json({ error: 'Valid assignment_id is required' }, 400)
      }

      const { data: assignment, error: assignErr } = await auth.supabase!
        .from('control_assignments')
        .select(
          'id, org_id, assigned_to, due_date, governance_controls(title, control_number)',
        )
        .eq('id', assignmentId)
        .maybeSingle()
      if (assignErr) {
        console.error('[send-mail] control-assignment lookup', assignErr.message)
        return json({ error: 'Send failed' }, 500)
      }
      if (!assignment) return json({ error: 'Assignment not found' }, 404)
      if (!assignment.assigned_to) {
        return json({ error: 'Assignment has no assignee' }, 400)
      }
      if (assignment.assigned_to === auth.user!.id) {
        return json({ ok: true, skipped: true })
      }

      const { data: membership } = await auth.supabase!
        .from('org_members')
        .select('role')
        .eq('org_id', assignment.org_id)
        .eq('user_id', auth.user!.id)
        .maybeSingle()
      if (!membership) {
        return json({ error: 'Org access required' }, 403)
      }

      const [{ data: assignee }, { data: org }, { data: assigner }] = await Promise.all([
        auth.supabase!
          .from('profiles')
          .select('id, email, full_name, first_name, last_name')
          .eq('id', assignment.assigned_to)
          .maybeSingle(),
        auth.supabase!.from('organisations').select('name').eq('id', assignment.org_id).maybeSingle(),
        auth.supabase!
          .from('profiles')
          .select('full_name, first_name, last_name, email')
          .eq('id', auth.user!.id)
          .maybeSingle(),
      ])

      const to = clip(assignee?.email, 254).toLowerCase()
      if (!emailOk(to)) return json({ error: 'Assignee has no valid email' }, 400)

      const ctrl = Array.isArray(assignment.governance_controls)
        ? assignment.governance_controls[0]
        : assignment.governance_controls
      const rawTitle = clip(ctrl?.title, 200) || 'a control'
      const num = ctrl?.control_number
      const code =
        num == null || num === ''
          ? null
          : `C${String(num).replace(/^c/i, '')}`
      const controlTitle = code ? `${code} ${rawTitle}` : rawTitle
      const orgName = clip(org?.name, 120) || 'your organisation'
      const assignerName =
        clip(
          [assigner?.first_name, assigner?.last_name].filter(Boolean).join(' ') ||
            assigner?.full_name ||
            assigner?.email ||
            auth.user!.email,
          120,
        ) || 'A teammate'
      const openUrl = `${APP_ORIGIN}/controls/${assignment.id}`

      mail = buildControlAssignment({
        to,
        controlTitle,
        dueDate: assignment.due_date,
        openUrl,
        assignerName,
        orgName,
      })
    } else if (kind === 'posture-decision') {
      const auth = await requireUser(req)
      if ('error' in auth && auth.error) return auth.error
      const { data: profile } = await auth.supabase!
        .from('profiles')
        .select('role')
        .eq('id', auth.user!.id)
        .maybeSingle()
      if (!profile || profile.role !== 'mla_admin') {
        return json({ error: 'Admin access required' }, 403)
      }
      const requestId = clip(body.request_id, 36)
      if (!UUID_RE.test(requestId)) return json({ error: 'Valid request_id is required' }, 400)

      const { data: pr, error: prErr } = await auth.supabase!
        .from('org_posture_requests')
        .select('id, org_id, request_type, status, payload, requested_by, decision_note')
        .eq('id', requestId)
        .maybeSingle()
      if (prErr) {
        console.error('[send-mail] posture-decision lookup', prErr.message)
        return json({ error: 'Send failed' }, 500)
      }
      if (!pr || (pr.status !== 'approved' && pr.status !== 'declined')) {
        return json({ error: 'Decided posture request not found' }, 404)
      }
      if (!pr.requested_by) return json({ ok: true, skipped: true })

      const [{ data: org }, { data: who }] = await Promise.all([
        auth.supabase!.from('organisations').select('name').eq('id', pr.org_id).maybeSingle(),
        auth.supabase!.from('profiles').select('email, full_name').eq('id', pr.requested_by).maybeSingle(),
      ])
      const to = clip(who?.email, 254).toLowerCase()
      if (!emailOk(to)) return json({ ok: true, skipped: true })

      const payload = (pr.payload || {}) as { applied_retention_days?: number; content_retention_days?: number }
      const retentionDays = Number(payload.applied_retention_days || payload.content_retention_days || 30)
      mail = buildPostureDecision({
        to,
        firstName: clip(who?.full_name, 120).split(/\s+/)[0] || '',
        orgName: clip(org?.name, 120) || 'your organisation',
        decision: pr.status,
        retentionDays,
        note: clip(pr.decision_note, 500),
      })
    } else {
      return json({ error: 'Unknown kind' }, 400)
    }

    const payload: Record<string, unknown> = {
      from: mail.from || FROM_OPS,
      to: [mail.to],
      reply_to: mail.replyTo,
    }
    if (mail.template?.id) {
      payload.template = {
        id: mail.template.id,
        variables: mail.template.variables,
      }
    } else {
      payload.subject = mail.subject
      payload.text = mail.text
      payload.html = mail.html
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
    const resJson = await res.json()
    if (!res.ok) {
      // Template send can fail if unpublished / vars mismatch — fall back to HTML.
      if (mail.template?.id) {
        console.error('[send-mail] template send failed; falling back to HTML', resJson)
        const fallback = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: mail.from || FROM_OPS,
            to: [mail.to],
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
            reply_to: mail.replyTo,
          }),
        })
        const fallbackJson = await fallback.json()
        if (!fallback.ok) {
          console.error('[send-mail]', fallbackJson)
          return json({ error: 'Send failed' }, 502)
        }
        return json({ ok: true, id: fallbackJson.id, fallback: true })
      }
      console.error('[send-mail]', resJson)
      return json({ error: 'Send failed' }, 502)
    }
    let ackId: string | undefined
    if (helpAck) {
      // Ack failure must never fail the ops send
      try {
        const ackRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: FROM_OPS,
            to: [helpAck.to],
            reply_to: helpAck.replyTo,
            subject: helpAck.subject,
            text: helpAck.text,
            html: helpAck.html,
          }),
        })
        const ackJson = await ackRes.json().catch(() => ({}))
        if (ackRes.ok) ackId = ackJson.id
        else console.error('[send-mail] help-request-ack failed', ackJson)
      } catch (e) {
        console.error('[send-mail] help-request-ack error', e)
      }
    }
    return json({ ok: true, id: resJson.id, ...(ackId ? { ack_id: ackId } : {}) })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Send failed'
    console.error('[send-mail]', message)
    const known = message === 'Valid email is required'
    return json({ error: known ? message : 'Send failed' }, known ? 400 : 500)
  }
})
