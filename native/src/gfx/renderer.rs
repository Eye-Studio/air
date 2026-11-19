use std::sync::Arc;

use winit::window::Window;

use crate::camera::Camera;
use crate::gfx::frame_targets::FrameTargets;
use crate::gfx::pipelines::{create_post_pipelines, PostPipelines};
use std::sync::mpsc;

use super::pro_frame::{
    CharacterComposition, FrameOptions, OptionalKind, OptionalPasses, ProFrameGraph,
    ProFrameTargets, RigidComposition,
};
use super::pro_transport::ProTransportPass;
use super::shader_profile::ShaderProfile;
use super::shader_progress::{ShaderLine, ShaderProgress};
use crate::gfx::ray_init::{
    poll_ray_warmup, spawn_ray_warmup, RayWarmupState, SceneActors, WarmupRequest,
};
use crate::gfx::scene_buffers::SceneBuffers;
use crate::gfx::textures::SceneTextures;
use crate::gfx::uniforms::{write_post_uniforms, FrameState, PostCameraState, ViewState};
use crate::scene::{ActiveScene, SceneGpuData};
use crate::settings::Settings;
use crate::ui::UiLayer;

pub struct GpuRenderer {
    window: Arc<Window>,
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    backend_name: String,
    adapter_name: String,

    scene_buffers: SceneBuffers,
    scene_textures: SceneTextures,
    graph: Option<ProFrameGraph>,
    graph_targets: Option<ProFrameTargets>,
    requested_warmup: WarmupRequest,
    ready_warmup: Option<WarmupRequest>,
    queued_warmup: bool,
    progress: ShaderProgress,
    optional_job: Option<(
        WarmupRequest,
        OptionalKind,
        mpsc::Receiver<Result<OptionalPasses, String>>,
    )>,
    optional_failures: Vec<(OptionalKind, String)>,
    ray_warmup: RayWarmupState,
    max_texture_dim: u32,
    post_pipelines: PostPipelines,
    post_uniform_buffer: wgpu::Buffer,
    frame_targets: FrameTargets,

    post_uniform_data: Vec<f32>,
    frame_state: FrameState,
    stochastic_sample_tick: u32,
    scene_gpu_base: SceneGpuData,
    prev_post_camera: PostCameraState,
    post_camera_valid: bool,
    character: Option<super::native_character::NativeCharacter>,
    character_shadow_refit: Option<super::character_shadow_refit::CharacterShadowRefitPass>,
    rigid: Option<super::native_rigid::NativeRigid>,
    plume: Option<super::rocket_plume::PlumePass>,
    fog: Option<super::local_fog::LocalFog>,
    reset_character: bool,
    previous_ray_eye: Option<crate::math::Vec3>,
    frame_profile: Option<super::frame_profile::FrameProfile>,
}

