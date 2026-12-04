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
mod rocket;
mod scene;
mod settings;
mod touch;
mod ui;
pub mod world;

/// One-shot native first-scene submit/present markers for opt-in QA (`AIR_NATIVE_LAUNCH_TIMING=1`).
pub(crate) mod native_launch_timing {
    use std::time::{Duration, Instant};

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub enum EncodedPresentKind {
        Preview,
        Canonical,
    }

    #[derive(Clone, Debug, PartialEq)]
    pub enum PresentMarker {
        PreviewPresent { elapsed_ms: f64 },
        CanonicalPresent { elapsed_ms: f64 },
        CanonicalPresentBaseline { elapsed_ms: f64 },
    }

    #[derive(Default, Debug)]
    pub struct State {
        anchor: Option<Instant>,
        profile_id: Option<String>,
        preview_logged: bool,
        canonical_logged: bool,
        baseline_logged: bool,
    }

    pub fn diagnostic_enabled() -> bool {
        matches!(std::env::var("AIR_NATIVE_LAUNCH_TIMING").as_deref(), Ok("1"))
    }

    impl State {
        pub fn reset_scene_request(&mut self, profile_id: impl Into<String>) {
            self.anchor = Some(Instant::now());
            self.profile_id = Some(profile_id.into());
            self.preview_logged = false;
            self.canonical_logged = false;
            self.baseline_logged = false;
        }

        pub fn clear(&mut self) {
            *self = Self::default();
        }

        pub fn on_encoded_presented(
            &mut self,
            kind: EncodedPresentKind,
            diagnostic_enabled: bool,
        ) -> Option<PresentMarker> {
            let anchor = self.anchor?;
            let _profile = self.profile_id.as_deref()?;
            let elapsed_ms = elapsed_ms(anchor.elapsed());
            match kind {
                EncodedPresentKind::Preview => {
                    if !diagnostic_enabled || self.preview_logged {
                        return None;
                    }
                    self.preview_logged = true;
                    Some(PresentMarker::PreviewPresent { elapsed_ms })
                }
                EncodedPresentKind::Canonical => {
                    if diagnostic_enabled {
                        if self.canonical_logged {
                            return None;
                        }
                        self.canonical_logged = true;
                        Some(PresentMarker::CanonicalPresent { elapsed_ms })
                    } else if self.baseline_logged {
                        None
                    } else {
                        self.baseline_logged = true;
                        Some(PresentMarker::CanonicalPresentBaseline { elapsed_ms })
                    }
                }
            }
        }
    }

    pub fn elapsed_ms(duration: Duration) -> f64 {
        duration.as_secs_f64() * 1000.0
    }
}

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

#[cfg(feature = "native-jolt")]
struct PreparedContactUpdate {
    center: math::Vec3,
    packet: Vec<f32>,
    terrain: physics::jolt::TerrainHeightfieldDesc,
    window: Option<PreparedWindowUpdate>,
}

#[cfg(feature = "native-jolt")]
struct PreparedWindowUpdate {
    key: Option<world::fine_relief_tiles::FineWindowKey>,
    field: Option<Arc<world::fine_relief::FineReliefWindow>>,
    words: Option<Vec<f32>>,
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
    loading_started: Option<Instant>,
    player: Option<player::gameplay::GamePlayer>,
    rocket: Option<rocket::GameRocket>,
    gameplay_error: Option<String>,
    #[cfg(feature = "native-jolt")]
    contact_request: Option<std::sync::mpsc::Receiver<Result<PreparedContactUpdate, String>>>,
    #[cfg(feature = "native-jolt")]
    next_contact_request: Instant,
    #[cfg(feature = "native-jolt")]
    etopo_qa_crossings_left: u8,
}

