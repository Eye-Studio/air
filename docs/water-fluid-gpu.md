# Combined GPU Liquid Substep

Actual Vulkan diagnostic evidence, 2026-10-02. This is bounded PBF/contact
simulation, not the rendered glass scene or complete gameplay frame owner.

## Persistent Substep And Vessel State

`rhi/liquid-fluid-gpu.mjs` owns the combined WebGPU schedule and persistent
particle/vessel resources; no normal-step readback. Three immutable uniforms per
submission are retired after queue completion, including rejection. Handles are
LIVE queue-ordered buffers, not revision snapshots or CPU success flags.
Upload validates all particle/velocity/vessel inputs before queue writes.
Endpoint quaternions must be normalized, not merely finite/nonzero.

Portable vessel state is48bytes: local position/opaque w, quaternion, clock high/
low seconds/reserved words. `packLiquidVesselState` starts from the common local
motion packet; never insert global planet coordinates into these buffers.
The actual final vessel commit group is validated before publication; preparation
then computes candidate pose/time and can fail the aggregate step. Only after
those checks do particle AND vessel commits run. Stale previous positions,
invalid clock and unrepresentable clock advance roll back all state. Paused
state is preserved bit-exactly. Actual short candidate/public capacity witnesses
flag failure and leave public sentinels untouched.

Clock addition uses two compensated f32 additions with explicit atomic-bit
round-trips in status padding56..63. An initial arithmetic-only implementation
failed actual Vulkan at2,000,000seconds because residuals optimized to zero.
Do not remove the rounding barriers or drop the first low+dt addition residual.
The clock is a float pair, NOT native f64. Oracle tolerance is half an ULP of the
result low word plus two f64 summation ULPs; unrepresentable progress rejects.
For GPU-resident sequences, the diagnostic oracle uses the preceding actual GPU
clock, not an independently rounded CPU clock path. This does not upload it:
positions, velocities and vessel/time are copied between GPU buffers directly.

Current evidence:50 Vulkan cases (20 isolated plus30 combined8-particle steps,
including pauses at sequence frames10/20),
two malformed-capacity witnesses, bit-exact rollback/pause and an explicit
nonzero-clock-residual case. Validator also checks vessel pose/time and prior
GPU state provenance. Minimum clearance+3.99889um, max inward2.40781e-9m/s,
224 active feature contacts. Paused oracle comparisons use the actual preceding
GPU particle/vessel state, not differently rounded CPU fixture state.
Thirty steps are not arbitrary long-run stability.
Owner mock tests prove API scheduling/lifetime, not browser runtime execution.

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

### Bounded Root Transaction (Experimental)

`createLiquidFluidGpu` optionally accepts a fourth verbatim source, `root`, from
`shaders/compute/liquid-root.wgsl`. `stepFrame(substeps, density)` validates and
copies 1..16 continuous motion packets before allocating commands/uniforms. Each
substep freezes private working state, runs the same combined schedule and
commits only into working buffers. Aggregate failure clears only once. A separate
capacity-validation dispatch precedes the single public particle/vessel/clock
publication. The public buffers remain the root snapshot on any failure.
Publication does not inspect the final dt: a paused last substep cannot discard
earlier progress. Empty populations still dispatch vessel publication.

This is a bounded authored substep list, NOT adaptive retries, a global work
budget, long-run fluid acceptance or a playable glass scene. Full composed
multi-substep GPU execution still needs its own runtime oracle, including late
failure followed by success and progress followed by pause. Seven actual Vulkan
publisher witnesses pass (success, empty population, preexisting sticky failure,
short working particles/public vessel/status and excessive count); these execute
the publisher on preinitialized inputs, not the whole root solver schedule.
The existing 50 combined substep cases still pass independently. Mock tests
check private bindings, single submission/publication, one clear and lifetime.

Submitted uniform ownership is registered before completion queries; synchronous
query failure cannot orphan resources. Disposal retains ownership on a failed
query and permits explicit retry, or waits for a device-loss signal. Endpoint
capacity/usage and cross-channel/scratch aliases reject before encoding. No
readback or submission revision constitutes solver acceptance.

Integrate the persistent combined owner into actual web/native gameplay; unify
resource-lifetime helpers duplicated across the three owners rather than
chaining independently publishing public APIs. Validate the composed bounded
root-frame schedule, then add adaptive retries and aggregate frame budgets.
The accepted solver runtime transaction is still one substep, not an entire
adaptively subdivided gameplay frame. The bounded
combined sequence is not proof of general long-run fluid stability.

Continuous surface reconstruction, finite-thickness glass/water transport,
viscosity/cohesion, spill interaction, Jolt coupling, mouse/arrow controls and
the real glass scene still need implementation and runtime/image/performance
acceptance. Do not substitute particle balls for accepted liquid rendering.
