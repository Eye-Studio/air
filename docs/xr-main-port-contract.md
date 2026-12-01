# XR Main Port Contract — presentation ABI + frame adapter milestone

Status: **CPU presentation ABI** and an **optional Windows OpenXR frame adapter**
in this worktree. Not OpenXR runtime install, not stereo GPU submission, not
MetalFX, not SteamVR, not installable XR. Default `gl-native` build is unchanged.

## Scope shipped here

| Item | Path | Behavior |
| --- | --- | --- |
| Asymmetric eye projection | `native/src/presentation.rs` | Checked angles → tangents; ray / project / wgpu clip matrix; no pixel-aspect inference |
| Rigid pose + `CameraView` | `native/src/presentation/pose.rs` | Unit quat, right-handed looking-at, origin rebase before eye offset |
| Controller frame | `native/src/presentation/controllers.rs` | Grip/aim left/right, tracking flags, same rebase as eyes |
| Lib surface | `native/src/lib.rs` | `pub mod presentation` on `air_native` |
| OpenXR frame adapter | `native/src/platform/openxr_frame.rs` | Feature `openxr-frame`, **Windows only**; maps two located views → `EyeProjection` / `RigidPose` / `CameraView`; `begin_frame` = one `wait` + one `begin`; skip ends with **zero layers**; RAII `end` if caller forgets |

**Units / handedness:** metres; radians for frustum angles; quaternions xyzw;
axes **+X right, +Y up, −Z forward**; right-handed `looking_at`; UV (0,0) top-left;
clip **+Y up, depth [0,1]** (wgpu).

**Mono path:** unchanged. No `main.rs`, camera, settings, or gfx edits. Desktop
mono does not call OpenXR modules.

## OpenXR frame adapter (limitations)

- Cargo feature: `openxr-frame` adds optional `openxr = 0.22.0` (`loaded` only).
- **Does not** call `Entry::load`, create instances/sessions, or choose a runtime.
- **Does not** prove headset rendering, swapchains, or sustained visible-HMD gates.
- Caller must already own `FrameWaiter`, `FrameStream<G>`, `Session<G>`, and `Space`.
- One frame transaction: `begin_frame` → sample `predicted_display_time` →
  `try_locate_stereo` or timing skip → `finish_skip` / `finish(layers)` exactly once.
- **Finish-once invariant:** `FrameTransaction::finish` and `finish_skip` take owning
  `self`, so a second `xrEndFrame` path cannot compile. `finished` is set to `true`
  *before* `stream.end`; if `end` returns an error, `Drop` does not call `end` again.
  If the caller never finishes, `Drop` performs exactly one zero-layer `end`. This
  does not prove runtime headset behavior or recover from a failed `end`.
- Invalid/hidden timing uses `TimingGate` then zero-layer `end` (same policy as the
  historical primary `FrameLoop` skip path, without gfx encoders).
- `LocatedStereo::cameras` uses the same f64 anchor + `render_origin` rebase as mono.
- Unit test `frame_finish_consumes_self_signature` (feature `openxr-frame`, Windows)
  asserts the owning-`self` finish API and finished-before-`end` ordering in source;
  not a `trybuild` compile-fail harness and not live OpenXR.

## Portable CPU geometry tests

`#[cfg(test)]` modules cover asymmetric frustum invertibility, ray↔raster
agreement, handedness, large-world eye/hand rebase, and invalid-input rejection.

With `openxr-frame`, unit tests in `platform::openxr_frame` cover FOV mapping,
pose rejection, timing gate, and rebase — **no live OpenXR session**.

**Offline checks (run when crate cache has `openxr`):**

```text
cargo check --offline --locked --manifest-path native/Cargo.toml --bin gl-native
cargo test --offline --locked --manifest-path native/Cargo.toml --lib presentation::
cargo check --offline --locked --manifest-path native/Cargo.toml --features openxr-frame --lib
cargo test --offline --locked --manifest-path native/Cargo.toml --features openxr-frame --lib openxr_frame::
```

Neither default nor feature-gated checks open an OpenXR session or test a headset.

## Next integration hook (coordinator)

1. Parent attaches `VulkanSession` / swapchains, then calls `openxr_frame::begin_frame`.
2. Feed `LocatedStereo::cameras` into the existing renderer; coordinate dual-view
   frame-graph with parent before gfx changes.
3. Keep mono single-view identical when `openxr-frame` is off.
4. Do **not** pull dirty `gfx/xr_scene.rs` until ABI review.

## Remains before usable PC / standalone / non-Steam XR

- OpenXR session ownership, swapchain, focus/recenter/reconnect (caller/host).
- Stereo GPU views + sustained visible-HMD frame gate (see `docs/mobile-and-xr-readiness.md`).
- Controller **actions** (beyond pose packets); single simulation step; XR UI.
- Application CLI/`--vr` wiring — **out of scope** for this milestone.
- Browser WebXR and MetalFX: out of scope.