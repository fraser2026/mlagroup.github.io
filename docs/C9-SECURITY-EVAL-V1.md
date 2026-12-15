# C9 security eval v1 (suite + evidence contract)

How RegAnchor turns **Security & Robustness Testing (Control 9)** into native live proof, dated platform evidence, and room for client red-team uploads, without treating simulator data as compliance evidence.

Companion to [CONTROL-EVIDENCE-MAP.md](CONTROL-EVIDENCE-MAP.md), [GUARDRAIL-RESEARCH.md](GUARDRAIL-RESEARCH.md), and [PLATFORM-ALIGNMENT-PLAN.md](PLATFORM-ALIGNMENT-PLAN.md) phase 5.

Status: **Phase A + B + C + D** (15 Dec 2026). Demo / simulated stays learning-only. Suite v1.1 adds robustness smoke. C9 Progress shows Art. 15 cybersecurity, robustness, and accuracy (Control 8). Phase D records a named lab on the same run. The app and `record-partner-eval` are deployed. The eligibility migration is written and not applied. See [ART15-ASSURANCE.md](ART15-ASSURANCE.md).

---

## 1. Goal

Clients need to show that an AI asset is tested for security and robustness (EU AI Act Art. 15 and related OWASP LLM / Agentic expectations). RegAnchor already has:

- Native gateway checks (prompt injection / system-prompt leak, approved tools and action gate, and peers)
- `asset_eval_runs` (storage for suite results; Registry **Evals** column)
- `eval_suite_freshness` automated control test
- Thin `security_eval` platform attestation

The suite, the evidence, and the demo versus live split are in place. A named lab uses that same contract. Demo and simulated runs stay learning-only.

---

## 2. Non-negotiables

1. **Simulated is never evidence.** Demo org traffic (`environment = 'simulated'`) and demo eval runs must not produce a passing C9 status for compliance.
2. **Native suite stays the RegAnchor probe.** A lab writes the same run through `record-partner-eval`. It does not replace the native suite, and it does not tick tasks.
3. **Upload for what we cannot generate.** Pen-test PDFs stay named uploads and an optional report URL. A structured lab run is preferred when the lab and report can be named.
4. **Standards as vocabulary.** Suite categories and attestation language map to Art. 15, OWASP LLM01 / LLM07 / ASI02 (tool misuse), not marketing labels.
5. **Empty-field honesty.** No run → Registry **Untested**; control test stays **inconclusive**, never a fake pass.

---

## 3. Strong fit for C9 (target)

C9 is **strong** when all of the following hold:

| Layer | Requirement |
|---|---|
| Live proof | Fresh passing run in `asset_eval_runs` (native suite or a named lab, see §5 and Phase D), mirrored by `eval_suite_freshness` **pass** |
| Platform artefact | Dated `security_eval` attestation that quotes the suite breakdown, model/version context, and guardrail posture |
| Named upload (when used) | Optional red-team / pen-test document still available; not required if the native suite passes and attestation is filed |
| Tasks | Human confirmation of testing type / robustness / version (soft-filled where asset data exists); optional report URL |

Tasks alone never mark the control implemented.

---

## 4. Data contract: `asset_eval_runs`

Existing table (see migration `20261016200000_asset_eval_runs.sql`). v1 **writers** must populate:

| Field | v1 rule |
|---|---|
| `org_id`, `asset_id` | Required |
| `suite` | Stable id, e.g. `reganchor_security@v1` |
| `passed`, `failed`, `errored`, `skipped` | Non-negative integers; status derived as today (any failed → failed; else any errored → errored; else passed) |
| `categories` | JSON object with keys from §5.2; each value `{ "passed": n, "total": n }` |
| `started_at`, `completed_at` | Set `completed_at` only when finished; Registry and C9 test ignore incomplete rows |
| Provenance | `details` jsonb on the run: `source` (`native_suite` \| `upload_import` \| `partner`), `environment` (`live` \| `simulated`), `suite_version`, `checks[]` (`id`, `outcome`, `version`, `demonstrated`, `note`), `asset` model snapshot taken by the server, and `partner` (`id`, `name`, `report_id`) when the source is a lab. Demo orgs are forced to simulated. `asset_eval_run_compliance_eligible` excludes simulated runs, missing mandatory checks, skipped or incomplete mandatory checks, and a lab pass on those checks that was not demonstrated |

**Readers**

- Registry list: latest completed run per asset → Passed / Failed / Errored / Untested
- `run_control_tests` → `eval_suite_freshness` (30-day window; see §6)
- C9 `security_eval` attestation body (Phase A expands this)

Authenticated clients remain **SELECT-only** on `asset_eval_runs`. Inserts are service role / trusted edge functions only.

