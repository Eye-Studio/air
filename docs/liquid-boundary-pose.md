# Boundary rigid pose (authored samples)

Checkpoint 2026-10-05. GPU-resident rigid pose of **explicitly authored**
glass-local body samples plus stationary floor samples for the existing
neighbor-energy-kick chain. This is not automatic thin-glass volumetric
quadrature, pressure/solid density coupling, Jolt reaction, puddle/pour
volume, native execution or gameplay FPS acceptance. Coordinator owns
adapter/fluid/harness integration in disjoint files.

## Ownership

`rhi/liquid-boundary-pose-gpu.mjs::createLiquidBoundaryPoseGpu(device,
{contact,pose}, {capacity,bufferUsage,shaderStageCompute})` concatenates
**verbatim** `liquid-glass-contact.wgsl` then
`shaders/compute/liquid-boundary-pose.wgsl`. Rotation uses existing
`glassNormalizeQuat` / `glassRotateByQuat`; the pose source must not
reimplement quaternion math. Capacity is a positive integer `<=65536`.

The owner allocates one private output: solver-local `vec4` samples,
`STORAGE|COPY_SRC`, size `capacity*16`. It does not publish geometry,
clamp forces, read back or submit. Output remains private until a later
root consumes it; sticky `frameStatus[0]` rejects fluid state if any
lane is invalid, so partial writes on a bad lane are allowed only as
scratch that must not be treated as admitted B.

## Encode

`encode(encoder, {positions,vessel,frameStatus,count,bodyCount})` returns
`{positions, uniforms}`. Pose uniform is 16B:
`(count, bodyCount, capacity, reserved0=0)`.

Bindings: 0 uniform; 1 read-only body-local sample `vec4`; 2 read-only
frozen vessel `array<vec4f>` exactly 48B `[position, quaternion, clock]`;
3 storage posed samples; 4 atomic root `frameStatus` (`>=16` bytes).

First `bodyCount` records are rigid glass-local: normalize the frozen
vessel quaternion after a finite nonzero guard (GPU unit-length
tolerance `1e-5`), rotate by `glassRotateByQuat`, then add frozen local
position. Remaining `[bodyCount, count)` floor samples copy the **exact**
`vec4`. Always keep `.w` as opaque padding; never mass or phase. No
world-origin addition. Solver-local meters only, `+/-4096`.

Validate finite local sample and vessel coordinates, unit quaternion,
sizes, counts, `reserved0` and `capacity<=65536` on GPU. Invalid work
`atomicOr`s `frameStatus[0]` and **never clears** status. `count=0`
still dispatches one workgroup for metadata guards and leaves inactive
output untouched. Host rejects buffer size/usage/alignment and aliases
before recording commands. Each encode maps a fresh immutable 16B
uniform; the caller retires it after its fence. Encode throws destroy
that uniform. Allocation/pipeline failures close the validation scope
and destroy owned scratch. `destroy` is idempotent.

## Evidence And Open Gates

Host unit tests cover real shared-source composition, exact ABI/layout,
body/floor prefixes, alias/negative/budget paths, no queue submit and
cleanup. They are not WebGPU pipeline compilation, browser execution or
native probes.

Production integration: `rhi/liquid-boundary-capillary-gpu.mjs` opts in with
`poseFromVessel: true`, contact/pose sources and `boundary.bodyCount`.
The fluid owner passes its frozen 48B vessel at every substep, before
neighbors, energy and kick. Authored samples require STORAGE only; pose
output provides COPY_SRC for the combined F/B snapshot. Stationary mode
still requires authored COPY_SRC. Original velocities remain rollback inputs.
Pose metadata rejects before host commands; downstream errors retire all
unsubmitted uniforms. Submitted uniforms retire only after the caller fence.

Actual browser WebGPU execution: `tests/liquid-boundary-fluid-gpu.html`
on source server4176, existing IAB2/tab8.21cases pass, errors[]/console[].
Six additional cases exercise Y90 pose, negative equivalent quaternion,
mixed unchanged floor, two GPU-frozen substep poses, pause, and invalid sample
with exact whole-root rollback. An independent normalized rotation matrix
checks captured posed samples; successful force/velocity cases use the CPU
boundary-energy oracle. Evidence: `.air-agents/boundary-rigid-pose-gpu-20261005.json`.
Posed fixtures deliberately omit COPY_SRC on authored samples.
Cursor b36f484d delivered four scoped files; Codex Dirac found the fluid
COPY_SRC admission mismatch, corrected with production admission regression.
41focused host checks and1509full JS tests pass (40.107s). Browser build and Pro assembly pass (assembly is
not native compilation). Automatic thin-glass/floor volume quadrature,
pressure/Jolt coupling, film/puddle volume, native execution and matched cost
remain open. A 3mm wall with 8mm equal-volume samples is not certified geometry.
