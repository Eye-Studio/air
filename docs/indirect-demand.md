# Optional Indirect Light And HDR Ownership

## Implementation

`engine/render/reflection-demand.js` derives whole-pass eligibility from actual
uniform packing: f32(renderSolverMode || 0) > 0.5 and the shader's
i32(f32(f32(lineLightCount || 0) + 0.5)) < 1. Unknown integer conversion domains
conservatively retain the pass. Per-hit distance, water and ring guards remain
in WGSL. This mirrors an existing limitation of indirect lighting with line
lamps; it does NOT mean area lights cannot produce physical indirect light.
If that shader policy changes, the source-coupled regression must change too.

`rhi/webgpu.js` admits glossy and indirect independently after base reflections.
Each optional job has its own pending promise and sticky failure; explicit retry
clears only requested failures. Teardown drains both, including rejected jobs.
Browser initial indirect demand is deferred until the actual packed scene frame.
Generic RHI defaults still request both. Loopback recognized QA can force the
original complete chain with `glossyPass=full&indirectPass=full`.

`rhi/webgpu-pro-pipelines.js` shares the pure color plan. Specular writes fxTemp;
glossy reads fxTemp/writes fxScratch; indirect reads fxScratch/writes fxTemp;
atmosphere consumes fxTemp. Inactive glossy uses Temp-to-Scratch copy; inactive
indirect uses the inverse. When BOTH are inactive and adjacent, both copies
cancel. Never fold across an unknown pass. `rhi/webgpu-frame-targets.js` grants
both HDR textures copy source/destination usage and validates the current-view
rectangle before encoding either direction. Copies preserve RGBA and no shader
math, sample count or precision is reduced.

## Evidence And Limits

Focused helper/factory/target/lifecycle tests cover f32 thresholds, all four
plans, strict options, optional failure isolation, explicit retry, stereo view
offsets, resize and both-job disposal fences. Full suite1030:1029 PASS/0FAIL/1SKIP.
Build and pass assembly pass; offline native Cargo/Naga passes with nine warnings
in this diagnostic no-default-Jolt release tree, not native runtime parity.

Actual Chrome QA tab1570322730 replaced genuinely absent2724 (tab inventory
empty). Trusted local4196 app8cce66c64e, fixed lab-light-radiometry at1690x1160,
internal845x580. Required base ready, zero glossy/indirect compilation at Ray/Off;
all4753350 compared RGB channel values outside UI exactly match the accepted
8b9 Off image. Evidence in primary .air-agents/indirect-fold-off-20261015.json/png.
Poisson glossy On compiled its four stages once while indirect stayed absent;
the reverse HDR copy path produces an image exactly equal to the previously
accepted On image.6282 visible pixels/16430 RGB channels differ from Off.
Restoring Off returns exactly to the original image. On evidence:
.air-agents/indirect-fold-on-20261015.json/png; restored screenshot similarly named.
Original saved blurOff was restored through the actual Settings UI.
Forced full glossy+indirect control compiled both and exactly matches the
folded Off image outside UI; errors empty and normal Menu exits pass.
Evidence .air-agents/indirect-fold-full-20261015.json/png. This validates the
real inactive indirect pipeline/copy alternative, not positive GI in a Path
scene without line lamps. Independent Codex Epicurus production-diff review:
no actionable finding in color ownership, scalar demand or failure/lifetime
contracts. Its separate fixture task passed21/21; coordinator focused35/35.
Cursor ba94 task timed_out with partial helper/tests; reviewed helper policy
was integrated and strengthened locally, not counted as worker acceptance.
This is image/command elimination evidence, not an accepted foreground FPS win.
Active Path without line lamps, native/M4, stereo execution and water GPU remain
separate acceptance gates. Do not infer those from scalar/factory tests.
