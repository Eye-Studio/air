# Point-Pair Relief Source Candidate

Shared host successor: point-pair-relief-host-2026-10-31.md. The tools-only
description below records the original numeric milestone, not current absence
of the later explicit local host integration. Defaults remain unchanged.

## Material Delta

The previous single-point source rejects packet v4 and therefore requires a
full source-bank upgrade when the camera obtains its own detailed point grid.
Actual live acceptance measured516.9s for that upgrade. This candidate supports
BOTH v3 and v4 with parent-v1 in one source, so a future admitted host could
keep the same source across that transition. No such host integration exists yet.

This is NOT the closed v4 range-loop method: no stepping, root iterations,
tolerances, directional bounds, point composition or overlap arithmetic changes.
Canonical v4 has two explicit point paths, not an arbitrary N-point table loop.
Only four pinned functions change: header admission, constant parent version,
primary parent-height evaluation and removal of the parent-v2 normal stencil.
The camera POINT grid remains; only the separate parent-v2 camera ERP schema
is outside this candidate's declared domain. Fine602 remains supported.

Implementation: tools/candidates/point-pair-relief-source.mjs; strict source
pins and function ranges reject drift. It is tools-only, with no registration,
host capability, production default, native export or public deployment change.
Source/helper tests exercise valid/malformed v3/v4 packets, optional fine data,
padding and unchanged camera/actor/root functions. Independent coordinator run:
17focused tests PASS, including128 actual Naga modules for this candidate across
four transport families, dry/wet, clear/cloud and both directional policies
(plus128 existing single-point modules). Naga is not GPU numeric execution.

## Full Pipeline Creation

One new production Solar source derived from the archived03116 post-Lighting
capture, packet SHA a817897f0069b6094d21f8a22148e322a3cc0d8d02d25caf635a5865584e4d85.
Original87478B; candidate84511B, SHA
c3eec339dc050a25a11ed012c46c4b433fb25d431ccaf2c59d935caec8b6512b.
Actual RTX3060Ti/NVIDIA617.42/Vulkan creation PASS30997.528ms, no validation
errors, session7270 terminal exit0. Cache was uncontrolled: NOT a paired speedup
against historical97..115s, not total bank startup or a one-second compile.
The captured packet is v3, not an authentic v4 execution workload.

## Open Acceptance

Discriminating synthetic v3/v4 GPU field/trace/root/normal equality now passes
as described below; authentic full-detail source admission remains unimplemented.
Actual detailed fine-layer/camera generation, continuous flight, full scene,
HDR/history, performance, native and public acceptance remain OPEN.
Do not restart the completed pipeline probe unchanged.

## Hash-Bound Numeric Acceptance

tools/stage-point-pair-numeric.mjs builds constant16x8 parent100 with actor9x7
and unequal camera65x49 grids through the actual engine packet APIs. Samples
include cores, blend belts/moats, outside support, poles and longitude seams.
This is SYNTHETIC geometry, not an authentic game-camera capture or fine602
GPU acceptance. Header/fine602 source invariants have separate source tests.

tools/run-point-pair-numeric.mjs runs serially into a fresh random run directory,
requires both v4 camera-zero controls, checks source/buffer/fixture contracts and
hashes every input before/after each executor. The envelope binds each report
to its scenario, fixture, source and payload hashes. The first unbound diagnostic
was not retained as sufficient provenance; the new gate adds this missing
property, not a retry of the full Solar compile. Seventeen new tests PASS,
including mock-executor stale/missing report, mutation and hash-failure cases.
Actual exact-entry Naga validates both numeric kernels before dispatch.

Actual fresh Vulkan execution (8 dispatch fixtures), all reports PASS/errors0:

| Scenario | Positions | Exact32-bit words | Camera-zero changed fields |
| --- | ---: | ---: | ---: |
| v3 actor |116|1856|not applicable|
| v4 overlapping |197|3152|68|
| v4 separated |197|3152|25|

