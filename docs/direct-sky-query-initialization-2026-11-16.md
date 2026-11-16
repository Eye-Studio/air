# Masked Sky Query Initialization Candidate

OFF. No browser/native composer or host imports this transform. Original goal
and the failed full Direct cost gate remain open; this is not an FPS fix.

## Complete Direct Result: Rejected

New mode `directional-sky-reset-cost` in tools/direct-shadow-frame-gpu.mjs
compiles the original five-stage Direct baseline IN PROCESS, not a repinned
historical reference. Candidate uses the guarded reset transform over the
storage-optimized query graph. Immutable ordinary factories remain unchanged.
Candidate scratch starts with NaN coordinates AND stale state1 in every query
slot before each draw. Masks/readiness must suppress stale lanes.

Owned D3D12 child23312 exited0 in117168.17ms, below unchanged300s deadline.
Seven modes, four measured pairs each: all56 F16 images byte-exact against
original canonical, finite, alpha1. Error scope empty. Primary witnesses include
20223floor/33797house/8sky pixels. This is NOT broad sky-rich view coverage.

Median GPU milliseconds, original -> candidate:

| Method | Original | Candidate | Existing Budget Passed |
| --- | ---: | ---: | --- |
| Hard0 | 8.061 | 16.351 | No |
| .5 | 13.926 | 28.082 | No |
| 1.5 | 8.651 | 13.926 | No |
| 2 | 8.323 | 13.599 | No |
| 2.5 | 3.408 | 6.783 | No |
| Analytic3 | 3.408 | 6.750 | No |
| Headlamp off | 1.769 | 4.260 | No |

Budget remains candidate median <= original*1.10+.15ms in EVERY mode. No
startup/cold-cache/population/game FPS claim. Separate per-dispatch profiles
change pass boundaries; their costs are diagnostic, not an additive frame
decomposition. Removing sky reset traffic cannot rescue this surface-heavy
graph. Do not repeat reset-store sweeps or relax the budget. Next investigate
query batching/compaction and graph-wide dispatch/storage cost, not more tiny
clear-store deletions. Ordinary source and production remain unchanged.

Archive `docs/evidence/direct-sky-reset-cost-20261116.zip`,31443878bytes,
SHA256 `f90f292d7f1166b8b5ecc535560ae25fef1329573b9531741b4a538827cc6409`.
Retains sources, scene/primary packets, poison, full scratch,56images, raw
timestamps, owner and reports.6 tests verify setup/summary/evidence; images
and timing rejection are independently recomputed. Selective ZIP decoding keeps
225MB of full scratch out of routine evidence-test memory. All owned jobs terminal.

## Change And Invariants
`shaders/webgpu/direct-sky-query-initialization.mjs` adds an expected-bit guard
before phase1 query state/origin reads in all five identical body aliases, then
removes the sky-Sun producer's thirteen full-record clears. Removing the clear
alone is unsafe: stale state1 in an uncounted slot reaches the body query.

The existing producer fully writes slot0 before publishing bit0, and all twelve
scatter slots before publishing bits1..12. Early returns leave those bits clear.
The new guard rejects out-of-range lanes before shifting, then rejects unset
bits before reading query storage. Other phases, metadata, layouts, query
counts, sample positions, roots, reducers and dispatch schedules are unchanged.
Nominal removed reset stores:13*32=416 bytes per participating record, NOT
measured external-memory traffic or a speedup. Extra mask-test cost is unmeasured.

API requires an independently rebuilt canonical graph and exact producer/body
source boundaries. It rejects drift/double application and never mutates inputs.
Providing a forged canonical graph is outside the caller contract; this is not
a cryptographic source authority. Default factories retain their old output.

## Evidence
Eight CPU tests execute source-derived predicates/stores/scatter branches,
including inactive getter traps, stale state1 and early returns. All six changed
full modules passed native Naga; that is not GPU pipeline execution.

`tools/direct-sky-query-poison-gpu.mjs` runs actual extracted WGSL consumer
guards/origin loads only. Matrix:4masks *13lanes *3states =156cases. Actual
D3D12 child12268 exited0 in538.72ms, diagnostics/errors empty, canaries intact.
26 inactive stale reads prevented;26 counted reads preserved. It does NOT
execute the producer, terrain roots, full graph, image or timing acceptance.

First setup child30080 exited1 in335.60ms: Tint rejected compile-time NaN
construction although Naga accepted it. Corrected fixture supplies poison bits
through runtime input, without changing mask/state cases. The failed receipt
and original WGSL remain archived; no timeout or silent success reinterpretation.
Shared storage runner now includes actual compilation diagnostics on assertion.

Archive: `docs/evidence/direct-sky-query-poison-20261116.zip`,9905bytes,
SHA256 `85b5bd9029501cc1b163acc65aedf82d105334547bc3f0511f232bc44fe73148`.
Three evidence tests authenticate source/input/raw outputs, recompute results,
and reject stale reads, lost live requests and overwritten canaries.

Codex specialist implemented only pure transform/CPU tests; coordinator owned
probe/evidence/integration review. Worker closed, all GPU processes terminal.
QA Rocket returned to menu before GPU probe; other tabs untouched.

## Next Gate
Execute changed full producer/body/reducer graph with poisoned reused storage,
all supported Sun/sky modes and geometry witnesses. Then compare total cost to
the ORIGINAL canonical Direct graph, not only the already slower query graph.
No unchanged old initialization/headlamp/compiler trial, sample reduction,
threshold relaxation, ordinary activation or production deployment follows.
