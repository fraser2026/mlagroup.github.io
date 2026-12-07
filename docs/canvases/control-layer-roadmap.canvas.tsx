import {
  Callout,
  Card,
  CardBody,
  CardHeader,
  Divider,
  Grid,
  H1,
  H2,
  H3,
  Pill,
  Row,
  Stack,
  Stat,
  Table,
  Text,
  useState,
} from "cursor/canvas";

type Tone = "success" | "warning" | "info" | "neutral" | "danger";

const BUILT: Array<[string, string, string, Tone]> = [
  ["Gateway for Anthropic's API", "Live", "Verified 30 Oct: tokens per agent, every request recorded, Anthropic error format", "success"],
  ["Gateway for Claude on AWS Bedrock", "Live", "Verified 2 Nov on Document Intelligence Engine: normal and streamed, through Cloudflare, in the client's or a supplier's AWS account", "success"],
  ["Exact per-request pricing", "Live", "Anthropic list and contracted prices; Bedrock by region and route, synced daily from AWS", "success"],
  ["Budgets, hard blocks and lifts", "Live", "Organisation and agent budgets, block at 100%, audited lifts, Bedrock spend included", "success"],
  ["Budget alerts", "Live", "In app every 10 minutes, email opt-in per person", "success"],
  ["Reconciliation with Anthropic billing", "Live", "Daily per key and model; Bedrock reconciliation not built yet", "success"],
  ["Data protection (Cloudflare DLP)", "Live", "Financial information and national identifiers, flag mode; verified on Bedrock request and response 2 Nov", "success"],
  ["Prompt capture with audited viewing", "Live", "Opt-in per organisation, EU storage, every view in the audit log", "success"],
  ["Models and tools inventory", "Live", "First and last seen, new-model and new-tool alerts after 7 days", "success"],
  ["AWS account connection", "Live", "CloudFormation role or Bedrock API key, shared across assets, per-asset region", "success"],
  ["Fail open or fail closed", "Built, not drilled", "Logic in place; direct fallback never exercised on a real Cloudflare failure", "warning"],
  ["Bedrock API key accounts through the gateway", "Built, not tested", "Code path exists; no end-to-end request yet", "warning"],
];

const CLOUDFLARE: Array<[string, string, string, Tone]> = [
  ["DLP: financial and national ID profiles", "In use", "Flag mode on one gateway for every organisation", "success"],
  ["DLP: block mode per organisation", "To build", "Second gateway (reganchor-block) so block or flag is a routing choice per organisation", "info"],
  ["DLP: personal data, credentials, custom patterns", "Needs purchase", "Cloudflare Zero Trust DLP subscription", "warning"],
  ["Rate limits per organisation and agent", "To build", "In gateway-anthropic; Cloudflare rules only work as one global backstop", "info"],
  ["Cloudflare spend limit backstop", "To configure", "Eventually consistent, best effort; our own budgets stay the real control", "info"],
  ["Guardrails (Llama Guard)", "Later, paid", "Billed per token and needs content; an Enterprise option", "neutral"],
  ["Logpush long-term archive", "Blocked", "Exports full payloads regardless of settings; needs a retention decision and EU R2 bucket first", "danger"],
  ["Policy engine, redaction, human review queue", "Later", "Our own controls in gateway-anthropic, not Cloudflare features", "neutral"],
];

type Horizon = { title: string; items: Array<[string, string]> };

