# Scene content mutation and GPU history reset

Extended the existing owned atmosphere-history pass probe with explicit
AIR_SOLAR_CONTENT_MUTATION=1. Default fixture path is unchanged. Actual
EngineWebGPUSceneBuffers uploads a sphere; the synthetic primary-depth stub
reads its center.z from a real GPU storage binding. The owned content key plus
actual physical uniform bytes are used without changing the caller's scene key.
Runtime RGB atmosphere/compositor and history warmup/commit/fence are executed.

RTX3060Ti/D3D12 child3756 exit0/0.739s, no GPU errors.28frames:12warmup,
completed reuse at12, uploaded depth1000->2000 at13,12newwarmup/reuse at25,
depth restored1000 at26. Generations5/6/7 independently force resets; caller
key and physical uniform bytes remain unchanged. Reset frames0/13/26 are
half-float exact to canonical, and every frame passes the unchanged one-half-step
gate. Different completed geometry depth yields different actual transport
output, preventing a vacuous unchanged-image control. All submissions finish
before history/scene resources and textures are destroyed.

Evidence: evidence/solar-content-mutation-20261114/gpu.zip includes raw28
output/reference pairs,28fingerprints, original physical inputs, generated
canonical/candidate source, executed tool/fixture snapshots and terminal owner.
Replay reconstructs both shader sources, checks owner/generation prefixes,
unchanged caller/physical inputs, every pixel/channel and exact reset controls.
Ten focused replay/key/dispatch tests pass.

This is NOT a real primary intersection/depth producer, full-RHI bank test,
ordinary browser scene, moving reuse, frame-time or startup measurement. The
source includes synthetic geometry/medium helpers, so old full-scene cost
evidence does not qualify this new path. External producers/asset coverage
remain open. No renderer default/server/deployment changed; next actual
bounded scene/RHI mutation coverage and measured content-tracking overhead.
