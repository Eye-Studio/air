# XR Main Port Contract — presentation ABI + frame adapter + Vulkan session owner

Status: **CPU presentation ABI**, **optional Windows OpenXR frame adapter**, **opt-in Windows OpenXR Vulkan session/device owner**, **gameplay stereo transaction API** in `GpuRenderer`, and an **opt-in Windows `--vr` host loop** (`gfx/openxr_gameplay_host.rs`, feature `openxr-vulkan`). Not OpenXR runtime install, not visible-HMD acceptance, not MetalFX, not SteamVR, not installable XR. Default `gl-native` build is unchanged.

## Scope shipped here

| Item | Path | Behavior |
| --- | --- | --- |
| Asymmetric eye projection | `native/src/presentation.rs` | Checked angles → tangents; ray / project / wgpu clip matrix; no pixel-aspect inference |
| Rigid pose + `CameraView` | `native/src/presentation/pose.rs` | Unit quat, right-handed looking-at, origin rebase before eye offset |
| Controller frame | `native/src/presentation/controllers.rs` | Grip/aim left/right, tracking flags, same rebase as eyes |
| Lib surface | `native/src/lib.rs` | `pub mod presentation` on `air_native` |
| OpenXR frame adapter | `native/src/platform/openxr_frame.rs` | Feature `openxr-frame`, **Windows only**; maps two located views → `EyeProjection` / `RigidPose` / `CameraView`; retains `composition_views`; owned `stereo_projection_views` + borrowing `stereo_projection_layer` at `finish`; `begin_frame` = one `wait` + one `begin`; skip ends with **zero layers**; RAII `end` if caller forgets |
| OpenXR Vulkan owner | `native/src/platform/openxr_vulkan.rs` | Feature `openxr-vulkan` (**depends on `openxr-frame`**), **Windows only**; `XR_KHR_vulkan_enable2` graphics requirements; runtime-selected `VkPhysicalDevice`; one queue family with **GRAPHICS+COMPUTE**; OpenXR-created `VkInstance`/`VkDevice` imported into **wgpu 24** via HAL `from_raw` / `device_from_raw` / `create_*_from_hal`; `create_session_with_guard` exposes `session`, `frame_waiter`, `frame_stream`, `device`, `queue`, `blend_mode`; accepts caller `wgpu::DeviceDescriptor` (renderer contract, not a forked shader path) |
| OpenXR Vulkan stereo swapchain bridge | `native/src/platform/openxr_swapchain.rs` | Same feature, **Windows only**; **two** runtime color swapchains; raw acquire/wait; first-use **`unsafe`** Vulkan clear init (`UNDEFINED`→`COLOR_ATTACHMENT_OPTIMAL`) via HAL `raw_queue`+fence before `texture_from_raw` (host-serialized queue); `StereoReadyPairLease` / `StereoImportedPair` / **`unsafe` `release_stereo`** after gameplay `WaitForSubmissionIndex`; `with_projection_swapchains`; terminal `BridgePoisoned` on partial release or poisoned mutex; **unknown fence** parks init in `unknown_init_holders` (`ManuallyDrop` fields — no implicit `Device`/swapchain/`InitSubmitLease` drop); bridge `Drop` **forgets** parked holders (process-lifetime quarantine, not normal recovery); pre-submit errors set `quiescent` and RAII-destroy helpers |

**Units / handedness:** metres; radians for frustum angles; quaternions xyzw;
axes **+X right, +Y up, −Z forward**; right-handed `looking_at`; UV (0,0) top-left;
clip **+Y up, depth [0,1]** (wgpu).

**Mono path:** desktop `GpuRenderer::render` uses `capture_view` (zero tangent
sentinel); OpenXR modules are not called without feature host wiring.

## OpenXR frame adapter (limitations)

