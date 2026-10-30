# Point Core Short Circuit Candidate

Private tools-only candidate, NOT accepted or deployed. Actual traversal
attribution is in specular-traversal-diagnostics-2026-10-30.md.
Source scope: isolated branch codex/specular-field-cost-20261030, not a
production/main shader modification.

`tools/candidates/point-core-short-circuit.mjs` derives only SpecularExpand's
canonical globalReliefField. Actor point sampling occurs once. Exact weight1
in admitted v3/v4 packets returns radial altitude minus point height, avoiding
unused parent/lat-lon work. A weight1 actor sample is inside its footprint;
the v4 camera additive mask is therefore zero. Blend/outside/v1/v2 retain the
original expressions, all other graph files and the manifest/ABI stay identical.
No sample, root budget, geometric bound, tolerance or quality option changes.

Six CPU/source tests pass, including actual Naga. They cover protected camera
overlap, seams, query counts and drift. They also expose signed-zero and modeled
f32 mix-endpoint cancellation differences: mathematical support does NOT prove
universal GPU bit equality. Actual GPU field/root/image and cost gates remain.
Combined private source suite:2478PASS/0FAIL/1skip,2479total,59.402s with Naga.

The reusable loopback comparison host displays selected AND last-assembled
arms, enforces the allowed stage-change set/manifest identity, preserves fixed
QA before a real scene restart, and allows arm changes only in the menu. Four
host tests pass. Hashed staged modules prevent importing stale candidate code.

Reproduce: node tools/stage-transport-comparison-qa.mjs point-core with the
existing served dist directory. Open /ground/transport-comparison-runtime.html?
qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuStagePerf=specular&gpuBurst=1&gpuBurstStart=manual&arm=candidate.
Wait required-ready; save each frozen240frame report/settings/image/errors.
Use the menu to select reference then candidate again; confirm actual assembled
arm, fixed view and the same device with increasing lease ids before comparing.

No performance result exists yet. One initial candidate run is currently
compiling; do not restart it or launch another server/window. Current public
runtime remains bc7877c9. The full platform/terrain/performance goal stays open.
