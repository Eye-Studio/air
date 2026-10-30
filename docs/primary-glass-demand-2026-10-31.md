# Same-frame Primary Glass Tile Demand

## Scope
Shared WGSL candidate in research `menu-route-96812632`, NOT default browser/
native admission or a reported FPS/startup improvement. It preserves world
rings and secondary transport. Previous CPU coverage and marker-only stores
are not reimplemented; see primary-glass-demand-audit-2026-10-29.md and
primary-hit-coverage-2026-10-29.md for those already-completed findings.

## Implementation And Invariants
`shaders/webgpu/primary-glass-demand.mjs` exports configuration and shared
classifier/finalizer WGSL factories. It guards and copies actual canonical
`unpackHitFlags` verbatim from supplied production GBuffer source. Eligibility
uses metric hit0.w >=0 and Ring; Water additionally retains work when enabled.
Unknown/nonfinite/fractional data conservatively retains work before casts.
Known post-transport bits16/64 are not mistaken for transmission.

Configuration is48bytes, explicit target/view offset/extent, tile extent,
water capability and bounded tile count. Texture formats match production:
hit0 rgba32float, hit2 rgba16float. Classifier atomically sets one demand word
per current-view tile. Finalizer emits row-major packed12byte indirect triples,
not16byte vec3 array stride. Partial tiles get ceil(extent/8) workgroups.
Empty tiles get zero triples. No CPU readback or new consumer shader binding
is inherent to this method. Maximum65536tiles, tile size1..256, extents<=16384.

Caller MUST reset the entire demand buffer, produce the full classifier grid,
end that pass, run full finalizer, end it, then issue indirect consumers for
the SAME view/frame/config/resource generation and matching tile uniforms.
No previous-frame negative certificate exists. Invalid config generates poison
triples, not a safe fallback: host rejection before submission is mandatory;
never indirectly execute poison. Actual host enforcement is still unimplemented.

## Executed Evidence
8 focused tests pass, including actual Naga of both modules. Full research
suite2737total/2736pass/0fail/1skip,61.113s, exec63427 terminal0; log
`.air-agents/primary-glass-demand-full-tests.log`. This is not production
integration, shader/pipeline native execution or a performance result.

Actual Chrome RTX3060Ti compiled the real classifier/finalizer and executed
real `dispatchWorkgroupsIndirect` consumers.12controlled cases,26tiles each:
both water modes, two eye offsets, mixed flags/depth-zero boundary, unknowns,
empty/all-ring views, partial final tile, nonfinite depth. All10normal/seed/
recovery cases have zero discrepancies in argument triples AND marker invocation
counts. Omitted classifier and stale-without-reset each cause104 detected
discrepancies; reset recovery restores zero. GPU errors empty. No timestamp or
scene performance inference is made. Controlled input is NOT captured GBuffer.

Executed source SHA256:
- classifier77303ec4302038baa9dfccf40ec0ba955f4da9b33d8f7cd8e9c1fb9adbed2dc6
- finalizer9588321f9d0e7764e552434374655e0b3e405d57b30b56a0d5311419ba9b4f61

Reproduce using `node tools/stage-primary-glass-demand.mjs <existing-dist>`
and `/tests/primary-glass-demand-gpu.html` in the existing trusted loopback tab.
The stager does not start servers. Raw report/image in
`docs/evidence/planet-regression-isolation-2026-10-30/primary-glass-demand-gpu-*`.
The test destroys buffers/textures/device at completion. Tab returned to public
GROUND menu. One Codex specialist implemented the two shared source/test files;
coordinator reviewed and implemented/executed the GPU fixture. No paid Cursor
retry was made while its existing model-executor breaker remains active.

## Open Acceptance
RHI ownership/reset/generation/disposal, stereo sequencing and tile uniform
pairing remain OPEN. Audit all inactive color/packed-distance consumers before
skipping their producer; Specular source already selects litColor for ordinary
hits, but that fact alone is not a whole-render-graph proof. Actual captured
input omission/recovery, same-scene total cost including classifier/finalizer,
ordinary image, native scheduling and public delivery are still required.
This method alone does not shorten required pipeline compilation; solve startup
separately without moving a multi-minute stall to the first visible glass pixel.
