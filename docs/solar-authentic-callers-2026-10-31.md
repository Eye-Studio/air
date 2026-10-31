# Authentic Solar Body-Query Callers

## Delta From Earlier Trials

The old Sun-at-reflected-origins workload was counterfactual. This experiment
uses the verified03116 post-Lighting frame48/tile5 packet. Shaded gravity leaves
produce Solar attenuation queries from `leaf.ro + leaf.rd * hit.t`, with the
original radial2m optical-depth bias and Sun direction. Sky leaves instead use
the original biased CAMERA origin and actual reflected direction. Those are
different production call sites; never substitute one origin for the other.

`tools/candidates/solar-surface-relief-replay.mjs` checks the captured caller
bodies, clear-cloud stub, scalar field/solver, diffuse incidence and bias. It
snapshots metadata and all consumed bytes BEFORE awaiting selector loading.
Only two named/pinned comparison transforms are accepted; caller/field/solver
bodies are rechecked afterward except intentionally changed TraceSample bounds.
Independent review found the original snapshot and generic-transform gaps;
coordinator repaired both with mutation-during-await/unsupported-transform tests.
Rereview found no remaining concrete issue in those fixes.

This executes only the global-relief COMPONENT originally called before explicit
terrain masking/nearest ownership. It is NOT complete body visibility, optical
depth integration, sky radiance, whole Solar transport, native game parity or FPS.
One captured tile does not establish a full-frame distribution.

## Native Headless Validation

`native/src/bin/gpu-buffer-fixture.rs` executes bounded buffer-only WGSL through
wgpu24/Vulkan without a window/browser/GUI control. It uses strict fixtures,
same-directory input files, bounded storage/dispatch, independent output/readback
poison, completion markers, collected validation scopes and owned-resource cleanup.
The first real run exposed a harness double-unmap validation error; coordinator
added mapped-state tracking. That failed report is retained separately and is
NOT accepted GPU evidence. Subsequent clean runs are described below.

Positive four-record control PASS. An omitted producer with a statically active
binding retained all0xa5a5a5a5 words and FAILED completion at record0 as intended.
Actual-query omission control completed3418rows/errors[] but emitted0queries
versus48378baseline, independently detecting the missing body work. Markers alone
are not proof the query was evaluated.

## Executed Caller Results

Actual NVIDIA GeForce RTX3060Ti, Vulkan, NVIDIA617.42. All accepted rows have
completion markers/errors[]. Six focused caller tests pass with actual Naga for
six baseline/parent/composed x surface/sky kernels. These are execution/count
checks; compilation wall time is NOT GPU execution time.

| Caller / Variant | Rows | Field Queries | Median / p95 / Maximum | Root-Bit Differences |
| --- | --- | --- | --- | --- |
| Gravity surface Sun, original |3418|48378|14/15/25|0|
| Gravity surface Sun, all-direction parent |3418|48378|14/15/25|0|
| Gravity surface Sun, composed blend+parent |3418|48378|14/15/25|0|
| Sky camera/body clipping, original |913|45891|19/162/1025|0|
| Sky camera/body clipping, all-direction parent |913|35653|19/132/488|0|
| Sky camera/body clipping, composed blend+parent |913|35366|19/132/488|0|

All roots in this tile's selected components are misses.1025field evaluations
can include the solver's initial evaluation plus its1024step cap; this is NOT
proof of an infinite loop or of correct horizon visibility in every view.

Surface-only directional admission is CLOSED/no integration: it changes no query
count and adds code. Sky count reduction22.31..22.94% is a positive cheap gate,
NOT an established timing win. It differs from the closed primary-centre grid
and counterfactual Sun proxy; actual secondary sky caller directions are used.

## Matched Component Cost And Scoped Implementation

`tools/stage-solar-root-pair.mjs` checks exact identical raw buffers/ABI and strips
the diagnostic counter from BOTH original/candidate shaders. The native executor
now supports matched same-device AB/BA timestamp batches. The actual913-ray
pair PASS/errors[], all3652uninstrumented output words equal, four warmup plus
16retained alternating batches, eight dispatches per arm/pass. Native timestamp
period1ns: original2.965024ms versus composed2.171288ms per dispatch,26.77% lower.
Clocks were not locked; raw paired values/order are retained. This is NOT a
whole-frame speedup or a native game FPS result. An omitted comparison writer
retains independent poison, fails completion at arm1/record0 and skips timing.

`tools/candidates/solar-sky-body-directional.mjs` derives and namespaces six
geometry helpers and redirects ONLY getSkyColorInternal's initial body-clipping
call. Original field, solver, Sun/OD/surface routines remain byte-identical.
The cloned full body helper retains explicit terrain masking and nearest-owner
selection, rather than substituting a bare global root for the complete scene.
Four focused tests cover projection/drift/profile guards and real Naga dry Solar
with line lights off/on. Combined affected suite39PASS/0skip, not a full suite.
No ordinary source/default/host registration changed.

Full actual Vulkan pipeline creation also PASS for both exact captured87,478B
Solar source and derived108,255B source. One cache-uncontrolled observation:
original115015.595ms, derived126860.726ms. This does NOT improve startup and is
not a Chrome/DX12/Metal compiler benchmark. Do not repeat this unchanged pair.
Observed command/values and exact sources are preserved with evidence.

Keep this implementation TOOLS ONLY. Component GPU cost is positive; browser Solar
compilation, whole-frame cost, moving/sky/horizon HDR, native host and production
promotion remain open. Do not enable or deploy a candidate from counts alone.

Evidence is in docs/evidence/planet-regression-isolation-2026-10-30:
solar-surface-relief-*/solar-sky-body-* report/receipt JSON, both aggregate analysis
files, buffer-fixture control reports, solar-root-first-harness-cleanup-failure.json
and solar-sky-full-pipelines.json. Reproduce from the compressed original Solar
leaf packet using the tracked staging tools. Browser remained unattached after
the earlier download; no UI/security bypass or browser restart was used here.
