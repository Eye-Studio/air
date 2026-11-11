# Exact-Zero Camera Query Qualification

## Frozen Inclusive Protocol

Declared before the inclusive GPU run. Candidate checkout:
`.air-agents/sky-zero-release-20261111`, based on selected c458166de.
It does not contain the separate mobile commit355e83811 now at research HEAD.
Only the exact-zero disk/glare camera extinction query is skipped; spatial
atmosphere scattering remains unchanged. No added GPU pass or resource.

The first short capture at
`.air-agents/rocket-sky-zero-fullframe-rhi-gpu-20261111` failed three P95 gates.
It remains failed; the following protocol is additional evidence, not a waiver
or proof that those failures were noise.

For each of12 frozen physical states, run ABBAAB (canonical, candidate,
candidate, canonical, canonical, candidate),40 frames per cohort:8 warm and32
steady. Retain all timings. Statistics use sorted element ceil(q*N)-1, including
the lower central element for an even-count median, exactly as summarizeMs.
Candidate/canonical ratios must not exceed1.05 for steady median/P95,
all-frame median/P95, and maximum over the24 warm frames per role. Each adjacent
pair (0,1),(3,2),(4,5) must pass the same median ratio. Within each role, the
largest/smallest steady cohort median must be<=1.05; otherwise measurement is
not comparable and cannot qualify the candidate. Three cohorts are not96
independent experimental units; no population-confidence claim is made.

Readbacks occur outside measured cohorts. All six final cohort HDR/RGBA frames
must match. A separate untimed four-frame replay per cohort captures the first
frame after switching, with the same four-phase position across roles. These
first frames are compared with each other, not with final frames. This does not
prove cold-start or all-frame image equivalence. Exact source transformation,
physical inputs, shader diagnostics, resource churn, and complete timing counts
are independently checked. Failed quality, cost, or comparability gates remain
failures. Do not retune frame counts or retry unchanged to obtain acceptance.

## Preflight

Eight focused verifier/mock tests passed before this run. The clean candidate
full suite previously passed3653 total/3571 pass/82 skip/0 fail; no persistent
full-suite log was retained. Assembly had passed. These are not GPU or browser
performance acceptance. Ordinary browser, native/mobile GPU and startup remain
open. No user Chrome tab is modified by the isolated Node WebGPU capture.
