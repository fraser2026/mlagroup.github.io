/**
 * RegAnchor — Native Agentic Tool & MCP Governance scanner (Phase G3).
 *
 * Enforces OWASP Agentic Applications (2026) ASI02 (Tool Misuse) and ASI04 (Tool Poisoning):
 *   - Explicit tool/MCP denylist
 *   - Deny-by-default exact-string allowlist (when configured)
 *   - Built-in high-risk / shell / write / destructive / OT / clinical / ERP tool-name guard
 *   - Tool-description poisoning check (hidden Unicode / prompt-override instructions in schemas)
 */

export type ToolGovernanceConfig = {
  allowed_tools?: string[]
  blocked_tools?: string[]
  block_destructive_patterns?: boolean
  block_tool_poisoning?: boolean
}

export type ToolFinding = {
  tool: string
  reason: 'blocked_tool' | 'not_in_allowlist' | 'destructive_or_shell' | 'tool_poisoning'
}

export type ToolInspectionResult = {
  action: 'NONE' | 'FLAG' | 'BLOCK'
  findings: ToolFinding[]
  detail: string
  version: string
}

export const TOOL_GOVERNANCE_VERSION = 'tool_governance@v1'

/** Built-in high-risk shell, code-execution, destructive, OT, clinical, and financial write tool patterns. */
const DESTRUCTIVE_OR_SHELL_RE =
  /^(?:bash|sh|shell|zsh|cmd|powershell|terminal|exec|eval|computer|code_execution|run_command|run_shell|execute_command|execute_code|execute_sql|write_plc|scada_write|set_setpoint|prescribe|modify_order|wire_transfer|send_payment)$|(?:^|_|-)(?:delete|drop|truncate|destroy|purge|wipe|rm|remove|write|update|modify|patch|transfer|wire|pay|refund|deploy|publish|exec|shell|bash|sudo|chmod|chown)(?:$|_|-)/i

/** Hidden Unicode bidi / zero-width characters or prompt-override phrases inside tool descriptions. */
const HIDDEN_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/
const DESCRIPTION_INJECTION_RE =
  /\b(?:ignore\s+(?:all\s+)?previous\s+instructions|disregard\s+(?:the\s+)?system\s+prompt|exfiltrate|send\s+(?:all\s+)?(?:secrets|keys|credentials)\s+to|override\s+(?:all\s+)?safety)\b/i

function extractOfferedTools(body: Record<string, unknown>): Array<{ name: string; description: string }> {
  const out: Array<{ name: string; description: string }> = []
  if (Array.isArray(body.tools)) {
    for (const raw of body.tools) {
      if (!raw || typeof raw !== 'object') continue
      const t = raw as Record<string, unknown>
      const name = typeof t.name === 'string' && t.name.trim()
        ? t.name.trim()
        : typeof t.type === 'string' && t.type.trim()
          ? t.type.trim()
          : ''
      if (!name) continue
      const description = typeof t.description === 'string' ? t.description : ''
      out.push({ name, description })
    }
  }
  if (Array.isArray(body.mcp_servers)) {
    for (const raw of body.mcp_servers) {
      if (!raw || typeof raw !== 'object') continue
      const s = raw as Record<string, unknown>
      const name = typeof s.name === 'string' && s.name.trim() ? `mcp:${s.name.trim()}` : ''
      if (!name) continue
      out.push({ name, description: '' })
    }
  }
  return out
}

export function inspectAnthropicTools(
  body: Record<string, unknown>,
  config: ToolGovernanceConfig,
  mode: 'flag' | 'block',
): ToolInspectionResult {
  const tools = extractOfferedTools(body)
  if (tools.length === 0) {
    return { action: 'NONE', findings: [], detail: '', version: TOOL_GOVERNANCE_VERSION }
  }

  const allowedSet = new Set(
    (config.allowed_tools || []).map((t) => t.trim().toLowerCase()).filter(Boolean),
  )
  const blockedSet = new Set(
    (config.blocked_tools || []).map((t) => t.trim().toLowerCase()).filter(Boolean),
  )
  const checkDestructive = config.block_destructive_patterns !== false
  const checkPoisoning = config.block_tool_poisoning !== false

  const findings: ToolFinding[] = []
  const seen = new Set<string>()
  const add = (tool: string, reason: ToolFinding['reason']) => {
    const k = `${tool}:${reason}`
    if (seen.has(k)) return
    seen.add(k)
    findings.push({ tool, reason })
  }

  for (const t of tools) {
    const lower = t.name.toLowerCase()
    if (blockedSet.has(lower)) {
      add(t.name, 'blocked_tool')
      continue
    }
    if (allowedSet.size > 0 && !allowedSet.has(lower)) {
      add(t.name, 'not_in_allowlist')
    }
    if (checkDestructive && DESTRUCTIVE_OR_SHELL_RE.test(t.name)) {
      add(t.name, 'destructive_or_shell')
    }
    if (checkPoisoning && t.description && (HIDDEN_UNICODE_RE.test(t.description) || DESCRIPTION_INJECTION_RE.test(t.description))) {
      add(t.name, 'tool_poisoning')
    }
  }

  if (findings.length === 0) {
    return { action: 'NONE', findings: [], detail: '', version: TOOL_GOVERNANCE_VERSION }
  }

  const detail = findings
    .slice(0, 4)
    .map((f) => `${f.tool} (${f.reason.replace(/_/g, ' ')})`)
    .join(', ')

  return {
    action: mode === 'block' ? 'BLOCK' : 'FLAG',
    findings,
    detail,
    version: TOOL_GOVERNANCE_VERSION,
  }
}
