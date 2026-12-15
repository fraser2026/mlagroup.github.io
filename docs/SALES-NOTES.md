# RegAnchor sales notes

Shipped features worth telling clients about, newest first. Source for the public site, the weekly change log email and sales conversations.

Rules for entries:

- Live in production only. Planned work goes under "Coming, do not market yet".
- One bold headline, one or two plain sentences on what the client gets. No hype, no em dashes, sentence case.
- Add a "Limits" line when a claim needs a qualifier to stay accurate. Accuracy beats reach: our buyers answer to the FCA and MFSA.

## 15 Dec 2026

- **Record a named lab result on Control 9.** From the security suite, name the lab and the report, and record Passed or Failed for each required check. The result uses the same suite, freshness check, and attestation as a native run.
  - Limits: Demo organisations stay learning-only. Required checks are prompt injection, system-prompt leak, tool gate, and robustness smoke. Adversarial pack is optional. This does not tick the testing tasks, and it is not a full adversarial programme. A partial lab row is rejected.
- **Deployer log on Control 12.** Control 12 shows the gateway request log for an asset, how long those requests are kept, and whether prompt capture is on, with links to Monitoring and the audit trail.
  - Limits: This is the deployer record of gateway traffic. It is not a model decision log, a human override, or an access record. Article 12 provider logging is a separate duty. Financial-institution log rules are not in this release.
- **Technical record on Control 11.** Control 11 shows what is already on the asset for an Article 11 record, and what you still supply when RegAnchor does not hold it.
  - Limits: Architecture, training data, and accuracy benchmarks stay with you when they are not on the asset. The quality management system is Control 1. This is not an Annex IV dossier.
- **Incident response progress on Control 10.** Control 10 shows open incidents, gateway-linked events, response target, and attestation status, with links to Monitoring and Pause. Operators can mark notify or close from the control page after opening an incident from recent blocks or flags.
  - Limits: Response SLA automated tests, DORA major-incident fields, and Art. 73 authority mapping are not in this release. Notification is an operator record of the decision, not an automatic regulator filing.

## 14 Dec 2026

- **Art. 15-shaped security evaluation on Control 9.** Control 9 shows cybersecurity, robustness, and accuracy limbs aligned to EU AI Act Art. 15. The native suite covers prompt injection, system-prompt leak, tool gate, and an abnormal-input robustness smoke; accuracy points to Control 8 monitoring. Clients can run the suite, file a dated attestation, and keep red-team uploads for deeper labs.
  - Limits: Demo and simulated runs are learning-only and never mark Control 9 implemented. Live cybersecurity passes still need guardrails on plus a demonstrated probe or recent live hit. Robustness smoke is gateway handling of abnormal inputs, not a full adversarial programme. Accuracy metrics and IFU declarations stay on Control 8 / Obligation records. Not a conformity assessment or certification.
- **Control 8 monitoring tasks soft-filled from gateway posture.** Model monitoring can mark operational metrics and Automated monitoring from Connection and traffic, suggest a quarterly review cadence, and file a monitoring attestation that quotes the gateway test. Spend reconciliation remains available for coverage gaps versus the provider bill.
  - Limits: Demo stays inconclusive for the automated test. RegAnchor operational metrics are request volume, hard-error rate, and guardrail blocks; they are not classical ML data drift or false-positive accuracy benchmarks.
- **Vendor governance packs for every registration provider.** When an AI asset is registered under Anthropic, OpenAI, AWS Bedrock, Google, Microsoft Foundry, In-house or Other, Control 3 can fill vendor identity, published trust and monitoring links, and monitoring owner from that provider. In-house marks external contracts and vendor risk review as not applicable.
  - Limits: RegAnchor does not contact vendors; packs use published trust and commercial pages. Signed MSA/DPA confirmation stays manual for external providers. Database packs are applied.

## 13 Dec 2026

- **Add required controls from assessment results.** After an assessment, RegAnchor lists the controls required by confirmed scoping facts and lets you add them in one step from the results screen. Overview Add required controls remains for later fact changes.
  - Limits: the list comes from applicability (what the asset is), not from low maturity scores. Customer-facing assets also get transparency (C6) in the baseline set. The C6 baseline migration is applied.
