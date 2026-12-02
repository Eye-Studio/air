//! Windows OpenXR VR launch orchestration (opt-in `openxr-vulkan` only).
//! Host-only: session/events, warmup quiescence, stereo submit — no registry or runtime install.

#![cfg(all(feature = "openxr-vulkan", target_os = "windows"))]

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use openxr as xr;

use crate::gfx::renderer::{
    GameplayExternalTargetContract, GpuRenderer, OpenXrStereoGameplayHost, OpenXrStereoGameplayError,
    OpenXrStereoGameplayOutcome,
};
use crate::platform::openxr_swapchain::{StereoEye, VulkanOpenXrStereoSwapchainBridge};
use crate::platform::openxr_vulkan::{
    admission, create_session_with_guard, enabled_instance_extensions, VulkanOpenXrError,
};
use crate::presentation::RigidPose;
use crate::scene::{ActiveScene, GameSceneKind};
use crate::settings::Settings;

const SHUTDOWN_POLL_TIMEOUT: Duration = Duration::from_secs(30);

/// Opt-in: absolute path to a trusted `openxr_loader.dll` (Windows). Unset → `Entry::load` default search.
pub(crate) const ENV_OPENXR_LOADER_PATH: &str = "AIR_NATIVE_OPENXR_LOADER_PATH";

/// Fail closed on relative paths; does not load a dynamic library (unit-testable).
pub(crate) fn admit_trusted_openxr_loader_path(path: &Path) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err(format!(
            "{ENV_OPENXR_LOADER_PATH} must be a non-empty absolute path to the OpenXR loader DLL"
        ));
    }
    if !path.is_absolute() {
        return Err(format!(
            "{ENV_OPENXR_LOADER_PATH} must be an absolute path to the OpenXR loader DLL; \
             relative paths are rejected (got {})",
            path.display()
        ));
    }
    Ok(())
}

fn resolve_trusted_openxr_loader_path_from_env() -> Result<Option<PathBuf>, String> {
    let Some(raw) = std::env::var(ENV_OPENXR_LOADER_PATH)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
    else {
        return Ok(None);
    };
    let path = PathBuf::from(raw);
    admit_trusted_openxr_loader_path(&path)?;
    if !path.is_file() {
        return Err(format!(
            "{ENV_OPENXR_LOADER_PATH} does not refer to an existing file: {}. \
             Point it at the trusted loader DLL only (e.g. SteamVR \
             ...\\SteamVR\\bin\\win64\\openxr_loader.dll); do not add directories to PATH.",
            path.display()
        ));
    }
    Ok(Some(path))
}

