# Source-Aligned Adaptive Planet Geometry

## Method And Authority

This replaces the failed cube-UV uniform approximation experiment, NOT the
ordinary game renderer. The former far gate had 2.875875 m radial residual
against a fixed 0.5 m limit. Its packed-triangle CPU oracle reproduced the
error. Raising that limit or merely rerunning a denser uniform cube was not
accepted.

`engine/terrain/spherical-bilinear-error.mjs` bounds exact-arithmetic Cartesian
interpolation of a spherical latitude/longitude rectangle with bilinear radial
height. It returns curvature, Cartesian twist and supplied source-height error.
For an actual-source conforming fan the bound is
`2 * (heightError + curvature) + twist + arithmeticAllowance`.
The f64 allowance is explicitly heuristic, not a certified libm bound.

`engine/terrain/source-aligned-planet-mesh.mjs` snapshots one EPSG:4326/3855
PixelIsPoint field. It partitions source-index rectangles and measures the
coarse-versus-source height discrepancy at every source-cell fragment corner.
The discrepancy is bilinear inside each fragment, so those extrema bound its
interior in exact arithmetic. A node accepts only after the complete scan;
early exit means subdivision, never acceptance. Exhausted work/geometry budgets
reject the whole cook. SharedArrayBuffer inputs now reject rather than pretending
a racing copy is an atomic generation.

All leaf-edge endpoints are collected before triangulation. Coarse leaves adopt
neighbour endpoints and use actual-source centre/edge triangle fans. Vertices
are deduplicated by exact dyadic source coordinates. The f64 body anchor is
subtracted before f32 packing. Measured maximum packing error is added to the
geometry bound; a conservative packing reserve participates in subdivision.
Limits: 32768 leaves, 66049 vertices and 131072 triangles. The smaller default
leaf budget remains 8192. No imports from browser/game, no IO or native fork.

This is NOT a bound for cube UV, composed masks, point blend bands, GPU frame
arithmetic, normals, grazing roots or ray-distance error. Physics and secondary
transport retain the canonical field. No runtime primary admission exists yet.

## Actual GPU Gate

`tools/source-aligned-mesh-fixture.mjs` reuses authenticated ETOPO/fine602/point513
acquisition from the old fixture and the SAME tiny WGSL/RHI owner. No new shader
or weakened analyzer. The real point field is strictly weight=1 over both
rectangles. Source point SHA:
`3a3b8151e85d1e36c5d697561a3c3e4ff6d8f14c9694a00a73562c6b78d352f6`.
Composed v3 packet SHA:
`32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da`.
GPU artifacts: `docs/evidence/source-aligned-mesh-2026-11-01/` includes the
raw report, strict independent analysis, manifest, exact served kernel/RHI/HTML
and mesh buffers. Same authored Everest cameras: clearance 2 m and 1000 m,
512x384, FOV55, 32 timestamp batches x16 draws after4 warmups.

| Result | Near | Far |
| --- | --- | --- |
| Source rectangle | [322,184]-[324,186] | [307,169]-[339,201] |
| Leaves / triangles | 1616 / 6504 | 18782 / 78609 |
| Node cook (one observation) | 36.968 ms | 313.311 ms |
| Geometry+packing position bound | .00373246 m | .09930777 m |
| Full covered pixels / sampled hits | 196608 / 768 | 171307 / 668 |
| Max sampled radial residual | .00058303 m | .02267170 m |
| UNCHANGED radial acceptance limit | .02 m | .5 m |
| Standalone raster median / P95 | .26624 / .364544 ms | .233472 / .507904 ms |
| Max GPU-vs-packed-CPU depth difference, worst5 | .000001463 m | .00497941 m |

Both cases PASS. Pipeline creation3.7ms, captured errors0. Omitted draw produces
zero hits; omitted encoder preserves196608 NaN pixels, independently rejected.
Normals finite/unit/outward. Independent all-triangle f64 scans of five worst
rays per case preserve the radial acceptance gate. This does NOT certify every
pixel: retained data has768 sparse samples per case and full-plane counters/hash,
not the full raw pixel plane. Adapter info serialized empty; no GPU identity or
cross-device claim. Timings have visible clock variation, no matched speedup
claim against the earlier different coverage/density run. NOT game FPS.

The post-run shared-buffer rejection and two fixture tests do not change the
normal-input mesh bytes, kernel or executed command graph. Current CPU analyzer
reconstructs and verifies exact recorded buffer hashes; no final-source GPU
rerun is claimed for that input rejection branch.

## Verification And Next Gate

Independent Codex worker supplied algebra tests and reviewed mesh math/topology;
coordinator owns cooker, real-data fixture, GPU execution and acceptance. No paid
Cursor retry: existing executor breaker remains. Thirteen focused tests PASS,
including dense barycentric witnesses, outward winding, paired internal edges,
no T junctions, parameter-area coverage, detached outputs, budget exhaustion,
blend rejection and deterministic fixture provenance. Broad run2841tests:
2815PASS/0fail/26skip/78.553s; the two subsequently added fixture tests passed
separately. Assembly PASS; offline native cargo check PASS0.39s/52warnings.
These are not native runtime/pipeline or public image acceptance.
Candidate build PASS115.1s, app08e3d9021b/character1b9d9fe04d/stylesbe87a848e6;
build revision0714de5f plus local changes, not a clean-release claim. Ordinary
local HTTPS dist was intentionally not replaced by this experimental build.

Next material work: asynchronous generation-owned geometry residency and
conservative projected coverage feeding the real primary path, with canonical
fallback for unknown/blended/outside pixels. Measure saved canonical work AND
whole-frame cost/HDR on the actual game workload; do not rerun this completed
standalone gate unchanged. The 313ms cook must NOT be put into a render frame.
Whole-planet source coverage, multiple generations, camera motion/rebase,
point boundaries and stereo/native integration still require explicit gates.
No ordinary app imports/default changes or production publication in this step.
Last verified public runtime remains f5c14d8a.

Reproduce component inputs / analysis (existing local HTTPS server):

```text
node tools/source-aligned-mesh-fixture.mjs stage <served-test-directory>
node tools/source-aligned-mesh-fixture.mjs analyze <raw-GPU-report.json>
node --test tests/source-aligned-planet-mesh.test.mjs tests/spherical-bilinear-error.test.mjs tests/source-aligned-mesh-fixture.test.mjs
```
