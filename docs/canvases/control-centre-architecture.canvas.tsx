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
  Stack,
  Stat,
  Table,
  Text,
  computeDAGLayout,
  useHostTheme,
  useMemo,
} from 'cursor/canvas';

type DomainRow = {
  domain: string;
  today: string;
  target: string;
  editableNow: string;
};

const DOMAINS: DomainRow[] = [
  {
    domain: 'Framework registry',
    today: 'compliance_frameworks rows act as both framework + requirement',
    target: 'Named frameworks; requirements hang under them (Phase 1.5+)',
    editableNow: 'SQL only',
  },
  {
    domain: 'Requirement registry',
    today: 'Missing — obligations flattened into compliance_frameworks',
    target: 'Source citation → RegAnchor interpretation → control maps',
    editableNow: 'Does not exist',
  },
  {
    domain: 'Control registry',
    today: 'governance_controls · SELECT-only · trigger_rules already in DB',
    target: 'Control Centre CRUD + Save & Publish',
    editableNow: 'SQL / service role only',
  },
  {
    domain: 'Control ↔ requirement maps',
    today: 'Missing for built-in frameworks (custom org maps only)',
    target: 'control_requirement_map with room for requirement_id',
    editableNow: 'Does not exist',
  },
  {
    domain: 'Policy templates',
    today: 'policy_templates · already editable in admin.html',
    target: 'Keep in Control Centre · same table',
    editableNow: 'Yes (mla_admin)',
  },
  {
    domain: 'Assessment questions (per AI asset)',
    today: 'assessment.html SECTIONS hardcoded; trigger_rules already DB',
    target: 'Control Centre question bank · UI chrome unchanged · feeds asset assessment report',
    editableNow: 'Code deploy until question bank ships',
  },
  {
    domain: 'Diagnostic questions (org-wide funnel)',
    today: 'diagnostic.html HTML questions + scoring + report-template REGS',
    target: 'Control Centre question bank + weights/sectors/regs · separate from asset assessment',
    editableNow: 'Weights/sectors/regs live; questions still code',
  },
  {
    domain: 'Output provenance',
    today: 'Live: generate-dossier returns catalogue_hash; PDF stamps it on cover / org / attestation',
    target: 'Stamp catalogue_hash on every generated dossier (Phase 1)',
    editableNow: 'Yes — hash changes when Control Centre publishes catalogue edits',
  },
];

const SCHEMA_ROWS = [
  {
    table: 'governance_controls',
    role: 'Control registry: definitions, evidence_types, trigger_rules',
    action: 'Add mla_admin write RLS + Control Centre UI',
  },
  {
    table: 'compliance_frameworks',
    role: 'Phase 1 stand-in for framework + requirement rows',
    action: 'Add mla_admin write RLS + UI; later split into two registries',
  },
  {
    table: 'control_requirement_map (new)',
    role: 'control_id → obligation_id (+ optional requirement_id later)',
    action: 'Create with forward-compatible columns; editor in Phase 1.5',
  },
  {
    table: 'policy_templates',
    role: 'MLA policy catalogue → deploy to orgs',
    action: 'Keep; surface inside Control Centre nav',
  },
  {
    table: 'dossier catalogue_hash (column / payload)',
    role: 'Hash of controls+frameworks+maps at generation time',
    action: 'Ship with first dossier write — cheap provenance',
  },
  {
    table: 'methodology_versions (later)',
    role: 'Named publish snapshots for multi-tenant draft/live',
    action: 'Phase 3 — not required to start; hash buys time',
  },
  {
    table: 'assessment_sections / assessment_questions',
    role: 'Per-asset assessment engine (separate from diagnostic org funnel)',
    action: 'Live in Control Centre · assessment.html loads with embedded fallback',
  },
  {
    table: 'assessment_question_bank / diagnostic_matrix',
    role: 'Engines out of HTML into DB',
    action: 'Assessment bank live; diagnostic questions next',
  },
];

