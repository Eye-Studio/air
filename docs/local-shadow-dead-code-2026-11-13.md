# Unreachable local shadow cleanup

Removed the147-line legacy `softShadow` function from
`shaders/webgpu/ray-shadow-local.js`. Repository source searches found no call
sites; all42generated Direct/Specular/Glass/Glossy dry/wet stage modules had
already pruned it. `sphereSilhouetteBlock` remains: the active analytic
headlamp path still uses it. No active algorithm, shadow sample or setting changed.

The proposed complete-local-method specialization was abandoned BEFORE GPU
execution after source tests exposed this unreachable function. Do not spend
another compile trial specializing a function absent from the actual stages.

`tests/fixtures/local-shadow-stage-before-cleanup.json` records the42stage
byte lengths/SHA256 values captured BEFORE deletion. The regression test
regenerates every module and requires exact equality. Preserved separator
whitespace avoids invalidating existing generated source hashes/cache keys.
No bulk historical pins were updated. Six related tests pass, including Naga
selected headlamp closures and prior actual-RHI evidence derivation.

Command: `node --test tests/local-shadow-dead-code.test.mjs
tests/headlamp-shadow-specialization.test.mjs tests/headlamp-explicit-rhi-evidence.test.mjs`.
This is maintainability cleanup, NOT a measured FPS or shader compile speedup.
Existing local-emitter absence and stage-split results were rechecked first:
`local-emitter-rhi-result-2026-11-12.md` retains an overall warm-cost rejection;
`local-emitter-stage-split-2026-11-11.md` already covers its narrower candidates.
Do not rediscover or repeat those unchanged trials.