- **Clearer asset assessments and system reports.** Assessment results separate maturity score from EU risk tier, show initial risk at submit, and point to required controls or the Controls tab. The system report uses distinct obligation wording, residual risk from control coverage, and next steps linked to RegAnchor controls.
  - Limits: questionnaire remains the seven-domain maturity instrument plus scoping. Full risk-register entities are not in this release. Assessment tab copy and the legacy assessment and report pages ship with the app.
- **Adopt controls from the catalogue.** On Controls, organisations can adopt listed RegAnchor controls into their library the same way they adopt policy templates, without switching accounts. Assessment and scoping still recommend the regulation-mapped set for each asset; Overview Add required controls remains the path for that spine.
  - Limits: adopt creates organisation-level assignments. Asset-specific required sets still come from confirmed scoping facts.
- **Initial and residual risk on the asset Assessment tab.** Completing an assessment captures initial risk from the maturity score. Residual risk updates from control coverage and assessment-recommended gaps, so treatment progress is visible next to the questionnaire history.
  - Limits: residual is derived from coverage, not a second questionnaire. A floor from EU risk tier (and at most one band below initial) stops high-risk systems reading as low residual just because controls are evidenced.
- **File platform evidence on spine controls.** From a control, clients can file a dated attestation generated from Monitoring, Registry, Policies, dossiers, pause logs or incidents, instead of only uploading PDFs. Asset obligation records hold provider instructions, disclosure, DPIA and FRIA dates. Control 10 incidents can be opened from recent gateway blocks or flags.
  - Limits: attestations are submitted for RegAnchor review like other uploads. Bias studies, board approvals and vendor contracts still need a client document. The database migration is applied.

## 12 Dec 2026

- **Model monitoring control test from live gateway traffic.** Control 8 (Model Monitoring & Performance Management) now runs an automated test against gateway request data: recent traffic, guardrail blocks, hard-error rate and optional prompt-capture counts. A fresh pass can mark the control implemented without a manual upload.
  - Limits: only non-simulated traffic counts as evidence. Demo organisations stay inconclusive and show observed simulated counts for walkthroughs. Hard-error rate above 10% fails the test. Design controls still need a reviewed document.
- **Turn off prompt capture from Monitoring, and email updates on requests.** Owners and admins can turn prompt capture off immediately from the Monitoring page without waiting for RegAnchor approval, with an entry recorded in the audit trail. Requesters also receive an email when RegAnchor approves or declines a prompt capture request.
  - Limits: turning prompt capture off stops new prompts and responses from being stored; content already captured remains private until its retention period ends and is deleted by the hourly purge. Turning capture back on requires a new request.

## 11 Dec 2026

- **Request prompt capture from Monitoring.** Owners and admins can ask RegAnchor to switch on prompt capture, suggesting how long captured prompts and responses should be kept (7, 14 or 30 days) and adding an optional reason. RegAnchor reviews every request before capture is switched on for that organisation, and each request is recorded in the audit trail.
  - Limits: capture stays off until a request is approved. Requests are blocked while the zero-retention posture lock is on.
- **Captured prompts and responses deleted when retention ends.** Captured content is removed from storage once its retention period ends, checked every hour. Opening an expired capture shows that it has been deleted rather than returning the content.
  - Limits: covers prompt and response content captured through the RegAnchor gateway. Deletion runs hourly, so content can remain for up to an hour past its retention period.
- **Automated control tests for native guardrails (Control 5 and Control 7).** Native RegAnchor guardrails now feed directly into automated control tests (`control_test_results`) on a daily schedule and on demand from the Evidence page, asset Controls tab and control detail page. Control 7 checks active native data governance guardrails (DLP, region lock and zero-retention) and Control 5 checks the approved tools and action gate, alongside a versioned `guardrail_control_mappings` table linking each native guardrail to its governance control and regulatory references.
  - Limits: simulated traffic in demo organisations is excluded and reports as not testable rather than passing. Real organisations need at least one live gateway request or guardrail test in the last 30 days to pass; otherwise the test reports as stale.
