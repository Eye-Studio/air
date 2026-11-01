# Exact Parent-Fine Source Capability

## Material Delta

Orbit camera streaming requests a real primary fine ERP window, even without
point data. The existing overview-v1 capability cannot consume that packet, so
ordinary publication upgrades to full. This candidate handles that actual
version1 plus one602-square window schema without suppressing terrain demand.
It is distinct from the closed source-header cache, v3/v4 pair and old overview
compile trials. No unchanged GPU experiment was repeated.

## Shared Implementation

`engine/terrain/parent-fine-capability.mjs::assertParentFineReliefPacket` admits
owned full-buffer logical Float32Array data with exact2:1 overview dimensions,
one appended602-square payload and canonical fine metadata. It rejects shared,
partial, padded, camera, point, disabled, nonfinite and out-of-envelope packets.
It does not certify a producer's slope bound or make mutable input immutable.

`shaders/webgpu/overview-relief-source.mjs` shares the pinned six-wrapper
transform between the old overview export and new
`specializeParentFineReliefSource`. The old overview output remains unchanged.
The new export keeps primary fine interpolation, blend, coarse seams/poles,
large-world radial math and fine-dependent normal spacing. It removes only
unreachable point/camera branches under the admitted schema. Original192-step
budget, overrelaxation, tolerances, retry ordering and bindings stay unchanged.
GPU HeaderOk allows physical allocation padding while CPU admission validates
the exact logical packet: these contracts are deliberately different.

There is NO manifest registration, source selector, browser/native RHI bank,
default or public activation yet. Unknown detail must still use full, not a
specialized shader silently rejecting a new packet.

## Verification

Worker implemented only admission/tests; coordinator implemented shared WGSL,
replay and integration checks. Independent review found no concrete semantic
bug and explicitly qualified the derived resource scope. Cursor's repeated
empty model timeout breaker remains active; no paid retry or claimed Cursor run.

Full suite:2973 tests,2946 passed,27 skipped,0 failures,59.253s. Separately an
explicit real Naga executable validated104 existing overview and104 new fine
transport modules across clear/cloud, dry/wet and directional modes:10 tests
passed, no skips. Normal/source restoration, unchanged helpers, solver tails,
strict drift and header padding are checked. Seven focused admission/replay
tests passed. Assembly passed; offline native check passed8.04s/52 existing
warnings. The native check does not execute this unregistered source capability.

## Actual Vulkan Numeric Gate

`tools/parent-fine-replay.mjs` derives parent-only resources from the retained
serial232 AIRSOL01 capture, not a new browser capture. It crops at the actor
descriptor, restores the stored parent bound, sets version1 and zero point
pointer. The retained min/max may still enclose point heights, conservatively;
this is not an exact reconstruction of an original fine-only producer packet.
Uniform/terrain and first direction bytes remain captured; other82 directions
are controlled sphere/jitter rays. The original recorded v3 scene is NOT the
scene tested by this derived v1 input.

Actual RTX3060Ti/Vulkan617.42, independent poisoned fixture outputs and83
completion markers per arm, errors0, all finite. Original/candidate body words
match exactly for all83 rays, including31 hits.22 atmosphere RGB words differ,
maximum5.960464477539063e-8 or2 positive-float ULPs. None exceeds the existing
1e-4 +1% RGB budget. This is NOT bit-exact color, complete Solar, normal-output,
moving image, performance or default acceptance.

A valid-schema omission control replaces fine heights only. Against candidate,
three RGB values differ at ray66, maximum0.32659981586; this discriminates actual
fine use in the integral. It does not prove all-domain geometry or fine normals.
Query-kernel creation81.34/1216.69/42.04ms (reference/candidate/control) is
cache/order-uncontrolled and NOT evidence of improved production compilation.

Reports, exact fixture code, hashes and analysis:
`docs/evidence/parent-fine-source-2026-11-01/`. Large derived buffers need not be
duplicated: reconstruct with the tracked tool and retained capture into a NEW
output directory. Do not rerun this unchanged83-ray gate as new progress.

## Next Acceptance

First measure creation of the exact complete production Solar module with
explicit real layout, not this query kernel. Only after a useful result add a
capability x cloud bank and atomic publication/fallback for growing fine/point
demand, then ordinary image/HDR/whole-frame cost/native/public gates. No current
FPS or startup claim, no terrain-quality reduction, no new public deployment.
