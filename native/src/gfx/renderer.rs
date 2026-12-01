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
use crate::gfx::earth_spawn_imagery_residency_host::NativeEarthSpawnImageryResidencyHost;
use crate::gfx::indexed_bmng_imagery_residency_host::{
    indexed_bmng_nadir_footprint, NativeIndexedBmngImageryResidencyHost,
};
use crate::gfx::global_relief_transaction::{
    NativeReliefGenerationTransaction, ReliefGenerationRequest, ReliefLiveContext,
};
use crate::gfx::textures::mipmap::MipmapPass;
use crate::gfx::textures::project_root;
use crate::world::earth_spawn_imagery_residency::EarthSpawnImageryLiveContext;
use crate::world::indexed_bmng_imagery_residency::IndexedBmngImageryLiveContext;
use crate::gfx::ray_init::{
    poll_ray_warmup, spawn_ray_warmup, RayWarmupState, SceneActors, WarmupRequest,
};
use crate::gfx::scene_buffers::SceneBuffers;
use crate::world::relief_packet::GlobalReliefPacket;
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
    cached_relief_reflections: Option<OptionalPasses>,
    cached_relief_base: Option<(bool, ProFrameGraph)>,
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
    rigid: Option<super::native_rigid::NativeRigid>,
    plume: Option<super::rocket_plume::PlumePass>,
    fog: Option<super::local_fog::LocalFog>,
    reset_character: bool,
    previous_ray_eye: Option<crate::math::Vec3>,
    frame_profile: Option<super::frame_profile::FrameProfile>,
    relief_generation: Option<NativeReliefGenerationTransaction>,
    scene_activation: u64,
    spawn_imagery_residency: NativeEarthSpawnImageryResidencyHost,
    indexed_bmng_imagery_residency: NativeIndexedBmngImageryResidencyHost,
    spawn_terrain_mipmap_pass: Option<MipmapPass>,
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
            requested_warmup: WarmupRequest::new(ShaderProfile::WorldDry, SceneActors::Astronaut),
            ready_warmup: None,
            queued_warmup: false,
            progress: ShaderProgress::default(),
            optional_job: None,
            optional_failures: vec![],
            cached_relief_reflections: None,
            cached_relief_base: None,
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
            rigid: None,
            plume: None,
            fog: None,
            reset_character: true,
            previous_ray_eye: None,
            frame_profile,
            relief_generation: None,
            scene_activation: 0,
            spawn_imagery_residency: NativeEarthSpawnImageryResidencyHost::new(false),
            indexed_bmng_imagery_residency: NativeIndexedBmngImageryResidencyHost::new(false),
            spawn_terrain_mipmap_pass: None,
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
        let cached_base = if self.requested_warmup.profile == ShaderProfile::WorldDryRelief
            && self.cached_relief_base.as_ref().is_some_and(|(overview_cell, _)| {
                *overview_cell == self.requested_warmup.overview_cell
            })
        {
            self.cached_relief_base.take().map(|(_, graph)| graph)
        } else {
            None
        };
        self.ray_warmup = spawn_ray_warmup(
            self.device.clone(),
            self.queue.clone(),
            self.requested_warmup,
            self.max_texture_dim,
            self.progress.clone(),
            cached_base,
        );
    }

    pub fn poll_ray_warmup(&mut self) -> bool {
        let mut became_ready = false;
        if let Some(result) = poll_ray_warmup(&mut self.ray_warmup) {
            if let Ok(ready) = result {
                if ready.request == self.requested_warmup {
                    self.scene_textures = ready.scene_textures;
                    self.frame_state.terrain_tile =
                        ready.earth_spawn_terrain_tile.unwrap_or([0.0; 4]);
                    self.graph = Some(ready.graph);
                    self.character = ready.character;
                    self.rigid = ready.rigid;
                    self.plume = ready.plume;
                    self.fog = ready.fog;
                    if let Some(mips) = ready.spawn_terrain_mipmap_pass {
                        self.spawn_terrain_mipmap_pass = Some(mips);
                    }
                    if ready.request.earth_spawn_imagery {
                        let satellite_mips = self.spawn_terrain_mipmap_pass.take();
                        if self.indexed_bmng_imagery_residency.env_session_active() {
                            match satellite_mips {
                                Some(mips) => self
                                    .indexed_bmng_imagery_residency
                                    .adopt_warmup_terrain_mips(Some(mips)),
                                None => {
                                    self.indexed_bmng_imagery_residency
                                        .adopt_warmup_terrain_mips(None);
                                    self.indexed_bmng_imagery_residency
                                        .block_warmup_terrain_mips_unavailable();
                                }
                            }
                        } else if self.spawn_imagery_residency.env_session_active() {
                            match satellite_mips {
                                Some(mips) => self
                                    .spawn_imagery_residency
                                    .adopt_warmup_terrain_mips(Some(mips)),
                                None => {
                                    self.spawn_imagery_residency
                                        .adopt_warmup_terrain_mips(None);
                                    self.spawn_imagery_residency
                                        .block_warmup_terrain_mips_unavailable();
                                }
                            }
                        }
                    }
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
        let split = graph.profile == ShaderProfile::WorldDryRelief
            && graph.profile.primary_transmission();
        let specular = options.encode_specular(graph.profile.capabilities().primary_water);
        let reuse = split
            && matches!(self.cached_relief_reflections, Some(OptionalPasses::Reflections { .. }));
        let next = [
            (OptionalKind::Reflections, reflections && (!split || reuse)),
            (OptionalKind::Glass, split && !reuse),
            (OptionalKind::Specular, split && specular && graph.has(OptionalKind::Glass)),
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
        let cached_kind = match self.cached_relief_reflections.as_ref() {
            Some(OptionalPasses::Reflections { .. }) => Some(OptionalKind::Reflections),
            Some(OptionalPasses::Glass(_)) => Some(OptionalKind::Glass),
            _ => None,
        };
        if cached_kind == Some(kind) && profile == ShaderProfile::WorldDryRelief {
            if let Some(passes) = self.cached_relief_reflections.take() {
                let graph = self.graph.as_mut().expect("reflection cache needs an active graph");
                graph.attach(passes);
                for id in ["glass", "specular"] {
                    if (id == "glass" && !profile.primary_transmission())
                        || (id == "specular" && kind == OptionalKind::Glass)
                    { continue; }
                    if let Ok(transport) = profile.graph(id) {
                        for stage in transport["stages"].as_array().into_iter().flatten() {
                            if let Some(id) = stage["id"].as_str() { self.progress.ready(id); }
                        }
                    }
                }
                self.graph_targets = None;
                self.post_camera_valid = false;
                self.frame_targets.first_pass = true;
                log::info!("Shared Pro optional reused: {kind:?} profile={}", profile.id());
                return;
            }
        }
        let progress = self.progress.clone();
        let device = self.device.clone();
        let (tx, rx) = mpsc::channel();
        log::debug!("Shared Pro optional after present: {kind:?} profile={}", profile.id());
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
        let planet_relief_qa = ShaderProfile::planet_global_relief_qa_enabled();
        let (profile, relief) = resolve_warmup_profile_and_relief(
            scene,
            scene_gpu_base.line_light_count,
            planet_relief_qa,
        )?;
        let spawn_imagery_env = ShaderProfile::native_earth_satellite_imagery_enabled();
        let indexed_imagery_env = ShaderProfile::native_indexed_bmng_imagery_enabled();
        if spawn_imagery_env && indexed_imagery_env {
            log::info!(
                "Both AIR_NATIVE_EARTH_SATELLITE_IMAGERY and AIR_NATIVE_INDEXED_BMNG_IMAGERY set; indexed BMNG residency takes precedence"
            );
        }
        let scene_kind = scene.kind();
        let on_planet = scene_kind == crate::scene::GameSceneKind::Planet;
        let indexed_imagery_opt_in = indexed_imagery_env
            && matches!(
                scene_kind,
                crate::scene::GameSceneKind::Planet
                    | crate::scene::GameSceneKind::Rocket
                    | crate::scene::GameSceneKind::Orbit
            );
        let spawn_imagery_opt_in = spawn_imagery_env && on_planet && !indexed_imagery_env;
        if indexed_imagery_env {
            if !self.indexed_bmng_imagery_residency.env_session_active() {
                self.indexed_bmng_imagery_residency.begin_env_session();
            }
            self.indexed_bmng_imagery_residency
                .set_planet_demand_enabled(indexed_imagery_opt_in);
        } else if self.indexed_bmng_imagery_residency.env_session_active() {
            self.indexed_bmng_imagery_residency.set_planet_demand_enabled(false);
        }
        if spawn_imagery_env {
            if !self.spawn_imagery_residency.env_session_active() {
                self.spawn_imagery_residency.begin_env_session();
            }
            self.spawn_imagery_residency
                .set_planet_demand_enabled(spawn_imagery_opt_in);
        } else if self.spawn_imagery_residency.env_session_active() {
            self.spawn_imagery_residency.set_planet_demand_enabled(false);
        }
        let satellite_imagery_opt_in = indexed_imagery_opt_in || spawn_imagery_opt_in;
        if !satellite_imagery_opt_in {
            self.spawn_terrain_mipmap_pass = None;
        }
        let request = WarmupRequest {
            profile,
            actors,
            earth_spawn_imagery: satellite_imagery_opt_in,
            overview_cell: planet_relief_qa
                && on_planet
                && std::env::var("AIR_NATIVE_OVERVIEW_CELL_TRACE").as_deref() == Ok("1")
                && relief.as_ref().is_some_and(|packet| {
                    packet.words()[0] == 1.0 && packet.words()[9] == 0.0
                }),
        };
        let staged_planet_relief = prepare_planet_relief_frame_transaction(
            &self.device,
            scene,
            self.scene_activation,
            relief.as_ref(),
            planet_relief_qa,
        )?;
        let replacement_buffers = if request != self.requested_warmup {
            Some(prepare_replacement_scene_buffers(
                &self.device,
                profile,
                relief.as_ref(),
                scene,
            )?)
        } else {
            None
        };
        self.reset_character = true;
        self.scene_gpu_base = scene_gpu_base;
        if request != self.requested_warmup {
            let previous_request = self.requested_warmup;
            self.requested_warmup = request;
            self.ready_warmup = None;
            self.spawn_terrain_mipmap_pass = None;
            self.character = None;
            self.rigid = None;
            self.plume = None;
            self.fog = None;
            if let Some(mut graph) = self.graph.take().filter(|graph| graph.profile == ShaderProfile::WorldDryRelief) {
                if let Some(passes) = graph.take_reflections() {
                    self.cached_relief_reflections = Some(passes);
                }
                graph.reset_to_base();
                self.cached_relief_base = Some((previous_request.overview_cell, graph));
            }
            self.graph_targets = None;
            self.optional_failures.clear();
            self.progress = ShaderProgress::default();
            self.scene_buffers = replacement_buffers.expect("Changed warmup has prepared scene buffers");
        }
        commit_scene_global_relief(
            &mut self.scene_buffers,
            &mut self.relief_generation,
            &mut self.scene_activation,
            scene,
            relief.as_ref(),
            planet_relief_qa,
            staged_planet_relief,
        )?;
        if self.indexed_bmng_imagery_residency.env_session_active() {
            self.frame_state.terrain_tile = [0.0; 4];
        }
        if satellite_imagery_opt_in {
            if self.scene_activation == 0 {
                self.scene_activation = 1;
            }
            if indexed_imagery_opt_in {
                self.indexed_bmng_imagery_residency
                    .bind_planet_scene(self.scene_activation);
                if self.ready_warmup != Some(self.requested_warmup) {
                    self.indexed_bmng_imagery_residency
                        .adopt_warmup_terrain_mips(None);
                }
            } else {
                self.spawn_imagery_residency
                    .bind_planet_scene(self.scene_activation);
                if self.ready_warmup != Some(self.requested_warmup) {
                    self.spawn_imagery_residency
                        .adopt_warmup_terrain_mips(None);
                }
            }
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
        let previous_bmng_bounds = self.frame_state.terrain_tile;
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
        let character_uniforms = if draw_scene && ray_ready {
            if let Some(character) = &mut self.character {
                if self.reset_character {
                    character.reset_scene(scene);
                    self.reset_character = false;
                }
                let uniforms = character
                    .prepare(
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
                    )
                    .map_err(|error| {
                        log::error!("Character preparation: {error}");
                        wgpu::SurfaceError::Other
                    })?;
                self.scene_buffers
                    .upload_character(&self.device, &self.queue, &character.shadow.data)
                    .map_err(|error| {
                        log::error!("Character BVH upload: {error}");
                        wgpu::SurfaceError::Other
                    })?;
                self.frame_state.character_bvh_nodes = character.shadow.node_count() as u32;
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
            if let Err(error) = self.publish_staged_relief_at_frame_boundary(scene) {
                log::error!("Global relief publication: {error}");
                return Err(wgpu::SurfaceError::Other);
            }
            if self.indexed_bmng_imagery_residency.env_session_active() {
                self.indexed_bmng_imagery_residency.poll_admission();
                if self.indexed_bmng_imagery_residency.owner().enabled() {
                    let footprint = indexed_bmng_nadir_footprint(
                        view.camera_height, self.frame_state.fov, view.resolution_height,
                    );
                    self.indexed_bmng_imagery_residency.observe_projected_camera(
                        camera_pos.as_f32(),
                        scene.body_center_world().as_f32(),
                        project_root(),
                        footprint,
                        self.frame_state.gravity_body_radius,
                    );
                    if let Err(error) = self.indexed_bmng_imagery_residency.publish_frame_boundary(
                        &self.device,
                        &self.queue,
                        &self.scene_textures,
                        &mut self.frame_state,
                        IndexedBmngImageryLiveContext {
                            scene_activation: self.scene_activation,
                        },
                    ) {
                        log::error!("Indexed BMNG imagery publication: {error}");
                        return Err(wgpu::SurfaceError::Other);
                    }
                }
            }
            if self.spawn_imagery_residency.env_session_active() {
                self.spawn_imagery_residency.poll_admission();
                if self.spawn_imagery_residency.owner().enabled() {
                    self.spawn_imagery_residency.observe_camera(
                        camera_pos.as_f32(),
                        scene.body_center_world().as_f32(),
                        project_root(),
                    );
                    if let Err(error) = self.spawn_imagery_residency.publish_frame_boundary(
                        &self.device,
                        &self.queue,
                        &self.scene_textures,
                        &mut self.frame_state,
                        EarthSpawnImageryLiveContext {
                            scene_activation: self.scene_activation,
                        },
                    ) {
                        log::error!("Earth spawn imagery publication: {error}");
                        return Err(wgpu::SurfaceError::Other);
                    }
                }
            }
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
            format!(
                "{} {}x{} warming={} reflections={} solver={:?} revision={} indexed-bmng={}",
                scene.kind().label(),
                render_w,
                render_h,
                self.is_ray_warming_up(),
                settings.enable_reflections,
                settings.render_solver,
                self.graph.as_ref().map_or(0, |g| g.revision()),
                self.indexed_bmng_imagery_residency.env_session_active(),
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
                    self.indexed_bmng_imagery_residency.env_session_active()
                        && previous_bmng_bounds != self.frame_state.terrain_tile,
                );
            }
        }

        let _ = hud_label;
        self.window.set_title(&format!(
            "gl — native | {} | {} | {}",
            self.backend_name,
            self.adapter_name,
            scene.kind().label()
        ));

        // Present the usable base graph before letting an optional compiler
        // worker contend with the render path for the same device.
        if draw_scene && ray_ready {
            self.schedule_optional();
        } else if let Some(p) = &mut self.frame_profile {
            p.idle_present();
        }

        Ok(())
    }

    fn publish_staged_relief_at_frame_boundary(
        &mut self,
        scene: &ActiveScene,
    ) -> Result<(), String> {
        let Some(tx) = self.relief_generation.as_mut() else {
            return Ok(());
        };
        if !tx.has_staged_request() {
            return Ok(());
        }
        let publication = tx.publish_frame_boundary(ReliefLiveContext {
            scene: scene.kind(),
            body_radius: scene.gravity_body_radius_f64(),
            scene_activation: self.scene_activation,
        })?;
        self.scene_buffers
            .apply_global_relief_publication(publication.snapshot);
        Ok(())
    }
}

fn prepare_replacement_scene_buffers(
    device: &wgpu::Device,
    profile: ShaderProfile,
    relief: Option<&Arc<GlobalReliefPacket>>,
    scene: &ActiveScene,
) -> Result<SceneBuffers, String> {
    use crate::scene::GameSceneKind;
    if scene.kind() == GameSceneKind::Orbit {
        if let Some(packet) = relief {
            return SceneBuffers::new_with_global_relief(device, packet.clone());
        }
    }
    Ok(SceneBuffers::new_with_water_capability(
        device,
        profile.capabilities().primary_water,
    ))
}

/// Stages Planet QA relief before scene-buffer / graph mutation; Orbit never uses this path.
fn prepare_planet_relief_frame_transaction(
    device: &wgpu::Device,
    scene: &ActiveScene,
    scene_activation: u64,
    relief: Option<&Arc<GlobalReliefPacket>>,
    planet_relief_qa: bool,
) -> Result<Option<(NativeReliefGenerationTransaction, u64)>, String> {
    use crate::scene::GameSceneKind;
    if scene.kind() != GameSceneKind::Planet || !planet_relief_qa {
        return Ok(None);
    }
    let Some(packet) = relief else {
        return Ok(None);
    };
    let scene_activation = scene_activation
        .checked_add(1)
        .ok_or("Scene activation exhausted")?;
    let mut tx =
        NativeReliefGenerationTransaction::new(device, scene.gravity_body_radius_f64())?;
    tx.stage(
        device,
        ReliefGenerationRequest {
            generation: 1,
            scene: scene.kind(),
            body_radius: scene.gravity_body_radius_f64(),
            scene_activation,
            packet: Some(packet.clone()),
        },
    )?;
    Ok(Some((tx, scene_activation)))
}

fn commit_scene_global_relief(
    scene_buffers: &mut SceneBuffers,
    relief_generation: &mut Option<NativeReliefGenerationTransaction>,
    scene_activation: &mut u64,
    scene: &ActiveScene,
    relief: Option<&Arc<GlobalReliefPacket>>,
    planet_relief_qa: bool,
    staged_planet_relief: Option<(NativeReliefGenerationTransaction, u64)>,
) -> Result<(), String> {
    use crate::scene::GameSceneKind;
    *relief_generation = None;
    if let Some((tx, activation)) = staged_planet_relief {
        *scene_activation = activation;
        scene_buffers.apply_global_relief_publication(tx.snapshot());
        *relief_generation = Some(tx);
        return Ok(());
    }
    match scene.kind() {
        GameSceneKind::Orbit if relief.is_some() => {}
        GameSceneKind::Planet if planet_relief_qa && relief.is_none() => {
            scene_buffers.clear_global_relief();
        }
        _ => {
            scene_buffers.clear_global_relief();
        }
    }
    Ok(())
}

/// Pick warmup profile and optional embedded overview together; Orbit keeps hard errors.
fn resolve_warmup_profile_and_relief(
    scene: &ActiveScene,
    line_light_count: u32,
    planet_relief_qa: bool,
) -> Result<(ShaderProfile, Option<Arc<crate::world::relief_packet::GlobalReliefPacket>>), String> {
    resolve_warmup_profile_and_relief_with_loader(
        scene,
        line_light_count,
        planet_relief_qa,
        crate::world::default_relief::load_default_relief,
    )
}

fn resolve_warmup_profile_and_relief_with_loader(
    scene: &ActiveScene,
    line_light_count: u32,
    planet_relief_qa: bool,
    mut load_default_relief: impl FnMut(f64) -> Result<
        Arc<crate::world::relief_packet::GlobalReliefPacket>,
        String,
    >,
) -> Result<(ShaderProfile, Option<Arc<crate::world::relief_packet::GlobalReliefPacket>>), String> {
    let mut profile =
        ShaderProfile::for_scene_with_planet_relief_qa(scene, line_light_count, planet_relief_qa);
    let relief = if profile.capabilities().global_relief {
        let expected_radius = scene.gravity_body_radius_f64();
        match load_default_relief(expected_radius) {
            Ok(packet) => Some(packet),
            Err(error)
                if scene.kind() == crate::scene::GameSceneKind::Planet && planet_relief_qa =>
            {
                profile = ShaderProfile::WorldDry;
                None
            }
            Err(error) => return Err(error),
        }
    } else {
        None
    };
    Ok((profile, relief))
}

#[cfg(test)]
mod relief_admission_tests {
    use super::*;
    use crate::scene::{ActiveScene, GameSceneKind};

    #[test]
    fn orbit_relief_packet_failure_stays_fatal() {
        let mut planet = crate::scene::PlanetScene::orbit_spawn();
        planet.body_radius += 1.0;
        let scene = ActiveScene::Planet(planet);
        assert_eq!(scene.kind(), GameSceneKind::Orbit);
        let mut seen_radius = None;
        let err = resolve_warmup_profile_and_relief_with_loader(&scene, 0, false, |radius| {
            seen_radius = Some(radius);
            Err("default relief body radius does not match expected radius".into())
        })
        .err()
        .expect("orbit relief failure should stay fatal");
        assert_eq!(seen_radius, Some(scene.gravity_body_radius_f64()));
        assert!(err.contains("default relief body radius") || err.contains("invalid default relief"));
    }

    #[test]
    fn qa_planet_relief_packet_failure_falls_back_to_world_dry() {
        let mut planet = crate::scene::PlanetScene::default_spawn();
        planet.body_radius += 1.0;
        let scene = ActiveScene::Planet(planet);
        let mut seen_radius = None;
        let (profile, relief) = resolve_warmup_profile_and_relief_with_loader(&scene, 0, true, |radius| {
            seen_radius = Some(radius);
            Err("default relief body radius does not match expected radius".into())
        })
        .expect("QA planet packet failure is recoverable");
        assert_eq!(seen_radius, Some(scene.gravity_body_radius_f64()));
        assert_eq!(profile, ShaderProfile::WorldDry);
        assert!(relief.is_none());
    }

    #[test]
    fn ordinary_planet_skips_relief_load_without_qa_profile() {
        let scene = ActiveScene::Planet(crate::scene::PlanetScene::default_spawn());
        let mut loader_called = false;
        let (profile, relief) =
            resolve_warmup_profile_and_relief_with_loader(&scene, 0, false, |_| {
                loader_called = true;
                Err("loader should not run".into())
            })
            .expect("ordinary planet warmup");
        assert_eq!(profile, ShaderProfile::WorldDry);
        assert!(relief.is_none());
        assert!(!loader_called);
    }

    #[test]
    fn qa_planet_admits_embedded_relief_with_matching_body_radius() {
        let scene = ActiveScene::Planet(crate::scene::PlanetScene::default_spawn());
        let (profile, relief) = resolve_warmup_profile_and_relief(&scene, 0, true).expect("QA relief admit");
        assert_eq!(profile, ShaderProfile::WorldDryRelief);
        assert!(relief.is_some());
    }
}
