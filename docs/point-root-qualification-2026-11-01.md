# Stored-Frame First-Root Qualification

## New Method

This follows the completed adaptive-mesh and worker gates, not an unchanged
cube-density, local DDA/BVH or mixed-interval root-cost retry. A raster hit does
not establish nearest terrain by itself. This step implements and measures a
different prerequisite: monotonicity and pure-point ownership over the WHOLE
ray prefix, followed by a real sign-changing bracket around a measured seed.
Nothing changes ordinary primary rendering, defaults, normals or physics.

`engine/terrain/point-frame-segment.mjs::boundPointFrameSegment` encloses the
actual stored PointHeightFrame expression and its parameter derivative,
including anchor.w, local axes, rationalized meridian correction and both
angular projections. Algebraic intervals round outward to neighbouring f64
numbers. sqrt/atan widening is an eight-ULP heuristic, NOT certified libm
accuracy and NOT an enclosure of continuous GPU-f32 execution. Uncertain
positive denominators return null; malformed/shared/unbounded inputs reject.

`engine/terrain/point-root-qualification.mjs` composes those intervals with
signed bilinear height-partial ranges from every overlapped source cell and
the derivative of the canonical rationalized radial altitude. The latter is
algebraically `sqrt((R+cameraHeight+vertical)^2+tangentSquared)-R`, also for the
stored almost-unit camera up vector. Eight segment subdivisions must all remain
strictly in weight=1 point support and have negative field-derivative upper
bounds. A positive starting field and outside->inside bracket then yield one
continuous-model root. Twenty-four bisections refine it. Source work is bounded;
uncertain domain/rate/bracket, exhausted work and v4 composition fall back.

Independent review caught ordinary-rounded field derivative composition in the
first draft. Final composition, source differences, radial coefficients and
derivative division now reuse the outward interval operations. This does not
turn heuristic transcendentals into a formal certificate. The API explicitly
returns `continuous-model-candidate`, never a primary-admission permission.

## Actual Canonical GPU Observation

`tools/point-root-qualification-fixture.mjs` authenticates the previous adaptive
GPU report and reconstructs its mesh inputs before selecting 48 near /41 far
raster rays on a64pixel grid. These are authored cameras, NOT captured gameplay
rays. The seed-source report SHA is
`e6e9b93af0c651ebb2a194571e0f05c70e054884856f8361274982ff909dcc68`.
Same ETOPO/fine602/Copernicus513 composed v3 field; each camera gets a real
camera-rebased packet. The exact full canonical global-relief WGSL and shell
function are assembled, not a substitute CPU root or constant parent. GPU
receives f32 ray directions, settings, seed and bracket endpoints.

One real Chrome pipeline creation took8271.9ms; shader SHA
`c048be2798f9ee4c3fc040e3bced17d4ee25333d5f33d7839fe039477405ad40`.
This is a diagnostic creation observation, not controlled cold compilation or
game startup/FPS. Raw per-ray output has a marker, query index and seed echo.
Omitting dispatch preserves all NaN poison words (576near/492far); real dispatch
returns all finite marked output with errors0. Buffers are disposed and the
existing tab returned to the public menu; no extra server/window was launched.

| Measured Quantity | Near48 | Far41 |
| --- | --- | --- |
| Continuous-model candidates | 48 | 41 |
| GPU bracket-sign failures / canonical misses | 0 /0 | 0 /0 |
| Max stored projection CPU/GPU difference, cells | .000024564 | .000024265 |
| Max refined distance CPU/GPU difference, metres | .00142117 | .00250518 |
| Max GPU refined field residual, metres | .000976563 | .001953125 |
| Max canonical-to-refined distance difference, metres | .05390096 | .09143066 |

All89 canonical distances were EARLIER than the refined zero: differences range
[-.053901,-.000945]near /[-.091431,-.004028]far. The canonical algorithm returns
inside a field-tolerance band (`max(.05,abs(t)*1e-6)`), not necessarily at the
geometric zero. Do not demand bit equality to that return or silently label the
observed distance shift a fixed image. The GPU bisection is diagnostic and
unconditional; analyzer separately exposes sign failures/misses. It never
converts those metrics into a primary-acceptance PASS.

There is another model distinction: CPU camera up is normalized in f64 then
frounded; WGSL normalizes the stored body vector through GPU arithmetic. Sample
agreement does NOT prove those expressions identical or bound all f32 roundoff.

## Retained Evidence And Checks

`docs/evidence/point-root-qualification-2026-11-01/` retains raw report, analysis,
exact executed fixture/packet/ray/settings buffers, HTML and generated WGSL.
Final CPU outward-composition hardening happened AFTER GPU execution. Analyzer
rebuilds current source/mesh/packet/ray identities and allows only CPU inspection
metadata to differ from the executed fixture; any executed input mismatch
rejects. It hashes the ORIGINAL executed JSON and reanalyzes final CPU bounds.
Shader/packet/rays did not change, and all89 remain model candidates. This is
not a final-source GPU execution claim for the CPU algebra.

Independent Codex worker implemented projection intervals/tests and reviewed
the coordinator's signed-field composition/fixture. Coordinator fixed the
rounding gap and owns GPU execution/analysis. Existing paid Cursor breaker
retained; no paid retry or extra agents. Twelve focused tests PASS, including
dense coordinate/derivative samples, nonunit/reversed rays, rebases, nonorthogonal
axes, steep opposing slopes, core/v4/work-budget fallback and forged/missing
GPU provenance/markers. Full2870tests:2844PASS/0fail/26skip/77.897s. Assembly
PASS; native offline check PASS.36s/52warnings, not native runtime acceptance.
Candidate build PASS114.0s, revision4c2f8eb1 with local changes,
app1e1208b365/character1b9d9fe04d/stylesbe87a848e6. Not clean-release evidence;
ordinary local HTTPS and public runtime remain unchangedf5c14.

## Next Admission Gate

This observation is complete: do NOT rerun the same89rays or standalone worker/
raster gate unchanged. No main/public/default promotion or FPS claim.
An actual QA primary candidate still needs conservative frame/coverage guards,
canonical fallback and ordinary nearest-object competition. A continuous model
alone does not prove a first hit under all GPU-f32 evaluations, a nearer
outside-domain/blended root, normals or image equivalence. Preserve source,
camera, rebase, AA and eye identity. Require moving-view HDR/image and whole-frame
cost gates, including grazing/core boundaries/v4 exclusions, before rollout.
The qualifier's source-cell scans and interval arithmetic are CPU diagnostics;
do NOT put them into each render pixel or repeat its source snapshots per frame.

```text
node tools/point-root-qualification-fixture.mjs stage <served-dir>
node tools/point-root-qualification-fixture.mjs analyze <raw-report> <executed-fixture>
node --test tests/point-frame-segment.test.mjs tests/point-root-qualification.test.mjs tests/point-root-qualification-analysis.test.mjs
```