impl GpuRenderer {
    pub async fn new(window: Arc<Window>) -> Result<(Self, UiLayer), String> {
        let size = window.inner_size();
        let setup = super::instance::descriptor()?;
        let instance = wgpu::Instance::new(&setup.descriptor);

        let surface = instance
            .create_surface(window.clone())
            .map_err(|e| format!("create_surface: {e}"))?;

        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: Some(&surface),
                force_fallback_adapter: false,
            })
            .await
            .ok_or_else(|| "no compatible GPU adapter".to_string())?;

        let backend_name = format!("{:?}", adapter.get_info().backend);
        let adapter_name = adapter.get_info().name.clone();
        if adapter.get_info().backend == wgpu::Backend::Dx12 {
            if let Some(note) = setup.compiler_note {
                if setup.legacy_fallback {
                    log::warn!("DX12 compiler: {note}");
                } else {
                    log::info!("DX12 compiler request: {note}");
                }
            }
        }
        let (device, queue) = adapter
            .request_device(
                &wgpu::DeviceDescriptor {
                    label: Some("gl-native-device"),
                    required_features: ProTransportPass::required_features()
                        | super::frame_profile::optional_features(adapter.features()),
                    required_limits: ProTransportPass::aggregate_limits(),
                    memory_hints: wgpu::MemoryHints::Performance,
                },
                None,
            )
            .await
            .map_err(|e| format!("request_device: {e}"))?;

        let max_texture_dim = device
            .limits()
            .max_texture_dimension_2d
            .min(crate::constants::MAX_SCENE_TEXTURE_DIM);

        let caps = surface.get_capabilities(&adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| !f.is_srgb())
            .unwrap_or(caps.formats[0]);

        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            width: size.width.max(1),
            height: size.height.max(1),
            present_mode: wgpu::PresentMode::AutoVsync,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &config);

        let scene_buffers = SceneBuffers::new_with_water_capability(&device, false);
        let scene_textures = SceneTextures::minimal(&device, &queue);
        log::info!("Creating post/blit pipelines…");
        let post_pipelines = create_post_pipelines(&device, format);

        let post_uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("post-uniforms"),
            size: crate::constants::post_abi::SIZE_BYTES as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let init_scale = Settings::default().pixel_scale.clamp(1.0, 4.0).round() as u32;
        let init_rw = (config.width / init_scale).max(1);
        let init_rh = (config.height / init_scale).max(1);

        let frame_targets = FrameTargets::new(
            &device,
            init_rw,
            init_rh,
            &post_pipelines.post_bind_group_layout,
            &post_pipelines.tile_bind_group_layout,
            &post_pipelines.blit_bind_group_layout,
            &post_pipelines.blit_sampler,
            &post_uniform_buffer,
        );

        let ui = UiLayer::new(&window, &device, format);

        log::info!("GPU backend: {backend_name}");
        log::info!("GPU adapter: {adapter_name}");
        log::info!("Surface {format:?} {}x{}", config.width, config.height);
        log::info!("Scene texture cap: {max_texture_dim}px");

        let frame_profile = super::frame_profile::FrameProfile::new(&device, &queue);
        if super::frame_profile::requested() {
            log::info!("frame-profile enabled={}", frame_profile.is_some());
        }
        let renderer = Self {
            window,
            surface,
            device,
            queue,
            config,
            backend_name,
            adapter_name,
            scene_buffers,
            scene_textures,
            graph: None,
            graph_targets: None,
            requested_warmup: WarmupRequest {
                profile: ShaderProfile::WorldDry,
                actors: SceneActors::Astronaut,
            },
            ready_warmup: None,
            queued_warmup: false,
            progress: ShaderProgress::default(),
            optional_job: None,
            optional_failures: vec![],
            ray_warmup: RayWarmupState::Idle,
            max_texture_dim,
            post_pipelines,
            post_uniform_buffer,
            frame_targets,
            post_uniform_data: vec![0.0; crate::constants::post_abi::FLOATS],
            frame_state: FrameState::default(),
            stochastic_sample_tick: 0,
            scene_gpu_base: SceneGpuData {
                sphere_count: 0,
                box_count: 0,
                line_light_count: 0,
                sphere_data: vec![],
                box_data: vec![],
                line_light_data: vec![],
                character_data: vec![0.0; 4096 * 16],
            },
            prev_post_camera: PostCameraState {
                fov: Settings::default().fov,
                ray_y_sign: 1.0,
                cam_pos: [0.0; 3],
                cam_forward: [0.0, 0.0, 1.0],
                cam_right: [1.0, 0.0, 0.0],
                cam_up: [0.0, 1.0, 0.0],
            },
            post_camera_valid: false,
            character: None,
            character_shadow_refit: None,
            rigid: None,
            plume: None,
            fog: None,
            reset_character: true,
            previous_ray_eye: None,
            frame_profile,
        };

        Ok((renderer, ui))
    }

    pub fn start_ray_warmup(&mut self) {
        if self.is_ray_ready() {
            return;
        }
        self.queued_warmup = true;
        if self.ray_warmup.is_running() || self.optional_job.is_some() {
            return;
        }
        self.queued_warmup = false;
        self.progress = ShaderProgress::default();
        if let Err(error) = self.requested_warmup.queue_progress(&self.progress) {
            self.ray_warmup = RayWarmupState::Failed(error);
            return;
        }
        log::info!(
            "Starting shared Pro warmup: {}",
            self.requested_warmup.profile.id()
        );
        self.ray_warmup = spawn_ray_warmup(
            self.device.clone(),
            self.queue.clone(),
            self.requested_warmup,
            self.max_texture_dim,
            self.progress.clone(),
        );
    }

    pub fn poll_ray_warmup(&mut self) -> bool {
        let mut became_ready = false;
        if let Some(result) = poll_ray_warmup(&mut self.ray_warmup) {
            if let Ok(ready) = result {
                if ready.request == self.requested_warmup {
                    self.scene_textures = ready.scene_textures;
                    self.graph = Some(ready.graph);
                    self.character = ready.character;
                    self.character_shadow_refit = ready.character_shadow_refit;
                    self.rigid = ready.rigid;
                    self.plume = ready.plume;
                    self.fog = ready.fog;
                    self.ready_warmup = Some(ready.request);
                    self.reset_character = true;
                    log::info!("Shared Pro base ready: {:?}", self.requested_warmup);
                    self.graph_targets = None;
                    self.post_camera_valid = false;
                    self.frame_targets.first_pass = true;
                    became_ready = true;
                }
            }
        }
        let optional_result =
            self.optional_job
                .as_ref()
                .and_then(|(_, _, rx)| match rx.try_recv() {
                    Ok(result) => Some(result),
                    Err(mpsc::TryRecvError::Empty) => None,
                    Err(mpsc::TryRecvError::Disconnected) => {
                        Some(Err("Optional shader worker disconnected".into()))
                    }
                });
        if let Some(result) = optional_result {
            let (request, kind, _) = self.optional_job.take().unwrap();
            if request == self.requested_warmup {
                match result {
                    Ok(passes) => {
                        if let Some(graph) = &mut self.graph {
                            graph.attach(passes);
                            log::info!(
                                "Shared Pro optional ready: {kind:?} profile={}",
                                request.profile.id()
                            );
                            self.graph_targets = None;
                            self.post_camera_valid = false;
                            self.frame_targets.first_pass = true;
                        }
                    }
                    Err(error) => {
                        log::error!("Optional {kind:?}: {error}");
                        self.optional_failures.push((kind, error));
                    }
                }
            }
        }
        if self.queued_warmup && !self.ray_warmup.is_running() && self.optional_job.is_none() {
            self.start_ray_warmup();
        }
        became_ready
    }

    pub fn is_ray_ready(&self) -> bool {
        self.ready_warmup == Some(self.requested_warmup)
            && self
                .graph
                .as_ref()
                .is_some_and(|g| g.profile == self.requested_warmup.profile)
    }

    pub fn cancel_queued_warmup(&mut self) {
        self.queued_warmup = false;
    }
    pub fn shader_rows(&self) -> Vec<ShaderLine> {
        self.progress.rows()
    }
    pub fn shader_error(&self) -> Option<&str> {
        self.ray_warmup
            .failed_message()
            .or_else(|| self.optional_failures.last().map(|(_, e)| e.as_str()))
    }

    fn schedule_optional(&mut self) {
        if self.ray_warmup.is_running() || self.optional_job.is_some() {
            return;
        }
        let Some(graph) = &self.graph else {
            return;
        };
        let options = FrameOptions::from_frame(&self.frame_state);
        let reflections = options.needs_reflection_pipelines(graph.profile);
        let next = [
            (OptionalKind::Reflections, reflections),
            (
                OptionalKind::Glossy,
                options.glossy && graph.has(OptionalKind::Reflections),
            ),
            (
                OptionalKind::Indirect,
                options.indirect && graph.has(OptionalKind::Reflections),
            ),
            (OptionalKind::Dof, options.dof),
        ]
        .into_iter()
        .find(|(kind, enabled)| {
            *enabled
                && !graph.has(*kind)
                && !self
                    .optional_failures
                    .iter()
                    .any(|(failed, _)| failed == kind)
        });
        let Some((kind, _)) = next else {
            return;
        };
        let profile = graph.profile;
        let request = self.requested_warmup;
        if let Err(error) = ProFrameGraph::queue_progress(profile, Some(kind), &self.progress) {
            self.optional_failures.push((kind, error));
            return;
        }
        let progress = self.progress.clone();
        let device = self.device.clone();
        let (tx, rx) = mpsc::channel();
        match std::thread::Builder::new()
            .name("pro-optional-warmup".into())
            .spawn(move || {
                let result =
                    pollster::block_on(OptionalPasses::compile(&device, profile, kind, &progress));
                let _ = tx.send(result);
            }) {
            Ok(_) => self.optional_job = Some((request, kind, rx)),
            Err(e) => self
                .optional_failures
                .push((kind, format!("Shader worker: {e}"))),
        }
    }

    pub fn is_ray_warming_up(&self) -> bool {
        self.ray_warmup.is_running()
    }

    pub fn ray_warmup_started_at(&self) -> Option<std::time::Instant> {
        self.ray_warmup.started_at()
    }

    pub fn ray_warmup_failed(&self) -> Option<&str> {
        self.ray_warmup.failed_message()
    }

    fn render_size(&self, settings: &Settings) -> (u32, u32) {
        let scale = settings.pixel_scale.clamp(1.0, 4.0).round() as u32;
        let w = (self.config.width / scale).max(1);
        let h = (self.config.height / scale).max(1);
        (w, h)
    }

    fn ensure_render_size(&mut self, settings: &Settings) {
        let (w, h) = self.render_size(settings);
        if self.frame_targets.width() != w || self.frame_targets.height() != h {
            self.graph_targets = None;
            self.post_camera_valid = false;
        }
        self.frame_targets.resize(
            &self.device,
            w,
            h,
            &self.post_pipelines.post_bind_group_layout,
            &self.post_pipelines.tile_bind_group_layout,
            &self.post_pipelines.blit_bind_group_layout,
            &self.post_pipelines.blit_sampler,
            &self.post_uniform_buffer,
        );
    }

    pub fn note_camera_moved(&mut self) {
        self.post_camera_valid = false;
    }

    pub fn load_scene(&mut self, scene: &ActiveScene, settings: &Settings) -> Result<(), String> {
        self.load_scene_with_actors(
            scene,
            settings,
            if scene.kind() == crate::scene::GameSceneKind::Rocket {
                SceneActors::Rocket
            } else if scene.kind() == crate::scene::GameSceneKind::Forest {
                SceneActors::Forest
            } else {
                SceneActors::Astronaut
            },
        )
    }

    pub fn load_scene_with_actors(
        &mut self,
        scene: &ActiveScene,
        settings: &Settings,
        actors: SceneActors,
    ) -> Result<(), String> {
        let scene_gpu_base = scene.to_gpu();
        let lake = match scene {
            ActiveScene::Planet(p) => p.lake.as_ref(),
            _ => None,
        };
        let profile = ShaderProfile::for_scene(scene, scene_gpu_base.line_light_count);
        let request = WarmupRequest { profile, actors };
        // Admit the body-scoped packet before changing the active renderer cohort.
        let relief = if profile.capabilities().global_relief {
            Some(crate::world::default_relief::load_default_relief(scene.gravity_body_radius_f64())?)
        } else {
            None
        };
        let replacement_buffers = if request != self.requested_warmup {
            Some(if let Some(packet) = relief {
                SceneBuffers::new_with_global_relief(&self.device, packet)?
            } else {
                SceneBuffers::new_with_water_capability(&self.device, profile.capabilities().primary_water)
            })
        } else {
            None
        };
        self.reset_character = true;
        self.scene_gpu_base = scene_gpu_base;
        if request != self.requested_warmup {
            self.requested_warmup = request;
            self.ready_warmup = None;
            self.character = None;
            self.character_shadow_refit = None;
            self.rigid = None;
            self.plume = None;
            self.fog = None;
            self.graph = None;
            self.graph_targets = None;
            self.optional_failures.clear();
            self.progress = ShaderProgress::default();
            self.scene_buffers = replacement_buffers.expect("Changed warmup has prepared scene buffers");
        }
        let terrain=match scene { ActiveScene::Planet(p)=>p.terrain_packet(),_=>None };
        if let Some(terrain)=terrain {
            self.scene_buffers
                .upload_terrain(&self.device, &self.queue, terrain)?;
        } else {
            use crate::scene::surface_packets::contract::terrain;
            self.scene_buffers.upload_terrain(
                &self.device,
                &self.queue,
                &[0.; terrain::HEADER_FLOATS],
            )?;
        }
        if let Some(lake)=lake {self.scene_buffers.upload_water(&self.queue,&lake.water)?;}
        else {use crate::scene::surface_packets::contract::water;
            self.scene_buffers.upload_water(&self.queue,&[0.;water::HEADER_FLOATS])?;}
        self.post_camera_valid = false;
        self.frame_targets.first_pass = true;
        self.apply_settings(scene, settings);
        Ok(())
    }

    pub fn apply_settings(&mut self, scene: &ActiveScene, settings: &Settings) {
        self.frame_state.apply_scene_settings(scene, settings);
        self.ensure_render_size(settings);
    }

    pub fn update_lake_weather(&mut self, scene: &ActiveScene) -> Result<(), String> {
        if let ActiveScene::Planet(p) = scene {
            if let Some(lake) = &p.lake {
                self.scene_buffers.upload_water(&self.queue, &lake.water)?;
                self.note_camera_moved();
            }
        }
        Ok(())
    }

    pub fn resize(&mut self, width: u32, height: u32, settings: &Settings) {
        if width == 0 || height == 0 {
            return;
        }
        self.config.width = width;
        self.config.height = height;
        self.surface.configure(&self.device, &self.config);
        self.ensure_render_size(settings);
        let (rw, rh) = self.render_size(settings);
        self.frame_state.render_width = rw as f32;
        self.frame_state.render_height = rh as f32;
    }

    pub fn render(
        &mut self,
        ui: &mut UiLayer,
        time: f32,
        camera: &Camera,
        scene: &ActiveScene,
        settings: &Settings,
        draw_scene: bool,
        gameplay: Option<&crate::player::gameplay::GameSnapshot>,
        rocket: Option<&crate::scene::rocket_authoring::RocketFrame>,
        build_ui: impl FnMut(&egui::Context),
        hud_label: &str,
    ) -> Result<(), wgpu::SurfaceError> {
        let profile_start = std::time::Instant::now();
        self.apply_settings(scene, settings);

        let (render_w, render_h) = self.render_size(settings);
        let basis = camera.basis_for_scene(scene);
        let camera_pos = camera.pos;

        let anchor = scene.render_origin();
        let shift = anchor.sub(camera_pos).as_f32();
        let render_origin = camera_pos.as_f32();
        let cam_local = [0.0, 0.0, 0.0];
        let mut scene_gpu = self.scene_gpu_base.shifted_by(shift);
        if let Some(gameplay) = gameplay {
            if gameplay.spheres.len() != scene_gpu.sphere_count as usize
                || gameplay.previous_spheres.len() != gameplay.spheres.len()
            {
                log::error!("Gameplay/render sphere topology mismatch");
                return Err(wgpu::SurfaceError::Other);
            }
            use crate::constants::scene_abi::sphere as abi;
            for (i, (position, previous)) in gameplay
                .spheres
                .iter()
                .zip(&gameplay.previous_spheres)
                .enumerate()
            {
                let base = i * abi::FLOATS;
                scene_gpu.sphere_data[base + abi::CENTER_RADIUS..base + abi::CENTER_RADIUS + 3]
                    .copy_from_slice(&position.sub(camera_pos).as_f32());
                scene_gpu.sphere_data[base + abi::PREV_CENTER_PAD..base + abi::PREV_CENTER_PAD + 3]
                    .copy_from_slice(&previous.sub(camera_pos).as_f32());
            }
        }

        self.frame_state.time = time;
        self.frame_state.sphere_count = scene_gpu.sphere_count as f32;
        self.frame_state.box_count = scene_gpu.box_count as f32;
        self.frame_state.line_light_count = scene_gpu.line_light_count as f32;
        self.frame_state.render_width = render_w as f32;
        self.frame_state.render_height = render_h as f32;

        if draw_scene {
            self.scene_buffers.upload(&self.queue, &scene_gpu);
        }

        let ray_ready = self.is_ray_ready();
        if draw_scene && ray_ready {
            self.schedule_optional();
        }

        let view = ViewState {
            orbital_coordinates: Some(super::uniforms::OrbitalCoordinates::from_body_relative(
                camera_pos.sub(scene.body_center_world()),
                scene.gravity_body_radius_f64(),
            )),
            ray_y_sign: -1.0,
            coverage_sample_index: 0,
            resolution_width: render_w as f32,
            resolution_height: render_h as f32,
            eye_offset_x: 0.0,
            cam_pos: cam_local,
            cam_yaw: camera.yaw as f32,
            cam_pitch: camera.pitch as f32,
            cam_roll: camera.roll as f32,
            body_center: scene.body_center_at(camera_pos),
            camera_height: camera.height_above_surface(scene),
            render_origin,
            cam_forward: Some(basis.forward.as_f32()),
            cam_right: Some(basis.right.as_f32()),
            cam_up: Some(basis.up.as_f32()),
        };

        let post_cam = PostCameraState {
            fov: self.frame_state.fov,
            ray_y_sign: -1.0,
            cam_pos: cam_local,
            cam_forward: basis.forward.as_f32(),
            cam_right: basis.right.as_f32(),
            cam_up: basis.up.as_f32(),
        };
        let prev_cam = if self.post_camera_valid {
            let mut previous = self.prev_post_camera.clone();
            previous.cam_pos = self
                .previous_ray_eye
                .unwrap_or(camera_pos)
                .sub(camera_pos)
                .as_f32();
            previous
        } else {
            post_cam.clone()
        };
        let reset_motion = !self.post_camera_valid;
        self.frame_state.previous_camera = if self.post_camera_valid {
            Some(prev_cam.clone())
        } else {
            None
        };

        let prepared_at = std::time::Instant::now();
        if self.character.is_none() {
            self.frame_state.character_bvh_nodes = 0;
            self.frame_state.character_tri_count = 0.;
        }
        let mut character_cpu_sample: Option<([f64; 4], u64)> = None;
        let mut character_shadow_route = "cpu";
        let mut pending_gpu_character_refit = false;
        let forest_gpu_refit = self.ready_warmup
            .is_some_and(|r| r.actors == SceneActors::Forest)
            && super::character_shadow_refit::env_enabled()
            && self.character_shadow_refit.is_some();
        let character_uniforms = if draw_scene && ray_ready {
            if let Some(character) = &mut self.character {
                if self.reset_character {
                    character.reset_scene(scene);
                    self.reset_character = false;
                }
                let profile_character = self.frame_profile.is_some();
                if profile_character {
                    character.arm_prepare_profile();
                }
                // Skip CPU refit only when Forest GPU path is compiled and env-gated.
                character.set_cpu_shadow_refit(!forest_gpu_refit);
                let uniforms = match character.prepare(
                    &self.queue,
                    time as f64,
                    camera,
                    scene,
                    &self.frame_state,
                    render_w,
                    render_h,
                    reset_motion,
                    gameplay.map(|g| &g.character),
                    gameplay.map(|g| g.spheres.as_slice()),
                ) {
                    Ok(uniforms) => uniforms,
                    Err(error) => {
                        let _ = character.take_prepare_profile();
                        log::error!("Character preparation: {error}");
                        return Err(wgpu::SurfaceError::Other);
                    }
                };
                let mut prepare_profile = character.take_prepare_profile();
                let model =
                    super::native_character::NativeCharacter::shadow_model_matrix(&uniforms);
                let upload_start = profile_character.then(std::time::Instant::now);
                let mut shadow_bytes = 0u64;
                let mut upload_ms = 0.;
                if forest_gpu_refit {
                    let mut admit_error: Option<String> = None;
                    let mut admitted: Option<(u32, u64)> = None;
                    if let Err(error) = character.ensure_shadow_gpu_refit_plan() {
                        admit_error = Some(error);
                    } else if let Some(plan) = character.shadow_gpu_refit_plan() {
                        let floats =
                            u64::from(plan.triangle_offset) + u64::from(plan.tri_count) * 16;
                        if let Err(error) = self
                            .scene_buffers
                            .ensure_character_floats(&self.device, floats)
                        {
                            admit_error = Some(error);
                        } else {
                            let slot = self.scene_buffers.character_shadow_refit_output();
                            let base = slot.output_base_floats;
                            let capacity = slot.output_float_capacity;
                            let admit = match self.character_shadow_refit.as_ref() {
                                Some(pass) => pass.admit(
                                    &self.device,
                                    plan,
                                    character.shadow_positions(),
                                    character.shadow_uvs(),
                                    &model,
                                    base,
                                    capacity,
                                ),
                                None => Err("character GPU refit pass missing".into()),
                            };
                            match admit {
                                Ok(()) => {
                                    admitted = Some((
                                        plan.node_count,
                                        (u64::from(plan.triangle_offset)
                                            + u64::from(plan.tri_count) * 16)
                                            * 4,
                                    ));
                                }
                                Err(error) => admit_error = Some(error),
                            }
                        }
                    } else {
                        admit_error = Some("GPU refit plan missing".into());
                    }
                    if let Some((node_count, bytes)) = admitted {
                        pending_gpu_character_refit = true;
                        character_shadow_route = "gpu-refit";
                        shadow_bytes = bytes;
                        self.frame_state.character_bvh_nodes = node_count;
                    } else {
                        let error = admit_error.unwrap_or_else(|| "GPU refit admission".into());
                        log::warn!(
                            "Forest character GPU refit admission rejected; CPU fallback: {error}"
                        );
                        let cpu_ms = character.refit_cpu_shadow(&model);
                        if let Some(prep) = prepare_profile.as_mut() {
                            prep.shadow_refit_ms = cpu_ms;
                        }
                        if let Err(error) = self.scene_buffers.upload_character(
                            &self.device,
                            &self.queue,
                            &character.shadow.data,
                        ) {
                            log::error!("Character BVH upload: {error}");
                            return Err(wgpu::SurfaceError::Other);
                        }
                        if let Some(pass) = self.character_shadow_refit.as_mut() {
                            pass.invalidate_output();
                        }
                        shadow_bytes =
                            (character.shadow.data.len() * std::mem::size_of::<f32>()) as u64;
                        upload_ms = upload_start
                            .map(|start| start.elapsed().as_secs_f64() * 1000.)
                            .unwrap_or(0.);
                        self.frame_state.character_bvh_nodes = character.shadow_node_count();
                    }
                } else {
                    if let Err(error) = self.scene_buffers.upload_character(
                        &self.device,
                        &self.queue,
                        &character.shadow.data,
                    ) {
                        log::error!("Character BVH upload: {error}");
                        return Err(wgpu::SurfaceError::Other);
                    }
                    if let Some(pass) = self.character_shadow_refit.as_mut() {
                        pass.invalidate_output();
                    }
                    shadow_bytes =
                        (character.shadow.data.len() * std::mem::size_of::<f32>()) as u64;
                    upload_ms = upload_start
                        .map(|start| start.elapsed().as_secs_f64() * 1000.)
                        .unwrap_or(0.);
                    self.frame_state.character_bvh_nodes = character.shadow_node_count();
                }
                if let Some(prep) = prepare_profile {
                    character_cpu_sample = Some((
                        [
                            prep.pose_skin_ms,
                            prep.raster_pose_ms,
                            prep.shadow_refit_ms,
                            upload_ms,
                        ],
                        shadow_bytes,
                    ));
                }
                // Raster owns primary visibility. Full BVH owns shadow visibility;
                // the separate browser reflection LOD has not been ported yet.
                self.frame_state.character_tri_count = 0.;
                Some(uniforms)
            } else {
                None
            }
        } else {
            None
        };

        let character_at = std::time::Instant::now();
        let rigid_frame = if draw_scene && ray_ready {
            self.rigid
                .as_ref()
                .map(|rigid| {
                    if let ActiveScene::Planet(p) = scene {
                        if let Some(forest)=p.forest.as_ref() {
                            return rigid.prepare_static(forest,camera,scene,&self.frame_state,render_w,render_h,reset_motion).map(Some);
                        }
                    }
                    rocket.map(|pose|rigid.prepare(
                        pose,
                        camera,
                        scene,
                        &self.frame_state,
                        render_w,
                        render_h,
                        reset_motion,
                    )).transpose()
                })
                .transpose()
                .map_err(|error| {
                    log::error!("Rigid preparation: {error}");
                    wgpu::SurfaceError::Other
                })?.flatten()
        } else {
            None
        };
        let plume_frame=self.plume.as_ref().zip(rocket).zip(rigid_frame.as_ref())
            .map(|((_,pose),frame)|super::native_rigid::NativeRigid::prepare_plume(pose,camera,scene,frame))
            .transpose().map_err(|error| {
                log::error!("Rocket plume preparation: {error}");wgpu::SurfaceError::Other
            })?;
        let fog_frame = if self.frame_state.enable_atmosphere > 0.5 && draw_scene && ray_ready {
            match scene {
                ActiveScene::Planet(p)=>p.forest.as_ref().map(|forest|
                    super::local_fog::pack_forest_frame(forest,camera,scene,&self.frame_state,render_w,render_h)
                ).transpose().map_err(|error|{log::error!("Local fog frame: {error}");wgpu::SurfaceError::Other})?,
                _=>None,
            }
        } else {None};
        let output = self.surface.get_current_texture()?;
        let acquired_at = std::time::Instant::now();
        let canvas_view = output
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });

        let profile_slot = if draw_scene && ray_ready {
            self.frame_profile
                .as_mut()
                .and_then(|p| p.begin(&self.device))
        } else {
            None
        };
        if profile_slot.is_some() {
            self.frame_profile.as_ref().unwrap().stamp(&mut encoder, 0);
        }

        if draw_scene && ray_ready {
            // Advance once before view capture, never on menu/preparation frames.
            self.stochastic_sample_tick = if self.stochastic_sample_tick < 0x00ff_ffff {
                self.stochastic_sample_tick + 1
            } else {
                1
            };
            self.frame_state.stochastic_sample_tick = self.stochastic_sample_tick;
            self.frame_targets.begin_frame();
            self.frame_targets
                .write_blit(&self.queue, settings.show_crosshair, settings.enable_aa);

            let graph = self.graph.as_ref().expect("ready Pro graph");
            let encode_result = (|| -> Result<(), String> {
                let surface_shift = anchor.sub(camera_pos);
                self.scene_buffers.encode_surface_rebase(
                    &self.device,
                    &mut encoder,
                    [surface_shift.x, surface_shift.y, surface_shift.z],
                )?;
                // Shared reset→transform→leaf→levels must precede every shadow reader.
                if pending_gpu_character_refit {
                    let uniforms = character_uniforms
                        .as_ref()
                        .ok_or_else(|| "character uniforms missing for GPU refit".to_string())?;
                    let model =
                        super::native_character::NativeCharacter::shadow_model_matrix(uniforms);
                    let base = 0u32;
                    let capacity = self.scene_buffers.character_float_capacity();
                    let generation = self.scene_buffers.character_generation();
                    let character = self
                        .character
                        .as_ref()
                        .ok_or_else(|| "character missing for GPU refit".to_string())?;
                    let plan = character
                        .shadow_gpu_refit_plan()
                        .ok_or_else(|| "GPU refit plan missing".to_string())?;
                    let stats = {
                        let pass = self.character_shadow_refit.as_mut().ok_or_else(|| {
                            "character GPU refit pass missing".to_string()
                        })?;
                        pass.encode_into(
                            &self.device,
                            &self.queue,
                            &mut encoder,
                            plan,
                            character.shadow_positions(),
                            character.shadow_uvs(),
                            &model,
                            &self.scene_buffers.character_buffer,
                            base,
                            capacity,
                            generation,
                        )?
                    };
                    if let Some((values, bytes)) = character_cpu_sample.as_mut() {
                        values[2] = stats.host_encode_ms;
                        values[3] = 0.;
                        *bytes = stats.output_floats * 4;
                    }
                }
                if self
                    .graph_targets
                    .as_ref()
                    .is_none_or(|t| t.revision != graph.revision())
                {
                    self.graph_targets = Some(graph.create_targets(
                        &self.device,
                        self.frame_targets.scene_texture(),
                        self.frame_targets.focus_texture(),
                    )?);
                }
                let captured = graph.trace.capture_view(
                    &self.device,
                    &self.frame_state,
                    &view,
                    &self.scene_buffers,
                    &self.scene_textures,
                )?;
                graph.encode_scene_fog_profiled(
                    &self.device,
                    &mut encoder,
                    &captured,
                    self.graph_targets.as_mut().unwrap(),
                    FrameOptions::from_frame(&self.frame_state),
                    self.character
                        .as_ref()
                        .zip(character_uniforms.as_ref())
                        .map(|(character, uniforms)| CharacterComposition {
                            pass: &character.pass,
                            uniforms,
                            materials: &self.scene_textures,
                        }),
                    self.rigid
                        .as_ref()
                        .zip(rigid_frame.as_ref())
                        .map(|(asset, frame)| RigidComposition {
                            pass: &asset.pass,
                            frame,
                            color: &asset.color,
                            sampler: &asset.sampler,
                            plume:self.plume.as_ref().zip(plume_frame.as_ref()),
                        }),
                    self.fog.as_mut().zip(fog_frame.as_ref()),
                    profile_slot.and(self.frame_profile.as_ref()),
                )
            })();
            if let Err(error) = encode_result {
                log::error!("Pro frame admission: {error}");
                return Err(wgpu::SurfaceError::Other);
            }
            self.frame_targets.mark_view_drawn();

            write_post_uniforms(
                &mut self.post_uniform_data,
                render_w as f32,
                render_h as f32,
                &self.frame_state,
                &post_cam,
                &prev_cam,
                reset_motion,
            );
            self.queue.write_buffer(
                &self.post_uniform_buffer,
                0,
                bytemuck::cast_slice(&self.post_uniform_data),
            );

            if self.frame_state.motion_blur_amount > 0.0001 {
                self.frame_targets
                    .encode_velocity_tiles(&mut encoder, &self.post_pipelines);
            }

            {
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some("post-pass"),
                    timestamp_writes: None,
                });
                pass.set_pipeline(&self.post_pipelines.post_pipeline);
                pass.set_bind_group(0, &self.frame_targets.post_bind_group, &[]);
                let wg_x = (render_w + 7) / 8;
                let wg_y = (render_h + 7) / 8;
                pass.dispatch_workgroups(wg_x, wg_y, 1);
            }

            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("blit-pass"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &canvas_view,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                            store: wgpu::StoreOp::Store,
                        },
                    })],
                    depth_stencil_attachment: None,
                    occlusion_query_set: None,
                    timestamp_writes: None,
                });
                pass.set_pipeline(
                    if render_w < self.config.width || render_h < self.config.height {
                        &self.post_pipelines.upscale_pipeline
                    } else {
                        &self.post_pipelines.blit_pipeline
                    },
                );
                pass.set_bind_group(0, &self.frame_targets.blit_bind_group, &[]);
                pass.draw(0..6, 0..1);
            }

            self.frame_targets.copy_post_to_history(&mut encoder);
        } else {
            {
                let pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("menu-clear"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &canvas_view,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color {
                                r: 0.08,
                                g: 0.09,
                                b: 0.12,
                                a: 1.0,
                            }),
                            store: wgpu::StoreOp::Store,
                        },
                    })],
                    depth_stencil_attachment: None,
                    occlusion_query_set: None,
                    timestamp_writes: None,
                });
                drop(pass);
            }
        }

        if profile_slot.is_some() {
            self.frame_profile.as_ref().unwrap().stamp(&mut encoder, 10);
        }
        ui.render(
            &self.window,
            &self.device,
            &self.queue,
            &mut encoder,
            &canvas_view,
            self.config.width,
            self.config.height,
            build_ui,
        );

        if let Some(slot) = profile_slot {
            let p = self.frame_profile.as_ref().unwrap();
            p.stamp(&mut encoder, 11);
            p.resolve(&mut encoder, slot);
        }
        let encoded_at = std::time::Instant::now();
        self.queue.submit(Some(encoder.finish()));
        let submitted_at = std::time::Instant::now();
        let profile_label = if self.frame_profile.is_some() {
            let eye_delta = if self.post_camera_valid {
                self.previous_ray_eye
                    .map(|prev| prev.sub(camera_pos).length())
                    .unwrap_or(0.)
            } else {
                0.
            };
            let moving = self.post_camera_valid
                && super::frame_profile::camera_is_moving(
                    eye_delta,
                    self.prev_post_camera.cam_forward,
                    post_cam.cam_forward,
                );
            format!(
                "{} {}x{} warming={} reflections={} solver={:?} revision={} motion={} shadow={}",
                scene.kind().label(),
                render_w,
                render_h,
                self.is_ray_warming_up(),
                settings.enable_reflections,
                settings.render_solver,
                self.graph.as_ref().map_or(0, |g| g.revision()),
                super::frame_profile::motion_tag(moving),
                character_shadow_route
            )
        } else {
            String::new()
        };
        if let Some(slot) = profile_slot {
            self.frame_profile
                .as_mut()
                .unwrap()
                .submitted(slot, &profile_label);
        }
        if draw_scene && ray_ready {
            self.prev_post_camera = post_cam;
            self.previous_ray_eye = Some(camera_pos);
            self.post_camera_valid = true;
        }
        if let (Some(rigid), Some(frame)) = (&mut self.rigid, rigid_frame) {
            rigid.commit(frame);
        }
        if let (Some(character), Some(uniforms)) = (&mut self.character, character_uniforms) {
            character.commit(uniforms);
        }
        output.present();
        if draw_scene && ray_ready {
            if let Some(p) = &mut self.frame_profile {
                let ms = |d: std::time::Duration| d.as_secs_f64() * 1000.;
                p.cpu(
                    &profile_label,
                    [
                        ms(prepared_at - profile_start),
                        ms(character_at - prepared_at),
                        ms(acquired_at - character_at),
                        ms(encoded_at - acquired_at),
                        ms(submitted_at - encoded_at),
                        ms(submitted_at.elapsed()),
                    ],
                );
                if let Some((values, shadow_bytes)) = character_cpu_sample {
                    p.character_cpu(&profile_label, values, shadow_bytes);
                }
                // Present-to-present only across consecutive ready scene frames.
                p.present_interval(&profile_label);
            }
        } else if let Some(p) = &mut self.frame_profile {
            // Menu, loading, or warmup: do not treat the gap as a frame interval.
            p.break_ready_interval();
        }

        let _ = hud_label;
        self.window.set_title(&format!(
            "gl — native | {} | {} | {}",
            self.backend_name,
            self.adapter_name,
            scene.kind().label()
        ));

        Ok(())
    }
}