- Cargo feature: `openxr-frame` adds optional `openxr = 0.22.0` (`loaded` only).
- **Does not** call `Entry::load`, create instances/sessions, or choose a runtime.
- **Does not** prove headset rendering, swapchains, or sustained visible-HMD gates.
- Caller must already own `FrameWaiter`, `FrameStream<G>`, `Session<G>`, and `Space`.
- One frame transaction: `begin_frame` → sample `predicted_display_time` →
  `try_locate_stereo` or timing skip → `finish_skip` / `finish(layers)` exactly once.

## OpenXR Vulkan session owner (limitations)

- Cargo feature: `openxr-vulkan` → `openxr-frame` + `ash` + patched `wgpu-hal` (`vulkan` only).
- Host must load OpenXR (`Entry::load` / linked) and create an `Instance` with `khr_vulkan_enable2` (see `enabled_instance_extensions()`).
- **Does not** call `Session::begin`, poll session events, attach action sets, or create swapchains (swapchain bridge is a separate module the host must construct).
- **Does not** write registry keys or choose/install a runtime (loads the loader default only, unless host passes an explicit loader DLL path — still does not override active runtime selection).
- Vulkan loader version is checked via `ash::Entry::try_enumerate_instance_version` before instance creation; instance API version is clamped to OpenXR graphics requirements and loader capability.
- Vulkan instance extensions follow `wgpu_hal::vulkan::Instance::desired_extensions` (names kept alive as `Vec<*const c_char>` across `create_vulkan_instance`); device extensions follow `required_device_extensions(required_features)` with the same pointer-stable pattern.
- OpenXR-created `VkInstance`/`VkDevice` are imported with wgpu-hal `from_raw` / `device_from_raw` using **drop callbacks** (no HAL-owned destroy). `Arc<VulkanXrGpuOwner>` performs a **single** Vulkan destroy when the last session/HAL/session-guard reference drops; wgpu-hal queue families use `InstanceShared::raw_instance()` (no private fields).
- `create_session_with_guard` passes `Box::new(gpu_owner.clone())` as the OpenXR drop guard (private `DropGuard` type is not named). The wrapper holds an extra owner reference in its last declared field. Independent HAL callbacks and the OpenXR guard also hold references for handles that outlive the wrapper.
- Destruction order: default Rust drop (frame stream → session → queue/device → wgpu adapter/instance → `_gpu_owner`). Unload OpenXR runtime only after the session is gone (caller if fields are split).
- Unit tests in `admission` cover extension/API/loader/queue/feature/limit gates and `enabled_instance_extensions()` — **no `include_str!`**, **no live OpenXR or GPU**.

## Portable CPU geometry tests

`#[cfg(test)]` modules cover asymmetric frustum invertibility, ray↔raster
agreement, handedness, large-world eye/hand rebase, and invalid-input rejection.

With `openxr-frame`, unit tests in `platform::openxr_frame` cover FOV mapping,
pose rejection, timing gate, and rebase — **no live OpenXR session**.

With `openxr-vulkan`, unit tests in `platform::openxr_vulkan::admission` cover enable2, API version window, queue-family policy, and renderer feature/limit admission — **no live OpenXR session**.

With `openxr-vulkan`, unit tests in `platform::openxr_swapchain` cover extent/format/index admission, wrapper vs raw wait classification, pure lease phase transitions, imported-pair bridge identity (`Arc` pointer match), terminal-poison acquire / partial dual-release policy, init-submit lifetime classification, and `quiescent` gating for initializer destroy — **no live OpenXR session or GPU**.

**Offline checks (coordinator; when cache has deps):**

```text
cargo check --offline --locked --manifest-path native/Cargo.toml --bin gl-native
cargo test --offline --locked --manifest-path native/Cargo.toml --lib presentation::
cargo check --offline --locked --manifest-path native/Cargo.toml --features openxr-frame --lib
cargo test --offline --locked --manifest-path native/Cargo.toml --features openxr-frame --lib openxr_frame::
cargo check --offline --locked --manifest-path native/Cargo.toml --features openxr-vulkan --lib
cargo test --offline --locked --manifest-path native/Cargo.toml --features openxr-vulkan --lib openxr_vulkan::
cargo test --offline --locked --manifest-path native/Cargo.toml --features openxr-vulkan --lib openxr_swapchain::
```

