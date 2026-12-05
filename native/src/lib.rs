mod camera;
mod character;
mod cli;
mod constants;
mod gfx;
mod input;
mod math;
pub mod physics;
mod platform;
mod player;
/// Backend-neutral XR pose / asymmetric projection / controller ABI (CPU only).
/// Optional frame adapter: `platform::openxr_frame` with `--features openxr-frame` (Windows or Android lib compile).
/// Opt-in Android loader/HMD diagnostic: `platform::android_openxr` with `--features openxr-android`.
/// Opt-in Android OpenXR gameplay Activity host: `platform::android_openxr` with `--features openxr-android-gameplay`.
/// Opt-in Windows VR host only: `gfx::openxr_gameplay_host` with `--features openxr-vulkan`.
/// Mono desktop default unchanged when `--vr` is absent.
pub mod presentation;
mod rocket;
mod scene;
mod settings;
mod touch;
mod ui;
pub mod world;

#[cfg(all(test, feature = "native-jolt"))]
#[path = "scene/rocket_contact_tests.rs"]
mod rocket_contact_tests;

use std::sync::Arc;
use std::time::Instant;

use winit::application::ApplicationHandler;
use winit::event::{DeviceEvent, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, DeviceEvents, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowAttributes, WindowId};

#[cfg(target_os = "ios")]
static IOS_ATTACH_VIEW: std::sync::OnceLock<unsafe extern "C" fn(*mut std::ffi::c_void)> =
    std::sync::OnceLock::new();

use camera::Camera;
use cli::parse_native_launch_args;
use input::InputState;
use scene::{ActiveScene, GameSceneKind};
use settings::Settings;
use ui::{
    draw_hud, draw_loading, draw_play_overlay, draw_scene_menu, draw_settings, HudStats, UiActions,
};

#[derive(Clone, Copy, PartialEq, Eq)]
enum AppMode {
    SceneMenu,
    Loading,
    Playing,
}

const BMNG_DESCENT_QA_LAT_RAD: f64 = 23_f64.to_radians();
/// Degrees below sphere tangent horizon (overview `near_horizon` QA offset).
const BMNG_DESCENT_OBLIQUE_PITCH_DEG: f64 = -0.85;
const BMNG_DESCENT_DURATION_SECS: f64 = 35.0;
/// Vulkan descent witness: first z3 publication ~+9 s after ray readiness on the moving route.
const BMNG_DESCENT_Z3_NOMINAL_SECS: f64 = 9.0;
/// Bounded wait after returned Orbit gameplay for canonical cloud present (not compile-only).
const ORBIT_REENTRY_WAIT_CLOUD_QA_TIMEOUT_SECS: u64 = 120;

fn orbit_reentry_qa_requested() -> bool {
    cfg!(target_os = "windows")
        && std::env::var("AIR_NATIVE_ORBIT_REENTRY_QA").as_deref() == Ok("1")
}

fn orbit_reentry_wait_cloud_qa_requested() -> bool {
    orbit_reentry_qa_requested()
        && std::env::var("AIR_NATIVE_ORBIT_REENTRY_WAIT_CLOUD_QA").as_deref() == Ok("1")
}

fn bmng_descent_oblique_requested() -> bool {
    cfg!(target_os = "windows")
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_OBLIQUE").as_deref() == Ok("1")
}

/// Windows LIVE fixed-horizon QA: optional limb ROI pro readback (gbufHit0 + atmosphere in/out)
/// on the single PNG shot submit; see `AIR_NATIVE_BMNG_DESCENT_FIXED_LIMB_ROI=1`.
fn bmng_descent_fixed_horizon_requested() -> bool {
    cfg!(target_os = "windows")
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_QA").as_deref() == Ok("1")
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON").as_deref() == Ok("1")
        && bmng_descent_oblique_requested()
}

fn bmng_descent_fixed_atmosphere_off_requested() -> bool {
    cfg!(target_os = "windows")
        && bmng_descent_fixed_horizon_requested()
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_ATMOSPHERE_OFF").as_deref() == Ok("1")
}

fn bmng_descent_fixed_post_optics_off_requested() -> bool {
    cfg!(target_os = "windows")
        && bmng_descent_fixed_horizon_requested()
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_POST_OPTICS_OFF").as_deref() == Ok("1")
}

fn bmng_descent_apply_fixed_horizon_render_settings(base: &Settings) -> Settings {
    let mut settings = base.clone();
    if bmng_descent_fixed_atmosphere_off_requested() {
        settings.enable_atmosphere = false;
    }
    if bmng_descent_fixed_post_optics_off_requested() {
        settings.motion_blur = 0.0;
        settings.dof_mode = 0.0;
        settings.enable_lens_ghosts = false;
        settings.enable_lens_streak = false;
        settings.compute_sharpness = 0.0;
        settings.glow_strength = 0.0;
    }
    settings
}

fn bmng_descent_altitude_at_elapsed_secs(elapsed_secs: f64) -> f64 {
    let t = (elapsed_secs / BMNG_DESCENT_DURATION_SECS).clamp(0.0, 1.0);
    40_000_000_f64 * (10.0_f64 / 40_000_000_f64).powf(t)
}

fn bmng_descent_fixed_altitude_m() -> f64 {
    if let Ok(raw) = std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_ALTITUDE_M") {
        if let Ok(value) = raw.parse::<f64>() {
            if value.is_finite() && value > 0.0 {
                return value;
            }
        }
    }
    bmng_descent_altitude_at_elapsed_secs(BMNG_DESCENT_Z3_NOMINAL_SECS)
}

fn bmng_descent_radial_position(center: math::Vec3, altitude: f64) -> math::Vec3 {
    let radial = math::Vec3::new(0.0, BMNG_DESCENT_QA_LAT_RAD.sin(), BMNG_DESCENT_QA_LAT_RAD.cos());
    center.add(radial.scale(constants::BODY_RADIUS + altitude))
}

fn bmng_descent_distance_from_center(pos: math::Vec3, center: math::Vec3) -> f64 {
    pos.sub(center).length()
}

fn bmng_descent_tangent_pitch_deg(pos: math::Vec3, center: math::Vec3) -> f64 {
    let ratio = (constants::BODY_RADIUS / bmng_descent_distance_from_center(pos, center)).clamp(0.0, 1.0);
    -ratio.acos().to_degrees()
}

fn bmng_descent_oblique_pitch_deg(pos: math::Vec3, center: math::Vec3) -> f64 {
    bmng_descent_tangent_pitch_deg(pos, center) + BMNG_DESCENT_OBLIQUE_PITCH_DEG
}

fn bmng_descent_oblique_look_dir(pos: math::Vec3, center: math::Vec3) -> math::Vec3 {
    let up = math::Vec3::body_up(pos, center);
    let (east, _) = math::Vec3::tangent_basis(up);
    let horizontal = east.normalize();
    let ratio = (constants::BODY_RADIUS / bmng_descent_distance_from_center(pos, center)).clamp(0.0, 1.0);
    let alpha = ratio.acos() + (-BMNG_DESCENT_OBLIQUE_PITCH_DEG).to_radians();
    horizontal
        .scale(alpha.cos())
        .sub(up.scale(alpha.sin()))
        .normalize()
}

fn bmng_descent_tangent_look_dir(pos: math::Vec3, center: math::Vec3) -> math::Vec3 {
    let up = math::Vec3::body_up(pos, center);
    let (east, _) = math::Vec3::tangent_basis(up);
    let horizontal = east.normalize();
    let alpha = (constants::BODY_RADIUS / bmng_descent_distance_from_center(pos, center))
        .clamp(0.0, 1.0)
        .acos();
    horizontal
        .scale(alpha.cos())
        .sub(up.scale(alpha.sin()))
        .normalize()
}

fn bmng_descent_ray_closest_center_distance(
    pos: math::Vec3,
    dir: math::Vec3,
    center: math::Vec3,
) -> f64 {
    let oc = pos.sub(center);
    let t = -oc.dot(dir);
    pos.add(dir.scale(t)).sub(center).length()
}

fn bmng_descent_camera_aim(pos: math::Vec3, center: math::Vec3, oblique: bool) -> (math::Vec3, math::Vec3) {
    if oblique {
        let look_dir = bmng_descent_oblique_look_dir(pos, center);
        let target = pos.add(look_dir.scale(constants::BODY_RADIUS));
        (target, center)
    } else {
        (center, center)
    }
}

