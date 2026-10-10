# Bounded GPU Buffer Retirement

## Implementation

Selected candidate: `C:/Users/f-sai/.codex/worktrees/perf-web-release/gl`.
`rhi/gpu-buffer-retirement.mjs` exports
`createGpuBufferRetirementOwner(device, { maxPendingBatches = 16 })`.
The path already contained `createGpuBufferRetirement`, used by liquid
resources; that legacy export is preserved unchanged.

The new owner requires explicit `queue.onSubmittedWorkDone()` and a thenable
`device.lost`. It uses no GPU globals, mapping, command encoders or submissions.
Buffer validation is structural (`destroy()`), not a cross-realm GPUBuffer
brand check; callers must supply actual buffers from the supplied device.

## Contract

- `register(buffer)` returns the buffer, adding it to owned/live sets. Duplicate
  registration, including a previously destroyed buffer, is rejected.
- Call `assertCanRetire()` before replacing resources. It rejects when closed,
  failed, or at the pending-batch bound. It is a synchronous preflight, not a
  reservation: caller operations must not interleave another retirement.
- `retire(buffers)` validates the entire nonempty iterable atomically: every
  entry must be unique and registered LIVE. It immediately marks entries
  non-live and synchronously captures completion of already-submitted work.
- Successful completion destroys the batch and deletes strong references.
  Registered/destroyed history uses WeakSets. `isLive`, `failure`,
  `pendingBatchCount`, `ownedBufferCount`, and `liveBufferCount` are observable.
- Unknown fence errors retain ownership, record `failure`, and block new
  registration/retirement. They do not authorize destruction. Returned promises
  reject, but have internal rejection handlers for fire-and-observe callers.
- `dispose()` permanently closes registration and captures a fresh prefix.
  A confirmed prefix releases all remaining ownership and settles older pending
  batches, even if their original fences never settle. Concurrent calls share
  one promise; successful disposal is idempotent. Failed disposal can be retried.
- Actual fulfillment of `device.lost` permits destruction and wakes pending
  waits via Promise.race. Rejection of a loss observer does not prove loss.
  Destruction exceptions retain not-yet-released ownership for disposal retry.

Caller must guarantee that no UNSUBMITTED encoder and no future consumer refer
to retired buffers. For disposal, that guarantee covers every owned buffer.
Queue fences cannot prove this boundary. A failed retirement is non-live but
remains owned until successful disposal or actual loss. Never register borrowed
buffers. The batch bound limits outstanding retirement batches, not buffers per
batch or total allocation bytes.

## Integration And Evidence

Browser RHI submits through `rhi/webgpu.js`; character resource growth and
disposal live in `rhi/character-shadow-refit-pass.mjs`. The coordinator owns
epoch kernels, packets, and driver integration. This candidate changes none
of their shader ABI, settings, frame graph, or scheduling.
Native scheduling (`native/src/gfx/renderer.rs`) remains independent; this
JavaScript owner is not a Rust/wgpu retirement implementation or MetalFX path.
No browser quality defaults or backend capabilities are changed.

Focused command: `node --test tests/gpu-buffer-retirement.test.mjs`.
Controlled fake fences cover prefix capture, no early destruction, invalid
batches, capacity, failure retention/retry, ignored rejection handling, actual
loss/no-hang, rejected loss observers, concurrent disposal, later-prefix
recovery, destroy exceptions, and strong-collection cleanup. Source assertions
check weak tracking and absence of mapping/submission/GPU globals.
These checks do not demonstrate real GPU execution, browser visual acceptance,
native platform acceptance, garbage-collector timing, or performance gains.
