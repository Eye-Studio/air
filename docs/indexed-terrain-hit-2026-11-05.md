# Perspective Indexed Terrain Hit Screen

## Follow-Up: Shared-Edge Oracle Ambiguity

Later analytic-coverage inspection (same date) establishes that the first
rejection at pixel15,12 is an EXACT shared-edge tie for the ideal F64 ray:
triangles70 and71 both meet at distance20.089439344040866m. The old oracle picks
70 solely by iteration order; GPU normal matches71 within7.25e-8. Thus the
normal rejection is real under the original gate but is NOT proof of bad raster
coverage or a physically wrong normal. Earlier statements below identifying
snapping as the cause were an inference, not an isolated diagnosis. Keep them
as historical reasoning, not an established cause. Original thresholds and
rejected evidence remain unchanged. A geometric nearest-set oracle and canonical
F32 guard/tie parity are distinct requirements; neither may be assumed from the
single-winner F64 comparison. See successor terrain-analytic-coverage receipt.

## Decision

NOT accepted for game integration. Real RTX3060Ti/Vulkan617.42 execution
passes distance after a geometric correction, but fails the predeclared flat
normal oracle at snapped triangle boundaries. No default, ordinary shader,
native game, physics, deployment or quality threshold was changed. This is
not an Earth FPS fix and no timing claim is made.

## Implemented Boundaries

`rhi/pro-ray-projection.mjs` builds a camera-relative Float32 projection and eye
viewport matching the unusual primary Pro ray scale. Geometry must subtract the
returned Float64 origin BEFORE conversion to Float32. It includes framebuffer
coverage phase and explicit Y convention. Shared browser/native Pro compute use
the flipped convention; native legacy fragment assembly removes that flip.
The eight CPU tests include the actual pure native assembler rewrite, five
current coverage phases, eye offset, rotated/moving camera, near/far depth,
malformed inputs and a wrong conventional-scale mutation. This does not prove
actual host uniform values or native execution. Mirrored orthonormal bases are
allowed; the API is not a culling policy or a GPU coverage guarantee.

`shaders/webgpu/terrain-indexed-hit.mjs` is a separate, unused geometry-candidate
factory. It writes ONE RGBA32Float attachment: indexed winding normal.xyz and
positive metric ray distance. Uniforms are80bytes: camera-relative matrix plus
viewport xywh. Cleared zero pixels mean no candidate, NOT canonical hit0's -1
miss. The output is NOT yet an authoritative primary G-buffer. Actual global
roots, other objects and raw bodyDistance still need correct competing ownership.
It does not evaluate material or skip global queries.

The corrected fragment reconstructs the normalized pixel ray from projection
row constraints, then intersects it with the raster triangle's plane. Position
interpolation alone is insufficient: hardware subpixel snapping can move the
interpolated point off the exact ray. Perspective interpolation still lies on
the triangle plane. Derivative normal plus front-facing preserves indexed
winding, including the deliberately reversed control. This is pinhole only;
no lens origins or optical supersamples were implemented.

## Real GPU Results

`tools/indexed-terrain-hit-fixture.mjs` selects a real8x8-cell/32metre crop
(81vertices/128triangles) from the retained frame217 source, not synthetic flat
terrain.32x24 perspective pixels are checked against independent double-precision
Moller-Trumbore intersections of the ACTUAL uploaded Float32 vertices. Four
variants: reference, reversed winding, raised1metre, exact restored reference.
The existing headless `indexed-terrain-probe` executes each on the same device;
there is no native game restart or new window.
Executed probe EXE SHA256:
`695b0ced94e41643a69b96640d2d9999a99b690744b0f81f346ec8d76653b393`.

Original candidate used interpolated metric distance and an explicit translated
fixture matrix. It FAILED the unchanged1e-4metre gate (first observed error
0.0001109003m). Its original plan contains that original shader and is retained.
Successor uses the shared camera-relative matrix and plane/ray distance; the
same1e-4metre and2e-4normal-vector gates were NOT relaxed:

| Observation Across3072Pixels | Result |
| --- | ---: |
| Maximum metric-distance error | 0.000008074962m |
| Distance failures | 0 |
| Maximum normal-vector error | 0.001632692385 |
| Normal failures | 42 |
| GPU scope/uncaptured/loss errors | None |

At an original triangle edge, raster coverage can select a neighboring triangle
instead of the canonical ray's triangle. Accurate plane distance does not repair
that ownership. No unchanged warm rerun, larger tolerance or FPS trial is
authorized by this result. A future conservative/analytic coverage or explicit
edge fallback would be a DIFFERENT producer requiring its own complete ownership,
holes, occlusion, near-plane, stereo, normal and whole-cost gates. Do not assume
the earlier pixel-aligned orthographic depth result proves perspective ownership.

## Retention And Reproduction

Four compressed raw files in docs/evidence, prefixed indexed-terrain-hit:

| Uncompressed File | SHA256 |
| --- | --- |
| plan-20261105.json | 3c8094449322b460897bd22dc344b94093da73907b5b3961d14c3a3dadd7342c |
| report-20261105.json | d8c2606a51c5f446a9bf7131375057cf1b7cd14bc2254238e8b7ccd28d0c68c5 |
| plan-plane-20261105.json | be5d7acb01f32b2dfc7370ce76a87afaa335f288045a83cd722e2c75e3475617 |
| report-plane-20261105.json | 53cf5cd776050d40495ba8fccbb0adf6992a7874fcc9a97c466d0411635e1805 |

Generate current plan with createIndexedTerrainHitFixture(), write to a NEW
absolute path, run the existing indexed-terrain-probe with that plan and NEW
report path, then call analyzeIndexedTerrainHits. The expected CURRENT result
is rejection, not PASS. Keep old evidence immutable. Reports contain shader and
word hashes, not a self-reported input-geometry digest; the retained plan is
separately hashed and current plan reconstruction is asserted by tests.

New hit tests validate actual WGSL with Naga, bind current plan to frozen raw
evidence, demand rejection of the actual GPU normal failure, and independently
construct oracle words as an analyzer positive control. Rehashed poisoned normal,
NaN, incomplete and inert raised controls must reject. CPU synthetic words are
NOT GPU acceptance. Focused19testsPASS including Naga; full Node suite terminal
3603PASS24skip0fail (198.2705s), with AIR_WGSL_VALIDATOR set. No whole-game
performance evidence or new build required for these unused candidate modules.

One bounded Codex worker implemented/reviewed projection and native convention;
coordinator integrated it, corrected documentation, authored shader/fixture and
ran both actual Vulkan executions. Worker closed; no paid Cursor retry while
its model executor breaker remains active. Original product goal stays ACTIVE.
