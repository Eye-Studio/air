# Primary Sky View State Owner

Status: OFF resource integration candidate. Not registered in the main RHI.

The existing `shaders/webgpu/primary-sky-view-split.mjs` factors camera-common
Sun visibility and transmittance into16B at group3/binding0. Ray-dependent
atmospheric integration stays in the consumer. Earlier isolated sky-image
evidence had mixed day/night cost; it does not qualify ordinary performance.

`rhi/primary-sky-view-owner.mjs` supplies one retained16B STORAGE|UNIFORM buffer
per view slot(max4, default2), producer storage group and consumer uniform group.
No per-frame buffer allocation, CPU clear or cross-frame validity reuse.

## Lifecycle Contract

Begin a frame with an opaque identity. After publishing immutable scene/view
inputs, prepare each view on its command encoder with matching view/source
tokens, producer pipeline and scene bind group. Identical preparation is reused
only inside that frame and encoder. A changed same-slot identity rejects.
Acquire requires the exact prepared encoder/view/source; unprepared, failed,
different-eye and previous-frame requests reject rather than reading stale data.

The producer binds scene group0, empty groups1/2 and storage group3, then dispatches
one workgroup. Caller encodes consumers afterward using the returned uniform
group. Caller must actually queue.submit before submitted(); the owner cannot
prove a queue submission or certify immutable bytes from token identities.
Discard requires abandoning encoders, never submitting them later.

Dispose requires a closed frame, invalidates new requests and waits for
queue.onSubmittedWorkDone before buffer destruction. A rejected fence does not
authorize early destruction. Allocation failure rolls back the new buffer.
This does not implement browser/native scene routing, asynchronous shader-bank
publication or feature toggles. Actual optical/full-frame/cost/native gates
remain open; no FPS improvement is claimed.

## Verification

Nine owner mock tests plus three existing split-source tests pass. Coordinator
review found sparse emptyGroups were not rejected by Array.map; fixed with
explicit index checks and tested before allocation. No unresolved source review
finding is claimed to prove optical integration.

Actual D3D12 child13660 completed0.547s/errors0. Synthetic producer/consumer
pipelines exercised two view slots across two frames, distinct GPU-written
vec4 values, stale-acquire rejection and unchanged16B output-tail canaries.
Disposal fenced the submitted commands. This validates actual storage/uniform
binding and ordering, not the atmospheric formulas, complete-frame appearance,
native runtime or speed. The archive retains decoded value receipts and executed
owner/tool source, not raw readback buffers or GPU timestamps.

Archive `docs/evidence/primary-sky-view-owner-gpu-20261116.zip`, SHA256
`e622b243613c5263fec88f207b84c729645ce422b853541c7e29055195c5a553`.
All worker/GPU handles terminal. Next attach this owner to a controlled actual
split-sky graph with current source contracts and same-view image/stale controls;
do not repeat this successful synthetic test as optical acceptance.