All510 inputs/8160 words agree exactly, including field, trace, normal, root
and producer/header/index markers. Positive roots and unit normals are required
in both real arms. Controls must change field output, but do not require positive
roots after deliberately changing terrain. Timing values in these reports are
pipeline creation, not GPU dispatch cost/FPS. No new whole-frame cost result.

## Tools-Only V4 Actor Coordinate Reuse (2026-12-05)

`tools/candidates/point-pair-actor-coordinate-reuse.mjs` is an exact OFF candidate
layered on the admitted point-pair relief source above. It changes only
`globalReliefTraceSample` plus guarded helpers derived from pinned
`globalReliefPointTraceDistance` and `globalReliefPointLocalTrace`. For packet
v4, when the actor broad phase is inside support it hoists one actor
`PointHeightFrame` and `pointHeightCoordinate`, reusing them only in the reachable
narrow branch where the actor point window is in support and the camera point
window is outside (`distance <= 1.0 && cameraDistance > 1.0`). That removes one
redundant frame/coordinate pair inside `globalReliefPointLocalTrace` for that
branch. Broad rejection, camera distance, moat/separation selection, parent
fallback, trace caps, the generic `localDescriptor` local trace, header policy
and v3 paths stay on canonical call sites; no parent elision or production
registration.

Numeric A/B reuses the hash-bound staging envelope: pass
`{ candidateMode: 'actor-coordinate-reuse' }` to `tools/stage-point-pair-numeric.mjs`
so both arms stay on admitted point-pair relief (`original` = unoptimized
point-pair, `candidate` = actor-coordinate reuse). Buffer inputs and
`run-point-pair-numeric.mjs` contracts stay unchanged. Default staging remains
`relief-source` (generic source vs point-pair). `tools/run-point-pair-dawn-numeric.mjs`
can run the same fixtures through the local Dawn `webgpu` package when present.
Focused tests:
`tests/point-pair-actor-coordinate-reuse.test.mjs`,
`tests/point-pair-numeric-fixture.test.mjs` (optional mode). Trace fusion declares
`var distance: f32` at trace scope (no upfront `globalReliefPointTraceDistance(d,
pos)` before v4). Packet v4 assigns exactly one actor path per branch:
`actorBroad > 1.0`, hoisted frame/coordinate + `pointPairActorTraceDistance`, or
NaN-preserving `else` canonical trace distance; packet v3 assigns distance in the
`if (globalRelief[0] == 4.0)` else branch. Structural tests pin two guarded
`globalReliefPointTraceDistance(d, pos)` call sites only (v3 else + NaN fallback).
Staging records `nagaOutput` per arm when `AIR_WGSL_VALIDATOR` is set.
`tools/bench-point-pair-dawn.mjs` is an optional same-device warm A/B/A timestamp
witness on one staged v4 fixture (max120 measured samples); not compile/wall or
game FPS.

Actual bounded acceptance2026-12-05 (artifacts under
`D:/AirV4NumericQA/.air-agents/v4-coordinate-cost/`): Naga PASS both arms;
Dawn hash-bound readback PASS all510 words across v3/v4 synthetic scenarios;
GPU timestamps available on RTX-class D3D12 (80+40 measured dispatches,
median/p95 reported in `bench-report.json`). Timestamp medians did not show B below
A on the fixed fixture at available resolution — numeric equality is the proven
gate; coarse timestamps are a witness only. Production registration and authentic
flight/frame performance remain OPEN.

Retained artifacts: docs/evidence/point-pair-relief-2026-10-31 contains raw
8reports, hash-bound envelope, fixture receipt and Solar stage/compile records.
Reproduce numeric staging with AIR_WGSL_VALIDATOR, then run the bounded runner
with the absolute native gpu-buffer-fixture executable. No browser/window/server
was started by this trial. Do not repeat these completed gates unchanged.

Full Node suite after integration:2721tests/2720PASS/0fail/one pre-existing
opt-in GPU skip,84.27s. This does not substitute for the actual numeric dispatch
above. Raw evidence bytes are protected from Git line-ending conversion.
