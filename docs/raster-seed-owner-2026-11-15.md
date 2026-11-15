# Seeded primary resource owner and framegraph hook

Status: opt-in research; ordinary scene remains unchanged. This is not a Rocket
FPS fix, real adaptive terrain admission, native runtime parity or deployment.

## Frame integration

`rhi/webgpu.js` accepts per-view `encodeSeededPrimary`; it forwards final frame
uniforms by copy and the framegraph's target generation, dimensions and view
slot. Optical views, late primary producers and tracked solar history cannot
mix with it. `rhi/webgpu-frame-targets.js` executes it at the trace position,
before material observation and lighting. Synchronous `true` replaces trace;
`false` retains the original trace. Throws, thenables or non-boolean results
abort the frame. A seeded producer cannot grant canonical solar-history reuse.

`rhi/raster-seed-primary-pass.mjs` creates sequential covered/fallback pipelines
and fixed-size per-view targets: hit rgba32float, albedo/material rgba16float,
depth32float, 224-byte metadata. Per view storage costs 36 bytes per pixel,
excluding backend padding; avoid allocating this at full display resolution
without measuring the tradeoff. The initial clear uses existing rigid-primary
MRT order [albedo, hit, material]. The synchronous callback may encode terrain
into these borrowed targets; they must never escape. Existing rigid raster
also needs a separate immutable scene-depth input, not the writable seed hit.

Lifecycle is beginFrame, encode once per view, submit then afterSubmit, or
discard without submitting. Invalid frame input refuses before any encoding.
Snapshot mutation after the callback poisons the frame. Resize requires a new
owner; caller-owned source/target epochs remain authoritative. Disposal waits
for queued GPU work and supports explicit retry after a rejected fence.

## Actual GPU evidence

`tools/raster-seed-owner-gpu.mjs`: child24328 exit0, 38566.5683ms entire process,
D3D12, no errors. Executes real canonical, covered and fallback primary entries,
not the earlier mask kernels. Empty seed textures reproduce all four canonical
G-buffers bit-for-bit on a 4x2 target. A synthetic constant seed surface yields
normal [0,1,0] and metric depth10 for all eight pixels. Character is disabled,
dummy texture/storage bindings and no live geographic tile are used.

Archive `docs/evidence/raster-seed-owner-20261115.zip`, SHA-256
`f5463bf07aebc1b91f66070ed304cfa6c4abec7be85e828b8c6190ff330ad537`.
The owner source is archived exactly. Framegraph ordering is mock-tested,
whereas the actual GPU owner was invoked directly, not through a live game.
No inference about full-scene lighting, atmosphere, camera optics or FPS follows.

Tests: `raster-seed-primary-pass` (9, including explicit VM-realm marshalling and game-frame/seed-DTO separation), `raster-seed-framegraph` (5), and
`raster-seed-owner-evidence` (3). Existing admission, public documentation and
earlier GPU evidence tests remain part of the focused regression batch.

Next: attach a real view-qualified terrain producer and immutable scene-depth
input, validate complete images and measure the whole frame including the
remaining atmospheric and secondary-query cost. Do not enable an unqualified
tile just because these resource/dispatch checks pass.
