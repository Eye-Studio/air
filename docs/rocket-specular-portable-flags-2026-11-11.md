# Portable Specular Flag Bindings

Research candidate, default OFF. This addresses the actual device-limit failure
in [external flags v1](rocket-specular-external-flags-2026-11-11.md), not the
unexplained ordinary browser Rocket/Earth3FPS report.
Isolated host commit `946b5a826` on `codex/specular-local-shadow-queries`.

## Implementation

The shared `ray-specular-shadow-batch-builder.js` removes group0/binding17
(`waterSurface`) from Query and Local Lighting only. Both dry stages had exactly
one reference: the declaration. Removal requires its exact canonical declaration
and rejects ANY remaining identifier use, including unreachable functions. A
future water dependency therefore fails closed instead of silently losing data.
The resource contract exposes frozen `excludedSceneBindings:[17]`; manifest and
capture marker is `external-f32-v2/384+180/scene-no-water`.

Isolated `rhi/webgpu-pro-pipelines.js` creates a reduced scene layout for those
two stages, counting six scene buffers+records+flags=8. It checks the ENABLED
device limit before layout creation; no adapter-limit escalation. Four other
Specular stages keep canonical WGSL, layouts and cached pipeline identities.

Scene groups are mapped within each Pro owner through a WeakMap, preserving the
exact view-uniform and relief-buffer resources. The reduced group is created
lazily once per original scene group, shared by Query/Local, never across eyes
or foreign owners. It borrows resources, not new buffers/textures. Generic tiled
transport accepts an optional scene-group resolver and rebinds scene/effects
when the resolved scene changes; default transports retain their original path.

Records remain384B; flags remain a separate45f32/record180B arena. Query ordering,
dynamic depth, disabled demand, eligibility/NaN predicates and analytic
absent-character bypass are unchanged. No public scene or native backend is
activated by this candidate.

## Verification

25focused tests PASS/0skip, including Naga for24modules across world/relief and
line/no-line variants. Tests verify actual descriptor storage count8, rejection
at7 before mutation, four canonical pipeline object identities, scene ownership,
eye/relief identity, stage-only omission, water dependency drift and cleanup.
Log: `.air-agents/specular-portable-focused-20261111.log`.

Actual RTX3060Ti/D3D12 owner10672 terminal0/no deadline,458.0870317s. The device
really enabled8 storage buffers; adapter capability16 was not requested. Six
retained ABBAAB cohorts provide84measured samples per role/state. All60raw frames
match the independent canonical capture and their PNGs exactly. All ten median
AND P95 ratios pass <=1.05; worst median+1.98%, worstP95+2.46%. No GPU errors or
texture warnings. This is no-regression acceptance, NOT an overall speedup.

| State | Reference Median ms | Candidate Median ms | P95 Ratio |
| --- | --- | --- | --- |
|8 lines, hard, headlamp25|72.810496|74.186752|1.023560|
|Idle|8.912896|8.847360|0.954545|
|4 lines, hard, headlamp25|43.712512|44.236800|0.995739|
|8 lines, analytic3, headlamp25|16.908288|17.039360|1.010949|
|4 lines, sampled2, headlamp0|122.814464|123.666432|1.004688|
|4 lines, analytic2.75, headlamp0|9.895936|9.830400|0.993976|

One physical device/two QA owners,16pipeline cache entries/13hits/pending0.
All196tracked resources destroyed,0live; logical peak1062067072B is NOT VRAM.
Existing user tabs untouched. The horizon and active-light images were inspected
visually; the ground-only view intentionally points straight down, not an image
of a populated launch scene. None is an ordinary browser UI/streaming capture.

`portable-v7` in the pinned-parent CAS retains original sources, raw GPU timings,
images, limits and cleanup. `portable-comparison.json` is independently
recomputed by capture tests, which reject enabled9 or wrong exclusion/ABI tags.
Old v1 failure and inline576B results cannot qualify this new layout. Full
isolated suite3666total/3586PASS/80environment skips/0FAIL,54.985876s. Root capture
tests7PASS. No frontend/native build or deployment was performed.
Broader root focused suite55PASS/0skip/0fail. A separate Codex validator reviewed
the six-file host/builder diff and found no actionable issue; this was source
review only, not a second GPU run or independent authentication of supplied
timings. Compressed check logs/hashes are in `portable-checks.json` beside CAS.

## Remaining Gates

Frozen offscreen GPU timing is not ordinary browser FPS, live world streaming,
native/mobile/XR parity or shader cold-cache CPU cost. Character-present and
positive occlusion/query-lane witnesses remain required before broader
promotion. No unchanged reruns to obtain passing tails; no production promotion
from source/Naga success alone.
