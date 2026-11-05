# Actual Character Specular Capture And Negative Workload

## New Evidence

Previous turn was progress (offline raster localization/Nsight permission
boundary). This turn switched back to actual ordinary actor/reflection inputs.
No shader optimization, production/default change or deployment is accepted.

Initial public-profile V2 runtime lacks the full capture hook; it was exited to
menu. Reused existing `ordinary-skin-ab-20261105-v1` build app1e5b5a1f8c /
character4d8992f8c8 from the earlier reviewed d13a087be-based diagnostic build.
No new game build, precisionQA preset, geographic view or renderer/source-policy
override was introduced. `scene=earth&framePerf=1&gpuPassPerf=1&specularCapture=1`
uses current ordinary settings and local geographic assets. It is NOT exact
current public-code or public data-delivery acceptance.

Same Chrome3/tab1570324723, native window242943882 and HTTPS4173. Actual image
showed actor inside a black house. All reflection pipelines became ready before
one explicit capture request. Default512MiB budget retained; no recapture.
Frame186/full788x559/12tiles/26inputs+output,433945429bytes:
`C:/Users/f-sai/Downloads/ground-specular-frame-186.airspc`, SHA-256
`7b042c189ce1a3f23de08eb65db8f40665eda849382920c22649ee2f6f6e04cf`.
Original raw remains local/untracked; resource hashes and numeric admission are
tracked in `docs/evidence/character-specular-{capture,inventory}-frame186-20261105.json`.

## Actual Character Inventory

Bound character buffer17302272bytes, SHA2d4ea07552c53c5bb1898793d04b00582ae08c5ee2781db3a291b04ba0a464b4.
Full shadow BVH189599nodes/94800triangles, nodebase131264floats,
trianglebase1648056floats. `characterPrimaryVisible=false`, legacytriangles0.
Thus the old unused linear-triangle subset is NOT active. The old frame217
capture instead has zero active BVH metadata: it cannot attribute actor queries.

`tools/inspect-character-specular-capture.mjs` derives offsets from actual captured
FrameUniforms and validates consistent per-stage layouts, finite integer metadata,
packet ranges/bounds/escape/triangle coverage. It hashes actual bound byte views,
including nonzero CPU-view/GPU binding offsets correctly. Static WGSL declaration
inventory is explicitly NOT dynamic execution. One bounded Codex worker owned
only this tool/tests, reviewed and closed; Cursor breaker unchanged/no paid retry.

## Same-Backend Replay And Counters

New tools-only `rhi/specular-character-counters.mjs` accepts exact pinned frame186
Local/Solar source shapes. It inserts seven private saturating counters for query
entries, node visits, leaf tests, accepted hits, early stops and shadow callers.
The original function body/math/branch ordering is retained byte-for-byte after
removing explicit insertions. Wrapper writes32bytes per global pixel with a
completion marker after every original early-return path. Existing replay owner
clears/reads the full target and rejects missing markers/saturation. Fourth group
is explicit and bounded; it is not part of the game renderer or a cost candidate.

Only the Solar probe was actually run. Local probe compiled with Naga in a CPU
test, NOT a real GPU pipeline/dispatch. Do not run it unchanged on this inactive
view merely to fill a matrix. Reference output matched all1761968halfwords twice.
Instrumented Solar output also matched twice, including recovery after omission.
All440492completion records were present, all seven counters zero. Omitting Solar
rejected all440492missing markers even though final RGB is inactive. No GPU errors;
Close replay finished and owner/device were retired before the final Node suite.

Raw reference intervals6.815744/1.835008ms and instrumented61.210624/56.03328ms
are retained ONLY as observations, not a benchmark or overhead-adjusted estimate.
Reference compile87.9/4288.3/7557.1/30182.3/51.9ms, instrumentedSolar43501.5ms;
not controlled cold/warm/startup acceptance. Exact DOM summaries are curated in
`docs/evidence/character-specular-solar-observation-20261105.json`; raw per-pixel
counter bytes were not retained. Capture/staging/bundle/source pins are separate.

## Nonvacuity Failure Changes The Next Action

The independent full capture comparison finds ZERO RGB differences from litColor.
This is an inactive dark-house reflection workload, despite full actor BVH being
bound and the ordinary HUD showing expensive Specular. The zero Solar counters
are supported by coverage/omission/recovery controls, not a stale zero buffer.
They rule out Solar BVH traversal in THIS captured frame, not all actor workloads,
the historical ON/OFF experiment, Local lighting or global terrain query cost.

The default stager now rejects this inactive file BEFORE creating a slot or GPU
work. Reproduction requires explicit `--inactive-negative-only`. Actual V1 staging
predates that new safeguard; the staged runner/counter shader is unchanged.
The default rejection was actually checked and created no output directory.
No quality/performance threshold was relaxed to rescue this view.

NEXT first obtain a visibly lit exterior ordinary actor view and verify positive
RGB contribution from the saved capture BEFORE new instrumentation/compilation.
Require actual nonzero relevant queries before planning traversal rewrites. Keep
the failed-view evidence; do not repeat it, revive closed refit/queue/shape trials
or report the old actor ON/OFF attribution as a matched causal kernel proof.
If the user grants the pending temporary GPUcounter permission, restore its
original setting after a bounded Nsight trace; no permission change this turn.

## Checks

57focused tests including actual frame186 hash/source recovery and both Naga
transforms pass; additional replay-channel admission suite49PASS after fixing a
test that incorrectly expected unchanged pipelines to recompile. Worker tool
27focused tests independently pass. Final full Node suite, concurrency4, existing
Naga and actual frame186 fixture enabled:3811PASS/24SKIP/0FAIL,128.740s. It ran
after Close replay, with no timing sample/GPU probe concurrently.
No Rust/game build, Metal/VR, new full-game image/FPS or public acceptance.
