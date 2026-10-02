# Combined GPU Liquid Substep

Actual Vulkan diagnostic evidence, 2026-10-02. This is bounded PBF/contact
simulation, not the rendered glass scene or complete gameplay frame owner.

## Shared Algorithms

The same sources run as separate compute modules with explicit eight-binding
layouts: contact+motion, density, contact+frame bridge. They stay within seven
storage buffers per layout. `liquid-frame.wgsl` coordinates aggregate failure,
density displacements, physical velocity reconstruction and final publication.
The final wall/bottom velocity manifold lives once in
`glassProjectFinalVelocity`, shared by motion and frame reconstruction.

Frozen frame inputs are never edited. Motion publishes into PRIVATE trial
buffers; each Jacobi density iteration writes separate candidate/density output,
then static-current-pose CCD checks the density displacement using dt=1. Its
result replaces only private trial positions. Finally reconstruct physical
velocity from total displacement / physical dt, enforce both current glass
features using pose-derived boundary velocity, and publish once.

Aggregate status is132 atomic u32 (528bytes). Density and motion bind16-byte
subranges at256/512bytes, meeting default storage offset alignment. Fold each
stage's failure BEFORE resetting that stage; clear aggregate status only once.
Errors are sticky across all iterations and final reconstruction. Whole position
AND velocity population copies frozen inputs on any error. Paused publication
copies both frozen buffers even if private density computations changed them.
The host can skip that work in production. Undersized aggregate status is flagged
if word0 exists; that specific malformed ABI currently has static review only.

## Reproduce

```text
node native/tools/liquid-fluid-fixture.mjs fixtures.json
cargo run --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-fluid-probe -- shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl shaders/compute/liquid-density.wgsl shaders/compute/liquid-frame.wgsl fixtures.json results.json
node native/tools/validate-liquid-motion-results.mjs fixtures.json results.json
node --test tests/water-fluid-fixture.test.mjs
```

The fixture oracle executes the independent CPU `stepLiquid` on f32-packed inputs,
without copying GPU output into expected results. Unit checks require actual
initial density above rest density for compressed cases and meaningful density
displacement. Unresolved valid CPU fixtures THROW; they must not silently vanish.

Fifteen actual Vulkan cases pass: free gravity, compressed2/8 particles,
translated/rotated glass, open-mouth spill, paused compressed fill, overlaps,
singular mixed populations, neighbor/work exhaustion and late iteration failure.
The late witness uses a distinct immutable diagnostic uniform to exhaust visits
only on iteration2. GPU density flags [0,0,1,0] prove two preceding successes
and a subsequent success; aggregate failure remains1 and all output is bit-exact
original state. History readback is diagnostic, not part of ordinary stepping.

Independent actual-output validation finds minimum clearance+4.00015um and max
inward speed2.40781e-9m/s across8 active feature contacts. These are scoped
numerical checks, not arbitrary-motion convergence or a measured FPS result.

## Remaining Delivery

Integrate the combined scheduler into persistent web/native stepping; unify
resource-lifetime code rather than chaining independently publishing public
owners. Commit vessel pose/time with the particles, add adaptive frame substeps
and aggregate frame budgets. This probe commits particles only and is not the
frame-wide transactional owner. Neither this evidence nor the single-stage
GPU-resident motion sequence proves combined long-run fluid stability.

Continuous surface reconstruction, finite-thickness glass/water transport,
viscosity/cohesion, spill interaction, Jolt coupling, mouse/arrow controls and
the real glass scene still need implementation and runtime/image/performance
acceptance. Do not substitute particle balls for accepted liquid rendering.
