# GPU Rational Altitude Envelopes

## Method

OFF shared source `shaders/webgpu/radial-altitude-bounds.mjs` follows the existing
camera-relative rational altitude graph, NOT length(worldPosition)-planetRadius.
Normalization, position construction, tangent projection, numerator, root and
division use the shared finite interval core. Repeated self-dot/square values
are narrowed only to nonnegative. Unsupported normalization, arithmetic or input
domain yields invalid(1,-1), never an altitude or miss.

`airIvAffineVertical` is INTERNAL: its radial wrapper admits finite supported
time0..1e7, radius1e5..1e8 and camera height[-12000,1e7]. Origins/camera positions
are bounded to1e8 and direction components to2 in the affine helper. Do not call
the helper independently without the wrapper's time/domain admission.

The ideal vertical keeps common time: dot(origin-camera,up)+t*dot(direction,up),
with full up intervals in both coefficients. Additional source-construction
reserve64u*scale +256minNormal*(scale+maxT+2) exceeds declared gamma16 and covers
direction-input flush amplified by time. Dot reserve128u*dotScale plus
512minNormal*max(1,dotScale,displacementScale) exceeds gamma32 and covers up-input
flush amplified by unweighted displacement. Construction uncertainty is weighted
by maxAbs(up), preserving its cross-term. Upper reserve evaluation and final
expansion use conservative interval operations, not unprotected F32 arithmetic.

Independent Codex review found no concrete under-enclosure within the declared
wrapper/operation contract. This is NOT the same tightness model as CPU midpoint
affine bounds: independent interval coefficients may lose correlations. Up
intervals must enclose the source normalize implementation. This component is
not a universal proof of every backend's compiler/normalization algorithm.

## Actual Evidence

Dawn D3D12 / RTX3060Ti owner26952 terminal0,4152.189ms wall; module/pipeline API
preparation2886.176ms NOT frame time, cold startup or cross-device guarantee.
All12owned buffers released, no shader/validation/device errors. Three actual
496B uniform cohorts are captured and authenticated: real,toy,invalid.

2462contexts:
- 2461GPU-bounded segments;12305scalar altitude values enclosed.
- Five negative below-datum samples and12300positive values retained.
- All12305finite scalar records byte-exact to independent earlier RTX altitude
  evidence. The invalid zero-normalization cohort remains UNKNOWN; no claim
  about NaN bit identity or meaningful scalar altitude there.
- Real rays include near/far/narrow/full275km spans. Toy controls cover radial,
  below-datum,tangent and far-radial paths. This is sampled numeric validation,
  not certification of every interior value or a completed terrain query.

Archive `docs/evidence/radial-gpu-bounds-20261112`,243326B,
SHA256eca7c185b6492fb232644effe3c8b5224f75bb56e2b3d3a8574dea80c6843326.
`tools/radial-gpu-bounds-evidence.mjs` rebuilds actual metadata/inputs/WGSL and
checks raw outputs against reconstructed bounds and independent scalar recording.
Negative tests reject narrowed bounds, changed finite scalars, allUNKNOWN,
changed UBO/source/input/upstream contexts and missing resource release.
15focused tests pass, including preceding GPU sampler and interval-core tests.

## Prepared Actor-Moat Module

Worker additionally implemented OFF `shaders/webgpu/point-mask-bounds.mjs`.
It requires interval core and coordinate bounds; admits dimensions3..1025 and
integer moat1..64. It bounds clamped outside-axis distances, nonnegative squared
length, conservative upper sqrt when the range includes zero, and smoothstep.
Wholly inside coordinates return exact mask0 by source identity; output polynomial
is NOT clamped to[0,1]. Invalid input/operations remain UNKNOWN. Four source/CPU
reasoning tests pass. This module has NOT been GPU-compiled/executed/qualified;
do not label those four tests GPU or composed-field acceptance.

## Next Gates

Qualify actor moat on GPU, then parent ERP/fine sampling and final signed-weight
composition. Only a bound on the WHOLE field supports positive-cover traversal.
After completed-query controls, require full-RHI image/cost and ordinary Rocket
FPS acceptance. Neither current module is registered or deployed; broad original
performance/startup/visual/mobile/native/XR goal remains ACTIVE/incomplete.
Mobile355e83811 ancestry preserved; browser tabs/settings untouched.

```text
node --test tests/radial-gpu-bounds-evidence.test.mjs tests/point-mask-bounds-source.test.mjs
node tools/radial-gpu-bounds-gpu.mjs <dawn-index.js> <new-output-directory>
```
