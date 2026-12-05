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

#[cfg(all(test, feature = "native-jolt"))]
#[path = "scene/rocket_contact_tests.rs"]
mod rocket_contact_tests;

use std::sync::Arc;
use std::time::{Duration, Instant};

/// Upper bound for `WaitUntil` while the swapchain surface is hidden/non-drawable.
const HIDDEN_SURFACE_WAKE: Duration = Duration::from_millis(500);

use winit::application::ApplicationHandler;
use winit::event::{DeviceEvent, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, DeviceEvents, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowAttributes, WindowId};

use camera::Camera;
use cli::parse_native_launch_args;
use world::regional_relief::{
    planet_load_admission, should_commit_planet_load_after_qa, RegionalReliefLocalPack,
    RegionalReliefPlanetAdmission, RegionalReliefQaEvent, RegionalReliefQaPaths,
    RegionalReliefQaState, REGIONAL_RELIEF_QA_ADMISSION_DEADLINE,
};
use world::regional_relief_stream::{RegionalReliefLiveStream, RegionalReliefStreamEvent};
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
    pending_scene: Option<GameSceneKind>,
    /// Desktop `--scene` request; applied once after the first GPU surface is ready.
    startup_scene: Option<GameSceneKind>,
    regional_relief_qa: Option<RegionalReliefQaPaths>,
    regional_relief_pack: Option<RegionalReliefLocalPack>,
    regional_relief_stream: RegionalReliefLiveStream,
    regional_relief_qa_state: RegionalReliefQaState,
    regional_relief_qa_error: Option<String>,
    /// True after overview warmup was started for the active explicit regional launch.
    regional_relief_qa_ignore_late_ready: bool,
    regional_relief_warmup_committed: bool,
    loading_started: Option<Instant>,
    player: Option<player::gameplay::GamePlayer>,
    rocket: Option<rocket::GameRocket>,
    gameplay_error: Option<String>,
    /// One bounded `reconfigure_for_current_window` until the next successful present or resize.
    surface_recovery_pending: bool,
}

impl App {
    fn suspend_surface(&mut self) {
        self.input = InputState::default();
        self.ui = None;
        self.gpu = None;
        self.window = None;
        self.regional_relief_warmup_committed = false;
        self.surface_recovery_pending = false;
        self.last_frame = Instant::now();
    }

