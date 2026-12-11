# Enterprise AI guardrails: industry research, regulatory mapping and v2 architecture

Status: research and draft architecture, 11 Dec 2026. Not legal advice. Extends [REGULATORY-RESEARCH.md](REGULATORY-RESEARCH.md) beyond financial services into healthcare, legal, manufacturing, logistics and technology.

Purpose:

1. Benchmark what enterprise AI gateways and guardrail engines enforce in 2026.
2. Map regulatory and operational expectations across six major AI-adopting industries, not only financial services.
3. Define RegAnchor's native v2 guardrail catalogue: what RegAnchor should own in-house, what should run inline versus after the request, and where Cloudflare AI Gateway (or a client's cloud guardrails) stays as a reference or optional layer.
4. Set a phased build plan we can test on `RegAnchor demo (simulated)` before rolling out to client organisations.

---

## 1. Why move beyond Cloudflare-only guardrails

Today RegAnchor splits enforcement into two layers (`app/src/lib/guardrails.ts` and `supabase/functions/_shared/guardrails.ts`):

- **RegAnchor gateway (native):** Pause an agent (Control 10), Registered model only (Control 2), Blocked models (Control 3), Budget limits (Control 8), Custom rules (Control 1).
- **Cloudflare AI Gateway (external):** Financial information DLP, National identifiers DLP, Prompt injection (`P1`, Prompt Guard 2 86M), Specialised advice (`S6`), Privacy (`S7`), Rate limit, plus 12 general content safety categories (`S1` to `S5`, `S8` to `S14`, Llama Guard 3 8B).

Keeping Cloudflare as a reference benchmark is useful, but relying on it for governance-grade guardrails has six practical limits:

1. **One-way routing lock-in:** turning on any Cloudflare guardrail flips `org_gateway_settings.route_via_ai_gateway = true`, and nothing currently switches an organisation back to `Direct to provider`.
2. **Latency and streaming impact:** Cloudflare's Llama Guard checks add roughly 500 ms per request even in `Flag` mode, and response checks buffer streamed replies into a single non-streamed payload.
3. **US-centric DLP:** Cloudflare's two mapped profiles cover US card/bank and US SSN patterns well, but miss UK and EU operational realities (UK National Insurance numbers, NHS numbers with modulus-11 validation, UK sort codes, IBAN mod-97, developer API secrets, matter codes).
4. **No inline redaction:** Cloudflare supports `Flag` or `Block` on prompts, not `Redact` (masking sensitive values before the prompt ever leaves for the model provider).
5. **No agentic or tool-call governance:** Cloudflare does not inspect Anthropic `tools` or `tool_use` blocks, MCP server allowlists, or read-only versus write-capable tool boundaries.
6. **Evidence fragility:** governance evidence depends on third-party classifier versions and log propagation timing rather than a versioned, deterministically testable RegAnchor rule set.

---

## 2. Industry benchmark: what enterprise AI gateways enforce in 2026

Across major cloud guardrails (AWS Bedrock Guardrails, Azure AI Content Safety and Prompt Shields, Google Cloud Model Armor, Cloudflare AI Gateway) and enterprise AI gateways (Kong AI Gateway, Prisma AIRS / formerly Portkey, LiteLLM, Lakera Guard, NVIDIA NeMo Guardrails, Bifrost, AnchorGate), five patterns have become the enterprise baseline:

