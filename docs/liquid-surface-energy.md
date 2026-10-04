# Conservative Liquid Surface Energy

2026-10-03 standalone numerical prototype; 2026-10-04 opt-in browser coupling
now described in docs/liquid-capillary-runtime.md. It is not enabled by default
or a replacement for the complete fluid solver. Unlike the earlier CSF prototype,
this force discretization has symmetric central pair interactions, conserving
linear and angular momentum without subtracting a global mean.

## Model

Primary source: Probst and Teschner, Unified Pressure, Surface Tension and
Friction for SPH Fluids, equations8-12, section5.2 and appendixC:
https://cg.informatik.uni-freiburg.de/publications/2024_TOG_unifiedPressureSurfaceTensionFriction_v3.pdf

The existing GPU implementation covers only one fluid-vapor phase with no
boundary contribution. The new CPU boundary oracle below is not yet coupled.
Rest particle volume is spacing^3, support is3*spacing, and rest area is
pi*spacing^2/4. A normalized cubic spline estimates number density, including
self. Interface contribution C=1-sum(volume*W), smoothed positive area
A=restArea*(sqrt(max(C,0)^2+epsilon^2)-epsilon), and energy=sum(sigma*A).
Force is the negative position derivative of energy, with both particles'
interface weights in each pair. Default epsilon=.05 is dimensionless;
sigma N/m, energy J, force N, acceleration m/s2. No normalized color normals,
second derivative, density division, artificial-pressure term or force clamp.

The paper's recommended area calibration is adopted but NOT independently
validated against curvature/Laplace pressure in our fluid solver. No claim of
physical surface-tension strength or implicit solver equivalence is made.

## Contracts And Evidence

- CPU oracle uses double-precision pair accumulation and rationalized area
  energy; accepts Float64 positions for finite-difference tests. Parameters are
  f32 packed. Independent closed-form pair anchors normalization and area.
- WGSL independently accumulates each particle's force. Uniform48B contains
  control(count,maxVisits,0,0), physical(spacing,mass,sigma,epsilon), reserved
  vec4u zero. Same six storage bindings and four entry points as the CSF probe.
- Scratch stores(C,S,0,0), NOT mass density. Four host-separated dispatches
  establish clear / contribution / force / publish ordering. Work cap512 is
  all-pairs numerical validation only, not production spatial hashing.
- Publication retains inactive output on success and restores the entire frozen
  output on failure. Zero count publishes nothing. GPU rejects unrepresentable
  derived prefactors and epsilon^2 rather than silently accepting zero forces;
  the f64 reference has a wider arithmetic range than this GPU contract.
- Actual RTX3060Ti / NVIDIA617.14 / Vulkan:22 cases pass, including483 authored
  particles, both cubic branches, coincident/isolated/separated/overcompressed
  particles, zero sigma, work-budget and malformed-parameter rollback.
  Maximum acceleration error9.5455439e-7m/s2. Maximum normalized net-force
  residual1.0459184e-8; normalized net-torque residual4.7790405e-9.
- Reused host initially failed actual pipeline validation because min binding
  size was32 instead of48. Host now selects one uniform ABI per batch and
  rejects mixed layouts before pipeline creation. All15 original CSF GPU cases
  still pass. Full879 JS tests and production build pass.
- Codex independent review found missing external numerical anchoring; the
  closed-form pair test fixes that gap. Separate100-cloud/5328-derivative review
  found max force error2.42e-12N. Cursor implemented the bounded WGSL file;
  coordinator reviewed, added derived-range rejection and executed Vulkan.

## Reproduce

```text
node --test tests/water-surface-energy.test.mjs
node native/tools/liquid-surface-energy-fixture.mjs .air-agents/surface-energy.json
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-surface-tension-probe
native/target/debug/liquid-surface-tension-probe.exe shaders/compute/liquid-surface-energy.wgsl .air-agents/surface-energy.json .air-agents/surface-energy-results.json
node native/tools/liquid-surface-energy-fixture.mjs .air-agents/surface-energy.json .air-agents/surface-energy-results.json
```

## Fluid/Solid Boundary Oracle, 2026-10-04

`engine/water/surface-energy-boundary-reference.mjs` adds a bounded independent
CPU staging target for the full single-fluid/solid energy of the same paper,
section5.2 and equations8-12. Equal rest volumes/areas and the existing cubic
kernel are retained; the combined all-pairs count is at most512. Inputs are
local vec4 meter positions (xyz may be f64), all gamma coefficients and epsilon
are validated and rounded to f32 like the homogeneous reference.

For each sample, nF and nB sum volume*W over fluid and boundary respectively,
including self in its own phase. CFV=CBV=1-nF-nB; CFB=nB for fluid samples and
CBF=nF for boundary samples. With g(c)=sqrt(max(c,0)^2+epsilon^2)-epsilon,
E=A*(sumF(gammaFV*g(CFV)+gammaFB*g(CFB))
+sumB(gammaBV*g(CBV)+gammaBF*g(CBF))). The implementation uses rationalized g.
Forces are the exact negative gradient of this energy. Central symmetric pairs
include boundary-boundary reactions and return forceF/forceB, total net force
and torque without mean subtraction or adhesion springs. Gamma is J/m^2,
energy J, force N, torque N m. Total net force is a momentum rate, not momentum.

