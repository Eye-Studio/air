//! OpenXR VR gameplay host (opt-in `openxr-vulkan`): shared session/warmup/render loop after
//! `xr::Instance` creation, plus Windows desktop loader/`--vr` wrapper.
//! Host-only: session/events, warmup quiescence, stereo submit — no registry or runtime install.
//! Android Activity wiring is out of scope; call [`run_openxr_gameplay_after_instance`] with a
//! platform continuation poll when the native JNI host owns the instance.

#![cfg(feature = "openxr-vulkan")]

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use openxr as xr;

use crate::gfx::renderer::{
    horizontal_player_eye_translation, GameplayExternalTargetContract, GpuRenderer,
    OpenXrStereoGameplayHost, OpenXrStereoGameplayError, OpenXrStereoGameplayOutcome,
    OpenXrStereoGameplayPrepare, OpenXrStereoGameplayPrepareResult,
};
use crate::math::Vec3;
use crate::player::MoveInput;
use crate::presentation::CameraView;
use crate::platform::openxr_swapchain::{StereoEye, VulkanOpenXrStereoSwapchainBridge};
use crate::platform::openxr_vulkan::{
    admission, create_session_with_guard, enabled_instance_extensions, VulkanOpenXrError,
};
use crate::presentation::RigidPose;
use crate::scene::{ActiveScene, GameSceneKind};
use crate::settings::Settings;

const SHUTDOWN_POLL_TIMEOUT: Duration = Duration::from_secs(30);

/// Matches native touch virtual-stick policy (`TouchReducer::movement_axes`).
const THUMBSTICK_RADIAL_DEADZONE: f32 = 0.20;

const GAMEPLAY_ACTION_SET_NAME: &str = "gameplay";
const MOVE_VECTOR2_ACTION_NAME: &str = "move";

const LEFT_HAND_THUMBSTICK_PATH: &str = "/user/hand/left/input/thumbstick";

/// Core interaction profiles suggested for left-thumbstick locomotion (no extension-only profiles).
const LEFT_THUMBSTICK_INTERACTION_PROFILES: &[&str] = &[
    "/interaction_profiles/oculus/touch_controller",
    "/interaction_profiles/valve/index_controller",
    "/interaction_profiles/microsoft/motion_controller",
];

/// Radial deadzone then remap to unit magnitude (continuous, not axis-aligned clip).
pub(crate) fn apply_thumbstick_radial_deadzone(v: [f32; 2], deadzone: f32) -> [f32; 2] {
    if v.iter().any(|component| !component.is_finite()) || !deadzone.is_finite() {
        return [0.0; 2];
    }
    let dz = deadzone.clamp(0.0, 0.99);
    let length = (v[0] * v[0] + v[1] * v[1]).sqrt();
    if length <= f32::EPSILON {
        return [0.0; 2];
    }
    if length <= dz {
        return [0.0; 2];
    }
    let magnitude = ((length - dz) / (1.0 - dz)).min(1.0);
    [v[0] / length * magnitude, v[1] / length * magnitude]
}

/// Map OpenXR thumbstick `VECTOR2F` (+X right, +Y forward per profile convention) to
/// desktop `InputState::movement_axes` / `GamePlayer::advance` `[strafe, forward]`.
pub(crate) fn map_thumbstick_to_player_movement_axes(v: [f32; 2]) -> [f64; 2] {
    let v = apply_thumbstick_radial_deadzone(v, THUMBSTICK_RADIAL_DEADZONE);
    [f64::from(v[0]), f64::from(v[1])]
}

/// Scene spawn fallback when head forward is near-vertical in the player tangent frame.
pub(crate) fn locomotion_yaw_degrees_from_scene_spawn(scene: &ActiveScene) -> f64 {
    scene.default_camera().yaw
}

/// Cyclops forward from the same predicted-time stereo `CameraView` pair the renderer samples once.
pub(crate) fn cyclops_forward(cameras: &[CameraView; 2]) -> [f64; 3] {
    let mut f = [0.0_f64; 3];
    for camera in cameras {
        for (acc, axis) in f.iter_mut().zip(camera.forward) {
            *acc += axis;
        }
    }
    let len = f.iter().map(|v| v * v).sum::<f64>().sqrt();
    if len.is_finite() && len >= 1e-10 {
        return f.map(|v| v / len);
    }
    cameras[0].forward
}