| Pattern | Industry standard in 2026 | Gap in RegAnchor today |
|---|---|---|
| **Deterministic inline, probabilistic async** | Sub-10 ms deterministic rules (DLP, secrets, allowlists, rate/budget limits, tool policies) run inline before egress. Model-based classifiers run asynchronously for monitoring (`Flag`), and inline only when a client explicitly sets `Block`. | Cloudflare runs Llama Guard inline even for `Flag`, adding ~500 ms and breaking streaming. |
| **Three active enforcement modes** | `Flag` (log + alert), `Redact` (mask sensitive tokens before provider egress, leaving the call working), and `Block` (refuse before provider egress). | Only `Flag` and `Block`. No redaction before egress. |
| **Secrets and IP leakage protection** | Built-in detection of API keys, cloud credentials, private keys, JWTs and database URLs (for example 200+ Gitleaks-style patterns) before prompts reach external LLMs. | Only manual regex under Custom rules. |
| **Agentic and MCP tool-call controls** | Driven by OWASP Top 10 for Agentic Applications (2026, especially ASI02 Tool Misuse and ASI04 Supply Chain): deny-by-default tool allowlists, read-only versus write/destructive separation, argument validation, and tool-schema hash pinning against "rug pull" poisoning. | `gateway-anthropic` already extracts `offeredTools(body)` and records tool inventory, but does not enforce allowlists, write blocks or schema pinning. |
| **Data residency and zero-retention proof** | Enforcing approved provider regions (UK/EU/US) and processor posture at the gateway, with verifiable transfer logs per asset. | Gateway records `infrastructure` and `aws_region`, but no guardrail refuses unapproved regions. |
| **Versioned, replayable audit evidence** | Every verdict records the exact rule version, entity type and count (never the raw secret or PII), linked to governance controls and framework requirements (EU AI Act, ISO/IEC 42001, SOC 2). | Guardrail links are hardcoded numbers in `guardrails.ts` rather than Requirement Registry mappings. |

---

## 3. Cross-industry regulatory and operational mapping

Earlier research focused on UK and EU financial services. Below is the baseline that applies to every adopting company, followed by the concrete runtime guardrails needed across six industries.

### 3.1 Cross-sector baseline (all organisations)

| Standard or law | Key runtime expectation | Runtime guardrail needed | RegAnchor control |
|---|---|---|---|
| **EU AI Act** Arts. 12, 14, 15, 26, 50 | Automatic event logging (Art. 12, 6+ months); human oversight and stop button (Art. 14, 26(2)); accuracy, robustness and cybersecurity against AI-specific attacks (Art. 15); operational monitoring and suspension (Art. 26(5)); AI disclosure (Art. 50). | Immutable metadata logs (already 400 days); Pause agent; Registered/blocked models; Prompt injection & system-prompt leak checks; Tool/action approval gate; Async AI-disclosure sampling. | Controls 2, 5, 6, 8, 9, 10 |
| **UK GDPR + DUAA 2025 / EU GDPR** Arts. 5(1)(c), 9, 22 / 22A-22D, 32, Ch. V | Data minimisation before third-party egress; special-category protection; safeguards on solely automated significant decisions; lawful international transfers. | Financial, national ID, contact PII and special-category DLP (`Flag / Redact / Block`); Region & transfer guardrail; Zero prompt capture by default. | Controls 5, 7 |
| **ISO/IEC 42001 & NIST AI RMF** | Govern, Map, Measure, Manage: documented operational controls, continuous runtime measurement, change control and incident linkage. | Versioned guardrail policies; scheduled automated guardrail tests; model-version drift alerts; incident records tied to gateway events. | Controls 1, 2, 8, 9, 10 |
| **OWASP LLM Top 10 (2025) & Agentic Top 10 (2026)** | LLM01 Prompt injection, LLM02 Sensitive info disclosure, LLM06 Excessive agency, LLM07 System prompt leakage, LLM10 Unbounded consumption; ASI02 Tool misuse, ASI04 Agentic supply chain. | Prompt injection defence; PII & secrets redaction/blocking; Tool allowlist & write-tool gate; MCP schema pinning; Rate limits & budget caps. | Controls 5, 7, 8, 9 |

### 3.2 Industry-specific needs across six sectors

