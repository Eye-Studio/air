# Bounded Atmosphere Request Gather

## Tiled Full-Pass Result

Actual child27640 terminal0/328.560s. RTX3060Ti/D3D12,512x320 mono,horizon:
640tiles,144withrequests,174572total,0overflow,max4049queries/tile. Same total
as independent untiled capture. Entire RGBA16F HDR byte-exact (163840pixels,
absolute max0). Request storage262176B, not a per-pixel full-frame queue.
These are accounting/image gates, NOT timing or a speed improvement: original
scalar visibility still runs.640passes are not a shipping scheduler.
First tile has0queries, so its saved record buffer is EMPTY. This capture does
not qualify tiled request-record identity at all; only header counts/rectangles
and HDR are nonvacuously checked. Select an active tile for future record capture.

Raw evidence docs/evidence/atmosphere-tiled-full-frame-20261112:640raw32Bheaders,
both HDR buffers, shader/source, first-tile records, reports and process receipt.
Independent offline test reconstructs disjoint coverage, checks every rectangle/
epoch/count/overflow and HDR hashes. Five focused evidence/planner/owner tests
pass. The frozen GPU source preceded later explicit zero-overflow/fullwidth and
first-record-strengthening assertions; offline checks qualify those recorded
values independently, not a pretend rerun. Other solar states/stereo/native/
actual gather+solve+fallback+resolve performance remain unqualified.

## Tiled Full-RHI Wiring

AIR_ATMOSPHERE_TILED_GATHER=1 requires existing gather/counter/budget/UI/residency/
near-ground/view/Sun flags. It builds the32B-header shader and uses the ordered
owner at the actual512x320 private atmosphere encoder.640tile dispatches reuse
262176-byte request storage; header upload/readback20480B each and first-tile
records262144B. Entire poisoned output still requires finite, byte-exact HDR.
After the queue fence, sum all tile headers, validate rect/epoch/count bound and
zero aggregate overflow. Only first-tile records retained; they cannot establish
whole-frame identity uniqueness. Fixed mono viewport only; no stereo acceptance.

Eight focused host/planner/lifecycle tests pass. Independent review confirms
copy offsets/layout/reset and whole-image comparator, but this is NOT runtime
acceptance. Real full-RHI child27640/session21036 launched with trusted systemCA;
poll the same owner/output .air-agents/atmosphere-tiled-full-frame-20261112 before
any new GPU job. Later fullwidth/header/record checks were strengthened while
that process was live; its frozen source receipt defines actual tested scope.

## Ordered Tile Encoder Candidate

rhi/atmosphere-tiled-gather.mjs owns ONE32+capacity*64 request buffer, a32B/tile
header upload and counter readback, and one bounded first-tile record readback.
It encodes header-copy -> tile compute -> counter-copy sequentially for every
tile. Queue.writeBuffer is used only to upload all headers BEFORE submission;
never repeatedly overwrite one header between dispatches on the same encoder.
This avoids the last-header-wins bug and per-tile request-buffer allocation.

Lifecycle idle->armed->encoding->encoded->submitted->idle rejects reuse until
caller has fenced and called complete(). Epoch strictly increases, no wrap.
Caller owns the actual queue fence, scene/output/gather groups and pipeline;
dispose rejects an unfenced submitted state. On an encoding failure, abandon
that encoder; never submit partial work. No queue results/visibility consumption.

Four mock/planner tests pass for copy/pass ordering, bounded allocations, coverage,
epochs, reuse and disposal. This is NOT GPU compilation/dispatch of tiled mode or
HDR acceptance, and is not registered in browser/native renderer. Global shell
early rejection already exists in intersectGlobalReliefDistance; no duplicate
analytic bypass was added. Next actual tiled QA integration and full HDR/cost.

## Tiled Admission Candidate

OFF buildAtmosphereRequestGather(source,{selector,tiled:true}) uses32-byte header:
same counter/epoch words followed by tile originXY/sizeXY atoffset16. Record data
starts32. The main entry rejects rounded-up tile lanes, offsets gid BEFORE the
original proPixelCoord (preserving view offset), then executes original transport.
No shader variant per rectangle; host updates the header between fenced batches.
Default full-frame16-byte ABI is unchanged. Existing full-frame/identity evidence
does NOT qualify tiled mode; only source-selector and byte-recovery tests pass.

