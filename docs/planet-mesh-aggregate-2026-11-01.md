# Planet Mesh Aggregate Resource

## Implementation

Research candidate, not an ordinary renderer or public FPS fix. The previous
complete-cover query required three standalone buffers; the real scene already
uses seven storage bindings plus continuation scratch. This change fits one
immutable geometry upload and three independent view regions into binding 16.

- `rhi/planet-mesh-aggregate-layout.mjs`: owned, validated, 256-byte-aligned
  layout and view packing; all float indices below 2^24.
- `rhi/planet-mesh-aggregate-resource.mjs`: device-budget preflight, one geometry
  upload, bounded terrain-prefix copies, per-view updates and fenced retirement.
- `rhi/webgpu-scene-buffers.js`: opt-in transactional resource ownership,
  rollback/cancellation and exclusion against pending relief publication.
- `rhi/webgpu.js` and `rhi/webgpu-pro-pipelines.js`: idle-encoder publication of
  all three scene bind groups, stale-publication guards and explicit retirement.
- `rhi/webgpu-uniforms.js`: optional header at word 123/byte 492, previously
  zero. The uniform remains 496 bytes. Native still writes zero; it does not
  acquire an aggregate geometry owner through this patch.
- `shaders/webgpu/planet-mesh-aggregate.mjs`: canonical TLAS/BLAS projection
  reading the suffix of `terrainPatch`; explicit per-view header argument.

Default `planetMeshAggregate=false` retains ordinary buffer usage, bindings,
uniform bytes and shader selection. Enabling resource ownership alone does not
switch planetary intersections. Terrain-prefix readers remain prefix-bounded.
Geometry is not duplicated per eye. Queue fences protect submitted commands;
the renderer's idle-encoder guard is also required for unsubmitted commands.

## Evidence

`docs/evidence/planet-mesh-aggregate-2026-11-01/` contains the exact served
fixture/source, raw real-GPU report, analysis and check logs. Existing Chrome
QA tab, existing HTTPS server; no additional application instance was started.

The actual scene-buffer owner committed the candidate, wrote two view regions
before one query submission, rolled back and cancelled another preparation.
267 chunks / 144230 triangles / 18452896 geometry bytes; aggregate 19684000
bytes. Header offsets 288384 and 294848; third slot reserved. Real GPU errors
and console errors were empty; resources reached disposed state.

Unchanged packed-geometry numeric gates passed: 51 globe rays (33 hits,
18 misses), max distance error 1.2202321477 m; 51 detail rays (49 hits,
2 misses), max error 0.000002233064 m. Limits remain 20 m / .02 m / .001
barycentric. These compare packed triangles, not the canonical height field.

Controls passed: prepare keeps active resource, commit preserves terrain
prefix SHA, disabled and poison headers each produce 102 misses, rollback
restores active resource and updated prefix, rollback response bytes match,
cancel leaves active resource unchanged. Pipeline creation observed 168.8 ms;
this is not cold startup, production Solar compilation or game FPS.

Full Node rerun: 3210 tests, 3178 pass, 32 skip, zero failures, 92.977 s.
Initial run had one obsolete binding-16 source regex; retained in
`tests-initial.log`. Its replacement checks both unchanged default binding and
the new override; independent extracted integration tests exercise the override.
Focused final: 15 pass, including Naga. Assembly passes; production build
passes in 137.2 s; native offline check passes. None executes the full game.

## Next Real Integration And Limits

The primary scene has NOT selected this geometry. Canonical field approximation,
moving HDR quality, integrated GPU cost, ordinary startup/FPS and native owner
parity are open. Do not repeat the unchanged 102-ray component gate as progress.

Next shared hit/distance adapter must preserve `GravityBodyHit`, local patch
minimum and nearest selection, material selection and footprint masking. Query
coordinates are `ro-uCamPos()` with unchanged direction. Add separately validated
header admission and packed-triangle normal reconstruction. Invalid/unready
headers retain canonical search; a masked nearest aggregate hit must also fall
back, not claim a globally certified miss (another uncovered crossing may exist).
Preserve the existing 10 mm body gate, distinct from the leaf's 1 mm predicate.
Thread an explicit opt-in through the shared manifest before pruning/continuation
generation. Review directional/parent relief transforms against the new branch.
Source generation/quality admission must precede ordinary publication.

Independent Codex worker contributed layout/resource/owner and shader/integration
tests and read-only decomposition. Coordinator reviewed/integrated, reran checks
and owns the actual GPU evidence. Cursor provider breaker remains; no paid retry.
