# Planet Mesh Seed Representation

## Decision And Scope

New global-geography representation foundation, not the rejected local-DDA
triangle BVH, local-cover early return, root interval or source-header retry.
Primary ray walking remains in the actual game. No default/public/native
admission, no geometry quality reduction and no scene feature removal.

Reference direction: Cesium's globe refines terrain using screen-space error:
https://cesium.com/learn/cesiumjs/ref-doc/Globe.html#maximumScreenSpaceError.
No Cesium source was copied. A single uniform mesh is NOT a complete planetary
LOD system. This component is bounded before any broader host integration.

## Shared Data And Render Contracts

`engine/terrain/planet-surface-mesh.mjs` samples the provided published composed
relief, EPSG:3855 radial heights on the existing spherical body. It does not load
an independent DEM or substitute fabricated terrain. Six cube faces follow
the existing terrain-cell axes; canonical dyadic lattice coordinates keep
matching cell-edge samples. The cell-center anchor is f64; only AFTER subtracting
it are local vertex positions packed to f32. Generation/cell/anchor/bounds are
frozen, typed payloads owned. Packed-degenerate triangles reject explicitly.
Packing error is NOT the planar triangle's approximation error to the field.

`shaders/webgpu/planet-mesh-seed.mjs` is a small shared WGSL vertex/fragment
module. It writes geometric normal + metric distance to one32F target, with
reverse-Z near/z/depth-greater/clear0. It mirrors Air's unusual half-range UV
and framebuffer AA offsets. No world/atmosphere/root/light closure is imported.
Empty pixels clear to distance-1: UNKNOWN, not a certified primary sky MISS.

`rhi/planet-mesh-seed-pass.mjs` owns only mesh/uniform buffers and the pipeline.
Independent per-draw uniform slots prevent same-encoder aliasing; all viewport
and scissor bounds remain eye-local. Borrowed color/depth targets are never
destroyed. The caller must submit/discard previous encoders before slot reuse
and drain submissions before disposal. Body-relative f64 camera/anchor inputs
are required. This is not an ordinary GBuffer/material or shadow/physics owner.

The actual game still requires all four GBuffer planes, photo material and
canonical normal policy, nearest ring/house/sphere competition, animated/rigid
late depth composition, fallback for unknown coverage, and atomic all-view
mesh/relief/history publication. None is silently replaced by this seed.

## Predeclared Component Gate

`tools/planet-mesh-seed-fixture.mjs` stages authentic prepared ETOPO + fine602 +
Copernicus point513 data around Everest. Authored downward cameras, not captured
game rays. Source v3 packet SHA32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da;
point SHA3a3b8151e85d1e36c5d697561a3c3e4ff6d8f14c9694a00a73562c6b78d352f6.
512x384 target, sparse32x24 independent field-residual witnesses, full-plane
finite/coverage checks. Near: level20/cells64/2m clearance/radial tolerance.02m.
Far: level12/cells128/1000m clearance/tolerance.5m. Minimum32 sampled and1024
total valid pixels, outward unit normals, raster P95<=2ms. No tolerance waiver.
32 timestamp batches x16 draws after4 warmup batches, not RAF/FPS.
Independent NaN output poison plus omitted-draw and omitted-encoder controls.

## Actual GPU Outcome

One actual WebGPU execution completed; pipeline creation62.3ms, GPU errors[].
Omitted draw:0hits; omitted sampled encoder:196608nonfinite pixels, both caught.
Near:84730covered pixels,335sampled hits, maximum radial residual.0149227m,
GPU median.057344ms/P95.159744ms. Packing error3.23e-7m; source mesh cook6.70ms.
Far:71981covered pixels,278sampled hits, maximum residual2.875875m versus.5m
limit: REJECT. GPU median.08192ms/P95.212992ms; packing error.0001017m;
source mesh cook9.14ms. No full-view coverage or speedup over Trace is inferred.
Adapter info serialized as an empty object; no specific-adapter portability
claim is based on this report. CPU cook/upload, all geometry outside this cell,
the remaining primary scene trace and secondary/Solar cost are not free.

Far quality failure blocks primary replacement. Do not promote a uniformly
sampled cell by loosening the tolerance or relabeling the test as final LOD.
The next representation needs error-driven spatial refinement with shared
edge/stitch ownership and an explicit approximation budget; the existing
heightfield remains authoritative while coverage or error is unqualified.
Independent triangle-depth diagnosis and final source-test evidence follow.

## Independent Diagnosis And Source Checks

The analyzer reconstructs the exact expected cameras/cells/generation/mesh
payload hashes from the authentic assets. It rejects malformed reports, missing
or duplicate768-grid coordinates, invalid clear values, counters, timestamps,
source metadata and omitted-work controls. It does not authenticate the entire
readback hash from sparse samples; full readback bytes are not archived.

