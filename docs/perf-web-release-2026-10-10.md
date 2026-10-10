# Lossless Shader Performance Release Candidate

Delivered artifact and actual public runtime status supersede preparation
notes below: docs/performance-release-delivery-2026-10-10.md.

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

## Release Gates
Candidate gameplay/console/image, ordinary Lab/Lake, clean final provenance,
Docker/public HTTPS manifest/bundle bytes and public browser startup remain open.
DO NOT publish the dirty preview or claim public delivery before these checks.
Full goal M4/native/100Hz/water/storm/audio/geo/architecture gates unchanged.
