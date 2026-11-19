# Native Forest window smoke

On `b0a102d70314fabb715b129c057b8f79525c6333`, the Windows debug executable
built with `native-jolt` opened in a window on Vulkan / RTX 3060 Ti. Selecting
the Forest card in the ordinary scene menu rendered trunks, a fogged ground,
the astronaut, and its shadow. The HUD showed 712 Jolt steps and 86 FPS on one
stationary observation. This is not an average or a movement benchmark.

The loading UI still showed base work at 13 s. Recorded stage durations
included `directPrepare` 5.70 s, `atmosphere` 3.00 s, texture preparation
2.07 s, forest mesh 102.0 ms, and `localFog` 45.2 ms. These are observed
stage durations, not isolated driver compile times or a cold/warm comparison.

On the same revision, `cargo test --offline --manifest-path native/Cargo.toml
--features native-jolt --lib` returned 238 passed, 0 failed, 31 ignored.
`cargo build --offline --manifest-path native/Cargo.toml --features native-jolt
--bin gl-native` produced the executable. Reproduction requires the Windows
native toolchain and a resource root with the project `assets/` directory.

## Opt-in moving vs stationary frame profile (separate window)

Use a **new** `gl-native` process; do not attach profiling to an unrelated live
window. Leave the ordinary path alone: with `AIR_FRAME_PROFILE` unset, the
renderer allocates no timestamp resources and emits no profile logs.

Recreation (manual; no input injection or gameplay automation):

1. From the checkout that owns `assets/`, build `gl-native` with `native-jolt`
   as above (Windows toolchain).
2. Launch a **separate** windowed process with process-scoped env, for example:
   `AIR_FRAME_PROFILE=1`, `WGPU_BACKEND=vulkan`, `AIR_RESOURCE_ROOT` = this
   checkout, `RUST_LOG=info` (or equivalent) so `frame-profile` lines appear.
3. In the ordinary scene menu, select Forest. Wait until ray warmup finishes
   and the playable Forest view is up (loading/menu time must not be treated as
   frame intervals; the profiler clears its present clock off ready frames).
4. **Stationary path:** hold still (no WASD / mouse-look) for at least 120
   consecutive ready presents. Expect log cohorts tagged `motion=stationary`
   for existing GPU owner-group medians and CPU phase medians, plus
   `frame-profile interval … n=120 median-ms=… p95-ms=…` for host
   present-to-present intervals.
5. **Moving path:** walk a short Forest loop with WASD and gentle mouse-look
   (free camera) for another ≥120 ready presents without returning to the menu.
   Expect separate cohorts tagged `motion=moving` (label change resets the
   120-sample windows). Do not count time spent back in the menu or on the
   loading UI as intervals.

Bounded storage remains three async GPU readback slots and 120-sample CPU /
GPU / interval windows. Existing `frame-profile GPU` / `CPU` /
`glass-stages` log line shapes are preserved; interval lines are additive.
The first separate-window Vulkan run on RTX 3060 Ti recorded five consecutive
stationary 120-frame groups at 640x400 internal resolution, Ray mode, and
reflections enabled. Group medians were 12.16-12.80 ms; group p95 values were
15.80-17.93 ms. The original Forest window remained open during this run,
so these figures are not an isolated benchmark. No moving group was measured.

The [deterministic offscreen test](native-forest-vulkan-equivalence.md) passed
on this branch. Open: foliage and fog parity with web, cold/warm startup
comparison, and a measured moving-camera distribution. This smoke does not
imply a production release.

## Opt-in repeatable Forest camera benchmark (Windows windowed)

Automated, deterministic free-camera path for a **separate** windowed
`gl-native` process. No OS input injection, no browser path, and no behavior
change when the flags are unset (including Android/mobile hosts).

Exact env flags (all process-scoped; Windows execution only):

| Flag | Required value | Role |
| --- | --- | --- |
| `AIR_FOREST_CAMERA_BENCH` | `1` | Opt-in automation driver |
| `AIR_FRAME_PROFILE` | `1` | Existing present/GPU/CPU profile logs |

Both must be `1` together with a normal Windows windowed launch (typically also
`WGPU_BACKEND=vulkan`, `AIR_RESOURCE_ROOT` = checkout with `assets/`,
`RUST_LOG=info`). Unset either flag and startup matches the ordinary menu.

Phases (clear `forest-camera-bench phase=…` log markers):