struct App {
    window: Option<Arc<Window>>,
    gpu: Option<gfx::GpuRenderer>,
    ui: Option<ui::UiLayer>,
    input: InputState,
    mode: AppMode,
    scene: Option<ActiveScene>,
    camera: Camera,
    settings: Settings,
    settings_open: bool,
    last_frame: Instant,
    start: Instant,
    fps: f32,
    fps_samples: f32,
    last_speed: f64,
    pending_scene: Option<ActiveScene>,
    /// Desktop `--scene` request; applied once after the first GPU surface is ready.
    startup_scene: Option<GameSceneKind>,
    #[cfg(feature = "native-jolt")]
    startup_earth_site: Option<String>,
    #[cfg(feature = "native-jolt")]
    earth_site_request: Option<std::sync::mpsc::Receiver<Result<scene::PlanetScene, String>>>,
    #[cfg(feature = "native-jolt")]
    etopo_contact_stream: Option<scene::earth::etopo_contact_stream::EtopoContactStream>,
    #[cfg(feature = "native-jolt")]
    etopo_stream_generation: u64,
    #[cfg(feature = "native-jolt")]
    etopo_qa_crossings_left: u8,
    bmng_descent_enabled: bool,
    bmng_descent_started: Option<Instant>,
    orbit_reentry_qa_frames: Option<u32>,
    orbit_reentry_wait_cloud_qa: bool,
    orbit_reentry_wait_cloud_deadline: Option<Instant>,
    loading_started: Option<Instant>,
    player: Option<player::gameplay::GamePlayer>,
    rocket: Option<rocket::GameRocket>,
    gameplay_error: Option<String>,
}

impl App {
    fn suspend_surface(&mut self) {
        self.input = InputState::default();
        #[cfg(target_os = "android")]
        {
            if let Some(gpu) = self.gpu.as_mut() {
                if gpu.detach_presentation_for_suspend().is_ok() {
                    self.ui = None;
                    self.window = None;
                    self.last_frame = Instant::now();
                    return;
                }
            }
        }
        self.ui = None;
        self.gpu = None;
        self.window = None;
        self.last_frame = Instant::now();
    }

    /// After GPU presentation exists, restore gameplay without resetting a warm scene graph (Android HOT).
    fn resume_retained_scene_after_gpu_ready(&mut self, hot_presentation: bool) {
        if self.mode == AppMode::Playing {
            if let (Some(gpu), Some(scene)) = (self.gpu.as_mut(), self.scene.as_ref()) {
                if hot_presentation {
                    if !gpu.is_ray_ready() {
                        gpu.start_ray_warmup();
                    }
                    return;
                }
                if let Err(error) = gpu.load_scene(scene, &self.settings) {
                    self.gameplay_error = Some(error);
                    self.return_to_menu();
                    return;
                }
                if !gpu.is_ray_ready() {
                    gpu.start_ray_warmup();
                }
            }
        } else if self.mode == AppMode::Loading {
            if let Some(scene) = self.pending_scene.take() {
                self.prepare_scene_load(scene);
            }
        }
    }

    fn new(startup_scene: Option<GameSceneKind>) -> Self {
        let now = Instant::now();
        Self {
            window: None,
            gpu: None,
            ui: None,
            input: InputState::default(),
            mode: AppMode::SceneMenu,
            scene: None,
            camera: Camera::at_lab_spawn(),
            settings: Settings::default(),
            settings_open: false,
            last_frame: now,
            start: now,
            fps: 0.0,
            fps_samples: 0.0,
            last_speed: 0.0,
            pending_scene: None,
            startup_scene,
            #[cfg(feature = "native-jolt")]
            startup_earth_site: None,
            #[cfg(feature = "native-jolt")]
            earth_site_request: None,
            #[cfg(feature = "native-jolt")]
            etopo_contact_stream: None,
            #[cfg(feature = "native-jolt")]
            etopo_stream_generation: 0,
            #[cfg(feature = "native-jolt")]
            etopo_qa_crossings_left: 0,
            bmng_descent_enabled: cfg!(target_os = "windows")
                && startup_scene == Some(GameSceneKind::Planet)
                && std::env::var("AIR_NATIVE_BMNG_DESCENT_QA").as_deref() == Ok("1"),
            bmng_descent_started: None,
            orbit_reentry_qa_frames: (startup_scene == Some(GameSceneKind::Orbit)
                && orbit_reentry_qa_requested())
            .then_some(0),
            orbit_reentry_wait_cloud_qa: startup_scene == Some(GameSceneKind::Orbit)
                && orbit_reentry_wait_cloud_qa_requested(),
            orbit_reentry_wait_cloud_deadline: None,
            loading_started: None,
            player: None,
            rocket: None,
            gameplay_error: None,
        }
    }

    fn warmup_elapsed_secs(&self) -> f32 {
        self.gpu
            .as_ref()
            .and_then(|g| g.ray_warmup_started_at())
            .map(|t| t.elapsed().as_secs_f32())
            .or_else(|| self.loading_started.map(|t| t.elapsed().as_secs_f32()))
            .unwrap_or(0.0)
    }

    fn begin_scene_load(&mut self, kind: GameSceneKind) {
        #[cfg(feature = "native-jolt")]
        if kind == GameSceneKind::Planet {
            if let Some(site) = self.startup_earth_site.take() {
                self.prepare_earth_site_async(move || {
                    use world::fine_relief_tiles::{select_site_tiles_root, FINE_RELIEF_PACK_REL};
                    let packaged = platform::assets::discover()?.resolve(FINE_RELIEF_PACK_REL)?;
                    let external =
                        std::env::var_os("AIR_NATIVE_ETOPO_DATA_ROOT").map(std::path::PathBuf::from);
                    let root = select_site_tiles_root(&packaged, external.as_deref())?;
                    log::info!(
                        "Earth site {site}: {}",
                        if root.is_some() {
                            "local ETOPO60 detail"
                        } else {
                            "global coarse relief"
                        }
                    );
                    scene::PlanetScene::etopo_qa_spawn_with_tiles(&site, None, root.as_deref())
                });
                return;
            }
        }
        self.prepare_scene_load(ActiveScene::new(kind));
    }

    #[cfg(feature = "native-jolt")]
    fn prepare_earth_site_async(
        &mut self,
        prepare: impl FnOnce() -> Result<scene::PlanetScene, String> + Send + 'static,
    ) {
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        match std::thread::Builder::new()
            .name("air-earth-site".into())
            .spawn(move || {
                let _ = send.send(prepare());
            }) {
            Ok(_) => {
                self.earth_site_request = Some(receive);
                self.loading_started = Some(Instant::now());
                self.mode = AppMode::Loading;
            }
            Err(error) => self.fail_earth_site(error.to_string()),
        }
    }

    #[cfg(feature = "native-jolt")]
    fn poll_earth_site(&mut self) {
        use std::sync::mpsc::TryRecvError;
        let Some(request) = &self.earth_site_request else {
            return;
        };
        let result = match request.try_recv() {
            Ok(result) => result,
            Err(TryRecvError::Empty) => return,
            Err(TryRecvError::Disconnected) => Err("Earth site worker disconnected".into()),
        };
        self.earth_site_request = None;
        match result {
            Ok(planet) => self.prepare_scene_load(ActiveScene::Planet(planet)),
            Err(error) => self.fail_earth_site(error),
        }
    }

    #[cfg(feature = "native-jolt")]
    fn fail_earth_site(&mut self, error: String) {
        log::error!("Earth site admission: {error}");
        self.gameplay_error = Some(error);
        self.return_to_menu();
    }

    fn prepare_scene_load(&mut self, scene: ActiveScene) {
        #[cfg(feature = "native-jolt")]
        {
            self.earth_site_request = None;
            self.etopo_stream_generation = self.etopo_stream_generation.saturating_add(1);
            self.etopo_contact_stream = None;
        }
        self.input.reset_touch();
        let settings = scene.default_settings();
        if let Some(gpu) = self.gpu.as_mut() {
            if let Err(error) = gpu.load_scene(&scene, &settings) {
                log::error!("Scene data admission: {error}");
                self.gameplay_error = Some(error);
                self.return_to_menu();
                return;
            }
            if gpu.is_ray_ready() {
                self.finish_enter_scene(scene);
                return;
            }
            gpu.start_ray_warmup();
        }
        self.pending_scene = Some(scene);
        self.loading_started = Some(Instant::now());
        self.mode = AppMode::Loading;
    }