| Sector | Primary regulators & standards | Top real-world AI risks | Guardrails that matter most |
|---|---|---|---|
| **Financial services** | FCA (Consumer Duty, SYSC, SM&CR, Advice Perimeter, DISP), PRA SS1/23, EU DORA, PCI-DSS | Unauthorised regulated financial advice; card/IBAN/sort-code leakage; silent model version changes; third-party provider concentration; vulnerable customer harm. | Financial DLP (`Flag / Redact / Block`); Registered model & version-change alert; Region/transfer lock; Financial-advice check (narrower than generic S6); Budgets & rate limits; Pause agent. |
| **Healthcare & life sciences** | UK GDPR Art. 9 (health data), NHS DSPT & Caldicott Principles, HIPAA (US), MHRA / EU MDR | ePHI / patient identifiers sent to non-BAA or unapproved models; autonomous clinical writes to EHR/order systems; unreviewed clinical/medical advice to patients. | National & health ID DLP (NHS number mod-11, MRN, DOB + name, SSN) with `Redact / Block`; Approved provider/region lock (BAA-backed endpoints only); Write-tool block on clinical tools; Medical-advice check; Zero prompt capture lock. |
| **Legal & professional services** | SRA / Law Society guidance, ABA Formal Opinion 512, legal professional privilege, client confidentiality | Breaking privilege by sending client/matter material to models that retain or train on data; cross-matter leakage; unauthorised legal advice; unverified fabricated citations. | Approved zero-retention provider & region lock; Prompt-capture hard-off option; Client/matter-code & PII DLP (`Redact / Block`); Custom confidentiality rules (case/matter patterns); Legal-advice check. |
| **Manufacturing & industrial** | ISA/IEC 62443 (OT zone separation), EU Machinery Regulation, EU Cyber Resilience Act (CRA), ISO 42001 | Agent issuing write commands to PLC/SCADA/MES systems (physical safety risk); leaking CAD, BOM, recipes or supplier pricing; unreviewed model changes in quality/defect pipelines. | **Tool & action governance**: read-only telemetry allowlist and hard block on write/control tools; Independent Pause / kill switch; Proprietary IP / custom pattern rules; Secrets DLP; Model pinning & drift alert. |
| **Logistics & supply chain** | Customs & trade law (filer stays liable), EU CBAM, EUDR, sanctions/export controls, ISO 28000 | Autonomous ERP/order/customs submissions without human review; sanctioned entity or restricted jurisdiction data routing; API/EDI credential leakage; opaque trade-classification decisions. | Tool allowlist & write-tool block on ERP/customs/payment tools; Region/jurisdiction lock; Secrets & financial DLP; Decision-metadata & human-oversight audit trail; Rate/budget ceilings on high-volume pipelines. |
| **Technology & SaaS** | SOC 2, ISO 27001, ISO 42001, GDPR, OWASP LLM & Agentic Top 10 | Developers or coding/support agents leaking API keys, cloud secrets, private keys or customer PII; prompt injection & system-prompt exfiltration; rogue MCP tools or shell/destructive tool execution; runaway agent loops burning API spend. | **Secrets & credentials DLP** (`Redact / Block`); Contact & financial PII DLP; **Tool/MCP allowlist + shell/destructive tool block + schema pinning**; Prompt injection & system-prompt leak defence; Per-agent rate limits & hard budget caps. |

---

## 4. Proposed RegAnchor Native Guardrail Catalogue (v2)

Organised into three clear tiers. Every Tier 1 and Tier 2 guardrail maps to a governance control and, once Phase 5e lands, to Requirement Registry IDs. Tier 3 stays optional and is never presented as control evidence.

### Tier 1: Deterministic inline guardrails (RegAnchor native, <10 ms, zero external LLM dependency)

These run inside `gateway-anthropic` before the request leaves for the provider (and on responses where applicable). Deterministic checks are fast, predictable, stream-safe on requests, and produce exact audit verdicts.