const HORIZONS: Horizon[] = [
  {
    title: "Now",
    items: [
      ["Supplier simulator", "A small service that behaves like Palindrome: token stored once, official Anthropic SDK, realistic workloads on a schedule. Makes the integration tangible and is the base for every test below."],
      ["Connection check with a test call", "Catches the Anthropic use case form and the first-call Marketplace subscription before anyone mints a token."],
      ["Monitoring filters by infrastructure, AWS account and region", "The data is already recorded on every request."],
      ["Accept Bedrock-native calls", "Converse and InvokeModel as they are, so suppliers on the AWS SDK only change the address."],
    ],
  },
  {
    title: "Next",
    items: [
      ["Agent and run tracking", "Optional run and step headers so a multi-agent task is one trail, then per-agent budgets within an asset."],
      ["Per-organisation block mode and rate limits", "Turns DLP and throughput into controls each client sets."],
      ["AWS observed mode and Cost Explorer reconciliation", "The bypass check: compare gateway records with what AWS billed, including tagged supplier usage."],
      ["Supplier onboarding pack", "Invite a supplier, hand over the token by secure link, publish the technical spec, confirm the first request."],
    ],
  },
  {
    title: "Later",
    items: [
      ["More model providers", "OpenAI, Microsoft Foundry, Google, through the same control layer and the same monitoring."],
      ["Our own controls", "Policy engine, redaction, human review queue, optional guardrails."],
      ["Reported level", "Ingest supplier activity feeds (OpenTelemetry) where gateway routing is not possible."],
      ["Enterprise operations", "Retention tiers, encrypted archive, operator view across every client's monitoring health."],
    ],
  },
];

const BEFORE_CLIENTS: Array<[string, string]> = [
  ["Data processing agreement covering gateway traffic and subprocessors", "Not done"],
  ["Trust page and privacy notice updated for monitoring and optional capture", "Not done"],
  ["Documented fail modes, availability target and incident process", "Partly"],
  ["Penetration test and a path to SOC 2", "Not done"],
];

const TESTING: Array<[string, string, string]> = [
  ["Local database tests", "Every migration runs in a local Postgres with worked cases before production", "In place"],
  ["Type check and build", "Edge functions and app checked before every deploy", "In place"],
  ["Sandbox spikes against real providers", "Confirm provider behaviour before building on it (today: the Bedrock Messages endpoint)", "In place"],
  ["Supplier simulator", "Realistic, scheduled traffic from software, not a terminal: document extraction, streamed chat, tool use, long prompts", "To build"],
  ["Daily canary per route", "One small request per route (Anthropic, Bedrock) each day, alert on failure; catches provider-side changes like today's AWS form", "To build"],
  ["Scenario drills", "Budget block, DLP block, revoked token, wrong model ID, Cloudflare outage with fail open and fail closed", "To build"],
  ["Reconciliation as a correctness test", "Matched status every day is evidence the records are complete and priced right", "In place for Anthropic"],
  ["Separate test organisation", "Simulator and drills write to a RegAnchor test organisation, so demo organisations keep realistic data only", "To set up"],
];

const BUILT_TONES = BUILT.map((row) => row[3]);
const CF_TONES = CLOUDFLARE.map((row) => row[3]);
const TEST_TONES = TESTING.map((row) => (row[2].startsWith("In place") ? "success" : "info") as Tone);

