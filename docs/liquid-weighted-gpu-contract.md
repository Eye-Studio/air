# Volume-Weighted Indexed Boundary Energy WGSL

Checkpoint2026-10-05. Shared specialization plus opt-in production fluid root
integration. Not default scene authoring, native probe, wetting model or visible
pour acceptance. CPU energy: `docs/liquid-weighted-boundary-energy.md`.

## Factory

`engine/water/boundary-energy-weighted-source.mjs::assembleWeightedBoundaryEnergyCsr`
calls `assembleBoundaryEnergyCsr` then counted fail-closed anchors. It does not
copy `shape`, `shapeDerivative`, or `pairWeight`. Baseline
`shaders/compute/liquid-surface-energy-boundary.wgsl` and the CSR factory stay
unchanged. Uniform remains 64B:
control(countF,countB,maxEdges,0), physical(spacing,epsilon,0,0), four nonnegative
gamma J/m^2, reserved u32 zero.

Binding 9 is readonly `array<f32>` volumes in cubic meters, one scalar per
combined sample. Geometry `w` stays opaque padding. Equal-volume density uses
stable `volumePrefactor = V0 * W0` times `ratio_j = V_j / V0`. Forces keep
`weightedPrefactor=forcePrefactor*ratio_i*ratio_j` then `wPair*derivative`. Invalid,
overflow, or FTZ of a required positive-normal volume/ratio/product fails the
whole publish restore rather than silently zeroing a nonzero weight. Nonzero
force scales below minimum normal reject. This bounded arithmetic contract is
not an arbitrary-range proof for every IEEE expression. Scaled soft norm avoids
squaring large density contributions. Shape, derivative and pair signs remain
shared; nine counted anchors specialize their inputs and scaled soft norm.

## Per-entry storage

Guaranteed WebGPU storage-buffer limit is 8 per stage. Clear must not mention
densities or candidate; omit only those `arrayLength` checks. Host/RHI still
owns and sizes that scratch (`>= n`, `<= 65536`). Clear adds
`arrayLength(&volumes) >= n && <= 65536`. Frozen layouts:

| Entry | Bindings | Storage |
| --- | --- | --- |
| clearSurfaceTension | 0,1,4,5,6,7,8,9 | 7 |
| densitySurfaceTension | 0,1,2,4,7,8,9 | 6 |
| forceSurfaceTension | 0,1,2,3,4,7,8,9 | 7 |
| publishSurfaceTension | 0,3,4,5,6,7,8 | 6 |

Reachability is the identifiers actually referenced by that entry and its
callees. Density validates every active `i` volume before the CSR walk, including
an empty row that later fails `sawSelf`. Neighbor `j` volumes are checked before
positions/kernel use. Existing CSR row, self, edge-count, and whole-frozen
restoration guards remain. Unweighted mode retains its old nine-binding layout.

## Production Fluid Ownership

`rhi/liquid-boundary-energy-gpu.mjs` opts in with `weightedVolumes:true`, four
explicit layouts from the shared binding contract and separate volume buffer.
Per-encode binding sets match actual entry reachability; no layout exceeds8.
Owned densities/candidate always have full capacity, replacing their clear
length checks with checked RHI ownership, not accepting caller-sized scratch.

`rhi/liquid-boundary-capillary-gpu.mjs` allocates immutable pressure-independent
rest fluid volumes and private combined weights. Each substep recopies active
F rest volumes, then active B weights: changed F count cannot reuse prior B
weights as fluid. External B volumes require STORAGE|COPY_SRC, scalar4B stride,
active prefix through configured capacity, and disjoint identity from all
inputs/outputs. No queue submit/readback during encode. Physical mass remains
the normal pressure mass used by the kick; volume never means mass/geometry.w.

`rhi/liquid-fluid-gpu.mjs` validates density.boundary.volumes and freezes its
handle with counts before commands; invalid GPU contents reach energy failure
and whole-root rollback. Producer must keep samples and weights alive/unchanged
through submitted work. Optional rigid pose applies only to coordinates, not
volumes. Diagnostic candidate force remains last-substep work, not a published
Jolt impulse. Whole physical position/velocity/vessel publication stays atomic.

## Checks And Open Gates

`tests/water-boundary-weighted-source.test.mjs` covers exact anchors, fail-closed
mutations, unchanged shared functions, 64B ABI, and storage counts. Assembly is
not Naga, pipeline, GPU oracle or image evidence by itself.

Existing IAB2/tab8 source4176/tests/liquid-boundary-fluid-gpu.html executes34
actual WebGPU cases, including all21prior unweighted/pose regressions. Weighted
cases compare the CPU energy gradient, moving B, updated weights on reused
owner, full359sample6cm-high glass with untrimmed volume (not default12cm cup),
pause, zero/NaN/subnormal/overflow volume rejection, second-substep GPU-cleared
weight rejection with healthy first private commit, force restoration and
sticky final pause/root rollback. Errors[]/console[]. No ordinary scene/FPS claim.

Tesla review found last-multiplied volume ratio could amplify a flushed force,
and density softWeight squared overflow could return finite zero. Fixed by
weighted-prefactor ordering, normal scale guard and scaled norm. Actual GPU
tiny-gamma force is compared relatively against nonzero oracle (<1e-4), not
accepted just by loose absolute velocity tolerance. Huge density agrees with
oracle force; resulting out-of-range motion correctly rejects the root. Very
small velocity itself can quantize away in existing motion; this witness proves
force arithmetic only. Evidence `.air-agents/weighted-boundary-gpu-20261005.json`.
Cursor f18db11e completed266.96s/three files/no violations; coordinator owns
RHI/hooks/harness/numerical corrections.47focused host tests pass.
1530full JS tests40.978s pass; browser build and Pro assembly pass (not native
compilation). Narrow follow-up review found no remaining actionable defect in
the two numerical fixes; unrestricted arithmetic range is still not proved.
Remaining: default authored glass/floor activation and adaptive quadrature,
pressure/solid density, root-published rigid force/torque, physical equilibrium,
pour/puddle/volume, native execution and matched cost. Full goal remains open.