    fn finish_enter_scene(&mut self, scene: ActiveScene) {
        let kind = scene.kind();
        self.input.reset_touch();
        self.settings = scene.default_settings();
        self.camera = scene.default_camera();
        self.gameplay_error = None;
        self.rocket = None;
        if kind == GameSceneKind::Rocket {
            self.player = None;
            match rocket::GameRocket::new() {
                Ok(rocket) => self.rocket = Some(rocket),
                Err(error) => {
                    self.gameplay_error = Some(error);
                    self.return_to_menu();
                    return;
                }
            }
        } else {
            match player::gameplay::GamePlayer::new(&scene) {
                Ok(player) => self.player = player,
                Err(error) => {
                    log::error!("Game physics startup: {error}");
                    self.gameplay_error = Some(error);
                    self.return_to_menu();
                    return;
                }
            }
        }
        if self.player.is_some() {
            self.camera.mode = camera::CameraMode::Ball;
        }
        self.settings_open = false;
        self.input.release_pointer_lock();
        if let Some(window) = &self.window {
            self.input.apply_pointer(window);
        }
        if let Some(gpu) = self.gpu.as_mut() {
            if let Err(error) = gpu.load_scene(&scene, &self.settings) {
                log::error!("Scene data admission: {error}");
                self.gameplay_error = Some(error);
                self.return_to_menu();
                return;
            }
        }
        self.scene = Some(scene);
        #[cfg(feature = "native-jolt")]
        self.begin_etopo_contact_stream_if_needed();
        self.mode = AppMode::Playing;
        self.pending_scene = None;
        self.loading_started = None;
    }

    #[cfg(feature = "native-jolt")]
    fn begin_etopo_contact_stream_if_needed(&mut self) {
        let Some(ActiveScene::Planet(planet)) = self.scene.as_ref() else {
            return;
        };
        if !planet.is_desktop_earth_site() {
            return;
        }
        match scene::earth::etopo_contact_stream::EtopoContactStream::begin(
            planet,
            self.etopo_stream_generation,
        ) {
            Ok(stream) => {
                self.etopo_contact_stream = Some(stream);
                self.etopo_qa_crossings_left =
                    if scene::earth::etopo_contact_stream::walk_qa_enabled() { 2 } else { 0 };
            }
            Err(error) => log::warn!("ETOPO contact stream disabled: {error}"),
        }
    }

    #[cfg(feature = "native-jolt")]
    fn poll_etopo_contact_stream(&mut self) {
        let Some(stream) = self.etopo_contact_stream.as_mut() else {
            return;
        };
        let scene_render_origin = match self.scene.as_ref() {
            Some(ActiveScene::Planet(planet)) if planet.is_desktop_earth_site() => planet.render_origin,
            _ => {
                self.etopo_contact_stream = None;
                return;
            }
        };
        let Some(player_world) = self.player.as_ref().map(|player| player.position) else {
            return;
        };
        stream.note_player_world(player_world);
        if let Some(result) = stream.poll_ready() {
            if let Err(error) = result {
                log::warn!("ETOPO contact worker: {error}");
            }
        }
        let Some(mut patch) = stream.take_publishable(player_world) else {
            return;
        };
        let sample_local = player_world.sub(scene_render_origin);
        if let Err(error) = scene::earth::etopo_contact_stream::validate_contact_publication(
            &patch.packet,
            patch.scene_render_origin,
            &patch.jolt,
            sample_local,
        ) {
            log::warn!("ETOPO contact publication rejected: {error}");
            patch.publish_attempts = patch.publish_attempts.saturating_add(1);
            stream.restore_unpublished(patch);
            return;
        }
        let jolt = patch.jolt.clone();
        let packet = patch.packet.clone();
        let publish = |player: &mut player::gameplay::GamePlayer| {
            player.replace_etopo_contact_terrain(jolt)
        };
        let published = if let Some(gpu) = self.gpu.as_mut() {
            if let Some(player) = self.player.as_mut() {
                gpu.replace_earth_site_contact_terrain(&packet, || publish(player))
            } else {
                Err("ETOPO contact publication requires live player".into())
            }
        } else {
            Err("ETOPO contact publication requires GPU owner".into())
        };
        if let Err(error) = published {
            log::warn!("ETOPO contact publication rejected: {error}");
            patch.publish_attempts = patch.publish_attempts.saturating_add(1);
            stream.restore_unpublished(patch);
            return;
        }
        if let Some(ActiveScene::Planet(planet)) = self.scene.as_mut() {
            scene::earth::etopo_contact_stream::apply_prepared_to_planet(planet, &patch);
        }
        stream.acknowledge_publication(&patch);
        if self.etopo_qa_crossings_left > 0 {
            let gap = self.player.as_ref().and_then(player::gameplay::GamePlayer::etopo_contact_support_gap);
            if let Some(gap) = gap.filter(|gap| gap.abs() < 0.05) {
                self.etopo_qa_crossings_left -= 1;
                log::info!("ETOPO QA walk crossing {} accepted, support gap {:.4} m, fine={} key={:?}",
                    2 - self.etopo_qa_crossings_left, gap, patch.fine_source, patch.fine_key);
            } else {
                self.etopo_qa_crossings_left = 0;
                log::error!("ETOPO QA walk lost terrain support: {gap:?}");
            }
        }
    }

    fn poll_ray_warmup(&mut self) {
        let became_ready = self
            .gpu
            .as_mut()
            .map(|gpu| gpu.poll_ray_warmup())
            .unwrap_or(false);

        if became_ready {
            if let Some(scene) = self.pending_scene.take() {
                self.finish_enter_scene(scene);
            } else if let Some(window) = &self.window {
                window.set_title("gl — native (wgpu)");
            }
        }
    }

    fn return_to_menu(&mut self) {
        self.input.reset_touch();
        self.player = None;
        self.rocket = None;
        if let Some(gpu) = self.gpu.as_mut() {
            gpu.cancel_queued_warmup();
        }
        self.mode = AppMode::SceneMenu;
        self.settings_open = false;
        self.pending_scene = None;
        self.loading_started = None;
        #[cfg(feature = "native-jolt")]
        {
            self.earth_site_request = None;
            self.etopo_stream_generation = self.etopo_stream_generation.saturating_add(1);
            if let Some(stream) = self.etopo_contact_stream.as_mut() {
                stream.invalidate(self.etopo_stream_generation);
            }
            self.etopo_contact_stream = None;
        }
        self.input.release_pointer_lock();
    }

    fn toggle_camera(&mut self) {
        self.input.reset_touch();
        if let Some(rocket) = &mut self.rocket {
            rocket.following = !rocket.following;
            if rocket.following {
                if let Some(scene) = &self.scene {
                    let frame = rocket.snapshot();
                    let s = frame.state;
                    self.camera.look_at(
                        scene
                            .body_center_world()
                            .add(math::Vec3::new(s[1], s[2], s[3])),
                        scene.body_center_world(),
                    );
                }
            }
            if let Some(gpu) = &mut self.gpu {
                gpu.note_camera_moved();
            }
            return;
        }
        if self.player.is_none() {
            return;
        }
        self.camera.mode = match self.camera.mode {
            camera::CameraMode::Free => camera::CameraMode::Ball,
            camera::CameraMode::Ball => camera::CameraMode::Free,
        };
        if let Some(gpu) = &mut self.gpu {
            gpu.note_camera_moved();
        }
    }

    fn apply_mouse_from_input(&mut self) {
        if self.mode != AppMode::Playing || !self.input.mouse_look {
            return;
        }
        let (dx, dy) = self.input.take_mouse_look_delta();
        if dx.abs() + dy.abs() < 1e-6 {
            return;
        }
        self.camera.apply_mouse_look(dx as f64, dy as f64);
        if let Some(window) = &self.window {
            window.request_redraw();
        }
    }

