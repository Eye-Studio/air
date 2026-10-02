# GPU Liquid Motion And Moving Glass

Source and Vulkan diagnostic evidence: 2026-10-02.

`shaders/compute/liquid-glass-contact.wgsl` is shared finite glass contact math;
`liquid-motion.wgsl` binds frozen/candidate/published positions and velocities.
The glass has a finite annular wall, solid bottom and open mouth. Contacts use
the actual analytic feature and posed surface velocity, not a cylinder proxy.

## Contract

The 128-byte uniform is seven vec4f fields (gravity/dt, dimensions,
radius/tolerance/authored angular-path bound, previous position/quaternion,
current position/quaternion), followed by one vec4u of limits. Bindings0..7
are uniform, frozen positions, frozen velocities, candidate positions,
candidate velocities, atomic status, published positions, published velocities.
Storage arrays are vec4f; opaque w components are preserved.

Three ordered compute phases clear status, predict gravity/continuous contact,
and commit the entire population. Any invalid particle, exhausted sweep budget
or unresolved contact rolls back ALL positions AND velocities. This does not
commit external vessel pose or simulation time; a production frame owner must
roll those back too. Capacity is8192 particles and work per particle1..8192.
Work counts sweep evaluations, not every query or final projection operation.

Input is solver-local meters, never planetary f32 coordinates. Shortest-arc
endpoint interpolation requires an authored angular-path bound <=pi/2; endpoint
quaternions alone cannot detect full-turn aliases. Axial translation/radial root
certificates include all coordinate axes and geometry scale in their f32
conditioning guard. Excessive scale relative to tolerance rejects the step.

Final velocity is projected against BOTH currently active wall/bottom features,
using final surface points and pose-derived velocities. Historical impact
normals cannot establish final admissibility. After32 bounded projections,
unresolved inward velocity rejects the whole population.

## Reproduce

```text
node native/tools/liquid-motion-fixture.mjs fixtures.json --sequence
cargo run --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-motion-probe -- shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl fixtures.json results.json
node native/tools/validate-liquid-motion-results.mjs fixtures.json results.json
node --test tests/water-motion-fixture.test.mjs
```

The probe executes the actual WGSL on Vulkan, compares a separate CPU contact
oracle and verifies bit-exact failure rollback. Sequence cases copy preceding
GPU published buffers into the next frozen input, not host oracle arrays.
Readback is diagnostic only. The additional result validator checks actual
clearance and relative velocity against both analytic features; negative tests
prove it rejects penetration, inward velocity and partial rollback.

Current48-case run includes18 single-step fixtures and30 frames of50 particles,
moving/rotating glass, gravity, mouth spill, thin-wall crossing, overlap,
budget exhaustion, full-turn alias and ill-conditioned axial geometry.
Minimum clearance is+1.04455 micrometers; maximum residual inward speed is
2.53320e-7m/s across722 active feature contacts. This is scoped numerical
evidence, not arbitrary-motion certification or gameplay frame-time evidence.
Independent review found no further actionable final-manifold defect in scope.

## Persistent Host Resources

`engine/water/motion-packet.mjs` packs the platform-neutral112-byte float prefix;
`rhi/liquid-motion-gpu.mjs` appends count/work/reserved u32 fields to128bytes.
World poses are rebased in f64 before f32; previous/current mutable snapshots
must not alias. Paused steps require equivalent poses. Authored angular bounds
round outward to f32 and reject positive underflow. An exact quarter-turn bound
uses the shader's representable f32 pi/2 rather than silently shortening motion.

The WebGPU owner creates persistent frozen/candidate/published position AND
velocity buffers and a status buffer. upload validates both payloads before any
queue write. step freezes both states, submits three ordered passes, and returns
live GPU handles, not immutable snapshots or a CPU success flag. Consumers must
enqueue reads before a subsequent overwrite. Normal stepping has no readback.
Uniforms are unique per submission and retire after completion (including a
rejected completion); dispose blocks new calls immediately and waits queued work.
Scoped validation/allocation failure destroys partially created resources.

Mock scheduling/lifetime tests exercise these WebGPU API contracts, not actual
browser pipelines. Updated Vulkan fixtures now use the production packet builder
for valid cases; deliberately invalid cases bypass host guards to verify GPU
rejection.51 actual cases pass, including exact90degree rotation, direct paused
translation/rotation rollback and1500
GPU-resident particle frames. Output clearance/velocity gates remain unchanged.
The raw owner ABI and shader also reject non-equivalent paused endpoints; the
producer guard alone is insufficient because native callers can bypass it.

## Remaining Delivery

Do not chain the two public density/motion owners and call that a transactional
fluid step: each publishes independently and density changes require contact
revalidation and reconstructed velocities. A combined scheduler needs frozen
frame inputs, private iteration state, shared failure propagation and a single
final publish of particles plus vessel/time. Consolidate common immutable-uniform
and resource-lifetime helpers while implementing that scheduler, with existing
queue/teardown tests preserved. This is a known integration/refactoring task,
not permission to omit density or declare the current separate stages complete.

This motion probe is NOT a complete GPU liquid simulation or a playable glass
scene. Integrate density correction, reconstructed velocity and frame-wide
vessel/time rollback; integrate the persistent owner into actual host stepping,
continuous liquid surface and multi-medium glass/water optics. Browser runtime, native production
integration, mouse/arrow controls and matched performance remain required.
