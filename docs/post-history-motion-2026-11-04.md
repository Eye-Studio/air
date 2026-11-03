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

## Clean Integration

Selective clean commit c61f99ca contains only this correction and its evidence;
the private terrain accelerator and camera driver are not imported. Clean full
suite: 2922 total, 2877 pass, 45 optional skips, zero failures, 42.784982 seconds.
Clean native offline Cargo check passes in 16.20 seconds with 52 existing warnings.

Local packaging initially lacked ignored prepared inputs. Reused the existing
verified ETOPO tiles-60s and BMNG tiles-lod packs through supported asset junctions.
Stopped the two owned redundant download/cook processes after identifying their
exact process/parent IDs; retained partial BMNG output in the clean worktree
`.post-history-partial-tiles-lod`, without altering donors. The runtime packager
intentionally refuses a junction at pkg: use actual copies of physics_wasm.js and
physics_wasm_bg.wasm there, not an undeclared link. The prior link is preserved as
`.post-history-pkg-donor-link`. These are environment inputs, not source fixes or
evidence of newly built physics. Final `node tools/build.mjs` passes in 107.1s:
app22eafe0dd7, character e6e204e115, styles be87a848e6. Manifest marks c61f99ca
dirty because this receipt was being updated; tracked runtime source has no
diff from c61f99ca. Do not rewrite that provenance or call it a clean CI build.
The complete prepared-input hooks had passed before the packaging repairs.

Code-only immutable app staging reuses ROOT assets at
`/tests/post-history-app-20261104/`, without replacing normal entrypoints.
Actual ordinary Earth startup reaches resident terrain, ready atmosphere and
ready primary reflections, switches camera mode and exits to menu without new
console errors. Lab re-entry displays the astronaut/room and exits loading.
Retained lab screenshot/DOM are smoke evidence, not motion/HDR/FPS acceptance.
Night Earth was nearly black with a close character view; the old public-code
control app769946893e on the same local origin also displays the near-black
night scene. These are not matched-pose/color golden images, and the candidate
first capture's partial character silhouette remains unaccepted visually.
Repeated candidate startup displays a complete torso/head/legs, but this is not
an animated-silhouette acceptance. Candidate error log is empty. Both normal
scene transitions return to menu successfully. The targeted history correction
is eligible for publication on its numeric regression and integration smoke
gates; this does not close the unrelated night/camera/character quality gates.

## Remaining Integration Limits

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

## Delivered Separately From Broad Visual Acceptance

After repairing runner disk exhaustion, normal Deploy41736900566 succeeded for
39936108ea619e505b44fd0b0a33590a9a2f9c85. Exact public release/bundle/UI hashes
and published browser menu/errors were independently verified; normal local
HTTPS4173 serves the same verified files. Details and raw receipts:
`docs/runner-disk-recovery-2026-11-04.md`. CI app757da64f35 is not the earlier
dirty local smoke artifact22eafe0dd7. Publication does not close the motion/HDR,
reactive-neighbor, animated-silhouette, foreground-FPS or frame-generation gates.
