# Live Point Seed Integration

Successor to `point-seed-writer-2026-11-03.md`. Private ordinary-browser
integration, not a public release or native feature-parity claim.

## Data And Ownership

`rhi/primary-point-seed-resource.mjs` consumes live validated v3 point sources.
`rhi/webgpu-scene-buffers.js` prepares coefficient/index ownership once per
publication. Commit/rollback switches buffer, source and rebasing templates
together. Retirement closes unused owners. Only point coefficients are copied,
not the planetary parent. Unsupported versions keep canonical Trace fallback.

`rhi/webgpu.js` passes actual submitted per-view uniforms, published relief
buffer and current rebased frame. Matching views reuse branded plans; movement
requalifies without rebuilding the index. Plans include all five coverage phases.
The consumer owns its plan/target/writer, not the CPU source. Target replacement
and disposal fence submitted uses. Resizing within an encoder rejects.

Loopback Earth opt-in: `planetPrimary=1&planetPointSeed=1&framePerf=1`.
The compute writer REPLACES the raster seed and disables its mesh scheduler.
Trace's existing sampled binding, normal/material and local terrain competition
remain unchanged. Unsupported/disabled/stale inputs overwrite UNKNOWN. No
ordinary defaults changed. `primaryMeshControlQA=1` mounts a same-pipeline
point/canonical toggle. Timing tracks source/view selection and requires ready
core/reflections plus GPU timestamps; preview cannot count as full rendering.

## Odd-Resolution Repair

Independent Codex Raman reproduced an 11x11/depth-three packing failure: global
floor-grid boundaries differed from the planner's recursive midpoint splits.
CPU packing and GPU lookup now both recursively bisect, at most four levels.
Tiny zero-width cells remain zero/unvisited. Tests include the original repro,
80 seeded uneven partitions and the real 788x559 source. This supersedes the
original writer's uniform-grid formula.

Revised shader: 11110 bytes, SHA-256
`e00898d060c97df4c8edf896e6dc9b8a06e407febb9ceff79fcfd450620dd170`.
Actual Vulkan rgba32float execution reran after this material delta: valid
440492positive/0invalid; three unsupported controls all UNKNOWN; partial
330172positive/110320UNKNOWN. All256valid depth witnesses remain within
0.000972033m of the continuous source. First pipeline creation93.1328ms, cache
uncontrolled, is NOT browser startup, GPU execution cost or FPS.

## Browser Evidence

Reused Chrome3/tab1570324723 and existing HTTPS4173. Staged current source under
`/tests/primary-point-live-20261103/`; ordinary/public files untouched. Initial
appf76e889279/modulead4f178f33/workerb98aa7eba3. Final timing-guard stage
app5b86b145dc; module/worker unchanged.

At23N/0E/4000m actual source capture reports live-point-1/admitted=true.
Submitted GBuffer: all440492pixels hit the body, no misses/UNKNOWN, finite
normal/albedo. Same loaded pipeline OFF reports admitted=false with all440492
body hits via canonical fallback. The256witness grid differs by at most
.054443359375m depth/.0000123373 normal component/.000244140625 albedo
component. This is sampled agreement, NOT all-pixel identity. The canonical
root itself has a different known convergence tolerance. Both phases are0.

The first retained image is explicitly a geometry preview while lighting
compiled; a later core-ready screenshot is separate. Historical compile logs
from the older page remain in the same tab: distinguish URL/timestamps. No
captured error on this page. 1Hz host scheduling and mixed preview/full rolling
times are NOT FPS or paired speedup. Ready-state whole-frame cost remains open.

Evidence: `docs/evidence/point-seed-writer-live-2026-11-03/`. Large relief.bin
inputs regenerate from the previously pinned source archive; do not duplicate
them in Git. Five exact revised shader fixtures retain small inputs/reports.

## Checks And Limits

Full Node with explicit Naga:3874total/3842PASS/32skip/0fail48.471s. Assembly
passes, not itself runtime proof. A later point-timing readiness guard and its
new regression pass the focused11test GPU-burst suite; the full count above
precedes that final guard/test. Offline native gl-native check passes25.57s
with52warnings, not native GPU execution. Independent final source review found no new
concrete lifetime/binding defect and did not repeat runtime tests. Preparation
errors currently propagate; moving-view CPU cost needs measurement. Shared
native preparation, stereo, character/water views, final HDR and broader GPU cost and
public promotion remain open, as does the full original goal.

`npm run build` prebuild found no complete ETOPO60 release manifest in this
research worktree and began downloading source. Stopped only that build's two
Node processes and removed only its new partial download. No production-build
success claimed. Source-QA bundling passed; existing server/public build and
older unrelated partial file were retained.

## Completed Fixed-Pose Cost Gate

Final app5b86b145dc, same loaded pipeline and 23N/0E/4000m mono view788x559:
three240frame bounded submitted series, with separate timestamp epochs1/2/3.
All requested reflection/core passes ready; no camera/source selection change
inside each capture. Primary and Solar selection stable=true in all three.

| Mode | Whole GPU median ms | Whole GPU p95 ms | Retained timing samples |
| --- | ---: | ---: | ---: |
| ON | 6.619136 | 6.8845568 | 120 |
| OFF | 7.733248 | 7.995392 | 120 |
| ON again | 6.619136 | 6.881280 | 120 |

The point producer reduces measured whole-GPU median14.407% at THIS pose,
including its own dispatch. This closes this fixed-pose component cost gate;
do not repeat unchanged ON/OFF trials as new progress. Captures are
burst-on.txt/burst-off.txt/burst-on-again.txt, not foreground FPS. Existing
collector explicitly retains workloadCertified:false for untracked resources;
do not upgrade this to a universal scene/workload certificate or FPS claim.
Moving-view CPU cost, all-scene final HDR/images, source boundaries and clean
release integration remain NEXT. The full NVIDIA lighting/reflection startup
still took minutes in the observed ordinary scene: the11KB seed writer does
not fix that separate compiler problem. Final browser error capture is empty.
