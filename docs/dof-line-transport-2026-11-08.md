# Optical Line Transport Qualification

The optional dry optical transport graph now admits an explicit boolean
`lineLighting`. World, water, clouds and deferred sky remain unsupported.
No shader stage, record layout or ordinary renderer activation was added.
Direct, Specular and Glossy retain 16/384/1120-byte continuation records.
Canonical finite line lights use binding 12, 48 bytes per authored lamp;
count is uniform word 90. Endpoints remain render-origin-relative positions.

## Executed Evidence

`tools/optical-line-transport-gpu.mjs` ran each role separately at 32x16 with
the real 94,800-triangle actor and two colored finite-radius line lamps.
The reference uses the canonical lighting code with CPU camera rays derived
from the saved primary lens samples. It is not an independent light integral.
Specular/Glossy input HDR is fixed, not a complete chained frame.

| Role | Maximum RGB difference | Wrong-ray pixels | Lamp contribution |
| --- | ---: | ---: | ---: |
| Direct | 0.00006103515625 | 11 | 0.114990234375 |
| Specular | 0 | 89 | 2.341064453125 |
| Glossy | 0 | 58 | 0.0469970703125 |

Tolerance stays abs 0.004 + rel 0.004. Captures have no GPU errors; all HDR
channels are finite. Independent receipt checks also compare alpha and require
lamp contribution on non-emitting receivers (315 available), plus actual actor
visibility (26 pixels). This does not independently qualify diffuse irradiance,
character shadow shape, or continuous line-light penumbrae.

Archives: `docs/evidence/optical-line-{direct,specular,glossy}-20261108`.
The initial Glossy fixture incorrectly disabled Glossy; it failed sensitivity
and was rejected. Corrected runs use separate checked output directories and
capture the exact executed tool source. No tolerance was relaxed.

The point-default managed 74-frame graph retained all 105 raw readbacks and
74 sample hashes exactly. `optical-line-default-qualified-20261108` adds the
missing previous-geometry source pin to the same execution, not another run.
Historical sources remain immutable; only explicit GPU-requalified revisions
are accepted by `tests/helpers/optical-source-requalification.mjs`.

## Browser Buffer Compatibility

`previous-geometry.mjs`, `optical-pose-history.mjs` and
`webgpu-optical-character-inputs.mjs` positively require `ArrayBuffer` backing.
They no longer evaluate an absent `SharedArrayBuffer` global on non-isolated
pages. Actual shared buffers still reject. The no-global test exercises both.

## Acceptance Limits

18 actual WGSL modules pass standalone Naga. All three roles executed on GPU.
The full Node suite passes 5,002 tests, with 38 skips and zero failures;
shared pass assembly also passes. Historical receipt source checks now follow
the explicit authenticated point-default requalification, not blanket drift.
Production web build and offline native Cargo check pass (existing warnings).
Neither establishes ordinary scene image quality, game FPS or native parity.
The user's screenshot still shows the ordinary 3/1/16-tap HDR gather copying
whole silhouettes and shadows. It remains an OPEN defect, not fixed by this
qualification. No public activation or deployment occurred here.

Before activation, integrate and validate ordinary full-BVH primary, scene
bindings, complete line-lit graph, output/history ownership and physical sample
demand. Capture the same screenshot scenario and frame time. Never present a
smaller aperture, disabled effect or shifted sharp image as corrected bokeh.