const PHASES = [
  {
    phase: 'Dossier baseline',
    effort: 'Done',
    work: 'Functional PDF + Reports entry frozen as consumer of current schema',
    exit: 'Live generate works; Type/kind removed; copy baseline accepted',
  },
  {
    phase: '0 · Stop dual runtime sources',
    effort: 'Done',
    work: 'Assessment reads trigger_rules from DB; TRIGGER_MAP removed; deployed to app.reganchor.com',
    exit: 'Flip one control trigger_rules in DB → assessment behaviour changes without a code deploy',
  },
  {
    phase: '1 · Control Centre MVP',
    effort: 'Done',
    work: 'admin.reganchor.com: Controls + Frameworks; Save & Publish confirm; catalogue_hash on edge + PDF (PDF-Generator 63670f8)',
    exit: 'mla_admin can edit a control title + article ref via UI; new dossier PDF shows catalogue_hash in attestation/meta',
  },
  {
    phase: '1.5 · Mapping + three-tier room',
    effort: 'Done',
    work: 'control_requirement_map seeded + Control Centre Mappings UI; dossier consumes catalogue maps; requirement_id reserved',
    exit: 'C5 can show EU AI Act · Article 14 from map rows; no invented PDF mappings',
  },
  {
    phase: '2 · Engines into DB',
    effort: 'Done',
    work: 'Scoring, regs→PDF, diagnostic + assessment question banks in Control Centre. Add/delete questions deferred until scoring denominators and flag rules leave hardcoded keys.',
    exit: 'Edit diagnostic or assessment prompt in Control Centre → next run uses it without redesigning UI chrome',
  },
  {
    phase: '3 · Publish & history',
    effort: 'In progress',
    work: 'methodology_versions: publish freezes controls+frameworks+maps; dossiers cite methodology_version_id + catalogue_hash',
    exit: 'Two dossiers in one week can prove different catalogue snapshots by version id',
  },
];

const LIMITS = [
  {
    limit: 'Provenance matters at n=1 admin',
    why: 'Two dossiers + one article edit mid-week is already opaque without catalogue_hash — do not wait for Phase 3',
  },
  {
    limit: 'Flat map today vs three-tier later',
    why: 'Reserve requirement_id + interpretation fields now so Phase 1.5 does not rewrite the editor',
  },
  {
    limit: 'Questionnaire CMS is not Phase 1',
    why: 'Moving diagnostic + assessment into DB is a product project, not form CRUD',
  },
  {
    limit: 'No built-in control↔article join today',
    why: 'C5 and Art 14 coexist with no FK — Control Centre owns the join',
  },
  {
    limit: 'Git must not become a second methodology DB',
    why: 'Migrations bootstrap; live catalogue edits only via Control Centre → Supabase',
  },
  {
    limit: 'admin.html UI debt',
    why: 'Reuse auth + ops; Control Centre can be ugly — polish stays on customer surfaces',
  },
  {
    limit: 'Legal claim boundary',
    why: 'Centre manages mappings and interpretations, not determined legal obligations',
  },
];

