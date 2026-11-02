# Conforming Local Terrain Raster Gate

## Material Delta

The prior source-aligned GPU experiment used only pure point support. This run
uses `createConformingReliefMesh` across ALL source fragments in two real local
Everest regions: a two-axis point fade and an interior region with unequal leaf
subdivision. Both retain authentic parent/fine/point composition. The shader and
RHI remain the existing tiny geometry seed, not another full transport clone.

`tools/conforming-relief-gpu-fixture.mjs` regenerates the exact buffer digests,
cameras and source identity, stages only a private directory in the existing
HTTPS server and reuses the existing seed GPU page. No new server/window/tab.
It is a CPU-authored packet32168675, not captured game packet13691c.

The new analyzer keeps existing source/camera/shader/error/timing/control gates,
tightens BOTH radial limits to0.02m, and independently ray-intersects every packed
triangle for ALL768 sampled pixels per view. Expected versus observed hit/miss
must agree; packed triangle distance disagreement must stay <=0.001m. The old
analyzer's five worst-residual triangle diagnoses were not acceptance gates and
could accept missing samples. That old behavior remains unchanged for prior
experiments; the new wrapper specifically closes these acceptance holes.

`planetMeshPackedTriangleDepth` exposes the existing f64 Moller-Trumbore oracle
with optional explicit miss output; old callers still throw on absent geometry.
Missing producer controls independently poison then omit draw/encoder; normal
execution has no nonfinite pixels and validation scope errors are empty.

## Actual Browser Result

Chrome3, existing local QA tab1570324723, existing HTTPS4173. GPU_COMPLETE,
errors0, both cases196608 hit pixels, all1536 sampled rays match packed geometry.
Creation23.2ms applies ONLY to the tiny seed pipeline, not production startup.
Browser adapter info was empty; do not identify vendor/device from this report.

| Case | Triangles | Radial Max, m | Packed Depth Max, m | Median/P95 Raster, ms |
| --- | ---: | ---: | ---: | ---: |
| Fade /2m clearance |6688|0.000623237|0.0000007261|0.172032/0.303104|
| Interior /50m clearance |2640|0.001100751|0.0000981874|0.012288/0.012288|

These are batched component GPU timestamps, not foreground FPS, not speedup
against a matched old renderer, and not the whole Earth scene. Source generation
and loading are excluded from raster timing. Scope is sampled geometry versus
CPU canonical heights, NOT GPU canonical field/root/material correspondence.

Raw report, independently analyzed result, screenshot and exact served input/
page/RHI/shader copies: `docs/evidence/conforming-relief-gpu-2026-11-02/`.
Raw full-readback SHA is recorded but complete pixel bytes were NOT retained;
the hash alone is not independently authenticated by sparse samples. Harness/RHI
source copies are retained, not cryptographically attested by the page. CPU
topology proves joins, but sampled GPU coverage is not exhaustive pixel coverage.

Independent Lovelace review found the missing coverage/depth gates, then added
six synthetic regressions: matching planes, displaced mesh with canonical-looking
depth,736 dropouts, absent geometry, strict far radial limit and last-sample
depth tolerance. All6 pass; displaced/dropout controls demonstrate oldPASS vs
newREJECT. Agent changed only its test file and is closed.

Final full suite3513 tests:3455PASS,58skip,0fail in41.341s. Prior focused11
geometry/legacy-analyzer/fixture tests also pass. No build/Cargo/production
pipeline compilation was run; this change adds no production shader source.

## Reproduce And Next Gates

```text
node tools/conforming-relief-gpu-fixture.mjs stage ../single-point-cohorts-main <existing-server>/dist/tests/conforming-relief-20261102
node tools/conforming-relief-gpu-fixture.mjs analyze ../single-point-cohorts-main docs/evidence/conforming-relief-gpu-2026-11-02/raw.json
node --test tests/conforming-relief-gpu-analysis.test.mjs tests/planet-mesh-seed-analysis.test.mjs
```

Click the existing test page's Run button once for fresh execution; no scripted
browser evaluation creates GPU work. After observation the old QA URL no longer
existed on disk, so the same tab was returned to the working local GROUND menu.
No production/default/RHI/native integration or deploy. No terrain acquisition
or prebuild invoked this turn. Next is actual GPU canonical field correspondence
and bounded visible-world ownership, then full scene image/timing. The real
whole-world512-chunk error budget and Earth FPS remain unresolved. Do not admit
this one local patch as the planet or claim23ms production shader startup.
