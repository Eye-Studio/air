# Complete Planet Mesh Cover Candidate

Successor: docs/planet-mesh-scene-2026-11-01.md adds the true complete-cover
TLAS/BLAS query. Its102ray numeric gate passes; the raster-depth gate below
remains FAILED. Neither is ordinary renderer/source-approximation/FPS admission.

## Material Delta

This replaces neither ordinary terrain nor its first-root authority yet.
Unlike the previous pure-point rectangle, the new geometry describes an entire
closed cube-sphere with locally finer detail. It is NOT the closed local-hit
as-global-endpoint experiment. No field march is capped by a local hit.

- engine/geometry/cube-sphere.mjs owns the existing canonical face mapping.
- engine/terrain/planet-mesh-cover-plan.mjs starts with six roots, refines
  requested dyadic addresses, balances edge neighbors2:1 across reversed face
  joins, and emits exact refinement masks. Level30 does not use bitwise indices.
  Leaf/level/request budgets fail atomically, never return a partial shell.
- planet-surface-mesh.mjs preserves old unstitched vertex/index values and adds
  coarse boundary endpoints plus local triangle fans. No skirts or overlapping
  surface rectangles. Optional canonical bodyHigh/bodyLow streams preserve
  identical shared-edge bytes independently of local anchors.
- planet-mesh-cover.mjs captures one source method/generation, budgets all
  result payloads BEFORE sampling, cooks all chunks or throws, and returns owned
  arrays. It is synchronous work for an async host/worker, NOT a frame callback.
- rhi/planet-mesh-seed-pass.mjs adds optional two-stream/96B split-coordinate
  mode. The single-stream/80B default and original shader constant remain.
  Camera minus body center is computed in f64 before high/low packing. Targets
  remain borrowed; submissions must retire before caller releases meshes.

The cover planner is topology, NOT a screen-error LOD selector. The sampler
must be one immutable radial generation. The low-level RHI validates shapes,
finiteness and budgets, not semantic coherence of a caller's high/low streams.
No ordinary app import/default, game camera, collision generation or field
intersection implementation changed in this checkpoint.

## Actual Source And GPU Gate

Authenticated ETOPO parent, fine window and GLO30 point source32168675 from
the earlier fixtures, NOT synthetic terrain. One level16 demand near Everest
produces267balanced chunks/144230triangles/5347120persistent payload bytes.
Observed Node cook64..77ms; this must not run on the render thread.

Same Chrome3/tab1570325110/existing trusted HTTPS4173, prior query device
already disposed. Uploaded all267meshes and drew whole-globe and10m-clearance
views at192x144. Whole-globe15979hits; near27648/27648hits. Both have zero
nonfinite pixels. Omitted draws yield0hits; omitted encoders retain27648NaN
pixels per view. Final state=disposed, GPU/console errors[]. Creation38.4ms
initial/34.1ms successor are observations, NOT cold-cache or game FPS claims.

**Exact-ray admission FAILED; do not promote this as a completed primary path.**
The predeclared orbit20m tolerance failed with653.1003m maximum distance error
against independent all-triangle CPU scans. Reconstructing from hardware
reversed-Z depth instead of interpolated large position did NOT cure it:
633.1003m remains. Near-view maximum is.0000210142m against its unchanged.02m
limit. Unit normals and observed coverage passed, not full field agreement.
Final sparse-normal check also compares orientation to the CPU nearest
triangle: minimum dot.9999999257 orbital/.9999999268 near. Reverse unit normals
are rejected by a separate counterexample; this is not all-pixel normal proof.

An additional explicit8fractional-bit CPU raster model reproduces final GPU
depth with maximum3.607863m orbital/.000001977735m near residual. This strongly
attributes the far discrepancy to subpixel vertex quantization, rather than
body-coordinate packing alone. It is a diagnostic model, NOT a threshold
waiver, adapter-wide precision guarantee or a substitute for exact-ray tests.
The analyzer still returns FAIL. No search over precision parameters was used.

Next: use the complete cover's per-chunk geometry for a true nearest-triangle
query (a top-level chunk hierarchy over shared BLAS), not raster depth as an
exact root. Do not enlarge the old20m gate, rerun it unchanged or revive local
endpoint/minmax/cooperative methods. Source approximation bounds, image/HDR,
moving views/rebase, asynchronous residency, physics/native parity, whole-frame
cost, ordinary admission and public delivery remain OPEN.

## Retained Evidence

docs/evidence/planet-mesh-cover-2026-11-01/ retains both raw GPU reports,
initial/final served fixture identities, final executed RHI/shader/HTML,
analysis (intentionally FAIL), screenshot and build/test/native logs.
Fixture descriptors bind every chunk position/index/high/low buffer. Rebuild
these derived buffers from authenticated source assets; no duplicate5MB pack.
Only96sparse samples and plane counters/hashes are retained, not full pixel
planes or an all-pixel independent depth proof. CPU mesh tests independently
check every edge's incidence2, opposite orientation and sphere Euler=2.

Full Node suite3146tests:3114PASS/0fail/32skip/92.590s. Candidate build PASS
132.3s (app.b2748a8d83/character.3cbcac82e9/styles.be87a848e6), source daee479d
plus local changes; ordinary served dist not replaced. Native offline check
PASS; Naga checks two seed variants separately. These do NOT waive the failed
GPU exact-ray gate or establish native executable parity. Independent Codex
worker supplied planner/tests and split-RHI checks; Cursor breaker retained.
The seven analyzer tests and final orientation counterexample were run separately
after the broad suite; do not infer their inclusion from that earlier test glob.

```text
node tools/planet-mesh-cover-fixture.mjs stage <existing-HTTPS-test-directory>
node tools/planet-mesh-cover-fixture.mjs analyze docs/evidence/planet-mesh-cover-2026-11-01/gpu-report.json
```
