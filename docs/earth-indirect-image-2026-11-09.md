# Coupled Earth Indirect Image

## What Was Executed

`tools/earth-indirect-image-gpu.mjs` executes shared canonical trace, combined
direct reference and actual indirect compute entries against real exported
Earth DEM,13 authored house boxes and31 props. It is no longer a set of isolated
floor queries or a surrogate room. The canonical legacy-energy, corrected-energy
and guarded sky-field variants share the same immutable camera/scene/time inputs.

`tools/helpers/earth-house-image-fixture.mjs` derives its camera from actual
outside/deep floor receivers, with F64 world subtraction/altitude and production
ray handedness. Camera sits outside the front door, viewing its shadowed floor
and back windows at128x96. This close view is mostly house; it is not an orbital
or broad landscape view. All primary pixels hit geometry.

Actual pipeline layouts come from `getProResourceContracts`, not hand-invented
G-buffer packing. Terrain binding16 contains the real DEM packet; body radius,
frame and bounds are not scaled down. Materials use an explicitly retained
neutral1x1 placeholder texture. No player collision sphere substitutes for the
omitted astronaut. Reflections, clouds, water, DOF and atmosphere composition
are absent. Primary and secondary atmospheric sky evaluation still runs.

The field is baked with the actual owner and supplied through the staged RHI
consumer. Its16m admission radius is evaluated only for this selected view;
this does NOT certify a general16m spatial ball, all cameras or all times of day.
Queries outside/below the represented domain retain exact atmosphere transport.

## Actual Result

Owned D3D12 child18888 exited0 in76.19s under6GiB/120s/4GiB-free/256MiB-output
guards. No shader, validation or uncaptured errors. Captures retain the direct
image plus16 indirect dispatches per variant, their HDR means, primary metric
hits and exact PNG display transfer. The PNGs were inspected: there is visible
indirect fill, but the opening remains noisy and quality is NOT accepted.
These are dispatch averages, not a claim of64 independent samples or a denoiser.

`tools/helpers/earth-house-image-analysis.mjs` independently reconstructs primary
rays using the production camera convention, then selects up-facing hits within
the actual authored interior doorway footprint. Its860 floor pixels measure:

| Mean RGB radiance | Value |
| --- | --- |
| Direct | 0 |
| Legacy-energy indirect composition | .00182205258558194 |
| Corrected-energy indirect composition | .004612590314805969 |
| Guarded field indirect composition | .004624144698298248 |

Corrected floor fill is about2.53x the legacy variant; field-vs-exact floor mean
differs about.25%. There are no fake door lamps or constant ambient fill. The
path includes both direct visible sky and physical direct-Sun surface bounces;
this image alone does not isolate all fill as atmosphere-only. Earlier actual
directional sky receipts provide that separate attribution evidence.

Across the whole image, field-vs-exact relative L1 is.0003799698817721057
(about.038%). This includes full direct+indirect radiance, NOT indirect-only
relative error. There are11724 pixels with nonzero added indirect contribution.
The preset image L1 budget was2%; no per-direction universal error bound follows.

## Compilation And Cost Limits

Observed module/pipeline preparation: trace.970s, combined direct reference53.82s,
corrected indirect5.12s, legacy indirect8.91s and guarded indirect5.22s.
The reference direct kernel is NOT production's split tiled Direct transport;
do not relabel its53.82s as the game's observed current compilation delay.
The existing optical game QA controller only admits Lab; it was not silently
relaxed to treat this Earth frame as already accepted by that optical graph.

Raw GPU intervals are retained, but timing shifts sharply around the tenth
dispatch (for example corrected indirect~4.0ms to~2.5ms). No stationary A/B/A
cohort was established. Consequently no cache speedup, whole-frame FPS, native/
browser performance parity or production performance fix is claimed. The image
comparison shares seeds/geometry, but the timings cannot support those claims.

Source inspection identifies another investigation target: secondary tracing
queries full body/terrain even after nearer opaque geometry is known. Capping
only the closest-hit secondary query may reduce unnecessary DDA traversal, but
the primary `SceneTraceResult.bodyDistance` contract must remain intact. This
is a hypothesis for an exact-output A/B test, not a measured cause or shipped fix.

## Evidence And Next Gate

Evidence: `docs/evidence/earth-indirect-image-20261109/`. Report SHA256:
b491ab90f5f0fa5b9751f5e48c691aafc3f12884a0fbeb701ba714bb96e74652.
Four evidence tests authenticate geometry/source/packet identities, reconstruct
all means/PNG pixels, recompute floor fill and check timestamp ordering. Five
fixture tests cover actual scene equality, camera framing/F64 and defensive
immutable packets. Independent review reproduced the ROI/L1 and found no
concrete fixture/measurement issue within the stated limits.
Final full Node suite:5439 passed/38 skipped/0 failed in120.91s. No Cargo or
ordinary-browser run is implied; the GPU workload above is separately scoped.

No game graph, astronaut, ordinary browser/native image, temporal optics or
production release acceptance is inferred. The active goal remains incomplete.
Next should move toward a selected runtime energy/point-origin correction and
exact-output secondary-terrain performance work, with clean-main source checks
and real split-pass validation. Do not repeat unchanged isolated point probes
or publish the whole research branch as a shortcut.
