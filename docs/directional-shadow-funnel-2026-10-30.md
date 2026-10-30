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
