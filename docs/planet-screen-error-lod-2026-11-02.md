# Planet Primary-View Error LOD

## Status And Purpose

Preparation-only geometry implementation on `codex/planet-screen-error-lod-20261102`,
based on research2b0ff587d. This is NOT a new default, public FPS fix or renderer
integration. It does not reopen the unchanged coarse-mesh or curved-range GPU
trials. The original game/world/native/water/VR/performance goal stays open.

The old whole-globe cover selected one fine camera cell but kept unrelated cube
faces at level0. Its actual flat-sphere chord error reached21.86km, so valid
topology/upload was insufficient for world/ray authority. The new path chooses
LOD from a positional error bound and the supplied primary views BEFORE cooking.
Invisible primary-view regions may remain coarse. This explicitly does NOT
waive the old universal1m/world-ray gate: this view-specific mesh cannot replace
canonical shadow, reflection, physics or other-view queries merely because a
primary-view projection bound passed.

## Implementation

- `engine/terrain/planet-screen-error.mjs`: bounded cube-cell geometry/projection
  calculation and deterministic2:1 full-cover planning.
- `engine/terrain/planet-screen-error-cover.mjs`: cooks the selected stitched
  topology through existing `createPlanetMeshCover`; rejects a topology mismatch.
- `tests/planet-screen-error.test.mjs`: independent packed-geometry/projection,
  seams, multi-view, source/generation/input and budget checks.
- `tests/planet-screen-error-cover.test.mjs`: actual cooker and failure-before-
  sampling checks.
- `tools/check-planet-screen-error.mjs`: reproducible CPU flat cases and pinned
  real recorded source budget probe. No GPU or frame-time output.

Views use body-centered f64 position in metres, a nonzero forward vector,
vertical FOV in degrees, and actual primary viewport width/height. Up/roll are
not required because the conservative view cone encloses all four corners.
Up to8 views are evaluated jointly, not one eye silently chosen over another.
Inputs are snapshotted before any source callback. Sparse arrays, accessors,
nonfinite/overflowed directions and invalid dimensions reject.

The immutable source provider supplies radius, generation and whole-cell
minimum/maximum radial heights. Its generation must match every query. Those
enclosures and the relief sampler MUST describe the same immutable field: the
wrapper cannot establish this from matching strings. Vertex-only samples do
not bound an unsampled peak. No automatic source acquisition runs here.

## Bound

For one convex cube-face rectangle, let m be the minimum norm of its raw cube
coordinates. Every straight segment stays in the rectangle, so the derivative
norm of q/|q| is at most1/m. The cell cap and microtriangle angular diameters
are bounded by their respective raw-coordinate distances divided by m.
This tightens the initial valid but wasteful m=1 bound without changing quality
thresholds or increasing the512-leaf budget.

Positive radial triangle vertices lie in the resulting angular cap. A radial
intersection of their convex triangle cannot fall below rMin*cos(theta) or
above rMax. The conservative positional allowance combines the entire height
range with rMax*(1-cos(theta)); the implementation uses2*sin(theta/2)^2 to avoid
small-angle cancellation. A local-f32 packing reserve and f64 arithmetic margin
are added. This is positional/Hausdorff geometry error, NOT a bound on grazing
ray t, shading normals or GPU shader arithmetic.

A containing ball and radial shell give a lower bound on eye distance. A
separated ball outside the full viewport cone has no primary-view demand.
Otherwise angular displacement is bounded by asin(positionError/distanceLower).
The perspective derivative bound includes off-axis secant-squared growth at
the viewport corner plus that displacement; a simple focal*error/range formula
is insufficient. Zero/inside distance remains unresolved, never falsely zero.

Requests refine only unresolved cells; the existing planner balances/stitches
all face seams. Leaf/level/payload failure throws without returning a partial
ready cover. Planning finishes before any mesh sample. The functions are
synchronous PREPARATION work, not suitable for an unbudgeted frame callback.
No hysteresis, async moving-view owner, GPU publication or retirement is added.

## Executed CPU Evidence

Final `docs/planet-screen-error-tight-report-2026-11-02.json`, 1280x720/60deg,
cells16, <=512leaves, <=0.75pixel target. These are CPU geometry figures, NOT FPS:

| Flat sphere view | Chunks | Triangles | Payload bytes | Maximum bounded pixels |
| --- | ---: | ---: | ---: | ---: |
|2m tangent|300|159904|5918800|0.72445|
|200km toward center|396|205792|7594448|0.72604|
|10000km toward center|108|55680|2052752|0.73945|

Independent17focused tests also cover the straight-down2m case, every cube face,
stitched2:1/cube-face joins, levels through30, actual packed triangle barycentric
points, bounded nonconstant relief, wide off-axis projection counterexamples,
joint views, source mutation, failure recovery and an unsampled spike.
The initial m=1 version failed the straight-down512-leaf gate (516 required);
the tightened bound resolves it at unchanged thresholds. The earlier
`planet-screen-error-report-2026-11-02.json` is retained as the initial tangent-
view report, NOT final-source evidence.

Actual historical v3 packet2958429floats +64B binding padding was hashed as
13691c932b8f4b8846a9dcc481e84d13737f4647918d53488b89388cad878bbe.
`preparePlanetSectorHeightBounds` creates the real1.80MB index/one point field.
Its complete whole-cell height ranges still EXHAUST the512-leaf budget at the
200km view. The result is **canonical-fallback-required**, not permission to
flatten or omit point data, increase caps, or publish a partial cover.

## Next Gate And Limits

The real height-range enclosure is deliberately broad; at fine scales, range
alone is not a useful interpolation-error estimate (even sloped planar data
has nonzero range but may interpolate exactly). Existing point bounds also
include the entire active point payload in every source query until projection
support is qualified. Need source-aware interpolation-error bounds for the
actual composed global/fine/point field, including blend bands/poles/seams,
and CPU/GPU field correspondence before real terrain admission.

Do not promote the flat-source result as solved real Earth geometry. No WGSL,
RHI/native host, ordinary browser scene, GPU precision, image, normal/shadow or
whole-frame performance gate was run here. All returned `gpuAdmitted`,
`visibilityCertified` and `normalsCertified` flags stay false. Existing public
runtime remains unchanged. No production deployment follows unused CPU code.

```text
node --test tests/planet-screen-error.test.mjs tests/planet-screen-error-cover.test.mjs
node tools/check-planet-screen-error.mjs <new-report.json> docs/evidence/planet-sector-field-gpu-2026-11-01/captured-input
```

Chandrasekhar independently implemented tests and reviewed the tightened bound
and cooker. No blocking issue within this prep-only contract; source ownership
and integration limitations remain. No paid Cursor retry or GPU/compiler work.

Full final Node suite:3462tests/3404PASS/58skip/0FAIL,77.299s. The initial suite
had2environment failures (missing local Jolt package path and prepared BMNG
tiles in the new worktree),3402PASS/58skip. Reused existing dependencies and
verified prepared assets via local junctions, no install/recook/server; then
reran the entire suite to the final result above. Both logs are retained under
docs/evidence/planet-screen-error-2026-11-02. No failures were skipped or tests
disabled to make it pass. WGSL assembly/name checks also PASS; this does not
mean GPU pipelines compiled or executed. No web build/native Cargo check was
run for this unregistered CPU-only path.
