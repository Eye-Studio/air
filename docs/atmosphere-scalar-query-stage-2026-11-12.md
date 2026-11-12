# Exact Scalar Query Stage (OFF)

## Ordered Full-Frame Comparison Wiring

AIR_ATMOSPHERE_SCALAR_QUERIES=1 in the full RHI runner requires tiled gather.
captureResult logs ORIGINAL call value in origin.w and sets typed highbit31 of
identity.z (low31bits remain sample index); no float-encoded epoch token is used.
Logger returns the original value unchanged; stripping additions recovers source.
Query result/readiness stay atbytes56/60. Per tile: gather/original -> scalar query
-> raw-bit/epoch validation -> counter copy, all separate ordered compute passes.
Validation increments overflow on mismatch; thus overflow combines drops/errors
in this QA mode and must remain0. It is NOT a shipping capacity statistic here.

Captured tile312 is an independently observed active300-query witness; host requires
nonempty rows, typed original-ready bit, query epoch and raw original/query equality.
Every other tile is checked by GPU validator counters, not retained per-ray CPU
readback. Full HDR must still be byte-exact.13focused source/host/order tests pass.
No query result is consumed by atmosphere yet, so no speed claim.

Full child22340/session79877 LIVE at .air-agents/atmosphere-scalar-full-compare-20261112.
Poll same process before new GPU work. No runtime acceptance until terminal receipt
and raw counters/selected rows/HDR are inspected. Invalid/stale negative controls
and full cost remain required even after a positive match.

tools/helpers/atmosphere-scalar-query-stage.mjs builds a64-lane query entry from
the pinned actual atmosphere source. Shared selector removes atmospheric loops;
every reachable canonical function body must match original byte-for-byte.
No explicit-latitude, interval graph, terrain bypass or step-limit change.

Same packed gather record64B/header16B (or tiled32B). Dispatch accepts only Y/Z0,
X below min(admitted,capacity). Clears readiness atbyte60 before rejection;
validates nonzero/header-record epoch, magic, sample index and finite ray values.
Writes raw finite distance bits atbyte56 and readinessepoch at60. NaN/Inf leaves
readiness0. Each admitted slot has one writer. Tail records are NOT cleared;
consumers MUST honor current admitted bound and must never scan all capacity.

Readiness means SCALAR EXECUTION completed, NOT certified clearance. Original
1024-step solver can return-1 on exhaustion; that is not a proven clear ray.
Before result consumption, distinguish valid semantics or retain canonical
fallback. Epoch must own immutable source graph, scene uniforms, render origin,
geometry/relief buffers and ordered phases, not merely a matching record number.

Guarded preflight10372 terminal0/5.322s onRTX3060Ti/D3D12: actual compute pipeline
compiles, diagnostics/errors0. Raw source/report/owner retained under
docs/evidence/atmosphere-scalar-query-stage-20261112. Earlier unguarded13892
terminal0/5.287s, API pipeline3.554s; not compared as a speed benchmark.
No dispatch, result equivalence, HDR, full cost or runtime activation acceptance.
One source test preserves exact reachable closure for both header variants.
Next ordered gather->scalar-stage comparison against independently logged original
calls, plus invalid/stale controls, then consumer integration and full-frame cost.