rhi/atmosphere-query-tiles.mjs lazily partitions a bounded viewport without a
per-frame list allocation. Caller supplies capacity and a DECLARED per-pixel
request bound. CPU tests prove disjoint exhaustive pixel coverage/partial edges
and capacity under that declared bound; they do NOT prove the shader request bound.
Overflow must still cause UNKNOWN/fallback, never clearance. Current row partition
can create hundreds of dispatches: this is memory admission, NOT a measured fast
schedule, full GPU batching, a solver integration or a performance acceptance.

Deterministic identity follow-up1412 terminal0/13.650s: same exact gather helper,
single invocation publishes25 requests for pixel42,7 into17slots. Stored ordinal
0..16 exactly;8overflow; shader terminal private ordinal25 proves increment after
discard. Header epoch8 and all stored epochs8 after previous concurrent epoch7.
No stale-result consumer is tested. Raw binary evidence and offline test:
evidence/atmosphere-gather-identity-20261112/.

Fixed preflight save(): Buffer previously serialized as JSON object despite .bin
extension. Older synthetic gather-control.bin is JSON, NOT raw binary; immutable
historical files retained. New identity evidence is actual1104-byte raw buffers.
Full-RHI HDR evidence uses a different writer and remains actual raw binary.

## Identity Revision (After Full-Pass Capture)

New OFF version uses header epoch atbyte8 and reserved0 atbyte12. Record row3
stores per-pixel request ordinal,epoch,0,0. Ordinal increments before capacity
rejection; each actual atmosphere invocation initializes it once, not per segment.
Host increments epoch without wrap, copies/checks full16-byte header and validates
every stored record epoch and unique pixel/ordinal. Single mono dispatch with one
invocation per pixel is required; overlapping view/Z dispatches are NOT admitted.
Epoch is owner-local: add an external owner/session namespace before combining
captures or publishing results across owners. This is NOT yet a result-consumer ABI.

Identity preflight24924 terminal0/21.416s: full atmosphere compiles; synthetic GPU
265requests/17stored/248overflow,epoch7,17unique retained keys PASS. It includes
repeated publications but retained ordinal1 is not guaranteed by scheduling;
increment-after-overflow coverage remains source-only. The prior174572/HDR capture
uses older reserved-zero records and does NOT qualify this identity revision's
full frame. Existing immutable raw evidence has not been relabeled.

## Actual Full-Pass Acceptance

Packed full-RHI process17948 terminated0/325.604s. RTX3060Ti/D3D12,512x320,
real point-detail packet, actual selected atmosphere boundary. Horizon capture:
174572admitted,4096stored,170476overflow; all stored pixel/sample/magic/finite ray
records valid. Instrumented and reference RGBA16F HDR byte-exact over163840pixels;
max absolute/relative error0. No GPU validation errors, owner deadline not expired.
This confirms accounting and image preservation for ONE horizon state, not all
solar states, browser FPS, bounded traversal throughput or runtime queue activation.

Raw evidence: evidence/atmosphere-request-gather-frame-20261112/. Includes exact
source, both HDR buffers, request prefix, report and process receipt. Offline
test verifies raw HDR hashes/equality, source hash, counts and every stored record.
Request prefix is nondeterministically scheduled, NOT uniform spatial sampling.
No result consumption or per-frame/view/call unique identity exists yet.
Next: bounded batch admission/unique identity and full gather+solve+fallback+
resolve cost; never extrapolate273-ray queue timings to174572queries.

Post startup candidate: shaders/webgpu/post-tile-stages.mjs removes sibling
tile kernel and unreachable functions through the shared selector, retaining
all declarations and exact live bodies. One source test passes; OFF/no RHI
registration, GPU tile-output/stereo equality and compile-cost gates still OPEN.

CURRENT ABI supersedes initial two-buffer design below: ONE group2/binding0
storage buffer with16-byte atomic header/padding, then64-byte records. This keeps
the explicit full-RHI layout at8storage buffers (7scene+1gather), rather than9.
Readback copies header bytes0..7 and records fromoffset16. Reset16-byte header
per capture. Original first-generation captures below remain immutable.

OFF frozen-capture diagnostic in tools/helpers/atmosphere-request-gather.mjs.
Records only retained Sun visibility requests in integrateAtmosphereSegmentBounded,
after budget admission fails. Original intersectGravityBody evaluation and reduction
remain unchanged; stripping marked additions recovers the entire source byte-exactly.

