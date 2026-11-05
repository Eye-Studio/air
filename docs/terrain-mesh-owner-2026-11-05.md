# Resident Terrain Mesh Resource Owner

## Implementation

`rhi/terrain-triangle-packet.mjs` converts `packIndexedTerrainMesh` output into
the analytic shader's tightly packed three vec4 vertices per triangle, w=1.
It copies data, preserves index order/winding, validates all indices/vertices
and component error certificates, and checks an explicit byte budget before
allocating the 48-byte-per-triangle output. This expansion does not change the
regular-grid source used by DDA/Jolt and is NOT indexed vertex reuse on the GPU.

`rhi/terrain-mesh-residency.mjs` owns resource lifetime independently of browser
globals. Its identity is source object + revision + LOD + renderOrigin snapshot.
Source geometry/frame metadata must remain immutable within identity/revision.
Same-identity prepare is a cache hit, not a repack/upload. Changing revision,
source, LOD or origin requires a new packed mesh. Camera is deliberately absent
from this key; `terrain-resident-view.mjs` handles per-view camera changes.

prepare() allocates but cannot publish; commit() swaps the active entry;
rollback() restores its previous entry; transaction.dispose() finalizes either
choice and retires the unused entry. One unfinished transaction is permitted;
disposing it makes later commit attempts stale/invalid. The host must dispose
a prepared candidate if source interest changes; there is no asynchronous
source loader or automatic desired-generation planner inside this owner.
The host must coordinate this transaction with ordinary source/physics/binding
publication; no integration into those owners is claimed yet.

Each acquired frame lease retains its resource, including before submit.
release(completionPromise) transfers retention to completion of ALL queued GPU
consumers; the host supplies its real submission completion. Promise rejection
quarantines rather than freeing potentially in-use memory. Unreleased leases
and rejected completions are observable through stats/whenIdle. Retirement
waits for all leases. maxBytes includes active, prepared and retired resources,
not just the current mesh; CPU packet/driver overhead are not included.

Adapters allocate and destroy synchronously. Partial upload failure must clean
up in the adapter. Duplicate live resource handles and callback reentry reject.
Destroy failure/invalid asynchronous destroy retains charged bytes and reports
failure rather than false success. No automatic retry/unbounded background jobs.

`rhi/webgpu-terrain-mesh-residency.mjs` is the actual WebGPU adapter: storage
buffer with mapped-at-creation owned copy, device per-buffer limit check and
partial mapping cleanup. It owns buffers, NOT the device. GPU error scopes and
device loss remain host responsibilities; mock tests alone do not prove GPU
validation or successful execution.

## Actual Browser GPU Gate

`tests/terrain-mesh-residency-gpu.html` ran in the existing local Chrome QA tab,
using the existing HTTPS server, without another tab/process/server. Reported
adapter nvidia/ampere (browser does not expose a device string). It uploads A,
hits the same cache identity five times, retains A, prepares/commits B, acquires
B, rolls back to A, and finalizes B while both are still leased. A compute pass
reads A AND the retired B through their real storage bindings into readback.
Only after actual queue.onSubmittedWorkDone does B retire. Readback exactly
matches both distinct payloads. Owner disposal then retires A: two allocations,
two destructions, five cache hits, zero remaining resources/bytes/fences/leases,
zero captured/uncaptured validation errors. The test device is destroyed.

Independent review found duplicate-handle and asynchronous-destroy hazards;
both now have guards/regression tests. Repeated the real GPU gate after guards.
The retained v2 receipt under docs/evidence binds all four served source files;
coordinator verified packaged bytes equal research bytes before saving it.
The QA tab is returned to its prior game menu after evidence extraction.

This gate proves narrow allocation/upload reuse and rollback/retirement with
real GPU consumers, not terrain raster geometry, native allocation parity,
planet FPS, NVIDIA startup or ordinary game acceptance. No deployment.

Verification: 24 focused packet/owner/WebGPU-adapter tests PASS, plus retained
GPU receipt/source test PASS. Final full Node suite: 3679 PASS, 24 SKIP, zero
failures, 63.297s, with AIR_WGSL_VALIDATOR set. No Rust runtime files changed;
no native game build/launch/validation claimed. Worker closed; owned jobs terminal.
Only old FBX warnings from prior game visits appeared in the browser log query;
the dedicated GPU test reported no errors. Native game window and server untouched.

## Next Boundary

Attach this owner to ordinary source-generation/LOD publication and renderer
bindings with actual frame leases, retaining rollback across physics/host/GPU
publication. Then measure real terrain rendering against competing global and
object hits/bodyDistance/materials. Existing canonical F32 tie/clip-boundary and
rebase-precision limits remain open; full-frame quality/cost must precede promotion.
