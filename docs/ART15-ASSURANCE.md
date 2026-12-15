# Article 15 assurance path (RegAnchor)

How RegAnchor turns **EU AI Act Art. 15** (accuracy, robustness, cybersecurity) into a reachable, auditor-usable path for organisations that deploy AI agents through the gateway — without claiming to replace a full provider high-risk conformity assessment.

Companion to [C9-SECURITY-EVAL-V1.md](C9-SECURITY-EVAL-V1.md) and [CONTROL-EVIDENCE-MAP.md](CONTROL-EVIDENCE-MAP.md).

Status: **Phase C and Phase D deployed** (15 Dec 2026). Cybersecurity native path shipped; robustness smoke in suite (v1.1); accuracy via C8 monitoring. A named lab records the same run through `record-partner-eval`.

---

## 1. What Art. 15 asks (plain)

| Limb | Core ask (Art. 15) | RegAnchor home |
|---|---|---|
| **Accuracy** | Appropriate accuracy; metrics declared in instructions for use; consistent over lifecycle | **C8** Model monitoring + IFU / obligation fields on the asset; not invented by the C9 attack suite |
| **Robustness** | Resilient to errors, faults, inconsistencies; technical and organisational measures; fail-safes / redundancy where appropriate | **C9** native `robustness_smoke` + Pause / rate / model controls as organisational measures; deeper packs via partner/upload |
| **Cybersecurity** | Resilient to unauthorised alteration; AI-specific attacks (poisoning, adversarial / evasion, confidentiality, model flaws) where appropriate | **C9** native injection, leak, tool-gate; training-time poisoning stays partner/upload |

RegAnchor’s commercial value is an **outcome path**: configure → demonstrate → attest → control status can move — not a dashboard that only confirms failure.

---

## 2. Deployer / agent reality

Many RegAnchor clients **deploy** agents on third-party models. They are not always the “provider” of a high-risk system under Art. 3, but they still need:

- Evidence that **AI-specific** runtime risks are tested and controlled on traffic they operate  
- A story an auditor can follow that maps to Art. 15 vocabulary  
- Honesty about what the gateway cannot see (training data poisoning, weight integrity)

Limits stay in product copy and sales notes. No certification claim from native checks alone.

---

## 3. Strong Art. 15 pack (target outcome)

| Limb | Reachable pass evidence |
|---|---|
| Cybersecurity | Live eligible `reganchor_security@v1` with mandatory injection + tool-gate demonstrated; freshness pass; `security_eval` attestation |
| Robustness | Same suite includes passed `robustness_smoke` (abnormal-input handling). Task 2 soft-fills only when that check passed and was demonstrated on a live run. Optional red-team upload, or a named lab run, for depth |
| Accuracy | C8 monitoring test / attestation + declared metrics or IFU on Obligation records where the asset requires it |

C9 Progress shows the three limbs so the client sees the Art. 15 shape in one place; accuracy deep-links to C8 / Monitoring rather than duplicating monitors inside C9.

---

## 4. Native vs partner (do not overbuild)

| In gateway / RegAnchor | Partner or client upload |
|---|---|
| Prompt injection / leak probes | Full adversarial ML red-team |
| Tool / agency misuse gate | Training-data or model poisoning studies |
| Abnormal-input robustness smoke | Formal accuracy benchmarks / metrology |
| Pause, rate limits, registered models as fail-safes | Provider-side model cards beyond IFU fields |

Partners write the same `asset_eval_runs` contract through `record-partner-eval` (`source = partner`, lab name and report id in `details.partner`). See Phase D in C9-SECURITY-EVAL-V1. The function is deployed. The eligibility migration is not applied.

---

## 5. Explicit non-claims

- Native suite ≠ full Art. 15 conformity for high-risk providers  
- Demo / simulated ≠ compliance evidence  
- Task dropdowns alone ≠ implemented  
- Accuracy is not “passed” by the security suite
