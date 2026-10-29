# Pipeline Reuse And Scene Lifetime

## Status And Scope

Implemented and tested a bounded immutable compute-pipeline cache component in
`rhi/webgpu-pipeline-cache.js`. It is NOT connected to ordinary RHI/index yet;
no game startup/FPS improvement or deployment is claimed. Full original goal
remains active, including cold NVIDIA compilation, Earth frame cost and native
parity. Main/public/local runtime remain clean5e765b6e.

Previous turn made progress by finishing and rejecting the actual local-cover
pair. Do not repeat closed coverage/normal/LUT/cooperative/cache-only math
trials. This work addresses a distinct resource-lifetime requirement.

## Authoritative Cause And Integration Requirements

`env/browser/scene-menu.js::pickScene` waits for teardown then uses
location.assign/reload. `rhi/webgpu.js` requests a fresh adapter/device and
destroys that device after scene retirement. Pro compilePromises are local to
each pipeline owner. An in-document cache ALONE cannot survive full-document
navigation or reuse objects belonging to the destroyed device. Driver caching
is separate; this source finding does not prove every driver cache is cold.

Codex Harvey independently traced the minimum reentrant seam and blockers:
- Extract the scene closure into startScene(sceneId) with async close; calling
  boot() again cannot reset captured ACTIVE_SCENE/closed signal/sceneClosed.
- Keep menu/settings and eventual device/cache owner document-scoped. Ordinary
  picks need awaited close/start and leaving reset, preserving URL coordinate
  isolation. The separate glass-liquid host currently reloads.
- Scene app listeners are not signal-bound today. Abort does not unregister
  their anonymous settings/input/resize/language callbacks; settings UI itself
  is already a singleton and must not be torn down/recreated.
- PhysicsEngine has no public close method. Its active Jolt adapter, pending
  world-generation transaction and late loadJolt publication must retire.
- Late Jolt/terrain initialization needs a close barrier and disposal guards;
  keep existing stream/rocket/audio and pending-RHI ownership protections.
- Retain/cancel RAF and diagnostic timer handles, in addition to each scene's
  existing closed guard, before another scene is admitted.

Sources: app.js sceneLifetime/return handler, boot/RAF; scene-menu.js pickScene;
engine/settings-ui.js::createSettingsUI; engine/physics/engine.js::loadJolt,
prepareWorldGeneration/public API; engine/physics/jolt-body.js::destroy.
Read-only worker completed/CLOSED, no GPU/build/server work or native claims.

## Cache Contract

`EngineWebGPUPipelineCache.create({capacity:64})` exposes getCompute, retire and
snapshot. Key is exact source plus entry point/constants/explicit bind-group
descriptors, separated by GPUDevice object identity. Canonical keys sort object
fields, retain array order, reject nonfinite/nonserializable descriptors, and
snapshot inputs before asynchronous work. No short-hash collision assumption.

The cache owns successful/pending pipeline promises and immutable layout
descriptors/handles ONLY: never scene buffers, bind groups, textures, uniforms,
encoders or frame history. Callers bind fresh resources with the returned
pipeline.getBindGroupLayout(). This prevents coupling a cached program to a
closed scene's resources.

Completed entries are LRU bounded. Pending entries are not evicted/restarted;
all-pending overflow builds uncached and does not grow retained entries.
Unused layout intern records are pruned, including failure/overflow completion.
This is not a global compiler scheduler: caller admission must still serialize
or otherwise bound active compiler work. Failures are removed. retire/device
loss clears records and rejects late publication; a replacement device has an
independent cache. Scene-specific abort/admission checks remain caller-owned
before and after awaits; cancelling one owner must not poison another consumer.

## Executed Evidence

- Nine Node tests pass: pending/ready reuse, source/entry/constants/layout/device
  separation, snapshot/order, rejection retry, LRU/layout bounds, retirement,
  all-pending overflow, device loss and invalid contracts.
- Full worktree Node suite2381PASS/33skip/2414total,0fail,50.110s. No changed
  game shader source or ordinary renderer admission is implied by that result.
- Actual RTX3060Ti WebGPU dispatch gate passes: same pipeline/pending promise
  reused for two independent resource sets, with the first buffers destroyed
  before the second set. Results10,27; changed shader28; different device37.
  Cache snapshot hits2/misses2/entries2/layouts1; retired/lost devices rejected.
- Initial test incorrectly requested two devices from one consumed Dawn adapter
  handle. Fixed by requesting a new adapter handle before the second device;
  not a cache implementation failure. Raw console capture retains that earlier
  chrome-extension installHook error. Successful gate's own WebGPU errors[];
  do NOT describe the retained raw console file as empty.

Evidence: `evidence/pipeline-cache-2026-10-29/gpu-pass.txt` and gpu-errors.json.
This is a small actual GPU ownership gate, NOT full-game image/startup/FPS,
cross-reload persistence, native execution or the completed scene-host refactor.
No game build/native check was run for this unconnected component.

Reproduction with existing HTTPS4173, no new server:

```powershell
node --test tests/webgpu-pipeline-cache.test.mjs
Copy-Item rhi/webgpu-pipeline-cache.js dist/tests/webgpu-pipeline-cache.js
Copy-Item tests/webgpu-pipeline-cache-gpu.html dist/tests/webgpu-pipeline-cache-gpu.html
```

Use `/tests/webgpu-pipeline-cache-gpu.html`. All test devices are destroyed on
completion; cache itself creates no device or menu work. Next required work is
scene/physics/listener lifetime, then document-device leasing and actual Pro
integration, followed by real same-scene/cross-scene reuse and idle-menu tests.
Cold first compilation remains a separate unsolved requirement.