    fn update_frame(&mut self, event_loop: &ActiveEventLoop) {
        let touch_look = self.input.take_touch_look_delta();
        if self.mode == AppMode::Playing && !self.settings_open {
            self.camera.apply_mouse_look(touch_look[0], touch_look[1]);
        }
        let now = Instant::now();
        let frame_dt = (now - self.last_frame).as_secs_f64();
        let dt = frame_dt.min(0.05);
        if frame_dt > 1e-6 {
            let instant_fps = (1.0 / frame_dt as f32).min(1000.0);
            self.fps_samples = self.fps_samples * 0.9 + instant_fps * 0.1;
            self.fps = self.fps_samples;
        }
        self.last_frame = now;

        self.poll_ray_warmup();
        #[cfg(feature = "native-jolt")]
        self.poll_earth_site();

        if self.mode == AppMode::Playing {
            if self.input.take_camera_toggle() && !self.settings_open {
                self.toggle_camera();
            }
            if self.input.take_tab() {
                self.settings_open = !self.settings_open;
                self.input.reset_touch();
                if self.settings_open {
                    self.input.release_mouse_look();
                }
            }
            if self.input.take_m() {
                self.return_to_menu();
            }
            if self.input.take_bracket_left() {
                self.settings.fov = (self.settings.fov - 2.0).max(60.0);
            }
            if self.input.take_bracket_right() {
                self.settings.fov = (self.settings.fov + 2.0).min(140.0);
            }
            if self.input.scroll_y.abs() > 0.0 && self.settings_open {
                self.settings.fov =
                    (self.settings.fov + self.input.scroll_y * 2.0).clamp(60.0, 140.0);
            }

            if let Some(scene) = self.scene.as_ref() {
                let prev_pos = self.camera.pos;
                if !self.settings_open {
                    if let Some(rocket) = &self.rocket {
                        let mut omit = vec![];
                        if rocket.steering {
                            omit.extend([
                                KeyCode::ArrowUp,
                                KeyCode::ArrowDown,
                                KeyCode::ArrowLeft,
                                KeyCode::ArrowRight,
                                KeyCode::Space,
                                KeyCode::KeyW,
                                KeyCode::KeyS,
                            ]);
                        }
                        if rocket.following {
                            omit.extend([
                                KeyCode::KeyW,
                                KeyCode::KeyA,
                                KeyCode::KeyS,
                                KeyCode::KeyD,
                                KeyCode::Space,
                            ]);
                        }
                        self.camera
                            .update(&self.input.filtered_keys(&omit), dt, scene);
                    } else {
                        self.camera.update(&self.input, dt, scene);
                    }
                }
                if let Some(rocket) = &mut self.rocket {
                    let pitch = if rocket.steering {
                        f64::from(self.input.is_down(KeyCode::ArrowUp) as u8)
                            - f64::from(self.input.is_down(KeyCode::ArrowDown) as u8)
                    } else {
                        0.
                    };
                    let yaw = if rocket.steering {
                        f64::from(self.input.is_down(KeyCode::ArrowRight) as u8)
                            - f64::from(self.input.is_down(KeyCode::ArrowLeft) as u8)
                    } else {
                        0.
                    };
                    let active = !self.settings_open
                        && self
                            .window
                            .as_ref()
                            .is_some_and(|window| window.has_focus());
                    if self.input.take_engine_toggle()&&active {
                        self.input.keys.remove(&KeyCode::Space);
                        self.input.keys.remove(&KeyCode::KeyW);
                        if let Err(error)=rocket.toggle_engine() {self.gameplay_error=Some(error);}
                    }
                    if active&&rocket.steering&&frame_dt<=0.25 {
                        let axis=f64::from(self.input.is_down(KeyCode::KeyW) as u8)-f64::from(self.input.is_down(KeyCode::KeyS) as u8);
                        if let Err(error)=rocket.adjust_throttle(axis,frame_dt) {self.gameplay_error=Some(error);}
                    }
                    if let Err(error) = rocket.advance(
                        frame_dt,
                        pitch,
                        yaw,
                        rocket.steering && self.input.is_down(KeyCode::Space),
                        active,
                    ) {
                        self.gameplay_error = Some(error);
                    }
                    if rocket.following {
                        let s = rocket.snapshot().state;
                        let target = scene
                            .body_center_world()
                            .add(math::Vec3::new(s[1], s[2], s[3]));
                        self.camera.pos = target.sub(
                            self.camera
                                .basis_for_scene(scene)
                                .forward
                                .scale(rocket.distance),
                        );
                    }
                }
                if let Some(player) = &mut self.player {
                    let jump = self.input.take_jump();
                    #[cfg(feature = "native-jolt")]
                    let qa_walk = self.etopo_contact_stream.is_some() && self.etopo_qa_crossings_left > 0;
                    #[cfg(not(feature = "native-jolt"))]
                    let qa_walk = false;
                    if let Err(error) = player.advance(
                        frame_dt,
                        if qa_walk { 0.0 } else { self.camera.yaw },
                        if qa_walk { [0.0, 1.0] } else { self.input.movement_axes() },
                        qa_walk || input::key_shift(&self.input),
                        qa_walk || (self.camera.mode == camera::CameraMode::Ball && !self.settings_open),
                        jump,
                    ) {
                        log::error!("Game physics step: {error}");
                        self.gameplay_error = Some(error);
                    }
                    if self.camera.mode == camera::CameraMode::Ball {
                        self.camera
                            .follow_player(player.position, player.up(), scene);
                    }
                } else {
                    self.input.take_jump();
                }
                let moved = self.camera.pos.sub(prev_pos);
                self.last_speed = if dt > 0.0 { moved.length() / dt } else { 0.0 };
                #[cfg(feature = "native-jolt")]
                self.poll_etopo_contact_stream();
            }
            if self.gameplay_error.is_some() {
                self.return_to_menu();
            }
        }

        if let Some(window) = &self.window {
            self.input.apply_pointer(window);
            self.input.end_frame();
        }

        // Keep event loop alive during compile — main thread never blocks.
        // iOS uses WaitUntil in about_to_wait so UIKit can present between ticks.
        #[cfg(not(target_os = "ios"))]
        event_loop.set_control_flow(ControlFlow::Poll);
    }

