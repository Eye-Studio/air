# Primary Camera Relief Cost Gate

## Decision
Do not promote the all-direction parent bound to primary rendering from this
result. It reduced field queries but did NOT reduce isolated GPU time. This is
a new camera-ray workload gate, not a repeat of reflected rays or the Sun proxy.
The published runtime remains 3ff2ca6d; no renderer default changed.

## Method
Research snapshot `menu-route-96812632` contains
`tools/candidates/primary-relief-replay.mjs` and its focused tests. The tool
reconstructs 128x96 stratified integer pixels across the authentic 788x559 view
using captured `proScreenUv`, coverage offsets and `proCameraRay`, lens zero.
Uniform and relief bytes come from the existing authenticated AIRRAY workload
SHA256 be166a56f1b46fa4d003b3f6104922f18708de519b42d69f59fc8885a7fbaf48.
Both branches preserve the canonical distance solver, field and sample counter.
The candidate uses the existing all-rays-padded-v1 parent helper.

These are RECONSTRUCTED primary centre rays, NOT logged primary execution.
Nearest-object masking, full scene transport, normals and primary lens samples
are excluded. The result does not measure game FPS or whole-frame cost.
Input buffers encode pixel coordinates, not ray origins/directions; the page
removes those misleading tail labels in this mode.

## Executed Evidence
Existing Chrome tab 1570325110, actual RTX3060Ti, all 12288 roots bit-identical,
errors empty. Reference391164 field queries, candidate320824 (17.98% fewer).
Paired alternating-order timestamp gate: 4 warmup +16 measured trials, eight
dispatches per arm/trial; reference3.665920ms, candidate3.670016ms. No useful
isolated speedup is established. Resources/device are destroyed at terminal.

22 focused Node tests pass, zero fail/skip, including actual Naga checks in
the existing reflected/Sun suite. The primary WGSL was actually compiled and
executed in Chrome, not inferred from assembly or Node success.

Raw evidence under `docs/evidence/planet-regression-isolation-2026-10-30/`:
`primary-parent-all-rays-report.json`, `primary-parent-all-rays-rows.json`,
`primary-parent-all-rays.jpg`. The served content-addressed shader and input
hashes are recorded in the report. Stager:
`node tools/stage-primary-relief-replay.mjs <capture.airray.gz> <existing-dist>`.
It never starts a server or browser and does not replace ordinary game assets.

## Remaining Work
No unchanged production integration or full-scene A/B follows this failed cost
gate. Actual ordinary published Earth image/pass timing is a separate open
acceptance task. Dense aerial admission remains unaccepted: adding a GPU
classifier is not automatically a win when the old space producer costs0.066ms.
