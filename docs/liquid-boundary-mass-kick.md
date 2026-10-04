# Boundary Force Mass Kick

Checkpoint 2026-10-04. Shared GPU adapter and production root-publication
evidence, not gameplay pressure/contact integration or visible puddle acceptance.

## Contract

`rhi/liquid-boundary-kick-gpu.mjs::createLiquidBoundaryKickGpu` encodes
`shaders/compute/liquid-boundary-kick.wgsl` without queue submission, readback or
geometry mutation. Kick32 stores u32 `(F,B,capacity,maxEdges)` and f32
`(dt,massKg,0,0)`. Combined count/capacity is at most65536, edges at most16M.
Fluid mass must be the same validated authored mass used by pressure. Geometry
and velocity `.w` are payloads, NEVER mass or fluid/solid classification.
Fluid records are `[0,F)`, followed by B solid samples. Heterogeneous fluid
masses are not supported; pressure would need the same mass contract first.

The caller owns admitted immutable geometry, force and CSR snapshots. Require
energy status `[0,F+B,offsets[F+B],F+B]`, offsets length exactly n+1, first0,
terminal at least n (self inclusion) and no greater than maxEdges. Bind offsets
to the active prefix, not allocated capacity. Pass the actual allocated edge
budget, not n*n. These counters do not authenticate arbitrary substituted CSR
contents: only use the matching completed energy/neighbor chain.

Two separate dispatches first compute private candidate velocities, then
publish them only after all lane failures have reached aggregate frameStatus.
Every failure ORs bit1 without clearing prior bits. Rejection copies the entire
original velocity allocation, preventing partial publication. Only fluid xyz
receive `forceN / massKg * dt`; all velocity w, solids and tails copy unchanged.
Forces remain read-only N for later vessel/floor reaction. Valid dt0 copies
original values without dividing. Mass must be normal positive finite f32.
If intermediate force/mass overflows, per-axis evaluation uses force*(dt/mass);
dt/mass is finite under the accepted dt<=1 and normal mass domain. Otherwise
divide-first arithmetic avoids loss from an unnecessarily tiny dt/mass ratio.
Nonfinite final values reject whole, never clamp forces or velocities.

Nine bindings contain eight storage buffers, fitting default WebGPU limits.
The owner has distinct candidate/output buffers reused serially. Each encode
owns a fresh immutable mapped/unmapped32B uniform; caller retires it and all
inputs/scratch after its fence or confirmed device loss. Host guards reject
buffer size/usage/alignment, aliases and invalid packing before encoding.

## Actual Evidence

Serve the source root and open `tests/liquid-boundary-kick-gpu.html`.
The existing IAB2/tab8 was reused, not a new tab. Actual RTX3060Ti WebGPU:
18 scenarios pass, errors[] and console[]. Shared kick source SHA256:
`eac36a217c392a9f92952c85ab3474752b5a2734f0a598a4e302aaeae400c537`.
Evidence `.air-agents/boundary-mass-kick-gpu-final-20261004.json`.

The actual four-pass force-N encoder and kick run in the same command with no
intermediate host force readback. An independent f64 velocity oracle checks
mass doubling, half dt and padding0/-7; ordinary maximum error5.43e-9m/s.
Empty/all-solid inputs, pause, sticky prior root failure, four corrupted energy
counters, invalid CSR terminal and one overflowing fluid lane pass. The entire
velocity allocation is unchanged after the one-lane failure. An extreme finite
delta after acceleration overflow and paused huge force also pass.

`tests/boundary-kick-root-browser.mjs` executes the UNMODIFIED production
`liquid-root.wgsl`: two kicks accumulate, failed second followed by successful
energy third retains root failure/committed velocities/vessel clock, paused
final kick retains previous work. Positions in this witness stay fixed; it does
NOT prove predicted drift, pressure or moving-wall CCD integration. No FPS or
performance improvement was measured. Native GPU execution is not established.

Seven focused JS/mock/oracle checks and full1493tests pass (39.226s).
Pro assembly passes, which is not native pipeline compilation.
Cursor7eeb92b7 completed221.794s/three allowed files/no scope violations.
Coordinator corrected the initial signed-w instruction/implementation instead
of adopting an incompatible geometry ABI. Codex McClintock independently
reviewed units/lifecycle and found intermediate overflow; corrected with the
actual GPU regression above. Final corrected source review has no known
actionable findings in that scope; agent closed. This is not full engine review.

## Next Gameplay Integration

`rhi/liquid-fluid-gpu.mjs` still uses the old acceleration capillary owner.
Do not replace it blindly with force N. Compose boundary geometry from current
private fluid state and moving glass/floor samples; update/invalidate solid
topology when walls move. Freeze -> clear aggregate only at first substep ->
neighbors -> force -> mass kick -> initial motion, then existing pressure/CCD,
velocity reconstruction and root commit. Never apply a second kick after
reconstruction. Derive kick mass from pressure settings, not duplicated scene
authoring. Rigid reactions, energy/timestep convergence, connected films,
volume, real pour/puddle cost and native scheduling remain open goal gates.
Public release7e01516 is unchanged; this numerical adapter was not deployed.