    fn render_frame(&mut self, event_loop: &ActiveEventLoop) {
        self.apply_mouse_from_input();
        let elapsed = self.start.elapsed().as_secs_f32();
        let draw_scene = self.mode == AppMode::Playing;
        #[cfg(feature = "native-jolt")]
        let preparing_earth = self.earth_site_request.is_some();
        #[cfg(not(feature = "native-jolt"))]
        let preparing_earth = false;
        let warmup_elapsed = if preparing_earth {
            self.loading_started
                .map_or(0.0, |time| time.elapsed().as_secs_f32())
        } else {
            self.warmup_elapsed_secs()
        };
        let loading_failed = self
            .gpu
            .as_ref()
            .filter(|_| !preparing_earth)
            .and_then(|gpu| gpu.ray_warmup_failed())
            .map(str::to_owned);
        let ray_ready = self.gpu.as_ref().is_some_and(|g| g.is_ray_ready());
        let shader_rows = self
            .gpu
            .as_ref()
            .map(|g| g.shader_rows())
            .unwrap_or_default();
        let shader_error = self
            .gpu
            .as_ref()
            .and_then(|g| g.shader_error())
            .map(str::to_owned);
        let shader_error = self.gameplay_error.clone().or(shader_error);
        let snapshot = self.player.as_ref().map(|p| p.snapshot());
        let rocket_snapshot = self.rocket.as_ref().map(|r| r.snapshot());
        let mut rocket_ui = self
            .rocket
            .as_ref()
            .map(|r| (r.running, r.throttle, r.following, r.distance, r.steering,false,false));
        let physics_status = self
            .player
            .as_ref()
            .map(|p| format!("Jolt: {} шагов", p.successful_steps))
            .unwrap_or_else(|| {
                if self.rocket.is_some() {
                    return "Ракета: общий Rust + Jolt".into();
                }
                if cfg!(feature = "native-jolt") {
                    "Физика этой сцены ещё не подключена".into()
                } else {
                    "Jolt не включён в сборку".into()
                }
            });
        let actor_controlled = self.camera.mode == camera::CameraMode::Ball;
        let can_toggle = self.player.is_some();
        let mut request_camera_toggle = false;
        let mut request_settings_toggle = false;
        let mut request_touch_jump = false;
        let mut touch_vertical = 0.0;
        let touch_mode = self.input.touch_mode();
        let touch_affordances = self.input.touch_affordances();
        let ray_warming = self.gpu.as_ref().is_some_and(|g| g.is_ray_warming_up());

        let mut actions = UiActions {
            lake_weather: None,
            pick_scene: None,
            back_to_menu: false,
            quit: false,
        };

        let mode = self.mode;
        let settings_open = self.settings_open;
        let mut settings_visible = settings_open;
        let mouse_captured = self.input.is_captured();
        let scene_label = self
            .scene
            .as_ref()
            .map(|s| s.kind().label())
            .unwrap_or("Меню");
        let settings = self.settings.clone();
        let mut settings_mut = self.settings.clone();
        let hud = HudStats {
            fps: self.fps,
            speed_kmh: (self.last_speed * 3.6) as f32,
            fov: settings.fov,
            exposure: settings.exposure,
            height_m: self
                .scene
                .as_ref()
                .map(|s| self.camera.height_above_surface(s))
                .unwrap_or(0.0),
        };

        if let (Some(gpu), Some(ui), Some(scene)) =
            (self.gpu.as_mut(), self.ui.as_mut(), self.scene.as_ref())
        {
            let mut camera = self.camera.clone();
            if self.bmng_descent_enabled && scene.kind() == GameSceneKind::Planet && draw_scene && ray_ready {
                let center = scene.body_center_world();
                let fixed_horizon = bmng_descent_fixed_horizon_requested();
                let _started = self.bmng_descent_started.get_or_insert_with(|| {
                    if fixed_horizon {
                        let altitude_m = bmng_descent_fixed_altitude_m();
                        let render_settings =
                            bmng_descent_apply_fixed_horizon_render_settings(&settings);
                        log::info!(
                            "BMNG descent QA: fixed oblique horizon hold at altitude_m={altitude_m:.3} (35s z3 nominal +{BMNG_DESCENT_Z3_NOMINAL_SECS}s unless AIR_NATIVE_BMNG_DESCENT_FIXED_ALTITUDE_M); per-render settings enable_atmosphere={} motion_blur={} dof_mode={} enable_lens_ghosts={} enable_lens_streak={} compute_sharpness={} glow_strength={} (opts atmosphere_off={} post_optics_off={})",
                            render_settings.enable_atmosphere,
                            render_settings.motion_blur,
                            render_settings.dof_mode,
                            render_settings.enable_lens_ghosts,
                            render_settings.enable_lens_streak,
                            render_settings.compute_sharpness,
                            render_settings.glow_strength,
                            bmng_descent_fixed_atmosphere_off_requested(),
                            bmng_descent_fixed_post_optics_off_requested(),
                        );
                    } else {
                        log::info!("BMNG descent QA: 40,000 km to 10 m in 35 seconds");
                    }
                    Instant::now()
                });
                let oblique = bmng_descent_oblique_requested();
                let altitude = if fixed_horizon {
                    bmng_descent_fixed_altitude_m()
                } else {
                    let t = (_started.elapsed().as_secs_f64() / BMNG_DESCENT_DURATION_SECS).clamp(0.0, 1.0);
                    bmng_descent_altitude_at_elapsed_secs(t * BMNG_DESCENT_DURATION_SECS)
                };
                camera.pos = bmng_descent_radial_position(center, altitude);
                let (target, body) = bmng_descent_camera_aim(camera.pos, center, oblique);
                camera.look_at(target, body);
            }
            let fixed_horizon_active = self.bmng_descent_enabled
                && scene.kind() == GameSceneKind::Planet
                && draw_scene
                && ray_ready
                && bmng_descent_fixed_horizon_requested();
            let render_settings_owned = fixed_horizon_active
                .then(|| bmng_descent_apply_fixed_horizon_render_settings(&settings));
            let render_settings = render_settings_owned.as_ref().unwrap_or(&settings);
            let result = gpu.render(
                ui,
                elapsed,
                &camera,
                scene,
                render_settings,
                draw_scene,
                snapshot.as_ref(),
                rocket_snapshot.as_ref(),
                |ctx| {
                    match mode {
                        AppMode::SceneMenu => {
                            draw_scene_menu(ctx, &mut actions, ray_ready, ray_warming)
                        }
                        AppMode::Loading => {
                            draw_loading(ctx, warmup_elapsed, loading_failed.as_deref(), &mut actions)
                        }
                        AppMode::Playing => {
                            if touch_mode && !settings_open {
                                ui::draw_touch_controls(ctx, touch_affordances);
                            }
                            draw_play_overlay(ctx, &mut actions);
                            draw_hud(ctx, scene_label, mouse_captured, settings_open, &hud);
                            if let (Some(values),Some(frame))=(&mut rocket_ui,&rocket_snapshot) {
                                egui::Window::new("Ракета").default_pos([12.,130.]).resizable(false).show(ctx,|ui|{
                                    if ui.button(if values.0 {"Пауза"}else{"Запуск / продолжить"}).clicked(){values.0=!values.0;}
                                    ui.add(egui::Slider::new(&mut values.1,0.0..=1.0).text("Тяга"));
                                    if values.1<air_physics::rocket_controls_api::rocket_min_throttle() {values.1=0.;}
                                    if ui.button(if values.1>0. {"Выключить двигатель · E"} else {"Включить двигатель · E"}).clicked() {values.6=true;}
                                    ui.checkbox(&mut values.2,"Следить за ракетой · C");
                                    ui.add_enabled(values.2,egui::Slider::new(&mut values.3,40.0..=2000.0).text("Дистанция, м"));
                                    ui.checkbox(&mut values.4,"Ракета: W/S — тяга; стрелки — наклон; пробел — 100%");
                                    ui.label("Минимальная тяга 5%; ниже — двигатель выключен. Сними флажок для камеры.");
                                    if ui.button("Заправить до 100% (тест)").clicked() {values.5=true;}
                                    ui.add_enabled(false,egui::Button::new("Отделение ступеней: недоступно"));
                                    ui.label("Модель пока не разделена на ступени; кнопок/клавиш отделения нет.");
                                    ui.label(format!("Время {:.1} с\nВысота {:.1} м\nСкорость {:.1} м/с\nОрбита: {}",frame.seconds,frame.state[15],(frame.state[4].powi(2)+frame.state[5].powi(2)+frame.state[6].powi(2)).sqrt(),frame.state[19]==1.));
                                    let smoke=frame.plume_particles.iter().filter(|p|p.smoke).count();
                                    let flame=frame.plume_particles.len()-smoke;
                                    ui.label(format!("Частицы: пламя {flame} · дым {smoke}"));
                                    ui.label(format!("Топливо: {:.1} кг",frame.fuel_kg));
                                    ui.label("Разделение ступеней ещё в работе");
                                });
                            }
                            egui::Area::new(egui::Id::new("gameplay_status"))
                                .anchor(egui::Align2::LEFT_BOTTOM, [12., -45.])
                                .show(ctx, |ui| {
                                    egui::Frame::popup(ui.style()).show(ui, |ui| {
                                        ui.set_min_width(220.);
                                        ui.label(&physics_status);
                                        if can_toggle
                                            && ui
                                                .button(if actor_controlled {
                                                    "Камера: космонавт · C"
                                                } else {
                                                    "Камера: свободная · C"
                                                })
                                                .clicked()
                                        {
                                            request_camera_toggle = true;
                                        }
                                        if touch_mode {
                                            if ui.button("Настройки").clicked() {
                                                request_settings_toggle = true;
                                            }
                                            if !settings_open {
                                                if actor_controlled {
                                                    request_touch_jump = ui.button("Прыжок").clicked();
                                                } else {
                                                    ui.horizontal(|ui| {
                                                        let up = ui.button("Вверх").is_pointer_button_down_on();
                                                        let down = ui.button("Вниз").is_pointer_button_down_on();
                                                        touch_vertical = f64::from(up as u8) - f64::from(down as u8);
                                                    });
                                                }
                                            }
                                        }
                                    });
                                });
                            if settings_open {
                                draw_settings(ctx, &mut settings_mut, &mut actions, &mut settings_visible);
                                if let ActiveScene::Planet(p) = scene {
                                    if let Some(lake) = &p.lake {
                                        ui::draw_lake_weather(ctx, lake.weather(), &mut actions);
                                    }
                                }
                            }
                        }
                    };
                    ui::draw_shader_checklist(ctx, &shader_rows, shader_error.as_deref());
                },
                scene_label,
            );
            if let Err(err) = result {
                log::error!("render error: {err}");
            } else if draw_scene && ray_ready {
                if let Some(frames) = &mut self.orbit_reentry_qa_frames {
                    *frames += 1;
                    match *frames {
                        1 | 121 | 241 => log::info!("Orbit reentry QA: presented {:?}", scene.kind()),
                        120 => actions.pick_scene = Some(GameSceneKind::Planet),
                        240 => actions.pick_scene = Some(GameSceneKind::Orbit),
                        360 if !self.orbit_reentry_wait_cloud_qa => actions.quit = true,
                        _ => {}
                    }
                    if self.orbit_reentry_wait_cloud_qa
                        && *frames >= 241
                        && scene.kind() == GameSceneKind::Orbit
                    {
                        let deadline = self.orbit_reentry_wait_cloud_deadline.get_or_insert_with(|| {
                            Instant::now()
                                + std::time::Duration::from_secs(ORBIT_REENTRY_WAIT_CLOUD_QA_TIMEOUT_SECS)
                        });
                        if let Some(gpu) = self.gpu.as_ref() {
                            if gpu.witness_orbit_reentry_canonical_cloud_present() {
                                log::info!(
                                    "Orbit reentry wait cloud QA: canonical cloud gameplay present witnessed"
                                );
                                actions.quit = true;
                            } else if Instant::now() >= *deadline {
                                log::error!(
                                    "Orbit reentry wait cloud QA: timed out after {} s waiting for canonical cloud gameplay present",
                                    ORBIT_REENTRY_WAIT_CLOUD_QA_TIMEOUT_SECS
                                );
                                actions.quit = true;
                            }
                        }
                    }
                }
            }
        } else if let (Some(gpu), Some(ui)) = (self.gpu.as_mut(), self.ui.as_mut()) {
            let dummy = ActiveScene::new(GameSceneKind::Planet);
            let camera = Camera::at_planet_spawn(dummy.render_origin());
            let mode = self.mode;
            if let Err(err) = gpu.render(
                ui,
                elapsed,
                &camera,
                &dummy,
                &settings,
                false,
                None,
                None,
                |ctx| {
                    match mode {
                        AppMode::Loading => {
                            draw_loading(ctx, warmup_elapsed, loading_failed.as_deref(), &mut actions)
                        }
                        _ => draw_scene_menu(ctx, &mut actions, ray_ready, ray_warming),
                    };
                    ui::draw_shader_checklist(ctx, &shader_rows, shader_error.as_deref());
                },
                if mode == AppMode::Loading {
                    "Загрузка"
                } else {
                    "Меню"
                },
            ) {
                log::error!("render error: {err}");
            }
        }
        if let (Some(values), Some(rocket)) = (rocket_ui, self.rocket.as_mut()) {
            request_camera_toggle |= values.2 != rocket.following;
            rocket.running = values.0;
            if let Err(error)=rocket.set_throttle_demand(values.1){self.gameplay_error=Some(error);}
            rocket.distance = values.3;
            rocket.steering = values.4;
            if values.6 {
                self.input.keys.remove(&KeyCode::Space);self.input.keys.remove(&KeyCode::KeyW);
                if let Err(error)=rocket.toggle_engine(){self.gameplay_error=Some(error);}
            }
            if values.5 {if let Err(error)=rocket.refill_propellant(){self.gameplay_error=Some(error);}}
        }
        if request_camera_toggle {
            self.toggle_camera();
        }
        if settings_visible != settings_open {
            self.settings_open = settings_visible;
            self.input.reset_touch();
        }
        self.input.set_touch_vertical(touch_vertical);
        if request_touch_jump {
            self.input.request_jump();
        }
        if request_settings_toggle {
            self.settings_open = !self.settings_open;
            self.input.reset_touch();
            self.input.release_mouse_look();
        }

        if let Some(weather) = actions.lake_weather {
            if let Some(scene @ ActiveScene::Planet(_)) = self.scene.as_mut() {
                let ActiveScene::Planet(p) = scene else {
                    unreachable!()
                };
                if let Some(lake) = p.lake.as_mut() {
                    let result = lake.set_weather(weather).and_then(|_| {
                        self.gpu
                            .as_mut()
                            .map_or(Ok(()), |gpu| gpu.update_lake_weather(scene))
                    });
                    if let Err(error) = result {
                        log::error!("Lake weather: {error}");
                    }
                }
            }
        }

        if let Some(kind) = actions.pick_scene {
            if self.orbit_reentry_qa_frames.is_some() {
                self.return_to_menu();
                log::info!("Orbit reentry QA: requesting {kind:?}");
            }
            self.begin_scene_load(kind);
        }
        if actions.back_to_menu {
            self.return_to_menu();
        }
        if actions.quit {
            event_loop.exit();
        }
        if settings_mut != self.settings {
            self.settings = settings_mut;
            if let Some(gpu) = self.gpu.as_mut() {
                gpu.note_camera_moved();
            }
        }
    }

