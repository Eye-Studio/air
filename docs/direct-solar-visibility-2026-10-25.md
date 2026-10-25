# Direct Solar Visibility Stage

Later explicit water-free specialization:
`docs/direct-compact-scratch-2026-10-25.md`. Water/default retain the816B ABI
below; primaryWater=false now uses16B while retaining canonical stage math.

## Implementation

`shaders/webgpu/ray-lighting-stage-builder.js::splitSolarVisibility` derives
visibility from the canonical solar predicate, rather than introducing another
shadow approximation. Production Direct order in `ray-pass-manifest.js` is
prepare -> local lighting -> solar visibility -> solar color -> compose.
All stages retain depth1 and the existing per-pixel leaf loop. Readiness waits
for the complete family. Glass/Specular remain on their existing five stages.

`ray-direct-transport-builder.js` names the former leaf padding at byte140
`solarVisibility:f32`. Leaf stride160, color144, weight156 and pixel stride816
are unchanged. Visibility writes only that scalar. Solar color consumes it and
local leaf.color, then applies the original opaque-terminal Beer attenuation.
Emission, disabled/night sun, water/sky status and primary ring/sky guards are
preserved. No extra rays, samples, buffers or lower-quality shadow proxies.
Raw continuation generation remains three stages; native remains monolithic.

## Verification

`tests/direct-solar-visibility.test.mjs` covers ABI, immutable transformation,
production ordering, guarded scalar ownership, source dependency separation and
rejected schema/boundary drift. Full sequential suite with explicit Naga:
1240 tests,1239PASS/0FAIL/1SKIP. Assembly11 passes and web build PASS.
Two later GPU timer tests also pass; these do not alter the shader sources.

`tools/split-lighting-fixture.mjs` and `tests/split-lighting-gpu.html` execute
actual shade/leaf/entry code with deterministic external visibility inputs.
Direct12 cases/30RGB words exactly match the unsplit reference, max error0.
Both missing-visibility and missing-color negative controls are rejected.
Glass48/Specular12 cases also remain exact0. All other record words compare
bitwise, except the explicitly named new finite[0,1] visibility scalar.
This is not a full scene/shadow geometry equivalence test.

Ordinary trusted HTTPS4202 Rocket, same Chrome tab, app.96fe20de9b:
image inspected, base glass/specular/atmosphere ready, console errors[].
Observed compile times: prepare5.774s, local12.157s, visibility1.727s,
solar color10.854s, compose104ms. Prior c37 bundle ordinary startup also
recovered successfully: the earlier UI policy stop was not an app crash.
These are not controlled cold-cache/clock-matched A/B measurements.

After full base readiness,120 fresh grouped samples: GPU18.87ms median,
p9518.94ms, HUD about53FPS. Direct8.26ms, trace1.38ms, glass1.64ms,
specular3.21ms, atmosphere3.47ms. Free camera/character workload0; not a
third-person benchmark. Early core-only~100FPS is explicitly not acceptance.

## Diagnostic Capacity

Stage profiling overflowed the old96-pass query capacity. `rhi/webgpu.js`
now selects240 only for valid direct/glass/specular `gpuStagePerf` with both
`framePerf=1&gpuPassPerf=1`. Default remains96. Eight slots use3856 queries;
readback remains asynchronous and overflow still reports explicitly. This
allows the current mono Direct tile workload, not arbitrary resolution/stereo.
`tests/gpu-pass-timing.test.mjs` checks opt-in, clamp and200-pass capture.
Normal rendering is unchanged; instrumentation itself is not a speedup.

Actual stage-profile app.ae18b7007a, same tab/camera, canvas1689x1221:
all base pipelines ready, no truncation, image inspected, console errors[].
120 fresh samples: GPU19.40ms median/p9519.46ms; HUD about52FPS.
Direct prepare2.56ms, local0.66ms, visibility3.15ms, solar color1.31ms,
compose0.59ms. Glass1.64ms, specular3.54ms, atmosphere3.47ms. This mode
splits physical GPU passes for timing; not a matched ordinary-render speedup.
Observed visibility compilation1.436s, color9.499s, local11.973s on this run.

## Open Gates

Compiler phases still exceed the requested approximately one second. Full
quality100FPS, all scenes, character mode, M4/native parity and public delivery
remain open. Do not infer these from source size, Naga or numerical equality.
No native application was rerun for this milestone.

Codex Avicenna authored bounded independent Direct visibility tests; coordinator
reviewed/integrated and added negative controls. Worker closed, no live jobs or
paid retries. The broader goal remains active.
