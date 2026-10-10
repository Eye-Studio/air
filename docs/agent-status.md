# Agent handoff

## Performance Release Review And Preview (2026-10-10, Latest)

Previous turn NO PROGRESS (aspiration reply/status only); current PROGRESS:
independent source review, clean isolated commit/build, actual preview timing.
Full goal ACTIVE. Candidate6a88b617bc546c4393a5c52dde38b7ffe85ca0e6 pushed on
codex/perf-web-release-20261010, remote SHA matched, source audit clean/no asset
distribution required. Clean build app1e3a15c4a0/character6a82b09488, dirty=false.
Main HEAD/index untouched; public NOT deployed/last verifiedc0b3934.
Codex Hilbert01a1248a-3c0c-77c0-b31a-437b58f3c331 independent three-shader
review completed/no actionable findings,18focused tests/11assembly PASS,
closed. Source-only limitations preserved in docs/perf-web-release-2026-10-10.md.
Cursor previous timeout is not review PASS/no retry; no live workers.
IAB17 gone (actual inventory); restored ONE IAB18 on existing4188/server54239.
Dirty previewapp895eedb531 actual warm4850+frames GPU11.53/p9511.93,
CPU9.60/p9510.40, direct4.59-4.85/glass2.29/specular2.75/glossy1.05ms,
errors[], outward opaque BACK image (lab-front QA label is reversed).
Evidence main .air-agents/evidence/perf-release-20261010/release-qa.png/txt.
QA640x360 internal/1280x720 output, Pro1/DOFoff/upscaler1/normal CPU/grouped.
Not M4/100Hz/front/all-scenes. Clean build now loads ONLY after navigation.
Existing IAB18 ordinary Lab cleanapp1e3a15c4a0 FULL groups ready09:53local:
front/above/below outward anatomy/black visor/opaque suit/errors[]. FOV55 set
through visible settings, mono/third-person/shadows/reflections ON. Front120
GPU9.40/p959.77 CPU10.10/p9511.10ms, different above10.49/below7.96GPU;
not matched A/B/M4/100Hz. Main perf-release-20261010/release-lab-*-full evidence.
Clean836tests rerun PASS. SAME IAB18 now ORDINARY LAKE from actual menu,
framePerf=1&gpuPassPerf=1, NO qa/GPU-refit/stage flags; ALL groups ready
10:00:59local/DEMactive/Jolt geographic-terrain-mesh/waits0. Front/above/below
full outward/opaque/errors[], main release-lake-*-full PNG/txt evidence.
Steady front120 GPU13.43/p9513.89 CPU9.80/p9510.30/present14.30/p9515.30;
direct5.96/glass2.26/specular2.42/glossy0.98ms. Lower viewGPU7.86 is NOT the
same workload; no M4/100Hz/causal A/B. Water still noisy/banded near horizon.
Marked handoff this turn. Current front full image/time saved; do not reload.
Keep SAME tab during compilation; previous reflection warmup>244s before ready.
NEXT Docker/public HTTPS release verification and public browser startup;
Lake movement/underwater/full-water-quality and CPU BVH/lighting optimization
remain open. Do not confuse narrow static character gates with whole-scene
quality/performance acceptance. No native restart/public deployment this turn.
Feature branch80ab223a99c05288d6e67faff7dd72372ead3b6c pushed/clean/remote matched,
not source to wholesale publish. Full original goal/all feature gates remain open.

## Isolated Performance Release Preparation (2026-10-10, Latest)

Previous PROGRESS (any-hit); current PROGRESS (normal CPU/grouped runtime,
clean release boundary, no-Git fixture portability and836/870tests).
Full goal ACTIVE. Read docs/perf-web-release-2026-10-10.md.
NEW managed release tree C:/Users/f-sai/.codex/worktrees/perf-web-release/gl,
codex/perf-web-release-20261010 from publicc0b3934. Only3production shaders
(character any-hit/direct+glossy compose), tests/helper/oracle/exporter. NO
GPU-refit/RHI/admission/native/physics/scene/asset/package deltas. Not published.
Fresh npmci/build/836host/11assembly PASS; reused WASM with identical physics
sources, not fresh WASM compilation (wasm-pack missing PATH). Candidateapp895eedb531/
character6a82b09488. Source fixture now archived/hash-pinned/no Git dependency;
archive test matches previously actual GPU shader7a24..., scoped870hostPASS.
Cursor2c5fef27 timeout151s/no final/no paid retry, not independent review PASS.
No live workers. SAME IAB17 featureCPU/groups warm7035frames GPU11.53/p9511.93,
CPU9.70/p9510.60/BVH4.60ms/errors[]. Candidate release now on localhost4188
qa=lab-front&framePerf=1&gpuPassPerf=1, server54239. KEEP this tab, do not reload
while warming; last phase18/24 reflection246s. Candidate scene/image/perf pending.
Need finish preview, ordinary Lab/Lake and release review/provenance before
push main/public verification; public actualc0b3934/appb441437fce. Main HEAD/
index untouched. Other tree character-public-fix remains source branchc3bebdf
with portable fixture changes pending commit. M4/native/all-features gates OPEN.

