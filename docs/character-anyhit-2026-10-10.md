# Character Shadow Any-Hit Experiment

## Implementation And Invariants
Candidate afterdc33e7f7b464f90ce56b5712411eff563c9652dd in
C:/Users/f-sai/.codex/worktrees/character-public-fix/gl. Not public/native parity.
shaders/webgpu/ray-character.js factors existing nearest traversal into
characterBvhQuery with stopOnHit. Only characterShadowBlocked's existing BVH
route uses true; return happens inside the SAME hit.x>0 && hit.x<best predicate.
Nearest characterBvhHit wrapper passes false. Distance consumers in
ray-shadow-local.js, capsules/fallback, slab/triangle thresholds, packet8/16
float strides and full geometry remain unchanged. No proxy or sample-count cut.
Main fixture checks normalized original traversal body against pinned Git source
and permits only the single early-return insertion; triangle body is unchanged.
Source equivalence guard is not numerical or frame-time evidence.

## Tests And Independent Review
Scoped tests/character-anyhit.test.mjs has three generated-source checks for
qualifying early return, nearest/capsule routing and silhouette/packet contracts.
Initial scoped867PASS, final869PASS including two fixture host checks; build
app11d237c0e5/characterc130c3edeb and11-pass assembly
PASS. Assembly is not compilation. No default-Jolt/native gameplay check here.
Cursor character-anyhit-review-20261010-v1-6fa7f07d timed out at181.082s,
exit1/no result/no changes; no paid retry and NOT a completed source review.
Codex McClintock3rd01a1246f-cff3-71b1-9ebb-97e82d6ce22b independently audited
the GPU fixture/oracles, not browser FPS. Found false shared-edge coverage claim
and clarified tolerance-based nearest-distance limits. Coordinator added paired
triangles forming shared diagonals, repeated actual GPU positive/negative, and
retains all limitations below. Specialist completed and closed; no live workers.

## Actual GPU Evidence
tools/character-anyhit-fixture.mjs extracts actual selected query and
nearest helper, pinned original traversal fromdc33e7f, selected BVH packet builder
and unchanged triangle helper. Independent CPU oracle scans unpacked triangles,
not BVH nodes/order/bounds. It shares the Moller-Trumbore mathematical predicate
and uses doubles, not GPU f32. Synthetic18triangles in9separated squares/3depth
layers,274rays including shared-diagonal/edge/vertex hits, misses, parallel/zero
directions, origins on/inside/behind layers and maxDist thresholds.
Existing glass-continuation-probe.exe uses its direct diagnostic ABI352/816B;
this is NOT direct gameplay or actual host routing. Five pipelines execute the
selected boolean, selected nearest wrapper and pinned original against CPU.
Boolean outputs0/1 agree; nearest distance uses unchanged tolerance
3e-6+3e-6*abs(reference), NOT bitwise equivalence. Any-hit returned distance
is intentionally not compared, only its boolean. No full character/pose claim.

Actual RTX3060Ti/NVIDIA617.14/Vulkan274PASS. Executed miss-control changes only
selected boolean to false and FAILS case27,0 versus1/process exit1. Earlier
9triangle274PASS/controlFAIL is superseded by actual shared-edge18triangle run.
Evidence .air-agents/evidence/character-anyhit-shared-edge-20261010.json/.log and
character-anyhit-shared-edge-negative-20261010.json/.log.
Positive shader SHA7a24f53ede20266be521c0bc3e13b27fcab5e184883ad9533dbb87e65e3ba3ed.
Existing probe SHA f13ee0437ee558951ef7264f6f334715f4e3b87ea070ceab46218eac6444f955.
Reproduce from main working tree with fresh output and explicit selected root:
```text
node tools/character-anyhit-fixture.mjs <source-root> <fresh.json>
native/target/debug/glass-continuation-probe.exe <fresh.json>
```
Repeat --miss-control and require exit1. Exporter is tracked in the scoped
branch and uses shared functionRange, selected BVH module and hash-pinned
tools/fixtures/character-bvh-original-dc33e7f.wgsl, not Git or main-WIP imports.
Source archive without Git exports the identical GPU shader; dedicated host
test verifies this. Final scoped870PASS after portability change. Existing GPU
probe executable remains external, not a native gameplay/clean-build claim.
Finite small coordinates/identity refit only: animation,
alternate topology, malformed packets, degenerate triangles, large coordinates
and fine determinant/self-hit threshold sweeps remain unverified. Uniform
routing/fallback is bypassed in the GPU fixture; host structural tests are weaker.

## Browser A/B
SAME IAB17/localhost4187, seeded lab-front QA, render640x360/output1280x720,
Pro1/DOFoff/FG0/GPUrefit1, framePerf=1&gpuPassPerf=1&gpuStagePerf=direct.
Baseline appacfabb2067:21649scene frames/120rolling samples, GPU12.71/p9513.11,
directLighting3.77/p954.13ms, CPU6.50/p958.00ms. Candidate app11d237c0e5:
4748scene frames/120rolling samples, GPU12.12/p9512.46, directLighting3.08/
p953.47ms, CPU6.40/p957.20ms. Earlier warm snapshot GPU12.06ms. No errors/
truncation. Local measured GPU delta0.59ms (~4.6percent); lighting delta0.69ms
(~18percent). This is not M4, uninstrumented/default-mode or100Hz evidence.
Other measured groups stable. Sampled rear-suit/floor ROI[520,160,1000,610),
step2:54000RGB pixels EXACT/changed0/maxchannel0. No visible regression in
opaque authored back/floor; not full-frame/front visor/complete shadow witness.
Evidence .air-agents/evidence/character-anyhit-browser-20261010/baseline.txt/.png,
candidate.txt/.png, candidate-errors.json and candidate-metadata.json. DOM confirms
loaded app11d237c0e5/characterc130c3edeb, canvas1280x720/pixelScale2/upscaler1/
DOFoff/GPUrefit1. Cold compile logs: glassLighting92s/specularLighting75s;
these are NOT steady-frame timings. No native restart/public release this turn.
QA label actually shows authored back, not front visor/full shadow silhouette.
M4, native, all scenes/water/storm, normal grouped/uninstrumented timing and
100Hz10ms budget remain open. Cold shader compile minutes remains unresolved.
