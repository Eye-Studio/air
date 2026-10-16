# Single-Site Glossy Expansion

## Method

`ray-glossy-transport-builder.js::singleSiteGlossyExpand` rewrites the previous
indexed writer into one growing loop. Start with one center ray (weight1.4,
useApprox0). Only after its trace, compute center hit/emission, blur and the
final ray count. Subsequent iterations retain the original hash/disk offsets,
quality thresholds, weights0.85/0.8 and useApprox1. All samples call the same
`glossyExpandSample` site. No sample helper, optical quality, water geometry,
binding, stride, stage count or dispatch depth changes. Records stay5344B.
Inactive sample tails remain untouched. The unchanged value expansion remains
the independent policy oracle; it still has its original two call sites.

`tools/glossy-single-site-candidate.mjs` independently constructs the isolated
candidate from a prior indexed capture and rejects unexpected/duplicate shape.
New tests compare actual production output against that independent transform,
check call count, center-before-offset updates and fail-closed input drift.
Selected historical helper projection hashes remain unchanged: reconstruct
the old value writer ONLY for the known delta, then retain old byte oracles
for all unrelated code. This is not GPU semantic proof by itself.

## Actual Evidence

RTX3060Ti Vulkan617.42, captured actual selected production layouts:
- Prior two-site indexed pipeline20317.936ms.
- Single-site module55.224ms, pipeline6530.088ms; actual compile PASS.
- Original whole-record value pipeline previously exceeded60s watchdog.

Production selected WGSL is byte-identical to isolated tested module, SHA256
5a296ec5183bd7a90c1796cbb7ce25f534308a4f51f505e7c5daac0d62285a6e.
No controlled cold driver cache, browser/DX12/Metal or universal startup claim.
6.53s is progress, not proof that all shaders now compile within a second.

Primary controlled GPU policy fixture:144 cases pass original value/CPU color
oracles, retained sample order and NaN sample poison. Missing center write
negative fails numerically case4 NaN versus0.5196558, unchanged tolerance.
Actual generated production writer also passes144 cases. These fixtures use
controlled opaque-interface geometry, not selected real water interfaces or
whole-record/tail readback. Primary fixture tooling remains uncommitted native
WIP, excluded from scoped shared publication; do not claim the isolated branch
alone reproduces that private native fixture command.

All21 selected Pro modules NagaPASS;1125selectedtestsPASS/1skip/zero failure;
selectedwebbuildPASS. Default-Jolt native debug build14.32s. Primary affected
tests25PASS; bothroot dedicated5testsPASS. All sessions terminal/no live worker.
The browser build is from dirty25ab source, not a clean candidate revision.

Actual hidden native Orbit,640x360,120warmup/120measured: existing smoke gates
pass; GPU34.557952ms (p95 40.143872), Glossy3.136512ms, Glass26.461184ms,
Direct1.692672ms. Previous indexed repeat36.731904/3.452928ms. Entire scenePNG,
sceneHDR, postHDR and Direct records are BYTE-IDENTICAL to that previous run.
Other pass timing also changed, so this is not an isolated causal speedup or
normal gameplay FPS.10ms target still FAILS. Current measured native EXE
CE51A0E1230B3D0682DEEC405765BB34EC6DB47421F9150B7590B72515CF89BB.

Selected lab uses `env/browser/app.js` worldGeometry=false unless explicit
diagnostic full override. Capturing that local/opaque-primary graph and actually
compiling glossyExpand on Vulkan gives module54.471ms/pipeline1572.182ms,
SHA256e6a4f11fd8c4d77eb60c49b0aa336fe1d72ca273e627a2dcd91266c0cf3f9f65.
This is capability-specific pipeline proof, NOT a full lab startup timing.
Evidence `.air-agents/glossy-single-site-local-20261016/compile.log`.

Cursor0d25c5e7 read-only review timedout121.271s/no final result/no edits. No
approval inferred and no paid retry. Independent final source review and full
browser visual/performance acceptance remain OPEN.

Evidence roots: `.air-agents/glossy-single-site-candidate-20261016/`,
`glossy-single-site-production-20261016/`, `glossy-single-site-fixture-*20261016*`,
`glossy-single-site-production-fixture-20261016*`, `orbit-glossy-single-site-20261016/`,
and logs prefixed `glossy-single-site-{primary,selected,native}`.
No website deployment. The full goal,10ms frame budget and cross-platform,
water/world/character/audio acceptance gates remain unchanged.