An independent f64 brute triangle scan checks the five largest residual rays
per case. Near maximum GPU-versus-packed-triangle distance discrepancy is
5.8881e-7m. Far maximum is.0083773m, while the worst CPU triangle itself has
radial residual2.875291m. Thus triangle approximation dominates that failure;
packing/projection differences cannot explain a2.88m error. This diagnoses
these samples, not all surfaces or a first-root equivalence theorem.

Dedicated Codex worker implemented the mesh producer/tests, later hardened
the analyzer and independent triangle oracle. Coordinator implemented the
shared WGSL/RHI/fixture and reviewed integration. Review found packed triangle
degeneracy at tiny radii; producer and generic seed upload now reject it.
20 focused tests PASS with explicit actual Naga validation. Full Node suite
with concurrency4:2830total/2804PASS/0fail/26optional skips,82.776s. Assembly
PASS; native offline check8.23s/52 existing warnings. Native check does NOT
execute this unintegrated raster pass; explicit Naga and browser gate do.

Reproduce data staging: `node tools/planet-mesh-seed-fixture.mjs stage <served-dir>`.
One completed loopback GPU run: `<served-dir>/planet-mesh-seed-gpu.html`.
Analyze the existing raw receipt without rerunning GPU:
`node tools/planet-mesh-seed-fixture.mjs analyze <gpu-report.json>`.
Expected result is REJECT/exit1 due far radial error, not a tooling failure.
Evidence: `docs/evidence/planet-mesh-seed-2026-11-01/` contains original served
sources/buffers/manifest plus raw sampled readback, analysis and screenshot.
After that run only fixture RUNNING text and stricter input-only RHI viewport/
generation guards changed; valid tested command graph/WGSL/mesh bytes did not.
These source tests are not represented as a new final-source browser execution.

## Required Next Ownership

Do not rebuild/cook/upload tile geometry every camera frame. Cache immutable
body-fixed meshes by published field generation + cell + tessellation, then
only rebase the f64 anchor per view. The measured6.7/9.1ms CPU cook is not free.
Real LOD needs a geometric-error estimate/bound tied to the source and a screen
budget, not this single uniform grid. Refinement must preserve shared edge
positions/stitching; mixed tiles must not open cracks or float over the planet.
Current sparse witnesses are NOT a continuous whole-cell error certificate.
Mesh/field/imagery publication must be atomic across all eyes and history.
Unknown coverage keeps canonical intersections; secondary/shadow/physics must
not silently switch representations. Final primary depth/material/occlusion,
moving camera, limb/poles/seams, all-view and whole-frame cost gates remain OPEN.
No ordinary import, default, native host or public deployment was added.

Clean candidate285107de469e2e01c86337a662e8227961e63ede build completed122.5s,
dirtyfalse, app08a6efda1c/character1b9d9fe04d/cssbe87a848e6. The seed remains
unimported by the ordinary app; this build is not a new ordinary scene or GPU
acceptance. Only the working branch was pushed. Local ordinary HTTPS/public
remain f5c14; the unqualified far mesh was NOT staged as a game release.

## Next Bound Candidate, Not Implemented

A bounded independent algebra review supports this exact-arithmetic route for
SOURCE-ALIGNED spherical latitude/longitude cells, not cube-UV triangles or
arbitrary composed/blended fields. With bilinear radial height h(s,t),
F=(R+h)*direction(lat0+s*dlat,lon0+t*dlon), let Q be the bilinear interpolation
of four Cartesian corner positions and T the corresponding corner triangles.
Radians, positive R+h, hmax bounding the entire rectangle:

```text
Mss = (R+hmax)*dlat^2 + 2*max_abs_north_south_height_difference*abs(dlat)
Mtt = (R+hmax)*dlon^2 + 2*max_abs_east_west_height_difference*abs(dlon)
sup ||F-Q|| <= (Mss+Mtt)/8
sup ||Q-T|| <= ||q00-q10-q01+q11||/4
```

For an aligned rectangle spanning piecewise-bilinear source cells, add
E=max over source-grid vertices |h_fine-h_coarse| to the COARSE-surface bound.
The scalar height difference remains bilinear within each aligned source cell,
so its extrema occur at corners. Height differences above cover the whole
parameter rectangle and are absolute, not signed slopes. Neither bound covers
normals, grazing ray distance, GPU/packing arithmetic or different UV mappings.
Point weight-one support alone does not prove its stored coordinate map matches
this spherical parameterization; verify the real sampler first. Fine/point blend
and mask domains require a separate treatment, not optimistic reuse of this
formula. Continuous numeric/adversarial and actual-source tests remain required
BEFORE using any such bound for mesh authority or skipping primary fallback.
