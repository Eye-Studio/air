# Point-Pair Elision Full RHI Qualification

## Frozen Protocol

Use the selected delivered source checkout c458166de (runtime de51440cd), the
ordinary near-ground Rocket v4 actor/camera field and authored UI lighting.
No root, step cap, quality, water, geometry, lighting or metadata candidates may
overlap. Delivered atmosphere query budget1e-4 remains active in BOTH roles.
The prior 35.19% query-component gain is not a whole-frame acceptance result.

Observe actual original RHI compute pipelines, then compile elided alternatives
using the SAME explicit pipeline layouts and scene resources. No new frame passes
or textures. Swap all observed pinned point-pair fields by pipeline identity.
Keep baseline/candidate WGSL, diagnostics, hashes, compile API wall and actual
role usage. Full renderer and reflection base must be ready before measurement.

Three view directions (ground/horizon/sky), then Sun elevations10/0/-5degrees
across the same views:12states. Each uses ABBAAB,8warm+32measured frames/cohort,
plus a separate four-frame replay, imaging ONLY its first frame. Every final1024x640RGBA image
and actual512x320rgba16float atmosphere output must remain byte-exact across
roles/cohorts, including phase-matched first images/HDR.
This is not all-four-phase image coverage. Stored state camera/Sun inputs must
match the existing ordinary scene validator, and paired images must match those
ordinary state images. Per-cohort UBO uploads are not independently read back.

Use the existing schema3 complete-frame gate without relaxing it: median/P95
ratios<=1.05 in every state, all-frame/warm/pair and same-role comparability
checks included. Require at least10% whole-frame median gain for Sun0/horizon.
Individual pass times are diagnostics, not independent tiny-pass performance
acceptance. Check actual candidate use and no measured-frame allocations/uploads
of images. No unchanged retry or moving thresholds after seeing results.

One serialized owned GPU job; no user browser control or TLS/security changes.
The new tools-only flag does not register the candidate in the application.
Scope remains frozen RHI, not ordinary browser FPS, native/mobile rendering,
startup or completed ray visibility. Public delivery is a later selective step
only if all image/cost/source gates pass.

## Result

Actual owned run28308 (session27133) completed code0 in820.757seconds, without
deadline expiry or GPU diagnostics. Nine actual compute pipelines used identical
explicit layouts/resources and both roles. No application default was changed.

All144 final/first displayed RGBA captures and144 actual HDR captures are exact
across phase-matched roles/cohorts. Actual HDR is captured after rigid overlays;
it is not a private atmosphere-only snapshot. Only the first of four replay
frames is imaged. All12states improve steady median AND P95. Sun0/horizon whole
GPU median89.456640->41.353216ms (-53.77%), P95 95.682560->43.712512ms.
These are frozen512x320 offscreen render costs, not ordinary browser FPS.

Qualification nevertheless FAILS the unchanged schema3 gates:

| State | Failed gate | Observed |
| --- | --- | --- |
| sun-10-ground | Same-role median spread <=5% | Canonical6.63%; candidate0.86% |
| sun-0-ground | Warm maximum ratio <=1.05 | 1.11364:2.883584->3.211264ms |
| sun-0-sky | Same-role median spread <=5% | Canonical13.03%; candidate7.59% |

The warm excursion is cohort1/frame4, not first-use frame0: Specular1.114112ms
and unchanged output1.048576ms; atmosphere stays0.196608ms. No attribution to
shader compilation, clocks, browser contention or random noise is established.
Sun10ground variation concentrates in atmosphere; Sun0sky variation in Direct.
Horizon gains span atmosphere52.494->23.724ms, Direct28.901->13.304ms and
trace5.243->2.556ms. Per-pass values diagnose, not replace complete-frame gates.

Candidate remains OFF; no unchanged rerun, threshold relaxation or deployment.
Next inspect retained cohort/pass timelines before a causally changed experiment.
Original pipeline startup took about297seconds before candidate preparation;
sequential alternative compilation is not a matched cold-start comparison.
NVIDIA startup, ordinary Rocket3FPS, space stars and native/mobile remain OPEN.

## Reproduction

`node tools/point-pair-rhi-evidence.mjs .air-agents/point-pair-full-rhi-gpu-20261111`
revalidates source transforms, explicit layouts, actual use, ordinary camera/Sun
states, every displayed/rawHDR byte and the original cost gates. Exit1 is the
correct retained rejection, not a failed GPU execution.

Archive `docs/evidence/point-pair-full-rhi-20261111`:18357850bytes,
SHA256 `46843cac75579dec07e9dc19b91c10d33e482f7c222a73d6dfb55bea9fb7f6d9`.
All547artifacts retained as119unique blobs, including source snapshots, actual
terrain/mesh payloads, generatedWGSL, diagnostics, rawimages and timing reports.
`tools/archive-point-pair-rhi.mjs` independently replays the archive read-port
before writing. Focused15tests pass, including mutations of rawHDR/display,
state labels, source, execution counts, allocations and overlapping candidates.
Popper independently recomputed all three failed gates, then added the pure
`tools/point-pair-rhi-timeline.mjs` analyzer with5tests. It identifies exact warm
cohort1/frame4 and a1.6x unchanged-output excursion, retains all12state outcomes,
and counts optional exposure-meter samples only when actually recorded. No
zero-fill, gate substitution, shader edits or new GPU work. Next cause remains
unresolved: retained pass timestamps do not identify clock/other-process activity
or distinguish driver scheduling from execution interaction.
