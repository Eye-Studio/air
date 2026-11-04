# Owned World Frame Producer

## Implementation

`engine/terrain/relief-world-frame.js` owns immutable CPU/packed geometry
snapshots by frame serial, view ordinal, uniform slot and source identity.
`rhi/webgpu-uniforms.js` publishes only after the real queue write returns;
the aerial rewrite uses that same upload helper. `rhi/webgpu.js` distinguishes
encoded from submitted records and invalidates failures, rollback, recovery,
disposal and device loss. Device-loss observation shares the lease callback;
do not retain retired leased renderers through extra unresolved lost promises.

`rhi/webgpu-scene-buffers.js` exposes immutable monotonic data revisions.
Partial failed uploads are unusable; point-header templates change only after
all writes succeed. Preparation does not publish, and rollback creates a new
revision rather than reviving old identities. Shader-bank publication has an
independent durable revision in `rhi/webgpu-pro-pipelines.js`.

Stereo views in `env/browser/app.js` now use per-eye radial height, computed
without subtracting huge radii. This is a browser host correction, not an HMD
visual acceptance or native parity claim.

## Invariants And Limits

The record measures host-to-F32 quantization only. Arbitrary ray-query radial,
latitude and longitude errors remain null, rootAdmitted is false, and
gpuErrorCertified is false. Source identity, submission and readback do not
establish a first-crossing error certificate. No LOD root, new production
shader, binding or default is enabled by this change.

## Reproduction And Evidence

Run `node --test tests/relief-world-frame.test.mjs
tests/relief-world-source-state.test.mjs tests/global-relief-transaction.test.mjs`
(as one shell command). Related RHI tests cover bank rollback, disposal,
recovery, cloud/water topology and the actual aerial rewrite.

Stage a NEW absolute private directory with
`node tools/stage-relief-world-frame-qa.mjs <absolute-new-directory>` and serve
it through the existing trusted HTTPS server. The page uses production uniform
and scene-buffer APIs, then actual WebGPU submission and mapped readback of
geometry words and source headers. Source hashes are recorded in sources.json.

2026-11-04: existing Chrome tab, local HTTPS4173 private QA page PASS with
12 checks and no uncaptured GPU errors. Checks include actual packed bytes,
large-world quantization, source commit/rollback, corrected per-eye height,
shader revision and owner retirement. This is NOT a game image or FPS test.
The shader revision in this small GPU page is an explicit test counter; the
real bank getter is independently exercised by RHI unit tests.

Independent Codex worker implemented source-state changes and subsequently
reviewed coordinator lifecycle code read-only: no concrete findings. Web build
passed in 128.6 seconds. Initial full run exposed extracted-test fixture
dependencies; those were repaired, including the final water fixture (5 pass,
1 environment-dependent skip). Final full suite: 3123 tests, 3089 pass,
34 skip, zero fail/cancel/TODO, 148179.7589 ms. Skips are not GPU acceptance.

Next: actual arbitrary-query error producer and source-owned root caller,
then first-crossing/competition, real images and full-frame cost. Ordinary LAN
and public runtime remain faa980c0; private QA staging is not deployment.
