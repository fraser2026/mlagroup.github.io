# Control evidence map (C1–C12)

How RegAnchor reaches **strong obligation fit** for each spine control: live proof, dated attestations, structured asset fields, and named upload slots only where the product cannot generate the artefact.

Companion to [PLATFORM-ALIGNMENT-PLAN.md](PLATFORM-ALIGNMENT-PLAN.md) phase 5.

## Definition of strong fit

A control is **strong** when every item in its owned requirements’ `evidence_expected` is covered by:

1. **Live proof** (automated test / guardrail / monitoring), or
2. **A dated platform artefact** (File platform evidence attestation, dossier section, pause log, incident), or
3. **A required structured field or named upload slot** on the asset/org

## Art. 26 slice ownership

Art. 26 is not owned by a single control. Strong fit is judged per slice:

| Slice | Owner control | Platform proof |
|---|---|---|
| Register / inventory | C2 | Inventory test + inventory attestation |
| Art. 26(1) IFU / purpose | C3 | `provider_ifu`, `intended_purpose` on asset + vendor upload slot |
| Art. 26(2) oversight | C5 | Compliance owner + pause log attestation + tool-gate test |
| Art. 26(5) monitor | C8 | Monitoring test + monitoring attestation |
| Art. 26(5) serious incident | C10 | `governance_incidents` + incident attestation (primary map) |
| Art. 26(6) logs | C12 | Retention statement attestation + audit export |
| Art. 26(9) DPIA use | C7 | `dpia_dated_at` + DPIA upload + data-protection attestation |
| Art. 26(11) inform persons | C6 | `user_disclosure` on asset |

## Automation classes

| Class | Meaning |
|---|---|
| **1 Live proof** | Automated test can satisfy the evidence gate |
| **2 Exportable** | File platform evidence / dossier |
| **3 Structured** | Asset or org field |
| **4 Named upload** | External document slot |

## Strong fit criteria by control

| Control | Owns | Strong when | File platform evidence kind |
|---|---|---|---|
| C1 | Art. 17 QMS | Published Policy linked + policy attestation; board approval upload if required | `policy_link` |
| C2 | Art. 26 register | Passing inventory test + inventory attestation | `inventory` |
| C3 | Art. 26(1) | Vendor pack from `provider_catalog.governance_pack` (every registration slug); contracts confirmed or N/A for in-house before platform attestation; optional MSA/DPA upload | `vendor_governance` |
| C4 | Art. 9 + Art. 27 | Classification/assessment attestation + FRIA dates when Annex III 5(b)/5(c); optional FRIA/upload | `risk_classification` |
| C5 | Art. 14 / 26(2) | Overseer from Registry owners; Pause agent override; `oversight_log` attestation; Approved tools and action gate test | `oversight_log` |
| C6 | Art. 13 / 50 / 26(11) | `user_disclosure` / `labelling_notes` on Obligation records; platform attestation; optional links to live disclosure / appeal pages; assessment q3 is context only | `transparency_disclosure` |
| C7 | Art. 10 + UK GDPR 5/35 | DLP test + data-protection attestation; DPIA dated; bias upload slot | `data_protection` |
| C8 | Art. 15 monitor + 26(5) operate | Monitoring test + monitoring attestation | `monitoring` |
| C9 | Art. 15 testing (cyber + robustness) | Fresh compliance-eligible `reganchor_security@v1` run (cyber mandatory; robustness smoke in v1.1) + `eval_suite_freshness` pass + `security_eval` attestation. A named lab records the same run through `record-partner-eval`. Accuracy limb points to C8. Simulated, missing mandatory, or undemonstrated lab passes never count. Optional red-team upload. See [C9-SECURITY-EVAL-V1.md](C9-SECURITY-EVAL-V1.md), [ART15-ASSURANCE.md](ART15-ASSURANCE.md) | `security_eval` |
| C10 | Art. 26(5) incident | Primary map Art. 26(5); open incident from gateway; incident attestation | `incident_record` |
| C11 | Art. 11 Annex IV | Asset technical record that names what is on file and what is not held. Article 17 stays on C1. Dossier checklist points at the holding control. | `dossier_link` |
| C12 | Art. 12 + 26(6) | Request-log attestation stating retention against six months, content capture, and what is not held. Log review stays an upload. | `audit_export` |

## Growth rule

Keep these **12 spine controls** until all rate strong in a re-run of the obligation-fit review. Mint control 13+ only when Control Centre Requirements show a gap C1–C12 cannot absorb.

## Catalogue evidence_types (obligation-shaped)

Updated in migration `20261213020000_strong_fit_c1_c12.sql`. Control detail leads with monitoring for automated controls and lists these as residual named slots.

## Phase delivery

| Workstream | Status |
|---|---|
| W1 Catalogue remap + map | Done (C10 → Art. 26(5); Art. 26 slices; evidence_types) |
| W2 File platform evidence | Done (Control detail button + `controlAttestations.ts`) |
| W3 Obligation fields | Done (`ai_systems` columns + Registry Obligation records) |
| W4 Incidents | Done (`governance_incidents` + Open incident from gateway on C10) |
| W5 Policy + dossier | Done (C1 policy attestation; dossier Annex IV checklist §9a) |

## Explicit non-goals

- Inventing bias studies, board minutes, or vendor contracts from gateway traffic
- Claiming full Art. 26 on C2 alone
- Expanding to a Vanta-scale control library before these twelve are strong