1. `boot` / `select-forest` — ordinary `begin_scene_load(Forest)` from the menu.
2. `wait-ready` — base renderer ready (`is_ray_ready`).
3. `wait-reflections` — Specular (and any queued Glass/Glossy) checklist rows
   terminal (`ready`/`failed`); Forest keeps Specular without a Glass owner.
4. `stationary` — hold route sample `0` for ≥240 completed ready presents.
5. `moving` — smooth closed east/north loop at Forest ground eye height for
   ≥360 successful ready presents (`native/src/camera.rs` route + unit test).
6. `done` — log summary, return to menu, exit this process.

The first Windows Vulkan route on RTX 3060 Ti completed 240 stationary and
360 moving presents at 640x400 internal resolution, Ray mode, with reflections.
Stationary groups: 17.445/17.876 ms median, 24.461/24.488 ms p95. The two
complete moving interval groups reported 20.041/17.154 ms median and
24.795/23.577 ms p95. The moving groups reported 11.01/9.37 ms for CPU
character preparation and 7.80/5.87 ms for encoding. These are baseline
observations with the original Forest window still open, not an isolated
hardware benchmark or a before/after speedup.

The optimized Windows build at `208d2d280` also completed the 240/360 route.
At graph revision 1, moving interval medians were 11.476/8.836 ms, with
p95 13.280/12.983 ms. CPU character preparation was 8.79/6.68 ms and
encoding was 1.60/1.05 ms. Use this release run, rather than the debug run,
as the reference for future optimization comparisons under matching load.

With opt-in `frame-profile character-cpu` telemetry, the release route logged
two moving cohorts at graph revision 1. Median CPU phase ranges were
pose/skin 1.39-1.81 ms, raster pose 0.36-0.41 ms, shadow BVH refit 2.08-2.33 ms,
and shadow buffer validation/upload 1.57-1.83 ms. The shadow packet was
12,134,368 bytes per frame. The process completed 240/360 frames and exited
normally. These are host timings, not isolated GPU transfer timings or a
speedup claim.

## Opt-in Forest GPU shadow refit (experimental, off by default)

Native Forest may encode character shadow BVH refit on GPU only when
`AIR_NATIVE_CHARACTER_GPU_REFIT=1`. Unset or any other value keeps the ordinary
CPU refit + full packet upload path. The path is Forest-only, experimental,
non-production, and must not be treated as a default quality/FPS setting.

Contract (`native/src/gfx/character_shadow_refit.rs`, `renderer.rs`,
`ray_init.rs`):

- Host `admit` preflight mirrors browser finite/affine/capacity checks; rejection
  falls back to CPU refit and packet upload for that frame.
- On admit success, `encode_into` writes the shadow packet on the **same**
  command encoder before the Pro graph (no status map/readback).
- Encode stats report **pose upload bytes** (positions every frame; UVs once)
  separately from the published **packet float/byte** footprint.
- Nonzero WGSL transform status fail-closes by inverting the published root
  AABB in `output` (topology escape/triangle retained) so same-encoder
  consumers miss without a host status sync.

Exact ignored Vulkan repros (coordinator owns the GPU; set
`AIR_GPU_BACKEND=vulkan`):

```text
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib -- --ignored authored_astronaut_gpu_refit_matches_cpu_at_two_camera_relative_transforms --nocapture
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib -- --ignored native_forest_cpu_vs_gpu_refit_rendered_frame --nocapture
```

GPU visual evidence (RTX 3060 Ti, Vulkan, Forest fog-off, fixed same-pose frame):
HDR max |Δ| = 0 (0 pixels above tolerance), primary depth and material exact,
4591 astronaut material pixels. Disabling BVH traversal (negative arm) changed
666 HDR pixels — compare is shadow-sensitive. Not ordinary gameplay acceptance.

Standalone offscreen overflow: nonzero status revoked root AABB; a later
standalone `execute` with finite inputs recovered a valid packet. That does
**not** prove persistent publication recovery or fail-closed behavior through a
live same-encoder consumer.

Separate pre-safety windowed 640×400 Ray+reflection moving cohorts
(CPU → GPU → CPU) reported present-interval medians 8.5–9.6 / 7.0–7.5 /
9.2–9.5 ms and p95 12.8–13.5 / 14.9–16.3 / 12.8–13.5 ms. No FPS acceptance;
not an isolated hardware benchmark (contention/other windows may apply).

Open gates: live-consumer revoke/recovery through the Forest encoder, ordinary
moving visual parity with the env flag, isolated performance, production
default (remains off).
