# Boundary Neighbor-Energy-Kick Chain

Checkpoint 2026-10-05. Boundary force N is now scheduled inside the actual
`liquid-fluid-gpu` root transaction before initial motion. This is numerical
physics integration, not automatic scene boundary authoring, Jolt reactions,
puddles, FPS, default enablement or native acceptance.

## Ownership

`rhi/liquid-boundary-capillary-gpu.mjs::createLiquidBoundaryCapillaryGpu`
composes existing owners only: fresh GPU neighbor CSR (no static cache),
indexed force-N energy, then mass-aware kick. It does not duplicate WGSL.

Sources: `boundaryNeighbors`, `boundaryEnergy`, `boundaryKick`. Options:
`fluidCapacity` (positive integer), `boundaryCapacity` (nonnegative integer),
combined `<=65536`, `spacing`, `gammaFV`/`gammaFB`/`gammaBV`/`gammaBF`,
`epsilon`, `maxEdges`, `maxVisits`, plus `bufferUsage`/`shaderStageCompute`.

The owner allocates combined positions, velocities, published forces and frozen
forces with `STORAGE|COPY_SRC|COPY_DST`. Internal energy/kick/sort capacity is
the power-of-two cover of `fluidCapacity+boundaryCapacity` so neighbor offset
storage matches kick/energy `(capacity+1)` bounds.

`prepareBoundaryEnergyGpuCsr(empty, empty, physical)` runs once to validate and
pack physical scalars. Encode updates counts and the edge budget afterward and
never readbacks particles.

## Encode

`encode(encoder, {positions, velocities, count, dt, mass, frameStatus, boundary:{positions,count}})`.

Geometric fluid and solid samples are **externally authored in the same local
frame and frozen pose**. Snapshot the authoritative GPU fluid prefix `F`, then
`B`, into combined positions. Velocities may copy the full `fluidCapacity`
allocation when `F` equals that capacity; otherwise only the active `F` prefix,
so packed `[0,F)+[F,F+B)` solids are not overwritten. Boundary velocities need
not drive fluid motion. Kick output consumed by initial motion is the fluid-active
prefix only (`velocities` getter, bind `countF*16`).

Validate every input size, usage, alias, count and scalar **before** mutating
the encoder. Returned uniforms are immutable per encode; the caller retires them
after its fence. If encode throws, the caller **must discard that encoder**.
This owner destroys uniforms it already created on that failure path.

Neighbor rejection poisons `offsets[0]`; energy restore of frozen N then fails
kick/root publication. Forces remain N for later vessel/floor reaction.
**Solid reactions are not yet Jolt-applied.** Never submit or read back.
`destroy` releases combined buffers and child owners.

## Fluid Integration And Evidence

`createLiquidFluidGpu` accepts `options.boundaryEnergy` with the physical
scalars and solid capacity; `density.boundary` supplies the GPU solid positions
and active count. It rejects simultaneous old homogeneous capillarity (double
force), missing root source, invalid solid prefixes and solver-owned aliases.
Buffer admission agrees between producer and composer: active prefix through
authored capacity, not an accidental full-capacity requirement.

Frozen fluid positions/velocities gain COPY_SRC only in this mode. The new
adapter takes the current private F state on every substep, and copies B fresh.
Pressure and boundary kick receive the SAME density.mass, rounded to f32 by
their own uniforms. Initial motion reads kicked velocities; frame correction
and rollback retain original frozen velocities. Root clears only once and
rejects positions, velocities, vessel and clock together. Uniforms and children
follow the original owner's submission fences/device-loss retirement.

Actual WebGPU page `/tests/liquid-boundary-fluid-gpu.html` reuses the existing
application tab. Fifteen cases pass with no GPU/console errors. The independent
f64 boundary-energy reference checks resulting positions/velocities, including
doubled pressure mass, no solids, pause and a300voxel volumetric floor patch
(302combined points,18892directed CSR edges). Reused owner with GPU-updated B
changes force direction. An already-used chain then transitions through empty
F/B and resumes using the same owners, with healthy empty status and no stale
geometry. Unused committed velocity tails remain bit-identical.

The real second-substep CSR failure has no mutant: two fluid points cross the
kernel support under authored velocities, changing five edges to seven against
a five-edge budget. Captures from the SAME production encoder prove first
substep root0 and moved private positions, second energy rejection, exact N
restoration to frozen/first-substep forces, and sticky root rollback after a
third attempt. Direct kick rejection/overflow and failed-then-paused controls
remain separate. The positive prefix is also checked independently.

Evidence: `.air-agents/boundary-fluid-chain-gpu-final-20261005.json` contains
shader hashes, oracle errors, per-substep energy/root/force snapshots and cases.
Full1500JS tests pass40.163s; web build and Pro assembly pass (assembly is not
shader compilation). This page creates and executes actual WebGPU pipelines;
no native execution or frame-time measurement is inferred from it.
Cursor ffb74336 completed228.525s/three allowed files/no violations. Coordinator
integrated the production fluid hook, COPY_SRC and consistent buffer admission.
Codex Nietzsche independently found admission/test-evidence gaps; corrected,
45focused host tests pass and narrowed final source review has no actionable
finding. The reviewer did not independently run GPU/browser acceptance.

`stepFrame().boundaryDiagnostics.candidateForces` is diagnostic LAST-substep N,
NOT a root-published solid impulse. Never feed it straight into Jolt. Jolt needs
body-specific force/torque integration across successful substeps and matching
root commit/rollback; this is still open. Raw diagnostic capture is not rendering
readback or ordinary scene activation.

## Open gates

Automatic GPU-resident moving-glass/floor quadrature, pressure/solid density
coupling, calibrated contact angles, transactional Jolt reactions, full
pour/film/puddle volume, matched gameplay performance and native execution
remain open. This adapter is not production default. Fresh full CSR rebuild
has no static-floor acceleration here; previous50k-floor timing cannot be
claimed as this integrated chain's performance.
