# Current Native Earth And Lab Attribution

## Actual Run

Source 1c8e6a5fd (full revision and LF-normalized source hashes in the receipt).
Built current `gl-native` with native Jolt through `run-native.ps1 -BuildOnly`,
offline, in 34.01 seconds. This is the dev profile with package opt-level 2,
not an optimized release build. No engine code, shader or quality was changed.

Launched one owned normal 1280x800 window, PID 6728, Vulkan RTX 3060 Ti,
Bgra8Unorm surface, internal 640x400. Process-local options:
`AIR_FRAME_PROFILE=1`, `WGPU_BACKEND=vulkan`, `AIR_RESOURCE_ROOT` this checkout.
Actual startup reported `frame-profile enabled=true`. No Nsight, hardware
counter-access setting, driver, security or other user application change.

Earth and Lab were selected through the actual menu, in that order, in the
same process. Each retained its authored settings and initial astronaut camera;
no gameplay movement or video-setting modification. Fully-ready images were
inspected using Computer Use. Earth showed the astronaut outside the house
beside the foreground sphere, not the previously rejected dark-house view.
Lab showed astronaut, lamps, reflected spheres and ground shadows. No exported
PNG is claimed. Settings was inspected only AFTER the Earth analysis interval.

Base readiness alone was not accepted. Earth base WorldDry/Astronaut was ready
at 22:46:28Z, optional Reflections at 22:46:40Z; Lab base at 22:48:43Z and
Reflections at 22:48:45Z. All displayed expected shader rows were ready.
Analysis starts later and uses only stable revision 1, warming=false,
reflections=true, solver=Ray labels. Unchanged defaults keep DOF off, no Path
indirect, temporal blend and motion blur zero; Lab disables Sun/atmosphere and
uses its own exposure/ambient policy. See pinned settings.rs for the full values.

## Measurements

Receipt and full compressed original log:
`docs/evidence/native-earth-profile-20261106/acceptance.json`, `stderr.log.gz`.
Earth interval 22:46:45Z..22:47:45Z: 41 CPU and 41 GPU windows.
Lab interval 22:48:50Z..22:49:15Z: 19 CPU and 19 GPU windows.
Every window contains 120 samples. Table entries are the **median of window
medians**, not pooled-sample medians or total-frame measurements.

| Owner group | Earth ms | Lab ms |
| --- | ---: | ---: |
| CPU character preparation | 5.980 | 5.947 |
| CPU encode | 5.238 | 3.999 |
| GPU Trace | 0.226 | 0.119 |
| GPU Direct | 2.733 | 2.495 |
| GPU Glass | 0.341 | 0.001 |
| GPU Specular | 1.300 | 1.913 |
| GPU atmosphere/rigid owner interval | 0.658 | 0.024 |
| GPU character composition | 0.102 | 0.111 |
| GPU post/blit/history | 0.082 | 0.082 |

Tiny inactive-group values are timestamp overhead, not executed Glass/GI
shader costs. Do not add these medians or infer FPS. HUD observations (~76 Earth,
~85 Lab) were incidental snapshots, not a controlled benchmark. Balls and Jolt
continued simulating; this is neither a fixed-pose image comparison nor an A/B
optimization. UI was closed throughout both retained intervals.

No matched engine panic, validation, compile, map-failure or device-lost error
in the retained log. Vulkan unrecognized-present-mode warnings are present;
the log is not represented as entirely warning-free. Original log SHA and
exact executable SHA are in the receipt. Owned application exited after QA;
no extra terminal/GPU worker remains from this run.

## Interpretation And Limits

Current native Earth does NOT reproduce the earlier browser ~25ms Specular
owner cost. It has a different planetary source/capability set; missing global
relief and photo-owner parity is already tracked in
`docs/native-planet-data-gap-2026-10-28.md`. These results cannot exonerate
browser terrain transport, prove browser performance, or justify disabling
native features to obtain parity. Nor do they prove native image quality.
Current source was rechecked: `pipelines.rs` production scene bindings end at
17 (water), without browser global-relief binding 18. `assemble-shaders.mjs`
also emits a separate global-relief trace validation module; generating that
module is not evidence of its installation in the ordinary native frame graph.

The measured native CPU path still spends about 6ms preparing the character;
this is an actual current bottleneck lead, not admission of the previously
rejected research GPU skinning/refit defaults. Do not rerun those closed trials
or claim their acceptance from this profile. A new implementation must have
exact deformation/shadow/raster acceptance plus matched whole-frame evidence.

Independent bounded Codex inspection confirmed readiness requirements and
identified attribution boundaries: GPU atmosphere includes rigid/plume work,
CPU acquire includes rigid preparation, character includes copies/preliminary
Output/raster, and post includes tiles/blit/history. Both scenes here use the
astronaut, not Rocket, so the extra rigid work was absent. Profiler labels omit
camera and most settings: do not combine arbitrary views under one label.
Worker closed; no paid Cursor retry. No source change or new web deployment.

Full goal remains active. Browser Earth frame cost/NVIDIA cold compilation,
native world-data parity, mobile/VR/water and other acceptance gates remain open.
