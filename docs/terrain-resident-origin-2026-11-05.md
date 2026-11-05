# Resident Terrain View Contract

## Implemented Boundary

`rhi/terrain-resident-view.mjs:packTerrainResidentView` produces a 96-byte
view block: existing 80-byte projection/viewport followed by camera offset xyz
and zero padding. The offset is camera minus render origin in JS f64, then f32.
It rejects nonfinite/unrepresentable offsets or conversion error exceeding the
explicit budget (default 1e-4m), requiring a rebase instead of silently degrading.
This budget covers offset conversion only, NOT vertex packing, f64 construction,
shader subtraction, source terrain error, or total world accuracy.

`createTerrainAnalyticCoverageWGSL(...,{residentOrigin:true})` subtracts that
offset once per original vertex, BEFORE homogeneous clipping and flat analytic
payload creation. Projection and canonical rays remain camera-local. This is
an explicit variant; previous default WGSL and retained reports stay unchanged.
The native test probe's resident_origin flag requires 24 floats, zero padding,
analytic mode and a matching 96-byte Naga uniform layout; clip admission checks
the translated positions. No game/native renderer setting or default changed.

## Actual GPU Evidence

RTX3060Ti/Vulkan617.42, two source/input-bound plans under docs/evidence/
terrain-resident-origin-{plan,report}-{0,1}-20261105.json.gz, with SHA pins.
Actual low-camera terrain, right-eye rectangle and phase2 canonical jitter:

- 1536 active-eye pixels, 1024 expected visible hits, zero geometry failures.
- No writes outside the right eye; maximum metric error 9.375761e-6m and
  normal-vector error 6.828828e-7, below unchanged 1e-4m/2e-4 limits.
- Camera moves one metre with identical submitted positions and indices;
  output changes. Restoring the camera restores output words exactly.
- Omitted-offset negative control has 256 failures, so a no-op offset cannot pass.
- Repacked render-origin rebase is within those geometry tolerances but NOT
  word-exact to the original: independent f32 vertex packing rounds differently.
  The predeclared combined exact-restore gate remains FALSE. No offset/budget
  tuning or replacement evidence was used to hide that result.

This probe uploads each variant separately. Identical geometry inputs do NOT
prove allocation reuse, avoided uploads or GPU performance. Analyzer explicitly
returns allocationReuseAccepted=false and ordinarySceneAccepted=false.
No game image, whole-frame timing, startup or FPS acceptance; no deployment.

## Ordinary Source Ownership Audit

Independent bounded Codex audit, coordinator cross-checked named source:

- `env/browser/terrain-stream.js` owns local preparation/publication;
  `publish()` orders coverage/origin checks, physics, host callback and
  `consumeReady(token)`, restoring previous patch on failure.
- `env/browser/app.js` passes terrainPatch/terrainPatches/renderOrigin. The
  ordinary packet currently omits terrainRevision; buffer upload defaults to0.
- `rhi/webgpu-scene-buffers.js` owns the existing fixed terrainBuffer and
  `EngineTerrainGpuPacket` upload states. `engine/terrain/gpu-packet.js` uses
  patch identity/revision and collection membership/order; successful writes
  advance state, while origin-only changes update headers. This is NOT already
  a resident indexed/expanded triangle allocation owner.
- `engine/terrain/relief-residency.mjs` owns separate global source generations;
  `rhi/webgpu.js:prepareGlobalRelief` and scene-buffer transactions coordinate
  candidate bindings/storage, rollback and old/candidate disposal.
- `webgpu.js` teardown drains started jobs and submitted GPU work before
  disposing scene buffers. Replacing allocations must preserve this ownership.

Next missing boundary: explicit source-generation/LOD-to-mesh residency owner,
including lattice/frame metadata, source certificates, indexed-to-expanded
triangle preparation, bounded bytes, stale-candidate rejection and deferred
retirement. Preparing a candidate cannot publish it. Failed preparation retains
the old allocation; queued consumers retain their generation. A render-origin
change cannot reuse vertices packed against a different origin. Camera-only
motion must update the view block, not repack vertices. Keep boundary-locked
render topology out of the regular-grid DDA/Jolt source adapters.

Canonical F32 ownership/ties, competing global roots/bodyDistance, materials,
rebase transitions, whole scene, browser/Metal/VR and performance remain OPEN.
This does not reopen any cost-closed global-prefix query elimination candidate.

## Checks

Native probe build and 19 Rust tests PASS. Focused 22 Node tests PASS, including
old analytic/depth-clip/projection evidence and Naga checks; new GPU pipeline
execution validates the resident WGSL too. Full Node suite: 3654 PASS, 24 SKIP,
zero failures, 64.980s. Worker closed; all owned jobs terminal; no paid Cursor retry.
