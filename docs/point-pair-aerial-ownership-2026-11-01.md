# Canonical Aerial Ownership With Point-Pair Transport

## Material Delta

Earlier point-pair-only Earth trials dropped the deployed aerial-field path
because its host admission required the active transport bank to be full.
This candidate changes that ownership contract, not shader math or sampling.
It is not an unchanged retry of the rejected point-pair-only cost tests.

## Implementation

- `rhi/webgpu-pro-pipelines.js::canUseAerialFieldSource` admits full and the
  strictly validated point-pair-v3-v4 transport cohort while the owner is open.
  Overview, single-point and parent-fine remain excluded from this new contract.
- `prepareAerialField`, enablement and runtime lookup borrow the existing
  canonical producer/resolve from the full-clear bank. Shader generation, pipeline
  layout, scene ABI, queue ownership and field resources are unchanged. Aerial
  passes are never inserted into the specialized transport pipeline map.
- `rhi/webgpu.js::drawView` delegates source admission to that predicate instead
  of a separate full-only condition. Existing mono/world/water/coverage/shell/
  atmosphere/cloud and cooperative-atmosphere policy gates remain in place.
- Comparison runtime can borrow the same pair from admitted clear point-pair
  transport. Its explicit active-cloud-bank exclusion remains unchanged.

## Invariants

Actual v3/v4 payload validation and owned packet publication remain in the
existing source-capability and RHI transaction owners. Both-eye scene bindings
change atomically with the packet and history generation, not aerial compilation.
`webgpu-frame-targets.js` supplies the current sceneBindGroup to the aerial owner;
`webgpu-aerial-field.js` binds that argument on both passes and does not cache an
old group0. Thus the canonical pipelines are reusable across packet/source swaps
without retaining the old relief buffer or eye uniforms.

A cloud-capable transport bank may persist after the user disables clouds.
Do not ban that bank permanently: ordinary admission uses actual view cloud
demand. Canonical clear preparation may prefetch in a cloud-capable bank, cloudy
views still reject field dispatch, and clear views recover the same prepared pair.
Compiler retirement rejects late preparation/publication; runtime lookup returns
null after stop. Full fallback remains absorbing, with explicit commit/rollback.

## Verification And Limits

Targeted host/RHI suite: 50 passed, zero failures. Includes canonical source and
layout reuse, cloud OFF recovery, stopped preparation, unsupported cohort
exclusion, packet v3/v4/v3 ownership, both-eye publication and history resets.
Independent Codex worker authored four host cases and reviewed production
binding/retirement paths; coordinator integrated source and view-gate test.
`node native/tools/validate-pro-passes.mjs` passes assembly; no WGSL source changed.

First unconstrained full Node run: 3011 tests, 2983 passed, 27 skipped, one
failure in the unrelated point-relief-physics readyKey ten-second wait. Its two
real Jolt scenarios pass in isolation (40.525s, 720 total contact steps), without
changing the test timeout or condition. Full bounded run
`node --test --test-concurrency=4 tests/*.test.mjs` then passes all3011 tests:
2984 passed,27 skipped,zero failures (85.305s). Both logs are retained under
coordinator ROOT outputs/solar-witness-2026-11-01/point-pair-aerial-tests*.log;
do not call the first unconstrained run green or suppress its timeout finding.

This is browser host ownership implementation, not actual combined Earth GPU
image/cost acceptance, startup/FPS improvement, native runtime parity or public
default promotion. Public source policy remains full; point-pair is local QA only.
Next compare combined point-pair+aerial with current full+aerial, retaining the
existing active aerial optimization in BOTH arms. The new v1-only HDR observer
must not be used as exact input attribution for rebased v3/v4 packets; use authentic
resource evidence or keep the quality conclusion explicitly scoped/unverified.
