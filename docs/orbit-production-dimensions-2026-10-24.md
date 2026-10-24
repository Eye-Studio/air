# Production orbital dimensions correction

## Root Cause

Published main0258133 used radius125m for spawn/Jolt and25m in the shared WGSL
`orbitalRingTubeRadius`. Primary experimental source had125m but was not released.
Thus public rendering was five times too narrow. This is a real source mismatch,
not a reason to offset the player or change correct physics.

The clean release also removes two related percentage shrinks: distant rib
helpers used0.9R while actual beams sit in [R-0.32,R]; inside classification
excluded the outer8% of the cavity. Shader radius is125m (250m diameter), all
three rib helper paths use R-0.16m and the same0.32m depth as beam intersection,
and cavity classification uses the actual radius. Centerline altitude200km and
physics/spawn are unchanged. No dirty water/renderer experiment is included.

## Regression Protection

`tools/orbital-render-dimensions.mjs` compares actual EngineRing/EngineRingShell
exports against the shader, checks rib center/depth and rejects percentage
shrinks. `tools/build.mjs` calls it before clearing/emitting dist, so Docker's
ordinary `npm run build` cannot silently publish the same mismatch. The deploy
path list includes this new production tool. Mutation tests reject25m,0.9R and
0.92R variants. Existing historical shader hashes are NOT repinned: a narrow
test-only inverse restores only these independently tested edits before the
unchanged historical hash oracle; unrelated source edits still fail.

## Evidence

Clean base0258133, branch codex/orbit-production-radius. Full npm test:
1093PASS/0FAIL/1existingGPUskip (1094tests), with real local Naga validator for
the published absent-world modules. Raw log
`.air-agents-orbit-radius-tests-20261024.log` in the clean checkout.
Production build PASS: app3ca2932dcd/charactere78be46b82/stylesbe87a848e6,
dirty0258133 provenance before commit. Same existing Chrome tab on trusted
localhost4203, actual ordinary menu->orbit->menu passes/errors0. Fully warmed
space/atmosphere/glass image inspected, local raw screenshot
primary `.air-agents/orbit-radius-clean-ready-20261024.png`.

Warmup gray frame was NOT accepted: existing monolithic directLighting took
62s and specularLighting67.7s; final frame was captured only after all passes
finished. Automated~1Hz HUD is not a measured FPS result. This patch fixes
dimension agreement, not glass optics quality, cold compilation, native/M4/VR
or whole-goal performance. Existing screenshot perspective alone cannot prove
all walking contacts; physical/raster shell profile tests remain separate.

Local temporary server stopped, existing tab returned to menu, no new windows.
One ordinary fast-forward main push will trigger the normal deployment; exact
Actions and public revision/body verification are required before claiming it
has reached airengine.tech. No repeated workflow/Telegram diagnostics.
