# Lossless Shader Performance Release Candidate

## Boundary
Public HTTPS freshly checked: cleanc0b393470ed6d4ccee42e91ca236d5899d9f07c7,
built2026-10-10T02:57:57.093Z, appb441437fce/character6a82b09488.
Candidate managed worktree C:/Users/f-sai/.codex/worktrees/perf-web-release/gl,
branch codex/perf-web-release-20261010, based on that exact public revision.
Only production changes: shaders/webgpu/ray-character.js any-hit, direct and
glossy transport-builder compose gates. Three source tests plus shared loader
and any-hit exporter/oracle/fixture tests travel with them. No GPU character
refit/RHI/admission/native additions, scene/asset/physics/package changes.
git diff of engine/env/rhi/index.html/physics_wasm/packages/assets against base
is empty. Production shaders match the previously GPU/image-tested feature
branch source. This is not shipment of the entire experimental feature branch.

## Checks And Runtime
Fresh npm ci in release worktree PASS.836full tests/11-pass assembly/build PASS.
Local app895eedb531/character6a82b09488. Build is dirty/base provenance, NOT a
published revision. wasm-pack unavailable in PATH; reused local pkg from scoped
branch after verifying physics_wasm source diff against public base is empty.
WASM SHA432362375482d81723169af3d5b1a39942506d3148b8f133a4a1c5d014cd1275,
loader SHA7e0f3121f78e336ff686f3f37df2ad46fab54ccef5fe98185dca6e365c386ebf.
No claim of fresh local WASM compilation. Docker release normally rebuilds it.
No native app restart. Main HEAD/index untouched; no unrelated WIP selected.

Any-hit exporter now uses immutable archived original WGSL with normalized-LF
SHAe31defd04e0f18a302ab0822ed8e0752359390aee50f9a1513909444b4417382.
No shallow/history Git dependency. Source archive test with only4dependencies
passes and retains actual GPU-tested shader SHA7a24f53ede20266be521c0bc3e13b27fcab5e184883ad9533dbb87e65e3ba3ed.
This is portability/byte identity, not another GPU execution/native parity.

Before switching to release preview, SAME IAB17 atlocalhost4187 tested feature
branch CPU refit/normal grouped passes with NO characterGpuRefit/gpuStagePerf.
Actual warm7035frames/120samples CPU9.70/p9510.60, packet4.90/BVH4.60,
GPU11.53/p9511.93ms. No GPU refit/admission rows, no errors. QA640x360internal/
1280x720output, fixed lab-front actually authored BACK. Diagnostic only, not
100Hz/M4/ordinary all-scenes. Main evidence perf-release-20261010/scoped-cpu.txt/png.

Existing IAB17 now atlocalhost4188 candidate preview SAME fixedQA/normalCPU.
Server session54239. Gameplay/image/console/frame-time verification pending.
Do not recreate/reload while reflection pipelines warm; last observed88s.
Cursor release-perf-boundary-20261010-v1-2c5fef27 timed out151.09s/no final
result/no changes, NOT a passed independent review. No paid retry/live worker.

Independent Codex Hilbert review01a1248a-3c0c-77c0-b31a-437b58f3c331 completed:
no actionable source finding in the three shader deltas/transitive release inputs.
18focused tests and11assembly checks PASS; no GPU/image execution by reviewer.
Coverage limits: host compose predicates/source shape are not WGSL numerical
equivalence; synthetic any-hit fixtures do not exercise the production shadow
wrapper. Actual ordinary scene/tiled reuse acceptance remains required.
Feature checkpoint80ab223a99c05288d6e67faff7dd72372ead3b6c is pushed/remote matched.
Previous IAB17 no longer exists (inventory verified); replacement IAB18 uses
the same4188 server54239, not a duplicate live scene. Cold warmup remains live.

Candidate checkpoint6a88b617bc546c4393a5c52dde38b7ffe85ca0e6 committed/pushed;
remote SHA matched. Source audit now clean/no ignored distributable assets or
unpublished HTML entries. Rebuilt clean manifest dirty=false, app1e3a15c4a0/
character6a82b09488 at2026-10-10T06:44:52.795Z. Reused WASM caveat unchanged.
IAB18 preview remained on already loaded dirty-buildapp895eedb531 through
warmup; no claim the clean bundle was loaded before subsequent navigation.
Actual preview warm4850+frames GPU11.53/p9511.93, CPU9.60/p9510.40ms,
120rolling samples/errors[]. direct4.59-4.85/glass2.29/specular2.75/glossy1.05ms.
Opaque outward BACK image; not visor/front/full shadow/all-scene acceptance.
Saved main .air-agents/evidence/perf-release-20261010/release-qa.png/txt.
Entered ordinary Lab via actual menu, NO qa flag, on the clean-built server;
ordinary runtime gates pending. Public not published; full goal unchanged.

## Ordinary Lab On Clean Candidate
SAME IAB18 loaded app1e3a15c4a0/character6a82b09488, verified DOM URLs. Actual
menu selection, no QA, default CPU refit/grouped profiler. Set camera FOV55
via visible settings (initial120); third-person enabled, mono, aperture15%,
autofocus/handheld on. Shadows analytic/reflections/smart/reflected shadows ON.
All glass/specular/glossy/indirect/atmosphere groups ready by09:53 local.
Front chest/visor/shoulder/belt, above crown/shoulders and below rim/underside
visually outward/opaque, errors[]. Main evidence release-lab-{front,above,below}-
full.png and front/below-full.txt under perf-release-20261010; core captures
are explicitly earlier incomplete-reflection observations, not full acceptance.
Front rolling120 GPU9.40/p959.77 CPU10.10/p9511.10ms; viewpoints then change
GPU to10.49 above and7.96 below. Not matched causal A/B or M4/100Hz proof.
Clean836full tests rerun PASS, .air-agents/release-clean-tests-20261010.txt.
Entered ordinary Lake through actual menu on SAME IAB18/4188, boot3/24,
DEM active/awaiting-first-Jolt-step/waits0. Lake/runtime/public gates still open.

## Ordinary Lake On Clean Candidate
SAME IAB18/app1e3a15c4a0/character6a82b09488, actual menu, no QA flags.
Jolt geographic-terrain-mesh active/waits0. FOV55 set via visible settings;
mono/third-person/autofocus/handheld, Pro/shadows/reflections enabled.
All transport groups ready by10:00:59local. Front/above/below full captures
show outward opaque anatomy/errors[]; not underwater/movement/stereo acceptance.
Evidence main perf-release-20261010/release-lake-{front,above,below}-full.png,
front/below-full.txt. Lower view GPU7.86/p958.13/CPU9.80ms; steady front GPU
13.43/p9513.89/CPU9.80/p9510.30, present14.30/p9515.30ms/120rolling samples.
Front direct5.96/glass2.26/specular2.42/glossy0.98ms. These are different views,
not causal A/B or M4/100Hz proof. Default lake horizon noise/banding remains;
no claim of realistic water/real wave breaking/spray/underwater acceptance.
Current IAB18 remains ordinary full Lake/front on4188, marked handoff.
Next release gate: Docker/public HTTPS provenance and actual public startup;
do not publish whole experimental branch. Full performance/quality goal open.

## Release Gates
Candidate gameplay/console/image, ordinary Lab/Lake, clean final provenance,
Docker/public HTTPS manifest/bundle bytes and public browser startup remain open.
DO NOT publish the dirty preview or claim public delivery before these checks.
Full goal M4/native/100Hz/water/storm/audio/geo/architecture gates unchanged.
