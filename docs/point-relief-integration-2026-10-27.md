# Point Heights In The Planetary Field

This milestone integrates the point-height contract into the existing radial
field, common WGSL intersections and browser RHI. Ordinary source streaming,
Jolt publication, native upload and public activation remain open. This is NOT
whole-planet fine-terrain acceptance. No floating plane or new render pass.

## Shared Contract

`engine/terrain/point-relief.mjs` wraps a real v1/v2 parent and point field.
CPU `sampleHeight` blends into the parent with exactly the point field's edge
weight. `relief-interests.mjs` composes the camera parent first, then retains
the actor point layer, preserving actor-owned heights. Original parent data
remain byte-identical; only conservative combined bounds/header are extended.

Binding18 v3 keeps the existing header16/coarse/fine/camera payload, appends
40descriptor floats, then point values. Header0=3 and header15=descriptor.
Descriptor0=parent version,1=parent camera pointer,2=point data offset,
3=parent Lipschitz bound;4..35=128B point frame;36=support sphere radius;
37..39=reserved0. Point-frame layout is documented in the preceding milestone.
The parent's point coordinate scale is never confused with ETOPO10800.

`rhi/webgpu-scene-buffers.js` validates parent and extension before allocation,
owns the descriptor/template with the same commit/rollback as the buffer, and
rebases only128B when the origin changes. Static frame data must match exactly;
missing, nonfinite or mismatched frames fail. A stationary frame skips writes.
Capacity16433184B includes both old windows and at most1025-square points;
Lab still allocates64B for disabled relief. Actual packet length differs from
storage capacity: shader checks allow unused tail capacity, but never OOB reads.
`env/browser/app.js` supplies the active field's frame with each scene packet.

## Shader Ownership And Tracing

`shaders/webgpu/global-relief.js` owns the small shared point kernel AND uses
it in `globalReliefField`, normal queries and existing planetary intersections.
The `.mjs` point-kernel export now references that owner instead of duplicating
WGSL. Uses named validated storage identifiers, not storage-pointer parameters:
Chrome accepted the latter but wgpu24/Naga rejected them during actual Cargo
validation. Fixed rather than claiming WebGPU success implied portability.

Fine-slope bounds include point neighbor deltas, parent certified gradients,
and the blend derivative. Point/parent difference is bounded from every point
sample plus the parent's cell-diagonal gradient allowance, not the height
range of the entire Earth. No per-frame grid scan or source decoding.

To avoid slowing every planet ray with the local steep-slope bound, a support
sphere encloses all changed surface roots AND parent roots under point angular
coverage. Radius is R*(halfLat+halfLon)+maximumAbsoluteHeight+4m. Outside this
sphere, evaluate the parent and cap a safe step at sphere entry; inside use the
combined field/bound. Both fields have the same sign at the support boundary.
The ordinary untruncated field still defines normals and CPU heights.

For outside-solid first-root rays, angular momentum k=|bodyRayOrigin cross rd|
is constant and tangential speed <=k/(R+minimumHeight). The conservative rate
can be min(L*|rd|, |rd|+sqrt(L^2-1)*tangentSpeed). This avoids charging radial
travel for all terrain slope. v3 uses conservative steps with a512iteration
ceiling; v1/v2 retain their192step certified over-relaxation. A larger ceiling
is a correctness guard, NOT a measured FPS improvement. All-scene cost and
far-view/inside-solid precision remain runtime acceptance gates.

## Verification

Cursor365f9572 completed134.072s, isolated HEAD384a2dd9, one reviewed4-test file.
CPU tests cover blend continuity, payload ownership, radius/nesting rejection,
origin-only frame changes and finite-difference gradient bounds. Additional
coordinator tests cover v2-camera/actor-point composition and RHI128B rebasing,
buffer metadata rollback and malformed descriptors before allocations.

Actual GPU test: `tests/point-relief-gpu.html`, staged using
`node tools/stage-point-field-qa.mjs` on the existing trustedHTTPS4173 service
and same Chrome tab. Actual source fixtures have pinned SHA checks. CPU first
roots use independent f64 conservative stepping, not a fixed stride that can
skip a thin surface. GPU executes the production planetary intersection code.

Initial Alps/constant-parent control FAILED69/225rays at192steps; retained raw
failure evidence. After directional stepping and v3 ceiling, no misses. Tested
exact-buffer controls and then actual scene-buffer owner with16433184B
capacity, uploads and origin-only writes. This caught/fixed the capacity-tail
header bug before ordinary scene activation. Evidence directory:
`docs/evidence/point-relief-2026-10-27/`.

Final real-parent controls use verified ETOPO60s + global overview, actual
scene-buffer capacity16433184B and11833716B of v3 data.225rays each: Alps
maxdistance0.37285m/maxnormal-vector error0.00652, Moscow0.08038m/0.000473;
no misses, invalid normals or GPU validation errors. CPU normals sample the
same radial field with physical independent X/Y posting scale. Normal
resolution is fine throughout the local support, not a1853m stencil that can
average across the edge of a30m field. Stress controls on a constant parent
also pass with zero misses; those are not a claim of real parent geometry.

Final full suite1949PASS/15skip/1964total36.398s. Cargo offline gl-native check
and generated WGSL/Naga validation PASS9.71s/52warnings; no native GPU execution.
Assembly validation also passes. First local build126.3s was a dirty candidate
before the final capacity/normal changes and is NOT the final runtime proof.

Legacy actualGPU40global/fine sites + sampled heights, fine/global disabled
reverse controls and REAL scene-buffer stageA/commitB/rollbackA/retireA PASS.
Max sampled-height error0.026275m, errors0. Raw legacy transaction evidence
records the common WGSL SHA. This validates unused tail capacity on v1 as well
as retaining old disable/rollback behavior, not only the new v3 test path.

Clean source10a24095 build131.8s, app.1289143719.js/character.7f40d39fc0.js,
built2026-10-27T09:27:34.483Z. Strict HTTPS local manifest/bundles/UI acceptance
passes. Ordinary Earth Tokyo4500m shows same city/river surface photos, active
Jolt mesh/waits0, atmosphere ready and no current application errors; saved
ordinary-tokyo image/state. This is backward ordinary-scene acceptance only:
the generic30m source loader is not yet active, reflections still compiling,
and the automated1Hz cadence does not establish FPS or improved cold startup.

GPU controls are not a rendered ordinary scene, Jolt stepping, native GPU
execution, public data availability, measured FPS or full-goal completion.
Next: bounded generic source loader + transactional actor/mesh/Jolt activation;
cross-degree halos, licence/public distribution, camera-owned point residency,
native producer and ordinary scene quality/performance remain required.
