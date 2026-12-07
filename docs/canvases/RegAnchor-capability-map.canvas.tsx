import {
  Callout,
  Card,
  CardBody,
  CardHeader,
  Code,
  Divider,
  Grid,
  H1,
  H2,
  H3,
  Pill,
  Row,
  Spacer,
  Stack,
  Stat,
  Table,
  Text,
  useHostTheme,
} from "cursor/canvas";

const LAYERS = [
  {
    layer: "1 · Inventory",
    what: "AI Asset Registry",
    status: "Live",
    endpoints: "Portal Registry UI",
    job: "Name every system/agent, risk tier, owner, provider, model",
  },
  {
    layer: "2 · Credentials",
    what: "Org Admin key + asset runtime key",
    status: "Live",
    endpoints: "provider-connect / org-provider-* / Vault",
    job: "Store keys encrypted; never expose plaintext via MCP",
  },
  {
    layer: "3 · Metering",
    what: "Usage & cost signals",
    status: "Live",
    endpoints: "provider-insights + provider-insights-sync",
    job: "Pull provider usage; attribute tokens/cost to assets",
  },
  {
    layer: "4 · Runtime gate",
    what: "Governed Anthropic gateway",
    status: "Live",
    endpoints: "gateway.reganchor.com → gateway-anthropic",
    job: "Client uses ra_gw_…; RegAnchor forwards + records usage",
  },
  {
    layer: "5 · Agent control plane",
    what: "RegAnchor MCP",
    status: "Live (pre-marketplace)",
    endpoints: "mcp.reganchor.com/mcp + OAuth AS",
    job: "Cursor/agents call tools as the signed-in user",
  },
];

const MCP_TOOLS = [
  { tool: "list_assets / get_asset", who: "Member", unlocks: "See governed inventory from the IDE" },
  { tool: "connection_status", who: "Member", unlocks: "Know if keys are connected (no secrets)" },
  { tool: "list_controls / policy_context", who: "Member", unlocks: "Controls & policy context beside the code" },
  { tool: "refresh_insights", who: "Owner/admin", unlocks: "Refresh usage/cost from the agent session" },
  { tool: "gateway_token_mint / list / revoke", who: "Owner/admin", unlocks: "Mint/revoke runtime gate tokens without leaving Cursor" },
];

const AUTH_PATHS = [
  {
    path: "Device login",
    who: "CLI / scripts",
    flow: "user_code → portal Approve → ra_mcp_at_ + ra_mcp_rt_",
    note: "Header Bearer in mcp.json",
  },
  {
    path: "Portal Connect",
    who: "Portal Integrations",
    flow: "Issue snippet for Cursor/Codex/Claude",
    note: "Same token family; sessions list + revoke",
  },
  {
    path: "OAuth (Cursor Authenticate)",
    who: "Cursor Desktop",
    flow: "mcp.reganchor.com/authorize → portal Allow → localhost:8787/callback",
    note: "localhost is on the client's PC; marketplace-ready shape",
  },
];

