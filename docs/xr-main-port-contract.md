# XR Main Port Contract — narrow view ABI milestone

Status: **CPU ABI only** in this worktree. Not OpenXR runtime, not stereo
submission, not MetalFX, not SteamVR, not installable XR.

Source audit (read-only, dirty primary tree not edited):
`C:/Users/f-sai/dev/gl/native/src/presentation.rs` plus
`presentation/{pose,controllers}.rs`. Dependencies are **std only** (no
`gfx::*`, wgpu, OpenXR, or dirty presentation/canvas modules). GPU-only test
modules (`pose_gpu_tests`, `shared_projection_gpu_tests`) were **not** ported.

## Scope shipped here

| Item | Path | Behavior |
| --- | --- | --- |
| Asymmetric eye projection | `native/src/presentation.rs` | Checked angles → tangents; ray / project / wgpu clip matrix; no pixel-aspect inference |
| Rigid pose + `CameraView` | `native/src/presentation/pose.rs` | Unit quat, right-handed looking-at, origin rebase before eye offset |
| Controller frame | `native/src/presentation/controllers.rs` | Grip/aim left/right, tracking flags, same rebase as eyes |
| Lib surface | `native/src/lib.rs` | `pub mod presentation` on `air_native` (compatible: no new crate deps) |

**Units / handedness:** metres; radians for frustum angles; quaternions xyzw;
axes **+X right, +Y up, −Z forward**; right-handed `looking_at`; UV (0,0) top-left;
clip **+Y up, depth [0,1]** (wgpu).

**Mono path:** unchanged. No `main.rs`, camera, settings, or gfx edits. Desktop
mono does not call this module yet.

## Portable CPU geometry tests

`#[cfg(test)]` modules cover asymmetric frustum invertibility, ray↔raster
agreement, handedness, large-world eye/hand rebase, and invalid-input rejection.
**Execution (2026-12-02):** nine tests passed via standalone `rustc --test`
on the published contract branch `597c7ed82`. After selective integration,
the Windows `gl-native` offline check and the same nine tests passed in
`air_native` at `0389aba6d`:

```text
cargo check --offline --locked --manifest-path native/Cargo.toml --bin gl-native
cargo test --offline --locked --manifest-path native/Cargo.toml --lib presentation::
```

Neither run opens an OpenXR session, renders stereo frames, or tests a headset.

## Next integration hook (coordinator)

1. Host adapter feeds two `EyeProjection::from_angles` + local eye `RigidPose`
   into `CameraView::from_local_eye` with the same `render_origin` as mono rebase.
2. Optional: `ControllerPoseFrame::from_local` on the same anchor/origin/time.
3. Frame-graph / ABI change: dual-view submission must be coordinated with parent
   before touching `gfx` or swapchain; keep mono single-view identical when XR off.
4. Do **not** pull dirty `gfx/xr_scene.rs` or canvas presentation until that ABI
   is reviewed.

## Remains before usable PC / standalone / non-Steam XR

- OpenXR session, swapchain, predicted display time, focus/recenter/reconnect.
- Stereo GPU views + sustained visible-HMD frame gate (historical primary tree
  four-visible gate failed; see `docs/mobile-and-xr-readiness.md`).
- Controller **actions** (beyond pose packets); single simulation step; XR UI.
- PC SteamVR route: optional runtime only — not gameplay.
- Standalone Pico/Android: package + native OpenXR loader/activity + mobile GPU.
- Non-Steam PC: compatible runtime + transport; none implemented/tested here.
- Browser WebXR and MetalFX: out of scope; MetalFX not implemented on native.
