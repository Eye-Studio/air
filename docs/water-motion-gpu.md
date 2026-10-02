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

## Remaining Delivery

This motion probe is NOT a complete GPU liquid simulation or a playable glass
scene. Integrate density correction, reconstructed velocity and frame-wide
vessel/time rollback; add a persistent production GPU owner, continuous liquid
surface and multi-medium glass/water optics. Browser runtime, native production
integration, mouse/arrow controls and matched performance remain required.