Neither default nor feature-gated checks open an OpenXR session or test a headset.

## Actor raster projection packing (this slice)

| Path | Entry | `frame[..16]` source |
| --- | --- | --- |
| Mono (default) | `NativeCharacter::prepare`, `NativeRigid::prepare` / `prepare_static` | `character::frame::pack_actor_view_projection(None, …)` → legacy Pro symmetric matrix |
| Presentation opt-in | `prepare_with_camera_view`, `prepare_static_with_camera_view` | `pack_actor_view_projection(Some(&CameraView), …)` → rolled basis + asymmetric `EyeProjection` + wgpu depth, **view translation cleared** (actor model/rocket/static packs are already eye-relative) |

Shared packer: [`native/src/character/frame.rs`](native/src/character/frame.rs) (`pack_actor_view_projection`). Unit tests cover `None` parity, zero-position presentation packing, per-eye offset landmark agreement with `CameraView::ray`, and unchanged eye-relative model rows for shadow/refit.

## Pro primary-ray tangents (this slice)

| Piece | Path | Behavior |
| --- | --- | --- |
| WGSL tail | `shaders/webgpu/ray-header.js` | `FrameUniforms.eyeProjectionTangents` (left, right, down, up); all zero → legacy symmetric `uFov()` |
| Primary helper | `shaders/webgpu/ray-pro-gbuffer.js` | `proPrimaryRayDirection(baseUv)` maps height-normalized Pro `baseUv` through presentation UV → tangents; used by `proCameraRay` and `proSampleRay` only |
| Browser pack | `rhi/webgpu-uniforms.js` | `packEyeProjectionTangents`; `uniformData[124..128]`; default `fill(0)` keeps mono |
| Buffer size | `rhi/webgpu.js` | `32 * 16` bytes (512) scene uniform arena |
| Native pack | `native/src/gfx/uniforms.rs` | `pack_eye_projection_tangents`, `apply_eye_projection_tangents` (`Option<EyeProjection>`); mono `write_uniforms` leaves zero sentinel |
| ABI | assemble → `ray-scene-abi.rs` | 512B `FrameUniforms`; coordinator regenerates before `cargo` |

| Trace snapshot | `native/src/gfx/pro_trace.rs` | `capture_view` → `capture_view_with_eye_projection(..., None)`; presentation path passes `Some(EyeProjection)` **before** immutable uniform buffer + scene bind group (transports/atomics share the snapshot) |

**Camera-space invariant (presentation):** `prepare_gameplay_frame` rebases scene
GPU data to the eye world position; `ViewState.cam_pos` stays **`[0,0,0]`** (same
as mono); `ViewState.render_origin` is the eye **world** position (`world_pos.as_f32()`),
matching the geometry shift anchor; `ViewState.cam_roll` stays **0** — roll and
asymmetric frustum come from `CameraView` basis / `eyeProjectionTangents`, not the
synthetic `Camera` used for actor helpers. Actor packs remain eye-relative with cleared
view translation.

**Not covered:** motion/reprojection `proScreenUv` consumers without `proPrimaryRayDirection`, ray footprint, headset-visible dual-view loop, composition layers, Vulkan image layouts on HMD.

## Gameplay frame encoding (shipped in `renderer.rs`)

