# Exact Scalar Query Stage (OFF)

## Actual Result Consumption

28280 terminal0/395.913s, RTX3060Ti/D3D12,512x320mono horizon:174572gathered,
174572resolve attempts,0fallbacks,0overflow. All640header counters independently
read back. Full RGBA16F HDR BYTEEXACT; maxerror0. This is actual cached result
consumption, not just duplicate queries compared while original inline Sun calls
remain active. Gather Sun calls omitted; resolve used all results in this capture.

Tile312 full sparse buffer retains300current valid slots; readiness/identity/slot
mapping and finite outputs checked independently. Immutable raw source/HDR/header/
records/owner/report: docs/evidence/atmosphere-fixed-consumer-full-20261112.
Offline evidence test verifies all640packed counters,300sparse rows and HDRhashes.
Only horizon case, original scalar1024limit semantics, no positivehit/consumer
negative controls or all-state/backend acceptance. Counterexample/fallback paths
are source-only; prior validator negatives do NOT qualify this new consumer.

This run is NOT a fullcost speed gate.640*3passes, double atmosphere integration,
scratch output and diagnostics remain; report normal frame medians are not a paired
measurement of this one-shot candidate. Resolve58.9s auto preparation remains a
startup FAIL. Candidate OFF; no production/native activation or speed claim.
Next horizon-only fast resolve +canonical flagged-pixel repair is being examined
to remove inline solver expansion; not yet implemented/compiled/qualified here.

## Fixed-Slot Consumer Full-RHI Wiring

AIR_ATMOSPHERE_FIXED_SLOTS=1 requires tiled gather and excludes scalar comparison.
Gather writes a dedicated throwaway RGBA16F target. Query then resolve execute in
separate passes; resolve writes final comparison output and reads original fxTemp,
NEVER gathered color. Query scans capacity; per-tile header resets before reuse.
Sparse capture saves full4096rows and independently checks current tile rows/slots.

Headerword12 packs attempts in upper16bits and fallback count in lower16bits.
Bounded tile area*12<=4092 guarantees no carry/wrap for either field; admitted
count must equal resolve attempts per tile, fallback<=attempts, aggregate fallback0
required for positive reuse acceptance. Overflow remains separate atword4.
These packed QA counters are NOT the previous scalar-validator mismatch counter.
No invalid tile may be submitted; caller owns immutable scene context/epoch.

Independent preflight27440terminal0/90.285s compiled3auto-layout stages;
resolve58.911s is unacceptable startup, NOT a speed success. Full explicit-RHI
child28280/session12241 LIVE, output .air-agents/atmosphere-fixed-consumer-full-20261112.
Prior trusted flags +FIXED_SLOTS1 (SCALAR_QUERIES unset). Poll SAMEowner before
newGPU work. Full HDR/fallback/reuse and fullcost not yet accepted. No production
or native activation. If inline canonical fallback causes compile growth, a later
separate fallback query stage is a candidate; not proven or implemented yet.

Validator-only negative GPU controls now pass:15finite/corrupt/stale/nonfinite/
overdispatch cases,13564terminal0/710ms,30buffersfreed/noerrors. See
docs/atmosphere-scalar-validation-gpu-2026-11-12.md. This is not intersection
positive-hit acceptance or consumer validation. Finite-result guard was added
after the full-frame comparison; do not relabel that old shader artifact.

New OFF tools/helpers/atmosphere-fixed-slot-stages.mjs builds gather/query/resolve
candidate with deterministic tileLocalPixel*12+ordinal slots. No extra map/binding.
Producer omits only retained Sun evaluations; view clipping remains canonical.
Consumer matches raw6raywords, pixel/sample/ordinal,epoch/readiness/magic and finite
value; every uncertain/missing slot calls canonical evaluation and counts fallback
in typed headerword12. Request-grid capacity admitted before indexing. Query scans
capacity (holes!), validates tile/pixel/ordinal and rejects stale next-tile rows.
Only source tests so far; no GPU compile/dispatch/HDR/cost or runtime activation.

## Actual Full-Frame Comparison

22340 terminal0/332.269s, RTX3060Ti/D3D12,512x320mono horizon.640tiles,
174572queries,0combined overflow/mismatch errors. Full HDR BYTEEXACT.
Active tile312 retains300raw records: every original/query result bit matches,
typed readiness/epoch and unique pixel/ordinal pass independent offline checks.
All300retained results are nonpositive misses. This is NOT positive-hit or clear
visibility proof; the canonical1024-step exhaustion ambiguity remains unchanged.
All other results are GPU-validated by counts, not individually retained for CPU.
No invalid/stale/corrupt negative controls yet; validator could still have gaps.

Evidence docs/evidence/atmosphere-scalar-full-compare-20261112 includes rawheaders,
selected records, HDR, all3shader stages and process receipt. Offline test verifies
nonvacuous selected rows, raw equality/readiness,640zero-error headers and HDRhashes.
No displayed result consumer or speed gate; original inline calls still execute.

Next consumer design review prefers deterministic slots tileLocalPixel*12+ordinal
over a second lookup map: same one storage binding, no atomic slot permutation.
Query must then scan bounded capacity and validate current epoch AND tile pixel
identity, not min(admitted,capacity) because fixed slots have holes. No code for
this consumer is activated. Query-independent emission/control flow must be pinned;
missing/stale/mismatched results require canonical fallback. Fullcost still OPEN.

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
