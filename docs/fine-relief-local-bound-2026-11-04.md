# Canonical Fine Relief: Local Parent Bound

## Implementation

Commits `4d1db05b8` and `635e30738` change the canonical shared source, not the
isolated LOD research renderer. `engine/terrain/global-relief.mjs` owns decoded
fields through a private WeakMap and exposes a conservative support-texel height
range. Half-cell neighbors, longitude wrapping and polar means are included.
Preparation scans at most 4096 support cells by default; larger domains use
cached whole-source extrema. There is no extra per-ray scan or height copy.

`engine/terrain/fine-relief.mjs` uses this local parent range for the fine blend
gradient. Unowned source adapters retain whole-parent contrast. Its lower radial
domain covers both CPU radius and uploaded F32 radius; the parent tangent slope
is rescaled to that domain. The existing 1.0002 guard remains and the final
positive scalar is rounded outward to F32. Only packet word 6 changes: heights,
sampling, other words, shaders, bindings and the 192-step budget are unchanged.

This is an engineering bound, not a complete GPU arithmetic-error certificate.
It does not install coarse geometry LOD or solve the full Earth performance goal.

## Reproducible Checks

- `node --test tests/fine-relief-local-bound.test.mjs`: 15 independent tests
  cover radius rounding, local ranges, dateline/poles, budget fallback, ownership,
  legacy height/packet parity and finite-difference gradients.
- `node --test --test-concurrency=2 tests/*.test.mjs`: 2958 tests, 2920 pass,
  38 skipped, zero failures, 144824.583 ms. Skipped tests are not acceptance.
- `node native/tools/validate-pro-passes.mjs`: all listed passes assemble.
  Assembly is not GPU compilation or execution.
- `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`:
  passed with 52 warnings, 18.90 s, using the existing shared target directory.
  This is build/Naga validation, not native runtime parity.
- Independent read-only Codex review found no concrete conservative-range or
  source-compatibility defect within the two modules and new regression tests.
- `npm run build`: passed, actual bundle build 93.9 s, artifact revision
  `635e30738229d6a4e4838a12dea0d2ccbab43e25`, dirty=true (local logs/docs).
  Missing generated `pkg` inputs were copied from the existing ROOT package;
  its `physics_wasm` source diff against this baseline was empty. This verifies
  packaging with reused WASM, not a clean rebuild of the physics module.
  Ordinary source/assets between the prior `faa980c0` runtime and baseline
  `afac3d360` have no diff in engine/shaders/assets/physics/HTML/CSS.

## Actual Browser GPU Regression

Run `node tools/stage-fine-relief-local-bound-qa.mjs <new-absolute-directory>`
and serve that directory through trusted local HTTPS. The stager verifies pinned
global/fine assets and the captured legacy packet, reconstructs the old formula,
and verifies all words except 6 are bit-identical. It uses actual shader
factories with diagnostic query counting, not a replacement intersection model.

Observed in the existing Chrome tab at
`https://localhost:4173/tests/fine-local-bound-20261104/`:
The observed report is transcribed in
`docs/evidence/fine-local-bound-gpu-20261104.json` with its exact fixture hashes.

| Check | Result |
| --- | --- |
| Rays (four captured witnesses plus 17x17 limb rays) | 293 |
| Previously successful hits lost | 0 |
| Previously missed hits recovered | 4 |
| Total counted queries, legacy / new | 4884 / 4709 |
| Captured witnesses, legacy queries | 193 each, exhausted |
| Captured witnesses, new queries | 169, 169, 169, 170 |
| Legacy / new bound | 2.1411027908325195 / 1.8607951402664185 |
| Maximum mutually successful root-parameter delta | 10 m |
| GPU validation errors | 0 |

Legacy packet SHA-256:
`7360b98eec7e427f386068ecc49e114c4cfc7cccb6a37557fa5f8e742c7bc3c9`.
New packet SHA-256:
`2b58599e32c8809185b68192b77a98bfb0b542c03a35914b0428bae7e00933a9`.
Diagnostic shader SHA-256:
`c1125e6449d753acd2ef77ecd9d5267860b880aa9455f370434a5696a685844f`.

The recovered roots have field residuals 13.72--14.62 m within the existing
tracer tolerance; 5 km farther, field values are -199.78 to -348.75 m. The
3.58% query reduction on this bounded workload is not a frame-time/FPS claim.
Ordinary scene images, full-frame cost, native runtime and public delivery
remain separate acceptance gates.
