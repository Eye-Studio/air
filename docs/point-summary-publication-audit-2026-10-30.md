# Point Summary Publication Audit

Read-only worker Archimedes reviewed ROOT development sources, NOT main/private
runtime admission. Coordinator checked named hooks with rg. This audit ran no
tests or GPU work. The already executed isolated3.1% query gain remains scoped
to docs/point-trace-summary-2026-10-30.md in ROOT; do not rerun its old fixture.

Existing ROOT createWebGPUSceneBuffers opt-in pointTraceSummary reserves
70,771,100bytes and checks device binding/buffer limits. appendPointTraceSummaries
appends aligned exact offsets with128MiB guard; raw node/descriptor positions
stay unchanged. uploadGlobalRelief/prepareGlobalRelief copy/validate/derive and
upload nodes+tables together. Replacements rebuild, no CPU identity table cache.

updateGlobalReliefPointFrame ALREADY preserves resident tables across rebases:
validate immutable frame bits before writing only12-byte anchors per window.
Descriptor/basis/dimension changes require full replacement. prepare/commit/
rollback own matching buffers+raw frame templates+content tokens. Scene disposal
retires candidate and active buffers. RHI swaps/restores all view bind groups,
drains submitted work before resource/device lease release. Camera residency
guards generation/primary identity and rollback. Do not duplicate these owners.

Minimal next scope is a reviewed port of SUMMARY-SPECIFIC capacity/derivation/
12-byte-rebase branches in rhi/webgpu-scene-buffers.js, explicit capability
wiring through rhi/webgpu.js and rhi/webgpu-pro-pipelines.js, shared packet and
shader helper registrations. ROOT has unrelated WIP: do not copy files wholesale.
Existing transaction framework in clean snapshot should remain authoritative.

Required new gate: actual streamed actor/camera replace->rebase->rollback->menu
with summaries and every view binding checked; explicit memory/resource budget
(active+candidate peak about141.5MB), GPU allocation/errors, full-scene cost/image
and native capability/source parity. Existing owner tests are NOT GPU acceptance.
No production promotion, default switch or successful full-frame result follows.
