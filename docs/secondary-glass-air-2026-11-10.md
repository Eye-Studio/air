# Secondary Glass Air: GPU Qualification

## Implementation And Invariants

`shaders/webgpu/secondary-path-atmosphere.mjs` composes finite air from the
stored continuation origin and distance. Already integrated sky misses must
not receive a second finite-air segment. The compact stored leg uses `hit`;
the full resolved record uses its existing Hit layout. No GPU ABI expansion.

`shaders/webgpu/secondary-sky-origin.mjs` and the finite-air transform reject
sources already adapted through `apertureStateCameraPos`. Apply both before
`adaptOpticalCameraStage`, otherwise camera aliases hide the origin mistake.
`aperture-lens-glass.mjs` accepts an optional pre-adaptation source transform;
default output is unchanged. The fixture's optional bounded variant bank uses
the same records, buffers and stages, not a replacement renderer.

## Executed Evidence

`tools/secondary-path-atmosphere-gpu.mjs` executes canonical compact leg
composition and actual atmosphere helpers for eight cases. Corrected finite
ground/orbit paths and sky misses match an independent relocated-camera
reference byte-for-byte. Short-path, medium-off, skip-atmosphere, apply-off and
gravity-reflection exclusions retain their original outputs. Water attenuation
is a negative sentinel, NOT water proof. Child 7632 exited 0 in 1.221 s with no
GPU errors. Archive `evidence/secondary-path-air-20261110/gpu.zip`:
SHA256 `3f0f2d66f965a2d683518962f2b0bb154c36da19f2b9154474635b8648ade418`.

`tools/secondary-glass-frame-gpu.mjs` executes primary geometry and all five
optical Glass stages at 96x64. This is an authored torus at **2 km** within an
Earth-radius atmosphere, NOT the production 200 km orbit. Only the fixture's
major-radius factory changes; intersection formulas remain canonical. The
body radius belongs to `characterParams.y`; `bodyCenterRadius.w` is camera
height and is uploaded from a double-precision radial calculation.

Child 27756 exited 0 in 24.987 s with no GPU errors: 3487 Glass pixels,
2312 sky legs, 8149 finite legs, 1198 changed RGB components. Geometry, leg
origins/directions/hits/weights, alpha and depth agree between variants.
`tools/pack-secondary-glass-frame-evidence.mjs` independently rebuilds every
executed stage and verifies raw records, images and domain metadata. Tests
reject rehashed metadata that mislabels this QA case as production orbit.
Archive `evidence/secondary-glass-air-frame-20261110/gpu.zip`, 1613576 bytes:
SHA256 `620a5a83a0dbba6b30918e19158ce136a3fb3514bf684dced741a46ec9e15f2e`.

The earlier near-vacuum fixture (child 424) failed its unchanged minimum
changed-RGB witness. It is retained under `.air-agents/secondary-glass-frame-
20261110`; it was not a driver failure, and its threshold was not relaxed.
Compilation timings are uncontrolled observations, NOT startup improvements.

`tools/secondary-glass-frame-preview.mjs` produces two panels from retained
RGBA16F outputs with identical exposure-one Reinhard+sRGB conversion. The
768x256 preview was inspected: the low-sample QA view is strongly noisy, with
no gross geometry displacement between panels. This is not a final-quality
image acceptance or a game screenshot; no browser/GPU rerun was required.

## Refactoring And Reproduction

`tools/helpers/wgsl-capture-functions.mjs` shares exact function-body source
comparison while ignoring only outside-body whitespace and function ordering.
`tests/helpers/glass-candidate-source-revision.mjs` strictly reverses the
reviewed optional API additions for historical authentication; unrelated drift
rejects. This preserves old evidence, not new execution of historical code.

The canonical render-validation skill is now a short routed entrypoint. Its
complete old text is retained in the dated implementation ledger with a test
for the original LF-normalized hash. Personal installed copies were not updated.

Focused checks:

```text
node --test tests/secondary-path-gpu-evidence.test.mjs tests/secondary-glass-frame-evidence.test.mjs tests/glass-candidate-source-revision.test.mjs tests/aperture-lens-glass.test.mjs tests/aperture-glass-evidence.test.mjs tests/secondary-sky-evidence.test.mjs tests/render-validation-skill-entry.test.mjs
```

Full `npm test` completed: 6663 tests, 6625 passed, 38 skipped, zero failures,
294.565 s. This ran before the standalone CPU preview helper was added; that
helper received separate CLI checks, not a second claimed full suite run.

## Open Gates

Candidate transforms remain OFF/unwired in ordinary browser/native rendering.
This qualifies neither water transport, point-terrain frames, gameplay images,
VR/Metal, full-scene FPS nor NVIDIA startup. No production deployment follows
from these probes alone. The user's daytime ground-stars report remains OPEN;
the stellar policy's passing tests do not reproduce that user's frame.