`tests/water-boundary-surface-energy.test.mjs` checks both sets' coordinates
against a separately expressed scalar-energy finite difference, an external
closed-form fluid/boundary pair, each coefficient in isolation, missing-BV
sensitivity, self-density, soft-zero/support transitions, homogeneous agreement,
momentum/torque and data/range rejection. Ten new tests pass; with the original
surface-energy tests19 pass. Cursor review28bd2652 completed172.092s/no edits/
violations and reported no findings. Its separate scalar kernel/energy difference
on both sets yields max gradient residual9.2e-14N at step3e-8m; BF-only1.9e-15N.
This validates the assigned CPU energy, not GPU or runtime acceptance.

This is NOT a wetting solver. Required next steps: shared WGSL matching this
oracle, spatial boundary quadrature for floor/vessel, pressure/CCD and capillary
timestep coupling, two-way rigid-body reactions, equilibrium-angle calibration,
mass-aware connected film reconstruction and actual pour/image/timing gates.
Do not substitute a floor spring or contact-radius inflation for the full energy.

## Shared Fluid/Solid GPU Module, 2026-10-04

`shaders/compute/liquid-surface-energy-boundary.wgsl` is a separate shared
four-pass numerical module, NOT the current single-fluid capillary runtime.
`engine/water/boundary-energy-parameters.mjs` packs64B: control(countF,countB,
maxVisits,0), physical(spacing,epsilon,0,0), gamma(FV,FB,BV,BF), reserved0.
Combined positions contain fluid followed by solid samples. Bindings0..6 are
uniform, positions, contributions/weights, candidate forces, atomic status,
published forces and frozen forces. Scratch vec4 is(Cvapor,wVapor,Cother,wOther).
Candidate xyz stores N, not acceleration; applying it requires inverse mass
and matching solid reaction/torque integration. Capacity is512 combined samples.

The four host-separated passes clear, contribute, compute force, then publish.
Counters require n contributions, n*n visits and n forces. Failure restores
the entire frozen output; success preserves inactive output tails. Both test
hosts use distinct immutable inputs/output buffers and separate compute passes.
No encoder, queue ownership or fluid runtime is implicitly changed.

Force prefactor cancels dimensions analytically: A*V*(8/(pi*h^4))=2*spacing/81.
The shader multiplies this by the pair weight and shape derivative, then the
unit displacement. This avoids forming tiny A*V before amplification. An actual
pre-fix WebGPU witness silently accepted zero forces at spacing1e-8; it now
agrees with the reference. Russell's review also found amplified mixed-pair FTZ
and squared-distance underflow. The former is fixed by cancellation; nonzero
delta with squared length below minimum normal is explicitly rejected instead
of treated as coincidence. Derived prefactors and epsilon^2 must remain finite
and positive, so GPU arithmetic range is narrower than the f64 oracle. No
universal f32/FTZ certification or calibrated wetting strength is claimed.

Tests live outside engine: `tests/boundary-energy-fixtures.mjs` provides26
cases; component force tolerance scales with reference force magnitude, and
zero output must fail all small-scale/amplified witnesses. Independent net
force/torque checks, tail/padding, whole rollback and completed-density evidence
for force-stage overflow are retained. The final WebGPU page passes26 cases,
errors[], max force difference2.572051e-9N on NVIDIA Ampere; shader SHA
b725a8bc328a6bf58f3d208a2d421965f98d47333b4a6d099b4c3f6fd4c3fb9a.
Evidence .air-agents/liquid-boundary-energy-gpu-final-v2-20261004.json.

Native probe now accepts a single64B ABI batch and dispatches the combined F+B
count with saturating/clamped work bounds. The SAME shader executes25 finite
JSON cases on RTX3060Ti/NVIDIA617.14/Vulkan, max error3.1650416e-9N. JSON cannot
represent the NaN-position case; browser alone covers that26th case. Original22
homogeneous-energy and15 original CSF cases still pass. Evidence liquid-boundary-vulkan-v2-20261004
and liquid-boundary-vulkan-v2-results-20261004 JSON under.air-agents.
Cursor shader998f9a8d completed188.475s/onefile/no violations; coordinator
integrated, added range fixes/harness/native support. Codex Russell's actionable
numerical findings were fixed and final bounded review found no further issues.

Reproduce from repository root:
```text
node --test tests/water-boundary-energy-fixtures.test.mjs tests/water-boundary-surface-energy.test.mjs
node native/tools/liquid-boundary-energy-fixture.mjs .air-agents/boundary-input.json
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-surface-tension-probe
native/target/debug/liquid-surface-tension-probe.exe shaders/compute/liquid-surface-energy-boundary.wgsl .air-agents/boundary-input.json .air-agents/boundary-output.json
node native/tools/liquid-boundary-energy-fixture.mjs .air-agents/boundary-input.json .air-agents/boundary-output.json
```
Browser: `/tests/liquid-boundary-energy-gpu.html` on the local source server.
These are forces/rollback gates, NOT floor/vessel quadrature, spatial production
neighbor search, moving-wall/Jolt reaction integration, pressure/CCD coupling,
contact angle, connected films, visible puddles, frame time or public release.

## Next Acceptance

Floor quadrature, returned-coordinate precision, full spatial CSR and frozen
captured483-particle energy/reaction checks are now documented separately in
`docs/liquid-floor-boundary.md`. They remove the staging512combined-count
obstacle without changing this GPU module's512 limit or proving runtime wetting.

Couple pressure and surface energy, measure capillary timestep/stability,
droplet volume and curvature response, then run the actual moving-vessel/floor
pour and reconstruct evolving surfaces. Boundary wetting/contact angle and
two-way rigid reactions remain absent. Actual images, browser/native integration
and matched GPU frame-time evidence are still required. Do not lower iso to
pretend the currently invisible floor spill is solved.