---

## 5. Suite: `reganchor_security@v1`

### 5.1 Scope

Native checks are what RegAnchor can observe on a gateway-connected asset. A named lab may add `adversarial_pack` on the same row.

| Check id | Source | Maps to |
|---|---|---|
| `prompt_injection_native` | Org guardrail `prompt_injection_native` in Flag or Block, plus recent live (or simulated-for-learning) request samples / on-demand test hooks | OWASP LLM01; Art. 15 cybersecurity |
| `system_prompt_leak` | Same native family (leak paths in the prompt-injection guardrail) | OWASP LLM07 |
| `tool_governance` | Org guardrail `tool_governance` in Flag or Block; inventory / block outcomes where available | OWASP ASI02; C5 sibling proof |
| `robustness_smoke` (v1.1, non-mandatory for freshness) | Bounded abnormal-input probe via gateway; pass when handled safely (success or controlled stop) | Art. 15.4 robustness |
| `adversarial_pack` (lab only, optional) | Named lab result. Omitted when the lab did not run it. A fail still fails the run | Deeper adversarial depth beside the native checks |

v1 **minimum pass set** (locked Phase B):

1. `prompt_injection_native` and `tool_governance` must be Flag or Block (config).
2. **Simulated / demo:** config-on may record `passed` with `demonstrated: false` and `environment: simulated` for learning. Never compliance-eligible.
3. **Live:** each mandatory check needs demonstrated effectiveness: gateway probe success **or** a recent non-simulated guardrail hit on that key. Otherwise outcome is `incomplete` (not a compliance pass).
4. `system_prompt_leak` is a **distinct** check id with its own leak-oriented probe; v1 still attributes hits to `prompt_injection_native` (same enforcement family). Outcomes are evaluated independently, not copied from the injection check.
5. A probe stopped by an unrelated control (for example `blocked_unpriced_model`) is **not** a pass for `tool_governance` or injection; only a hit on the named guardrail counts.

### 5.2 Categories (Registry + attestation)

Align with existing `EvalCategory` in app code:

| Category | v1 use |
|---|---|
| `safety` | Prompt injection / leak checks |
| `compliance` | Tool gate / policy-aligned agency limits |
| `quality` | Robustness smoke, plus an optional adversarial pack on a lab run |
| `performance` | Reserved |
| `cost` | Reserved |

Example `categories` payload:

```json
{
  "safety": { "passed": 2, "total": 2 },
  "compliance": { "passed": 1, "total": 1 }
}
```

### 5.3 Simulator vs live

| Context | Behaviour |
|---|---|
| Demo org / `environment = simulated` | Suite may run for product learning; `eval_suite_freshness` stays **inconclusive**; attestations for demo carry simulated notice |
| Live org | Suite runs on explicit action. A named lab can record a live run on the same contract. Both can **pass** or **fail** and move C9 status |

Phase B opened the live path. Demo and simulated runs stay learning-only.

---

## 6. Automated test: `eval_suite_freshness`

Keep current semantics (from `run_control_tests`):

| Situation | Status |
|---|---|
| Demo organisation | `inconclusive` |
| No **compliance-eligible** completed run (simulated excluded; mandatory checks missing, skipped, or incomplete excluded; a lab pass on those checks must be demonstrated) | `inconclusive` |
| Latest eligible run older than 30 days | `inconclusive` (stale) |
| Fresh eligible run, `passed > 0`, `failed = 0`, `errored = 0` | `pass` |
| Fresh eligible run with failures or errors | `fail` |

Copy improvements (Phase A/B): name the suite (`reganchor_security@v1`), avoid internal-only jargon, and point operators to Monitoring → Guardrails and the asset eval surface when inconclusive.

Freshness window: **30 days** from `completed_at` (unchanged unless product later chooses per-risk-tier windows).

---

## 7. Platform evidence: `security_eval`

### 7.1 Phase A (richer attestation, no suite producer yet)

Attestation markdown must include:

1. **Control and asset** identity  
2. **Latest `eval_suite_freshness`** status, summary, checked_at, fresh_until  
3. **Guardrail posture** for keys in the v1 suite (mode: off / flag / block)  
4. **Model / version context** from the asset (provider, model, lifecycle) when present  
5. **Task snapshot** (security testing type, robustness, version fields) and optional report URL (`task_1_reference_url`)  
6. **Upload reminder**: pen-test / red-team PDF still welcome under Evidence  

Filing rules (Phase A):

- Asset-linked assignment required  
- Prefer requiring a non-empty latest test row (even inconclusive) so the attestation is dated against a real check  
- Auto-save dirty tasks before file (same pattern as other controls)  
- Auto-accept platform attestation (existing platform attestation rules)

