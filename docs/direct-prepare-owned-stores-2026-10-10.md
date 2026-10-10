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

## Corrected Seeded Comparison

Both builds use de7c4be77acaffc06cd82f3bd066b9b202f7b597 scene code. Baseline
temporarily substitutes ONLY the original whole-record prepareMain store:
dirty=true build09:52:31.849Z/app45dd235932. After building, source hunk was
restored to clean HEAD. Candidate clean build09:59:37.382Z/appd3877b9cda.
Character bundlec320362b97 and CSS1eb65c50da unchanged. Same IAB18, same URL:
http://127.0.0.1:4188/?qa=lake-surface&framePerf=1&gpuPassPerf=1&gpuStagePerf=direct.
Both use seed0x414952, fixed camera/date/waves, FOV70,1280x720 output and the
unchanged resolution/settings. Full warmups READY09:58:19.780Z and10:05:39.427Z;
both errors empty, Jolt geographic terrain active, each pass label n120.

Rolling timestamp medians/p95 in milliseconds:
- GPU frame:11.27/11.67 baseline,10.88/11.21 candidate.
- directPrepare:3.01/3.41 baseline,2.62/3.01 candidate.
- directLighting:2.29/2.62 baseline,2.23/2.56 candidate.
- directCompose:0.33/0.59 baseline,0.33/0.52 candidate.
- CPU total:9.10/9.90 baseline,9.10/9.70 candidate.
- Scene present interval:12.20/13.11 baseline,11.80/12.82 candidate.

System.Drawing Bitmap.GetPixel RGB comparison: sample every2pixels in
x[460,1280),y[130,632), excluding all changing HUDs.102910 pixels, zero differing
RGB, maximum and mean absolute channel delta0. This samples visible sky, island,
water, distant astronaut and spheres; it is not whole-frame bit equivalence or
all character views. The requested water quality is still NOT accepted.
Artifacts in main .air-agents/evidence/cpu-refit-fused-20261010:
direct-prepare-seeded-baseline/candidate.png/.txt,
-logs.json and -build-info.json. Browser adapter identity is not exposed in this
telemetry; do not inherit the separate native probe's adapter as browser proof.

Cursor direct-prepare-owned-stores-review-20261010-5f43aa2b completed,101.647s,
exit0, no changes/violations, one valid final result. Selected absolute source
review found no unsafe consumed fields in this scope, including eager select;
default RNG unchanged. No worker runtime claim is used as GPU acceptance.

Observed local diagnostic gain is0.39ms/~3.5% GPU and0.39ms/~13% prepare, not
100Hz, default grouped-pass, M4, native-game or all-scene acceptance. Shader
physical calculations and sample counts remain unchanged. Next ordinary Lake
default-grouped runtime/character/console check before public release.

## Ordinary Default-Grouped Lake Gate

Same IAB18 loaded appd3877b9cda/characterc320362b97 at ordinary
http://127.0.0.1:4188/?framePerf=1&gpuPassPerf=1, no QA or stage splitter.
Real random scene/dynamic game/automatic breathing, Jolt geographic terrain
active/waits0; FOV55 through visible UI, mono/third-person/Pro/reflections/
reflection shadows/analytic shadows enabled. Reflections compile in background:
early core-only FPS/timestamps are NOT full acceptance. All passes ready
10:15:50.162Z; errors empty. Front, above and lower exterior surfaces/black visor
inspected, no visible inside-out regression. Suit is opaque; noisy/banded water
remains. These checks do not close all views/animation/reflected-suit fidelity.

Steady full front GPU12.45/p9512.78ms,CPU9.40/p9510.53,packet4.30/p954.91,
present13.40/p9514.72; direct group5.57/glass2.29/specular2.23/glossy0.98ms,
all n120. Above GPU9.11/CPU9.60ms is a different view, not an A/B speedup.
No M4/all-scene/native/100Hz claim. Only the seeded diagnostic pair above
supports the small measured store optimization, not the random full front.
Evidence in main cpu-refit-fused-20261010 folder:
direct-prepare-normal-front-full.png/.txt;
direct-prepare-normal-above.png/.txt;
direct-prepare-normal-lower.png/.txt;
direct-prepare-normal-full-logs.json.
Source audit is clean, full release870PASS. Scoped local release gate passed;
public publication/provenance and actual public startup must be checked next.

## Published Runtime Check

Public HTTPS50c371942f0d8388b8bc0a82b85b345235d59d0d built10:19:09.463Z;
app.78c948b2fa.js1371575bytes/character.c320362b97.js747634bytes/styles unchanged.
Actions38044448795 successful; independent HTTPS revision/HTML/bundle verifier
passed again in the next continuation. Docs-only successor c37816e does not
change the deployed runtime. Primary local HEADfa4e4fa and unrelated WIP retained.

Same existing IAB18 loaded the actual public assets. Normal Lake, no QA/stage
splitter; all direct/glass/specular/glossy groups present n120, available errors
empty. Original READY timestamp was not retained in the current console log.
Jolt terrain active/waits0, FOV55 through UI, mono/third-person/automatic
animation/Pro/analytic shadows/reflections/reflection shadows enabled. Front,
above and lower views show opaque exterior suit/black visor, not inside-out.
This does not close all animation/reflected-suit/underwater/native/M4 fidelity.

Steady front GPU13.11/p9513.50ms,CPU9.30/p9510.00,packet4.30/p954.60,
present14.10/p9514.91. Different time/random scene/view from local QA; NOT a
matched A/B or100Hz claim. Public water remains visibly noisy and banded.
Evidence in main .air-agents/evidence/cpu-refit-fused-20261010:
public-50c-lake-front-full.png/txt,public-50c-lake-above.png,
public-50c-lake-lower.png,public-50c-lake-errors.json.