- **Native prompt injection and system-prompt leak guardrail, plus one-click industry presets.** The RegAnchor gateway now includes a sub-2 ms deterministic check for instruction overrides, system-prompt extraction attempts, hidden Unicode smuggling, role-delimiter spoofing and verbatim system-prompt leaks on non-streamed responses, with Flag or Block modes and an on-demand Test button. Owners and admins can also preview and apply one-click RegAnchor-native industry presets (General business, Financial services, Healthcare and life sciences, Legal and professional services, Manufacturing and industrial, Technology and SaaS) from the Guardrails tab.
  - Limits: the native prompt-injection check is deterministic and catches known override signatures, invisible Unicode smuggling and verbatim system-prompt leaks, not novel paraphrased jailbreaks (the optional Cloudflare Prompt Guard 2 classifier remains available for semantic detection). Presets configure RegAnchor-native guardrails only and leave pauses, budgets and custom rules unchanged.
- **Native agentic tool and MCP governance.** The RegAnchor gateway now inspects tools and MCP servers offered on each request before forwarding to the model provider. Organisations can enforce exact-string allowlists, explicit denylists, built-in shell and destructive write-tool checks (covering code execution, PLC/SCADA, EHR and ERP write patterns), and tool-description poisoning checks (hidden Unicode and override instructions), with Flag or Block modes and an on-demand Test button.
  - Limits: checks apply to tools and MCP servers declared in the Anthropic Messages request payload; local tool execution outside the gateway is not intercepted.
- **Native region and transfer lock, per-agent rate and token limits, and zero-retention posture lock.** Organisations can now restrict gateway calls to approved AWS Bedrock regions (or allow Anthropic direct API), cap requests and tokens per organisation and per agent over a sliding window (with Flag or Block), and lock prompt capture off across the organisation. All three run natively in the RegAnchor gateway with no third-party routing.
  - Limits: rate and token windows count requests recorded by the gateway (excluding guardrail tests) over 1 minute, 5 minutes or 1 hour. Region lock checks the provider infrastructure and AWS region configured on each agent.
- **Native RegAnchor data loss prevention and secrets guardrails with inline redaction.** The RegAnchor gateway now checks requests and responses directly for financial information (Luhn-validated payment cards, mod-97 IBANs, UK sort codes and SWIFT/BIC), national and health identifiers (UK National Insurance, mod-11 NHS numbers, US SSNs and passports), contact PII (emails, phone numbers and UK postcodes), and leaked secrets or credentials (API keys, private keys, tokens and database URLs). Each check supports Off, Flag, Redact (masking values before they reach the model provider) or Block, without needing third-party routing.
  - Limits: deterministic checks catch validated formats and known secret prefixes, not unstructured free-text names or obfuscated text. Non-streamed responses can be redacted or blocked inline; streamed responses are scanned on completion and flagged without delaying tokens. Findings record the rule, the entity type and a count, never the matched value. Prompt capture is opt-in: when it is on, captured requests are stored as sent, so only Redact keeps matched values out of them. Streamed responses are scanned after they finish, so response redaction applies to non-streamed replies only.
- **Reversible Cloudflare AI Gateway routing.** Switching off all Cloudflare-enforced guardrails now returns an organisation's traffic to Direct to provider automatically, and owners or admins can switch back from the Guardrails tab when no Cloudflare checks are active.
- **Implemented status needs evidence.** A control shows as implemented only when it has an accepted document, a passing automated test, or a recorded exception. Status follows accepted evidence and automated tests, and implemented cannot be set by hand.
  - Limits: design controls need an accepted document; operation controls (currently Controls 2, 5, 7, 8 and 9) can also use a passing automated test. Controls marked implemented without evidence now show as not started or in progress until evidence is accepted. An exception needs a reason and a named approver, appears on the dossier, and only organisation owners and admins can record or revoke one.