fn load_openxr_entry() -> Result<xr::Entry, String> {
    match resolve_trusted_openxr_loader_path_from_env()? {
        Some(loader_path) => {
            log::info!(
                "OpenXR loader: explicit path {} (runtime selection unchanged; no PATH/registry edits)",
                loader_path.display()
            );
            unsafe { xr::Entry::load_from(&loader_path, &()) }.map_err(|error| format!(
                "OpenXR loader load_from ({}): {error}. Confirm the file is an OpenXR loader DLL; \
                 active runtime is still chosen by the loader, not by this path.",
                loader_path.display()
            ))
        }
        None => unsafe { xr::Entry::load(&()) }.map_err(|error| format!(
            "OpenXR loader: {error}. Default search could not load openxr_loader.dll. To use a \
             known loader without changing PATH or registry, set {ENV_OPENXR_LOADER_PATH} to an \
             absolute path (e.g. SteamVR bin\\win64\\openxr_loader.dll) and retry."
        )),
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct OpenXrVrCounters {
    pub session_state_events: u64,
    pub presented: u64,
    pub skipped: u64,
    pub image_wait_timeouts: u64,
    pub encode_failures: u64,
    pub bridge_failures: u64,
    pub queue_exclusive_failures: u64,
}

#[derive(Clone, Copy, Debug)]
struct OpenXrVrQaControls {
    max_presented_frames: Option<u64>,
    acquire_timeout_ms: u64,
}

impl OpenXrVrQaControls {
    fn from_env() -> Self {
        let max_presented_frames = std::env::var("AIR_NATIVE_OPENXR_VR_MAX_FRAMES")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&n| n > 0);
        let acquire_timeout_ms = std::env::var("AIR_NATIVE_OPENXR_VR_ACQUIRE_MS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .map(|ms| ms.clamp(1, 5_000))
            .unwrap_or(50);
        Self {
            max_presented_frames,
            acquire_timeout_ms,
        }
    }
}

fn xr_duration_millis(ms: u64) -> xr::Duration {
    let nanos = (ms as i64).saturating_mul(1_000_000);
    xr::Duration::from_nanos(nanos)
}

fn stereo_error_message(error: OpenXrStereoGameplayError) -> String {
    match error {
        OpenXrStereoGameplayError::Presentation(reason) => reason.into(),
        OpenXrStereoGameplayError::OpenXr(result) => format!("OpenXR {result:?}"),
        OpenXrStereoGameplayError::Bridge(error) => format!("swapchain bridge: {error:?}"),
        OpenXrStereoGameplayError::BridgePoisoned => "swapchain bridge poisoned".into(),
        OpenXrStereoGameplayError::Encode(error) => format!("gameplay encode: {error:?}"),
    }
}

fn clamp_presentation_settings(settings: &mut Settings) -> Result<(), String> {
    settings.motion_blur = 0.0;
    settings.dof_mode = 0.0;
    settings.enable_lens_ghosts = false;
    settings.enable_lens_streak = false;
    GpuRenderer::admit_presentation_settings(settings).map_err(String::from)
}

fn drain_warmup_until_queue_exclusive(renderer: &mut GpuRenderer) -> Result<(), String> {
    renderer.cancel_queued_warmup();
    if !renderer.is_ray_ready() {
        return Err("Pro warmup not ready after host drain".into());
    }
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        if renderer.attest_openxr_queue_exclusive().is_ok() {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(
                "OpenXR queue exclusivity: ray/optional warmup workers still active (fail closed)"
                    .into(),
            );
        }
        let _ = renderer.poll_ray_warmup();
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn apply_session_state_event(
    counters: &mut OpenXrVrCounters,
    session: &xr::Session<xr::Vulkan>,
    session_running: &mut bool,
    session_terminal: &mut bool,
    state: xr::SessionState,
) -> Result<(), String> {
    counters.session_state_events += 1;
    log::info!("OpenXR session state {:?}", state);
    match state {
        xr::SessionState::READY => {
            if !*session_running {
                session
                    .begin(admission::VIEW_CONFIGURATION)
                    .map_err(|error| format!("OpenXR session begin: {error:?}"))?;
                *session_running = true;
            }
        }
        xr::SessionState::STOPPING => {
            *session_running = false;
            session
                .end()
                .map_err(|error| format!("OpenXR session end: {error:?}"))?;
        }
        xr::SessionState::EXITING | xr::SessionState::LOSS_PENDING => {
            *session_running = false;
            *session_terminal = true;
        }
        _ => {}
    }
    Ok(())
}

/// Align LOCAL reference space with the scene's default free camera (lab spawn faces into the room).
fn world_from_local_for_scene(scene: &ActiveScene) -> Result<RigidPose, String> {
    let camera = scene.default_camera();
    let basis = camera.basis_for_scene(scene);
    RigidPose::looking_at(
        [camera.pos.x, camera.pos.y, camera.pos.z],
        [basis.forward.x, basis.forward.y, basis.forward.z],
        [basis.up.x, basis.up.y, basis.up.z],
    )
    .map_err(String::from)
}

/// Opt-in `--vr` entry: load the default OpenXR runtime, run one gameplay scene (default lab),
/// and submit stereo Pro geometry through `submit_openxr_stereo_gameplay_frame`.
pub fn run_vr_launch(scene_kind: Option<GameSceneKind>) -> Result<(), String> {
    let qa = OpenXrVrQaControls::from_env();
    let mut counters = OpenXrVrCounters::default();
    let kind = scene_kind.unwrap_or(GameSceneKind::LabRoom);
    log::info!(
        "OpenXR VR launch scene={} qa_max_presented={:?} acquire_ms={}",
        kind.stable_id(),
        qa.max_presented_frames,
        qa.acquire_timeout_ms
    );

    let entry = load_openxr_entry()?;
    let extensions = enabled_instance_extensions();
    admission::admit_extension_set(&extensions).map_err(String::from)?;

    let instance = entry
        .create_instance(
            &xr::ApplicationInfo {
                application_name: "gl-native",
                application_version: 0,
                engine_name: "air",
                engine_version: 0,
                api_version: xr::Version::new(1, 0, 34),
            },
            &extensions,
            &[],
            &(),
        )
        .map_err(|error| format!("OpenXR instance: {error}"))?;

    admission::admit_vulkan_enable2_loaded(&instance).map_err(String::from)?;

    let system = instance
        .system(xr::FormFactor::HEAD_MOUNTED_DISPLAY)
        .map_err(|error| format!("OpenXR HMD system: {error}"))?;

    let mut xr_session = unsafe {
        create_session_with_guard(
            &instance,
            system,
            &GpuRenderer::vulkan_openxr_device_descriptor(),
            admission::default_vk_target_version(),
        )
    }
    .map_err(vulkan_openxr_error)?;

    let reference_space = xr_session
        .session
        .create_reference_space(xr::ReferenceSpaceType::LOCAL, xr::Posef::IDENTITY)
        .map_err(|error| format!("OpenXR reference space: {error}"))?;

    let mut bridge = VulkanOpenXrStereoSwapchainBridge::create(
        &instance,
        system,
        &xr_session.session,
        &xr_session.device,
    )
    .map_err(|error| format!("OpenXR swapchain bridge: {error:?}"))?;

    let (left_w, left_h) = bridge.eye_extent(StereoEye::Left);
    let (right_w, right_h) = bridge.eye_extent(StereoEye::Right);
    let external = GameplayExternalTargetContract {
        width: left_w.max(right_w),
        height: left_h.max(right_h),
        format: bridge.color_format(),
    };
    log::info!(
        "OpenXR runtime swapchains {:?} left={left_w}x{left_h} right={right_w}x{right_h}",
        external.format
    );

    let (mut renderer, _) =
        GpuRenderer::new_from_vulkan_openxr_session(&xr_session, external)?;

    let scene = ActiveScene::new(kind);
    let mut settings = scene.default_settings();
    clamp_presentation_settings(&mut settings)?;
    renderer.load_scene(&scene, &settings)?;
    renderer.start_ray_warmup();
    let warmup_deadline = Instant::now() + Duration::from_secs(300);
    while !renderer.is_ray_ready() {
        if Instant::now() >= warmup_deadline {
            return Err("Pro ray warmup timed out before OpenXR stereo loop".into());
        }
        if let Some(message) = renderer.shader_error() {
            return Err(format!("Pro ray warmup failed: {message}"));
        }
        let _ = renderer.poll_ray_warmup();
        std::thread::sleep(Duration::from_millis(20));
    }
    drain_warmup_until_queue_exclusive(&mut renderer)?;

    let render_origin_v = scene.render_origin();
    let render_origin = [
        render_origin_v.x as f64,
        render_origin_v.y as f64,
        render_origin_v.z as f64,
    ];
    let world_from_local = world_from_local_for_scene(&scene)?;

    #[cfg(feature = "native-jolt")]
    let mut player = crate::player::gameplay::GamePlayer::new(&scene)
        .map_err(|error| error.to_string())?
        .flatten();
    #[cfg(not(feature = "native-jolt"))]
    let mut player: Option<crate::player::gameplay::GamePlayer> = None;

    let start = Instant::now();
    let mut session_running = false;
    let acquire_timeout = xr_duration_millis(qa.acquire_timeout_ms);
    let mut event_buffer = xr::EventDataBuffer::new();
    let mut session_terminal = false;
    let mut shutdown_pending = false;
    let mut shutdown_deadline = None::<Instant>;
    let own_session = xr_session.session.as_raw();

    while !session_terminal {
        while let Some(event) = instance
            .poll_event(&mut event_buffer)
            .map_err(|error| format!("OpenXR poll_event: {error:?}"))?
        {
            use xr::Event::*;
            match event {
                SessionStateChanged(changed) => {
                    if changed.session() != own_session {
                        continue;
                    }
                    apply_session_state_event(
                        &mut counters,
                        &xr_session.session,
                        &mut session_running,
                        &mut session_terminal,
                        changed.state(),
                    )?;
                    if matches!(changed.state(), xr::SessionState::STOPPING) {
                        shutdown_pending = false;
                    }
                }
                InstanceLossPending(_) => {
                    return Err("OpenXR instance loss pending".into());
                }
                EventsLost(event) => {
                    log::warn!("OpenXR events lost (count={})", event.lost_event_count());
                }
                _ => {}
            }
        }

        if qa.max_presented_frames.is_some_and(|cap| counters.presented >= cap) && !shutdown_pending
        {
            match xr_session.session.request_exit() {
                Ok(()) => {
                    shutdown_pending = true;
                    shutdown_deadline = Some(Instant::now() + SHUTDOWN_POLL_TIMEOUT);
                    log::info!("OpenXR VR QA max presented frames reached; requested exit");
                }
                Err(xr::sys::Result::ERROR_SESSION_NOT_RUNNING) => session_terminal = true,
                Err(error) => return Err(format!("OpenXR request_exit: {error:?}")),
            }
        }

        if shutdown_pending {
            let timed_out = shutdown_deadline
                .map(|deadline| Instant::now() >= deadline)
                .unwrap_or(false);
            if timed_out {
                return Err(
                    "OpenXR shutdown: timed out waiting for STOPPING after request_exit".into(),
                );
            }
        }

        if session_terminal || shutdown_pending || !session_running {
            std::thread::sleep(Duration::from_millis(5));
            continue;
        }

        if renderer.attest_openxr_queue_exclusive().is_err() {
            counters.queue_exclusive_failures += 1;
            let _ = renderer.poll_ray_warmup();
            std::thread::sleep(Duration::from_millis(1));
            continue;
        }

        let time = start.elapsed().as_secs_f32();
        #[cfg(feature = "native-jolt")]
        if let Some(player) = player.as_mut() {
            let _ = player.advance(1.0 / 72.0, 0.0, [0.0, 0.0], false, false, false);
        }

        let gameplay = player.as_ref().map(|p| p.snapshot());
        let host = OpenXrStereoGameplayHost {
            frame_waiter: &mut xr_session.frame_waiter,
            frame_stream: &mut xr_session.frame_stream,
            blend_mode: xr_session.blend_mode,
            session: &xr_session.session,
            reference_space: &reference_space,
            bridge: &mut bridge,
            world_from_local,
            render_origin,
        };

        let outcome = unsafe {
            renderer.submit_openxr_stereo_gameplay_frame(
                host,
                time,
                &scene,
                &settings,
                gameplay.as_ref(),
                None,
                acquire_timeout,
            )
        };
        match outcome {
            Ok(OpenXrStereoGameplayOutcome::Presented) => counters.presented += 1,
            Ok(OpenXrStereoGameplayOutcome::Skipped) => counters.skipped += 1,
            Ok(OpenXrStereoGameplayOutcome::ImageWaitTimeout) => {
                counters.image_wait_timeouts += 1
            }
            Err(OpenXrStereoGameplayError::BridgePoisoned) => {
                counters.bridge_failures += 1;
                return Err(stereo_error_message(OpenXrStereoGameplayError::BridgePoisoned));
            }
            Err(OpenXrStereoGameplayError::Bridge(error)) => {
                counters.bridge_failures += 1;
                return Err(stereo_error_message(OpenXrStereoGameplayError::Bridge(error)));
            }
            Err(error) => {
                if matches!(error, OpenXrStereoGameplayError::Encode(_)) {
                    counters.encode_failures += 1;
                }
                return Err(stereo_error_message(error));
            }
        }
    }

    log::info!(
        "OpenXR VR counters: presented={} skipped={} image_wait_timeouts={} encode_failures={} bridge_failures={} queue_exclusive_failures={} session_state_events={}",
        counters.presented,
        counters.skipped,
        counters.image_wait_timeouts,
        counters.encode_failures,
        counters.bridge_failures,
        counters.queue_exclusive_failures,
        counters.session_state_events
    );

    Ok(())
}

fn vulkan_openxr_error(error: VulkanOpenXrError) -> String {
    error.to_string()
}

#[cfg(test)]
mod loader_path_tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn rejects_relative_loader_paths() {
        for relative in [
            "openxr_loader.dll",
            r"bin\openxr_loader.dll",
            r".\openxr_loader.dll",
            "SteamVR/bin/win64/openxr_loader.dll",
        ] {
            let err = admit_trusted_openxr_loader_path(Path::new(relative))
                .expect_err("relative path must be rejected");
            assert!(
                err.contains("absolute"),
                "unexpected message for {relative}: {err}"
            );
        }
    }

    #[test]
    fn accepts_absolute_paths_without_loading_dll() {
        for absolute in [
            r"C:\Program Files (x86)\Steam\steamapps\common\SteamVR\bin\win64\openxr_loader.dll",
            r"\\localhost\C$\Steam\SteamVR\bin\win64\openxr_loader.dll",
        ] {
            admit_trusted_openxr_loader_path(Path::new(absolute))
                .unwrap_or_else(|e| panic!("absolute path should pass admit: {absolute}: {e}"));
        }
    }

}