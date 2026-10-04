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

This implements only one fluid-vapor phase with no boundary contribution.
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

## Next Acceptance

Couple pressure and surface energy, measure capillary timestep/stability,
droplet volume and curvature response, then run the actual moving-vessel/floor
pour and reconstruct evolving surfaces. Boundary wetting/contact angle and
two-way rigid reactions remain absent. Actual images, browser/native integration
and matched GPU frame-time evidence are still required. Do not lower iso to
pretend the currently invisible floor spill is solved.