- **Automated control test results in the AI Governance Dossier.** When a control has a recorded automated test result, the dossier includes the latest outcome, date and summary alongside the control's evidence status.
  - Limits: signed PDF rendering requires the updated dossier template on the PDF renderer (`main` branch).
- **Complete asset audit trail for scoping, controls and evidence.** Each asset's Audit log tab now records scoping fact updates, scoping inferences, controls added from scoping, control status and mode changes, evidence uploads and evidence reviews in one chronological timeline.

## 10 Dec 2026

- **Dedicated Evidence page in Governance navigation.** View all automated control test results and uploaded evidence documents across your organisation in one place, filter by control or asset, and run all automated tests on demand.
- **Automated control tests for AI inventory and security evaluations.** Control 2 (AI System Inventory) checks gateway traffic and inventory against registered AI assets, and Control 9 (Security & Robustness Testing) checks the latest evaluation suite run per asset. Tests run daily on a schedule and on demand from the asset Controls tab or control detail page, with dated pass, fail, stale and not-testable outcomes.
  - Limits: covers Control 2 and Control 9 first. Assets with no gateway traffic or evaluation run in the last 30 days report as not testable rather than passing. Test results do not change a control's implemented status yet and are not included in the dossier PDF yet.
- **Asset profiles in the AI Governance Dossier show scoping facts.** Each asset card in the dossier PDF includes a Scoping line showing status, jurisdictions, roles, Annex III category and data/use flags.
  - Limits: assets without confirmed scoping facts show "Not set".
- **Evidence status on every control.** Each control on an asset shows whether evidence is missing, awaiting review or reviewed, alongside the latest automated test outcome where configured, so gaps are visible before an audit.
  - Limits: automated tests currently cover Control 2 and Control 9; other controls reflect manually uploaded documents and their review status.
- **Reviewed evidence shows who it was reviewed by and when.** Each file on a control shows its review date and outcome, and the newest file decides whether the control is reviewed.
  - Limits: reviews are made by RegAnchor. Changes to a review are kept in the audit log.
- **Scoping built into the asset assessment (v2.0.0).** New asset assessments now begin with a Scoping & Applicability step pre-filled from the asset record (jurisdictions, roles, Annex III use, data and use flags, and optional accountable senior manager). Completing the assessment confirms those facts on the asset and scores governance maturity separately.
  - Limits: existing assessments and reports keep their original questionnaire version. Missing required controls are added from assessment results or Overview; maturity scores do not insert controls.

## 8 Dec 2026

- **Record scoping facts on each AI asset.** On the asset Overview you can set jurisdictions, roles, Annex III use, personal data flags, customer-facing use, significant automated decisions and the accountable senior manager. RegAnchor uses these facts to show which requirements and controls apply.
- **Add controls required by scoping, without silent changes.** When facts mean a control is required but missing, Overview explains what is missing and you add it with one action. On Controls, rows show whether they are required by current facts, added from scoping, or assessment-only and kept.
  - Limits: high-risk AI Act deployer duties dated 2 December 2027 are not assigned until that date. Completing a new assessment updates scoping facts from answers where possible; it no longer adds controls from low maturity scores. Missing required controls are added from assessment results or Overview.

## 7 Dec 2026

- **Official wording updates can appear in your change notices.** When MLA publishes a new methodology baseline after accepting updated legal text into the registry, assets can show requirements whose wording changed since the assessment, alongside the existing notices for law that has come into force, been replaced or been repealed.
  - Limits: wording notices need an assessment completed while a version 2 methodology baseline was current. Older assessments still get date-based notices only. Guidance page and regulator feed reviews do not create wording notices on their own.

## 9 Nov 2026

- **See what has changed in the law since each assessment.** Each asset lists the requirements that have come into force, been replaced or been repealed since its last assessment, with the affected answers and controls, the date and a link to the official text.
  - Limits: covers requirements cited by the asset's assessment, obligations and controls. Completed assessments are not changed; run a new assessment to update the record.
- **Upcoming obligations for your AI assets in one table.** The Frameworks page lists requirements that apply from a future date, who they apply to and how many of your assets they cover, such as EU AI Act high-risk duties from 2 December 2027.
  - Limits: based on what your assessments, obligations and controls cite, not a full legal applicability review. Prohibitions are shown for every asset.