export default function ControlLayerRoadmap() {
  const [view, setView] = useState<"built" | "cloudflare">("built");
  const live = BUILT.filter((row) => row[1] === "Live").length;

  return (
    <Stack gap={24} style={{ padding: 24, maxWidth: 1100 }}>
      <Stack gap={6}>
        <H1>RegAnchor control layer: built, next, later</H1>
        <Text tone="secondary">
          The control layer between a regulated firm and every AI supplier it uses. State as of 2 Nov 2026, from the
          repo docs and today's production checks.
        </Text>
      </Stack>

      <Row gap={32}>
        <Stat value={String(live)} label="Capabilities live" tone="success" />
        <Stat value="2" label="Routes: Anthropic API, AWS Bedrock" />
        <Stat value="2" label="Built, not yet exercised" tone="warning" />
      </Row>

      <Callout tone="info" title="Most useful next step: a supplier simulator">
        Today a terminal script stands in for the supplier, so the token gets pasted every time. A small service that
        behaves like Palindrome (token stored once, Anthropic's own SDK, realistic work on a schedule) shows exactly what a
        supplier changes, produces realistic data, and becomes the harness for every drill and daily check below.
      </Callout>

      <Stack gap={12}>
        <Row gap={8} align="center">
          <H2>What we have</H2>
          <Pill active={view === "built"} onClick={() => setView("built")}>
            RegAnchor
          </Pill>
          <Pill active={view === "cloudflare"} onClick={() => setView("cloudflare")}>
            Cloudflare controls
          </Pill>
        </Row>
        {view === "built" ? (
          <Table
            headers={["Capability", "Status", "Evidence"]}
            rows={BUILT.map(([a, b, c]) => [a, b, c])}
            rowTone={BUILT_TONES}
          />
        ) : (
          <Stack gap={8}>
            <Text tone="secondary" size="small">
              From the verified corrections in docs/CLOUDFLARE-AI-GATEWAY.md: what Cloudflare offers and how much of it
              RegAnchor uses today.
            </Text>
            <Table
              headers={["Control", "Status", "Note"]}
              rows={CLOUDFLARE.map(([a, b, c]) => [a, b, c])}
              rowTone={CF_TONES}
            />
          </Stack>
        )}
      </Stack>

      <Stack gap={12}>
        <H2>Where we are going</H2>
        <Grid columns={3} gap={12} align="start">
          {HORIZONS.map((h) => (
            <Card key={h.title}>
              <CardHeader>{h.title}</CardHeader>
              <CardBody>
                <Stack gap={10}>
                  {h.items.map(([title, body], i) => (
                    <Stack key={title} gap={2}>
                      {i > 0 ? <Divider style={{ marginBottom: 8 }} /> : null}
                      <Text weight="semibold">{title}</Text>
                      <Text tone="secondary" size="small">
                        {body}
                      </Text>
                    </Stack>
                  ))}
                </Stack>
              </CardBody>
            </Card>
          ))}
        </Grid>
        <H3>Before any client traffic</H3>
        <Table
          headers={["Obligation as a processor in the request path", "State"]}
          rows={BEFORE_CLIENTS.map(([a, b]) => [a, b])}
          rowTone={BEFORE_CLIENTS.map(([, b]) => (b === "Partly" ? "warning" : "danger"))}
        />
      </Stack>

      <Stack gap={12}>
        <H2>Testing practice</H2>
        <Text tone="secondary">
          Each layer catches a different kind of failure. The first three exist; the rest turn one-off terminal tests into
          checks that run without you.
        </Text>
        <Table headers={["Layer", "What it proves", "State"]} rows={TESTING} rowTone={TEST_TONES} />
      </Stack>

      <Divider />

      <Grid columns="1fr 1fr" gap={24} align="start">
        <Stack gap={8}>
          <H2>Route to market: AWS GEAR</H2>
          <Text>
            Governance Enabling Agentic Readiness, an AWS Partner Network initiative launched in 2026 that identifies and
            promotes partners with AI governance accelerators. Tracks: governance of agents, governance by agents, and
            practice and industry. Partners are nominated by their AWS Partner Development Manager.
          </Text>
          <Text tone="secondary" size="small">
            Source: AWS Partner Network blog, "Building trusted AI with data and AI governance partners on AWS".
          </Text>
        </Stack>
        <Stack gap={8}>
          <H3>Fit and open questions</H3>
          <Text>
            Fit: governance of agents (the control layer over Bedrock, in the client's or a supplier's account) and practice
            and industry (FCA and MFSA expectations, the supplier standard).
          </Text>
          <Text>
            Likely steps, to confirm: join the AWS Partner Network, get a Partner Development Manager, pass the Foundational
            Technical Review, list on AWS Marketplace. Several profiled partners have Marketplace listings pending.
          </Text>
          <Callout tone="warning">
            Check whether joining the Partner Network or selling on Marketplace changes the AWS Free plan before signing up.
          </Callout>
        </Stack>
      </Grid>
    </Stack>
  );
}
