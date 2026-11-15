# Masked Sky Query Initialization Candidate

OFF. No browser/native composer or host imports this transform. Original goal
and the failed full Direct cost gate remain open; this is not an FPS fix.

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