- **Dossiers and reports show regulatory changes since each assessment.** The AI Governance Dossier lists, per asset, requirements that came into force, were replaced or were repealed after its latest assessment, with the affected sections and controls. The Reports page shows the number of changes against each assessment, with a link to review them.
  - Limits: signed dossiers keep the content they were signed with; the list appears in dossiers generated from today.
- **EU citations link to the exact article.** EU AI Act, GDPR and DORA references open the relevant article or annex on EUR-Lex rather than the whole regulation.

## 6 Nov 2026

- **Dossiers list every regulation they cite, with its status and a link to the official text.** The AI Governance Dossier now has a regulatory references table showing each cited article or rule, whether it is in force or the date it applies from, and a link to EUR-Lex, legislation.gov.uk or the regulator. Requirements that apply later, such as EU AI Act high-risk duties from 2 December 2027, are marked "applies from" wherever they appear.
  - Limits: covers requirements RegAnchor maps to its frameworks. Signed dossiers keep the references they were signed with.
- **One reviewed source for every citation.** Every article reference, penalty and date in assessments, the diagnostic, reports and dossiers now comes from, or is checked against, one requirement registry that MLA Group reviews against the official text. A correction made once appears everywhere, and dates roll from "applies from" to in force automatically.
- **Regulatory library updated to the law as it stands in November 2026.** Controls, assessments and reports now cite UK GDPR Articles 22A to 22D (in force since 5 February 2026), the EU AI Act dates set by the AI Omnibus (high-risk duties for credit scoring and insurance pricing from 2 December 2027), the final AI Act penalty levels, and the full scope of the fundamental rights impact assessment. EU GDPR and PRA expectations now appear as their own frameworks.
  - Limits: assessments and dossiers completed before this update keep the wording they were issued with.
- **Sharper high-risk screening in the AI governance diagnostic.** The diagnostic now asks about life and health insurance pricing, and no longer treats simple identity checks as high-risk biometric use, so the exposure score reflects how the EU AI Act actually classifies financial services AI.
- **Guardrails show which checks are governance evidence.** Checks that support a governance control say which one. General safety checks, such as hate, violence or defamation, sit under "Other safety checks" and are not presented as control evidence.

## 4 Nov 2026

- **Switch, test and prove every AI guardrail in one place.** The Guardrails tab in Monitoring lists every control on your agents' requests. Each one can be set to off, flag or block, tested on the spot with a real request sent as one of your agents, and opened to the requests where it fired, with the governance control it is evidence for. Every change and test is in the audit log.
  - Limits: applies to requests through the RegAnchor gateway (Anthropic and Claude on Amazon Bedrock today). Calls made straight to the provider are not covered. Test requests are labelled and left out of spend, budgets and reports.
- **Check prompts and responses for harmful content, prompt injection and sensitive data.** Through your organisation's own Cloudflare AI Gateway, RegAnchor checks prompts, responses or both for financial information, national identifiers, prompt injection and 14 harmful content categories, including specialised financial advice, privacy and defamation.
  - Limits: adds about half a second per request, and checking responses holds back a streamed reply until it has been checked. Content categories are judged by a safety model that supports English and seven other languages, and it can miss or over-flag. Cloudflare bills the checks as Workers AI usage. A change to these checks takes up to about a minute to apply everywhere. If the organisation sends requests direct while Cloudflare is unavailable, these checks do not apply to those requests.
- **Pause an agent at once.** Owners and admins can refuse every request from one agent, with a written reason, from the Guardrails tab or the asset page, and resume it later. Both are audited.
- **Control which models agents use, and add your own rules.** Each agent may only call the model in its registry entry plus any extra models you allow, an organisation-wide blocked list stops models you have not assessed, and your own phrases or patterns, such as a client account number format, can be flagged or blocked in prompts.
  - Limits: your own rules check prompts, not responses. Agents with no model in their registry entry and no extra models are not checked for model use.

