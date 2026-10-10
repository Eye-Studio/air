# Character GPU Game Integration Candidate

## State
Candidate in codex/character-gpu-refit-20261010, not public/default-enabled.
Opt in with characterGpuRefit=1. Shared full-mesh kernels and JS owner were
numerically accepted in character-refit-rhi-admission.md; this phase wires
them into actual browser gameplay. Native application still uses its old path.

## Actual Method
engine/character/index.js getShadowGpuInput creates topology/plan once, returns
current skinned positions, authored UVs and camera-relative affine model.
env/browser/app.js chooses this only when the RHI advertises an enabled GPU path;
otherwise the original full-mesh CPU BVH remains. No capsule or decimated shadow.
env/browser/character-shadow-gpu.mjs bridges shared ESM factories to classic RHI.

rhi/webgpu.js snapshots/encodes refit during setScene on the SAME frame encoder
before every primary/reflection/shadow ray consumer. Scene buffers publish the
same negative-node-count/absolute-triangle-offset ABI, upload only the separate
flat-LOD prefix and never upload the full CPU BVH in GPU mode. Pose upload is
vertex XYZ+UV, not approximately12MB of expanded triangle/node data per frame.

Private compute status joins common frame admission after scene work and before
post/presentation/history. Post uniforms now permit STORAGE for previous-reject
reset. Each eye has its own uniform; full target composition retains independent
accepted presentation and accumulated history. Frames with no fresh pose use
immutable zero status. No CPU readback or GPU fence in the normal frame loop.
Optional admitted targets add16 bytes/render pixel; allocate only for admission.

Pending refit ownership is tracked even when encode fails before a publication.
Abandon before fenced disposal; destroy borrowed scene/target resources only
after retiring refit/admission. Initialization failure destroys the device.
CPU packet writes invalidate cached output ownership; GPU reuse reseeds topology.
RHI retirement must not destroy borrowed resources after a rejected owner fence.
The RHI stays closed but clears its failed disposal promise for an explicit retry;
tests/character-rhi-retirement.test.mjs executes the actual disposal method with
both owner failures and verifies no premature destruction and single cleanup.

framePerf=1 plus prepared GPU path exposes an explicit checked A/B checkbox.
It switches between CPU and GPU geometry producers on one device/world/camera;
admission remains identical in both arms, accumulation resets after switching.
This diagnostic is not a player quality setting and is not available by default.

## Evidence And Limits
First ordinary Lab variant app32aca57ae6 ran thousands of frames without GPU/
console errors. Rolling120 observations: CPU total6.5-6.7ms, CPU BVH subset0.00ms,
GPU refit0.33ms, full GPU5.3-5.7ms. Random ordinary scene and lower optical settings
mean these are NOT a controlled comparison with earlier14.9ms GPU observations.

Full fixed lab-front QA app1808a5541f also executed without errors: seed0x414952,
time12.5, frozen pose/camera, canvas1280x720, pixelScale2 with upscaler (render640x360),
Pro on/DOF off. Rolling120 CPU6.40ms/p957.50, GPU16.29ms/p9516.78, refit0.66ms.
Glass2.26ms/specular2.75ms/glossy4.52ms/direct5.64ms are groups, not individual
stages. Quality-preserving100Hz capacity is NOT reached in this configuration.
Evidence in main .air-agents/evidence/character-game-refit-20261010/
gpu-qa-preliminary.txt/.png and errors-preliminary.json. These predate final A/B
control and some lifecycle changes; final variant must be rechecked, not assumed.

24 affected host tests PASS, including actual classic scene packing, independent
history/optional-target resize and output invalidation. Shader assembly/build PASS
are not shader or image acceptance. Codex Lorentz supplied packing test and bounded
source review, closed; no findings in that scope, failure injection still OPEN.
Cursor b6d975f7 review timed out181.394s/no result; no retry or acceptance claim.
Complete scoped host suite:854 pass/0 fail. This is not runtime acceptance.

Remaining: final-bundle A/B/eye/scene controls and screenshots, reject/recover full
frame injection, movement/jump, ordinary lake/Earth/orbit, native integration,
M4 measurements and remaining optical pass costs. Do not default-enable/deploy
this candidate merely from a fast ordinary-Lab HUD.
