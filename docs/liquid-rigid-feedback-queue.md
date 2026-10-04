# Bounded Rigid Feedback Snapshot Queue

Checkpoint 2026-10-05. Host-owned ordered **48B COPY** queue for root-gated
capillary reaction feedback. Not a Jolt consumer, pressure/CCD reaction,
full two-way physics. Production stepFrame has opt-in capture integration.

## API

`rhi/liquid-rigid-feedback-queue.mjs::createLiquidRigidFeedbackQueue(device,
{capacity=3, bufferUsage, mapModeRead})` returns a bounded pending queue,
capacity1..64 and at most128 tracked owner/body-generation pairs.

`encodeCapture(encoder, {buffer, frameId, ownerGeneration, bodyGeneration,
solverFrameGeneration=1})`
is synchronous. It prevalidates positive u32 IDs/generations, an external
**48B+ COPY_SRC** feedback buffer, occupancy `< capacity`, and
duplicate/out-of-order attempts **per owner+body generation** before recording
commands. It allocates a unique owned **48B COPY_DST|MAP_READ** snapshot,
`copyBufferToBuffer`s on the caller encoder, and returns a ticket that preserves
host generations. The caller must encode this on the **same** encoder after
reaction publish and **before** the next fluid attempt, then `queue.submit`
itself. The queue never submits, never calls `writeBuffer`, and never reads
particle positions.
Solver-frame generation is a positive u32 host epoch carried immutably by the
ticket, hostGeneration and decoded snapshot; reject feedback after rebasing.
It is not part of the48B GPU payload and does not reset owner/body chronology.

Call `ticket.markSubmitted()` only after successful submission. `ticket.read()`
before that rejects without mapping or consuming its reservation. It runs
`mapAsync(READ)` once, copies/decodes the
48B record (finite impulses, zero padding, `accepted∈{0,1}`, momentVersion1,
reserved last word zero,
matching `frameId`; `accepted=0` requires exact zero impulses), and stores an
immutable result. `ticket.ready` is only the promise created by explicit
`read()` — mapping does not auto-start at capture. Pending occupancy releases
after the read settles. `dispose` is idempotent and invalidates in-flight maps
without buffer reuse. Frame IDs are not shared across generations.
Tickets expose frozen identity/read/cancel APIs, not mutable internal buffers.
Cancel releases pending occupancy; an unsubmitted latest reservation may be
retried, while submitted attempts retain their monotonic identity history.

`stepFrame(packets,density,{captureReaction:{queue,ownerGeneration,bodyGeneration}})`
requires the same GPU device and reaction-enabled configuration. It captures
after publishRigidReaction in the original encoder, marks only after submit,
and returns boundaryReaction.snapshot. No extra queue submission or whole-fluid
readback. Encode/submit and synchronous/asynchronous fence failures cancel
the ticket. Generations are caller tags, not proof of association with a live
Jolt body; the consumer must validate current generations before application.

## Limits

Coordinator owns Jolt application, body lifetime, pressure/contact impulses and
runtime scene wiring. Mock host tests are not WebGPU device execution, native
Vulkan/Metal, MetalFX or frame-time acceptance.

Cursor job5b165f94 timed_out600.787s with three allowed files/no violations;
salvaged source was independently reviewed and corrected, not treated as a
completed worker delivery. Coordinator/Volta fixed premature read and rejected
fence leakage, private ticket state, format version and bounded history.

Actual WebGPU acceptance: threecases in `tests/liquid-rigid-feedback-gpu.html`
pass/errors[]/console[], including two submitted copies with source overwrite
BEFORE requesting first mapping, owner-generation restart and mismatched rawID
rejection. Evidence `.air-agents/rigid-feedback-snapshots-gpu-20261005.json`.
Production44case physical-root page also compares each reaction snapshot to
its separately copied raw48B payload; see rigid-reaction integration contract.
The optional production `?jolt=1` mode now applies10case snapshots to an actual
isolated Jolt body; read `docs/liquid-jolt-feedback.md`. The standalone queue
page still has no Jolt. Neither establishes playable-scene FPS or full coupling.