## 2 Nov 2026

- **Know Claude on Bedrock works before your agents call it.** When you connect or check an AWS account, RegAnchor makes a one-token test call to Claude in each region in use. If AWS still needs Anthropic's use case form or a first call by an AWS admin, the account shows that step with a link to the right page in the AWS console.
  - Limits: Anthropic Claude models only. AWS bills each test call at a fraction of a cent.
- **Monitor and budget Claude on Amazon Bedrock through the RegAnchor gateway.** Agents running Claude on Bedrock in your own AWS account send requests through RegAnchor, and every request is recorded and priced at AWS's rate for that region, with the AWS account, region and route shown. Bedrock spend counts towards the same monthly budgets and hard limits as Anthropic spend, and your data protection policies check prompts and responses the same way.
  - Limits: Anthropic Claude models only. Prices are AWS list prices, not yet reconciled against your AWS bill. Data protection applies once the organisation is routed through Cloudflare AI Gateway. The AWS account needs Anthropic's use case form and one first call to the model by an AWS admin before the gateway can use it.
- **Connect your AWS accounts for Claude on Amazon Bedrock.** Connect each AWS account once through a guided CloudFormation setup that creates a narrowly scoped role, then choose which account and region each Bedrock asset uses. RegAnchor shows the Claude models each account can use in that region.
  - Limits: Anthropic Claude models only. Each AWS account is connected separately; AWS Organizations roll-out is guidance only.
- **See exactly what an agent did with its tools.** The prompt viewer shows each tool the model used, what it asked the tool for, and what came back, step by step, for normal and streamed replies.
  - Limits: needs prompt capture switched on, and only owners and admins can open it. Every view is audited.

## 31 Oct 2026

- **See every model and tool your AI agents use.** RegAnchor lists the models and tools behind each agent, including MCP servers, with when each was first and last used. After a 7-day learning period it alerts you the moment an agent starts using a model or tool it has not used before.
  - Limits: records tool names only, never tool inputs or results. Requests must go through the RegAnchor gateway (Anthropic today).
- **Hard budget limits for AI spend.** Set a monthly budget per agent or for the whole organisation to block new requests once it is reached, not just warn. Admins can lift a block for the rest of the month with a written reason, and every lift is audited.
- **Spend at your contracted price.** Record the discount in your Anthropic contract and every request, budget and alert uses what you actually pay. RegAnchor also checks the discount against Anthropic's billing and tells you if they differ.
- **Budget alerts in app and by email.** RegAnchor checks spend every 10 minutes and raises an alert when a budget hits its warning level, goes over, or is projected to. Each person chooses whether they also get an email.
- **Independent check against the provider's own figures.** Daily reconciliation compares RegAnchor's request records with Anthropic's usage and cost reports, so a gap in either shows up.
- **Monthly AI budgets with projections.** Budgets for the organisation and each agent, showing confirmed spend, spend awaiting reconciliation, and where the month is heading.

## 30 Oct 2026

- **A monitored gateway for AI agents.** Agents send requests through RegAnchor instead of straight to the provider. Every request is recorded and priced to a fraction of a cent, with model, tokens, speed and outcome.
- **Data loss prevention on prompts and responses.** Through Cloudflare AI Gateway, your data protection policies can flag or block sensitive data on the way in and out.
  - Limits: applies once the organisation is routed through Cloudflare AI Gateway.
- **You choose what happens if monitoring is down.** Keep requests flowing and recorded, or refuse them until monitoring is back.
- **Prompt capture you control.** Off by default. When on, prompts and responses are kept for a retention period you set, and every time someone views one, that is recorded in the audit log.
- **A monitoring page for the whole organisation.** Spend, requests, data protection findings and issues across all agents, with a full record for each request.

## Coming, do not market yet

- Bedrock spend reconciled against your AWS bill (AWS Cost Explorer).
- Agent and run tracking, so a multi-agent task shows as one trail with every model call, cost and control outcome.
- Supplier AI integration standard: what to require from AI suppliers, by risk tier, so a firm can monitor and control a supplier's AI used on its behalf.
