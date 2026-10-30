# Point Core Short Circuit Candidate

Private tools-only candidate, NOT accepted or deployed. Actual traversal
attribution is in specular-traversal-diagnostics-2026-10-30.md.
Source scope: isolated branch codex/specular-field-cost-20261030, not a
production/main shader modification.

`tools/candidates/point-core-short-circuit.mjs` derives only SpecularExpand's
canonical globalReliefField. Actor point sampling occurs once. Exact weight1
in admitted v3/v4 packets returns radial altitude minus point height, avoiding
unused parent/lat-lon work. A weight1 actor sample is inside its footprint;
the v4 camera additive mask is therefore zero. Blend/outside/v1/v2 retain the
original expressions, all other graph files and the manifest/ABI stay identical.
No sample, root budget, geometric bound, tolerance or quality option changes.

Six CPU/source tests pass, including actual Naga. They cover protected camera
overlap, seams, query counts and drift. They also expose signed-zero and modeled
f32 mix-endpoint cancellation differences: mathematical support does NOT prove
universal GPU bit equality. Actual GPU field/root/image and cost gates remain.
Combined private source suite:2478PASS/0FAIL/1skip,2479total,59.402s with Naga.

The reusable loopback comparison host displays selected AND last-assembled
arms, enforces the allowed stage-change set/manifest identity, preserves fixed
QA before a real scene restart, and allows arm changes only in the menu. Four
host tests pass. Hashed staged modules prevent importing stale candidate code.

Reproduce: node tools/stage-transport-comparison-qa.mjs point-core with the
existing served dist directory. Open /ground/transport-comparison-runtime.html?
qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuStagePerf=specular&gpuBurst=1&gpuBurstStart=manual&arm=candidate.
Wait required-ready; save each frozen240frame report/settings/image/errors.
Use the menu to select reference then candidate again; confirm actual assembled
arm, fixed view and the same device with increasing lease ids before comparing.

## Actual GPU Gate: Rejected

Completed candidate/reference/candidate on the same document and device1,
leases1/2/3, fixed daylight/date/camera (348.3m,17mm). Each arm submitted240
bounded GPU frames and retained120 timestamp samples, without query truncation.
These are GPU costs, NOT foreground/browser FPS.

| Arm | Whole GPU median ms | SpecularExpand median ms |
| --- | ---: | ---: |
| Candidate | 68.681728 | 19.365888 |
| Reference | 66.125824 | 18.776064 |
| Candidate reverse | 68.190208 | 19.202048 |

No useful win. Candidate NOT ACCEPTED; do not repeat unchanged or promote the
shortcut into ordinary shaders. Reference reuse recorded18cache hits,20entries
and zero pending pipelines before lease3. Both1577x1119 JPEGs agree exactly in
unobstructed ROI(0,180,840,800):2,016,000 RGB components, zero differences.
This display comparison is not a universal HDR/root-equivalence certificate.
All three console error captures are empty. A single in-burst clock observation
was P0/1905MHz/7001MHz/68%GPU/78.57W, not a locked-clock guarantee.

Evidence: docs/evidence/planet-regression-isolation-2026-10-30/point-core-v1-
{candidate,reference,reverse}-report.json, corresponding.jpg and-errors.json,
and point-core-v1-session-log.json in the coordinator workspace. The QA overlay
also leaves duplicate precision links after reentry; this is an observed QA
lifecycle issue, not an ordinary game performance attribution. Current tab is
back in the menu with no scene rendering. Public runtime remains bc7877c9.
Full terrain quality, NVIDIA performance and platform parity remain open.
