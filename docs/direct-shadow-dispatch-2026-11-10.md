# Query Dispatch And Sky Compiler Follow-up

## Source Change

`ray-direct-shadow-query-builder.js` accepts optional `queryDispatch:'pixel'`.
Default remains `lanes`, byte-identical generated shaders. Pixel mode executes
the bounded active samples in one invocation using their storage-provided count;
body and character Z dispatch become1 instead of5. Canonical intersections,
emitter order, sample positions and240B record remain unchanged. No game/native
host option enables this research variant; ordinary defaults remain unchanged.

The actual complete browser owner compiled/executed both organizations on the
RTX3060Ti. Every output word in32timed views matches both organizations and the
previous independently retained canonical graph. Primary packets and four
G-buffer images also match the previous fixture exactly. Source hashes and
actual packets are checked before accepting that transitive numerical oracle.
This is a320x192 Earth/ETOPO/house fixture with placeholder material, not ordinary
game FPS, actor, water, cloud or line-emitter acceptance.

## Performance Not Accepted

Baseline in THIS run means lane queries, NOT the original five-stage Direct.
Although interleaved four-sample median arithmetic passes the relative budget,
it is NOT eligible for performance promotion. Individual identical passes vary
from1.5ms to40ms; sampled pixel measurements range10.09..54.98ms. Diagnostic
stage timestamps also show long gaps on an ordinarily inactive first body pass.

Windows GPU-engine counters immediately after the run attributed71% load to
PID31816, identified as Chrome's GPU process; a retained later observation shows
69%. Its process identity is in the adjacent process-observation.json. Other
applications were NOT suspended/terminated. User approval to close Chrome was
requested; no reply yet. Isolated FPS remains OPEN. Earlier15.04vs4.75ms data
still justifies NOT promoting the candidate, but should not be presented as a
proven intrinsic3x architectural regression under this newly observed contention.

The stage diagnostic splits20dispatches into separate passes; it preserves
output at runtime but changes workload boundaries, so its sums are NOT normal
grouped-pass timings. Quantized zero small stages are retained, not discarded.
The two actual pixel query modules pass Naga separately; this does not establish
native runtime or Metal acceptance.

## Rejected Sky Shortcut

Independent Newton review located the small-radius fallback retained by
`getPrimarySkyColorFromProMiss`. A finite packed-radius>1 source specialization
was implemented and compiler-tested, but it still took41.322s for pipeline
creation (module diagnostics17.7ms, no errors). No controlled cold-cache ratio.
All source/host flags and tests for that shortcut were removed again, preserving
canonical small-body behavior rather than accumulating unused options.

The remaining real cause is explicit in `ray-atmosphere.js:opticalDepthToSun`:
each call first invokes full `intersectGravityBody`, then integrates four density
samples. `integrateAtmosphereSegment` invokes it at12scatter sample positions,
and primary sky invokes it for camera-Sun extinction too. Those nested canonical
terrain/relief closures remain in the compiled sky producer.

Next source boundary: prepare exact camera/scatter ray origins -> reusable
canonical body-query kernel -> unchanged density/scattering resolution. Preserve
biased origins, small-body clipping, blocked sentinel-1, actual Sun direction,
F32 operation ordering and all medium math. Do NOT replace terrain visibility
with an arbitrary spherical/ambient approximation or disable atmosphere.

## Evidence

`direct-shadow-dispatch-20261110/qualification.zip`:12542259bytes,
SHA2569cb5d893e7d15c76ca62c37f107e87f346961f72ad97e165305bca65dce2c098.
Contains executed sources, modules, packets, full outputs, all raw owner/stage
timestamps, exact-reference assertions and terminal owner receipt. PID13348
exit0 in125.18s; no live GPU child remains. Body compiler6.72s lanes vs11.88s
pixel, not a cold-cache ratio or a startup win. Shared modules compiled once.
QA compiler caching was subsequently tightened to reuse the exact layout object
as well as entrypoint/source; explicit shared read/write layouts make this safe.
That CPU-only cache repair is not relabeled as new GPU execution.

`primary-sky-planetary-rejected-20261110/qualification.zip`:68790bytes,
SHA256058f2214523711e4817d4972e37ef235a7b8cc8cda735c9f516e8ae0f21295f0.
Retains executed41s candidate WGSL, exact request/adapter/phases/owner and capture
tool. Compile-only, no image or source promotion. Reproduce the retained source
with rocket-core-compile-bounded.mjs; the rejected source-generation flag no
longer exists in the main factory.

Focused15tests PASS (dispatch/reference evidence, pixel assembly, rejected
shortcut, tick and world contracts). Actual two pixel modules Naga PASS; normal
assembly/name check PASS. Full root suite:6276tests/6238PASS/38skip/0fail in
304.27s; existing test session89516 is terminal exit0. Local log:
`.air-agents/direct-shadow-dispatch-suite-20261110.log`.
One Codex specialist Newton, CLOSED; Cursor breaker stayed closed, no paid retry.
No deployment: neither faster startup nor isolated all-mode cost has passed.
