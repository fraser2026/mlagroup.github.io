# Diagnostic seed notes (engine coupling)

Extracted from `diagnostic.html` scoring engine v2.0.0. These are **not** part of the question seed; they must stay wired in the scoring layer.

## Required question keys (validation)

`next([...])` / `calcResults()` only require **single** picks stored in `S[qid]`. Multi `q1_2` is never validated.

| Section | Required keys | Source |
|---|---|---|
| s1 | `q1_1`, `q1_3`, `q1_4` | `next(...)` → screen-s2 (**omits `q1_2`**) |
| s2 | `q2_1` … `q2_6` | `next(...)` → screen-s3 |
| s3 | `q3_1` … `q3_4` | `next(...)` → screen-s4 |
| s4 | `q4_1` … `q4_4` | `next(...)` → screen-s5 |
| s5 | `q5_1` … `q5_5` | `next(...)` → screen-s6 |
| s6 | `q6_1` … `q6_5` | `next(...)` → screen-s7 |
| s7 | `q7_1` … `q7_5` | inline check in `calcResults()` (no `next`) |

## Raw section scores (numerator)

Only scored singles contribute. **`q1_2` contributes 0 to raw s1.**

```
s1 = q1_1 + q1_3 + q1_4
s2 = q2_1 + … + q2_6
s3 = q3_1 + … + q3_4
s4 = q4_1 + … + q4_4
s5 = q5_1 + … + q5_5
s6 = q6_1 + … + q6_5
s7 = q7_1 + … + q7_5
```

Base denominators (`sectionMaxBase`): s1=9, s2=18, s3=12, s4=12, s5=15, s6=15, s7=15.

## HIGH_RISK_ADDITIONS (`q1_2` multi values)

Selected `data-val` values (except `none`) **increase `adjustedMax` for other sections** (raise the denominator → lower section %). They do **not** add to raw scores.

| value | Max additions |
|---|---|
| `auto` | s4 +2 |
| `profile` | s6 +2 |
| `credit` | s4 +2, s6 +2 |
| `hr` | s4 +2 |
| `bio` | s4 +2, s5 +2 |
| `health` | s4 +2, s5 +2, s6 +2 |
| `none` | ignored (not pushed into `selectedCategories`) |

## PRIORITY_FLAG_RULES

Fire when the named single scores **exactly 0**:

| Flag id | Question | Severity |
|---|---|---|
| `pf_governance` | `q2_1 === 0` | critical |
| `pf_oversight` | `q4_1 === 0` | critical |
| `pf_dpia` | `q6_1 === 0` | critical |
| `pf_transparency` | `q6_2 === 0` | high |
| `pf_no_inventory` | `q1_1 === 0` | high |
| `pf_no_policy` | `q2_4 === 0` | high |

## Uncertainty options

`data-uncertainty="true"` (score 0) on:

- `q1_1` — Don't know
- `q1_3` — Unsure whether this is required…
- `q6_4` — Unsure whether the EU AI Act applies…

Band downgrade: ≥3 selected → +1 band worse; ≥5 → +2 bands worse (`RISK_BANDS` index increases toward critical).

## Other engine coupling

- **Section weights** (defaults, overridable via `diagnostic_section_weights`): s1 0.14, s2 0.20, s3 0.10, s4 0.16, s5 0.16, s6 0.18, s7 0.06.
- **Sector multiplier** from prescreen (`ps-sector`) applied after weighted sum; defaults in `SECTOR_MULTIPLIER`.
- **Regime flags** come from prescreen checkboxes (FCA / ICO / NHS / SRA), not from s1–s7.
- **Title mismatch**: rail short titles differ from `.section-title` (e.g. rail “Governance & Accountability” vs card “Governance, Leadership & Accountability”). Seed uses card `.section-title`.
- **Results `sectionNames`** in JS also use the shorter rail-style labels, not the card titles.