Host must clear the 8-byte atomic control each dispatch, bind a nonempty bounded
64-byte-record buffer, and fence readback before reuse. admitted counts every
request; stored=min(admitted,capacity), overflow=admitted-stored. Dispatch admission
must ensure fewer than 2^32 requests. Record order is nondeterministic; identity is
pixel plus quadrature sample (not slot). Repeated segment calls can repeat identity;
this is diagnostic data, NOT a consumable result queue or unique frame request ID.
Origin and direction are raw F32 at the original call boundary. Padding endpoints
are descriptive only, not proof of the callee's clipping or first-root semantics.

Two Node tests verify frozen-source recovery, unchanged call, bounds and accounting
source contracts. Eight combined gather/sample tests pass.

## GPU Preflight

tools/atmosphere-query-samples-compile.mjs accepts AIR_ATMOSPHERE_REQUEST_GATHER=1.
Dawn D3D12 full instrumented atmosphere pipeline compiled successfully: first
owned process28944 exit0/21.444s, pipeline17.563s; second13572 exit0/13.608s,
pipeline12.914s. No validation/device errors. Adapter properties were accidentally
spread from prototype getters, leaving identity unrecorded; future writer fixed.
These are API preparation durations, not cold-cache guarantees or frame times.

Second process also executed the exact gather declarations with a synthetic257
request dispatch, capacity17: admitted257/stored17/overflow240,17 unique identities,
all pixel/sample/magic/origin checks pass. Three buffers destroyed in finally.
Evidence: evidence/atmosphere-request-gather-20261112/{report.json,owner.json,
gather-control.bin}. The retained report's scope string predates adding the
synthetic dispatch; gatherControl contains actual dispatch results. Future scope
text corrected. This is NOT full atmosphere dispatch/accounting or HDR equality.
No application registration, renderer timing acceptance or deployment.

## Full RHI Wiring (Not Accepted)

createAtmosphereBudgetHDR now supports exclusive gatherRequests alongside
attributeQueries; it reuses the private full512x320 HDR comparison owner. Fixed
capacity4096, clear8-byte control per capture, fence/map both buffers, validate
admitted=stored+overflow and record pixel/sample/magic, save only stored prefix.
Existing byte-exact HDR requirement and finally disposal remain mandatory.
Runner flag AIR_ATMOSPHERE_REQUEST_GATHER=1 also requires the existing budget,
counter, UI-lighting, near-ground, camera-residency/view-sweep/Sun-sweep protocol.
No timing/quadrature/sample mode combination is admitted.

Actual full-run attempt6708 terminated1 before GPU preparation: real point-service
fixture failed 'Requested real point service must supply point detail, not silent
fallback' against local HTTPS192.168.2.80:4173. Two earlier invocations stopped at
CLI admission before data/GPU because required UI/residency flags were missing.
No full-frame request counts or HDR equality can be claimed. Do not silently omit
point detail, weaken fixture admission, or repeat GPU work until data is available.

Follow-up isolated HTTPS request identified the cause: Node default trust rejected
the local self-signed certificate (DEPTH_ZERO_SELF_SIGNED_CERT), NOT missing data.
Node --use-system-ca returned200/application-json/x-air-world-data1/ready for
regions/16/2880/1072.json, verified entry c1b04e59d94e4155...1052676bytes.
Use NODE_OPTIONS=--use-system-ca for child-owned local HTTPS QA when the certificate
is already trusted by Windows. Never use NODE_TLS_REJECT_UNAUTHORIZED=0. Fixture
assertion now includes pointStatus to preserve loader diagnostics on failure.

Trusted full-RHI process29392 terminated1/308.230s: old selected-checkout WGSL
selector rejects builtin atomicAdd, before diagnostic compilation/dispatch.
The QA helper now loads its current tool-owned selector and checks atomic syntax
at construction before costly RHI initialization. Historical release untouched.
Independent review also found explicit-layout9buffer hazard; packed ABI fixes it.
Do not infer explicit full-layout acceptance from auto-layout compile alone.

Packed isolated preflight17948 terminal0/21.267s passes actual atmosphere pipeline
compilation and exact packed-gather synthetic257requests/17stored/240overflow.
No full-RHI HDR/count acceptance; a new full capture is still required.

QA readback now uses readAtmosphereQaBuffer with finally-unmap after successful
mapping. Mock tests cover normal copy, copy failure and failed mapping (which must
not unmap). Eight focused host/gather/transport tests pass. This cleanup change
does not alter shader arithmetic or establish scene GPU acceptance.