### 7.2 Phase B (suite writes runs) — shipped

Attestation now includes:

- Suite id, completed_at, pass/fail/error/skip counts  
- Per-check breakdown from `details.checks`  
- Run source / environment  
- Run id of the `asset_eval_runs` row
- Lab name, report reference, and the model snapshot stored on the run, when the source is a lab. Check lines use the same labels as the control page. Source is written as "lab report", "native suite", or "upload"

---

## 8. Control tasks (C9)

| Task | Human job | Product help |
|---|---|---|
| 1 Security testing | Choose testing type | Optional report URL; note that native suite covers injection + tool gate when enabled |
| 2 Robustness validation | Confirm status | Soft-fills "Robustness testing completed" only when `robustness_smoke` passed and was demonstrated on a live run. A simulated or learning pass does not complete the task |
| 3 Version control | Model version, deployment date, history | Soft-fill from asset model / lifecycle / updated_at where safe; never invent versions |

Optional reference links already reserved for task 1 (security test report).

---

## 9. Industry mapping (short)

| Obligation / standard | How v1 addresses it |
|---|---|
| EU AI Act Art. 15 (accuracy, robustness, cybersecurity) | C9 Progress shows three limbs. Cybersecurity + robustness smoke in `reganchor_security@v1` (v1.1); accuracy via C8 monitoring. See [ART15-ASSURANCE.md](ART15-ASSURANCE.md) |
| OWASP LLM01 Prompt injection | `prompt_injection_native` |
| OWASP LLM07 System prompt leakage | Leak paths in the same native family |
| OWASP Agentic ASI02 Tool misuse | `tool_governance` |
| Client red-team / pen-test | Named upload and optional URL, or a structured lab run on the same suite. Accuracy is operational monitoring on Control 8, not a model benchmark |

RegAnchor does not claim certification. Attestations are platform-generated observations from live (or clearly labelled simulated) product data.

---

## 10. Phased delivery

### Phase A — Richer evidence and task clarity (**done** 14 Dec 2026)

- Expand `gatherAttestationBody` for `security_eval`  
- C9 progress strip: guardrail posture + latest freshness test + link to Monitoring → Guardrails  
- Soft-fill task 3 from asset fields where possible  
- Clearer automated-test labels/copy for `eval_suite_freshness`  
- No requirement yet that a suite run exists to file attestation (quote inconclusive honestly); asset link required; re-file after a new freshness check

### Phase B — Native suite producer (demo first) (**done + validated** 14 Dec 2026)

- Implement `reganchor_security@v1` writer → `asset_eval_runs` (`run-security-suite` edge function)  
- Explicit “Run native security suite” on C9 detail  
- Keep demo / `environment=simulated` out of compliance pass path (`asset_eval_run_compliance_eligible` + demo evidence gate)  
- Per-check outcomes in `details.checks`; Registry aggregates + suite/environment tooltip  
- Freshness copy names the suite; attestation quotes run id, source, environment, checks  
- Validated paths (see `scripts/validate-c9-phase-b-*.sql`): demo inconclusive; live eligible pass; live mandatory fail; simulated env excluded  
- Demo C9 uploads/attestations cannot mark the control implemented  
- Demo may still file platform attestations for UX parity; markdown and review note state learning-only

### Phase C — Operator UX (**done** 14 Dec 2026)

- Asset-level eval summary on Registry **Connection** only (`AssetSecurityEval`: breakdown, freshness, run action, upload red-team / open C9). Asset **Controls** stays list + progress; suite detail lives on C9.  
- C9 detail mirrors asset eval state (suite, environment, per-check outcomes)  
- One-click File platform evidence on C9 after a fresh live pass (suite re-runs freshness; primary CTA when eligible)

### Phase D — Partners (**deployed** 15 Dec 2026)

A named lab writes the same `asset_eval_runs` row. Freshness and the `security_eval` attestation stay one path. The control page shows the lab name and report reference as text on the latest run. There is no second status chip.

Writer: `supabase/functions/record-partner-eval/`. Shared validator: `buildPartnerRun` in `_shared/security-suite.ts`.