export default function RegAnchorCapabilityMap() {
  const { tokens: t } = useHostTheme();

  return (
    <Stack gap={24} style={{ padding: 24, maxWidth: 960 }}>
      <Stack gap={8}>
        <H1>RegAnchor capability map</H1>
        <Text tone="secondary" style={{ maxWidth: 720 }}>
          What we built from provider APIs through usage, the mint-key gateway harness,
          and MCP — and how those pieces fit AI governance.
        </Text>
        <Row gap={8} style={{ flexWrap: "wrap" }}>
          <Pill tone="success" size="sm">
            Live tested
          </Pill>
          <Pill tone="neutral" size="sm">
            Pre-marketplace MCP
          </Pill>
          <Pill tone="neutral" size="sm">
            Registry evolution in progress
          </Pill>
        </Row>
      </Stack>

      <Callout tone="info" title="One sentence">
        RegAnchor is the governance control plane for AI assets: inventory and risk in
        the portal, credentials in Vault, usage/cost visibility, an optional runtime
        gate for Anthropic traffic, and an MCP so agents operate under the same identity
        and permissions as a human admin.
      </Callout>

      <Grid columns={4} gap={12}>
        <Stat value="5" label="Capability layers" />
        <Stat value="2" label="Traffic planes" tone="info" />
        <Stat value="9" label="MCP tools (v1)" />
        <Stat value="3" label="MCP auth paths" />
      </Grid>

      <Divider />

      <H2>How the layers stack</H2>
      <Text tone="secondary" size="small">
        Bottom = inventory truth. Top = agents acting with that truth. Gateway and MCP
        are different planes — do not conflate them.
      </Text>
      <Table
        headers={["Layer", "Product surface", "Status", "Ops endpoint", "Job"]}
        rows={LAYERS.map((r) => [r.layer, r.what, r.status, r.endpoints, r.job])}
        rowTone={LAYERS.map((_, i) => (i >= 3 ? "info" : undefined))}
      />

      <H2>Two planes (critical distinction)</H2>
      <Grid columns={2} gap={16}>
        <Card>
          <CardHeader>Runtime plane · Gateway</CardHeader>
          <CardBody>
            <Stack gap={10}>
              <Text>
                Moves <Text weight="semibold">model traffic</Text> (Anthropic Messages).
              </Text>
              <Code>ra_gw_… → gateway.reganchor.com/v1/messages → Anthropic</Code>
              <Text tone="secondary" size="small">
                Mint from asset Connection or MCP. Hash stored; plaintext once. Usage
                logged per asset (tokens/model/time). Prompts not stored by default.
              </Text>
              <Text size="small">
                Client terminal / app keeps working; RegAnchor sits as a governed proxy,
                not a model host.
              </Text>
            </Stack>
          </CardBody>
        </Card>
        <Card>
          <CardHeader>Control plane · MCP</CardHeader>
          <CardBody>
            <Stack gap={10}>
              <Text>
                Moves <Text weight="semibold">governance actions</Text> (tools), not chat
                completions.
              </Text>
              <Code>ra_mcp_at_… → mcp.reganchor.com/mcp → registry / controls / mint</Code>
              <Text tone="secondary" size="small">
                OAuth or device login. Same RLS as the portal. Never returns Vault keys.
              </Text>
              <Text size="small">
                Cursor Authenticate → branded authorize → portal Allow → client callback.
              </Text>
            </Stack>
          </CardBody>
        </Card>
      </Grid>

      <Divider />

      <H2>End-to-end journeys (simple)</H2>

      <H3>A · Connect a provider & see cost</H3>
      <Card variant="borderless">
        <CardBody>
          <Stack gap={8}>
            <Text size="small">
              1. Organisation → Providers → Admin API key (Vault)
            </Text>
            <Text size="small">
              2. Registry asset → Connection → Runtime key (same key the app uses)
            </Text>
            <Text size="small">
              3. provider-test / insights sync → Analytics ledger + cost estimates
            </Text>
            <Text tone="secondary" size="small">
              Ops:{" "}
              <Code>org-provider-connect</Code>, <Code>provider-connect</Code>,{" "}
              <Code>provider-insights</Code>, <Code>provider-insights-sync</Code>
            </Text>
          </Stack>
        </CardBody>
      </Card>

      <H3>B · Mint gateway key for a client terminal</H3>
      <Card variant="borderless">
        <CardBody>
          <Stack gap={8}>
            <Text size="small">
              1. Asset has a connected Anthropic runtime key
            </Text>
            <Text size="small">
              2. Mint labelled <Code>ra_gw_…</Code> (portal Connection or MCP tool)
            </Text>
            <Text size="small">
              3. Client sets Bearer on Messages calls →{" "}
              <Code>gateway.reganchor.com/v1/messages</Code>
            </Text>
            <Text size="small">
              4. Each success writes usage against that asset; revoke kills the next call
            </Text>
            <Text tone="secondary" size="small">
              Ops: <Code>asset-gateway-token</Code> · runtime:{" "}
              <Code>gateway-anthropic</Code> · CLI helpers in <Code>cli/</Code>
            </Text>
          </Stack>
        </CardBody>
      </Card>

      <H3>C · Cursor MCP (what you just tested live)</H3>
      <Card variant="borderless">
        <CardBody>
          <Stack gap={8}>
            <Text size="small">
              1. Cursor hits <Code>https://mcp.reganchor.com/mcp</Code> (Cloudflare host)
            </Text>
            <Text size="small">
              2. OAuth discovery → <Code>/authorize</Code> (pathless issuer — Cursor-safe)
            </Text>
            <Text size="small">
              3. Consent modal on <Code>reganchor.com/portal.html</Code> → Allow
            </Text>
            <Text size="small">
              4. Redirect to <Code>localhost:8787/callback</Code> on the user&apos;s machine
              (Cursor Desktop listener — expected for clients too)
            </Text>
            <Text size="small">
              5. Tools appear under reganchor-oauth; actions run as that user
            </Text>
            <Text tone="secondary" size="small">
              Ops: Cloudflare <Code>reganchor-mcp-host</Code> → Supabase{" "}
              <Code>mcp</Code> / <Code>mcp-oauth</Code> / <Code>mcp-auth</Code>
            </Text>
          </Stack>
        </CardBody>
      </Card>

      <Divider />

      <H2>MCP auth options</H2>
      <Table
        headers={["Path", "Audience", "Flow", "Notes"]}
        rows={AUTH_PATHS.map((a) => [a.path, a.who, a.flow, a.note])}
      />

      <H2>MCP tools v1</H2>
      <Table
        headers={["Tool", "Who", "Governance unlock"]}
        rows={MCP_TOOLS.map((t) => [t.tool, t.who, t.unlocks])}
      />

      <Divider />

      <H2>Why this matters for AI governance</H2>
      <Grid columns={2} gap={16}>
        <Stack gap={12}>
          <Card>
            <CardHeader trailing={<Pill tone="success" size="sm">Visible</Pill>}>
              Know what exists
            </CardHeader>
            <CardBody>
              <Text size="small">
                Registry + risk tiers + owners turn shadow AI into an auditable inventory.
                MCP brings that inventory into the IDE so agents cannot pretend assets are
                unknown.
              </Text>
            </CardBody>
          </Card>
          <Card>
            <CardHeader trailing={<Pill tone="success" size="sm">Attributed</Pill>}>
              Know what it costs
            </CardHeader>
            <CardBody>
              <Text size="small">
                Admin + runtime keys and insights sync attribute usage to assets — board /
                risk conversations get signals, not anecdotes.
              </Text>
            </CardBody>
          </Card>
        </Stack>
        <Stack gap={12}>
          <Card>
            <CardHeader trailing={<Pill tone="info" size="sm">Controlled</Pill>}>
              Know who can call models
            </CardHeader>
            <CardBody>
              <Text size="small">
                Gateway tokens are mintable, labelled, revocable, and metered. Lost laptop
                → revoke token; Anthropic master key stays in Vault.
              </Text>
            </CardBody>
          </Card>
          <Card>
            <CardHeader trailing={<Pill tone="info" size="sm">In-workflow</Pill>}>
              Govern where work happens
            </CardHeader>
            <CardBody>
              <Text size="small">
                MCP puts registry, controls, policy context, and token lifecycle beside the
                agent. Governance stops being a separate portal-only ritual.
              </Text>
            </CardBody>
          </Card>
        </Stack>
      </Grid>

      <Callout tone="neutral" title="What is not built yet (honest)">
        Marketplace listing packaging; deeper registry UX/copy polish; allow/deny prompt
        policy on the runtime path; full multi-provider gateway parity. MCP OAuth on the
        branded host is the prerequisite — that path is live and tested.
      </Callout>

      <Spacer height={8} />
      <Text tone="tertiary" size="small">
        Sources: docs/GATEWAY.md · docs/MCP.md · docs/MCP-OAUTH.md ·
        docs/AI-ASSET-REGISTRY-EVOLUTION.md · live test 2026-09-07
      </Text>
    </Stack>
  );
}
