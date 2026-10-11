# Isolated Directional Ripple Spectrum (2026-10-11)

Coordinator review/GPU evidence supersedes worker-only checks below. This is
NOT imported by live water and NOT a delivered ripple feature. Codex specialist
Euclid4 completed three owned files/7tests, then closed; no Cursor job this turn.

Initial actual Vulkan/RTX3060Ti/NVIDIA617.14: local240words failed slope error
1.1306e-6; wide +/-4096 also failed. A compensated-FMA shader experiment still
failed wide (3.0368e-4 slope error) and was REMOVED. Do not rely on its arithmetic
under driver optimization or repeat it as an accepted precision fix.

Current method: `phasesAt({x,z,timeSeconds})` computes each phase in host f64,
reduces modulo2pi BEFORE f32 conversion, returns six frozen phases. Emitted
`airRippleSampleWithPhases` accepts these dynamic phases plus matching local
coordinate/time deltas, so rebasing does not require shader recompilation.
Caller MUST pair anchor phases and deltas coherently. Factory phase argument
range capped2^24; CPU finite +/-4096 domain is NOT a GPU accuracy guarantee.

Actual independent physical oracle uses original coefficients and full
anchor+delta positions/time, not the module's CPU sample nor quantized phase
result. `tools/ripple-spectrum-gpu-fixture.mjs`: local[-.75,.75] meters,
times0/.41/.9, five footprints60cases/240words PASS max3.4086e-7; anchor
corners +/-4096 with small.123/-.217/.41 deltas20cases/80words PASS max2.4214e-8.
Negating ONLY one gradient term, unchanged oracle, pipelineREADY then expected
FAIL. Raw wide-phase witness remains available with unchanged1e-6 gate.
These sampled domains are not a universal numerical certificate or M4 proof.

Current host8 ripple tests and2 fixture-contract tests PASS. Future integration
must propagate coherent phase anchors, local ray/surface sampling and footprint
through actual water geometry/normals with the same displacement derivatives;
do not simply overlay noise normals or claim breaking/spray/caustics delivered.
Artifacts `.air-agents/evidence/ripple-spectrum-*-20261011.{wgsl,json}`.

## Scope And Reproduced Gap

New shared module `engine/water/ripple-spectrum.mjs`, tests in
`tests/ripple-spectrum.test.mjs`. Not imported by any live renderer.
Source inspection finds the existing `engine/water/wave-model.js` has four
4/12/35/80 m gravity bands and fixed 12 m depth. Browser
`shaders/webgpu/ray-water.js` consumes `window.EngineWaterWaveModel`;
`native/tools/assemble-shaders.mjs` loads that same source, with build tracking
in `native/build.rs`. It does not supply centimeter/decimeter capillary ripples.
This additive candidate does not repair or claim to reproduce a visual bug.
No existing file, packet ABI, resource format, binding or pass dependency changed.

## API, Units And Invariants

- `createRippleSpectrum(settings)` returns frozen settings, frozen resolved
  coefficients, analytical `bounds`, validated `sample`, and `wgslSource(prefix)`.
- Six immutable bands: wavelengths 0.018/0.032/0.055/0.09/0.16/0.28 meters,
  authored directional offsets and phases; no random noise or global coordinates.
- Settings: strength [0,1], nonnegative finite windSpeedMps, windAngleRad
  [-2*pi,2*pi], maxHeightM [0,0.001] (default 0.0005), positive finite g/rho/sigma.
  Wind scales amplitude by min(speed/4,1); strength scales it linearly. This is
  an authored bounded energy envelope, not a measured wind-energy spectrum.
- Resolved amplitudes round downward to f32. Their sum cannot exceed the
  authored height budget, even at saturated wind. Strength zero, wind zero,
  or height budget zero gives exact positive numerical zero and a zero WGSL body.
- `sample({x,z,timeSeconds,footprintM=0})`: x/z LOCAL surface meters and time
  LOCAL seconds, each within +/-4096; footprint meters in [0,4096]. Rebase
  coordinates/clock with coherent phase compensation before exceeding these
  ranges; this module does not perform that compensation for callers.
  Return `{height, gradient:[dh/dx,dh/dz], hessian:[dxx,dxz,dzz]}` in meters,
  dimensionless slope, and inverse meters respectively.
- Each band uses phase `((qx*x + qz*z) - omega*time) + phaseConstant`.
  Attenuation is `(1-u)^2*(1+2*u)`, u=clamp((k*footprint-1)/2,0,1).
  It is monotone C1, fully resolved through k*f=1 and zero from k*f=3.
  The SAME attenuated amplitude feeds height, gradient and Hessian. Spatial
  derivatives hold footprint fixed; no footprint derivatives are included.
  Interference means absolute total height need not decrease monotonically.
- Global real-arithmetic bounds use resolved coefficients: height=sum(a),
  Euclidean slope=sum(a*|q|), Hessian operator norm=sum(a*|q|^2). They hold
  for every phase and footprint, including f32-quantized axes. Floating-point
  evaluation error is not included as a GPU conservative rounding certificate.
- `wgslSource('airRipple')` emits dependency-free `airRippleAttenuation` and
  `airRippleSample(localXZ:vec2<f32>,timeSeconds:f32,footprintM:f32)->vec3<f32>`.
  Result is (height,dh/dx,dh/dz). It embeds the exact frozen f32 coefficients,
  same scalar phase/attenuation/accumulation ordering, and no globals/bindings.
  Host MUST validate WGSL inputs using the CPU contract. Invalid GPU inputs
  are not silently sanitized. Prefix must start with a letter, alphanumeric only.

## Physics And Approximation

`deepWaterOmega(k,physics)` implements omega=sqrt(g*k+(sigma/rho)*k^3),
with k in inverse meters, omega radians/second, g=9.81 m/s^2,
rho=1000 kg/m^3, sigma=0.072 N/m by default. Positive finite overrides are
validated, including derived f32 phase-range representability for the factory.
The linear deep-water dispersion formula is supported by the primary research
paper [Kinematics of gravity-capillary waves above an evolving underwater current,
Journal of Fluid Mechanics](https://www.cambridge.org/core/journals/journal-of-fluid-mechanics/article/kinematics-of-gravitycapillary-waves-above-an-evolving-underwater-current/48EE4F55AF6B6EFE52493799B44F9650),
section2.1. Defaults are authored conventional fresh-water values, not a
temperature/salinity calibration. Ignored: viscosity, currents, finite depth,
nonlinear coupling, shoreline evolution, overturning/breaking, spray, foam and
caustics. The compact footprint taper is an anti-aliasing approximation, not
an exact pixel-filter integral or physical damping law.

## Reproducible Checks And Open Gates

`node --test tests/ripple-spectrum.test.mjs`: 7 PASS, no skips. Covers finite
and local-domain rejection, custom dispersion, coefficient determinism and
immutability, exact calm, directional rotation/time motion, central-difference
gradient/Hessian, global bounds over strengths/winds/directions/local positions/
times/footprints, monotone C1 band attenuation, and emitted WGSL source contract.
CPU uses JS double arithmetic on shared f32 coefficients; WGSL uses f32 and
driver transcendental operations. Source tests are NOT an executed WGSL oracle,
bitwise parity, Naga validation, GPU pipeline validation or visual acceptance.
No browser, full build, recursive delegation or GPU dispatch was performed.

Coordinator owns integration into main ray-water/direct-builder, actual GPU
positive/negative oracle, normals/intersections and footprint propagation,
combined-wave bounds, coherent local rebasing, near/far visual aliasing tests,
above/below-water optics, real frame cost and native/browser runtime acceptance.
