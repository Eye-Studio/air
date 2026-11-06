# Fixed Authored Orbit GPU Replay

## Shared Production Inputs

`pro_frame::orbit_fixed_frame_gpu_tests::native_orbit_fixed_frame_gpu` is an
explicitly ignored native-jolt GPU check, not a new game scene or renderer.
It constructs the real authored Orbit scene, GamePlayer/Jolt snapshot and the
production follow-player camera, then holds them fixed at time12.5 and640x400.
It is an authored fixture, NOT a capture of a particular running window frame.

`FrameState::apply_scene_settings` now owns the original renderer packing body;
`GpuRenderer::apply_settings` delegates and retains render-size ownership. Exact
body comparison against the preceding commit passed (whitespace normalized).
Custom Lab/Orbit settings and non-default body-radius CPU tests cover ordering
and clearing across scene switches. There is no second QA settings formula.

The fixture loads actual world/astronaut textures at the ordinary4096px cap,
embedded global relief, real cooked astronaut pose and its refitted shadow BVH.
It uses the production WorldDryRelief ProFrameGraph with all default demanded
Reflections ready and normal character composition. No glass/atmosphere/character
substitutes. Post/presentation/UI and ongoing physics integration are outside
the measured graph; the real physics owner is used only to obtain frozen state.

## Per-Dispatch Completion And Identity

Each checked draw poisons all four primary G-buffers and the output scene with
NaNs before encoding. All five readbacks must be finite; each primary and scene
payload must match its first result byte-for-byte throughout4warmup+16measured
draws. The final primary material must contain actual ring pixels over at least
25% of the image; actual count249639/256000. Readback/hash cost is outside the
two encoder timestamps bracketing the entire production graph.

Uniform packet, character uniform, BVH, source and payload SHA identities are
printed. Scene HDR references for future SAME-backend candidate comparisons:

- Vulkan: `819758ae91054619f99ffaef773f2140f3ec619cf74816b4c4c6a2a5210eae9d`.
- DX12: `4df19094358185a207f6a9e9746adbe9410a787e9c3819c499b533092ca8e7b9`.

Different backend hashes are NOT a cross-backend image-parity proof or failure;
no cross-backend tolerance/image oracle was run. Fixed input identities agree,
but primary normal/distance bytes differ. Future candidate acceptance must
compare against the retained baseline, not merely its own repeated output.

## Timing Discipline And Actual Evidence

Initial CPU readback/hash validation left long gaps between GPU draws and
produced large timing swings despite identical output. Downclocking is a
hypothesis consistent with that behavior, not a measured hardware-counter fact.
The fixture now submits16continuous untimed production draws before each timed
sample, waits, then re-poisons the outputs before the measured draw. These
reheat draws are not claimed as individually readback-validated timed samples.
No driver/power/security policy was changed.

Actual RTX3060Ti Vulkan621.14, final replay:

-16timed samples, median18.531328ms, range18.471936..19.207168ms.
-All20checked primary+scene outputs finite and byte-identical within the run.
-GPU test18.40s total including CPU checks/loading/pipelines/reheat, not FPS.

Actual DX12 driver32.0.16.2114 / ordinary DXC policy: same correctness checks
PASS50.16s. Its median16.133632ms is retained in raw data but is NOT a clean cost
baseline: the full CPU unit suite briefly overlapped that run. Do not compare
backend medians or advertise a speedup from these separate runs.

Raw final logs: `docs/evidence/native-orbit-fixed-frame-20261106/`. Vulkan optional
validation-layer and DX12 indirect-first-instance capability warnings remain
visible. No GPU error-scope failure; all owned GPU test processes exited.

Full native library209PASS/29ignored/0FAIL18.72s; native-jolt all-targets check
PASS3.15s; targeted Node reflection-demand/medium/profile tests8PASS. No full
Node suite, web build, browser or new ordinary-window check in this checkpoint.
No WGSL/default rendering algorithm changed, no browser deployment needed.

## Next Decision

Use this real fixed workload for one bounded exact storage-access candidate:
avoid whole `GlassStagePixel` function-local copies in dry Expand/Lighting where
indexed storage reads suffice. No new math, bindings, LOD or optical policy.
This is only a source hypothesis; no optimization has been implemented/accepted.
Require identical retained HDR/G-buffer/input identity and whole-graph A/B/A;
reject noise or regressions instead of promoting from module size alone.
World detail, browser Earth FPS, cold compilation and the full project goal
remain open. Do not repeatedly rebuild this fixture unchanged as progress.
