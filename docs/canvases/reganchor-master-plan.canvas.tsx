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
  useHostTheme,
} from 'cursor/canvas';

export default function RegAnchorMasterPlan() {
  const { tokens: t } = useHostTheme();

  return (
    <Stack gap={28} style={{ padding: 24, maxWidth: 1100 }}>
      <Stack gap={8}>
        <H1>RegAnchor master plan</H1>
        <Text tone="secondary" size="small">
          Full product audit · public journeys · portal · monetisation · competitors · roadmap
        </Text>
        <Text tone="secondary" size="small">
          Source: static site + portal JS at mlagroup.github.io · Supabase project hueftewwenjaiagdoqmb · market research
          Apr–Aug 2026 landscape · code as of now
        </Text>
      </Stack>

      <Grid columns={4} gap={12}>
        <Stat value="~60%" label="Honest finish line read" />
        <Stat value="3" label="Paid products live" />
        <Stat value="12" label="Portal nav stubs" />
        <Stat value="P0" label="Fix before marketing" tone="danger" />
      </Grid>

      <Callout tone="info" title="Core verdict">
        You already have a coherent acquisition loop (diagnostic) and a real operating kernel
        (registry → assessment → controls → policies → certificate → verify). What blocks
        marketing and subscription justification is marketing/product honesty, cutover
        leftovers, a few broken handlers, entitlement mismatch, and one missing Professional
        artifact: the dossier export.
      </Callout>

      {/* —— Business —— */}
      <Stack gap={10}>
        <H2>Business summary</H2>
        <Text>
          <Text weight="semibold">RegAnchor</Text> is the trading name of{' '}
          <Text weight="semibold">MLA Group Ltd</Text> (UK). Product: AI governance
          infrastructure for regulated and regulation-facing organisations. Legal issuer and
          data controller remain MLA Group Ltd; product UI and marketing use RegAnchor.
        </Text>
        <Grid columns={2} gap={12}>
          <Card>
            <CardHeader>What you sell</CardHeader>
            <CardBody>
              <Stack gap={6}>
                <Text size="small">
                  <Text weight="semibold">Diagnostic report</Text> — one-off £295. Free 7-domain
                  exposure score; paid board-grade PDF.
                </Text>
                <Text size="small">
                  <Text weight="semibold">Essentials</Text> — £129/mo. Org subscription: cert +
                  assessment reports + 1 system.
                </Text>
                <Text size="small">
                  <Text weight="semibold">Professional</Text> — £249/mo. Unlimited systems, seats,
                  automation, dossier (marketed).
                </Text>
                <Text size="small">
                  <Text weight="semibold">Enterprise</Text> — inquiry / advisory only today.
                </Text>
              </Stack>
            </CardBody>
          </Card>
          <Card>
            <CardHeader>Positioning wedge</CardHeader>
            <CardBody>
              <Stack gap={6}>
                <Text size="small">
                  Not enterprise MLOps (ModelOp) or giant GRC (OneTrust). Not only ISO
                  paperwork.
                </Text>
                <Text size="small">
                  Self-serve path for mid-market: diagnose risk → operate a governed AI registry
                  → prove maturity with a <Text weight="semibold">publicly verifiable certificate</Text>.
                </Text>
                <Text size="small">
                  Deterministic methodology (methodology page) + UK regulated-industry language
                  (FCA / GDPR / EU AI Act) is the brand differentiator.
                </Text>
              </Stack>
            </CardBody>
          </Card>
        </Grid>
      </Stack>

      <Divider />

      {/* —— Journeys —— */}
      <Stack gap={10}>
        <H2>End-to-end customer journeys</H2>

        <H3>1. Unauthenticated public surface</H3>
        <Text size="small" tone="secondary">
          Working links from index: diagnostic · methodology · pricing · contact · login ·
          verify (footer). Dead: View Platform, Explore full platform, About, framework deep
          links. product.html exists (portal marketing) but is not wired from index. platform.html
          is orphan and still shows £79 Premium Report.
        </Text>

        <Table
          headers={['Journey', 'Path', 'Status', 'Friction']}
          rows={[
            [
              'Lead — free diagnostic',
              'index → diagnostic → results (teaser)',
              'Shipped',
              'Email notify still @mlagroup.co.uk; insert can fail quietly',
            ],
            [
              'One-off £295 report',
              'results → Stripe → payment-success → account → portal reports',
              'Shipped',
              'login?after=payment not handled; support mails legacy',
            ],
            [
              'Public subscription',
              'pricing guest → Stripe → subscription-success → link → portal',
              'Shipped',
              'Depends on edge secrets + webhook; profile/org heal needed',
            ],
            [
              'Portal upgrade',
              'login → portal plans → Stripe → claim',
              'Shipped',
              'Same edge path; requires signed-in org',
            ],
            [
              'Operate AI systems',
              'registry → assessment.html → controls/evidence → policies → cert → verify',
              'Core shipped',
              'E-sign broken; dossier missing; seats not enforced',
            ],
            [
              'Certificate trust',
              'portal activate → PDF (Render) → verify.html',
              'Shipped',
              'External Render host; signature URL fragility on rebrand',
            ],
          ]}
          rowTone={['success', 'success', 'success', 'success', 'warning', 'warning']}
        />

        <H3>2. Authenticated portal shell</H3>
        <Grid columns={2} gap={12}>
          <Card>
            <CardHeader trailing={<Pill tone="success" size="sm">Live</Pill>}>
              Real operating surfaces
            </CardHeader>
            <CardBody>
              <Text size="small">
                Dashboard · Reports · Registry (+ detail) · Organisation · Policies · Controls ·
                Plans · Settings · Alerts · certificate card · in-control support threads ·
                admin.html (ops)
              </Text>
            </CardBody>
          </Card>
          <Card>
            <CardHeader trailing={<Pill tone="warning" size="sm">Shell only</Pill>}>
              Coming soon nav (12)
            </CardHeader>
            <CardBody>
              <Text size="small">
                Evidence · Assessments · Documents · Analytics · Insights · Risk trends ·
                Benchmarks · Audit log · Users · Billing · Integrations · API keys · plus
                referrals UI with fake stats
              </Text>
            </CardBody>
          </Card>
        </Grid>
      </Stack>

      <Divider />

      {/* —— Data model —— */}
      <Stack gap={10}>
        <H2>Backend shape (Supabase)</H2>
        <Text size="small" tone="secondary">
          Edge function source is not in git (create-checkout-session, create-subscription-session,
          link-*, generate-report, subscription-webhook). Client talks to ~25 tables + storage
          bucket governance-reports. PDF certificates additionally hit mla-pdf-service.onrender.com.
        </Text>
        <Table
          headers={['Domain', 'Tables / services', 'Notes']}
          rows={[
            [
              'Identity & org',
              'profiles · organisations · org_members · entitlements',
              'profiles.role gates admin; RLS historically weak — fix before scale',
            ],
            [
              'Diagnostic commerce',
              'diagnostic_results · entitlements · Stripe one-off',
              'paid flag + entitlement rows dual-path',
            ],
            [
              'Subscription commerce',
              'organisations.plan · subscription_status · pending_subscriptions (server)',
              'Webhook sets plan; status must be active for isPaidTier',
            ],
            [
              'Registry loop',
              'ai_systems · registry_assessments · registry_audit_log · system_compliance',
              '1 system free/Essentials; unlimited Pro client-side only',
            ],
            [
              'Controls & evidence',
              'governance_controls · control_* · evidence_uploads · support_*',
              'Real operational work; evidence not consolidated library',
            ],
            [
              'Policies & cert',
              'policy_* · governance_certificates · score_history · verify RPC',
              'Click-ack works; e_signatures table used in admin, portal JS missing',
            ],
            [
              'Automation',
              'compliance_rules · governance_alerts · automation_log',
              'Engine runs but not marketed as Pro-only feature surface',
            ],
          ]}
        />
      </Stack>

      <Divider />

      {/* —— Strengths / weak —— */}
      <Stack gap={10}>
        <H2>Strengths vs weaknesses</H2>
        <Grid columns={2} gap={12}>
          <Card>
            <CardHeader>Strengths (why this is already ~60%)</CardHeader>
            <CardBody>
              <Stack gap={6}>
                <Text size="small">Full free → paid diagnostic funnel with Stripe embedded checkout.</Text>
                <Text size="small">Guest pay-then-account for subscriptions (good for organic traffic).</Text>
                <Text size="small">
                  Real governance OS kernel: inventory, control work, policies, maturity, cert + public verify.
                </Text>
                <Text size="small">Distinct brand system (ledger/paper, not generic AI purple SaaS).</Text>
                <Text size="small">Admin console for support threads and policy templates.</Text>
                <Text size="small">Preview design harness (design-checkout.html) for post-pay UX.</Text>
                <Text size="small">Methodology as public trust document.</Text>
              </Stack>
            </CardBody>
          </Card>
          <Card>
            <CardHeader>Weaknesses (why it feels unfinished)</CardHeader>
            <CardBody>
              <Stack gap={6}>
                <Text size="small">Nav and pricing claim features that are missing (dossier, seats, e-sign).</Text>
                <Text size="small">Homepage “platform” CTAs disabled; product.html unlinked.</Text>
                <Text size="small">Rebrand residue: mlagroup emails, platform £79, README live domain.</Text>
                <Text size="small">Client-only enforcement of limits; RLS/security debt on profiles.</Text>
                <Text size="small">Edge/PDF/ops code outside repo — hard to debug after cutover.</Text>
                <Text size="small">No password reset; many Coming soon items look unfinished in demos.</Text>
                <Text size="small">No automated tests; smoke checklist manual only.</Text>
              </Stack>
            </CardBody>
          </Card>
        </Grid>
      </Stack>

      <Divider />

      {/* —— Bugs —— */}
      <Stack gap={10}>
        <H2>Bugs, misalignments, logic risks</H2>
        <Table
          headers={['Priority', 'Issue', 'Impact', 'Fix shape']}
          rows={[
            [
              'P0',
              'openESignModal / submit missing — button will throw',
              'Broken promise on policies; “e-sign” in comparison matrix',
              'Implement or hide button and matrix row until ready',
            ],
            [
              'P0',
              'Marketing claims ≠ gates (seats, automation, dossier, unlimited systems status)',
              'Chargeback / trust / disappointed upgrades',
              'Either ship feature or rewrite pricing matrix this week',
            ],
            [
              'P0',
              'Essentials vs Free both 1 AI system',
              'Hard to justify £129 if free already has registry + 1 system',
              'Clarify value: cert + assessment report PDFs — make that the hero of Essentials',
            ],
            [
              'P0',
              'Cutover residue (support emails, platform £79)',
              'Confusion during paid campaigns',
              'Single email grep pass → @reganchor.com; retire/redirect platform.html',
            ],
            [
              'P1',
              'Cert activate checks plan label not always subscription_status',
              'Lapsed customers may activate',
              'Use isPaidTier() everywhere for paid gates',
            ],
            [
              'P1',
              'login forgot password + after=payment + return= urls',
              'Drop-off after purchase / share links',
              'Supabase resetPassword; unify redirect params',
            ],
            [
              'P1',
              'profiles RLS / privileged role writable history',
              'Security advisor CRITICAL for scale',
              'RLS + server-only role grants; never trust client role',
            ],
            [
              'P1',
              '12 Coming soon IA items in customer demos',
              'Looks incomplete vs product story',
              'Hide Intelligence block or label “Roadmap” off by default',
            ],
            [
              'P2',
              'product.html not in nav; index platform CTAs dead',
              'Cannot sell portal story from homepage',
              'Wire product.html; soft-launch as “Product”',
            ],
            [
              'P2',
              'Referrals fake stats',
              'Minor trust ding',
              'Hide until backend exists',
            ],
          ]}
          rowTone={[
            'danger',
            'danger',
            'danger',
            'danger',
            'warning',
            'warning',
            'warning',
            'warning',
            'neutral',
            'neutral',
          ]}
        />
      </Stack>

      <Divider />

      {/* —— Market —— */}
      <Stack gap={10}>
        <H2>Market landscape & competitive alignment</H2>
        <Text size="small">
          AI governance software is real and consolidating (Gartner Market Guide / Magic Quadrant
          language for 2025–26). Most public pricing is opaque enterprise quote. Self-serve EU AI
          Act tools (e.g. Confir) are emerging for mid-market.
        </Text>
        <Table
          headers={['Segment', 'Who', 'What they prioritise', 'RegAnchor response']}
          rows={[
            [
              'Enterprise AI gov',
              'Credo AI, ModelOp, IBM watsonx.governance, ServiceNow AI Control Tower',
              'Scale inventory, integrations, agent governance, multi-BU policy, big ACV',
              'Do not compete head-on. Win on speed-to-first-proof and price transparency.',
            ],
            [
              'GRC suites + AI module',
              'OneTrust, broad GRC',
              'Consolidate privacy+risk; AI depth often shallow',
              'Be the AI-native operating ledger that outputs evidence GRC can absorb later.',
            ],
            [
              'Regulated assurance',
              'Monitaur (model risk / insurance-finance)',
              'Production monitoring + model evidence for supervisors',
              'Overtime: mapping certificates / dossier language to supervisor packs; not runtime ML today.',
            ],
            [
              'Self-serve compliance',
              'Confir-type tools',
              'Deterministic EU AI Act classification, docs, audit log, credit-card pricing',
              'Closest competitor class. You own UK brand + diagnostic funnel + cert public verify.',
            ],
            [
              'Spreadsheets / DIY',
              'In-house legal/risk teams',
              'Cost zero; fails under multi-user + audit',
              'Primary competitor in your price band. Dossier export is the kill shot vs Notion/Excel.',
            ],
          ]}
        />
        <Callout tone="neutral" title="Why competitors invest now">
          EU AI Act prohibitions already live; high-risk compliance horizon (industry guidance)
          stretches toward Dec 2027; ISO 42001 interest rising as buyer due-diligence signal.
          Buyers want inventory + classification + evidence pack, not more whitepapers. Runtime /
          agent governance is the enterprise upsell. Your path is “defensible program for teams
          that cannot buy Credo.”
        </Callout>
        <Grid columns={3} gap={12}>
          <Card>
            <CardHeader>Your moat today</CardHeader>
            <CardBody>
              <Text size="small">
                Free diagnostic as sales engine; public certificate verification; cert as product
                object; UK regulated-industry tone; fixed transparent £ tiers.
              </Text>
            </CardBody>
          </Card>
          <Card>
            <CardHeader>Their moat</CardHeader>
            <CardBody>
              <Text size="small">
                Integrations, runtime controls, deep Annex IV packs, ISO accreditation partners,
                large customer proof, security reviews.
              </Text>
            </CardBody>
          </Card>
          <Card>
            <CardHeader>Do not build next</CardHeader>
            <CardBody>
              <Text size="small">
                Full MLOps, 300 integrations, agent sandbox, or rewriting branding again. Ship the
                evidence export and honest tier gap.
              </Text>
            </CardBody>
          </Card>
        </Grid>
      </Stack>

      <Divider />

      {/* —— Subscription justification —— */}
      <Stack gap={10}>
        <H2>Justify Essentials & Professional (honest packaging)</H2>
        <Table
          headers={['Tier', 'Customer job', 'Must be true after P0', 'Hold until later']}
          rows={[
            [
              'Free',
              'Explore tool + score one system',
              '1 system · click policy ack · controls · incomplete cert path',
              'Cert download, assessment reports',
            ],
            [
              'Essentials £129',
              'Prove governance maturity for a single material system',
              'Public cert + assessment report PDF + diagnostic unlock with sub · guided tasks',
              'Multi-system scale',
            ],
            [
              'Professional £249',
              'Run an org-wide program & pack evidence for customers/auditors',
              'Unlimited systems · team seats (invite) · dossier export · consolidation views',
              'Integrations, API keys, full intelligence analytics',
            ],
            [
              'Enterprise',
              'Advisor-led multi-entity / sectors',
              'Inquiry path + human SLA (keep sales)',
              'SSO, residency guarantees, multi-tenant',
            ],
          ]}
        />
      </Stack>

      <Divider />

      {/* —— Roadmap —— */}
      <Stack gap={10}>
        <H2>Roadmap to a marketable finish line</H2>
        <Text size="small" tone="secondary">
          Sequence is deliberate: stop leaking trust → make paid tiers honest → make product
          discoverable → ship Professional artifact (dossier) → open marketing.
        </Text>

        <Card>
          <CardHeader trailing={<Pill tone="danger" size="sm">Phase 0 · 1–2 weeks</Pill>}>
            Stabilise before any campaign
          </CardHeader>
          <CardBody>
            <Stack gap={4}>
              <Text size="small">1. Full cutover cleanup: emails, CTA copy, platform.html £79, README domain.</Text>
              <Text size="small">2. Pricing matrix honesty pass — remove or soft-ship seats/dossier/e-sign claims.</Text>
              <Text size="small">3. Fix or remove e-signature button; forgot-password; login redirect params.</Text>
              <Text size="small">4. Standardise isPaidTier() for all subscription gates (cert, systems, reports).</Text>
              <Text size="small">5. Manual smoke: diagnostic £295 + Essentials + Professional + cert verify (live Stripe).</Text>
              <Text size="small">6. Confirm Supabase STRIPE_SECRET_KEY livesk + webhook on reganchor return URLs.</Text>
              <Text size="small">7. Hide or relabel Coming soon Intelligence/Admin stubs for non-admin users.</Text>
              <Text size="small">8. Enable profiles RLS + stop client role escalation (security gate).</Text>
            </Stack>
          </CardBody>
        </Card>

        <Card>
          <CardHeader trailing={<Pill tone="warning" size="sm">Phase 1 · 2–4 weeks</Pill>}>
            Product story + subscription fairness
          </CardHeader>
          <CardBody>
            <Stack gap={4}>
              <Text size="small">1. Wire product.html into index nav/footer; enable “View platform” → product.</Text>
              <Text size="small">2. Platform page = true portal experience story (not diagnostic £79 page).</Text>
              <Text size="small">3. Essentials polish: guided “activate certificate” journey + empty-state coaching.</Text>
              <Text size="small">4. Member invite (even 2 seats) + simple role owner/member — real multi-user for Pro claim.</Text>
              <Text size="small">5. Server-side system limits (RLS or edge) so Free cannot register infinite systems via console.</Text>
              <Text size="small">6. Stripe Customer Portal link under Billing (or Settings) for cancel/invoice truth.</Text>
              <Text size="small">7. Consolidate activity → thin Audit log view (use existing registry_audit_log).</Text>
            </Stack>
          </CardBody>
        </Card>

        <Card>
          <CardHeader trailing={<Pill tone="info" size="sm">Phase 2 · 4–8 weeks</Pill>}>
            Dossier = Professional flagship
          </CardHeader>
          <CardBody>
            <Stack gap={4}>
              <Text size="small">
                1. Implement dossier from reganchorsystem.html design: org seal, systems scope,
                frameworks, control/policy summary, cert ID, verify URL, SHA snapshot if feasible.
              </Text>
              <Text size="small">2. One Export button (portal): PDF via existing Render/Puppeteer path.</Text>
              <Text size="small">3. Gating: Professional (or Enterprise) only; Essentials shows upsell preview page.</Text>
              <Text size="small">4. Documents view can host dossier + reports without full DMS.</Text>
              <Text size="small">5. This is the marketing asset: “import ready pack for board / customer DDQ / auditor.”</Text>
            </Stack>
          </CardBody>
        </Card>

        <Card>
          <CardHeader trailing={<Pill size="sm">Phase 3 · post-launch</Pill>}>
            Growth & defensibility
          </CardHeader>
          <CardBody>
            <Stack gap={4}>
              <Text size="small">Evidence library (aggregate uploads) · assessments queue · risk register depth.</Text>
              <Text size="small">Sector benchmarks only when you have anonymised enough orgs (avoid fake norms).</Text>
              <Text size="small">ISO 42001 / NIST mapping tables on top of existing 12 controls (deterministic).</Text>
              <Text size="small">EU data residency posture + SOC2 readiness if enterprise deals open.</Text>
              <Text size="small">Integrations last (ticketing) after export and seats exist.</Text>
            </Stack>
          </CardBody>
        </Card>
      </Stack>

      <Divider />

      {/* —— Finish line —— */}
      <Stack gap={10}>
        <H2>Definition of “finish line” for campaign</H2>
        <Grid columns={2} gap={12}>
          <Card>
            <CardHeader>Must be true on launch day</CardHeader>
            <CardBody>
              <Stack gap={4}>
                <Text size="small">Zero broken CTAs on index + pricing + login legal links.</Text>
                <Text size="small">Both payflows work live end-to-end with reganchor.com return URLs.</Text>
                <Text size="small">Pricing claims match what the portal enforces this week.</Text>
                <Text size="small">Certificate verifiable on public internet for a demo org.</Text>
                <Text size="small">Product page tells portal story; diagnostic story stays separate.</Text>
                <Text size="small">Support email + PDF domain consistent with brand.</Text>
              </Stack>
            </CardBody>
          </Card>
          <Card>
            <CardHeader>Nice later — not blockers</CardHeader>
            <CardBody>
              <Stack gap={4}>
                <Text size="small">Analytics dashboards, benchmarks, API keys, referrals.</Text>
                <Text size="small">Runtime monitoring / agent governance.</Text>
                <Text size="small">Deep GRC integrations.</Text>
                <Text size="small">Perfect dark mode, brand studies remaining public.</Text>
              </Stack>
            </CardBody>
          </Card>
        </Grid>

        <Callout tone="success" title="Recommended order of personal focus">
          Stop rebrand thrash → Phase 0 bug honesty → show product.html → Essentials success path
          (cert in one sitting) → dossier for Pro → only then paid ads / content push. Your
          diagnostic funnel is the best acquisition asset; subscription retention is the OS
          kernel + export.
        </Callout>
      </Stack>

      <Divider />

      <Stack gap={6}>
        <H2>Suggested first work session (next code sprint)</H2>
        <Text size="small">
          If you want implementation next, start Phase 0 only: email sweep, matrix honesty, hide
          broken e-sign, wire product.html, smoke three Stripe products. Dossier and seats after
          that branch is green.
        </Text>
        <Text size="small" tone="secondary">
          Note: live Supabase schema/RLS not queried in this pass (MCP unavailable). Security
          findings from prior advisors and client code paths are included; re-run advisors before
          campaign.
        </Text>
      </Stack>
    </Stack>
  );
}
