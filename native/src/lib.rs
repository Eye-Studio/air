mod camera;
mod character;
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
use std::time::Instant;

use winit::application::ApplicationHandler;
use winit::event::{DeviceEvent, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, DeviceEvents, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowAttributes, WindowId};

use camera::{
    Camera, FOREST_CAMERA_BENCH_MOVING_FRAMES, FOREST_CAMERA_BENCH_STATIONARY_FRAMES,
};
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

/// Opt-in Windows Forest camera benchmark driven without OS input injection.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum ForestCameraBenchPhase {
    Boot,
    WaitReady,
    WaitReflections,
    Stationary { completed: u32 },
    Moving { completed: u32 },
    Finished,
}

struct ForestCameraBench {
    phase: ForestCameraBenchPhase,
}

fn forest_camera_bench_requested() -> bool {
    cfg!(target_os = "windows")
        && std::env::var("AIR_FOREST_CAMERA_BENCH").as_deref() == Ok("1")
        && std::env::var("AIR_FRAME_PROFILE").as_deref() == Ok("1")
}

fn reflection_work_settled(rows: &[gfx::ShaderLine], settings: &Settings) -> bool {
    if !settings.enable_reflections {
        return true;
    }
    let mut saw_specular = false;
    for row in rows {
        let id = row.id.as_str();
        // Forest reflections own Specular (no Glass). Glossy may follow if demanded.
        let reflection_related =
            id.contains("specular") || id.contains("glass") || id == "glossy";
        if !reflection_related {
            continue;
        }
        if id.contains("specular") {
            saw_specular = true;
        }
        if row.state != "ready" && row.state != "failed" {
            return false;
        }
    }
    saw_specular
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
    loading_started: Option<Instant>,
    player: Option<player::gameplay::GamePlayer>,
    rocket: Option<rocket::GameRocket>,
    gameplay_error: Option<String>,
    forest_camera_bench: Option<ForestCameraBench>,
}

impl App {
    fn suspend_surface(&mut self) {
        self.input = InputState::default();
        self.ui = None;
        self.gpu = None;
        self.window = None;
        self.last_frame = Instant::now();
    }

