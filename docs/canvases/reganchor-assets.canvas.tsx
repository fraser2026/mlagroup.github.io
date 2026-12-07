import {
  Card,
  CardBody,
  CardHeader,
  Divider,
  Grid,
  H1,
  H2,
  Pill,
  Row,
  Stack,
  Stat,
  Table,
  Text,
} from "cursor/canvas";

type Asset = {
  name: string;
  kind: string;
  provider: string;
  model: string;
  status: string;
  risk: string;
  owner: string;
};

const ASSETS: Asset[] = [
  { name: "Anthropic API Test", kind: "agent", provider: "anthropic", model: "claude-haiku-4-5", status: "development", risk: "minimal", owner: "Fraser Gibson" },
  { name: "Google API Test", kind: "agent", provider: "google", model: "gemini-3.1-pro", status: "planned", risk: "high", owner: "Fraser Gibson" },
  { name: "OpenAI API Test", kind: "agent", provider: "openai", model: "gpt-5.6-sol", status: "planned", risk: "minimal", owner: "Fraser Gibson" },
  { name: "Legal Claims Classifier", kind: "system", provider: "—", model: "—", status: "development", risk: "minimal", owner: "Jessica Smith" },
  { name: "Document Intelligence Engine", kind: "system", provider: "—", model: "—", status: "planned", risk: "minimal", owner: "Olivia Harris" },
  { name: "AML Transaction Monitoring", kind: "system", provider: "—", model: "—", status: "development", risk: "minimal", owner: "Michael Turner" },
  { name: "Cyber Threat Detection Model", kind: "system", provider: "—", model: "—", status: "pilot", risk: "high", owner: "George Edwards" },
  { name: "Payment Fraud Protection", kind: "system", provider: "—", model: "—", status: "planned", risk: "limited", owner: "James Wilson" },
  { name: "Marketing Personalisation Engine", kind: "system", provider: "—", model: "—", status: "production", risk: "minimal", owner: "Amelia Collins" },
  { name: "Regulatory Document Classifier", kind: "system", provider: "—", model: "—", status: "production", risk: "minimal", owner: "William Foster" },
  { name: "Call Quality Analyser", kind: "system", provider: "—", model: "—", status: "production", risk: "high", owner: "Sophie Bennett" },
  { name: "Customer Risk Profiler", kind: "system", provider: "—", model: "—", status: "pilot", risk: "high", owner: "Thomas Walker" },
  { name: "Employee Recruitment Screener", kind: "system", provider: "—", model: "—", status: "development", risk: "high", owner: "Rebecca Moore" },
  { name: "Loan Application Assistant", kind: "system", provider: "—", model: "—", status: "pilot", risk: "high", owner: "Emma Clarke" },
  { name: "Customer Support Chatbot", kind: "system", provider: "—", model: "—", status: "production", risk: "limited", owner: "Sarah Patel" },
  { name: "Credit Scoring Engine", kind: "system", provider: "—", model: "—", status: "development", risk: "high", owner: "Emma Carter" },
  { name: "Example", kind: "system", provider: "—", model: "—", status: "pilot", risk: "limited", owner: "Example" },
  { name: "Credit Scoring Model", kind: "system", provider: "—", model: "—", status: "production", risk: "minimal", owner: "Tine Parker" },
  { name: "Workflow Automation Engine", kind: "system", provider: "—", model: "—", status: "development", risk: "minimal", owner: "Charles Dickens" },
  { name: "Customer Chatbot", kind: "system", provider: "—", model: "—", status: "production", risk: "limited", owner: "Fraser Gibson" },
  { name: "Software Coding Dev ai", kind: "system", provider: "—", model: "—", status: "planned", risk: "minimal", owner: "Bill Chang" },
  { name: "NEW EXAMPLE SYSTEM", kind: "system", provider: "—", model: "—", status: "production", risk: "high", owner: "A Sample system owner" },
  { name: "example", kind: "system", provider: "—", model: "—", status: "planned", risk: "high", owner: "example" },
  { name: "Credit Scoring Engine", kind: "system", provider: "—", model: "—", status: "production", risk: "high", owner: "Stuart Gibson" },
  { name: "Sample", kind: "system", provider: "—", model: "—", status: "production", risk: "minimal", owner: "Sample Owner" },
  { name: "Credit Scoring Engine", kind: "system", provider: "—", model: "—", status: "development", risk: "high", owner: "Jessica Thompson" },
  { name: "Customer Chatbot", kind: "system", provider: "—", model: "—", status: "production", risk: "limited", owner: "Fraser Gibson" },
  { name: "sample", kind: "system", provider: "—", model: "—", status: "pilot", risk: "limited", owner: "Charles" },
  { name: "Customer Chatbot", kind: "system", provider: "—", model: "—", status: "planned", risk: "limited", owner: "Fraser Gibson" },
  { name: "Credit Scoring Engine", kind: "system", provider: "—", model: "—", status: "planned", risk: "minimal", owner: "Charles" },
  { name: "Sample Engine", kind: "system", provider: "—", model: "—", status: "production", risk: "high", owner: "Fraser Gibson" },
];

