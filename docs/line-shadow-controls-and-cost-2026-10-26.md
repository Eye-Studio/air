# Line Shadow Controls And Continuous Visibility Cost

## Shipped Source Correction

`shaders/webgpu/ray-line-lights.js::lineLightIrradiance` previously entered its
analytic sphere/box/character visibility branch even with global shadows OFF.
Only the sampled helper checked `u.flags0.y`. The branch now requires both
pass-local `allowShadows > 0.5` and global `u.flags0.y >= 0.5`.

The same branch now evaluates sphere, then box, then actual character visibility,
skipping later queries only when the accumulated visibility is exactly zero.
No positive threshold, source-radiance change, extra sample, mesh proxy, blur or
shader pass was added. The source is shared by browser and native assembly.
This corrects feature disabling; it does NOT replace five character samples
with a continuous area-light solution or claim an overall FPS improvement.

## Verification

`native/src/gfx/character_line_gpu_tests.rs::character_line_integral_gpu` calls
the actual current irradiance function, extracted from its shared JS builder.
Thirteen control cases check RGB and exact geometry-query call counts: global
and local disable, zero/partial/full occlusion, hard/multi/analytic modes and
threshold boundaries. Geometry return values are controlled in this part of
the fixture; it is not a full-scene image oracle. Two independently compiled
mutations remove the global gate or the zero-visibility guards, and are detected.

The same explicit GPU gate executes the existing continuous interval prototype
on the real full posed astronaut BVH for idle/running/jumping.4096receiver points
are compared with1024weighted point rays each. Maximum errors respectively
0.001198709/0.001423806/0.0011043549; reverse integral dispatches are bit-identical.
This is a center-line integral, NOT a finite-radius cylinder area integral.
Poisoned output, finite/range checks, nonempty shadows and validation scopes
prevent accepting an empty or unwritten result. No whole-game timing is inferred.

Run with the configured native toolchain, `AIR_GPU_BACKEND=vulkan` or `dx12`:
`cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
--features native-jolt character_line_integral_gpu -- --ignored --nocapture`.
For DX12 set `WGPU_DX12_COMPILER=dxc` and put the existing Windows SDK DXC DLL
directory on this process's PATH. No system-wide setting is changed.

Actual RTX3060Ti Vulkan PASS2.23s, DX12 PASS3.07s, including the control mutations.
Full Node1491total/1476PASS/15skip/0fail; native93PASS/20ignored/0fail9.68s.
All-target CheckOnly PASS12.84s, BuildOnly PASS7.19s. Existing warnings remain.
Assembly validation passes. Browser production build/runtime was not rerun:
the user's existing4173 dist/server and flight tabs were deliberately preserved.

Actual new native DX12 window1280x800, PID31596: Lab base/optional reflections
ready, image checked, analytic shadows visibly disappear when the global
checkbox is OFF and return when ON. Error/validation/panic log search empty.
Returned to MENU. Replaced old22388 only after observing MENU, no extra windows.
Scrolling settings also changed FOV120->112; main.rs236 explicitly maps wheel
to FOV while settings are open. This separate UI/input behavior is not fixed here.

## Rejected Optimization And Next Constraint

A receiver-front-to-back BVH traversal candidate was tested before integration.
It retained all triangles, conservative coverage skipping and overflow fallback.
Its numerical coverage differed by at most3e-6, but Vulkan GPU medians regressed:

| Pose | Original / reverse ms | Ordered candidate ms |
| --- | --- | --- |
| idle |43.2254 /42.6380 |47.4493 |
| running |33.0748 /33.1899 |38.2499 |
| jumping |23.5032 /23.4866 |32.2374 |

The candidate and traversal stack were REMOVED. No production mode or paid retry
was added. The retained full-mesh gate measures the original integral only:
Vulkan roughly23..48ms, DX12 roughly33..59ms for4096points. Do not enable this
per shaded pixel/light, rerun the same rejected order, or enlarge scratch arrays
and call that a real-time fix. The original live five-sample silhouettes remain.
Next work needs a reusable visibility representation / substantially lower
candidate-union cost, with geometry/penumbra and frame-budget acceptance gates.

NVIDIA's [occlusion interval mapping](https://developer.nvidia.com/gpugems/gpugems/part-ii-lighting-and-shadows/chapter-13-generating-soft-shadows-using-occlusion)
is useful background on storing intervals for linear lights, but its described
offline/static-scene restrictions do not solve our animated astronaut as-is.
Do not substitute static baking or isotropic shadow-map blur for the requirement.

Cursor read-only job `line-character-interval-review-20261026-v1-a87d1eae`
completed158.44s/exit0/no edits/violations/retry. It independently confirmed the
five-sample call site and unwired continuous prototype; no worker GPU claim.
Coordinator ran actual measurements, rejected the regression and checked the
control fix in the real window. All full-goal water/world/Rocket/XR/platform
requirements remain active. A branch push is not a public-site deployment.
