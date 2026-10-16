# Glass Parent Parallelism: Scene Trial Not Promoted

## Actual Integration Trial

The coordinator temporarily changed both primary and selected shared glass
builders from serial leg loop to the reviewed gid.z candidate, added graph
depth metadata1/3/1/1 and matching host manifest validation. Browser tile
scheduler and native assembler already consume stage depth metadata. No new
optical algorithm, bindings, stride, workgroup size or composition order.

Selected actual production glassExpand SHA was exactly the previously compiled
candidate `2ee24c535cb6c35ad7356a9f2852133a92ba155911adf1c15c1d831f6611fe4c`.
All21 captured Pro modules passed Naga24. Default-Jolt debug build passed14.36s.
Selected suite passed1126, skipped1, failed0 after adapting old loop-dependent
test extraction, frozen-body reconstruction and diagnostic depth assertions.

Fresh paired hidden Orbit Vulkan RTX3060Ti, 640x360, AAoff, same camera/world,
120warmup +120measured; all-tile instrumentation includes marker overhead:

| GPU interval median | Serial baseline | Three-lane candidate |
| --- | --- | --- |
| Whole encoder |33.100800ms|37.164032ms|
| Glass Expand |15.705088ms|17.704960ms|
| Glass Prepare |4.300800ms|4.864000ms|
| Glass Lighting |2.484224ms|2.699264ms|
| Glass Compose |2.490368ms|2.604032ms|
| Direct |1.656832ms|1.901568ms|
| Glossy |3.100672ms|3.528704ms|

Both smoke reports passed their existing correctness gates. Timing does NOT
establish causal regression: unrelated stages slowed too, suggesting varying
device conditions. It also supplies NO evidence of a useful performance win.
No normal-gameplay FPS claim and no10ms acceptance.

Evidence directories: `.air-agents/orbit-glass-parallel-{baseline,production}-20261016`.
Direct records exact940032bytes. Scene HDR differs63halfwords/max raw delta1;
post HDR94halfwords/max raw delta3. PNG compressed bytes differ; that is NOT
a count of differing pixels. Coordinator viewed both scene.png files; no obvious
structural difference, but not image identity or a quantified pixel tolerance.

Baseline executable SHA7CA0C85AF4B87DB6F2A467C9E707396EDECA5507A1B56F0848A54C9E96D24AFA;
candidate SHA70064D563CF76F21182F88E3DB7170B4C4E8C584BAC953FD369FED4C030F4618.

## Final State And Limits

Candidate scheduling, depth metadata and temporary production-only tests were
removed from BOTH source trees. Native rebuilt14.11s, SHA
7605B6965FA7CA349164735E90E7303DF1C8E1D1DB2DC48716C9AAAE1FBFAC09.
Fresh restored selected export: all21WGSL hashes exactly match fresh serial
baseline capture. Restored selected suite1126PASS/1skip/0fail;23primary focused
tests pass. Only a source-input validation ordering repair remains in both
builders: reject missing source before inspecting its function ranges. Primary
stale base-store assertion now names the already-existing prepared helper.

Cursor worker ead4ae2f timedout121.346s, exit1, no final, edits or violations.
No paid retry and no review approval claimed. Coordinator implemented/tested
temporary host regressions then removed them with the rejected scheduling.

Isolated candidate, v3 numeric witness and earlier1480-case evidence remain
available for future experiments, not active rendering options. No main/site
deployment. The broader performance/platform/world/water goal stays open.
Next: measure query cost inside expansion rather than assuming branch-level
parallelism improves occupancy. Do not re-promote this trial as an optimization
without repeatable matched whole-frame improvement and image/optical evidence.