impl App {
    fn suspend_surface(&mut self) {
        self.input = InputState::default();
        self.ui = None;
        self.gpu = None;
        self.window = None;
        self.last_frame = Instant::now();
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
            loading_started: None,
            player: None,
            rocket: None,
            gameplay_error: None,
            #[cfg(feature = "native-jolt")]
            contact_request: None,
            #[cfg(feature = "native-jolt")]
            next_contact_request: now,
            #[cfg(feature = "native-jolt")]
            etopo_qa_crossings_left: 0,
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
                    let external = std::env::var_os("AIR_NATIVE_ETOPO_DATA_ROOT").map(std::path::PathBuf::from);
                    let root = select_site_tiles_root(&packaged, external.as_deref())?;
                    log::info!("Earth site {site}: {}", if root.is_some() { "local ETOPO60 detail" } else { "global coarse relief" });
                    scene::PlanetScene::etopo_qa_spawn_with_tiles(&site, None, root.as_deref())
                });
                return;
            }
            if let Some(site) = std::env::var_os("AIR_QA_ETOPO_SITE") {
                let fine = std::env::var_os("AIR_QA_FINE_WINDOW").map(std::path::PathBuf::from);
                let tiles = std::env::var_os("AIR_QA_ETOPO60_ROOT").map(std::path::PathBuf::from);
                match site.to_str().ok_or_else(|| "Invalid AIR_QA_ETOPO_SITE".to_owned())
                    .and_then(|site| scene::PlanetScene::etopo_qa_spawn_with_tiles(site, fine.as_deref(), tiles.as_deref())) {
                    Ok(planet) => self.prepare_scene_load(ActiveScene::Planet(planet)),
                    Err(error) => {
                        log::error!("ETOPO QA site admission: {error}");
                        self.gameplay_error = Some(error);
                        self.return_to_menu();
                    }
                }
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
        match std::thread::Builder::new().name("air-earth-site".into()).spawn(move || {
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
        let Some(request) = &self.earth_site_request else { return };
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

    fn initial_scene_settings(scene: &ActiveScene) -> Settings {
        let settings = scene.default_settings();
        #[cfg(feature = "native-jolt")]
        if matches!(scene, ActiveScene::Planet(p) if p.terrain.as_ref().is_some_and(|t| t.contact_center.is_some()))
        {
            let mut settings = settings;
            if std::env::var("AIR_QA_ETOPO_NO_ATMOSPHERE").as_deref() == Ok("1") {
                settings.enable_atmosphere = false;
            }
            if let Ok(value) = std::env::var("AIR_QA_ETOPO_EXPOSURE") {
                match value.parse::<f32>() {
                    Ok(exposure) if (0.01..=16.0).contains(&exposure) => {
                        settings.exposure = exposure;
                        log::info!("ETOPO QA exposure: {exposure}");
                    }
                    _ => log::warn!("Ignoring invalid AIR_QA_ETOPO_EXPOSURE"),
                }
            }
            return settings;
        }
        settings
    }

    fn prepare_scene_load(&mut self, scene: ActiveScene) {
        #[cfg(feature = "native-jolt")]
        { self.earth_site_request = None; }
        #[cfg(feature = "native-jolt")]
        {
            self.contact_request = None;
            self.next_contact_request = Instant::now();
        }
        self.input.reset_touch();
        let settings = Self::initial_scene_settings(&scene);
        if let Some(gpu) = self.gpu.as_mut() {
            if let Err(error) = gpu.load_scene(&scene, &settings) {
                log::error!("Scene data admission: {error}");
                self.gameplay_error = Some(error);
                self.return_to_menu();
                return;
            }
            gpu.begin_scene_launch_timing();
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
        self.input.reset_touch();
        #[cfg(feature = "native-jolt")]
        {
            let prepared_etopo = matches!(&scene, ActiveScene::Planet(p)
                if p.terrain.as_ref().is_some_and(|t| t.contact_center.is_some()));
            self.etopo_qa_crossings_left = if prepared_etopo
                && std::env::var("AIR_QA_ETOPO_WALK").as_deref() == Ok("1")
            { 2 } else { 0 };
        }
        let kind = scene.kind();
        self.settings = Self::initial_scene_settings(&scene);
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
        self.scene = Some(scene);
        self.mode = AppMode::Playing;
        self.pending_scene = None;
        self.loading_started = None;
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
        #[cfg(feature = "native-jolt")]
        {
            self.contact_request = None;
            self.earth_site_request = None;
        }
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

        #[cfg(feature = "native-jolt")]
        self.poll_earth_site();
        self.poll_ray_warmup();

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
                    let qa_walk = self.etopo_qa_crossings_left > 0;
                    #[cfg(not(feature = "native-jolt"))]
                    let qa_walk = false;
                    if let Err(error) = player.advance(
                        frame_dt,
                        if qa_walk { 0.0 } else { self.camera.yaw },
                        if qa_walk { [0.0, 1.0] } else { self.input.movement_axes() },
                        qa_walk || input::key_shift(&self.input),
                        self.camera.mode == camera::CameraMode::Ball && !self.settings_open,
                        jump && !qa_walk,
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
            }
            #[cfg(feature = "native-jolt")]
            if self.gameplay_error.is_none() {
                self.refresh_etopo_contact(now);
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
        event_loop.set_control_flow(ControlFlow::Poll);
    }

    #[cfg(feature = "native-jolt")]
    fn refresh_etopo_contact(&mut self, now: Instant) {
        use physics::etopo_contact::{build_etopo_contact_patch, build_fine_etopo_contact_patch, pack_contact_patch};
        use physics::jolt::Vec3f64;
        use std::{sync::mpsc, time::Duration};

        let (Some(ActiveScene::Planet(scene)), Some(player), Some(gpu)) =
            (self.scene.as_mut(), self.player.as_mut(), self.gpu.as_mut())
        else { return };
        let Some(terrain) = scene.terrain.as_mut() else { return };
        let (Some(relief), Some(resident)) = (terrain.global_relief.as_ref(), terrain.contact_center)
        else { return };

        let requested_key = if terrain.fine_tiles.is_some() {
            let Ok((lat, lon)) = world::indexed_bmng_imagery_residency::body_fixed_geodetic_degrees(
                player.position.sub(scene.body_center),
            ) else { return };
            let Ok(key) = world::fine_relief_tiles::FineWindowKey::at(lat, lon) else { return };
            key
        } else {
            terrain.fine_key
        };
        let change_window = requested_key != terrain.fine_key;
        if let Some(request) = self.contact_request.as_ref() {
            let result = match request.try_recv() {
                Ok(result) => result,
                Err(mpsc::TryRecvError::Empty) => return,
                Err(mpsc::TryRecvError::Disconnected) => Err("ETOPO contact worker disconnected".into()),
            };
            self.contact_request = None;
            self.next_contact_request = now + Duration::from_millis(500);
            match result {
                Ok(update) => {
                    if update.window.as_ref().map_or(terrain.fine_key, |window| window.key) != requested_key {
                        return;
                    }
                    let words = update.window.as_ref().map(|window| window.words.as_deref());
                    if let Err(error) = gpu.replace_relief_contact_terrain(&update.packet, words, || {
                        player.replace_relief_contact_terrain(update.terrain)
                    }) {
                        log::debug!("ETOPO contact update retained previous terrain: {error}");
                    } else {
                        terrain.terrain = update.packet;
                        terrain.contact_center = Some(update.center);
                        if let Some(window) = update.window {
                            terrain.fine_key = window.key;
                            terrain.fine_relief = window.field;
                            log::info!("ETOPO fine window published: {:?}", terrain.fine_key);
                        }
                        log::debug!("ETOPO contact terrain recentered");
                        if self.etopo_qa_crossings_left > 0 {
                            let gap = player.etopo_contact_support_gap();
                            if let Some(gap) = gap.filter(|gap| gap.abs() < 0.05) {
                                self.etopo_qa_crossings_left -= 1;
                                log::info!("ETOPO QA walk crossing {} accepted, support gap {:.4} m",
                                    2 - self.etopo_qa_crossings_left, gap);
                            } else {
                                self.etopo_qa_crossings_left = 0;
                                log::error!("ETOPO QA walk lost terrain support: {gap:?}");
                            }
                        }
                    }
                }
                Err(error) => {
                    self.next_contact_request = now + Duration::from_secs(2);
                    log::warn!("ETOPO contact update preparation failed: {error}");
                }
            }
            return;
        }

        let up = math::Vec3::body_up(resident, scene.body_center);
        let delta = player.position.sub(resident);
        let lateral = delta.sub(up.scale(delta.dot(up))).length();
        if now < self.next_contact_request || !lateral.is_finite() || (!change_window && lateral < 192.0) {
            return;
        }
        let (send, receive) = mpsc::sync_channel(1);
        let relief = Arc::clone(relief);
        let fine = terrain.fine_relief.clone();
        let tiles = terrain.fine_tiles.clone();
        let anchor = scene.render_origin;
        let center = scene.body_center;
        let player_position = player.position;
        let launch = std::thread::Builder::new().name("air-etopo-contact".into()).spawn(move || {
            let convert = |v: math::Vec3| Vec3f64::new(v.x, v.y, v.z);
            let prepared = (|| {
                let window = if change_window {
                    let tiles = tiles.as_ref().ok_or("Missing fine relief tile source")?;
                    let field = requested_key.map(|key| tiles.load(relief.clone(), key).map(Arc::new)).transpose()?;
                    let words = field.as_ref().map(|field| field.trace_words()).transpose()?;
                    Some(PreparedWindowUpdate { key: requested_key, field, words })
                } else {
                    None
                };
                let current = window.as_ref().map_or(fine.as_deref(), |window| window.field.as_deref());
                let patch = match current {
                    Some(window) => build_fine_etopo_contact_patch(window, convert(center), convert(player_position), 32, 32.0)?,
                    None => build_etopo_contact_patch(&relief, convert(center), convert(player_position), 32, 32.0)?,
                };
                let packet = pack_contact_patch(&patch, convert(anchor))?;
                let terrain = scene::surface_packets::jolt_heightfield(&packet, anchor)?;
                let center = math::Vec3::new(patch.origin.x, patch.origin.y, patch.origin.z);
                Ok(PreparedContactUpdate { center, packet, terrain, window })
            })();
            let _ = send.send(prepared);
        });
        if launch.is_ok() {
            self.contact_request = Some(receive);
        } else {
            self.next_contact_request = now + Duration::from_millis(500);
        }
    }

    fn render_frame(&mut self, event_loop: &ActiveEventLoop) {
        self.apply_mouse_from_input();
        let elapsed = self.start.elapsed().as_secs_f32();
        let draw_scene = self.mode == AppMode::Playing
            || (self.mode == AppMode::Loading
                && self
                    .gpu
                    .as_ref()
                    .is_some_and(|gpu| gpu.progressive_preview_active()));
        #[cfg(feature = "native-jolt")]
        let preparing_earth = self.earth_site_request.is_some();
        #[cfg(not(feature = "native-jolt"))]
        let preparing_earth = false;
        let warmup_elapsed = if preparing_earth {
            self.loading_started.map_or(0.0, |time| time.elapsed().as_secs_f32())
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

        let render_scene = self
            .scene
            .as_ref()
            .or(self.pending_scene.as_ref());
        if let (Some(gpu), Some(ui), Some(scene)) =
            (self.gpu.as_mut(), self.ui.as_mut(), render_scene)
        {
            let camera = if self.mode == AppMode::Loading {
                scene.default_camera()
            } else {
                self.camera.clone()
            };
            if let Err(err) = gpu.render(
                ui,
                elapsed,
                &camera,
                scene,
                &settings,
                draw_scene,
                snapshot.as_ref(),
                rocket_snapshot.as_ref(),
                |ctx| {
                    match mode {
                        AppMode::SceneMenu => {
                            draw_scene_menu(ctx, &mut actions, ray_ready, ray_warming)
                        }
                        AppMode::Loading => {
                            draw_loading(ctx, warmup_elapsed, preparing_earth, loading_failed.as_deref(), &mut actions)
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
            ) {
                log::error!("render error: {err}");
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
                            draw_loading(ctx, warmup_elapsed, preparing_earth, loading_failed.as_deref(), &mut actions)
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

        let (gpu, ui) = pollster::block_on(gfx::GpuRenderer::new(window.clone()))
            .expect("failed to initialize GPU");

        self.window = Some(window);
        self.gpu = Some(gpu);
        self.ui = Some(ui);
        self.last_frame = Instant::now();

        // Explicit desktop --scene uses the same menu entrypoint once GPU exists.
        if let Some(kind) = self.startup_scene.take() {
            self.begin_scene_load(kind);
            return;
        }

        // A replacement native surface must not respawn the actor or reset the camera.
        if self.mode == AppMode::Playing {
            if let (Some(gpu), Some(scene)) = (self.gpu.as_mut(), self.scene.as_ref()) {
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
    { app.startup_earth_site = launch.earth_site; }
    event_loop.run_app(&mut app).expect("event loop failed");
}

/// Desktop entrypoint. Mobile hosts supply their platform-owned event loop.
#[cfg(not(target_os = "android"))]
pub fn run() {
    let launch = parse_native_launch_args(std::env::args().skip(1)).unwrap_or_else(|error| {
        eprintln!("gl-native: {error}");
        std::process::exit(2);
    });
    #[cfg(not(feature = "native-jolt"))]
    if launch.earth_site.is_some() {
        eprintln!("gl-native: --earth-site requires a native-jolt build");
        std::process::exit(2);
    }
    run_event_loop(
        EventLoop::new().expect("failed to create event loop"),
        launch,
    );
}

#[cfg(target_os = "android")]
#[no_mangle]
pub fn android_main(app: winit::platform::android::activity::AndroidApp) {
    use winit::platform::android::EventLoopBuilderExtAndroid;
    platform::android_assets::prepare(&app).expect("failed to prepare packaged Android resources");
    let event_loop = EventLoop::builder()
        .with_android_app(app)
        .build()
        .expect("failed to create Android event loop");
    run_event_loop(event_loop, cli::NativeLaunchArgs::default());
}

#[cfg(test)]
mod native_launch_timing_tests {
    use super::native_launch_timing::{
        diagnostic_enabled, elapsed_ms, EncodedPresentKind, PresentMarker, State,
    };
    use std::time::Duration;

    #[test]
    fn preview_and_canonical_are_one_shot_per_scene_request() {
        let mut state = State::default();
        state.reset_scene_request("world-dry");
        let on = true;
        assert!(matches!(
            state.on_encoded_presented(EncodedPresentKind::Preview, on),
            Some(PresentMarker::PreviewPresent { .. })
        ));
        assert!(state.on_encoded_presented(EncodedPresentKind::Preview, on).is_none());
        assert!(matches!(
            state.on_encoded_presented(EncodedPresentKind::Canonical, on),
            Some(PresentMarker::CanonicalPresent { .. })
        ));
        assert!(state.on_encoded_presented(EncodedPresentKind::Canonical, on).is_none());
    }

    #[test]
    fn flag_off_emits_baseline_canonical_only() {
        let mut state = State::default();
        state.reset_scene_request("world-dry");
        assert!(state
            .on_encoded_presented(EncodedPresentKind::Preview, false)
            .is_none());
        assert!(matches!(
            state.on_encoded_presented(EncodedPresentKind::Canonical, false),
            Some(PresentMarker::CanonicalPresentBaseline { .. })
        ));
        assert!(state
            .on_encoded_presented(EncodedPresentKind::Canonical, false)
            .is_none());
    }

    #[test]
    fn cancel_clears_pending_markers() {
        let mut state = State::default();
        state.reset_scene_request("lab");
        state.clear();
        assert!(state
            .on_encoded_presented(EncodedPresentKind::Canonical, true)
            .is_none());
    }

    #[test]
    fn elapsed_ms_matches_seconds_scale() {
        assert!((elapsed_ms(Duration::from_millis(250)) - 250.0).abs() < 0.001);
    }

    #[test]
    fn diagnostic_env_is_opt_in() {
        std::env::remove_var("AIR_NATIVE_LAUNCH_TIMING");
        assert!(!diagnostic_enabled());
        std::env::set_var("AIR_NATIVE_LAUNCH_TIMING", "1");
        assert!(diagnostic_enabled());
        std::env::remove_var("AIR_NATIVE_LAUNCH_TIMING");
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
    fn prepared_scene_is_preserved_through_loading_and_surface_suspend() {
        let mut app = App::new(None);
        let mut scene = ActiveScene::new(GameSceneKind::LabRoom);
        let ActiveScene::LabRoom(lab) = &mut scene else { unreachable!() };
        lab.render_origin = math::Vec3::new(120.0, 0.0, -40.0);
        app.prepare_scene_load(scene);
        app.suspend_surface();
        let scene = app.pending_scene.take().expect("prepared scene");
        app.finish_enter_scene(scene);
        assert!(app.mode == AppMode::Playing);
        let origin = app.scene.as_ref().unwrap().render_origin();
        assert_eq!((origin.x, origin.y, origin.z), (120.0, 0.0, -40.0));
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn prepared_etopo_site_enters_game_with_shared_ground_profile() {
        assert!(scene::PlanetScene::etopo_qa_spawn("91,0").is_err());
        assert!(scene::PlanetScene::etopo_qa_spawn("0,NaN").is_err());
        let planet = scene::PlanetScene::etopo_qa_spawn("23,179.999").unwrap();
        let expected_height = f64::from(planet.prepared_global_relief().unwrap().coarse_height_at(23.0, 179.999).unwrap());
        assert!(((planet.render_origin.sub(planet.body_center).length() - planet.body_radius) - expected_height).abs() < 0.001);
        let prepared = ActiveScene::Planet(planet);
        let mut app = App::new(None);
        app.prepare_scene_load(prepared);
        let prepared = app.pending_scene.take().unwrap();
        app.finish_enter_scene(prepared);
        assert!(app.mode == AppMode::Playing && app.player.is_some());
        assert!(app.gameplay_error.is_none());
    }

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
        send.send(scene::PlanetScene::etopo_qa_spawn("23,179.999")).unwrap();
        app.poll_earth_site();
        assert!(app.earth_site_request.is_none());
        assert!(matches!(app.pending_scene.as_ref(), Some(ActiveScene::Planet(_))));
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
        assert!(matches!(app.pending_scene.as_ref().map(ActiveScene::kind), Some(GameSceneKind::Rocket)));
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
}