## Character Any-Hit Runtime Progress (2026-10-10, Latest)

Previous PROGRESS (direct compose); current PROGRESS (exact any-hit query,
actual GPU274controls/negative, independent fixture audit and scene A/B).
Full goal ACTIVE/original gates unchanged. Source in
C:/Users/f-sai/.codex/worktrees/character-public-fix/gl afterdc33e7f on
codex/character-gpu-refit-20261010; main HEAD/index untouched.
Read docs/character-anyhit-2026-10-10.md. characterBvhQuery(...stopOnHit) shares
original traversal, only boolean shadow BVH route passes true; distance/capsule
paths unchanged. No proxy/quality cut. Actual selected18triangles/274rays Vulkan
PASS with pinned original+CPU; miss-control FAILScase27. Nearest distance uses
existing tolerance, not bitwise proof. Synthetic small/identity domain only.
Codex McClintock3rd01a1246f-cff3-71b1-9ebb-97e82d6ce22b audited fixture, found
false shared-edge claim; coordinator added paired triangles and reran GPU.
Closed. Cursor6fa7f07d timedout181s/no result/no paid retry, not source-review PASS.
No live workers. Exporter now tracked/scoped/shared parser, no main prototype
dependency; hash identical to GPU-tested fixture after refactor. Existing probe
external/Git history required; not native gameplay/clean native build parity.
Scoped869hostPASS/build/11assemblyPASS. SAME IAB17 app11d237c0e5 warm4748frames,
GPU12.12/p9512.46 vs12.71/13.11ms, lighting3.08/3.47 vs3.77/4.13, CPU6.40ms.
120rolling samples,54000rear-suit/floor RGB exact/errors[]/no truncation.
ROI not front visor/full shadow proof. Main evidence character-anyhit-browser-
20261010/ and character-anyhit-shared-edge GPU JSON/logs.
IAB17 handoff marked; localhost4187 still alive. No public deploy/native restart.
NEXT normal grouped/default CPU-refit actual scene verification, then ordinary
Lab/Lake release gate. Do not repeatedly tweak shadow shape or advertise100Hz.
Full M4/native/all-scenes/water/storm/front visor/10ms/uninstrumented gates OPEN.
Cold compile minutes unresolved (glassLighting92s/specularLighting75s observed).

## Direct Stage Profile And Compose Gate (2026-10-10, Latest)

Previous PROGRESS (glossy guard); current PROGRESS (actual direct-stage profile,
selected compose GPU oracle/negatives, candidate scene A/B). Full goal ACTIVE.
Work remains C:/Users/f-sai/.codex/worktrees/character-public-fix/gl on
codex/character-gpu-refit-20261010 after48a605b. Main HEAD/index untouched.
Read docs/direct-compose-gate-2026-10-10.md. Exact water-first compose gate
retains primary Beer on all nonwater modes; active math/816ABI/quality unchanged.
Actual Vulkan216cases/18reusedtiles PASS; ordinary-bypass and black-output
negatives FAIL as required. Main tools/direct-compose-fixture.mjs transplants
selected compose and production lighting; main-only diagnostics, not clean
scoped/native gameplay parity. Cursor b55b89e0 completed160.94s source hypothesis
review/no changes/violations, no live workers/no retries. Scoped864hostPASS/
build/assemblyPASS; main4fixture testsPASS.
SAME IAB17 direct stage profile baseline app53a182a7a3: prepare1.25/lighting3.67/
compose0.46ms, GPU12.85/p9513.04. Candidate appacfabb2067: prepare1.25/
lighting3.74/compose0.26 (another0.33), GPU12.71/p9513.04ms, CPU6.50ms.
120rolling samples; 54000rear-suit/floor RGB exact/errors[]/no truncation.
Only modest stage improvement, not a major FPS win/100Hz/M4/global quality gate.
Evidence .air-agents/evidence/direct-stage-profile-20261010/ and direct-compose
GPU files. IAB17 handoff marked, localhost4187 alive; preserve tab, no new window.
Next largest measured direct lighting: investigate boolean shadow any-hit
traversal, preserve nearest distance callers and full triangles/slab thresholds.
Hypothesis ONLY, no implementation yet. Normal grouped/uninstrumented timing,
M4/native/all-scenes/front visor/full shadows/water/storm/10ms gates OPEN.
Cold reflection compile minutes still unresolved. No public deploy/native restart.

