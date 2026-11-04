# Canonical Fine Relief: Local Parent Bound

## Current Outcome

Published runtime `73860c6d124d715b7d0459ed3d3eb5d48fd50e3f` is verified.
Deploy `41779050144`: build-push job126406113486 and deploy job126407330242
both SUCCESS. Trusted independent `verify-web-release.mjs` checked public
revision, landing/game HTML, five bundle bodies and all four declared UI assets.
Public build time 2026-11-04T05:27:21.891Z; app.b7532ba180.js,
character.4a2db084e1.js, styles.be87a848e6.css. Public ordinary game menu was
opened in the SAME existing tab and had zero observed console errors.
This supersedes pending delivery notes below. No extra deployment/Telegram test
was run. This is delivery/menu acceptance plus the separate local GPU/image
gates, not measured public scene FPS, native runtime or full-goal completion.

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

## Normal Build Runtime Observation

The existing HTTPS server and Chrome tab were reused. Only new content-hashed
bundles and a private copied built HTML entrypoint were added to ROOT/dist;
ordinary `/ground/` and its manifest remain unchanged. Normal Earth boot reached
canonical-core-ready, reflection=ready, active Jolt collider, fine/point relief
and photographic atlas, with zero observed console errors. The stored camera
view was dark and intersected nearby house geometry: this is not accepted
visual-quality evidence. No source-level shader delta was introduced here.

The same tab now runs the built app's fixed daylight view at
`https://localhost:4173/tests/fine-local-bound-scene-20261104/?qa=planet-shadows&framePerf=1&gpuPassPerf=1`.
Latest observation: 71%, boot phase 17/24, reflection pipeline warmup 182.9 s,
zero console errors. This is a confirmed live pending compilation, not a final
image, failure, or reason to restart. This QA view disables normal progressive
core loading. Ordinary automated frames ran around 1 Hz; an independent
`nvidia-smi` sample showed RTX 3060 Ti P8 / 210 MHz. No target FPS or whole-scene
performance improvement is claimed from this run. Resume the same live tab.

Source/checks/observed GPU result are pushed to
`codex/fine-relief-local-bound-20261104`. Main/public promotion is not done.
Last confirmed public runtime remains `faa980c0`, Deploy 41740012742 success.

### Final Daylight Startup Gate

The SAME pending compile completed without restart. Actual console reports:
glassSolarLighting 111220 ms, specularPrepare 40 ms, specularExpand 13026 ms,
specularLighting 26820 ms, specularSolarLighting 112250 ms, specularCompose 47 ms.
These are observed pipeline-preparation durations, not isolated compiler CPU
measurements or proof that the local-bound change improved compilation.

Final fixed daylight image was inspected: house, reflected spheres, ground,
sky and shadows present; no new gross geometry corruption observed. Status
confirms atmosphere=ready, reflections=ready, Jolt terrain active and four
prepared photo layers. Console errors remained zero. This closes the bounded
startup/image sanity gate, not all-world visual quality or a matched A/B frame
performance claim. The normal Earth boot was separately verified above.

Independent shader specialist confirmed the expensive reachable Solar closure
and the QA's requested-reflection barrier. No materially new speedup candidate
was established beyond previously closed experiments; do not repeat those
splits merely to reduce source length. Shared builder is also used by native.
This remains a serious open compilation/performance issue, not a solved one.

Source-review detail: `shaders/webgpu/ray-pass-manifest.js` assembles tiled
Specular, splits local/Solar, optionally compacts dry records and prunes reachable
helpers. The Solar MISS closure retains sky integration, 12 sun-optical-depth
samples and their body-occlusion/relief queries; HIT retains directional shadows,
atmospheric sun color and night/city tail. Scalar visibility already avoids
normal reconstruction. This is source reachability, not measured attribution
of compiler-internal time. Native consumes this same manifest through
`native/tools/assemble-shaders.mjs` and `native/src/gfx/pro_transport.rs`.

## Promotion And Delivery

2026-11-04 later trusted HTTPS manifest observation: public build-info now
reports exact clean73860c6d124d715b7d0459ed3d3eb5d48fd50e3f, built
2026-11-04T05:27:21.891Z, app.b7532ba180.js/character.4a2db084e1.js.
This supersedes the pending observation below for manifest publication only;
this check did not re-run CI, hash every asset, inspect a new live scene or
measure FPS. No fresh deployment was triggered by that observation.

Source was fast-forwarded to main at
`73860c6d124d715b7d0459ed3d3eb5d48fd50e3f`, without importing the experimental
LOD tree. Deploy run `41779050144` is confirmed in progress; build-push job
`126406113486` is building the frontend image. No manual retry or extra Telegram
test was sent. Do not call this public delivery until that run and actual public
HTTPS provenance/assets are checked.

Local HTTPS ordinary entrypoint now serves the already checked artifact
`635e30738229d6a4e4838a12dea0d2ccbab43e25`, dirty=true, with exact bundles
app.99f2c38171.js / character.4a2db084e1.js / styles.be87a848e6.css. Those are
the unchanged built runtime sources in promoted73860; later changes are evidence
and skills. Prior local HTML/manifest were saved under
`ROOT/dist/tests/before-fine-bound-promotion-20261104/`; no server restart or
asset rewrite was needed. Existing Chrome tab returned to ordinary `/ground/`
menu successfully, with no new console errors. The QA scene is no longer running.
