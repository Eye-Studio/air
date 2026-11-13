# Actor plateau branch controls: frozen before GPU execution

Source candidate remains OFF. This is not a cost trial. Do not execute beside
the currently active browser scene; obtain an uncontended slot first. Keep
original image, traversal and cost gates for any later qualification.

## Actual inputs and preparation

Current control schema is now 96 bytes (six vec4s), superseding the 80-byte
preparation archive below. The sixth vector records actual GPU parent, actor
and camera heights plus a write marker. Named actor-blend/camera-correction
controls require weighted height contrast >0.001, not merely nonzero weights.
This closes a source-reviewed false-positive path where equal heights could
pass the old checker. Existing archive remains historical, not current GPU
acceptance. Six updated fixture/runner tests pass, including Naga validation
of the actual six-vector QA module. No new GPU execution occurred. Independent
follow-up review confirmed shader/runner/checker stride agreement. Preparation
and execution receipts now explicitly include outputStrideBytes=96.

Direction-derived controls now recompute their CPU operation-model domain after
the direction replacement. All four remain bounded, the actor-blend weights
remain strictly between .05 and .95, and camera weight times mask stays above
.0025 across the new segment. Fresh domains are retained in contexts.json.
These envelopes explicitly retain gpuCertified=false. Their parent and point
height intervals overlap, so they do not certify contrast; the actual GPU height
contrast checks remain mandatory. Six tests including actual QA Naga pass.

`tools/actor-plateau-gpu.mjs` requires the complete previously retained query
capture, independently pinned by exact lengths and SHA256 for source, field,
496byte uniform and query records. The source archive is
docs/evidence/atmosphere-query-samples-complete-20261111/capture.json.gz with
manifest SHAa1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e.
Driver uses the prior inferred20635844byte binding capacity and zero tail;
this is not independent binding readback. No packet heights are changed.

Fixture reuses2461contexts/12305points from composedReliefFixture. These are
derived samples of273captured rays over predeclared spans, plus four explicit
controls. Zero-direction controls are changed to packed actor east and labeled
direction-derived; they are not falsely described as captured control rays.
The shader reconstructs tangent speed using the original ray-origin expression.

Preparation-only mode `AIR_ACTOR_PLATEAU_PREPARE_ONLY=1` writes source/input
receipts with gpuExecuted=false and does NOT import Dawn. It is not GPU success.
Default/0 executes one owned GPU job with180second deadline, no automatic retry.
One actual pipeline writes original trace, candidate trace, branch decision,
actor/camera broad distances, weights/mask, direction length and tangent speed.
It additionally records the actual original/candidate marcher rates on GPU;
strict improvement is never inferred from a JS-double reconstruction of sqrt.
Current output rows are96bytes with written rate and height markers; rejected trace/rate bits
must remain exact. The source admission uses the same multiplication as the
marcher (local.x*rdLen<rate), not rounded division followed by multiplication.
There are no timestamps or performance claims. Five private buffers are released.

## Required controls

All rows must be written and finite; every field result must match original
bits. Rejected branches must preserve the complete original trace bits. Accepted
branches must have both broad distances<=1, actor weight1, mask0, original
spatial-bound mode, new directional mode, strictly improved actual rate and
finite reach>1metre. At least one accepted and one rejected point are required;
actor-blend and camera-correction controls must stay rejected. All-zero,
all-rejected, corrupt-field, bad-rate, invalid-domain and unwritten outputs fail.

The initial prototype caller admitted angular plateaus before checking broad
support. Preparation review found that high-altitude angular membership need
not select the same original field branch. The caller now checks BOTH existing
trace distances<=1 and leaves the nonoverlap path untouched, before any GPU run.

## Interpretation

Software execution availability was checked through the installed Dawn Node
package with backend=d3d12 and requestAdapter({forceFallbackAdapter:true}).
The request returned null and the owner exited normally; no software adapter,
device, shader compilation or dispatch was available. This is an environment
limitation, not a control-test failure. Do not retry the same adapter request
unchanged or infer hardware correctness from Naga validation. The real GPU slot
is still required; browser tab modifications remain subject to user consent.

Passing these controls would prove only the observed same-input trace contract
and branch usage. It would NOT certify derivative bounds universally, completed
root agreement, continuous visibility, image quality, frame cost, native/Metal
parity or browser FPS. Next root/image/cost gates remain mandatory. No change
to field composition, caps, geometry or thresholds is permitted to rescue a fail.

## Prepared, not executed

Current CPU-only owner21456 exited0 in448.445ms; prepared.json explicitly says
gpuExecuted=false. This is preparation latency, not shader or frame performance.
Actual generated QA module passes Naga;8focused source/fixture/runner tests PASS.
The runner test succeeds with an intentionally nonexistent Dawn module, proving
preparation does not import it; malformed flags and changed frozen inputs fail
before GPU work. Checks reject corrupt branch, field, rate and fallback data.

Archive docs/evidence/actor-plateau-preparation-20261113/preparation.zip,
129635bytes/SHA256
2176d42cb76c3b43d69c21881c0d02381149996cce118152d1203f645a852d6a.
It retains current source, generated WGSL, inputs, contexts, pins and CPU owner
receipt. Field/source/query parent bytes are the pinned complete archive above.
Earlier .air-agents/actor-plateau-prepared-20261113 preparation is superseded by
the GPU-rate observation schema; it also executed no GPU. No execution report
or actual.bin exists in either preparation. GPU controls remain OPEN.
