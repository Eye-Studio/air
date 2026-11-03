# Same-Pixel Post History During Motion

## Defect And Change

The production post accumulator mixed the current, already optically processed
pixel with the previous output at the same coordinate. The ray eligibility
excluded the character, but ordinary surface motion was not rejected. A static
background receiving shutter radiance could also retain that radiance as a trail
in the following frame.

`shaders/webgpu/post.js` now rejects same-pixel history when the projected surface
displacement exceeds 0.01 render pixels/frame. The internal shutter helper returns
RGB plus history safety: stationary receiving pixels become ineligible when they
gather moving radiance. Both current and previous eligibility still gate mixing.
Alpha is a history mask, not visual opacity; presentation emits opaque alpha.

No resources, uniform offsets, dispatches, shutter RGB integration helpers or
synthetic-frame image-shift branch changed. This is conservative rejection, not
reprojection, TAA, new motion-blur integration or frame generation. Moving output
can expose more sampling noise until proper reconstruction exists.

## Actual Evidence

`tests/fixtures/post-history-before.wgsl` is the frozen production export from
335766be4. Normalized-LF SHA-256:
`10dffb923aee138ac1fb400f3a51e23f2217a2848e010626e5505d2011321c1e`.
The contract test protects its identity, the 208-byte/eight-binding ABI, unchanged
color helpers and unchanged synthetic-frame branch. It is not GPU evidence.

The manual `tests/post-history-motion-gpu.html` harness executes both real
production shaders at 64x16 RGBA16F. The first actual NVIDIA Ampere run passed
seven cases / 14 assertions, two pipelines, 12 dispatches, 13 readbacks, ten
owned resources, no compilation or validation errors. The 3072 single-frame RGB
components were bit-identical. All 24 discovered receiving background pixels
retained trails with the old shader; all 24 revealed clean background with the
candidate using actual GPU-copied histories. Static accumulation and a nearer
stationary occluder remained exact. Independent output/readback poison and an
omitted dispatch produced the required 4096 oracle failures.

Raw first-run report and viewport image:
`docs/evidence/post-history-motion-2026-11-04/`. Full-page screenshot capture
timed out; viewport capture succeeded without restarting the browser or GPU run.
Historical FBX warnings in the tab log predate this page; no new errors observed.

Reproduce in a new immutable local slot:

```text
node --test tests/post-history-motion-contract.test.mjs
node tools/stage-post-history-motion.mjs <absolute-new-directory>
```

Serve that directory through the existing trusted loopback HTTPS server, open
its index and click `Run post history GPU checks`. Import does not allocate GPU
work. This standalone page is not an application build or game FPS benchmark.

Private full suite: 3034 tests, 2999 pass, 35 optional skips, zero failures;
54.307762 seconds. Post-specific tests: three pass, optional external Naga skip.
Native offline Cargo check: pass, 16.90 seconds, 52 existing warnings. Pass
assembly succeeds; it is not pipeline/image/performance acceptance.

## Open Limits

The follow-up actual NVIDIA run passed eight groups / 29 assertions, 26 bounded
dispatches and 27 readbacks, still ten resources and no compilation/validation
errors. Added fractional-alpha and reset checks, adjacent half-float values
bracketing 0.01px, diagonal motion, phase-1/2 constant fixtures and a mode-1
moving-to-static transition with GPU-copied history. Raw boundary report and
viewport screenshot are retained beside the first report. The phase fixtures
verify local post semantics, not upstream resolved-motion metadata.

Worker source review found no definite ordinary phase-0 regression. Phase-1/2
resolved-motion metadata and full path accumulation still need integration
coverage. DOF/denoise can receive moving-neighbor radiance even
with motion blur disabled; that pre-existing history risk is not fixed here.
Moving reflection, caustic and volumetric radiance also need dedicated reactive
signals. No ordinary-scene quality, foreground FPS, native runtime, clean release
or public delivery acceptance is established by this bounded test.
