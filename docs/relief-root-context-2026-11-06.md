# Root-Local Actor Context: Cost Rejected

## Actual Dependency Finding

This follows docs/relief-frame-uniform-2026-11-06.md. Its initial28recognized
noncyclic frame-load sites refer only to the first descriptor SSA chain. They
do NOT establish that the frame is fully hoisted from the root loop.

The extended pinned-DXIL analyzer follows a second chain: word15 load%4876,
f32 conversion%4878->4879->4880->4881, byte-base%4882, inside block4858 in the
outer root cycle. It recognizes27cyclic actor-relative loads,22of them frame
words. Examples: DXIL6314 descriptor;6322/6326/6330 anchor;6343 support radius.
These are compiler-IR static sites, not executed load counts or GPU-time shares.

The other cyclic aliases are not interchangeable metadata:1288/2379/5753/6955
read four adjacent parent-ERP directional nodes per row;3376 and8056 include
actor-grid rows. Source: shaders/webgpu/ray-relief-directional.js and
global-relief.js, with point-sample-fusion.mjs. Complete header validation is
not repeated each step. Baseline full resource inventory stays314scalar sites,
167cyclic; distinguish resource aliases from one annotated handle.

## One Candidate

tools/relief-root-context-candidate.mjs creates an immutable source-local actor
context after the existing header/body/shell/direction validity gates, once per
root call. It carries descriptor, data pointer, parent bound, support radius and
the original PointHeightFrame. Three cloned trace/field/local-bound helpers take
it explicitly. Root math, interpolation, original helpers, fallback, sample/step
budgets, source packet, layouts and ordinary factories remain unchanged.

No uniform, private-ready flag, temporal reuse, scratch record or extra pass is
added. This is distinct from the failed conditional uniform and sky camera/Sun
precompute pass; actual repeated actor loads justified this single experiment.
The source/namespace/ABI guards fail closed. Eager loads and longer live values
can still lose performance; no gain was assumed from source simplification.

## Executed Result

One bounded standalone Dawn0.6.2/D3D12 RTX3060Ti run completed exit0 in34.741s,
errors=[]/cleanupErrors=[]. All11463roots, including5719positive roots, and all
262144sky words match pinned original bytes. Zero directions produce exact
-1misses; omitted root dispatch preserves all poison words. Independent seven-
artifact readback tests include jointly rehashed mutations and full tails.

Ten discarded warmup plus ten measured rounds; rotated/reversed order and
complete output comparison after every dispatch:

| Component | Original Median ms | Context Median ms |
| --- | ---: | ---: |
| Selected root batch | 2.949120 | 2.981888 |
| Complete captured sky output | 1.048576 | 1.245184 |

Root is1.11%slower and sky18.75%slower. Pipeline creation ms:
root1606.829/context2381.721; reference9593.015/context15344.525. Cost FAIL;
no production activation, deployment, browser frame/FPS or platform acceptance.
Compilation figures are observations, not controlled cold-cache comparisons.

Root WGSL SHA1510e9262f216d5d400c9b6160d8bd9c6a6583f5a8e57cb1f22136caee7df505;
sky candidate SHAae30e668693edad1f83d158f76cabb21dbd1ad51a018daa083cda3b19e17085d.
Original field/query/root/color pins remain those documented in the preceding
uniform/texture experiments. Retained reports/stages identify all exact inputs.

## Candidate Compiler Evidence

A separate bounded bodyQuery dump successfully compiled the SAME candidate
WGSL, exit0/errors=[], pipeline1595.575ms, elapsed2.259s. The wrapper initially
reported compile-failed because its sourceMode acceptance branch lacked the new
body-query-root-context name. Original report is retained unchanged; no GPU run
was repeated to relabel it. The routing is corrected and the actual retained
stderr records pass the real PowerShell acceptance block in CPU tests.

Candidate dump SHA78c73ca3cab71326efe178f394a8ac7533f301065db4b96a0ba043aa80e9d7fc;
HLSL SHAe2a7cf0ab79806eae3d57c405f4c0d21d0ecbdd6074981992b844aaca31bae07.
analyzeReliefRootContextDxil checks pinned aliases/CFG:13aliases,313scalar-load
sites,167cyclic. The main loop broad distance uses preloaded anchor/radius;
the residual descriptor load%8798/block8796 belongs to retained original field
fallback after the descriptor-zero test. Thus context reuse exists in optimized
IR, but not universal metadata hoisting. Static totals do not prove dynamic
frequency, register pressure, spills, machine-code scheduling or timing cause.

## Continuation And Reproduction

Do not repeat root-context/descriptor/frame lifetime or conditional-uniform
spelling variants. The targeted repeated main-path reads were removed without
a cost win. Next inspect actual dynamic height/traversal execution and machine
resource use, not assume metadata-load count explains the slowdown. No quality,
budget, precision or original acceptance gate is relaxed. Full goal is ACTIVE.

Runtime reproduction: native/tools/profile-dawn-sky.ps1 -Standalone
-ReliefRootContext -RootQueries <pinned queries.bin>, with existing capture,
original, Solar-input, isolated Dawn-module and fresh-output arguments.
Compiler reproduction: native/tools/measure-dawn-compile.ps1 -Backend d3d12
-Stage bodyQuery -DumpShaders -RootContext, with capture/module/fresh output.
Both are bounded; compiler mode does not execute the scene. No counter access,
clock, driver, TDR, security or browser settings changed. PIDs11860/11936 terminal.

Evidence: docs/evidence/relief-root-context-20261106 retains seven readbacks,
report/guard/stages, extended baseline actor-chain analysis and candidate dump/
report/CFG. The large original field and old dump are reused, not duplicated.
One Codex worker audited dependencies, implemented/tested the isolated candidate
and independently reviewed optimized fallback provenance. No paid Cursor retry.
66focused and326expanded CPU tests pass/0skip, including actual retained compiler
record admission and binary semantic mutants; log retained. Ordinary pass
assembly succeeds. No ordinary app build, visual check or FPS claim follows.
