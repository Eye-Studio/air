# Browser Device Session And Pipeline Reuse, 2026-10-29

## Ownership

`rhi/webgpu-device-session.js` lazily owns one document device and the existing
bounded immutable pipeline cache. Fresh menu only installs CPU-side factories;
no adapter/device is requested. Each ordinary RHI gets an exclusive lease.
Scene close still drains boot, compilers, submitted work and borrowed-resource
retirement before releasing the lease. Idle menu retains the device, not scene
buffers, textures, bind groups, simulation or rendering work. Glass remains a
separate full-document host; no cross-document or native disk cache is implied.

The session preserves the previous requested feature/limit contract (optional
timestamp-query and at most8storage textures). Changing the timing contract
retires an idle device. Loss retires device-specific pipelines. Abort during
device creation leaves a document-owned idle device rather than an orphan lease.
One device error/loss observer serves the active lease; retirement clears its
callback so old scenes cannot alter successor diagnostics.

`rhi/webgpu-pro-pipelines.js` supplies exact source, entry point and plain explicit
group descriptors to `rhi/webgpu-pipeline-cache.js`. Hits do not create a module,
repeat shader diagnostics or create another compute pipeline. Scene groups and
transport buffers are always newly owned. The pipeline progress stage includes
module validation on misses; no fictitious separate shader timing is reported.
Source assembly itself still runs to establish the exact key. Only Pro compute
pipelines are cached; post/raster/rigid pipelines are not yet integrated.
An owner admission callback is not part of the immutable key: it runs before a
miss creates its module and again after diagnostics, before GPU pipeline creation.
Thus leaving during module validation cannot start a new heavy compiler job.
Already-submitted pipelines still drain normally and remain reusable.

RHI constructor failure discards its lease after draining. A failure in critical
refit/monitor/admission retirement deliberately retains device/resources for
explicit retry. After those gates, a resource-cleanup failure unconfigures the
canvas and discards the device instead of stranding a lease or reusing uncertain
resources. Never weaken those gates merely to make menu navigation proceed.

## Evidence And Open Gates

Executed focused tests cover sequential device identity, exclusivity/fences,
features, abort/failure/loss/replacement, active-only loss callback, actual RHI
cleanup failure, existing retirement retry, immutable Pro pipeline identity and
explicit-layout equivalence across ten core/reflection/transport variants,
including read-only storage/dynamic offsets. Synthetic WGSL/device tests do not
prove real GPU layouts or compilation performance. Shared WGSL is unchanged.

Independent Codex reviewer Arendt found stale per-scene device observers and
lease loss after target cleanup errors. Coordinator fixed both and added executed
regressions, while retaining the borrowed-resource retry tests. Bounded delta
rereview found no remaining concrete issue in those fixes, source-only. Full
development suite2446PASS/34skip/2480total52.631s. Clean build and actual
same-device/cache-hit/image/menu GPU checks and
public acceptance are pending. No speedup, cold-start fix, native parity or FPS
gain is claimed at this stage. This is not the already published604b3b66 scene
factory release.