    fn handle_escape(&mut self, event_loop: &ActiveEventLoop) {
        if self.mode == AppMode::Loading {
            self.return_to_menu();
            if let Some(window) = &self.window {
                window.set_title("gl — native (wgpu)");
            }
            return;
        }
        if self.input.is_captured() {
            self.input.release_pointer_lock();
            if let Some(window) = &self.window {
                self.input.apply_pointer(window);
            }
            return;
        }
        event_loop.exit();
    }
}

impl ApplicationHandler for App {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }

        let window = Arc::new(
            event_loop
                .create_window(
                    WindowAttributes::default()
                        .with_title("gl — native (wgpu)")
                        .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 800.0))
                        .with_fullscreen(None),
                )
                .expect("failed to create window"),
        );

        #[cfg(target_os = "ios")]
        {
            use winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
            if let RawWindowHandle::UiKit(handle) =
                window.window_handle().expect("iOS view").as_raw()
            {
                unsafe {
                    IOS_ATTACH_VIEW.get().expect("iOS host attachment")(handle.ui_view.as_ptr())
                };
            }
        }

        #[cfg(target_os = "android")]
        if let Some(gpu) = self.gpu.as_mut() {
            match pollster::block_on(gpu.reattach_presentation(window.clone(), &self.settings)) {
                Ok(ui) => {
                    self.window = Some(window);
                    self.ui = Some(ui);
                    self.last_frame = Instant::now();
                    if let Some(kind) = self.startup_scene.take() {
                        self.begin_scene_load(kind);
                        return;
                    }
                    self.resume_retained_scene_after_gpu_ready(true);
                    return;
                }
                Err(error) => {
                    log::warn!("Android HOT resume reattach failed ({error}); cold GPU init");
                    self.gpu = None;
                }
            }
        }

        let gpu_init = pollster::block_on(gfx::GpuRenderer::new(window.clone()));
        #[cfg(target_os = "android")]
        {
            let (gpu, ui) = match gpu_init {
                Ok(pair) => pair,
                Err(error) => {
                    log::error!("GPU init failed: {error}");
                    self.gameplay_error = Some(error);
                    self.window = Some(window);
                    self.mode = AppMode::SceneMenu;
                    return;
                }
            };
            self.window = Some(window);
            self.gpu = Some(gpu);
            self.ui = Some(ui);
            self.last_frame = Instant::now();
        }
        #[cfg(not(target_os = "android"))]
        {
            let (gpu, ui) = gpu_init.expect("failed to initialize GPU");
            self.window = Some(window);
            self.gpu = Some(gpu);
            self.ui = Some(ui);
            self.last_frame = Instant::now();
        }

        // Explicit desktop --scene uses the same menu entrypoint once GPU exists.
        if let Some(kind) = self.startup_scene.take() {
            self.begin_scene_load(kind);
            return;
        }

        // A replacement native surface must not respawn the actor or reset the camera.
        self.resume_retained_scene_after_gpu_ready(false);
    }

    fn suspended(&mut self, event_loop: &ActiveEventLoop) {
        // Android requires releasing the native surface before this callback returns.
        self.suspend_surface();
        event_loop.set_control_flow(ControlFlow::Wait);
    }

    fn window_event(
        &mut self,
        event_loop: &ActiveEventLoop,
        _window_id: WindowId,
        event: WindowEvent,
    ) {
        if let WindowEvent::Touch(touch) = &event {
            if let Some(window) = &self.window {
                let scale = window.scale_factor();
                let size = window.inner_size();
                let viewport = [f64::from(size.width) / scale, f64::from(size.height) / scale];
                let point = [touch.location.x / scale, touch.location.y / scale];
                let zone = if self.mode == AppMode::Playing && !self.settings_open {
                    self.ui.as_ref().and_then(|ui| ui::gameplay_touch_zone(&ui.ctx, point, viewport))
                } else {
                    None
                };
                if self.input.route_touch(touch, viewport, scale, zone) {
                    window.request_redraw();
                    return;
                }
            }
        }
        if let WindowEvent::KeyboardInput { event, .. } = &event {
            if event.state.is_pressed()
                && !event.repeat
                && matches!(event.physical_key, PhysicalKey::Code(KeyCode::Escape))
            {
                self.handle_escape(event_loop);
                if let Some(window) = &self.window {
                    window.request_redraw();
                }
                return;
            }
        }

        if let (Some(window), Some(ui)) = (&self.window, self.ui.as_mut()) {
            let egui_response = ui.on_window_event(window, &event);
            let allow_mouse_capture = !egui_response.consumed;
            if matches!(
                event,
                WindowEvent::KeyboardInput { .. }
                    | WindowEvent::MouseInput { .. }
                    | WindowEvent::CursorMoved { .. }
                    | WindowEvent::MouseWheel { .. }
                    | WindowEvent::Focused(false)
            ) {
                self.input.handle_window_event(&event, allow_mouse_capture);
                if matches!(
                    event,
                    WindowEvent::CursorMoved { .. } | WindowEvent::MouseInput { .. }
                ) {
                    self.apply_mouse_from_input();
                }
            }
        } else {
            self.input.handle_window_event(&event, true);
        }

        if self.input.take_escape() {
            self.handle_escape(event_loop);
        }

        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(size) => {
                if let Some(window) = &self.window {
                    let scale = window.scale_factor();
                    self.input.resize_touch([f64::from(size.width) / scale, f64::from(size.height) / scale]);
                }
                if let Some(gpu) = self.gpu.as_mut() {
                    gpu.resize(size.width, size.height, &self.settings);
                }
            }
            WindowEvent::ScaleFactorChanged { .. } => {
                self.input.reset_touch();
            }
            WindowEvent::RedrawRequested => {
                #[cfg(target_os = "ios")]
                self.update_frame(event_loop);
                self.render_frame(event_loop);
            }
            _ => {}
        }
    }

    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_none() {
            event_loop.set_control_flow(ControlFlow::Wait);
            return;
        }
        #[cfg(target_os = "ios")]
        {
            // UIKit can pump many events between presented frames. Advance the
            // simulation only at redraw and use a bounded wake-up for animation.
            let deadline = self.last_frame + std::time::Duration::from_nanos(16_666_667);
            let now = Instant::now();
            let wake = if now >= deadline {
                if let Some(window) = &self.window {
                    window.request_redraw();
                }
                // Metal redraws are queued for the next UIKit turn. An expired
                // WaitUntil would restart winit's polling timer until delivery.
                now + std::time::Duration::from_millis(1)
            } else {
                deadline
            };
            event_loop.set_control_flow(ControlFlow::WaitUntil(wake));
            return;
        }
        self.update_frame(event_loop);
        if let Some(window) = &self.window {
            window.request_redraw();
        }
    }

    fn device_event(
        &mut self,
        _event_loop: &ActiveEventLoop,
        _device_id: winit::event::DeviceId,
        event: DeviceEvent,
    ) {
        self.input.handle_device_event(&event);
        if matches!(event, DeviceEvent::MouseMotion { .. }) {
            self.apply_mouse_from_input();
        }
    }
}

