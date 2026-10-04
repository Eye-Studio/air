# Floor boundary quadrature and spatial energy staging

New indexed WebGPU force/readback evidence and f32 admission contract live in
`docs/liquid-boundary-csr-gpu.md`. CPU geometry below remains relevant; do not
interpret the new numerical probe as production wetting or FPS acceptance.

This is a CPU geometry/neighborhood and frozen-energy milestone, not the
ordinary game's wetting solver, a reconstructed puddle, or GPU/FPS acceptance.
The public experimental release remains7e01516; these modules are not hooked
into its simulation. Read `docs/liquid-surface-energy.md` for the full energy.

## Floor geometry

`engine/water/floor-boundary-samples.mjs::stageFloorBoundarySamples` constructs
equal-volume s^3 solid voxels with f32-rounded spacing s and support h=3s.
Centers are ax+(ix+.5)s, floorY-(iy+.5)s, az+(iz+.5)s; iy>=0. Select the union
of returned f64 centers within2h of fluid, with an8epsilon relative-radius band.
Sort unique signed-int32 lattice ids lexicographically. Never replace the solid
half-space with surface particles or a floor adhesion spring.

Successful staging is local meters within +/-4096. Index, visit, sample and
coordinate overflow throws the whole operation; it does not clip a halo.
Default budgets are32768samples/2m candidate visits; diagnostic ceilings are
65536/10m. Spacing below32epsilon times frame magnitude is unresolved and
rejected. Per-axis index ranges subtract the anchor before applying radius,
then include two guard cells. Admission evaluates the SAME rounded centers
that downstream forces consume, not an ideal anchored displacement.

Regression: s=3.047000152189838e-11, anchor/floor4000, fluid at returned(0,0,0)
center plus6s in x. Previously its actual returned distance1.82808435056e-10
was below radius1.82820009131e-10 but the sample was omitted. The regression
now passes. The independent squared-distance oracle avoids an exact-set claim
inside the relative uncertainty shell; triangle-inequality reasoning concerns
stored f64 centers. No universal Math.hypot or subsequent f32 proof is claimed.
Noether's bounded read-only review found no further actionable scan/bounds issue.

## Complete spatial CSR

`engine/water/boundary-energy-neighborhood.mjs::buildBoundaryEnergyNeighborhood`
owns a copy of active F/B coordinates, returns F-then-B Float64 vec4 positions,
Uint32 row offsets and neighbor ids. It includes self and distinct coincident
particles, both directed pair edges, unique sorted rows, and exact closed
Math.hypot distance<=support membership on those stored coordinates.

Grid cells have width support; a27-cell stencil expands near f64 cell faces
using64epsilon scaled-index margin. Reject unsafe signed-int32 grid indices.
Counts allow65536combined particles; default8m directed edges/128m candidate
visits, ceilings16m/256m. All overflow fails whole; no512neighbor/bucket cap.
Output arrays are caller-owned and MUTABLE despite the frozen wrapper: freeze
their use/coordinate identity during force evaluation and eventual GPU upload.
The builder is CPU staging, not a per-frame GPU neighbor implementation.

Tests independently enumerate all pairs for small clouds, including denormal
negative/support-boundary pairs, negative/large indices, permutations, ownership,
coincident rows and budget negatives. A700particle coincident cloud retains all
490000edges. Harvey independently checked1527accepted boundary pairs and32
unsafe-grid rejections, with no additional grid finding. The sparse synthetic
51804point test is separate from the actual captured state below.

## Frozen energy checks

`tests/boundary-energy-csr-reference.mjs` is an independent numerical fixture,
not engine runtime. It evaluates the full four-coefficient energy and central
pair forces over a complete symmetric CSR, with dimension cancellation
V*W0=8/(27pi), A*V*gradient0=2s/81. It validates layout, finite local data,
monotonic rows, sorted/unique/self and reverse edges. It cannot certify spatial
completeness of an arbitrarily edited symmetric graph; builder/oracle checks
supply that separate evidence.

`tests/water-boundary-energy-csr-reference.test.mjs` compares valid original
boundary GPU fixture inputs against the independent bounded all-pairs CPU
oracle, including single coefficient and small/amplified cases. A fixed2h floor
and an extended3h floor preserve fluid force, total reaction/torque and excess
energy E(F,B)-E(empty,B). Freeze the SAME B coordinates while differentiating
fluid energy. Absolute finite-floor energy contains artificial outer-B skin;
individual outer-B tractions are not a physically complete infinite solid.
Contact angles/material coefficients are NOT calibrated by these checks.
Harvey's final review independently ran all four energy tests and confirmed the
latest evidence source hashes. Reverse-edge validation and its malformed-graph
negative resolve the intermediate asymmetry finding; no remaining actionable
finding was reported in that bounded scope. Main-worktree1467tests pass41.081s.

## Actual captured483-particle evidence

Reproduce from repository root:
```text
node --test tests/water-floor-boundary-samples.test.mjs tests/water-boundary-energy-neighborhood.test.mjs tests/water-boundary-energy-csr-reference.test.mjs
node tools/measure-floor-boundary.mjs .air-agents/optical-snapshots/fe5a1561dd01ff241d86305bf8ee454c4258d1e42126db37c9345d798edde629.bin 0.008 --csr
```
The validated optical packet preserves all483raw xyz even when cap radius0;
this is geometry evidence, not a velocity/solver restart snapshot. Frame159
has51321floor samples,10326within h, total51804. The explicit65536sampler
diagnostic budget is required;32768correctly rejects without truncation.
Final evidence: `.air-agents/floor-boundary-real-csr-forces-final-20261004.json`.

All51804points fit default CSR budgets:4404774directed edges, max degree125,
17216206candidate visits.24deterministic F/B rows equal direct enumeration of
all51804points. Full finite-patch force evaluation uses every row, not a chosen
fluid/solid subset. Uncalibrated coefficients FV.0728,FB.031,BV.092,BF.047J/m^2
give fluid reaction(-3.776980836e-6,-.110863631817,-8.261682585e-6)N and opposite
boundary reaction. Largest net-force residual2.689e-15N, torque2.363e-16Nm;
excess energy .000640297016078J. Central-pair cancellation is not evidence of
correct arbitrary missing-neighbor graphs or runtime contact behavior.

Single CPU observations: sampler95ms in the firstCSRrun; final graph702.857ms,
fixture force408.950ms including reciprocity validation. They are NOT matched
benchmarks, GPU timestamps, gameplayFPS or a realtime implementation.
Local floor f32 conversion error<=5.169e-8m; shifted4000m frame error .0001211m.
That shifted state's lattice ids agree; GPU force invariance is NOT established.

## Required next gates

Use a frozen f32/GPU coordinate-and-support contract with conservative neighbor
admission for the actual shader arithmetic; do not blindly upload the exact
f64 CSR and call it GPU-complete. Implement shared indexed WGSL/host validation,
actual WebGPU/Vulkan force and whole-rollback controls, then GPU spatial index
and timings. Couple pressure/CCD, moving thin-glass quadrature, stable substeps,
inverse mass and rigid reaction/torque. Calibrate wetting/contact angle, preserve
all spilled mass, reconstruct a connected film and verify real pour images,
volume, puddles and browser/native performance. All remain open.
