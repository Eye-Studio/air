# Actual Child Clearance Work

Status: opt-in diagnostics, not a new FPS improvement or a production release.
Parent staged-nearest performance remains the separate d3fe522a milestone.

## Implementation

- `engine/water/interval-launch-work.mjs` appends a work-returning twin of the
  exact `waterTriangleIntervalLaunch` function. Original function bytes stay
  intact. Strict unique/count seams preserve authentication, origin, all math,
  budgets, traversal and first-non-CLEAR ordering. Counters: started, visits,
  tested attempts, node-box calls, precise triangle calls. Failure paths retain
  work already done. WGSL field is `preciseCalls`: `precise` is reserved; Naga
  caught that draft naming error before browser execution.
- `shaders/webgpu/water-child-work.mjs` retains the exact original wrapper
  prefix, then stores work into diagnostic-copy lanes instead of applying RGB.
  Default clearance WGSL hashes are pinned unchanged in all four folded/sky
  combinations. Work source stays within eight storage bindings.
- `rhi/water-wave-continuation.mjs` optionally allocates a separate child COPY,
  copies immediately BEFORE real clearance, executes the unchanged real query,
  then diagnostic work on the copy. Material resolution consumes ONLY original
  children. Same encoder, producer lease, endpoint stamps and retirement gates.
  Copy allocation is childCount*128 bytes (8 MiB at default capacity), bounded
  by the existing stricter child/endpoint plan. No per-frame CPU maps.
- `rhi/water-reflection-queue.mjs` appends work-copy readback to existing manual
  inspection only. `engine/water/child-work-profile.mjs` validates every record,
  owner/frame/slot/parent and unchanged input lanes against actual children;
  rejects nonfinite/fractional/impossible counters without clamping. It compares
  query states to actual optical child outcomes. A computed CLEAR followed by
  actual state0 is explicitly reported as post-clear ambiguity, not silently
  counted as exact scalar agreement. Work and state breakdowns include ALL rows.

QA route: existing fixed lake/cascades/wave/sky/parent-staged route, add ONLY
`lakeChildTraversalStats=1`. Flag requires wave continuation. Ordinary OFF
compiles/allocates/dispatches no diagnostic copy or work pass. Extra JavaScript
imports and manual summary are not claimed to be free. Do NOT benchmark this
duplicated-work mode as production performance.

## Actual GPU Result

Build app337adab2b7/characteraf4bcb91b7/stylesfc33aee7e2; dirty primaryfa4e4fa
provenance. Same reused Chrome/NVIDIA Ampere tab; canvas1689x1221,
internal844x610/pixelScale2, AA/reflectionsON, SSRoff, Hs3m, fixed12.5s.

3310 child records:3016 invoked and started,294 excluded by wrapper before the
query; zero invoked-but-unstarted. Reflection1507/transmission1509.
States: UNKNOWN27, CLEAR2172, BLOCKED817. All3016 query outcomes agree with
actual optical child outcomes (844 non-CLEAR +2172 CLEAR), post-clear ambiguity0.
The normal child state0 count319 additionally includes292 wrapper exclusions;
two other exclusions are state3. Do not mislabel319 as query UNKNOWN.

| Work (3016 Started Queries) | Total | Median | p95 | Max |
| --- | ---: | ---: | ---: | ---: |
| Node visits |415537|133|173|256|
| Leaf attempts before skip/box |382478|96|288|480|
| Actual node-box tests |403473|129|169|252|
| Actual precise triangle calls |8677|1|9|35|

Only about2.27% of attempts reach precise intersection. Five records reach the
configured visit limit, none reaches triangle budget; reaching a limit alone
does not prove the exit reason. Complete per-state work breakdown is in the
raw queue JSON. CLEAR queries are72% of starts; BLOCKED27%. This corrects the
earlier possible misreading of normal child status counts.

All SIX complete linear HDR/GBuffer fingerprints equal the previous control.
Internal original/projected comparison exact;664 complete materials unchanged,
browser errors[]. Image inspected with large QA overlays; not realistic-water
or final-post/underwater/shore acceptance. Raw displayed evidence:
`docs/water-child-work-evidence/`.

Sparse rolling timestamp HUD showed a much cheaper diagnostic twin than the
combined clearance+RGB pass. This is NOT a controlled120-frame A/B speedup.
Do not assign the cause to register pressure or shader pruning without a test.
Static reachability of original query removes five unused functions (45->40),
including nearest-hit helpers; original active functions can stay byte-identical.
Next measure that compact scalar kernel before building a large staged ANY-hit
queue: a blind full collection would discard first-obstacle early termination.
Then consider isolating query from RGB application with exact state/image proof.

## Verification And Limits

Cursor child-clearance-work-20261025-98db7cbf completed191s/exit0 with exactly
two allowed files. Coordinator reviewed/integrated, repaired reserved WGSL name,
added wrapper/decoder/RHI lifecycle/default-source hash/Naga tests and actual GPU
inspection. Worker source checks are not GPU validation. No automatic paid retry.

Build/assembly pass with two existing terrain CommonJS-in-ESM warnings. Selected
component190PASS/zero failures/skips, including Naga. Clean selected export:
158PASS/32 explicit Naga-unavailable skips/zero failures. All100 manifest closure
blobs match tested primary. Only scoped knowledge paragraphs are integrated
against the checkpoint parent; unrelated accumulated docs remain untouched.
Three dirty browser host edits are preserved only as the focused reverse-checked
`docs/water-child-work-host.patch`; no full app.js/adapter/RHI host overlay or
playable clean-game snapshot is implied. Default source hashes (folded,sky order):
false,false a4e12adb0ed6d16df72f7acf4952408c7567e3982214a38933e5792ebd121573;
false,true ed10f87c3fb6e4ae8152fb3f3354473c06751da99a730edd3cf119cad5ded92a;
true,false 388c70eaa8870234e7156ebdc8b600d82da1dd8ca4a11cda5e089c42f4dc791f;
true,true e6e7c42f340d45a35a05eb7d8bc89b16edb81b60de5028a67166498316642098.

Counters are not GPU times, parent work or proof of realistic water. Fixed
generation only; no new live storm, native/M4/VR, 10ms budget or public delivery
acceptance. Full goal and all optical/physics/scene/platform requirements remain.
