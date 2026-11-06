# Horizontal Workgroups: Backend-Sensitive Result

## Decision And Actual Cost

Following actual hardware evidence of low active lanes in heavy Expand/Solar
ranges, tested one new layout: all five captured Specular stages8x8 ->32x1.
Coordinates, rays, equations, root budgets, tiles and materials remain unchanged.
This passes the isolated Vulkan cost gate, but REGRESSES DX12/DXC. Do NOT enable
it globally or claim the browser Earth FPS problem is fixed.

RTX3060Ti, same executable for ALL six arms, original historical Earth217 at
788x559, all five stages, original12tile order/grouped pass:

| Backend | Arm | Median GPU ms | Nearest-Rank p95 ms |
| --- | --- | ---: | ---: |
| Vulkan | Original A | 19.198624 | 19.447872 |
| Vulkan | Horizontal B | 18.048544 | 19.217408 |
| Vulkan | Original A | 19.204624 | 20.396096 |
| DX12/DXC | Original A | 15.503360 | 16.038912 |
| DX12/DXC | Horizontal B | 16.543232 | 17.658880 |
| DX12/DXC | Original A | 15.602176 | 16.299008 |

Reused fixed5%median-gain-versus-BOTH-controls/no-worse-p95 gate. Vulkan passes:
5.99%/6.02%median gain, control drift0.03%. DX12 fails:6.71%/6.03%slower, p95
worse, control drift0.64%. This rules out a universal shape default. Different
compiler/backend behavior is a lead, not proven register/divergence causality.

Each arm20checked draws; first4retained warmups, remaining16summarized. Each
checked draw follows16untimed reheats and restores ALL captured inputs AGAIN
after warmup, then poisons/fully reads output. No concurrent owned GPU/build
work, profiler, clock/permission/driver/security changes. GPU interval excludes
uploads/reheat/readbacks and all other passes; NOT whole-frame FPS. Compiler
walls are not controlled cold-cache comparisons; startup is not declared fixed.

All120native outputs are exact within each backend. Vulkan SHA6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39;
DX12 SHAe3aa17e0e1fa408d1c9c83c4029717fd84acf4053c2cc248ca5570c43e21a340.
No cross-backend bit-identity claim. Original browser differences remain:
Vulkan460halfwords/max0.087890625, DX12323/max0.0009765625; all six children exit1.
No tolerance relaxed. This is a native component gain, NOT browser equivalence.

## Implementation And Admission

`tools/specular-horizontal-groups.mjs` is explicit QA-only, not imported by the
game/build. It changes exactly five workgroup attributes and each tile's
workgroupsX/Y toceil(width/32),height. Binary payload and all other metadata are
preserved. Extra padded lanes remain inert through the actual tile/image guards.
Stages using local/workgroup/subgroup builtins, shared memory, barriers or atomic
operations reject. Source admission pins the real helper declaration/body and
entry prefix after stripping nested WGSL comments, not guard-like text in
comments or a suffix-named decoy. Entry/source drift fails closed.

The actual32x1 capture originally failed the diagnostic CPU loader, which
hardcodedceil8dispatches. `native/src/bin/specular-replay/capture_io.rs` now uses
Naga to parse each selected COMPUTE entry's actual workgroup size: static/no
overrides, z1, positive X/Y<=256, product<=256, common shape across all stages.
Tile dispatch validation derives ceil(width/X),ceil(height/Y). Resource bounds,
coverage, parameter bytes, layout/schedule, output poison and strict comparison
remain unchanged. No shader-source rewrite or ordinary renderer path was added.
The CPU fixture now contains actual minimal WGSL, rather than the string `code`.

Final capture SHA9f2d92d6a5859acadeb3f7a0e972a3d2702428ec71b52f2a6a529b0200548160;
original7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596.
The stricter final admission regenerates the EXACT measured candidate. Early
two-draw smoke (including a75ms first dispatch) is not the warmed cost gate.
Large captures remain local, not committed or shipped.

## Checks And Next

23focused Node testsPASS: exact mutation, immutable/odd payload, every valid
coordinate once for odd/edge tiles, malformed inputs and comment/decoy regressions.
20native replay testsPASS, including real Naga static/mixed/override/invalid-size
admission (final rerun0.04s). BuildPASS2.89s, all-target checkPASS0.81s, existing warnings retained.
No full Node/web build because production web/native rendering is unchanged.
One Codex worker authored tests and reviewed admission; coordinator fixed entry,
comment and decoy gaps BEFORE final source acceptance. No paid Cursor retry.

Raw six-arm logs, exact identities and gate calculation:
`docs/evidence/specular-horizontal-20261106/`. Reproduce with a NEW destination:

```powershell
node tools/specular-horizontal-groups.mjs C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc .air-agents/new-horizontal.airspc
$env:AIR_REPLAY_REPEATS='20'; $env:AIR_REPLAY_REHEAT='16'
specular-replay.exe C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc vulkan
specular-replay.exe .air-agents/new-horizontal.airspc vulkan
specular-replay.exe C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc vulkan
```

Repeat the SAME three arms withdx12/DXC for its separate gate. No further
unchanged matrix/grid-shape sweep is justified. Any future Vulkan admission
requires a shared immutable workgroup/dispatch contract and actual current
scene/image/frame gates; don't inject captured source or fork shader equations.
Keep DX12/browser default8x8; Metal/current game/general scenes are unverified.
Full original goal remains ACTIVE; public remainsd9d393548.
