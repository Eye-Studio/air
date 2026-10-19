# Bounded Orbital Glass Worklist

## Implementation

`shaders/webgpu/orbital-glass-worklist.mjs` composes the verified pane/internal
event kernels into a single-owner queue. `orbitalGlassQueueSeed` emits primary
reflection/first transmission and retains internal residual. Seed absorption
uses the actual first glass distance. `orbitalGlassQueueAdvance` consumes at
most one internal event with the original opaque query ray/tag/parameter.
Invalid/ambiguous geometry stops unresolved and retains the original packet.

Four emitted packets fit one record. Full output returns without consuming
pending work. `orbitalGlassQueueDrain` transfers only counted packets, updates
delivered-flux receipts and clears count; a second drain returns zero packets.
Invalid count>4 stops unresolved without reading outside the fixed array.
A mismatched pending medium cannot be processed as glass. There are no atomics:
one invocation owns a record per pass, and the host must schedule publication.

Per channel: queued + delivered + pending + absorbed = incoming. Delivered is
an ownership receipt, NOT shaded radiance. AIR packets still require full-scene
traversal, including opposite panes. NO_PENDING is only an internal-chain state,
not a statement that emitted packets or the frame are complete. Opaque packets
retain the source ray and hit distance rather than pretending to be air rays.
Metric and optical path prefixes remain separate and accumulate each segment.

ABI:64-byte packet,96-byte queue header,4packets,352-byte queue stride,16-byte
alignment;272-byte emission batch. The intended allocation is bounded tiles,
not352bytes times every full-resolution pixel. No host allocator/default graph
is registered yet. No new rendering pass is scheduled by importing this module.

The internal kernel's existing conservative error is NOT reduced to make the
queue finish. If propagated error exceeds the next step's admission bound,
processing stops unresolved with the residual intact. A production consumer
still needs a physical fallback/refinement policy and caller-owned step budget.

## Verification

`tools/orbital-glass-worklist-fixture.mjs` independently composes existing f64
pane/boundary/interface references. Four authored pane rays in two disjoint sets:
each2rays x11scenarios x17rows=374cases,748rows per backend. Actual GPU stages
are SEPARATE seed, expand, drain-consumer (named
lighting for the existing harness), compose and reference dispatches. Queue
records are written/read through real storage, not kept only in function locals.
The consumer is an ownership transfer check, NOT scene lighting. Final storage
slots contain queue +272-byte batch +retention flag, stride640bytes. Returned
packet payloads are read by a later dispatch, not just their delivery counts.

Scenarios: seed; one event/budget stop; full-output backpressure; twice-drain;
opaque termination; unknown opaque; colored absorption; drain/resume; propagated
error stop; invalid count; wrong pending medium. Actual storage arrayLength
checked352-byte queue stride in r5, then640-byte combined slot stride in r6.
Other fields,
packet metadata and original opaque ray also survive storage roundtrip.

RTX3060Ti/driver617.42:748PASS EACH Vulkan/DX12. Safe negative drops pending
when full (without an out-of-bounds write); it FAILS on both with unchanged
input/oracle. A second negative erases batch payloads AFTER updating receipts;
it also fails on both backends. Final artifacts:
`.air-agents/orbital-queue*-20261020-r6*`; g0/g1 are disjoint geometry sets.
Probe SHA256:
`44abd29a4c2d254710a4831d03a0550ec45160a16f626fe4ecefbf0c4569a0f8`.
Initial r1 exceeded the existing512row harness limit and was rejected before
GPU execution; r2..r5 were earlier case/source versions, not final acceptance.

Separate raw verifier enforces explicit absolute limits (the generic harness
also has relative tolerance): flux1e-4, energy2e-7, point0.1mm, two-segment
path0.2mm, direction3e-6, exact flags/count/tag/stride. Flux scales only by.01
for generic harness compatibility; raw verifier unscales it. No old tolerance
or golden changed. Observed on both: maxflux7.24554e-6, energy5.96046e-8,
point3.00841micrometres, path12.06233micrometres.

Focused tests cover CPU policy/metadata, fixed ABI, distinct stage sources,
immutable negative controls and raw-verifier rejection of lost residual,
duplicate ownership, energy drift and wrong ABI. Independent Averroes source
review found no actionable queue defect, but found TWO fixture coverage gaps:
drained payload and retained continuation identity were not fully checked.
Parent repaired them with storage-backed batch payload readback, independent
pending direction/feature checks, exact pending-packet preservation across
stops/drains and error-copy verification against the event module's own result.
That last check protects copying, not an independent numerical certificate for
the error formula. Review did not rerun GPU/runtime checks.

Known coverage limits: forced full queues contain two zero-filled slots. There
is no successful nonzero3-to4-to-blocked-to-drain-to-resume trajectory, and no
sustained multi-event loop. The existing error-bound rejection is intentionally
preserved; these tests do not prove that a production workload drains fully.

## Clean Checkpoint

Selective new files on clean parent8f46b7be; no primary shader/host overlay.
Clean full suite1210PASS/0FAIL/2existing skips,1212total,8.529s; web buildPASS.
Logs `.air-agents-orbital-queue-{full-test,build}-20261020-r6.log` stay untracked.
Complete generated fixture JSON from clean and primary exactly matches BOTH
actual GPU inputs. Positive shader SHA256:
`a0afcdc54928f2e8d2933598c1747ef90f5247d7004b6fcc2049bc810682bf0a`.
No app/native rebuild is required for this unregistered module; actual new
WGSL dispatch is separately proved above, not inferred from the build.

## Integration Limit

This is the staged GPU queue/consumer contract, NOT active application glass
replacement. The old three-leg renderer remains. Next add bounded tile host
ownership and primary feature/error admission, real opaque hit records and the
scene/light consumers for emitted AIR packets; preserve residuals and refine
unresolved rays. Actual browser/native images, normal-clock FPS and platform
parity still need acceptance. No site deploy or portable-package replacement.