| Item | Path | Behavior |
| --- | --- | --- |
| Shared encode core | `encode_gameplay_into_encoder` | Pro trace → post → blit; window + external eyes |
| Shared GPU bootstrap | `initialize_shared_gpu_resources` | One post/blit + `FrameTargets` path for desktop `new` and OpenXR constructor |
| Device ABI | `GpuRenderer::vulkan_openxr_device_descriptor` | Same `ProTransportPass` features/limits passed into `create_session_with_guard` |
| OpenXR renderer | `GpuRenderer::new_from_vulkan_openxr_session` | **Feature `openxr-vulkan`**, Windows only; clones session `device`/`queue` (`admit_renderer_session_device_queue`); windowless `GameplayExternalTargetContract` only (`Rgba8UnormSrgb` / `Bgra8UnormSrgb`, extent vs `device.limits.max_texture_dimension_2d`); no mirror `Window` until deliberate separate presentation |
| Desktop window | `render` | Requires `surface`; `GameplayTemporalPolicy::Window`; post history |
| External eye | `encode_gameplay_into_color_target` | `IsolatedEye`, `SubmissionIndex`, extent/format vs `presentation_color_format`, optic gates |
| Stereo XR transaction | **`unsafe`** `submit_openxr_stereo_gameplay_frame` | `OpenXrStereoGameplayHost`; `begin_frame` + predicted-time locate (one sample, no zero-time duplicate) → optional host `prepare_snapshot` (`OpenXrStereoGameplayPrepare` with `[CameraView; 2]`) returns owned `OpenXrStereoGameplayPrepareResult` (`GameSnapshot` + `eye_world_translation` + `suppress_local_character`, finite-admitted once) **after** view validation, **before** swapchain acquire (translation applied only to encode `render_origin`; compositor poses from `LocatedStereo` untouched; lab self-locomotion skips local character BVH/uniforms but keeps gameplay sphere snapshots; callback failure → `finish_skip` + `OpenXrStereoGameplayError::Gameplay` / `Presentation`) → bridge acquire/import → dual-eye encoder → `WaitForSubmissionIndex` → `release_stereo` → `stereo_projection_views` + `stereo_projection_layer` + `finish`; outcomes `Skipped` / `ImageWaitTimeout` / `Presented`; **caller-exclusive session queue** |
| Eye tangents | `ProTracePass::capture_view_with_eye_projection` | From `CameraView.projection` on `IsolatedEye`; mono uses `capture_view` |
| Actors | `prepare_with_camera_view` / `prepare_static_with_camera_view` | Wired from renderer on presentation path |

Primary G-buffer bindings and formats unchanged (`ray-resource-contract.json` four-target primary).

Post/blit format on OpenXR path follows the external swapchain wgpu format (`presentation_color_format`); desktop mirror present is not wired (HMD sRGB vs monitor surface format/extent differ).

### Host queue serialization (caller obligations)

`GpuRenderer` built from `VulkanOpenXrSession` shares one wgpu `Device`/`Queue` backed by the OpenXR `VkQueue`. There is **no** internal HAL-wide mutex across wgpu and raw Vulkan.

Before each **`unsafe`** `submit_openxr_stereo_gameplay_frame` and during any in-flight import that runs swapchain **Vulkan init** (`initialize_runtime_swapchain_image`):

1. **Single queue owner per interval:** no concurrent `queue.submit`, `device.poll`, optional/ray warmup threads, earth/BMNG residency uploads, or other raw `VkQueue` submits on the same `VkDevice` / session queue (including cloned `wgpu::Queue` handles aimed at the same device).
2. **Warmup:** finish or park `start_ray_warmup` / `poll_ray_warmup` and optional shader workers so they do not submit while the stereo transaction or init path runs.
3. **Fence ambiguity:** if init **queue submit fails**, `InitSubmitLease` never-submitted drop destroys helpers (`quiescent`). Pre-submit build errors use the same `quiescent` path via `PreSubmitInitGuard`. If submit succeeds but **fence wait fails**, the bridge returns `BridgePoisoned`, poisons acquire, and parks init in `unknown_init_holders` (**no** ash destroy; fields `ManuallyDrop`). Bridge teardown **forgets** parked holders (process-lifetime quarantine) — do not destroy the session `VkDevice` until device loss or host-proven quiescence.
4. **Import safety:** `import_into_attachments` calls **`unsafe`** init; attestation covers layouts **and** queue exclusivity for that interval.

## Shipped Windows VR host (`--vr`, `openxr-vulkan`)