fn run_event_loop(event_loop: EventLoop<()>, launch: cli::NativeLaunchArgs) {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
    event_loop.listen_device_events(DeviceEvents::Always);
    let mut app = App::new(launch.scene);
    #[cfg(feature = "native-jolt")]
    {
        app.startup_earth_site = launch.earth_site;
    }
    event_loop.run_app(&mut app).expect("event loop failed");
}

/// Desktop entrypoint. Mobile hosts supply their platform-owned event loop.
#[cfg(not(target_os = "android"))]
pub fn run() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
    let launch = parse_native_launch_args(std::env::args().skip(1)).unwrap_or_else(|error| {
        eprintln!("gl-native: {error}");
        std::process::exit(2);
    });
    if launch.earth_site.is_some() && launch.vr {
        eprintln!("gl-native: --earth-site cannot be combined with --vr");
        std::process::exit(2);
    }
    #[cfg(not(feature = "native-jolt"))]
    if launch.earth_site.is_some() {
        eprintln!("gl-native: --earth-site requires a native-jolt build");
        std::process::exit(2);
    }
    if launch.vr {
        #[cfg(all(feature = "openxr-vulkan", target_os = "windows"))]
        {
            let scene = launch.scene;
            if let Err(error) = gfx::run_vr_launch(scene) {
                eprintln!("gl-native: {error}");
                std::process::exit(1);
            }
            return;
        }
        #[cfg(not(all(feature = "openxr-vulkan", target_os = "windows")))]
        {
            eprintln!("gl-native: --vr requires Windows build with openxr-vulkan feature");
            std::process::exit(2);
        }
    }
    run_event_loop(
        EventLoop::new().expect("failed to create event loop"),
        launch,
    );
}

/// Called by the iOS executable on the main thread before winit enters UIKit.
/// The host passes its signed bundle's air-runtime directory, never a checkout.
#[cfg(target_os = "ios")]
#[no_mangle]
pub unsafe extern "C" fn air_ios_main(
    resource_root: *const std::ffi::c_char,
    attach_view: unsafe extern "C" fn(*mut std::ffi::c_void),
) -> i32 {
    if resource_root.is_null() {
        return 1;
    }
    if IOS_ATTACH_VIEW.set(attach_view).is_err() {
        return 4;
    }
    let Ok(root) = std::ffi::CStr::from_ptr(resource_root).to_str() else {
        return 2;
    };
    if let Err(error) = platform::assets::install_packaged_root(std::path::PathBuf::from(root)) {
        eprintln!("iOS packaged assets: {error}");
        return 3;
    }
    let event_loop = EventLoop::new().expect("failed to create iOS event loop");
    run_event_loop(event_loop, cli::NativeLaunchArgs::default());
    0
}

#[cfg(target_os = "android")]
#[no_mangle]
pub fn android_main(app: winit::platform::android::activity::AndroidApp) {
    use winit::platform::android::EventLoopBuilderExtAndroid;
    platform::android_assets::prepare(&app).expect("failed to prepare packaged Android resources");
    #[cfg(feature = "openxr-android-gameplay")]
    {
        let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
        match platform::android_openxr::run_android_openxr_gameplay_activity_host(app) {
            Ok(()) => return,
            Err(error) => {
                log::error!(
                    "Android OpenXR gameplay host failed: {error} (exiting without winit fallback)"
                );
                return;
            }
        }
    }
    #[cfg(all(feature = "openxr-android", not(feature = "openxr-android-gameplay")))]
    {
        let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
        platform::android_openxr::run_startup_hmd_diagnostic(&app);
    }
    #[cfg(not(feature = "openxr-android-gameplay"))]
    {
        let event_loop = EventLoop::builder()
            .with_android_app(app)
            .build()
            .expect("failed to create Android event loop");
        run_event_loop(event_loop, cli::NativeLaunchArgs::default());
    }
}

#[cfg(test)]
mod host_lifecycle_tests {
    use super::*;

