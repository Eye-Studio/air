# Directional Shadow Source Funnel Candidate

## Observed Cost

Actual local NVIDIA Chrome runs of ordinary b441 shaders completed. First solar
compile times: Glass103122ms, Specular102282ms; repeat: Glass111883ms,
Specular101341ms. Reload did not make these stages fast. ROOT raw logs are
`docs/evidence/planet-regression-isolation-2026-10-30/transport-workload-{first,second}-compile.json`.
The second export contains both sessions; do not sum all entries as one run.
Initial ready snapshots show costly Expand and solar/atmosphere groups, but the
1Hz browser cadence/low GPU clocks are NOT foreground FPS or matched A/B proof.

## Candidate And Invariants

The isolated source candidate funnels hard and sampled modes through one blocker
evaluation path. Hard uses exactly one original unnormalized
direction; soft retains ten disk directions and ordered visibility accumulation.
Bias arithmetic, receiver guards, box thresholds (>0 hard, >0.015 sampled),
sphere/body/character order, disabled-shadow guard and analytic tail are retained.
The analytic tail is byte-identical to the independent old literal in tests.
This removes a syntactic terrain-query duplicate; it is not a new pass and does
not prove that the backend will compile or run it faster.

`tools/candidates/directional-shadow-funnel.mjs` provides a strict tools-only
Specular solar transform of the currently served OLD source. All other files
and manifest identity remain unchanged. It rejects drift and double application.
`node tools/stage-transport-comparison-qa.mjs shadow-funnel <served-dist>` stages
the existing single-device comparison page. Use gpuBurst=1/manual controls for
bounded submitted-frame measurements, not a 1Hz HUD reading. No ordinary bundle
or public runtime was replaced. Capture/close the current workload page first.

## Evidence And Open Gates

Independent worker implemented source/tests; coordinator inspected and reran.
Control-flow projection compares query guards/order/thresholds against the old
literal; it models vector/geometry helpers and is NOT GPU arithmetic proof.
24 actual old/new Direct/Glass/Specular wet/dry clear/cloud Naga validations pass.
The transform has separate ABI/source-lock tests. GPU bit-equivalence, actual
solar pipeline compile cost, HDR/image comparison and whole-frame A/B remain
OPEN. Do not promote this candidate or claim an Earth FPS fix from source tests.

Separate actual-ray capture/replay progress and limitations are recorded in
`docs/transport-workload-capture-2026-10-30.md`. The full goal remains active.

## Executed GPU Diagnostic

Actual Chrome GPU arithmetic/control check:1584 cases, old/new visibility bits,
query counts and ordered argument checksums equal; invalid0/errors[]. Explicit
geometry stubs limit this evidence: NOT whole geometry or scene equivalence.
A deliberately broken candidate produced1584 differing cases, detected by the
harness, invalid0/errors[]. ROOT receipts: directional-shadow-funnel-{gpu,
control}.json and gpu.jpg under docs/evidence/planet-regression-isolation-2026-10-30/.

Initial full source run with candidate registered by default produced2644tests/
2635pass/8fail/1skip. All8 failures are pinned original source hashes. Do NOT
blindly update goldens. Keep the unaccepted funnel in the tools-only transform
and restore the ordinary generator until actual scene acceptance. Rerun suite.

Actual candidate comparison started in Chrome3/tab1570325110, same fixed Earth
view, Specular-only solar transform, gpuBurst=1/manual start. Old capture tab
1570324723 lost debugger attachment AFTER successful download; reset lost its
handle and stale lifecycle close could not run. No unrelated tabs touched.
Account for any surviving other scene during later timing; not isolated FPS.
Compilation/full-frame/image acceptance remains OPEN.

## Closed Scene Trial: No Win

This supersedes the pending comparison above. Same-document/device C/R/C,
240submitted frames per arm, final120 GPU timestamp samples, no query truncation:
whole GPU57.606144 /57.344000 /57.606144ms medians. Specular solar11.010048 /
10.944512 /11.075584ms; Expand18.251776 /18.350080 /18.350080ms. No useful gain.
Actual Specular solar compilation109824ms candidate versus96809ms reference;
source funnel did not solve compile cost either. Common passes reused0..1ms
pipeline-cache hits on scene reentry; C2 solar reused the cached candidate.

Display JPEG-decode ROI [0,180,850,740],629000pixels, all RGB values exact C1/R
and C2/R; errors[]. This is not raw-HDR or whole-image/geometry acceptance.
Measurements are bounded submitted GPU work, not foreground FPS/locked clocks;
other browser workload isolation was not established. Negative result gives
no reason for default promotion. CLOSED: do not rerun unchanged funnel scope.
Ordinary generator remains exact original, not the candidate, and no main
deployment occurred. Final full source suite2644total/2643PASS/0FAIL/1skip,
56.804s with actual rootnative Naga; original goldens unchanged.

ROOT raw receipts: directional-shadow-funnel-{c1,r,c2}-{burst,compile}.json,
matching screenshots, scene-errors.json and scene-summary.json, under the same
planet-regression-isolation evidence directory. Same QA tab is now in MENU;
no candidate compiler or benchmark remains live. Next useful work is the
authenticated real-ray field-query tail, not another source-only duplication
trial. Full original goal remains ACTIVE and unachieved.