| Item | Path | Behavior |
| --- | --- | --- |
| CLI | `native/src/cli.rs` | Optional `--vr` with optional `--scene <id>`; default scene **lab-room** when absent; ordinary desktop launch unchanged without `--vr` |
| Entry | `native/src/lib.rs` | `--vr` → `gfx::run_vr_launch` (no winit loop); missing feature exits 2 |
| Orchestration | `native/src/gfx/openxr_gameplay_host.rs` | `load_openxr_entry` (`Entry::load` or opt-in `Entry::load_from` via `AIR_NATIVE_OPENXR_LOADER_PATH`) → instance (`khr_vulkan_enable2`) → `create_session_with_guard` → **`attach_action_sets` once** (gameplay action set + left-thumbstick `VECTOR2F`; suggest Oculus Touch / Valve Index / Microsoft motion profiles bound to `/user/hand/left/input/thumbstick`; optional profiles may return **`XR_ERROR_PATH_UNSUPPORTED`**) → stereo bridge → `new_from_vulkan_openxr_session` → scene load + Pro warmup → `attest_openxr_queue_exclusive` → `Session::begin` after **Ready** → poll **READY/FOCUSED/VISIBLE/STOPPING/EXITING/LOSS_PENDING** (own session only) → on running frames: `sync_actions` + thumbstick read only in **FOCUSED** (else neutral `[strafe, forward]`) → per frame **`unsafe`** `submit_openxr_stereo_gameplay_frame` with `prepare_snapshot` callback: cyclops head forward from the same located stereo cameras, yaw in `MoveInput::from_axes` / `ball_camera_basis` tangent frame (spawn yaw fallback when gaze is near-vertical), then `GamePlayer::advance` + owned `OpenXrStereoGameplayPrepareResult` **after** view validation and **before** acquire — default zero translation / render local character; **opt-in lab self-locomotion** (`AIR_NATIVE_OPENXR_LAB_LOCOMOTION=1` **and** `native-jolt` **and** `Some(GamePlayer)`): first-person `world_from_local_first_person_lab` (capsule spawn + `player_shape` eye offset + lab heading; legacy `world_from_local_legacy_for_scene` otherwise), horizontal XZ `eye_world_translation` on encode `render_origin`, suppress local character mesh (gameplay spheres unchanged); compositor poses unchanged; locate skip / acquire timeout / encode or callback failure resets gameplay clock (no stale `dt`) |
| Shutdown | same | QA cap calls **`Session::request_exit`**; poll until **STOPPING** (30 s cap) then **`Session::end` only on STOPPING**; no stereo submit during shutdown pending or after **EXITING**/**LOSS_PENDING**; begin/end/stereo failures return `Err` |
| LOCAL anchor | `world_from_local_legacy_for_scene` / `world_from_local_first_person_lab` | Legacy: `default_camera` + `basis_for_scene` (desktop framing). Lab self-locomotion: initial capsule + eye height (`Camera::at_lab_spawn` / `player_shape::RADIUS`) + lab heading |
| Settings | `GpuRenderer::admit_presentation_settings` | Motion blur / DOF / lens gated; host clamps scene defaults before warmup |
| QA env | `AIR_NATIVE_OPENXR_VR_MAX_FRAMES`, `AIR_NATIVE_OPENXR_VR_ACQUIRE_MS` | QA cap triggers **request_exit**; acquire timeout 1–5000 ms (default 50 ms) |
| Lab VR locomotion (opt-in) | `AIR_NATIVE_OPENXR_LAB_LOCOMOTION=1` | Requires `lab-room`, `native-jolt`, and `Some(GamePlayer)`; first-person LOCAL anchor + XZ encode shift; no room-scale planet physics; not HMD acceptance |
| Loader path (opt-in) | `AIR_NATIVE_OPENXR_LOADER_PATH` | If set: **absolute** path to trusted `openxr_loader.dll` only → `Entry::load_from` (`openxr` 0.22 `loaded`). Relative paths rejected; missing file errors before `load_from`. Unset → unchanged `Entry::load` (platform default search). **No** PATH/registry/runtime-override edits, copy/register, or automatic search beyond the explicit string |
| Counters | `OpenXrVrCounters` | presented / skipped / image_wait_timeouts / encode / bridge / queue_exclusive / session_state_events |

## Stereo frame path (coordinator reference)

1. `VulkanOpenXrStereoSwapchainBridge::create` → `GameplayExternalTargetContract` from bridge format/extents.
2. `GpuRenderer::new_from_vulkan_openxr_session` → shared Pro warmup on session queue (finish + queue exclusivity proof before stereo transactions).
3. Per frame: **`unsafe`** `GpuRenderer::submit_openxr_stereo_gameplay_frame(OpenXrStereoGameplayHost { ... }, prepare_snapshot: …)` — `begin_frame` → locate → **host snapshot callback** → acquire/wait → init+import → left prepare/encode/submit → right prepare/encode/submit → `WaitForSubmissionIndex` → **`unsafe` release_stereo** → `stereo_projection_layer` → `finish`. The two submissions share one stochastic tick. If right-eye encoding fails after the left submit, wait for the left submission before releasing either image.
4. Mono `GpuRenderer::new` / `render()` unchanged; windowless OpenXR must not call `render()`.

## CPU contract tests (this slice)

| Module | Coverage |
| --- | --- |
| `renderer::gameplay_encoding_tests` | `vulkan_openxr_device_descriptor` limits, external extent/bridge sRGB + device limit admission, descriptor label/features |
| `openxr_vulkan::admission` | enable2, queue family, session/queue identity (no `GpuRenderer` cross-module tests) |

No live OpenXR session, GPU, or imported swapchain image in unit tests.

With `openxr-vulkan` on Windows, `gfx::openxr_gameplay_host::loader_path_tests` cover `admit_trusted_openxr_loader_path` (absolute vs relative, including UNC) — **no** `Entry::load_from` in tests. `thumbstick_mapping_tests` cover radial deadzone, invalid neutralization, and axis mapping; `locomotion_heading_tests` cover cardinal head-yaw vs `MoveInput::from_axes`, near-vertical spawn fallback, and cyclops forward; `lab_anchor_tests` cover legacy vs first-person LOCAL anchors and lab locomotion gating — **no** live OpenXR session. `renderer::gameplay_encoding_tests::openxr_lab_eye_translation_tests` cover horizontal displacement, render-origin shift, and non-finite rejection — **no** live OpenXR session.

## Remaining gates (not closed here)

| Gate | Owner / notes |
| --- | --- |
| **Device** | Optional frame-profile features after session adapter known; HMD GPU limits witness beyond CPU descriptor admission; field verify left-thumbstick bindings per runtime/profile |
| **Queue / layout lifecycle** | Post-render **present/compositor** layout before runtime compose not encoded (OpenXR release assumes COLOR_ATTACHMENT_OPTIMAL after wgpu blit); HAL init + wgpu render ordering **documented as host-serialized**, not runtime-verified; no shared HAL queue lock shipped |
| **Swapchain** | Acquire/wait/init/import/release + projection layer submission wired in gameplay transaction; depth swapchains absent |
| **Render** | Dual-eye Pro encode on session device shipped via **`unsafe`** `submit_openxr_stereo_gameplay_frame`; visible HMD / `VISIBLE` sustained acceptance not closed |
| **Runtime** | Installed OpenXR loader/runtime; `VISIBLE` sustained frame gate; focus/recenter/reconnect; visible HMD acceptance |
| **App** | `--vr` host loop shipped; left-thumbstick actor locomotion with **head-relative actor yaw** from one predicted locate (spawn fallback only); tracking anchor unchanged; **opt-in lab render-eye world shift** (`AIR_NATIVE_OPENXR_LAB_LOCOMOTION=1` + jolt + player) — not room-scale planet physics, not HMD acceptance; visible-HMD sustain, install/packaging, registry — **open** |
| **Browser / MetalFX** | Out of scope |
