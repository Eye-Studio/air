# Pipeline Cache Diagnostics

## Implementation

`rhi/webgpu-pipeline-cache.js` adds constant-sized per-device counters to the
existing immutable `snapshot(device)`. Existing
`window.EngineWebGPUDeviceSession.snapshot()` includes this cache snapshot;
no additional browser polling, renderer API, source hashing, event history,
compilation, resource ownership, or shader changes are introduced.

| Field | Meaning |
| --- | --- |
| `pendingHits` | Requests that reused an unsettled cached build |
| `readyHits` | Requests that reused a ready cached pipeline |
| `evictions` | Ready LRU entries removed to admit a new miss |
| `uncachedBuilds` | Misses admitted uncached because all bounded entries were pending |
| `activeBuilds` | Admitted build promises not settled, including uncached builds |
| `peakActiveBuilds` | Maximum such outstanding promises on this device |
| `moduleRequests` | Calls attempted to `createShaderModule` |
| `pipelineRequests` | Calls attempted to `createComputePipelineAsync` |
| `rejectedBuilds` | Rejected build promises, including abort/retirement and validation failures |

The old `pending` field counts only pending CACHED entries. `activeBuilds`
continues to count outstanding work after cache retirement until it actually
settles; clearing entries is not cancellation. Peak promises are not parallel
GPU execution or driver compile concurrency. Requests include synchronous
throws; they are not counts of successfully created modules/pipelines.
`hits = pendingHits + readyHits`. Counters are cumulative per device, not per
scene or per bank. An old frozen snapshot never updates retrospectively.

## Observation

In the existing game tab, take session snapshots before scene entry, after
startup, after returning to the menu and after re-entering the same scene:

```javascript
JSON.stringify(window.EngineWebGPUDeviceSession.snapshot(), null, 2)
```

Keep resolution, feature settings, timing-feature request and revision equal.
Compare device identity first. On the same device, rising `readyHits` without
`moduleRequests` means reuse. Rising `evictions` or `uncachedBuilds` distinguishes
bounded-cache pressure from a new structural variant. A miss alone cannot
prove an unnecessary rebuild; exact source/layout/constants may differ. A new
device legitimately needs new pipeline objects. The global accessor describes
the current session, not an old retained renderer reference.

Use existing renderer core/transmission/reflection and relief/cloud status
queries alongside the shader checklist for bank demand. These counters do not
identify the requesting bank, measure duration, provide persistent disk cache,
or establish the cause of a driver stall. See
`docs/shader-bank-identity-audit-2026-11-07.md` for source identity contracts.

## Verification

69 focused tests passed, zero failures/skips: cache/session/Pro integration,
cloud/source banks, current source and retained evidence checks. New cases
cover immutable snapshots, no diagnostic compilation, synchronous module
failure versus pipeline failure, uncached outstanding work and retirement
draining. Independent review found synchronous malformed sparse-descriptor
rejection could occur after accounting. Descriptor copying/validation now
precedes miss accounting and LRU mutation; its regression confirms no counters
or ready cache entries change on rejection. Existing LRU/dedup/layout/device-loss
behavior remains covered.

No ordinary browser startup trace, performance claim, native shader change or
deployment is implied. This is instrumentation for the next live observation;
the full original goal remains incomplete.

## Current Solar Trial Closure

Two source-shape trials failed compiler gates on current Solar7955, not historical
f811: camera/volume static-call fusion25.217->30.593s (required<=0.80), and cached
field-provenance global exit25.217->39.201s (required<=1.10). The latter explicitly
reuses the former's original before bytes; it is not another control execution.
See `docs/sky-sun-call-fusion-2026-11-07.md` and
`docs/global-field-reuse-exit-2026-11-07.md`. No after/image/native cost matrix,
ordinary activation or compiler-cause attribution followed. Cache counters do
not establish the cause of these API wall observations. Both implementations
are closed; resource representation remains a separate qualification question.