function FlowDiagram() {
  const { tokens: t } = useHostTheme();
  const nodes = [
    { id: 'cc', label: 'Control Centre', sub: 'admin.reganchor.com' },
    { id: 'cat', label: 'Catalogue SoT', sub: 'frameworks · reqs · controls · maps' },
    { id: 'sb', label: 'Supabase', sub: 'RLS · catalogue_hash' },
    { id: 'eng', label: 'Engines', sub: 'assessment · diagnostic · scoring' },
    { id: 'out', label: 'Customer outputs', sub: 'portal · dossier · PDFs' },
  ];
  const edges = [
    { from: 'cc', to: 'cat' },
    { from: 'cat', to: 'sb' },
    { from: 'sb', to: 'eng' },
    { from: 'eng', to: 'out' },
    { from: 'sb', to: 'out' },
  ];
  const layout = useMemo(
    () =>
      computeDAGLayout({
        nodes: nodes.map((n) => ({ id: n.id })),
        edges,
        direction: 'horizontal',
        nodeWidth: 158,
        nodeHeight: 52,
        rankGap: 44,
        nodeGap: 24,
        padding: 8,
      }),
    [],
  );
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));

  return (
    <svg width="100%" viewBox={`0 0 ${layout.width} ${layout.height}`} style={{ maxWidth: 980 }}>
      {layout.edges.map((e, i) => (
        <line
          key={i}
          x1={e.sourceX}
          y1={e.sourceY}
          x2={e.targetX}
          y2={e.targetY}
          stroke={t.stroke.secondary}
          strokeWidth={1.5}
        />
      ))}
      {layout.nodes.map((n) => {
        const meta = byId[n.id];
        return (
          <g key={n.id} transform={`translate(${n.x},${n.y})`}>
            <rect
              width={158}
              height={52}
              rx={4}
              fill={n.id === 'cc' ? t.fill.secondary : t.fill.primary}
              stroke={n.id === 'cc' ? t.accent.primary : t.stroke.primary}
              strokeWidth={n.id === 'cc' ? 1.5 : 1}
            />
            <text x={10} y={22} fill={t.text.primary} fontSize={12} fontWeight={600}>
              {meta.label}
            </text>
            <text x={10} y={40} fill={t.text.secondary} fontSize={10}>
              {meta.sub}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function ThreeTier() {
  const { tokens: t } = useHostTheme();
  const tiers = [
    { title: '1 · Framework registry', body: 'EU AI Act, UK GDPR, FCA… named instruments' },
    { title: '2 · Requirement registry', body: 'Source article/obligation + RegAnchor interpretation' },
    { title: '3 · Control registry', body: 'governance_controls customers implement + evidence' },
  ];
  return (
    <Grid columns={3} gap={12}>
      {tiers.map((tier, i) => (
        <div key={tier.title}>
          <Card>
            <CardHeader>{tier.title}</CardHeader>
            <CardBody>
              <Text size="small">{tier.body}</Text>
            </CardBody>
          </Card>
        </div>
      ))}
    </Grid>
  );
}

export default function ControlCentreArchitecture() {
  return (
    <Stack gap={28} style={{ padding: 24, maxWidth: 1100 }}>
      <Stack gap={8}>
        <H1>RegAnchor Control Centre</H1>
        <Text tone="secondary">
          Internal methodology workstation · simplifies diagnostics, assessments, controls, policies,
          frameworks, and dossier outputs · revised after review
        </Text>
      </Stack>

      <Grid columns={4} gap={12}>
        <Stat value="Frozen" label="Dossier baseline" tone="success" />
        <Stat value="Phase 0" label="TRIGGER_MAP dead · live" tone="success" />
        <Stat value="admin.reganchor.com" label="Control Centre home" />
        <Stat value="Phase 1" label="Fresh React MLA surface" tone="warning" />
      </Grid>

      <Callout tone="success" title="Purpose">
        Control Centre exists to simplify the complexity behind diagnostic scoring, assessment
        control issuance, framework mappings, policies, and the dossier that ties them together.
        One write path into Supabase. Git holds code and migrations only. No parallel catalogue.
      </Callout>

      <Callout tone="info" title="Sequencing (unchanged)">
        Freeze Dossier → Control Centre MVP → mapping table → engines → publish/versioning. Do not
        reorder. Dossier is now functional infrastructure; methodology ops is the hard part.
      </Callout>

      <Callout tone="warning" title="Review fixes applied">
        (1) Schema leaves room for three-tier standards (Framework → Requirement → Control) so Phase
        1 does not force a second migration. (2) Stamp catalogue_hash on every dossier now —
        provenance is an n=1 problem, not only a multi-tenant one. (3) Map field is is_primary, not
        strength. (4) Phase 0 exit is testable. (5) Phase 1 uses Save & Publish, not autosave.
      </Callout>

      <Stack gap={10}>
        <H2>Three-tier standards model</H2>
        <Text size="small" tone="secondary">
          Phase 1 still edits compliance_frameworks as the stand-in requirement row. The map table
          already reserves requirement_id + interpretation fields so a real Requirement Registry can
          land without rewriting the editor.
        </Text>
        <ThreeTier />
        <Text size="small" tone="secondary">
          Map path today: control → obligation_id (compliance_frameworks). Later: control →
          requirement_id (Requirement Registry) → framework_id.
        </Text>
      </Stack>

      <Stack gap={10}>
        <H2>Target flow</H2>
        <FlowDiagram />
      </Stack>

      <Divider />

      <Stack gap={10}>
        <H2>Domain map</H2>
        <Table
          headers={['Domain', 'Today', 'Control Centre target', 'Editable now?']}
          rows={DOMAINS.map((d) => [d.domain, d.today, d.target, d.editableNow])}
          rowTone={DOMAINS.map((d) =>
            d.editableNow.startsWith('Yes')
              ? 'success'
              : d.editableNow.includes('not exist') || d.editableNow.includes('Code')
                ? 'warning'
                : 'neutral',
          )}
        />
      </Stack>

      <Stack gap={10}>
        <H2>Schema plan</H2>
        <Table
          headers={['Table', 'Role', 'Action']}
          rows={SCHEMA_ROWS.map((r) => [r.table, r.role, r.action])}
        />
        <Card>
          <CardHeader trailing={<Pill tone="info" size="sm">Canonical</Pill>}>
            control_requirement_map
          </CardHeader>
          <CardBody>
            <Stack gap={6}>
              <Text size="small">
                id · control_id → governance_controls · obligation_id → compliance_frameworks
                (Phase 1) · requirement_id uuid null (reserved) · source_citation text null ·
                interpretation_note text null · is_primary bool · notes text · created_at
              </Text>
              <Text size="small" tone="secondary">
                Use is_primary only (not strength). Dossier shows primary mapped requirement first.
                requirement_id / interpretation_note stay null until Requirement Registry exists.
              </Text>
            </Stack>
          </CardBody>
        </Card>
      </Stack>

      <Stack gap={10}>
        <H2>Day-to-day (Phase 1 behaviour)</H2>
        <Grid columns={3} gap={12}>
          <Card>
            <CardHeader>1. Edit</CardHeader>
            <CardBody>
              <Text size="small">
                Change article refs, control titles, evidence types, trigger_rules. Fields stay local
                until you publish — no autosave mid-keystroke.
              </Text>
            </CardBody>
          </Card>
          <Card>
            <CardHeader>2. Save & Publish</CardHeader>
            <CardBody>
              <Text size="small">
                Explicit action writes to Supabase. Cheap guard against a half-typed article number
                going live. Full draft/live versions wait for Phase 3.
              </Text>
            </CardBody>
          </Card>
          <Card>
            <CardHeader>3. Outputs prove what they used</CardHeader>
            <CardBody>
              <Text size="small">
                Every dossier stores catalogue_hash (and later methodology_version_id) so two PDFs
                in one week are distinguishable after an edit.
              </Text>
            </CardBody>
          </Card>
        </Grid>
      </Stack>

      <Stack gap={10}>
        <H2>Phased build + exit criteria</H2>
        <Table
          headers={['Phase', 'Effort', 'Work', 'Exit criterion']}
          rows={PHASES.map((p) => [p.phase, p.effort, p.work, p.exit])}
        />
      </Stack>

      <Stack gap={10}>
        <H2>Bottlenecks and hard limits</H2>
        <Table
          headers={['Limit / bottleneck', 'Why it matters']}
          rows={LIMITS.map((l) => [l.limit, l.why])}
          rowTone={LIMITS.map(() => 'warning')}
        />
      </Stack>

      <Callout tone="info" title="Phase 0 — starting now">
        Make assessment.html (and legacy copy) read governance_controls.trigger_rules. Remove
        TRIGGER_MAP. Exit: change C5 trigger_rules in Supabase and confirm the next assessment
        issues a different control set without redeploying HTML.
      </Callout>

      <Stack gap={8}>
        <H2>Best architecture going forward</H2>
        <H3>One sentence</H3>
        <Text>
          Control Centre is the only human write path into methodology catalogues in Supabase;
          engines and customer outputs are read-only against that catalogue, and every dossier
          stamps the catalogue hash it was generated against.
        </Text>
        <H3>SoT rule</H3>
        <Text size="small">
          Supabase catalogues = live source of truth. Git = application code + migration history
          only. Seeds bootstrap empty environments; day-to-day methodology edits go through Control
          Centre only.
        </Text>
        <H3>Home base</H3>
        <Text size="small">
          admin.reganchor.com — fresh React MLA Control Centre using the same design system as
          app.reganchor.com. Gate: profiles.role = mla_admin. Nav: Controls · Frameworks & articles ·
          Mappings · Policy templates · (later) Assessment · Diagnostic · support ops. Leave legacy
          admin.html alone until support queue is migrated.
        </Text>
        <H3>Do not build</H3>
        <Text size="small">
          Methodology editors inside old admin.html, a parallel control taxonomy, customer-facing
          methodology editing, or autosave into live catalogues.
        </Text>
      </Stack>

      <Divider />
      <Text size="small" tone="secondary">
        Home = admin.reganchor.com · Dossier frozen · Phase 0 live · Phase 1 scaffolding · Source:
        live schema + assessment/diagnostic/dossier paths
      </Text>
    </Stack>
  );
}