    fn new() -> Self {
        let now = Instant::now();
        let forest_camera_bench = if forest_camera_bench_requested() {
            log::info!(
                "forest-camera-bench phase=boot flags=AIR_FOREST_CAMERA_BENCH=1,AIR_FRAME_PROFILE=1 stationary>={} moving>={}",
                FOREST_CAMERA_BENCH_STATIONARY_FRAMES,
                FOREST_CAMERA_BENCH_MOVING_FRAMES
            );
            Some(ForestCameraBench {
                phase: ForestCameraBenchPhase::Boot,
            })
        } else {
            None
        };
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
            loading_started: None,
            player: None,
            rocket: None,
            gameplay_error: None,
            forest_camera_bench,
        }
    }

    fn forest_camera_bench_owns_camera(&self) -> bool {
        matches!(
            self.forest_camera_bench.as_ref().map(|b| b.phase),
            Some(
                ForestCameraBenchPhase::Stationary { .. }
                    | ForestCameraBenchPhase::Moving { .. }
                    | ForestCameraBenchPhase::WaitReflections
            )
        )
    }

    fn advance_forest_camera_bench_after_present(
        &mut self,
        presented_ok: bool,
        event_loop: &ActiveEventLoop,
    ) {
        if self.forest_camera_bench.is_none() || !presented_ok {
            return;
        }
        let ray_ready = self.gpu.as_ref().is_some_and(|g| g.is_ray_ready());
        let rows = self
            .gpu
            .as_ref()
            .map(|g| g.shader_rows())
            .unwrap_or_default();
        let reflections_ok = reflection_work_settled(&rows, &self.settings);
        let playing = self.mode == AppMode::Playing;
        let fps = self.fps;
        let next = {
            let bench = self.forest_camera_bench.as_mut().unwrap();
            match bench.phase {
                ForestCameraBenchPhase::Boot => None,
                ForestCameraBenchPhase::WaitReady => {
                    if playing && ray_ready {
                        log::info!("forest-camera-bench phase=wait-reflections");
                        Some(ForestCameraBenchPhase::WaitReflections)
                    } else {
                        None
                    }
                }
                ForestCameraBenchPhase::WaitReflections => {
                    if ray_ready && reflections_ok {
                        log::info!(
                            "forest-camera-bench phase=stationary target={}",
                            FOREST_CAMERA_BENCH_STATIONARY_FRAMES
                        );
                        Some(ForestCameraBenchPhase::Stationary { completed: 0 })
                    } else {
                        None
                    }
                }
                ForestCameraBenchPhase::Stationary { completed } => {
                    if !(playing && ray_ready) {
                        None
                    } else {
                        let completed = completed + 1;
                        if completed == 1
                            || completed % 60 == 0
                            || completed >= FOREST_CAMERA_BENCH_STATIONARY_FRAMES
                        {
                            log::info!(
                                "forest-camera-bench phase=stationary completed={completed}/{}",
                                FOREST_CAMERA_BENCH_STATIONARY_FRAMES
                            );
                        }
                        if completed >= FOREST_CAMERA_BENCH_STATIONARY_FRAMES {
                            log::info!(
                                "forest-camera-bench phase=moving target={}",
                                FOREST_CAMERA_BENCH_MOVING_FRAMES
                            );
                            Some(ForestCameraBenchPhase::Moving { completed: 0 })
                        } else {
                            Some(ForestCameraBenchPhase::Stationary { completed })
                        }
                    }
                }
                ForestCameraBenchPhase::Moving { completed } => {
                    if !(playing && ray_ready) {
                        None
                    } else {
                        let completed = completed + 1;
                        if completed == 1
                            || completed % 60 == 0
                            || completed >= FOREST_CAMERA_BENCH_MOVING_FRAMES
                        {
                            log::info!(
                                "forest-camera-bench phase=moving completed={completed}/{}",
                                FOREST_CAMERA_BENCH_MOVING_FRAMES
                            );
                        }
                        if completed >= FOREST_CAMERA_BENCH_MOVING_FRAMES {
                            log::info!(
                                "forest-camera-bench phase=done stationary={} moving={} fps≈{:.1}",
                                FOREST_CAMERA_BENCH_STATIONARY_FRAMES,
                                FOREST_CAMERA_BENCH_MOVING_FRAMES,
                                fps
                            );
                            Some(ForestCameraBenchPhase::Finished)
                        } else {
                            Some(ForestCameraBenchPhase::Moving { completed })
                        }
                    }
                }
                ForestCameraBenchPhase::Finished => None,
            }
        };
        let Some(next) = next else {
            return;
        };
        let finished = next == ForestCameraBenchPhase::Finished;
        if matches!(
            next,
            ForestCameraBenchPhase::WaitReflections
                | ForestCameraBenchPhase::Stationary { .. }
                | ForestCameraBenchPhase::Moving { .. }
        ) {
            self.camera.mode = camera::CameraMode::Free;
            if let Some(scene) = self.scene.as_ref() {
                let progress = match next {
                    ForestCameraBenchPhase::Moving { completed } => {
                        f64::from(completed) / f64::from(FOREST_CAMERA_BENCH_MOVING_FRAMES)
                    }
                    _ => 0.0,
                };
                let _ = self.camera.apply_forest_camera_bench_route(scene, progress);
            }
        }
        self.forest_camera_bench.as_mut().unwrap().phase = next;
        if finished {
            self.return_to_menu();
            event_loop.exit();
        }
    }

    fn drive_forest_camera_bench(&mut self) {
        let phase = match self.forest_camera_bench.as_ref() {
            Some(bench) => bench.phase,
            None => return,
        };
        match phase {
            ForestCameraBenchPhase::Boot => {
                if self.window.is_none() || self.gpu.is_none() || self.mode != AppMode::SceneMenu {
                    return;
                }
                log::info!("forest-camera-bench phase=select-forest via begin_scene_load");
                self.forest_camera_bench.as_mut().unwrap().phase =
                    ForestCameraBenchPhase::WaitReady;
                self.begin_scene_load(GameSceneKind::Forest);
            }
            ForestCameraBenchPhase::WaitReady => {
                if let Some(err) = self.gpu.as_ref().and_then(|g| g.ray_warmup_failed()) {
                    log::error!("forest-camera-bench phase=failed warmup={err}");
                    self.forest_camera_bench.as_mut().unwrap().phase =
                        ForestCameraBenchPhase::Finished;
                }
            }
            ForestCameraBenchPhase::WaitReflections
            | ForestCameraBenchPhase::Stationary { .. } => {
                self.settings_open = false;
                self.camera.mode = camera::CameraMode::Free;
                if let Some(scene) = self.scene.as_ref() {
                    let _ = self.camera.apply_forest_camera_bench_route(scene, 0.0);
                }
            }
            ForestCameraBenchPhase::Moving { completed } => {
                self.settings_open = false;
                self.camera.mode = camera::CameraMode::Free;
                let progress = f64::from(completed) / f64::from(FOREST_CAMERA_BENCH_MOVING_FRAMES);
                if let Some(scene) = self.scene.as_ref() {
                    let _ = self.camera.apply_forest_camera_bench_route(scene, progress);
                }
            }
            ForestCameraBenchPhase::Finished => {}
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
        self.input.reset_touch();
        let scene = ActiveScene::new(kind);
        let settings = scene.default_settings();
        if let Some(gpu) = self.gpu.as_mut() {
            if let Err(error) = gpu.load_scene(&scene, &settings) {
                log::error!("Scene data admission: {error}");
                self.gameplay_error = Some(error);
                self.return_to_menu();
                return;
            }
            if gpu.is_ray_ready() {
                self.finish_enter_scene(kind);
                return;
            }
            gpu.start_ray_warmup();
        }
        self.pending_scene = Some(kind);
        self.loading_started = Some(Instant::now());
        self.mode = AppMode::Loading;
    }

    fn finish_enter_scene(&mut self, kind: GameSceneKind) {
        self.input.reset_touch();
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
            if let Err(error) = gpu.load_scene(&scene, &self.settings) {
                log::error!("Scene data admission: {error}");
                self.gameplay_error = Some(error);
                self.return_to_menu();
                return;
            }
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
        if self.mode == AppMode::Playing
            && !self.settings_open
            && !self.forest_camera_bench_owns_camera()
        {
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
        self.drive_forest_camera_bench();
        let bench_owns_camera = self.forest_camera_bench_owns_camera();

        if self.mode == AppMode::Playing {
            if !bench_owns_camera && self.input.take_camera_toggle() && !self.settings_open {
                self.toggle_camera();
            }
            if !bench_owns_camera && self.input.take_tab() {
                self.settings_open = !self.settings_open;
                self.input.reset_touch();
                if self.settings_open {
                    self.input.release_mouse_look();
                }
            }
            if !bench_owns_camera && self.input.take_m() {
                self.return_to_menu();
            }
            if !bench_owns_camera && self.input.take_bracket_left() {
                self.settings.fov = (self.settings.fov - 2.0).max(60.0);
            }
            if !bench_owns_camera && self.input.take_bracket_right() {
                self.settings.fov = (self.settings.fov + 2.0).min(140.0);
            }
            if !bench_owns_camera && self.input.scroll_y.abs() > 0.0 && self.settings_open {
                self.settings.fov =
                    (self.settings.fov + self.input.scroll_y * 2.0).clamp(60.0, 140.0);
            }

            if let Some(scene) = self.scene.as_ref() {
                let prev_pos = self.camera.pos;
                if !bench_owns_camera && !self.settings_open {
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
                    let jump = if bench_owns_camera {
                        self.input.take_jump();
                        false
                    } else {
                        self.input.take_jump()
                    };
                    let axes = if bench_owns_camera {
                        [0.0, 0.0]
                    } else {
                        self.input.movement_axes()
                    };
                    if let Err(error) = player.advance(
                        frame_dt,
                        self.camera.yaw,
                        axes,
                        !bench_owns_camera && input::key_shift(&self.input),
                        !bench_owns_camera
                            && self.camera.mode == camera::CameraMode::Ball
                            && !self.settings_open,
                        jump,
                    ) {
                        log::error!("Game physics step: {error}");
                        self.gameplay_error = Some(error);
                    }
                    if !bench_owns_camera && self.camera.mode == camera::CameraMode::Ball {
                        self.camera
                            .follow_player(player.position, player.up(), scene);
                    }
                } else {
                    self.input.take_jump();
                }
                let moved = self.camera.pos.sub(prev_pos);
                self.last_speed = if dt > 0.0 { moved.length() / dt } else { 0.0 };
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
        if !self.forest_camera_bench_owns_camera() {
            self.apply_mouse_from_input();
        }
        let elapsed = self.start.elapsed().as_secs_f32();
        let draw_scene = self.mode == AppMode::Playing;
        let warmup_elapsed = self.warmup_elapsed_secs();
        let loading_failed = self
            .gpu
            .as_ref()
            .and_then(|gpu| gpu.ray_warmup_failed())
            .map(str::to_owned);
        let ray_ready = self.gpu.as_ref().is_some_and(|g| g.is_ray_ready());
        let mut presented_ready_scene = false;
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
            ) {
                log::error!("render error: {err}");
            } else {
                presented_ready_scene = draw_scene && ray_ready;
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
        self.advance_forest_camera_bench_after_present(presented_ready_scene, event_loop);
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

fn run_event_loop(event_loop: EventLoop<()>) {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
    event_loop.listen_device_events(DeviceEvents::Always);
    let mut app = App::new();
    event_loop.run_app(&mut app).expect("event loop failed");
}

/// Desktop entrypoint. Mobile hosts supply their platform-owned event loop.
#[cfg(not(target_os = "android"))]
pub fn run() {
    run_event_loop(EventLoop::new().expect("failed to create event loop"));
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
    run_event_loop(event_loop);
}

#[cfg(test)]
mod host_lifecycle_tests {
    use super::*;

    #[test]
    fn forest_camera_bench_arms_only_when_explicit_windows_flags_are_set() {
        let app = App::new();
        assert_eq!(
            app.forest_camera_bench.is_some(),
            forest_camera_bench_requested()
        );
    }

    #[test]
    fn suspension_preserves_scene_camera_settings_and_pending_load() {
        let mut app = App::new();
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
        app.suspend_surface();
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
        let mut app = App::new();
        app.suspend_surface();
        app.suspend_surface();
        assert!(app.window.is_none() && app.gpu.is_none() && app.ui.is_none());
        assert!(app.mode == AppMode::SceneMenu);
        assert!(app.scene.is_none() && app.player.is_none() && app.rocket.is_none());
    }
}
