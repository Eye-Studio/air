# Optical Character GPU Inputs

## Ownership And Admission

`rhi/webgpu-optical-character-inputs.mjs` owns at most three previous-geometry
storage buffers and three 16-byte motion-policy uniforms. Explicit prepare is
lazy: Off and enable alone create no GPU buffers. Stage snapshots CPU data before
validation/upload, checks the complete shared header, finite positions, generation,
reserved words, original-index bounds and recomputed FNV topology. Exact topology
comparison also runs on reuse; buffer identity/hash labels are not proof of data.

Before allocation, `(packetBytes+16)*maxInFlightFrames` must fit the declared GPU
budget and device storage/buffer limits. The default budget is 16MiB, not implicit
resolution or geometry reduction. Actual astronaut packet is 1,925,956 bytes:
one allocated slot costs 1,925,972 bytes; reservation for three is 5,777,916 bytes.
CPU staging copies and topology metadata are not included in GPU byte counts.
This input budget is additional to the optional optical graph's owned payload;
ordinary integration must account for both and the borrowed scene assets.

New slots upload the whole packet including original indices. Reuse uploads only
the position/header prefix after validating unchanged topology. Policy is packed
through `engine/render/optical-motion-frame.mjs`; cold/invalid previous geometry
does not become valid merely because a packet exists. All slots keep separate
buffer identities while submitted. If no slot is available, admission rejects;
stage never waits synchronously, overcommits or rewrites a submitted slot.
CPU snapshot/full topology validation cost is not performance-admitted yet.

The exact encoder must be submitted before its private ticket's afterSubmit hook.
Queue completion permits reuse; it is NOT GPU validation/image attestation. Status
explicitly says `submissionValidation:'not-observed'`. Off/dispose additionally
capture a fresh fence, including discard-only/partial-write paths: writeBuffer
already enqueued work even if the consuming encoder was abandoned. Fence failure
quarantines resources until actual device loss. Cleanup attempts every buffer,
removes successful destruction from ownership and retains failed allocations.

## Browser RHI Bridge

`env/browser/modules.mjs` registers the shared owner without creating it.
`rhi/webgpu.js` exposes prepare/stage/status methods. Prepare runs outside frames;
stage requires one active, non-generated scene frame and returns only the two
GPU input buffers. Submission/discard remain private to the RHI. Successful
queue.submit precedes retirement; refit/submit failure and disposal abandon the
ticket. Device loss can already have invalidated it: abort tolerates explicitly
lost/closed/failed owners while still rethrowing unexpected discard failures.
Failed retirement never frees a slot through that abort path.

This is GPU input plumbing, not a new drawing route. The ordinary renderer does
not request optical primary ownership yet. No extra shader compilation, buffer
upload or GPU allocation occurs in ordinary Off frames. The original pose
commit/discard bridge remains responsible for CPU presented state. Native hosts
have not gained this buffer owner; shared packet/WGSL contracts are not parity.

## Actual Verification

`docs/evidence/optical-character-inputs-managed-20261108` executes the existing
full-mesh dry optical graph with the new buffer owner:74 frames, actual94,800
triangles, pose/sphere/camera/focus changes. All105 readbacks and74 fresh sample
hashes match the original graph. The fixture has a known initialized previous
pose, including its first frame; it is not an ordinary cold-start pose claim.
One slot is reused after each awaited fixture frame. Resource disposal is zero.
This fixture's waits/readbacks are validation, not a live performance policy.

`docs/evidence/optical-character-inputs-ring-20261108` independently submits three
different geometry/policy slots before awaiting fences. A real WGSL consumer
reads every word, including original indices and policy. Mutating CPU source
cannot change queued data. A fourth concurrent stage rejects; after completion
the first slot is reused and its prefix update reads correctly. Discard-only
shutdown then releases all buffers. The tiny consumer checks buffer protocol,
not character imagery. Both owned jobs finish exit0 with zero GPU errors under
the existing6GiB/120s/4GiB-free/256MiB guard; their outer validation scopes are
independent of the owner's intentionally unobserved validation status.

Mock tests cover malformed/aliased input, three slots, partial allocation/write,
fences, cleanup failures and loss. Production RHI method/submit/dispose fragments
are executed in VM tests; a device-loss regression prevents stale-ticket abort
from bypassing cleanup. Independent review found that race, and the fix preserves
quarantine rather than freeing data unsafely. Archives authenticate current shared
sources and reference unchanged sibling assets instead of duplicating them.
Full Node suite passes 4,996 tests with 38 skips and zero failures. Initial
failures were isolated disposal-harness contexts missing the new owner/abort
bindings; those harnesses now also verify optical retirement failure preserves
borrowed resources and allows cleanup retry. Production web build completes in
147.0s; offline Cargo check and shared pass assembly pass. Existing warnings
remain. These build checks do not activate or prove native optical rendering.

## Remaining Work

The renderer still needs the optical bank's ordinary scene layout/feature routing,
exclusive full-BVH character primary instead of late raster, automatic complete
physical demand, reconstructed fallback and HDR/focus/exposure output wiring.
Dry point-lit graph qualification does not cover Lab line lights, planetary/water/
glass/indirect transport or asymmetric XR. Ordinary bokeh copies remain OPEN.
Line-light transport must be qualified before treating the current Lab scene as
supported; do not just wire the dry point-lit graph and silently omit its lamps.
Packet validators currently assume a globally defined SharedArrayBuffer; add a
no-global capability control before enabling optics in unisolated browser hosts.
No new production release, ordinary image/FPS, native GPU or full-goal acceptance.
