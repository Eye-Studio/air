# Color-Field Surface Tension Prototype

Standalone numerical investigation, not a game fluid fix or runtime default.
Model: [Mueller, Charypar and Gross2003](https://matthias-research.github.io/pages/publications/sca03.pdf),
equations15-19. Density is independently estimated by the Poly6 kernel; the
color field uses neighbor volume m/rho_j, not an arbitrary rest-volume force.

- rho_i = sum_j m W_ij, in kg/m3.
- n_i = sum_j (m/rho_j) grad W_ij, in1/m.
- lap_i = sum_j (m/rho_j) lap W_ij, in1/m2.
- Force density = -sigma lap_i n_i/|n_i|, in N/m3.
- Acceleration = force density/rho_i, in m/s2; sigma in N/m.

Self terms contribute density/laplacian but zero gradient. Below the authored
normal threshold (1/m), zero sigma, or an isolated zero normal, return zero.
No time-step multiplier belongs in the force calculation. Later integration
must account for dt, capillary stability and collision constraints explicitly.

The independent f64 oracle expands the physical Poly6 polynomial in meters;
GPU implementation uses normalized r2/h2. This keeps comparison independent of
one shared arithmetic implementation. Prototype work is bounded all-pairs at
512particles, not the production8192particle spatial-hash solver.

## Non-Conservation Finding

Symmetric pair attraction balances, sigma scaling is linear, and doubling
length and increasing mass eightfold produces a quarter of the acceleration.
The asymmetric points [0,0,0], [.007,0,0], [0,.010,0] with h.016, mass.000512,
sigma.0728 produce net force [.000518537,-.000018364,0]N (center-of-mass
acceleration about.3378m/s2). This is a discrete CSF momentum defect, not a
floating-point residual. A unit test deliberately exposes it; no mean-force
subtraction or force clamping is used to hide the error.

Do NOT activate this model in the cup to claim realistic pooling. Next physical
implementation needs a conservative surface-force/stress discretization and
momentum/angular-momentum, timestep stability, free-surface volume and visible
pour gates. The old iso/support values must not be changed as a cosmetic fix.

## ABI And Numerical Gates

32B uniform: u32[count,maxVisits,0,0], f32[h,mass,sigma,normalThreshold]. Six
storage bindings: positions, densities, candidate acceleration, atomic status,
published acceleration, frozen acceleration. Four barrier-separated phases:
clear, density, force, publish. Sticky failure rolls back the entire public
array, including inactive tail. Output fourth component is zero, not mass.
No particle/velocity state is changed by this standalone force prototype.

15fixtures include isolated/symmetric/asymmetric/separated particles, zero
sigma, threshold suppression, empty input, actual483particle cup seed and
malformed/budget rollback including a512float inactive tail. Actual Vulkan
RTX3060Ti execution passes all15 against the independent oracle, maximum
acceleration component error9.4391e-6m/s2 with unchanged1e-5+3e-5relative tolerance.
Suppressed vectors/fourth components are exact zero; active symmetric zero
components use numerical tolerance, not a false bit-exact cancellation claim.
Density/force record and all-pair visit counts must match, not merely be nonzero.
The authored case executes233289force visits. No timing/FPS acceptance claimed.

Codex Hubble implemented only the128line WGSL and126line Rust probe. Coordinator
reviewed files, added independent CPU/fixture/physical-unit/momentum tests and
executed the real Vulkan pipelines. Native feature-off Cargo build succeeds;
default Jolt dependency setup still lacks shell CMake. No live worker remains.

```text
node native/tools/liquid-surface-tension-fixture.mjs .air-agents/liquid-surface-tension.json
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-surface-tension-probe
native/target/debug/liquid-surface-tension-probe.exe shaders/compute/liquid-surface-tension.wgsl .air-agents/liquid-surface-tension.json .air-agents/liquid-surface-tension-results.json
node native/tools/liquid-surface-tension-fixture.mjs .air-agents/liquid-surface-tension.json .air-agents/liquid-surface-tension-results.json
node --test tests/water-surface-tension.test.mjs
```