/// Locomotion yaw in degrees for `MoveInput::from_axes` / `ball_camera_basis` (east·sin + north·cos).
pub(crate) fn locomotion_yaw_degrees_from_tangent_forward(
    tangent_forward: Vec3,
    player_position: Vec3,
    body_center: Option<Vec3>,
) -> Option<f64> {
    if [tangent_forward.x, tangent_forward.y, tangent_forward.z]
        .iter()
        .any(|v| !v.is_finite())
    {
        return None;
    }
    let center = body_center.unwrap_or(player_position.sub(Vec3::new(0.0, 1.0, 0.0)));
    let up = Vec3::body_up(player_position, center);
    let flat = tangent_forward.sub(up.scale(tangent_forward.dot(up)));
    let len = flat.length();
    if !len.is_finite() || len < 1e-6 {
        return None;
    }
    let flat = flat.scale(1.0 / len);
    let (east, north) = Vec3::tangent_basis(up);
    let yaw_rad = east.dot(flat).atan2(north.dot(flat));
    if !yaw_rad.is_finite() {
        return None;
    }
    Some(yaw_rad.to_degrees())
}

pub(crate) fn locomotion_yaw_degrees_from_camera_forward(
    forward_world: [f64; 3],
    player_position: Vec3,
    body_center: Option<Vec3>,
) -> Option<f64> {
    locomotion_yaw_degrees_from_tangent_forward(
        Vec3::new(forward_world[0], forward_world[1], forward_world[2]),
        player_position,
        body_center,
    )
}

/// Head-relative actor heading from one stereo locate; spawn yaw only when forward is degenerate.
pub(crate) fn locomotion_yaw_degrees_from_stereo_cameras(
    cameras: &[CameraView; 2],
    player_position: Vec3,
    body_center: Option<Vec3>,
    spawn_fallback_yaw: f64,
) -> f64 {
    locomotion_yaw_degrees_from_camera_forward(cyclops_forward(cameras), player_position, body_center)
        .unwrap_or(spawn_fallback_yaw)
}

fn body_center_for_scene(scene: &ActiveScene) -> Option<Vec3> {
    match scene {
        ActiveScene::Planet(planet) => Some(planet.body_center),
        ActiveScene::LabRoom(_) => None,
    }
}

#[cfg(feature = "native-jolt")]
fn reset_gameplay_tick_after_stale_frame(
    last_tick: &mut Option<Instant>,
    player: &mut crate::player::gameplay::GamePlayer,
    spawn_yaw: f64,
) {
    *last_tick = None;
    let _ = player.advance(0.26, spawn_yaw, [0.0, 0.0], false, false, false);
}

fn bounded_gameplay_dt_secs(last_tick: &mut Option<Instant>, now: Instant) -> f64 {
    let dt = last_tick
        .map(|prev| now.duration_since(prev).as_secs_f64())
        .unwrap_or(1.0 / 72.0);
    *last_tick = Some(now);
    if !dt.is_finite() || dt < 0.0 {
        0.0
    } else {
        dt.min(0.25)
    }
}

fn create_and_suggest_gameplay_actions(
    instance: &xr::Instance,
) -> Result<(xr::ActionSet, xr::Action<xr::Vector2f>), String> {
    let action_set = instance
        .create_action_set(GAMEPLAY_ACTION_SET_NAME, "Gameplay", 0)
        .map_err(|error| format!("OpenXR gameplay action set: {error:?}"))?;
    let move_action = action_set
        .create_action::<xr::Vector2f>(MOVE_VECTOR2_ACTION_NAME, "Move", &[])
        .map_err(|error| format!("OpenXR move thumbstick action: {error:?}"))?;
    let binding = instance
        .string_to_path(LEFT_HAND_THUMBSTICK_PATH)
        .map_err(|error| format!("OpenXR path {LEFT_HAND_THUMBSTICK_PATH}: {error:?}"))?;
    for profile_path in LEFT_THUMBSTICK_INTERACTION_PROFILES {
        let profile = instance
            .string_to_path(profile_path)
            .map_err(|error| format!("OpenXR path {profile_path}: {error:?}"))?;
        match instance.suggest_interaction_profile_bindings(
            profile,
            &[xr::Binding::new(&move_action, binding)],
        ) {
            Err(xr::sys::Result::ERROR_PATH_UNSUPPORTED) => continue,
            Err(error) => {
                return Err(format!("OpenXR suggest {profile_path}: {error:?}"));
            }
            Ok(()) => {}
        }
    }
    Ok((action_set, move_action))
}

