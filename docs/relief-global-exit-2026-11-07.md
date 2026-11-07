# Whole-Segment Global Exclusion: Cost Rejected

## Method And Invariants

`tools/relief-global-exit-capture.mjs` derives an offline candidate from exact
post-wrap capture `b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d`.
It adds ONE pre-loop miss check to Expand, Lighting and Solar. No resources,
query schedule, field formula, source packet, step budget or tolerance changes.
Removing the inserted text restores every original stage and payload exactly.
This is not registered in the ordinary renderer or native shader generation.

For v3/v4, a positive full-field exclusion ball is tested against the complete
remaining shell interval. The bound is existing header `[6]`, NOT the cheaper
local parent bound. The maximum endpoint hit tolerance and a 1.00001 distance
guard are included. A cheap preliminary `trace.x` check is followed by literal
`globalReliefField` evaluation: broad root-support exclusion does not establish
literal equality between a parent-only trace value and the composed field.
Initial hits and failed checks retain their original traversal source.

The producer intends `[6]` to bound parent/point/blend and v4 camera/moat slopes.
This is NOT a portable rounded-WGSL error certificate. Retained initial parent
fields qualify the preliminary test for both long rays; this alone is not proof
that the second full-field test executes or admits them on GPU. Exact image
identity is evidence for this v3 frame, not a universal root/v4 proof.

## Actual GPU Outcome

RTX 3060 Ti, Vulkan, existing replay binary `1fbfebb7...`, original 788x559,
five stages/twelve tiles. Candidate capture SHA:
`5b7e37c4840540bb673f33a172660204f74c77e9ddd14ef7148528daaba792a4`.
All four children used hidden owned 6GiB jobs, 120s wall/256MiB output limits,
4GiB free-memory floor; no clock/security/counter changes, no cleanup failures.
Cold candidate child28856 completed in96.883s; Solar compilation66.324s.

After compilation, sequential same-binary A/B/A children5080/4380/22920 each
restore all inputs and produce eight outputs. Exclude first repeat consistently;
keep it in evidence. These are grouped Specular GPU intervals, NOT frame FPS.

| Arm | Median GPU ms, repeats1..7 |
| --- | ---: |
| Original before | 19.546816 |
| Candidate | 20.264608 |
| Original after | 19.654816 |

Reference median drift0.551%; candidate/reference-mean ratio1.033866:
**3.39% slower**, not the required >=5% improvement. No acceptance or deployment.
Solar tile4 median drops2.027520 to0.502784ms, but tile5 rises1.343488 to1.998848
and tile6 rises2.051072 to2.335744ms. Local improvement is not whole-cost success
and does not by itself identify register pressure, divergence or admission count.

All32 outputs have the unchanged native SHA
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite words and the old460 browser halfword differences/max0.087890625.
All strict replay children still exit1. This old mismatch is NOT waived.

## Evidence And Next Decision

Lossless logs/owner receipts, one deduplicated native image and exact report
live in `docs/evidence/relief-global-exit-20261107/` with raw-byte manifest hashes.
Seven focused tests check source/payload reversibility, full-field/tolerance
controls, all three modules through Naga, retained timings/ticks and strict
failure. Independent read-only review identified the parent/tolerance hazards;
the candidate addresses them but still has no portable rounding certificate.

```text
node --test tests/relief-global-exit-capture.test.mjs tests/relief-global-exit-evidence.test.mjs
node tools/relief-global-exit-capture.mjs .air-agents/relief-wrap-217-20261106.airspc FRESH.airspc
```

Close this universal pre-loop implementation: do not repeat unchanged or sweep
margins/thresholds, remove the full-field confirmation, cut detail or deploy it.
The measured tradeoff changes the next action: inspect the instruction/resource
cost of adding complete relief evaluation to every eligible root, rather than
derive another expensive coordinate/domain exclusion or equate fewer loops with
speed. A narrower caller-owned architecture would need independent evidence
before a new candidate. Production FPS and the original full goal remain open.
