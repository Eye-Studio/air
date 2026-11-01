# Retain Ready Mesh During LOD Preparation

## Changed Ownership

`engine/terrain/planet-mesh-scene-residency.mjs` previously invalidated the active
mesh on every refinement request, including a new LOD for the SAME accepted
source object and planet radius. It now keeps that complete cover active until
the replacement explicitly commits at an idle frame boundary. Source/radius
changes still invalidate immediately: retaining a mesh of a different accepted
field without retaining the matching full source cohort is unsafe.

Optional `isReady()` and `whenReady()` transaction methods now defer publication;
asynchronous completion never commits. A stale preparation or retirement must
drain before the next GPU allocation. Cook/preparation errors and successful
rollback retain the previous same-source mesh. Failed rollback clears admission
and reports an aggregate failure, rather than claiming old geometry is valid.
Status exposes `activeGeneration`/`serving` alongside requested generation.

`env/browser/planet-mesh-scene-port.mjs` forwards the preparation signal to the
RHI. `rhi/webgpu.js` checks abort before mesh allocation and before commit;
rollback/disposal remain possible after abort. CPU-only invalidation remains
available after scene cancellation (menu teardown aborts first), but rejects an
open encoder and becomes a no-op after renderer disposal. The browser status
overlay now distinguishes requested and currently served mesh generations.

## Executed GPU Lifecycle Gate

`tests/planet-mesh-retention-gpu.html` uses the actual shared residency,
triangle scene and GPU scene-buffer owner; there are no mock GPU buffers.
`tools/stage-planet-mesh-retention.mjs` bundles shared ESM and records source
hashes. It stages under an existing local HTTPS server, never starts a server.

Actual Chrome WebGPU execution PASS, errors `[]`: GPU header generation stays
1 through a delayed LOD cook and not-ready GPU transaction, advances to 2 only
at explicit replacement, remains 2 after injected post-mutation commit failure
and real rollback, becomes unavailable on source change, and becomes generation
4 after a fresh source commit. Disposing residency clears admission. Six mapped
readback buffers and the device are destroyed. Raw source manifest, staged
files, report and screenshot are retained under
`docs/evidence/planet-mesh-lod-retention-2026-11-01/`.

This uses authored constant-plane geometry and GPU buffer copies, not shader
dispatch, terrain approximation, full scene images, startup or FPS measurement.
The exclusive source still has NO renderer admission. Its prior full pipeline
5613.7 ms result remains above the unchanged 5000 ms continuation cost gate.

## Verification And Remaining Work

Codex worker Anscombe added the independent retention/readiness/lifetime tests;
coordinator reviewed them, added abort/rollback-failure contracts and executed
the actual GPU lifecycle gate. Cursor paid-executor breaker remains in effect;
no paid automatic retries or redundant ratio-filling agents were started.

Full suite: 3335 tests, 3303 PASS, 32 skipped, zero failures, 88.29 seconds.
Production build PASS in 120.9 seconds, assembly PASS. Build output identifies
parent `ea521cdc` plus local changes; it is not a clean-release/public artifact.
No native application or ordinary full-scene FPS run was performed here.
Source/radius updates still use canonical fallback. The next integration must
retain/publish the complete source+geometry cohort together, account for all
views and optional pipeline demand, and avoid a mandatory slow canonical bank.
No public/native/FPS improvement is claimed by this opt-in ownership change.