fn read_focused_left_thumbstick_axes(
    session: &xr::Session<xr::Vulkan>,
    action_set: &xr::ActionSet,
    move_action: &xr::Action<xr::Vector2f>,
    session_focused: bool,
) -> [f64; 2] {
    if !session_focused {
        return [0.0; 2];
    }
    if session
        .sync_actions(std::slice::from_ref(&xr::ActiveActionSet::new(action_set)))
        .is_err()
    {
        return [0.0; 2];
    }
    let state = match move_action.state(session, xr::Path::NULL) {
        Ok(state) => state,
        Err(_) => return [0.0; 2],
    };
    if !state.is_active {
        return [0.0; 2];
    }
    let stick = state.current_state;
    map_thumbstick_to_player_movement_axes([stick.x, stick.y])
}

/// Opt-in: absolute path to a trusted `openxr_loader.dll` (Windows). Unset → `Entry::load` default search.
#[cfg(target_os = "windows")]
pub const ENV_OPENXR_LOADER_PATH: &str = "AIR_NATIVE_OPENXR_LOADER_PATH";
pub(crate) const ENV_OPENXR_LAB_LOCOMOTION: &str = "AIR_NATIVE_OPENXR_LAB_LOCOMOTION";

pub(crate) fn openxr_lab_locomotion_env_enabled() -> bool {
    std::env::var(ENV_OPENXR_LAB_LOCOMOTION).ok().as_deref() == Some("1")
}

#[cfg(feature = "native-jolt")]
pub(crate) fn openxr_lab_self_locomotion_active(
    scene: &ActiveScene,
    player: Option<&crate::player::gameplay::GamePlayer>,
) -> bool {
    scene.kind() == GameSceneKind::LabRoom
        && openxr_lab_locomotion_env_enabled()
        && player.is_some()
}

#[cfg(not(feature = "native-jolt"))]
pub(crate) fn openxr_lab_self_locomotion_active(
    scene: &ActiveScene,
    _player: Option<&crate::player::gameplay::GamePlayer>,
) -> bool {
    let _ = scene;
    false
}

/// Fail closed on relative paths; does not load a dynamic library (unit-testable).
#[cfg(target_os = "windows")]
pub fn admit_trusted_openxr_loader_path(path: &Path) -> Result<(), String> {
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

#[cfg(target_os = "windows")]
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

#[cfg(target_os = "windows")]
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

/// Platform continuation polled during Pro warmup, pre-`READY` idle, and the stereo loop.
/// Android hosts should return [`RequestShutdown`] when the Activity lifecycle requires ending
/// the OpenXR session (pause/destroy); the runner drains session state before returning.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OpenXrPlatformPoll {
    Continue,
    RequestShutdown,
}

/// Whether a `READY` session-state event may call `Session::begin` (CPU policy, unit-tested).
pub(crate) fn openxr_ready_may_begin_session(
    session_running: bool,
    shutdown_latched: bool,
    shutdown_pending: bool,
) -> bool {
    !session_running && !shutdown_latched && !shutdown_pending
}

/// Whether the stereo loop may issue `submit_openxr_stereo_gameplay_frame` this iteration.
pub(crate) fn openxr_stereo_may_submit(
    session_running: bool,
    session_terminal: bool,
    shutdown_pending: bool,
    shutdown_latched: bool,
) -> bool {
    session_running && !session_terminal && !shutdown_pending && !shutdown_latched
}

fn request_platform_shutdown(
    session: &xr::Session<xr::Vulkan>,
    session_running: bool,
    session_terminal: &mut bool,
    shutdown_pending: &mut bool,
    shutdown_deadline: &mut Option<Instant>,
) -> Result<(), String> {
    if *session_terminal || *shutdown_pending {
        return Ok(());
    }
    if session_running {
        match session.request_exit() {
            Ok(()) => {
                *shutdown_pending = true;
                *shutdown_deadline = Some(Instant::now() + SHUTDOWN_POLL_TIMEOUT);
                log::info!("OpenXR platform continuation requested shutdown; requested exit");
            }
            Err(xr::sys::Result::ERROR_SESSION_NOT_RUNNING) => *session_terminal = true,
            Err(error) => return Err(format!("OpenXR request_exit: {error:?}")),
        }
    } else {
        *session_terminal = true;
    }
    Ok(())
}

fn latch_platform_shutdown(
    shutdown_latched: &mut bool,
    session: &xr::Session<xr::Vulkan>,
    session_running: bool,
    session_terminal: &mut bool,
    shutdown_pending: &mut bool,
    shutdown_deadline: &mut Option<Instant>,
) -> Result<(), String> {
    *shutdown_latched = true;
    request_platform_shutdown(
        session,
        session_running,
        session_terminal,
        shutdown_pending,
        shutdown_deadline,
    )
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
        OpenXrStereoGameplayError::Gameplay(message) => format!("gameplay snapshot: {message}"),
    }
}