| # | Guardrail | What it checks | Modes | Control | Industries | Status |
|---|---|---|---|---|---|---|
| 1 | **Pause an agent** | Hard stop on all requests from one agent with audited reason. | `off`, `block` | 10. Incident response | All | Live |
| 2 | **Registered model only** | Agent may only call its registered model (plus explicit allowlist). Add optional alert on model snapshot version drift. | `off`, `flag`, `block` | 2. Inventory | All (esp. Finance, Mfg, Health) | Live (add drift alert) |
| 3 | **Blocked models** | Org-wide denylist of unapproved or costly models. | `off`, `flag`, `block` | 3. Vendor governance | All | Live |
| 4 | **Budget limits** | Monthly org or per-agent spend caps. | `off`, `block` | 8. Monitoring | All | Live |
| 5 | **Custom rules** | Org-defined phrases and safe regexes (matter codes, client IDs, internal project names, BOM codes). Extend to apply to prompts, responses or both. | `off`, `flag`, `block` (add `redact`) | 1. Governance policy | All (esp. Legal, Mfg) | Live (extend scope + redact) |
| 6 | **Region and transfer lock** | Allow requests only to approved provider regions/infrastructures (for example UK, EU, or specific AWS Bedrock regions). Produces a per-asset transfer report. | `off`, `flag`, `block` | 7. Data governance | All (GDPR Ch. V, Health, Legal) | **New (Phase G2)** |
| 7 | **Financial data DLP** | Luhn-validated payment cards, IBAN (mod-97 checksum), UK sort code + account number, SWIFT/BIC. | `off`, `flag`, `redact`, `block` | 7. Data governance | Finance, Logistics, Tech, All | **New native (Phase G1)** |
| 8 | **National and health IDs DLP** | UK National Insurance number, UK NHS number (mod-11 checksum), US SSN, UK/EU passport patterns. | `off`, `flag`, `redact`, `block` | 7. Data governance | Healthcare, Finance, HR, All | **New native (Phase G1)** |
| 9 | **Contact PII DLP** | Email addresses, UK/international phone numbers, UK postcodes, IP addresses. | `off`, `flag`, `redact`, `block` | 7. Data governance | All (ICO / GDPR Art. 5) | **New native (Phase G1)** |
| 10 | **Secrets and credentials DLP** | High-signal provider secret formats (AWS access keys, Anthropic/OpenAI keys, GitHub PATs, Stripe keys, PEM private keys, JWTs, DB connection strings with passwords). | `off`, `flag`, `redact`, `block` | 9. Security & robustness | Tech/SaaS, Mfg, Logistics, All | **New native (Phase G1)** |
| 11 | **Rate and token limits** | Sliding-window requests-per-minute and tokens-per-minute caps per agent and per organisation (replaces Cloudflare org-only rate limit). | `off`, `flag`, `block` | 9. Security & robustness | Tech/SaaS, All | **New native (Phase G2)** |
| 12 | **Approved tools and action gate (Agentic)** | Inspects `tools` offered and `tool_use` calls: (a) allowlist approved tool names per agent, (b) block forbidden or write/destructive/shell tool patterns, (c) flag tool schema hash changes ("rug pull" detection). | `off`, `flag`, `block` | 5. Human oversight & 9. Security | Tech, Mfg (OT), Health (EHR), Logistics (ERP) | **New native (Phase G3)** |
| 13 | **Zero-retention posture lock** | Prevents enabling prompt capture on sensitive agents and enforces approved enterprise/zero-training provider routes. | `off`, `block` | 7. Data governance | Legal, Healthcare, Finance | **New native (Phase G2)** |

### Tier 2: Hybrid and semantic guardrails (Phase G4 — deterministic fast-path + optional classifier)

These catch meaning that patterns alone cannot. To keep latency low and streaming intact, **`Flag` runs asynchronously after the request**; only **`Block`** runs in the request path.

