# Post Session Pipeline Reuse

## Method And Contracts

`rhi/webgpu-pipelines.js` now accepts the document-owned compute cache and a
scene lifetime assertion. PostMain, tileMaxMain and tileNeighborMaxMain retain
their original WGSL, entry points and explicit layout descriptors. The browser
RHI supplies its session cache and abort/disposal guard. Each caller checks its
own lifetime after a shared result: another live caller cannot revive an old
scene. Blit, sampler, upscale owner and scene resources remain scene-local.

`rhi/webgpu-pipeline-cache.js` additionally shares validated modules by exact
code and device, independently of pipeline entry/layout/constants identity.
This is necessary to avoid validating the common tile module twice on a cold
entry. Retained and in-flight entries pin modules; final eviction/settlement
prunes unreferenced sources. Rejected diagnostics are not cached. Retirement
and device loss clear module retention and prevent late pipeline publication.
There is no cross-launch persistent binary cache or relaxed key hashing.

## Evidence

55 focused cache/session/construction/upscale/host-loader tests pass. They
include original-vs-cached code/layout parity, repeat-entry object identity,
cold module count (post, tiles, blit), source invalidation, cancellation during
shared validation and on ready hits, module failure/retry and LRU pin/release.
Final browser ESM bundle checks passed with no warnings for webgpu.js,
webgpu-pipelines.js and webgpu-pipeline-cache.js (write:false, no dist mutation).
Independent read-only review found no remaining lifecycle defects after the
cold duplicate-module finding was corrected.

One actual RTX3060Ti/D3D12 run using unchanged current shader factories passed:
`tools/post-session-cache-gpu.mjs` with Dawn .062. Receipt and captured relevant
source hashes are in `docs/evidence/post-session-cache-20261112/`. No retry.
First creation: 2 compute modules, 3 pipelines. Second: still 2 modules and 3
pipelines, with 3 ready hits and exact pipeline object reuse; 0 WebGPU errors.
First API waits: post167.19ms, tileMax41.29ms, tileNeighbor19.53ms. Second:
.1301/.0712/.0552ms. These are one-run API observations, not controlled cold
compiler benchmarks or GPU execution times; driver disk caches may be warm.

Reproduce explicitly, under exclusive owned GPU-job admission:
`node tools/post-session-cache-gpu.mjs <dawn/index.js> <fresh-output> <source-root>`.
The runner has a 180s terminal deadline and destroys its device; no browser/tab
changes. It creates real pipelines but does not dispatch or render images.

## Open Limits

Ordinary NVIDIA 33% stall, whole-scene startup and Rocket 3 FPS remain open.
No image, dispatch, native/mobile or perceived-space-star acceptance is implied.
The source audit of stellar suppression did not justify changing stellar energy:
ordinary Orbit exposure/image evidence is still needed. Root dist untouched.
## Selected Delivery

Selected main `e1cf050ed1a5766aa86f55586250db8f8b297987` contains post/cache
integration, diagnostic counters and focused tests only; browser RHI wiring adds
exactly cache forwarding and its own lifetime guard. No research shader policy.
46 selected tests, three warning-free ESM bundles and pass assembly succeeded.
Independent promotion review found no mismatch. A second probe on the selected
source confirms2modules/3pipelines on first entry,0new/3hits on second and0errors;
receipt `docs/evidence/post-session-cache-selected-20261112/report.json`.

Deploy43215017634 completed SUCCESS. Independent trusted HTTPS verified exact
revision, six bundles and four UI assets. BuiltAt2026-11-12T12:09:53.322Z,
app.662d414a31.js1887548B; character.dfef26eb70.js1132999B unchanged.
Delivery CLOSED; do not repeat deploy/poll/Telegram tests. Actual pipeline reuse
and public delivery do not establish ordinary scene startup/FPS/image acceptance.