fn clamp_presentation_settings(settings: &mut Settings) -> Result<(), String> {
    settings.motion_blur = 0.0;
    settings.dof_mode = 0.0;
    settings.enable_lens_ghosts = false;
    settings.enable_lens_streak = false;
    GpuRenderer::admit_presentation_settings(settings).map_err(String::from)
}

fn drain_warmup_until_queue_exclusive(
    renderer: &mut GpuRenderer,
    platform_poll: &mut impl FnMut() -> OpenXrPlatformPoll,
) -> Result<(), String> {
    renderer.cancel_queued_warmup();
    if !renderer.is_ray_ready() {
        return Err("Pro warmup not ready after host drain".into());
    }
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        if matches!(platform_poll(), OpenXrPlatformPoll::RequestShutdown) {
            log::info!(
                "OpenXR platform continuation shutdown during queue exclusivity wait \
                 (session may not have reached READY)"
            );
            return Ok(());
        }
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
    session_focused: &mut bool,
    session_terminal: &mut bool,
    shutdown_latched: bool,
    shutdown_pending: bool,
    state: xr::SessionState,
) -> Result<(), String> {
    counters.session_state_events += 1;
    log::info!("OpenXR session state {:?}", state);
    match state {
        xr::SessionState::READY => {
            if openxr_ready_may_begin_session(*session_running, shutdown_latched, shutdown_pending)
            {
                session
                    .begin(admission::VIEW_CONFIGURATION)
                    .map_err(|error| format!("OpenXR session begin: {error:?}"))?;
                *session_running = true;
            }
        }
        xr::SessionState::FOCUSED => *session_focused = true,
        xr::SessionState::VISIBLE | xr::SessionState::SYNCHRONIZED => *session_focused = false,
        xr::SessionState::STOPPING => {
            *session_running = false;
            *session_focused = false;
            session
                .end()
                .map_err(|error| format!("OpenXR session end: {error:?}"))?;
        }
        xr::SessionState::EXITING | xr::SessionState::LOSS_PENDING => {
            *session_running = false;
            *session_focused = false;
            *session_terminal = true;
        }
        _ => {}
    }
    Ok(())
}

/// Legacy LOCAL anchor: desktop default free camera (lab chase / spawn framing).
fn world_from_local_legacy_for_scene(scene: &ActiveScene) -> Result<RigidPose, String> {
    let camera = scene.default_camera();
    let basis = camera.basis_for_scene(scene);
    RigidPose::looking_at(
        [camera.pos.x, camera.pos.y, camera.pos.z],
        [basis.forward.x, basis.forward.y, basis.forward.z],
        [basis.up.x, basis.up.y, basis.up.z],
    )
    .map_err(String::from)
}

/// First-person LOCAL anchor: GamePlayer capsule spawn + authored eye height; lab heading from `default_camera`.
pub(crate) fn world_from_local_first_person_lab(
    capsule_spawn: Vec3,
    scene: &ActiveScene,
) -> Result<RigidPose, String> {
    use crate::camera::Camera;
    use crate::scene::player_shape;
    let heading = scene.default_camera();
    let basis = heading.basis_for_scene(scene);
    let eye_y = Camera::at_lab_spawn().pos.y - player_shape::RADIUS;
    let eye = capsule_spawn.add(Vec3::new(0.0, eye_y, 0.0));
    RigidPose::looking_at(
        [eye.x, eye.y, eye.z],
        [basis.forward.x, basis.forward.y, basis.forward.z],
        [basis.up.x, basis.up.y, basis.up.z],
    )
    .map_err(String::from)
}

