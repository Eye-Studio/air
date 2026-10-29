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
development suite2446PASS/34skip/2480total52.631s before the final admission guard.

## Clean Candidate And Actual Runtime

V3 selective930691941a19dfb0ab6e8a08132ea107249f206d, parent604b3b66:
13paths/2001nonasset source blobs verified/normal index preserved. Clean Node
2348PASS/21skip/2369total51.017s; build107.1s/app.defbd7711d/dirty=false.
Assembly/unresolved-name check passes; this is not native compilation/gameplay.
Initial clean fixture failures were optional development SkyFrame expectations,
not new runtime failures; fixtures now explicitly preserve both source variants.

Existing local HTTPS4173/tab1570324723, actual V3 Lab OFF->ON/reflections ready,
image/menu/Lab ON/image/menu, restored original OFF and errors[] pass. Device1
served both leases. First release:14entries/0hits/14misses/0pending; second:
14entries/14hits/14misses/0pending. This is actual admitted-pipeline reuse, not
merely module-cache unit tests. `v3-sessions.json` and V3 captures/logs are under
docs/evidence/device-session-pipeline-reuse-2026-10-29/.

Earlier V2a5ec33ee/app.7eff648999 additionally ran Lab twice and Orbit twice,
all on device1: final28entries/28hits/28misses/0pending. Five actual Glass stages
were ready at roughly1ms each on repeat; first Prepare83.317s/Expand18.916s/
Lighting29.455s/Solar113.667s/Compose47.077s were cache-uncontrolled cold evidence,
NOT a controlled compiler A/B. Actual Orbit image retained existing visual
quality concerns; this validates bindings/dispatch/readiness, not final art.
V3 changes only the owner admission callback/test/docs from V2; no WGSL, resource
layout, render math or default quality changed. V3 Orbit was NOT rerun: retain
that distinction rather than mislabelling V2 evidence as V3 runtime acceptance.

Both tabs returned to menus; no extra tab/server/native renderer was started.
Timing windows include ~1Hz RAF and mixed focus/warmup, so no FPS gain is claimed.
This does not solve first compilation, page reload compilation, Earth frame cost,
post/raster/rigid pipeline reuse, native parity or whole-scene quality.

Main fast-forward93069194 succeeded2026-10-29T17:17Z. Deploy40919830605 succeeded;
independent HTTPS revision/bundles/UI verification confirms public app.081204214c.
Ordinary PUBLIC Lab/menu/Lab/menu passed with ready logs, actual images, errors[]
and the same device1. Release1:14entries/0hits/14misses/0pending; release2:
14entries/14hits/14misses/0pending. Evidence is prefixed `public-` in the same
folder. Both public and local tabs are now menus. This accepts delivered browser
document/Pro reuse, not first cold compile, FPS improvement or native parity.
