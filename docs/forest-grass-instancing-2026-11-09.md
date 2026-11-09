# Forest Grass Instancing Candidate

This is the historical initial staging note. Current host integration, packed
uploads, actual GPU evidence and remaining gates are documented in
`forest-grass-integration-2026-11-09.md`; the initial no-draw statements below
describe only that earlier checkpoint, not the current implementation.

## Method And Bounds

This is an opt-in, NOT integrated or GPU-validated, near-camera ground-cover
candidate. Existing merged forest grass is unchanged. The sparse published mesh
does not supply dense near cover; this candidate adds actual instanced geometry
instead of rebuilding or increasing that global mesh.

`engine/render/forest-grass-instances.mjs` fixes 8m tiles to the actual authored
patch's east/up/south frame. That frame is F64-world anchored; it never follows
camera grid boundaries. Seed+integer tile coordinates produce permanent tuft
positions/rotation/size/rank. Local X/Z are rounded before calling the actual
`patch.queryLocal(x,z)`, then queried triangle height is stored as local F32 Y.
No procedural height approximation or global F32 positions are used. Null patch
samples produce no tuft. Patch/seed are immutable for an owner's lifetime.

Each tile has at most768 tufts (12/m2), 32B each. Shared two-sided crossed
triangular blades cost2triangles/instance, with no alpha texture discard. A
stable per-tuft rank gives maximum visible radius `12+20*(1-rank)^8` metres;
height shrinks smoothly over its final4m. Current AND previous geometry use
their own camera distance for motion vectors. Existing tufts never reposition
at5m or8m boundaries. Cold tiles stream in, at most2tiles/1536height queries per
engine frame shared across all view selections; stationary warm views do no
height queries. View selection uses range, conservative horizontal cone,
optional visibility callback and actual patch bounds, including vertical range.

Hard caps:96 resident CPU tiles,96 GPU tiles,96draws/view,32768instances/view,
65536triangles/view (below80000),4views. Tile arrays/instance buffers each cap at
2359296B (2.25MiB), plus shared204B blade/index buffers and at most384uniform
slots, each416B frame + optional144B shadow packet. GPU tiles referenced by an
unsubmitted encoder or unfinished queue fence cannot be evicted. Budget pressure
fails admission, never destroys live geometry. Far range32m is intentionally
below the100m fog visibility bound; this is NOT all-forest grass rendering.
The96draw/view cap still entails per-tile UBO uploads and bind-group/encoding
work. These bounds are NOT measured CPU savings: measure cold streaming,
stationary warm and moving/multiview CPU cost before integrating. The2new-tile
height-query allowance is shared across views, not renewed for each eye.

## Coordinator API

Only these new files are owned here: the engine module above,
`rhi/forest-grass-pass.mjs`, `shaders/webgpu/forest-grass.mjs`,
`tests/forest-grass-instances.test.mjs`, and this note. Existing forest/RHI/
presenter code was NOT edited. Integration must explicitly request the feature:

```js
const cover = createForestGrassInstances({patch: forest.ground.patch, enabled: true});
const grass = createForestGrassPass(device, {enabled: true, staticSunShadows: true});
await grass.prepare(); // Prewarm/admit before publishing; no first-draw compile.
cover.beginFrame(); grass.beginFrame();
const selection = cover.select({cameraLocal: [east, up, south],
  forwardLocal: [forwardEast, forwardUp, forwardSouth], fovRadians, visibilityMeters: 100});
grass.encode(encoder, selection, {viewSlot, frame: rigidFrame416B, viewport,
  colorView, hitView, materialView, sceneHitView, depthView, colorMap, sampler, sunShadow});
// After actual queue.submit (not before): grass.afterSubmit(encoder).
// Whole encoder abandoned on encode failure: grass.discard(encoder).
// Teardown: cover.dispose(); await grass.dispose().
```

`cameraLocal`/`forwardLocal` are in the SAME fixed patch frame, not global metres
or recentered camera cells. Compute via existing patch transforms/F64 rebasing.
Call engine `beginFrame()` once for all eyes. Each RHI viewSlot0..3 may encode
once per frame. Both owners default OFF, allocating/building nothing until
enabled/prepare/select. `prepare` returns false while OFF; failures latch without
automatic compilation retries. Terrain edits/seed changes require new owners.
Treat returned tile arrays as read-only; do not mutate cached instance data.

The shader borrows real `createRigidProSurfaceWGSL`, 416B frame layout and BRDF,
adding instance vertex attributes3/4 only. Pipeline targets remain rgba16float
radiance/log-depth, rgba32float normal/metric-distance, rgba16float motion/
material; flags80 retain generic raster motion + late atmosphere. Camera field
must be zero (camera-relative rigid convention). Tile origin is applied to BOTH
current and previous model matrices in distinct per-draw/per-view snapshots.
Shared staticSun144B receiver masks DIRECT solar only; ambient stays untouched.
The caller borrows the forest palette texture/sampler and actual shared shadow
receiver/map. Grass RECEIVES tree shadows; it is not added to the caster map.

Encode after immutable sceneHit copy and existing ground/tree depth, before
existing late atmosphere/fog composition. Load all3MRTs and depth; do not clear
siblings' depth, alias sceneHit with writable hit, or apply fog twice. Borrowed
textures/maps/materials must outlive submitted use. No extra GPU pass is needed
for culling or instance simulation. One render pass contains all selected tile
drawIndexed(6,count) calls. No native/frontend/default capability is wired here.

## Evidence And Open Gates

Coordinator follow-up: reran9focused tests successfully, then constructed the
REAL optional D3D12 grass pipeline and disposed its owned resources:76.1064ms,
errors0. Observation: `docs/evidence/forest-grass-pipeline-20261109.json`.
NO draw was executed. This is pipeline admission only, not instance-buffer
execution, terrain/three-MRT image correctness, shadows/fog or CPU/GPU cost.
Do not promote this as published grass or ordinary browser/FPS acceptance.

`node --test tests/forest-grass-instances.test.mjs`:9PASS, CPU/source and mocked
device only. Tests use the actual shared terrain runtime/ground factory; check
F32-position height agreement, deterministic placement across5/8/16m motion,
warm-cache stability, visibility/far/vertical/budget controls, explicit OFF,
Pro ABI/source invariants, instanced draw descriptors, sibling-view slots,
matrix/history snapshots, upload reuse, unsubmitted/in-flight pinning,
discard/retirement, compile failure latching and failed-fence quarantine until
actual mocked device loss. Failed fence disposal rejects rather than claiming
safe cleanup; recovery belongs to the device owner.

No GPU execution, shader/pipeline compilation, Naga, build, Cargo, full suite,
paid worker or commit was run BY THE WORKER; coordinator delta is above.
Pending: coordinator integration and domain/
resource admission, actual pipeline/GPU3MRT+shadow+fog controls, ordinary browser
density/aliasing/stream-in/motion/occlusion images and frame-time measurement.
Thin two-triangle crossed blades are a bounded geometric approximation, not
foliage scattering, wind, collision or occluded atmospheric/fog irradiance.
This candidate does not fix stepped tree shadows, stutter, fog height or stars.
