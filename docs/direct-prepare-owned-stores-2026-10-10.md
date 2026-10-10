# Direct Prepare Owned Stores

## Candidate Contract

Source: shaders/webgpu/ray-direct-transport-builder.js, generated directMain
prepare entry. Keep directStagePrepare and all geometry, illumination, water
attenuation, Fresnel, shadow sampling and primary ray calculations unchanged.
The record ABI remains 816 bytes and tiled stage ordering remains prepare,
lighting, compose. This changes storage writes, not physical shading quality.

Every pixel overwrites its complete base. Water overwrites the complete parent.
Ordinary opaque pixels overwrite parent.rayCount and parent.leaves[0]. Sky/ring
pixels leave unused parent storage untouched. Lighting returns for sky/ring
before parent reads. Compose calls the whole-record water helper only for water;
ordinary uses leaf0 and nonwater retains primary-water attenuation.

Ordinary rayCount must be initialized even though the selected leaf count is1:
WGSL select evaluates the water operand containing u32(parent.rayCount).
Do not remove this write or allow poisoned NaNs to reach that conversion.

## Evidence And Limits

tests/direct-prepare-store.test.mjs checks the exact emitted store entry,
consumer guard presence and order, mode/count selection and tiled ABI/capacity.
The guard-order test explicitly rejects a missing guard instead of accepting
indexOf's -1 as an earlier position. Full selected release suite:867 passing
before that test-only strengthening; focused five tests pass after it.

Main workspace tools/direct-prepare-store-fixture.mjs transplants the selected
producer entry into an independent reference/CPU-oracle fixture. It poisons all
parent fields with finite values and NaNs and verifies active ownership plus
bitwise retention of inactive fields across one-slot scratch reuse. Actual
native Vulkan runner: NVIDIA GeForce RTX3060Ti, NVIDIA617.14.
Five pipelines READY;216 cases/216 tiles/816-byte scratch PASS.
Three deliberate ordinary-leaf, ordinary-ray-count and water omissions each
compiled and failed the ownership witness as expected. That witness gates
shading; do not claim those zero RGB results describe actual game behavior.

Private evidence in the main workspace .air-agents/evidence:
direct-prepare-store-candidate-20261010-v2.json and its -capture.json;
direct-prepare-store-ordinary-leaf-negative-20261010-v2.json;
direct-prepare-store-ordinary-ray-count-negative-20261010-v2.json;
direct-prepare-store-water-negative-20261010-v2.json.
Probe executable SHA256:
f13ee0437ee558951ef7264f6f334715f4e3b87ea070ceab46218eac6444f955.
Selected producer SHA256:
a11fd7c17ebdac2668f8ae75c186f3c154181df1a77d9f75df3d8991a214e409.

The first fixture incorrectly inserted a helper between compute attributes and
the seed entry and failed compilation before readback. Coordinator fixed the
placement and added a regression. Only the corrected v2 execution is evidence.
The fixture dependency closure lives in main WIP, not this clean release tree;
the GPU probe is not currently reproducible from this branch alone.

This candidate is not public or performance-accepted. fd63504 is the unchanged
baseline for a same-tab lake-surface comparison: fixed camera, date and water
phase. A subsequent image check found Lake did not receive the advertised
scene seed; only Lab did. Opt-in stage profiling alters pass boundaries and
includes diagnostic overhead. Full game/default grouped-pass/M4/native scene
acceptance remains open. Never infer faster gameplay from smaller store bodies,
host tests, compilation or the narrow GPU ownership fixture alone.

## Actual Browser Run And Reproducibility Defect

SAME IAB18 loaded clean837 app39d80c3ff6; all passes READY09:46:01.737Z,
errors empty, Jolt geographic terrain active, fixed camera/time/wave phase.
Baselinefd GPU11.47/p9511.80ms, prepare3.08/p953.41ms.
Candidate GPU10.94/p9511.34ms, prepare2.62/p953.01ms in the screenshot;
lighting2.23ms unchanged. These are observed diagnostic numbers, NOT a causal
speedup: sphere geometry/materials visibly differ between the two captures.
The initial claim that Lake had the same scene seed was incorrect.

Reproducibility fix: engine/scene.js accepts optional unsigned32 sceneSeed,
uses a per-call LCG for all nine random sphere draws, and retains Math.random
when no seed is provided. engine/game/lake-scene.js forwards the seed to that
shared scene; env/browser/app.js passes0x414952 only for precisionQA. Tests
verify complete sphere/house data, per-call reset, different seeds, zero/max
seeds, malformed input, default nine-draw behavior and both source forwards.
Full suite870PASS. This fix has not been built or runtime-verified at this
checkpoint. The old unseeded pair cannot become matched evidence retroactively.
Repeat baseline and candidate using identical corrected scene code.

Captures in main .air-agents/evidence/cpu-refit-fused-20261010:
direct-prepare-fd-lake-qa.png/txt/-logs.json;
direct-prepare-837-lake-qa.png/txt/-logs.json.
Existing noisy shoreline/water artifacts are visible in both, still open.