/// Shared OpenXR gameplay/session loop after a loaded instance (Windows desktop or future
/// Android JNI host). Owns Vulkan session creation through stereo submit, Pro warmup, and
/// pre-`READY` event polling. Invokes `platform_poll` during warmup idle, pre-present waits,
/// and each outer loop iteration; [`OpenXrPlatformPoll::RequestShutdown`] triggers the same
/// `request_exit` / event-drain path as QA max-frame shutdown (no stereo submits after stop).
pub fn run_openxr_gameplay_after_instance(
    instance: xr::Instance,
    scene_kind: Option<GameSceneKind>,
    mut platform_poll: impl FnMut() -> OpenXrPlatformPoll,
) -> Result<(), String> {
    let qa = OpenXrVrQaControls::from_env();
    let mut counters = OpenXrVrCounters::default();
    let kind = scene_kind.unwrap_or(GameSceneKind::LabRoom);
    log::info!(
        "OpenXR VR gameplay scene={} qa_max_presented={:?} acquire_ms={}",
        kind.stable_id(),
        qa.max_presented_frames,
        qa.acquire_timeout_ms
    );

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

    let (gameplay_action_set, move_thumbstick) = create_and_suggest_gameplay_actions(&instance)?;
    xr_session
        .session
        .attach_action_sets(&[&gameplay_action_set])
        .map_err(|error| format!("OpenXR attach gameplay action set: {error:?}"))?;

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
        if matches!(platform_poll(), OpenXrPlatformPoll::RequestShutdown) {
            renderer.cancel_queued_warmup();
            log::info!(
                "OpenXR platform continuation shutdown during Pro warmup (session may not have reached READY)"
            );
            return Ok(());
        }
        if Instant::now() >= warmup_deadline {
            return Err("Pro ray warmup timed out before OpenXR stereo loop".into());
        }
        if let Some(message) = renderer.shader_error() {
            return Err(format!("Pro ray warmup failed: {message}"));
        }
        let _ = renderer.poll_ray_warmup();
        std::thread::sleep(Duration::from_millis(20));
    }
    drain_warmup_until_queue_exclusive(&mut renderer, &mut platform_poll)?;

    let render_origin_v = scene.render_origin();
    let render_origin = [
        render_origin_v.x as f64,
        render_origin_v.y as f64,
        render_origin_v.z as f64,
    ];
    let spawn_locomotion_yaw = locomotion_yaw_degrees_from_scene_spawn(&scene);

    #[cfg(feature = "native-jolt")]
    let mut player = crate::player::gameplay::GamePlayer::new(&scene)
        .map_err(|error| error.to_string())?;
    #[cfg(not(feature = "native-jolt"))]
    let mut player: Option<crate::player::gameplay::GamePlayer> = None;
    let player_spawn_position = player.as_ref().map(|p| p.position);

    #[cfg(feature = "native-jolt")]
    let lab_self_locomotion = openxr_lab_self_locomotion_active(&scene, player.as_ref());
    #[cfg(not(feature = "native-jolt"))]
    let lab_self_locomotion = false;

    let world_from_local = if lab_self_locomotion {
        world_from_local_first_person_lab(player_spawn_position.unwrap(), &scene)?
    } else {
        world_from_local_legacy_for_scene(&scene)?
    };
    if lab_self_locomotion {
        log::info!("OpenXR lab self-locomotion: first-person LOCAL anchor + encode XZ shift");
    }

    let start = Instant::now();
    let mut session_running = false;
    let mut session_focused = false;
    let mut last_gameplay_tick = None::<Instant>;
    let acquire_timeout = xr_duration_millis(qa.acquire_timeout_ms);
    let mut event_buffer = xr::EventDataBuffer::new();
    let mut session_terminal = false;
    let mut shutdown_pending = false;
    let mut shutdown_latched = false;
    let mut shutdown_deadline = None::<Instant>;
    let own_session = xr_session.session.as_raw();

    while !session_terminal {
        if matches!(platform_poll(), OpenXrPlatformPoll::RequestShutdown) {
            latch_platform_shutdown(
                &mut shutdown_latched,
                &xr_session.session,
                session_running,
                &mut session_terminal,
                &mut shutdown_pending,
                &mut shutdown_deadline,
            )?;
        }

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
                        &mut session_focused,
                        &mut session_terminal,
                        shutdown_latched,
                        shutdown_pending,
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
                    shutdown_latched = true;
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

        if !openxr_stereo_may_submit(
            session_running,
            session_terminal,
            shutdown_pending,
            shutdown_latched,
        ) {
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
        let now = Instant::now();
        let frame_dt = bounded_gameplay_dt_secs(&mut last_gameplay_tick, now);
        let movement_axes = read_focused_left_thumbstick_axes(
            &xr_session.session,
            &gameplay_action_set,
            &move_thumbstick,
            session_focused,
        );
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

        #[cfg(feature = "native-jolt")]
        let body_center = body_center_for_scene(&scene);
        #[cfg(feature = "native-jolt")]
        let outcome = {
            let movement_axes = movement_axes;
            let frame_dt = frame_dt;
            let session_focused = session_focused;
            let spawn_yaw = spawn_locomotion_yaw;
            if let Some(player) = player.as_mut() {
                let lab_active = lab_self_locomotion;
                let spawn_capsule = player_spawn_position;
                let mut prepare_snapshot =
                    |prepare: OpenXrStereoGameplayPrepare<'_>| -> Result<
                        OpenXrStereoGameplayPrepareResult,
                        String,
                    > {
                        let yaw = locomotion_yaw_degrees_from_stereo_cameras(
                            prepare.cameras,
                            player.position,
                            body_center,
                            spawn_yaw,
                        );
                        player.advance(frame_dt, yaw, movement_axes, false, session_focused, false)?;
                        let eye_world_translation = if lab_active {
                            let spawn = spawn_capsule.expect("lab locomotion requires spawn capsule");
                            horizontal_player_eye_translation(spawn, player.position)
                        } else {
                            [0.0; 3]
                        };
                        if eye_world_translation.iter().any(|v| !v.is_finite()) {
                            return Err("lab locomotion eye translation non-finite".into());
                        }
                        Ok(OpenXrStereoGameplayPrepareResult {
                            snapshot: player.snapshot(),
                            eye_world_translation,
                            suppress_local_character: lab_active,
                        })
                    };
                unsafe {
                    renderer.submit_openxr_stereo_gameplay_frame(
                        host,
                        time,
                        &scene,
                        &settings,
                        Some(&mut prepare_snapshot),
                        None,
                        acquire_timeout,
                    )
                }
            } else {
                unsafe {
                    renderer.submit_openxr_stereo_gameplay_frame(
                        host,
                        time,
                        &scene,
                        &settings,
                        None,
                        None,
                        acquire_timeout,
                    )
                }
            }
        };
        #[cfg(not(feature = "native-jolt"))]
        let outcome = unsafe {
            renderer.submit_openxr_stereo_gameplay_frame(
                host,
                time,
                &scene,
                &settings,
                None,
                None,
                acquire_timeout,
            )
        };
        match outcome {
            Ok(OpenXrStereoGameplayOutcome::Presented) => counters.presented += 1,
            Ok(OpenXrStereoGameplayOutcome::Skipped) => {
                counters.skipped += 1;
                last_gameplay_tick = None;
            }
            Ok(OpenXrStereoGameplayOutcome::ImageWaitTimeout) => {
                counters.image_wait_timeouts += 1;
                #[cfg(feature = "native-jolt")]
                if let Some(player) = player.as_mut() {
                    reset_gameplay_tick_after_stale_frame(
                        &mut last_gameplay_tick,
                        player,
                        spawn_locomotion_yaw,
                    );
                } else {
                    last_gameplay_tick = None;
                }
                #[cfg(not(feature = "native-jolt"))]
                {
                    last_gameplay_tick = None;
                }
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
                last_gameplay_tick = None;
                #[cfg(feature = "native-jolt")]
                if let Some(player) = player.as_mut() {
                    let _ = player.advance(0.26, spawn_locomotion_yaw, [0.0, 0.0], false, false, false);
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

/// Windows opt-in `--vr` entry: load the platform OpenXR runtime, create `xr::Instance`, then
/// run [`run_openxr_gameplay_after_instance`] with a no-op continuation poll.
#[cfg(target_os = "windows")]
pub fn run_vr_launch(scene_kind: Option<GameSceneKind>) -> Result<(), String> {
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

    run_openxr_gameplay_after_instance(instance, scene_kind, || OpenXrPlatformPoll::Continue)
}

fn vulkan_openxr_error(error: VulkanOpenXrError) -> String {
    error.to_string()
}

#[cfg(test)]
mod thumbstick_mapping_tests {
    use super::*;

    fn close(a: [f64; 2], b: [f64; 2]) {
        assert!((a[0] - b[0]).abs() < 1e-6 && (a[1] - b[1]).abs() < 1e-6, "{a:?} vs {b:?}");
    }

    #[test]
    fn deadzone_zeros_small_deflection() {
        let out = apply_thumbstick_radial_deadzone([0.1, 0.0], THUMBSTICK_RADIAL_DEADZONE);
        assert_eq!(out, [0.0, 0.0]);
    }

    #[test]
    fn deadzone_preserves_direction_and_rescales_magnitude() {
        let v = apply_thumbstick_radial_deadzone([0.0, 1.0], THUMBSTICK_RADIAL_DEADZONE);
        assert!((v[0]).abs() < 1e-6);
        assert!((v[1] - 1.0).abs() < 1e-6);
        let diag = apply_thumbstick_radial_deadzone([1.0, 1.0], THUMBSTICK_RADIAL_DEADZONE);
        let len = (diag[0] * diag[0] + diag[1] * diag[1]).sqrt();
        assert!((len - 1.0).abs() < 1e-5);
    }

    #[test]
    fn invalid_components_neutralize() {
        assert_eq!(
            map_thumbstick_to_player_movement_axes([f32::NAN, 0.5]),
            [0.0, 0.0]
        );
        assert_eq!(
            map_thumbstick_to_player_movement_axes([0.5, f32::INFINITY]),
            [0.0, 0.0]
        );
    }

    #[test]
    fn maps_xy_to_strafe_and_forward_like_desktop_axes() {
        close(
            map_thumbstick_to_player_movement_axes([1.0, 0.0]),
            [1.0, 0.0],
        );
        let forward = map_thumbstick_to_player_movement_axes([0.0, 0.8]);
        assert!(forward[1] > 0.5 && forward[0].abs() < 1e-6);
    }

    #[test]
    fn spawn_yaw_matches_default_camera() {
        let scene = ActiveScene::new(GameSceneKind::LabRoom);
        assert!(
            (locomotion_yaw_degrees_from_scene_spawn(&scene) - scene.default_camera().yaw).abs()
                < 1e-9
        );
    }
}

#[cfg(test)]
mod locomotion_heading_tests {
    use super::*;
    use crate::presentation::{CameraView, EyeProjection};
    use crate::player::gameplay::GamePlayer;

    fn flat_camera_view(forward: [f64; 3]) -> CameraView {
        let right = {
            let mut r = forward[2];
            let mut x = -forward[0];
            let len = (r * r + x * x).sqrt();
            if len < 1e-10 {
                [1.0, 0.0, 0.0]
            } else {
                [x / len, 0.0, r / len]
            }
        };
        let up = [
            forward[1] * right[2] - forward[2] * right[1],
            forward[2] * right[0] - forward[0] * right[2],
            forward[0] * right[1] - forward[1] * right[0],
        ];
        CameraView {
            position: [0.0; 3],
            right,
            up,
            forward,
            projection: EyeProjection::from_angles(-0.5, 0.5, -0.5, 0.5).unwrap(),
        }
    }

    fn stereo_pair(forward: [f64; 3]) -> [CameraView; 2] {
        let view = flat_camera_view(forward);
        [view, view]
    }

    #[test]
    fn cardinal_headings_match_move_input_forward_axis() {
        let position = Vec3::new(0.0, 1.7, 0.0);
        let scenes_yaw = 0.0_f64;
        for (forward, label) in [
            ([1.0, 0.0, 0.0], "east"),
            ([0.0, 0.0, -1.0], "north"),
            ([-1.0, 0.0, 0.0], "west"),
            ([0.0, 0.0, 1.0], "south"),
        ] {
            let cameras = stereo_pair(forward);
            let yaw = locomotion_yaw_degrees_from_stereo_cameras(
                &cameras,
                position,
                None,
                scenes_yaw,
            );
            let input = MoveInput::from_axes(position, None, yaw, 1.0, 0.0, false, true);
            let flat = input
                .forward
                .sub(input.up.scale(input.forward.dot(input.up)))
                .normalize();
            let head = Vec3::new(forward[0], forward[1], forward[2])
                .sub(input.up.scale(Vec3::new(forward[0], forward[1], forward[2]).dot(input.up)))
                .normalize();
            assert!(
                flat.dot(head) > 0.999,
                "{label}: move forward {flat:?} vs head tangent {head:?} at yaw {yaw}"
            );
        }
    }

    #[test]
    fn near_vertical_forward_falls_back_to_spawn_yaw() {
        let scene = ActiveScene::new(GameSceneKind::LabRoom);
        let spawn_yaw = locomotion_yaw_degrees_from_scene_spawn(&scene);
        let cameras = stereo_pair([0.0, 1.0, 0.0]);
        let yaw = locomotion_yaw_degrees_from_stereo_cameras(
            &cameras,
            Vec3::new(0.0, 1.0, 0.0),
            None,
            spawn_yaw,
        );
        assert!(
            (yaw - spawn_yaw).abs() < 1e-9,
            "vertical gaze should keep spawn yaw {spawn_yaw}, got {yaw}"
        );
    }

    #[test]
    fn cyclops_averages_stereo_forward() {
        let left = flat_camera_view([1.0, 0.0, 0.0]);
        let right = flat_camera_view([0.0, 0.0, -1.0]);
        let f = cyclops_forward(&[left, right]);
        let len = (f[0] * f[0] + f[2] * f[2]).sqrt();
        assert!(len > 1e-6);
        assert!((f[0] / len - std::f64::consts::FRAC_1_SQRT_2).abs() < 1e-6);
        assert!((-f[2] / len - std::f64::consts::FRAC_1_SQRT_2).abs() < 1e-6);
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn reset_gameplay_tick_clears_accumulator() {
        let scene = ActiveScene::new(GameSceneKind::LabRoom);
        let mut player = GamePlayer::new(&scene)
            .expect("construct")
            .expect("lab player");
        let _ = player.advance(1.0 / 60.0, 0.0, [1.0, 0.0], false, true, true);
        let mut tick = Some(Instant::now());
        reset_gameplay_tick_after_stale_frame(&mut tick, &mut player, 0.0);
        assert!(tick.is_none());
        let _ = player.advance(1.0 / 60.0, 0.0, [0.0, 0.0], false, true, false);
    }
}

#[cfg(test)]
mod lifecycle_decision_tests {
    use super::*;

    #[test]
    fn ready_begin_suppressed_when_shutdown_latched() {
        assert!(!openxr_ready_may_begin_session(false, true, false));
        assert!(!openxr_ready_may_begin_session(false, true, true));
    }

    #[test]
    fn ready_begin_suppressed_when_shutdown_pending_or_running() {
        assert!(!openxr_ready_may_begin_session(true, false, false));
        assert!(!openxr_ready_may_begin_session(false, false, true));
        assert!(openxr_ready_may_begin_session(false, false, false));
    }

    #[test]
    fn stereo_submit_blocked_while_draining_shutdown() {
        assert!(!openxr_stereo_may_submit(true, false, true, false));
        assert!(!openxr_stereo_may_submit(true, false, false, true));
        assert!(!openxr_stereo_may_submit(false, false, false, false));
        assert!(!openxr_stereo_may_submit(true, true, false, false));
        assert!(openxr_stereo_may_submit(true, false, false, false));
    }
}

#[cfg(all(test, target_os = "windows"))]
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

#[cfg(test)]
mod lab_anchor_tests {
    use super::*;
    use crate::camera::Camera;
    use crate::scene::player_shape;

    #[test]
    fn legacy_anchor_matches_default_camera_pose() {
        let scene = ActiveScene::new(GameSceneKind::LabRoom);
        let legacy = world_from_local_legacy_for_scene(&scene).unwrap();
        let camera = scene.default_camera();
        let basis = camera.basis_for_scene(&scene);
        let expected =
            RigidPose::looking_at(
                [camera.pos.x, camera.pos.y, camera.pos.z],
                [basis.forward.x, basis.forward.y, basis.forward.z],
                [basis.up.x, basis.up.y, basis.up.z],
            )
            .unwrap();
        let legacy_p = legacy.position();
        let expected_p = expected.position();
        assert!((legacy_p[0] - expected_p[0]).abs() < 1e-9);
        assert!((legacy_p[1] - expected_p[1]).abs() < 1e-9);
        assert!((legacy_p[2] - expected_p[2]).abs() < 1e-9);
    }

    #[test]
    fn first_person_anchor_uses_capsule_spawn_plus_eye_height() {
        let scene = ActiveScene::new(GameSceneKind::LabRoom);
        let capsule = scene.render_origin().add(
            match &scene {
                ActiveScene::LabRoom(lab) => lab.player_center,
                _ => panic!("lab only"),
            },
        );
        let fp = world_from_local_first_person_lab(capsule, &scene).unwrap();
        let fp_p = fp.position();
        let expected_y = capsule.y + (Camera::at_lab_spawn().pos.y - player_shape::RADIUS);
        assert!((fp_p[1] - expected_y).abs() < 1e-9);
        let legacy = world_from_local_legacy_for_scene(&scene).unwrap();
        assert!(
            (fp_p[1] - legacy.position()[1]).abs() < 1e-9,
            "at spawn, eye height should match default_camera eye"
        );
    }

    #[test]
    fn lab_locomotion_inactive_without_game_player() {
        let scene = ActiveScene::new(GameSceneKind::LabRoom);
        assert!(!openxr_lab_self_locomotion_active(&scene, None));
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn lab_locomotion_requires_env_and_player() {
        use crate::player::gameplay::GamePlayer;
        let scene = ActiveScene::new(GameSceneKind::LabRoom);
        let player = GamePlayer::new(&scene).unwrap().unwrap();
        let prev = std::env::var(ENV_OPENXR_LAB_LOCOMOTION).ok();
        std::env::set_var(ENV_OPENXR_LAB_LOCOMOTION, "1");
        assert!(openxr_lab_self_locomotion_active(&scene, Some(&player)));
        std::env::remove_var(ENV_OPENXR_LAB_LOCOMOTION);
        assert!(!openxr_lab_self_locomotion_active(&scene, Some(&player)));
        if let Some(value) = prev {
            std::env::set_var(ENV_OPENXR_LAB_LOCOMOTION, value);
        }
    }

    #[test]
    fn lab_locomotion_inactive_for_non_lab_scene() {
        let scene = ActiveScene::new(GameSceneKind::Orbit);
        assert!(!openxr_lab_self_locomotion_active(&scene, None));
    }
}
