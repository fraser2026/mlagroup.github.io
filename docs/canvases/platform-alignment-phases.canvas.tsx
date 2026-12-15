import {
  Callout,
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
} from 'cursor/canvas';

type Tone = 'success' | 'warning' | 'info' | 'neutral' | 'danger';

const PHASES: Array<{
  id: string;
  title: string;
  status: string;
  tone: Tone;
  clientFacing: string;
  what: string;
  next: string;
}> = [
  {
    id: '0',
    title: 'Correct the library',
    status: 'Shipped 6 Nov',
    tone: 'success',
    clientFacing: 'Yes',
    what: 'UK GDPR Arts 22A–22D, Omnibus dates, penalties, EU GDPR and PRA as frameworks.',
    next: 'Done',
  },
  {
    id: '1',
    title: 'Requirement registry',
    status: 'Shipped 6–7 Nov',
    tone: 'success',
    clientFacing: 'Yes',
    what: 'One reviewed source for every citation; Control Centre Requirements; citation check.',
    next: 'Done',
  },
  {
    id: '2',
    title: 'Baselines and change notices',
    status: 'Shipped 9 Nov',
    tone: 'success',
    clientFacing: 'Yes',
    what: 'Changes since assessment on assets, dossiers and Reports; regulatory horizon.',
    next: 'Done',
  },
  {
    id: '3a',
    title: 'Text watch and review queue',
    status: 'Live 7 Dec',
    tone: 'success',
    clientFacing: 'No (internal)',
    what: 'Weekly fetch of 50 clauses + 8 guidance pages. Differences queue in Source changes. Human accept or dismiss.',
    next: 'Weekly cron Mondays 06:00 UTC. Review open Source changes when they appear.',
  },
  {
    id: '3b',
    title: 'Detect new versions and feeds',
    status: 'Live 7 Dec',
    tone: 'success',
    clientFacing: 'No (internal)',
    what: 'CELLAR consolidated CELEX, UK unapplied-effects Atom, FCA/PRA RSS, Handbook Notices. Baselines set; new differences queue in Source changes.',
    next: 'You are here. Next is 3c model drafts. ICO stays page-only.',
  },
  {
    id: '3c',
    title: 'Model-drafted summaries',
    status: 'Live 7 Dec',
    tone: 'success',
    clientFacing: 'No (internal)',
    what: 'Draft summary, classification and proposed edits on each queued change. Human still approves. RegAnchor-owned Anthropic key.',
    next: 'Use Draft open summaries on Source changes.',
  },
  {
    id: '3d',
    title: 'Publish as methodology baseline',
    status: 'Live 7 Dec',
    tone: 'success',
    clientFacing: 'Yes',
    what: 'Publish freezes the registry; accepted watcher changes attach for provenance. Stamped assessments can show wording updates.',
    next: 'Done. Publish from Source changes when accepted text should reach clients.',
  },
  {
    id: '4a',
    title: 'Applicability foundation',
    status: 'Live 8 Dec',
    tone: 'success',
    clientFacing: 'Partial (scoping UI)',
    what: 'Scoping facts, applicability rules, server derive, dry-run diff, Control Centre page, asset Overview scoping editor.',
    next: 'Done for foundation + Decision 2 apply. Questionnaire version and trigger_rules flip remain.',
  },
  {
    id: '4',
    title: 'Applicability engine (rest)',
    status: 'Planned',
    tone: 'neutral',
    clientFacing: 'Yes',
    what: 'Versioned questionnaire; new assessments assign via server applicability instead of trigger_rules.',
    next: 'Before phase 5.',
  },
  {
    id: '5',
    title: 'Evidence and automated control tests',
    status: 'Planned (high value)',
    tone: 'neutral',
    clientFacing: 'Yes',
    what: 'Monitoring proves controls are operating. Highest commercial opportunity.',
    next: 'After phase 4 assigns the right controls.',
  },
  {
    id: '6',
    title: 'Questionnaire answering',
    status: 'Planned',
    tone: 'neutral',
    clientFacing: 'Yes',
    what: 'Map enterprise questionnaires to evidenced controls and export answers.',
    next: 'When the first enterprise questionnaire arrives.',
  },
  {
    id: '7',
    title: 'Monitoring after the request',
    status: 'Planned',
    tone: 'neutral',
    clientFacing: 'Yes',
    what: 'Flag checks after the request; Block stays in path with measured latency.',
    next: 'Independent of the registry; when latency becomes a client concern.',
  },
];

export default function PlatformAlignmentPhases() {
  return (
    <Stack gap={24} style={{ padding: 24, maxWidth: 980 }}>
      <Stack gap={8}>
        <H1>Platform alignment phases</H1>
        <Text tone="secondary" size="small">
          Regulation to evidence, end to end. Status as of 7 Dec 2026. Source: docs/PLATFORM-ALIGNMENT-PLAN.md
        </Text>
      </Stack>

      <Grid columns={4} gap={12}>
        <Stat value="0–3" label="Shipped through watcher" tone="success" />
        <Stat value="4a" label="Live, dry-run only" tone="success" />
        <Stat value="4" label="Assign flip next" tone="neutral" />
        <Stat value="5" label="Evidence after 4" tone="neutral" />
      </Grid>

      <Callout tone="success" title="Phase 4a + Decision 2 live">
        Scoping facts, explicit “Add required controls”, and Controls labels (“Required by scoping”) are in
        production. Existing assessment assignments are kept. Assessment trigger_rules flip is still later.
      </Callout>

      <Stack gap={10}>
        <H2>Accept or dismiss (3a)</H2>
        <Table
          headers={['Action', 'What it does', 'Client view']}
          rows={[
            [
              'Dismiss',
              'Closes the queue item. Stored text and page baseline stay as they were. Add a note for the log.',
              'No change',
            ],
            [
              'Accept (text)',
              'Replaces captured clause text and hash. Writes the review log.',
              'No change until 3d',
            ],
            [
              'Accept (page)',
              'Moves the guidance page baseline to the new hash/text.',
              'No change until 3d',
            ],
            [
              'Accept (3b kinds)',
              'Advances the CELEX / effects / feed fingerprint only. Does not re-capture clause text.',
              'No change until 3d',
            ],
          ]}
        />
      </Stack>

      <Divider />

      <Stack gap={12}>
        <H2>Phase board</H2>
        {PHASES.map((p) => (
          <Card key={p.id}>
            <CardHeader
              trailing={
                <Row gap={8}>
                  <Pill tone={p.tone} active={['3d'].includes(p.id)}>{p.status}</Pill>
                  <Pill tone={p.clientFacing === 'Yes' ? 'warning' : 'neutral'} size="small">
                    Client: {p.clientFacing}
                  </Pill>
                </Row>
              }
            >
              Phase {p.id}: {p.title}
            </CardHeader>
            <CardBody>
              <Stack gap={6}>
                <Text size="small">{p.what}</Text>
                <Text size="small" tone="secondary">{p.next}</Text>
              </Stack>
            </CardBody>
          </Card>
        ))}
      </Stack>

      <Callout tone="warning" title="Tonight's PRA SS1/23 open change">
        Likely page chrome (related links such as PS22/26 Solvency UK), not a rewrite of the five MRM
        principles. Open the diff, compare with the Bank page, then dismiss with a note if the statement
        itself is unchanged. Accept only if you want the new page snapshot as the baseline so the same
        chrome does not keep reopening.
      </Callout>
    </Stack>
  );
}
