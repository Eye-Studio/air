# Direct Compose Preload Gate

## Scope And Invariants
Scoped source: C:/Users/f-sai/.codex/worktrees/character-public-fix/gl,
codex/character-gpu-refit-20261010 after48a605b. Not public/native delivery.
Shared shaders/webgpu/ray-direct-transport-builder.js composeMain gates the
full816-byte DirectContinuationPixel helper on modeWater>0.5. Nonwater reads
preparedColor or ordinary leaf0.color, then always applies attenuatePrimaryWater.
Water retains the original directStageCompose helper unmodified. Water-first
precedence, exact>threshold predicates, Fresnel, weights, primary Beer, output
alpha, all lighting/shadow math, stage order and816-byte ABI remain unchanged.
Sky/ring under water must not bypass primary Beer. No ray/sample/LOD/quality cut.
Prepare still writes the full record; no stale-parent ownership change here.

Cursor direct-hotspot-review-20261010-v1-b55b89e0 completed read-only160.94s,
exit0/no changes/no violations. Read actual scoped source (Git shell unavailable
to worker, coordinator separately verified48a605b). Proposed this compose gate
and explicitly retained Beer/precedence; source hypothesis review, not candidate
GPU/image/performance acceptance. No paid retry or recursive delegation.

Three scoped tests in tests/direct-compose-gate.test.mjs cover generated guard,
ordinary selection/Beer/output, host threshold examples and tiled ABI/dependencies.
The host branch model is not numerical WGSL evidence. Scoped full864PASS,
build app.acfabb2067.js/character.c130c3edeb.js and11-pass assembly PASS.
Assembly success is not pipeline compilation. Main fixture tests4PASS.

## Actual GPU Equivalence
Main-only tools/direct-compose-fixture.mjs loads selected shader/Hit/water
dependencies and transplants ACTUAL directMain compose after only its texture
ports are replaced by fixture records/output. It uses the selected production
lighting entry from tools/direct-color-store-fixture.mjs and poisons all four
leaf colors before lighting. Original directMain WGSL reference and independent
CPU reference remain unchanged. This tool is not yet portable in a clean scoped
checkout. Do not claim native gameplay parity from the diagnostic harness.

Existing native/target/debug/glass-continuation-probe.exe executed five pipelines
seed/expand/lighting/compose/reference on RTX3060Ti/NVIDIA617.14/Vulkan.
Baseline AND candidate216cases/18reused tiles PASS,12x18view/scratch12240B.
Cases include sky/ring/ordinary/water, threshold primary flags, entering/exiting
water, reflected/transmitted terminals and attenuation. Tolerances unchanged;
not arbitrary invalid flag or geometry-bit equivalence, whole lake or M4 proof.
Executed black-output negative FAILS case0 (0 versus0.9). Candidate ordinary-load
bypass negative FAILS case18 (0 versus0.31002), both expected process exit1.

Candidate compose SHA256:
0afafd88ea73fce95cff039a2b8ca7a8edaae53030d9909906314c76fa6c4825.
Candidate fixture shader SHA256:
efee9653789a33c2dca7c714c4d4e4fb36b75aec701604d02749481a1802af33.
Probe SHA256 (unchanged existing executable):
f13ee0437ee558951ef7264f6f334715f4e3b87ea070ceab46218eac6444f955.
Evidence .air-agents/evidence/direct-compose-{baseline,candidate}-20261010.json,
candidate.log, baseline-negative/ordinary-negative JSON/logs.

Fresh outputs from main working tree:
```text
node tools/direct-compose-fixture.mjs <selected-source-root> <fresh.json>
native/target/debug/glass-continuation-probe.exe <fresh.json>
```
Repeat with --ordinary-bypass-control against the gated candidate and require
exit1. The --black-output-control also checks the output port/oracle separation.

## Browser Measurement
SAME IAB17/localhost4187 seeded lab-front QA, render640x360/output1280x720,
Pro1/DOFoff/FG0/GPUrefit1, framePerf=1&gpuPassPerf=1&gpuStagePerf=direct.
Despite its name lab-front currently shows the authored BACK, not front/visor.
Baseline app53a182a7a3 saved immediately before candidate reload:8421scene frames,
120rolling samples CPU6.30/p957.32ms, GPU12.85/p9513.04ms,
directPrepare1.25/p951.57, directLighting3.67/p954.06, compose0.46/p950.66ms.
No errors/truncation. Evidence .air-agents/evidence/direct-stage-profile-20261010/
baseline.txt/.png, earlier glossy-before.txt. Instrumented local NVIDIA only.
Candidate appacfabb2067 reached gameplay on SAME tab after warmup,3690frames,
120rolling samples: CPU6.50/p957.11ms, GPU12.71/p9513.04ms,
directPrepare1.25/p951.51, directLighting3.74/p954.13, compose0.26/p950.59ms.
Another warm observation gave compose0.33ms; do not overstate timing granularity.
Candidate.txt/.png and candidate-errors.json saved in the same archive. Console
errors[]/no truncation; DOM confirms app/character bundle, canvas1280x720,
pixelScale2, upscaler1, DOFoff and GPUrefit1. No visible rear suit/floor regression.
Sampled ROI[520,160,1000,610),step2:54000RGB pixels exact/changed0/maxdelta0.
Not whole-frame/front visor/full shadow-silhouette acceptance. The compose
stage shows a modest improvement; GPU frame delta0.14ms (~1percent), equal p95,
is not a dramatic or portable FPS gain. CPU did not improve. Keep full10ms gate.

## Remaining Gates
100Hz10ms budget, M4, native staged gameplay, normal grouped/uninstrumented
timing, other scenes/water/storm/front visor/full shadow images remain open.
Cold reflection pipeline warmup takes minutes per reload and is unresolved.
Actual direct lighting is the largest stage; compose is only a small reserve.
Further unimplemented hypothesis: characterShadowBlocked asks a nearest-hit
BVH search for a boolean. An exact any-hit traversal could stop at its first
qualifying triangle, but distance consumers in ray-shadow-local.js must retain
nearest-hit results. Preserve slab/triangle/maxDist tests and require independent
boolean equivalence controls and actual scene/frame-time evidence before change.