    fn new(
        startup_scene: Option<GameSceneKind>,
        regional_relief_qa: Option<RegionalReliefQaPaths>,
        regional_relief_pack: Option<RegionalReliefLocalPack>,
    ) -> Self {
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
            regional_relief_qa,
            regional_relief_pack,
            regional_relief_stream: RegionalReliefLiveStream::default(),
            regional_relief_qa_state: RegionalReliefQaState::default(),
            regional_relief_qa_error: None,
            regional_relief_qa_ignore_late_ready: false,
            regional_relief_warmup_committed: false,
            loading_started: None,
            player: None,
            rocket: None,
            gameplay_error: None,
            surface_recovery_pending: false,
        }
    }

    fn finish_render_frame(&mut self, result: Result<(), gfx::RenderError>) {
        match result {
            Ok(()) => self.surface_recovery_pending = false,
            Err(error) => self.apply_render_frame_error(error),
        }
    }

    fn apply_render_frame_error(&mut self, error: gfx::RenderError) {
        use gfx::RenderError;
        match error {
            RenderError::Admission(admission) => {
                log::error!("Frame admission rejected: {admission}");
            }
            RenderError::Acquire(acquire) => match surface_acquire_policy(
                self.surface_recovery_pending,
                acquire.clone(),
                self.window.as_ref().is_some_and(|window| {
                    let size = window.inner_size();
                    size.width > 0 && size.height > 0
                }),
            ) {
                SurfaceAcquirePolicy::SkipFrame => {}
                SurfaceAcquirePolicy::AlreadyRecovering => log::warn!(
                    "Surface acquire needs recovery but reconfigure already pending; waiting for present or resize"
                ),
                SurfaceAcquirePolicy::DeferredZeroSize => log::warn!(
                    "Surface acquire recovery deferred: window missing or zero-sized"
                ),
                SurfaceAcquirePolicy::LogOnly => log::error!(
                    "Surface acquire failed ({acquire:?}); no automatic device restart"
                ),
                SurfaceAcquirePolicy::ReconfigureOnce => {
                    let Some(gpu) = self.gpu.as_mut() else {
                        log::warn!("Surface acquire recovery skipped: GPU not initialized");
                        return;
                    };
                    if gpu.reconfigure_for_current_window(&self.settings) {
                        self.surface_recovery_pending = true;
                        log::info!(
                            "Surface reconfigured from current window size after acquire failure"
                        );
                    }
                }
            },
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

    fn regional_relief_overview_fallback_for_admission(
        &self,
        admission: RegionalReliefPlanetAdmission,
    ) -> bool {
        admission == RegionalReliefPlanetAdmission::ProceedOverview
            && matches!(
                self.regional_relief_qa_state,
                RegionalReliefQaState::Loading { .. }
            )
    }

    fn planet_load_admission_now(&self) -> RegionalReliefPlanetAdmission {
        planet_load_admission(
            self.regional_relief_qa.as_ref(),
            &self.regional_relief_qa_state,
            self.loading_started,
            Instant::now(),
        )
    }

    fn begin_regional_relief_qa_if_needed(&mut self, kind: GameSceneKind, body_radius: f64) {
        if kind != GameSceneKind::Planet {
            return;
        }
        let Some(paths) = self.regional_relief_qa.as_ref() else {
            return;
        };
        self.regional_relief_qa_state
            .start_if_needed(paths, body_radius);
        if self.regional_relief_qa_error.is_none() {
            if let Some(error) = self
                .regional_relief_qa_state
                .recorded_error()
                .map(str::to_owned)
            {
                self.regional_relief_qa_error = Some(error);
            }
        }
    }

    fn commit_scene_load_after_admission(
        &mut self,
        kind: GameSceneKind,
        admission: RegionalReliefPlanetAdmission,
    ) -> bool {
        let scene = ActiveScene::new(kind);
        let settings = scene.default_settings();
        let overview_fallback = self.regional_relief_overview_fallback_for_admission(admission);
        if overview_fallback {
            self.regional_relief_qa_ignore_late_ready = true;
            log::warn!(
                "Regional relief QA deadline exceeded (>{:?}); falling back to overview warmup once",
                REGIONAL_RELIEF_QA_ADMISSION_DEADLINE
            );
        }
        let Some(gpu) = self.gpu.as_mut() else {
            self.pending_scene = Some(kind);
            self.loading_started = Some(Instant::now());
            self.mode = AppMode::Loading;
            return false;
        };
        if let Err(error) = gpu.load_scene(
            &scene,
            &settings,
            self.regional_relief_qa.as_ref(),
            &self.regional_relief_qa_state,
            overview_fallback,
        ) {
            log::error!("Scene data admission: {error}");
            self.gameplay_error = Some(error);
            self.return_to_menu();
            return false;
        }
        if gpu.is_ray_ready() {
            self.regional_relief_warmup_committed = true;
            self.finish_enter_scene(kind);
            return true;
        }
        if !self.regional_relief_warmup_committed {
            gpu.start_ray_warmup();
            self.regional_relief_warmup_committed = true;
        }
        self.pending_scene = Some(kind);
        if self.loading_started.is_none() {
            self.loading_started = Some(Instant::now());
        }
        self.mode = AppMode::Loading;
        false
    }

    fn begin_scene_load(&mut self, kind: GameSceneKind) {
        self.input.reset_touch();
        self.regional_relief_qa_ignore_late_ready = false;
        self.regional_relief_warmup_committed = false;
        self.regional_relief_stream.reset_for_scene();
        let scene = ActiveScene::new(kind);
        self.begin_regional_relief_qa_if_needed(kind, scene.gravity_body_radius_f64());
        if kind == GameSceneKind::Planet && self.regional_relief_qa.is_some() {
            self.loading_started = Some(Instant::now());
            let admission = self.planet_load_admission_now();
            if admission == RegionalReliefPlanetAdmission::Pending {
                self.pending_scene = Some(kind);
                self.mode = AppMode::Loading;
                return;
            }
            let _ = self.commit_scene_load_after_admission(kind, admission);
            return;
        }
        let _ = self.commit_scene_load_after_admission(
            kind,
            RegionalReliefPlanetAdmission::ProceedOverview,
        );
    }

    fn finish_enter_scene(&mut self, kind: GameSceneKind) {
        self.input.reset_touch();
        self.regional_relief_stream.reset_for_scene();
        let scene = ActiveScene::new(kind);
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
            if let Err(error) = gpu.load_scene(
                &scene,
                &self.settings,
                self.regional_relief_qa.as_ref(),
                &self.regional_relief_qa_state,
                self.regional_relief_qa_ignore_late_ready,
            ) {
                log::error!("Scene data admission: {error}");
                self.gameplay_error = Some(error);
                self.return_to_menu();
                return;
            }
        }
        if self.regional_relief_qa_error.is_none() {
            if let Some(error) = self
                .regional_relief_qa_state
                .recorded_error()
                .map(str::to_owned)
            {
                self.regional_relief_qa_error = Some(error);
            }
        }
        self.scene = Some(scene);
        self.mode = AppMode::Playing;
        self.pending_scene = None;
        self.loading_started = None;
    }

    fn surface_hidden_idle(&mut self, event_loop: &ActiveEventLoop) {
        let now = Instant::now();
        self.last_frame = now;
        self.poll_ray_warmup();
        self.poll_regional_relief_qa();
        if let Some(window) = &self.window {
            self.input.apply_pointer(window);
            self.input.end_frame();
        }
        event_loop.set_control_flow(ControlFlow::WaitUntil(now + HIDDEN_SURFACE_WAKE));
    }

    fn tick_regional_relief_live_stream(&mut self) {
        let Some(pack) = self.regional_relief_pack.clone() else {
            return;
        };
        let Some(scene) = self.scene.as_ref() else {
            return;
        };
        if scene.kind() != GameSceneKind::Planet {
            return;
        }
        if !self
            .gpu
            .as_ref()
            .is_some_and(|gpu| gpu.is_ray_ready() && gpu.live_regional_v1_replacement_ready())
        {
            return;
        }
        let body_relative = self.camera.pos.sub(scene.body_center_world());
        let body_radius = scene.gravity_body_radius_f64();
        let allow_load = self.regional_relief_qa_error.is_none();
        let ready_packet = match self.regional_relief_stream.tick(
            &pack,
            body_radius,
            body_relative,
            allow_load,
        ) {
            Some(RegionalReliefStreamEvent::Ready(packet)) => Some(packet),
            Some(RegionalReliefStreamEvent::Failed(error)) => {
                log::warn!("Regional relief live pack read failed: {error}");
                None
            }
            None => None,
        };
        if let (Some(packet), Some(gpu), Some(scene)) = (
            ready_packet,
            self.gpu.as_mut(),
            self.scene.as_ref(),
        ) {
            gpu.try_stage_live_regional_v1_relief_packet(scene, packet);
        }
    }

    fn poll_regional_relief_qa(&mut self) {
        if self.regional_relief_qa.is_none() {
            return;
        }
        if let Some(event) = self.regional_relief_qa_state.poll() {
            match event {
                RegionalReliefQaEvent::Failed(error) => {
                    log::warn!("Regional relief QA rejected: {error}");
                    self.regional_relief_qa_error = Some(error);
                }
                RegionalReliefQaEvent::Ready => {
                    self.regional_relief_qa_error = None;
                }
            }
        }
        if self.mode != AppMode::Loading || self.pending_scene != Some(GameSceneKind::Planet) {
            return;
        }
        let admission = self.planet_load_admission_now();
        if !should_commit_planet_load_after_qa(
            admission,
            self.regional_relief_qa_ignore_late_ready,
            self.regional_relief_warmup_committed,
        ) {
            return;
        }
        let Some(kind) = self.pending_scene else {
            return;
        };
        let _ = self.commit_scene_load_after_admission(kind, admission);
    }

    fn poll_ray_warmup(&mut self) {
        let became_ready = self
            .gpu
            .as_mut()
            .map(|gpu| gpu.poll_ray_warmup())
            .unwrap_or(false);

        if became_ready {
            if self.pending_scene.is_some() && !self.regional_relief_warmup_committed {
                return;
            }
            if let Some(kind) = self.pending_scene.take() {
                self.finish_enter_scene(kind);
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
        self.regional_relief_qa_ignore_late_ready = false;
        self.regional_relief_warmup_committed = false;
        self.regional_relief_stream.reset_for_scene();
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

        self.poll_ray_warmup();
        self.poll_regional_relief_qa();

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
                    if let Err(error) = player.advance(
                        frame_dt,
                        self.camera.yaw,
                        self.input.movement_axes(),
                        input::key_shift(&self.input),
                        self.camera.mode == camera::CameraMode::Ball && !self.settings_open,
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
                self.tick_regional_relief_live_stream();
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

    fn render_frame(&mut self, event_loop: &ActiveEventLoop) {
        self.apply_mouse_from_input();
        let elapsed = self.start.elapsed().as_secs_f32();
        let draw_scene = self.mode == AppMode::Playing;
        let warmup_elapsed = self.warmup_elapsed_secs();
        let loading_failed = self
            .gpu
            .as_ref()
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
            let camera = self.camera.clone();
            let result = gpu.render(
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
            self.finish_render_frame(result);
        } else if let (Some(gpu), Some(ui)) = (self.gpu.as_mut(), self.ui.as_mut()) {
            let dummy = ActiveScene::new(GameSceneKind::Planet);
            let camera = Camera::at_planet_spawn(dummy.render_origin());
            let mode = self.mode;
            let result = gpu.render(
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
            );
            self.finish_render_frame(result);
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
                if let Err(error) = gpu.load_scene(
                    scene,
                    &self.settings,
                    self.regional_relief_qa.as_ref(),
                    &self.regional_relief_qa_state,
                    self.regional_relief_qa_ignore_late_ready,
                ) {
                    self.gameplay_error = Some(error);
                    self.return_to_menu();
                    return;
                }
                if !gpu.is_ray_ready() && !self.regional_relief_warmup_committed {
                    gpu.start_ray_warmup();
                    self.regional_relief_warmup_committed = true;
                }
            }
        } else if self.mode == AppMode::Loading {
            if let Some(kind) = self.pending_scene {
                self.begin_scene_load(kind);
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
                    self.surface_recovery_pending = false;
                    gpu.resize(size.width, size.height, &self.settings);
                }
            }
            WindowEvent::ScaleFactorChanged { .. } => {
                self.input.reset_touch();
            }
            WindowEvent::RedrawRequested => {
                if self
                    .window
                    .as_deref()
                    .is_some_and(window_surface_non_drawable_from_window)
                {
                    return;
                }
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
        if self
            .window
            .as_deref()
            .is_some_and(window_surface_non_drawable_from_window)
        {
            self.surface_hidden_idle(event_loop);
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

fn run_event_loop(
    event_loop: EventLoop<()>,
    startup_scene: Option<GameSceneKind>,
    regional_relief_qa: Option<RegionalReliefQaPaths>,
    regional_relief_pack: Option<RegionalReliefLocalPack>,
) {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
    event_loop.listen_device_events(DeviceEvents::Always);
    let mut app = App::new(startup_scene, regional_relief_qa, regional_relief_pack);
    event_loop.run_app(&mut app).expect("event loop failed");
}

/// Desktop entrypoint. Mobile hosts supply their platform-owned event loop.
#[cfg(not(target_os = "android"))]
pub fn run() {
    let launch = parse_native_launch_args(std::env::args().skip(1)).unwrap_or_else(|error| {
        eprintln!("gl-native: {error}");
        std::process::exit(2);
    });
    run_event_loop(
        EventLoop::new().expect("failed to create event loop"),
        launch.scene,
        launch.regional_relief_qa,
        launch.regional_relief_pack,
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
    run_event_loop(event_loop, None, None);
}

/// True when the host must not acquire or present (minimized and/or zero-sized).
/// Unfocused windows remain drawable; `minimized == None` is treated as not minimized.
pub(crate) fn window_surface_non_drawable(
    minimized: Option<bool>,
    width: u32,
    height: u32,
) -> bool {
    width == 0 || height == 0 || minimized == Some(true)
}

pub(crate) fn window_surface_non_drawable_from_window(window: &Window) -> bool {
    let size = window.inner_size();
    window_surface_non_drawable(window.is_minimized(), size.width, size.height)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SurfaceAcquirePolicy {
    SkipFrame,
    ReconfigureOnce,
    AlreadyRecovering,
    DeferredZeroSize,
    LogOnly,
}

pub(crate) fn surface_acquire_policy(
    pending: bool,
    error: wgpu::SurfaceError,
    window_nonzero: bool,
) -> SurfaceAcquirePolicy {
    match error {
        wgpu::SurfaceError::Timeout => SurfaceAcquirePolicy::SkipFrame,
        wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated => {
            if pending {
                SurfaceAcquirePolicy::AlreadyRecovering
            } else if window_nonzero {
                SurfaceAcquirePolicy::ReconfigureOnce
            } else {
                SurfaceAcquirePolicy::DeferredZeroSize
            }
        }
        wgpu::SurfaceError::OutOfMemory | wgpu::SurfaceError::Other => SurfaceAcquirePolicy::LogOnly,
    }
}

#[cfg(test)]
mod surface_hidden_tests {
    use super::window_surface_non_drawable;

    #[test]
    fn minimized_or_zero_size_blocks_draw() {
        assert!(window_surface_non_drawable(Some(true), 1280, 800));
        assert!(window_surface_non_drawable(None, 0, 800));
        assert!(window_surface_non_drawable(Some(false), 1280, 0));
    }

    #[test]
    fn visible_nonzero_surface_allows_draw() {
        assert!(!window_surface_non_drawable(None, 1280, 800));
        assert!(!window_surface_non_drawable(Some(false), 1280, 800));
        assert!(!window_surface_non_drawable(None, 1, 1));
    }
}

#[cfg(test)]
mod render_error_policy_tests {
    use super::{surface_acquire_policy, SurfaceAcquirePolicy};

    #[test]
    fn timeout_skips_without_recovery() {
        assert_eq!(
            surface_acquire_policy(false, wgpu::SurfaceError::Timeout, true),
            SurfaceAcquirePolicy::SkipFrame
        );
    }

    #[test]
    fn lost_reconfigures_once_when_window_ready() {
        assert_eq!(
            surface_acquire_policy(false, wgpu::SurfaceError::Lost, true),
            SurfaceAcquirePolicy::ReconfigureOnce
        );
        assert_eq!(
            surface_acquire_policy(true, wgpu::SurfaceError::Outdated, true),
            SurfaceAcquirePolicy::AlreadyRecovering
        );
    }

    #[test]
    fn zero_sized_window_defers_lost_recovery() {
        assert_eq!(
            surface_acquire_policy(false, wgpu::SurfaceError::Lost, false),
            SurfaceAcquirePolicy::DeferredZeroSize
        );
    }

    #[test]
    fn oom_and_other_log_without_device_restart_policy() {
        assert_eq!(
            surface_acquire_policy(false, wgpu::SurfaceError::OutOfMemory, true),
            SurfaceAcquirePolicy::LogOnly
        );
        assert_eq!(
            surface_acquire_policy(false, wgpu::SurfaceError::Other, true),
            SurfaceAcquirePolicy::LogOnly
        );
    }
}

#[cfg(test)]
mod host_lifecycle_tests {
    use super::*;

    #[test]
    fn default_launch_keeps_scene_menu_without_startup_scene() {
        let app = App::new(None, None, None);
        assert!(app.mode == AppMode::SceneMenu);
        assert!(app.startup_scene.is_none());
        assert!(app.scene.is_none());
        assert!(app.pending_scene.is_none());
    }

    #[test]
    fn desktop_startup_scene_is_queued_until_surface_init() {
        let app = App::new(Some(GameSceneKind::Orbit), None, None);
        assert!(app.mode == AppMode::SceneMenu);
        assert!(matches!(app.startup_scene, Some(GameSceneKind::Orbit)));
        assert!(app.scene.is_none());
        assert!(app.pending_scene.is_none());
    }

    #[test]
    fn suspension_preserves_scene_camera_settings_and_pending_load() {
        let mut app = App::new(None, None, None);
        app.mode = AppMode::Playing;
        app.scene = Some(ActiveScene::new(GameSceneKind::LabRoom));
        app.camera.pos = math::Vec3::new(12.0, 34.0, 56.0);
        app.camera.yaw = 87.0;
        app.settings.fov = 73.0;
        app.pending_scene = Some(GameSceneKind::Rocket);
        app.gameplay_error = Some("retained status".into());
        app.input.keys.insert(KeyCode::KeyW);
        app.input.pointer_locked = true;
        app.input.mouse_delta = (8.0, -3.0);
        app.surface_recovery_pending = true;
        app.suspend_surface();
        assert!(!app.surface_recovery_pending);
        assert!(app.mode == AppMode::Playing);
        assert!(matches!(app.scene.as_ref().map(ActiveScene::kind), Some(GameSceneKind::LabRoom)));
        assert_eq!(app.camera.pos.x, 12.0);
        assert_eq!(app.camera.pos.y, 34.0);
        assert_eq!(app.camera.pos.z, 56.0);
        assert_eq!(app.camera.yaw, 87.0);
        assert_eq!(app.settings.fov, 73.0);
        assert!(matches!(app.pending_scene, Some(GameSceneKind::Rocket)));
        assert_eq!(app.gameplay_error.as_deref(), Some("retained status"));
        assert!(app.input.keys.is_empty());
        assert!(!app.input.pointer_locked);
        assert_eq!(app.input.mouse_delta, (0.0, 0.0));
    }

    #[test]
    fn repeated_suspension_is_safe_without_a_surface_or_gpu() {
        let mut app = App::new(None, None, None);
        app.suspend_surface();
        app.suspend_surface();
        assert!(app.window.is_none() && app.gpu.is_none() && app.ui.is_none());
        assert!(app.mode == AppMode::SceneMenu);
        assert!(app.scene.is_none() && app.player.is_none() && app.rocket.is_none());
    }
}