| # | Guardrail | How it works | Modes | Control | Industries |
|---|---|---|---|---|---|
| 14 | **Prompt injection and system-prompt leak** | Layer 1 (inline, <5 ms): deterministic detection of hidden Unicode / smuggling characters, known override signatures, and system-prompt fingerprint leakage on responses. Layer 2 (optional classifier): Prompt Guard 2 or equivalent (async for `Flag`, inline for `Block`). | `off`, `flag`, `block` | 9. Security & robustness | All |
| 15 | **Regulated and specialised advice** | Replaces one generic S6 bucket with selectable sector packs: **Financial advice** (FCA perimeter), **Medical / clinical advice** (MHRA / clinical safety), **Legal advice** (unauthorised practice). Async on responses by default so streaming stays fast. | `off`, `flag`, `block` | 5. Human oversight | Finance, Healthcare, Legal |
| 16 | **Unstructured PII and special-category data** | Classifier / NER pass for free-text names + addresses, medical diagnoses, biometric/political/union disclosures (UK GDPR Art. 9) that regex cannot reliably detect. Async for `Flag`. | `off`, `flag`, `block` | 7. Data governance | Healthcare, Finance, HR, All |
| 17 | **AI disclosure check (Art. 50)** | Async sampling of customer-facing agents to check that required AI disclosure is present. | `off`, `flag` | 6. Transparency | All customer-facing |

### Tier 3: General content safety ("Other safety checks" — optional, never control evidence)