## Glossy Compose Guard Runtime Progress (2026-10-10, Latest)

Previous PROGRESS (stage hotspot); current PROGRESS (guard, actual GPU/scene A/B).
Full goal ACTIVE/original gates unchanged. No public deploy/native restart.
Work in C:/Users/f-sai/.codex/worktrees/character-public-fix/gl on
codex/character-gpu-refit-20261010. Read docs/glossy-compose-gate-2026-10-10.md.
Compose checks ORIGINAL base.applyReflection<.5 before full-record helper call;
active math/count/weights/output/ABI unchanged. Selected fixture now transplants
actual compose entry instead of handwritten duplicate. Vulkan144cases/12tiles
PASS; executed active-reflection-bypass mutant FAILS as required. Main diagnostic
tools remain main-only/not portable clean-checkout tools. Codex Newton3rd
01a1244f-5b40-7eb2-865a-d1cb9e66b21b source review/5tests completed, closed.
Coordinator refactored loader duplication into shared test helper;861full tests
PASS/build/assembly PASS. No current live workers; do not restart completed jobs.
Actual SAME IAB17 fixed QA app4ed->app53a182a7a3/characterc130c3edeb,120samples,
GPU16.32/16.78->12.85/13.04ms median/p95; compose3.54->0.13ms; errors[], no truncation.
Output1280x720/render640x360/Pro1/DOFoff/FG0/GPUrefit1.54000sampled rear-suit/floor
RGB exact, not full framebuffer/front-visor/shadow silhouette. Main evidence
.air-agents/evidence/glossy-compose-gate-browser-20261010/ and selected/negative
GPU fixtures. Preserve IAB17, handoff marked; localhost4187 server still live.
Next normal grouped-pass and direct-stage profile with same scene/settings,
then realistic quality-preserving dominant-pass fix. Direct~5.64/specular2.75/
glass2.26ms. Target10ms, M4/native/lake/Earth/orbit/storm/all-eye gates OPEN.
Do not repeat rejected glossy expand-store hypothesis or declare full goal done.

## Glossy Hypothesis Rejected; Stage Profile Started (2026-10-10, Latest)