    #[test]
    fn default_launch_keeps_scene_menu_without_startup_scene() {
        let app = App::new(None);
        assert!(app.mode == AppMode::SceneMenu);
        assert!(app.startup_scene.is_none());
        assert!(app.scene.is_none());
        assert!(app.pending_scene.is_none());
    }

    #[test]
    fn desktop_startup_scene_is_queued_until_surface_init() {
        let app = App::new(Some(GameSceneKind::Orbit));
        assert!(app.mode == AppMode::SceneMenu);
        assert!(matches!(app.startup_scene, Some(GameSceneKind::Orbit)));
        assert!(app.scene.is_none());
        assert!(app.pending_scene.is_none());
    }

    #[test]
    fn suspension_preserves_scene_camera_settings_and_pending_load() {
        let mut app = App::new(None);
        app.mode = AppMode::Playing;
        app.scene = Some(ActiveScene::new(GameSceneKind::LabRoom));
        app.camera.pos = math::Vec3::new(12.0, 34.0, 56.0);
        app.camera.yaw = 87.0;
        app.settings.fov = 73.0;
        app.pending_scene = Some(ActiveScene::new(GameSceneKind::Rocket));
        app.gameplay_error = Some("retained status".into());
        app.input.keys.insert(KeyCode::KeyW);
        app.input.pointer_locked = true;
        app.input.mouse_delta = (8.0, -3.0);
        app.suspend_surface();
        assert!(app.mode == AppMode::Playing);
        assert!(matches!(app.scene.as_ref().map(ActiveScene::kind), Some(GameSceneKind::LabRoom)));
        assert_eq!(app.camera.pos.x, 12.0);
        assert_eq!(app.camera.pos.y, 34.0);
        assert_eq!(app.camera.pos.z, 56.0);
        assert_eq!(app.camera.yaw, 87.0);
        assert_eq!(app.settings.fov, 73.0);
        assert!(matches!(
            app.pending_scene.as_ref().map(ActiveScene::kind),
            Some(GameSceneKind::Rocket)
        ));
        assert_eq!(app.gameplay_error.as_deref(), Some("retained status"));
        assert!(app.input.keys.is_empty());
        assert!(!app.input.pointer_locked);
        assert_eq!(app.input.mouse_delta, (0.0, 0.0));
    }

    #[test]
    fn repeated_suspension_is_safe_without_a_surface_or_gpu() {
        let mut app = App::new(None);
        app.suspend_surface();
        app.suspend_surface();
        assert!(app.window.is_none() && app.gpu.is_none() && app.ui.is_none());
        assert!(app.mode == AppMode::SceneMenu);
        assert!(app.scene.is_none() && app.player.is_none() && app.rocket.is_none());
    }

    #[test]
    fn bmng_descent_oblique_aim_pitch_near_horizon_at_representative_altitudes() {
        let center = math::Vec3::ZERO;
        let sweep = [
            40_000_000.0,
            10_000_000.0,
            1_000_000.0,
            100_000.0,
            10_000.0,
            1_000.0,
            100.0,
            10.0,
        ];
        for altitude in sweep {
            let pos = bmng_descent_radial_position(center, altitude);
            let up = math::Vec3::body_up(pos, center);
            assert!(up.dot(pos.sub(center).normalize()) > 0.999);

            let tangent_dir = bmng_descent_tangent_look_dir(pos, center);
            let grazing = bmng_descent_ray_closest_center_distance(pos, tangent_dir, center);
            assert!(
                (grazing - constants::BODY_RADIUS).abs() < 0.5,
                "tangent ray miss at {altitude} m: closest {grazing} vs R {}",
                constants::BODY_RADIUS
            );

            let mut oblique_cam = Camera::at_planet_spawn(pos);
            oblique_cam.pos = pos;
            let (target, body) = bmng_descent_camera_aim(pos, center, true);
            assert!(body.sub(center).length() < 1e-9);
            oblique_cam.look_at(target, body);
            let expected_pitch = bmng_descent_oblique_pitch_deg(pos, center);
            assert!(
                oblique_cam.pitch > -89.5 && oblique_cam.pitch < 1.0,
                "oblique pitch at {altitude} m: {}",
                oblique_cam.pitch
            );
            assert!(
                (oblique_cam.pitch - expected_pitch).abs() < 0.05,
                "pitch at {altitude} m: got {} expected {}",
                oblique_cam.pitch,
                expected_pitch
            );

            let mut nadir_cam = Camera::at_planet_spawn(pos);
            nadir_cam.pos = pos;
            let (nadir_target, nadir_body) = bmng_descent_camera_aim(pos, center, false);
            assert!(nadir_target.sub(center).length() < 1e-9);
            assert!(nadir_body.sub(center).length() < 1e-9);
            nadir_cam.look_at(nadir_target, nadir_body);
            assert!(
                nadir_cam.pitch < -89.0,
                "nadir pitch at {altitude} m: {}",
                nadir_cam.pitch
            );
        }

        let pos_high = bmng_descent_radial_position(center, 40_000_000.0);
        assert!((bmng_descent_tangent_pitch_deg(pos_high, center) + 82.103).abs() < 0.01);
        let pos_low = bmng_descent_radial_position(center, 10.0);
        assert!((bmng_descent_tangent_pitch_deg(pos_low, center) + 0.102).abs() < 0.01);
    }

    #[test]
    fn bmng_descent_fixed_altitude_defaults_to_z3_nominal_on_35s_curve() {
        let nominal = bmng_descent_altitude_at_elapsed_secs(BMNG_DESCENT_Z3_NOMINAL_SECS);
        assert_eq!(bmng_descent_fixed_altitude_m(), nominal);
        assert!(nominal > 100_000.0 && nominal < 2_000_000.0);
    }

    #[test]
    #[cfg(feature = "native-jolt")]
    #[test]
    fn geographic_preparation_poll_is_nonblocking_and_cancel_discards_result() {
        let mut app = App::new(None);
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        app.earth_site_request = Some(receive);
        app.mode = AppMode::Loading;
        app.poll_earth_site();
        assert!(app.mode == AppMode::Loading && app.pending_scene.is_none());
        app.suspend_surface();
        assert!(app.earth_site_request.is_some());
        app.return_to_menu();
        assert!(send.send(Err("stale result".into())).is_err());
        app.poll_earth_site();
        assert!(app.mode == AppMode::SceneMenu && app.gameplay_error.is_none());
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn geographic_preparation_hands_off_to_the_scene_load() {
        let mut app = App::new(None);
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        app.earth_site_request = Some(receive);
        send.send(scene::PlanetScene::etopo_qa_spawn("23,179.999"))
            .unwrap();
        app.poll_earth_site();
        assert!(app.earth_site_request.is_none());
        assert!(matches!(
            app.pending_scene.as_ref(),
            Some(ActiveScene::Planet(_))
        ));
    }

    fn orbit_reentry_wait_cloud_qa_defaults_off_and_requires_reentry_guard() {
        let reentry = std::env::var("AIR_NATIVE_ORBIT_REENTRY_QA").ok();
        let wait = std::env::var("AIR_NATIVE_ORBIT_REENTRY_WAIT_CLOUD_QA").ok();
        std::env::remove_var("AIR_NATIVE_ORBIT_REENTRY_QA");
        std::env::remove_var("AIR_NATIVE_ORBIT_REENTRY_WAIT_CLOUD_QA");
        assert!(!orbit_reentry_wait_cloud_qa_requested());
        std::env::set_var("AIR_NATIVE_ORBIT_REENTRY_WAIT_CLOUD_QA", "1");
        assert!(!orbit_reentry_wait_cloud_qa_requested());
        std::env::set_var("AIR_NATIVE_ORBIT_REENTRY_QA", "1");
        assert!(orbit_reentry_wait_cloud_qa_requested());
        match reentry {
            Some(value) => std::env::set_var("AIR_NATIVE_ORBIT_REENTRY_QA", value),
            None => std::env::remove_var("AIR_NATIVE_ORBIT_REENTRY_QA"),
        }
        match wait {
            Some(value) => std::env::set_var("AIR_NATIVE_ORBIT_REENTRY_WAIT_CLOUD_QA", value),
            None => std::env::remove_var("AIR_NATIVE_ORBIT_REENTRY_WAIT_CLOUD_QA"),
        }
    }
}