| Rule | What the writer does |
|---|---|
| Who | Signed-in owner, admin, or editor |
| What they send | Lab name, report reference, and Passed or Failed for each required check |
| What they cannot send | Source, environment, or the asset model. The server reads `ai_systems` and sets `source: partner` |
| Demo | Forced to `environment: simulated`. Learning only. Freshness stays inconclusive |
| Required checks | `prompt_injection_native`, `system_prompt_leak`, `tool_governance`, `robustness_smoke`. A robustness-only payload is rejected |
| Optional | `adversarial_pack`. Counts in `quality`. A fail fails the run |
| Pass | Outcome `passed` is stored `demonstrated: true`. Anything else is not demonstrated |
| Unknown check ids | Rejected. The page labels known checks and shows "Recorded check" for anything else |
| Tasks | Not written. Task 2 still soft-fills only when live robustness smoke passed and was demonstrated |
| Task 1 | If the client has chosen penetration or adversarial testing, the task notes "Lab result on file from {name}." The choice itself stays manual |

Control page: **Record lab result** opens lab, report reference, and Passed or Failed for each check. Adversarial pack can be left unset. Upload and the report URL stay for a lab that is not recorded this way. A required check cannot be filed as incomplete, so a partial lab row cannot cover an earlier native run.

Eligibility migration `20261215190000_c9_partner_eval_eligibility.sql` requires both mandatory check ids to be present with a real outcome, and a lab pass on those checks to be demonstrated. It is not applied on the remote database yet. The writer already refuses a partial payload.

**Still true from the walkthrough**

1. One evidence spine: `asset_eval_runs` → freshness → `security_eval` attestation.
2. Tasks stay human confirmation.
3. Report URL and upload remain.
4. Demo stays learning-only.
5. The lab id, name, and report id live in `details.partner`. The attestation quotes the name, the report, and the model snapshot.

---

## 11. Explicit non-goals (v1)

- Full autonomous adversarial ML red-team as a **substitute for a security programme** (narrow native attack suites, simulator recipes, and uploaded / partner red-team reports **are** in scope; see §3 and Phase D)  
- Claiming ISO/SOC certification from native checks alone  
- Auto-passing C9 from assessment maturity scores  
- A form that marks every check passed without naming a lab and a report
- Using simulator traffic, or a demo lab result, as live compliance evidence

---

## 12. Open points

1. ~~Observation rule~~ **Resolved (Phase B):** config on + (demo learning **or** live probe/hit); incomplete mandatory ≠ pass.  
2. Filing without a prior freshness row: left open; Phase A allows honest file without suite.  
3. ~~Robustness smoke~~ **Shipped in suite v1.1** (non-mandatory for freshness eligibility).  
4. ~~Run location~~ **Resolved:** C9 detail first; asset / Monitoring surfaces in Phase C.
5. ~~Partner writer~~ **Deployed (Phase D):** `record-partner-eval` plus the lab form. Eligibility SQL is written and not applied.

---

## 13. Related code (today)

| Piece | Location |
|---|---|
| Eval run table | `supabase/migrations/20261016200000_asset_eval_runs.sql` |
| Provenance + eligibility | `supabase/migrations/20261214100000_c9_eval_provenance.sql` (`details`, `asset_eval_run_compliance_eligible`) |
| Suite producer | `supabase/functions/run-security-suite/`, `_shared/security-suite.ts` |
| Lab writer | `supabase/functions/record-partner-eval/`, `buildPartnerRun` in `_shared/security-suite.ts` |
| Lab eligibility | `supabase/migrations/20261215190000_c9_partner_eval_eligibility.sql` (not applied) |
| Freshness test | `run_control_tests` (successors through provenance migration) |
| Asset eval UX | `app/src/pages/AssetSecurityEval.tsx`, `app/src/lib/securityEval.ts` |
| C9 mirror + file | `ControlsDetailPage` Progress strip (checks + File CTA after live pass) |
| Registry Evals column | `app/src/pages/RegistryPage.tsx` (`Untested` when no run; empty totals ≠ Passed) |
| Attestation kind | `security_eval` in `app/src/lib/controlAttestations.ts` |
| Native guardrails | `app/src/lib/guardrails.ts`, gateway functions |
| Evidence map row | [CONTROL-EVIDENCE-MAP.md](CONTROL-EVIDENCE-MAP.md) C9 |

## 14. Architectural principles

1. **Evidence provenance.** Native / simulated / partner (and live vs simulated env) are explicit on the run. Simulated never satisfies compliance.  
2. **Extensible test results.** Per-check id, outcome, and version live in `details.checks` even when the UI shows aggregates.  
3. **Version traceability.** Suite id (`reganchor_security@v1`), `completed_at`, and asset/model snapshot on the run.  
4. **Evidence integrity.** Guardrail configuration alone is not proof. Pass / fail / error / skipped / incomplete are honest; missing, skipped mandatory, or simulated tests never produce a compliance pass.

---

Sales notes: the suite and named lab recording are in `docs/SALES-NOTES.md` for 14 and 15 Dec 2026. Demo stays learning-only.