Previous goal turn PROGRESS (game refit A/B); current PROGRESS (executed/rejected
owned-store hypothesis, added bounded stage profiler). Full goal ACTIVE, gates
unchanged; no public deploy/native restart. Scoped tree remains authoritative:
C:/Users/f-sai/.codex/worktrees/character-public-fix/gl. Read
docs/glossy-owned-store-2026-10-10.md. Selective glossy expand stores passed actual
Vulkan144cases/12tiles and executed stale-sample mutant FAIL as required. Cursor
4ab63170 source review completed71.732s/exit0/no changes. Not a benchmark review.
Actual SAME IAB17 fixed QA app15354c6015: GPU16.25ms but glossy4.52ms unchanged
from baseline16.32/4.52. Errors[]/back-view image consistent. NO speedup claim;
experimental shader and tests REMOVED via patch. Raw main evidence glossy-owned-
store-20261010*.json/.log and glossy-owned-store-browser-20261010/*.txt/.png;
archived candidate patch in scoped .air-agents/. Diagnostic fixture tools remain
main-only, not portable clean-checkout tools yet. Do not repeat this hypothesis.
New candidate rhi/webgpu-glass-transport.js opt-in gpuStagePerf=glossy requires
framePerf=1&gpuPassPerf=1; splits only selected group into stage-labelled passes,
preserving all tile dispatches/bindings/depth/order, default path unchanged.
8 timing tests and full scoped856 PASS/build PASS. Actual stage game executed.
IAB17 SAME tab now app4ed32c025c + characterc130c3edeb, URL local4187 fixed QA
with characterGpuRefit=1&gpuStagePerf=glossy. Actual scene4139/rolling120/errors[],
no timing truncation. GPU16.32ms; glossy prepare0.39/expand0.20/light0.26/compose3.60.
stages.* raw archive same browser folder;54000sampled rear-suit/floor RGB exact
versus baseline (not full frame/all eyes). Preserve IAB17, handoff marked.
Next optimize compose pre-load applyReflection guard, keeping original active
reflection shader math. Native glossy fixture compose is handwritten: transplant
actual selected entry before testing new compose. No code change for it yet.
Do NOT reload on observation timeout. Workers terminal; no live workers.
No100Hz/M4/all-scene/shadow/front-visor/native parity acceptance yet.

## Game GPU Refit Integration Candidate (2026-10-10, Latest)

Previous turn PROGRESS (actual JS GPU/checkpoint); this turn PROGRESS (game wiring,
actual ordinary/full-optics QA variants, scene packing/target tests and ownership
invalidation). Full goal ACTIVE; original scope unchanged. Public c0b3934 unchanged.
Read docs/character-gpu-game-integration.md. Work on THIS scoped worktree, not main
RHI (main has unrelated owned-water WIP). Main mirrors only shared character helper/
refit owner/tests/docs/skills, not the candidate host integration yet.
Opt-in characterGpuRefit=1; framePerf=1 creates checked same-device A/B control.
Actual app32 ordinary Lab CPU6.5-6.7/GPU5.3-5.7/refit0.33ms, not controlled A/B.
Actual app1808 full-optics fixed Lab: render640x360, CPU6.40/GPU16.29/refit0.66ms,
errors[]. Main evidence .air-agents/evidence/character-game-refit-20261010/.
GPU budget10ms NOT reached.22 affected host tests/build/assembly PASS.
Continuation: previous last conversational turn NO PROGRESS; this continuation
PROGRESS. IAB16 was confirmed absent; new IAB17 reached actual gameplay with
local4187/?qa=lab-front&framePerf=1&gpuPassPerf=1&characterGpuRefit=1, appfdc272d552
and characterc130c3edeb. SAME-device GPU/CPU/GPU A/B complete,120 fresh samples
each/scene2133,3619,4774; CPU6.40/9.70/6.30ms, GPU16.32/15.79/16.32ms. Errors[].
Opaque authored back images consistent; overhead shadow weak, not full silhouette
acceptance. Main archive ab-* in evidence folder above. Checkbox restoredGPU1.
Checkpoint ded0f66baebcb73cdd8b1b7d6dfa569999b41e47 pushed, not public/default.
New source-only retirement fix keeps borrowed resources after either owner fence
rejects and permits explicit retry. Two executed method regressions PASS; entire
scoped host suite854 PASS. Latest served appb5cf254c25 differs only in retirement;
loaded appfdc must not be presented as runtime validation of that teardown fix.
Server live exec38378 at4187. Previous4186 QA server58956 remains.
Cursor b6d975f7 TIMED_OUT181.394s/no result/no changes; no retry. Codex Lorentz
completed packing test/bounded source review, closed. Failure injection/all-eye/
movement/lake/Earth/orbit/native/M4 remain OPEN. Next: preserve IAB17, investigate
dominant real optical groups (direct5.64/glossy4.52/specular2.75/glass2.23ms) with
matched images before optimization. CPU headroom is proven locally; GPU speedup
and100Hz not. Keep frame-generation off; do not reuse stale refit row in CPU arm.

## Refit RHI Executed In Browser (2026-10-10, Latest)

PROGRESS, full goal ACTIVE. Read docs/character-refit-rhi-admission.md.
Actual28 browser JS full mesh refits plus UV-corruption negative control PASS;
exact authored fixture/source hashes, UV/topology/padding, strict triangle/child
containment and complete inactive plan-swap regions verified. No console/GPU errors.
Native scalar admission seven cases/backend Vulkan/DX12 PASS. Main36 host tests;
this scoped tree19 affected tests, build, assembly and feature-off probe check PASS.
Cursor fe0318cb timed out; source salvaged, no retry. Codex Sagan/Chandrasekhar
reviewers closed, concrete findings repaired. Public c0b3934 unchanged.
Candidate NOT game-enabled; no FPS/native-game/M4/visual acceptance claimed.
Reuse IAB16 now local4186 full-mesh QA; ordinary local4185 remains available.
Next: game pose/scene packing/admission integration, then measured ordinary scenes.

## Full-Mesh GPU Refit Executed (2026-10-10, Latest)

This continuation PROGRESS; previous conversational turn NO PROGRESS was
revalidated before implementation. Full goal stays ACTIVE/original gates intact.
Public remains c0b3934; no new deployment/FPS cure/native restart this turn.
SAME IAB16 local4185/app99e447e603 ordinary Lab fully warm/errors[], marked
handoff: GPU14.88/p9515.34 CPU10.00/p9510.80 BVH4.60/p954.90ms. Not M4.

Shared full-mesh GPU refit ACTUALLY EXECUTED on Vulkan RTX3060Ti driver617.14:
94800tri/65691vert/189599nodes/17levels real idle/run/jump/repeated idle plus
rotated local-frame run, and small129tri UV/overflow/recovery fixture.36 successful
chains, output topology seeded ONCE per base0/192, repeated updates, preserved
whole prefix/tail, exact UV bits incl tiled/negative/-0, conservative actual GPU
triangle/child bounds. Max reference delta identity1.4551915e-11, rotated
3.0517578e-5; tolerance fixture-only, not general/raster equivalence proof.
Five EXECUTED mutants rejected: UV corruption/clamp/sign loss, missing reset,
missing reduction. Latest hashed logs/report:
.air-agents/evidence/character-refit-execution-v2-20261010/report.json.
Reproduce tools/validate-character-refit.mjs after building standalone
native/src/bin/character-refit-probe.rs --no-default-features (GPU diagnostic,
NOT default-Jolt/game parity). Read docs/character-shadow-gpu-refit.md.

Cursor GPUplanfc0b1263 completed130.666s. Execution-probe499df1c9 terminal
TIMED_OUT241.266s, no final/one allowed file/no violations. Coordinator salvaged,
reviewed/fixed source, built and ran; no paid retry. Codex Halley3rd CLOSED;
private mesh provenance/plan copies/address/finite dispatch admission helpers
addressed five findings. Codex Poincare3rd CLOSED; three fixture/evidence gaps
fixed and rerun GPU. No live workers remain. Host tests and native build pass.

NEXT: production WebGPU/RHI update before every ray consumer, owned/fenced
per-frame status/output and no stale-pose admission; matching raster transform,
native adaptation, full visual shadows/all eyes/history and CPU/GPU/M4 budget.
Candidate is NOT in index/RHI/game. Do not mark goal complete or replace mesh
with capsules. Keep generated GPU archives out of release assets.

## Historical Handoffs (Superseded By Latest Above)

Updated 2026-10-01. Full engine goal remains active; acceptance gates are in the
first section of platform-parity-goal.md. Read this short handoff and actual
job state before reading historical logs.

- Cost policy: one Cursor executor, main Codex coordinates/integrates/accepts.
  No Codex subagents by default. Target3-4x lower Codex usage is unmeasured.
- MCP air_cursor registered in the local Codex account. Current sessions may
  use CLI fallback until MCP reload. Workflow: agent-workflow.md.
- Cursor login and remote model listing verified. Account default is Auto.
- Completed review upscaler-review-authenticated-20261001-35933c5a:
  exit0,80.05sec, no edits; no source presentation bug found, one stale test.
- Edit task color-contract-fix-20261001-b8cf1a86 completed in35.459sec, exit0,
  changed only the allowed test file. Coordinator reviewed the patch, checked
  the primary file's SHA256 against the snapshot and integrated it.
- Final JS suite passed28 tests after integration; bridge handshake/scope checks
  and the worker's targeted test passed.
- Controls job player-controls-20261001-af08851d completed452sec with no scope
  violations. Main integrated intent-first facing in actual engine/player.js
  and native player.rs, not the worker's unused helper/wrapper workaround.
  Production JS facing/locomotion tests2 passed; native player tests3 passed.
  Worker model-axis change withheld: negating only one axis mirrors the mesh.
- Character job character-parity-20261001-ef6465e1 completed437sec; scope clean.
  Reviewed/hash-checked/integrated proper-rotation basis, ray-matched browser
  projection and authored dark albedo preservation. Targeted JS tests6 passed.
  Vulkan character-screen-probe passed; full-app visual acceptance still pending.
- Jolt job jolt-runtime-20261001-4a5fbf48 is the next executor; inspect live state.
- Confirmed Jolt adapter is a stub and loader passes an uninitialized module.
  Jolt UI default does not prove simulation. Actual integration remains needed.
- Shared post camera motion fix removes global frame-generation blur override.
  Vulkan motion-blur-probe passed both Y conventions: near10.8px, far0.011px,
  sky0px for translation, rotation equal at near/far. Object motion still unmet.
- User authorized commit/push of verified working milestones, not broken WIP.
- Next: deploy the native
  upscaler change and verify the toggle and resize in the existing app.
- The open native release predates the upscaler change. Restart is authorized.
- Important remaining engine gates: matched scene/settings visual parity,
  DOF Smooth sparse artifacts, compare/stereo/frame-generation controls,
  character reflections/direct headlamp lighting, measured frame costs.
- MetalFX/Metal and PlayStation runtime claims require their actual platforms.
- Account-wide Codex weekly baseline:68% used, reset epoch1791050560. This
  snapshot does not isolate task spend or prove any reduction.