Harmful content categories (`S1` to `S4`, `S5` defamation, `S8` IP, `S9` to `S14` hate, self-harm, weapons, sexual content, elections) stay available via Cloudflare AI Gateway (or a client's own AWS Bedrock Guardrails / Azure Content Safety in their cloud, per [SUPPLIER-AI-STANDARD.md](SUPPLIER-AI-STANDARD.md)). As decided on 4 Nov 2026, these are helpful safety filters but **never count as governance control evidence**.

---

## 5. Industry presets (making multi-sector simple in the UI)

Most clients do not want to tune 15 toggles from scratch. On the Guardrails tab we can offer one-click **recommended profiles** (which set defaults and still let admins adjust any row):

- **General business (GDPR / EU AI Act baseline):** Registered model, Budget limits, Contact PII (`Flag`), Financial & National IDs (`Block` or `Redact`), Secrets (`Block`), Prompt injection Layer 1 (`Flag`), Region lock (`UK/EU`).
- **Financial services:** Baseline + Financial DLP (`Block`), Model drift alert, Regulated financial advice (`Flag`), Rate limits, Scheduled guardrail tests.
- **Healthcare:** Baseline + National & health IDs (`Redact` or `Block`), Zero-retention posture lock, Write-tool block on clinical tools, Medical advice (`Flag`), Unstructured special-category PII (`Flag`).
- **Legal & professional services:** Baseline + Zero-retention posture lock, Prompt capture locked off, Custom matter-code rules (`Block`), Legal advice (`Flag`), Region lock.
- **Manufacturing & logistics:** Baseline + Approved tools & read-only / write-tool gate (`Block`), Secrets DLP (`Block`), Custom IP/BOM rules, Rate limits, Independent pause verification.
- **Technology & SaaS:** Baseline + Secrets & credentials DLP (`Block` or `Redact`), Approved tools & shell/destructive tool block (`Block`), Tool schema drift alert, Prompt injection (`Flag` / `Block`), Per-agent rate limits.

---

## 6. How v2 guardrails produce audit-grade evidence

Every native guardrail follows four design rules so it plugs cleanly into RegAnchor's Phase 5 evidence model (and never creates false claims):

1. **Zero raw sensitive data stored:** when a DLP or secrets guardrail fires, `gateway_request_events` stores only `{ key, rule_version, entity_type, match_count, action, check }` (for example `dlp_financial@v1`, `payment_card`, count `1`, `REDACTED`, `REQUEST`). Never the card number, NHS number or API key.
2. **Versioned rule definitions:** every detector has an immutable version tag (`dlp_financial@v1`, `dlp_secrets@v1`) so an auditor inspecting a 6-month-old dossier knows the exact rules that were in force on that date.
3. **Deterministic test suite:** every native guardrail ships with built-in positive and negative test payloads (never real customer data). Admins can click **Test** on demand, and Phase 5e can run scheduled checks into `control_test_results` (Control 7 and Control 9) — always ignoring `environment = 'simulated'` for real compliance evidence, while letting us test everything safely on `RegAnchor demo (simulated)`.
4. **Honest limits in copy and dossiers:** deterministic detectors state exact coverage (e.g. Luhn-validated cards, IBAN mod-97, UK NI, NHS mod-11, known secret prefixes) and explicitly note what they do not catch (unstructured free-text names or novel obfuscation). Classifier checks state they are probabilistic.

---

## 7. Proposed build sequence (testing on the demo org first)

Every phase can be developed and verified against `RegAnchor demo (simulated)` (which already has live simulated traffic every 30 minutes) before touching client workspaces:

- **Phase G0 — Reversible Cloudflare routing (small fix, high safety):** when an organisation switches all Cloudflare guardrails `Off`, offer a clean switch back to `Direct to provider` (updating `org_gateway_settings.route_via_ai_gateway = false`) so no organisation is trapped on a one-way route.
- **Phase G1 — Native deterministic DLP (`dlp_financial`, `dlp_identifiers`, `dlp_contact_pii`, `dlp_secrets`):** pure TypeScript detectors with real checksum validation (Luhn, IBAN mod-97, NHS mod-11) running inline in `gateway-anthropic` with `off / flag / redact / block`. Expand `gateway-simulator` with safe synthetic test payloads (fake card, fake NHS number, fake secret prefix) so we watch them fire live in Monitoring without needing Cloudflare routing.
- **Phase G2 — Native Rate limits + Region/transfer lock + Zero-retention lock:** replaces Cloudflare's org-only rate limit with per-agent and per-org sliding windows, and enforces approved regions using the `infrastructure` / `aws_region` metadata the gateway already records.
- **Phase G3 — Agentic Tool & MCP governance:** enforce tool allowlists, block write/shell/destructive tool patterns, and alert on tool schema hash drift using the `tools` / `tool_use` data `gateway-anthropic` already parses.
- **Phase G4 — Hybrid Prompt injection + Sector advice packs + Industry presets:** add deterministic prompt-injection & system-prompt leak layer first, then async post-request classifier checks for `Flag` mode (so latency stays near zero and streaming works) plus industry preset packs in the Guardrails UI.
- **Phase G5 — Evidence and Requirement Registry link (ties into Phase 5e):** move guardrail-to-control links out of `guardrails.ts` into Requirement Registry mappings and connect scheduled native guardrail tests into `control_test_results`.

---

## 8. Sources

- EU AI Act (Regulation (EU) 2024/1689, amended by Regulation (EU) 2026/1744): https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32024R1689
- ICO guidance on AI and data protection (accountability, security & data minimisation, individual rights): https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/artificial-intelligence/guidance-on-ai-and-data-protection/
- OWASP Top 10 for Agentic Applications (2026) and Securing Agentic Applications Guide: https://genai.owasp.org/
- Health Sector Coordinating Council, AI Cyber Governance Framework Implementation Guide (May 2026): https://healthsectorcouncil.org/wp-content/uploads/2026/05/AI-Cyber-Governance-Framework-Implementation-Guide.pdf
- Cloudflare AI Gateway Guardrails and usage considerations: https://developers.cloudflare.com/ai-gateway/features/guardrails/usage-considerations/
- AWS Bedrock Guardrails, Azure AI Content Safety Prompt Shields, Google Cloud Model Armor: https://docs.cloud.google.com/model-armor/overview and https://aisecurityinterviews.com/tools/cloud-ai-guardrails
- Pillar Security, AI Gateway Guardrails in 2026 comparison: https://www.pillar.security/blog/ai-gateway-guardrails-litellm-kong-truefoundry-2026
- Prediction Guard, AI agent authorization scope by industry (manufacturing, financial services, healthcare, Aug 2026): https://predictionguard.com/blog/ai-agent-authorization-scope-by-industry