function riskPillTone(risk: string): "deleted" | "warning" | "success" | "neutral" {
  if (risk === "high") return "deleted";
  if (risk === "limited") return "warning";
  if (risk === "minimal") return "success";
  return "neutral";
}

export default function RegAnchorAssets() {
  const agents = ASSETS.filter((a) => a.kind === "agent").length;
  const systems = ASSETS.filter((a) => a.kind === "system").length;
  const high = ASSETS.filter((a) => a.risk === "high").length;
  const production = ASSETS.filter((a) => a.status === "production").length;

  return (
    <Stack gap={20}>
      <Stack gap={6}>
        <H1>RegAnchor assets</H1>
        <Text tone="secondary">
          Source: RegAnchor MCP · list_assets · {ASSETS.length} visible via RLS
        </Text>
      </Stack>

      <Grid columns={4} gap={12}>
        <Stat value={String(ASSETS.length)} label="Total assets" />
        <Stat value={String(agents)} label="Agents" />
        <Stat value={String(systems)} label="Systems" />
        <Stat value={String(high)} label="High risk" tone="danger" />
      </Grid>

      <Card>
        <CardHeader trailing={<Pill tone="info" size="sm">{production} in production</Pill>}>
          Registry
        </CardHeader>
        <CardBody style={{ padding: 0 }}>
          <Table
            headers={["Name", "Kind", "Provider / model", "Status", "Risk", "Owner"]}
            rows={ASSETS.map((a) => [
              a.name,
              a.kind,
              a.provider === "—" ? "—" : `${a.provider} · ${a.model}`,
              a.status,
              a.risk,
              a.owner,
            ])}
          />
        </CardBody>
      </Card>

      <Divider />
      <H2>Provider-linked agents</H2>
      <Text tone="secondary">Connector and gateway test assets.</Text>
      <Grid columns={3} gap={12}>
        <Card>
          <CardHeader>Anthropic API Test</CardHeader>
          <CardBody>
            <Stack gap={8}>
              <Text tone="secondary">anthropic · claude-haiku-4-5</Text>
              <Row gap={6}>
                <Pill size="sm">development</Pill>
                <Pill size="sm" tone="success">
                  minimal
                </Pill>
              </Row>
            </Stack>
          </CardBody>
        </Card>
        <Card>
          <CardHeader>Google API Test</CardHeader>
          <CardBody>
            <Stack gap={8}>
              <Text tone="secondary">google · gemini-3.1-pro</Text>
              <Row gap={6}>
                <Pill size="sm">planned</Pill>
                <Pill size="sm" tone="deleted">
                  high
                </Pill>
              </Row>
            </Stack>
          </CardBody>
        </Card>
        <Card>
          <CardHeader>OpenAI API Test</CardHeader>
          <CardBody>
            <Stack gap={8}>
              <Text tone="secondary">openai · gpt-5.6-sol</Text>
              <Row gap={6}>
                <Pill size="sm">planned</Pill>
                <Pill size="sm" tone="success">
                  minimal
                </Pill>
              </Row>
            </Stack>
          </CardBody>
        </Card>
      </Grid>
    </Stack>
  );
}
