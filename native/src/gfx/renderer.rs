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
        if let Some(rocket) = rocket.filter(|_| {
            scene.kind() == crate::scene::GameSceneKind::Rocket
        }) {
            let vehicle = scene.body_center_world().add(crate::math::Vec3::new(
                rocket.state[1],
                rocket.state[2],
                rocket.state[3],
            ));
            if let Err(error) = crate::scene::pack_plume_exhaust_lights(
                &mut scene_gpu,
                &rocket.plume_lights,
                vehicle,
                camera_pos,
            ) {
                log::error!("Rocket exhaust light pack: {error}");
                return Err(wgpu::SurfaceError::Other);
            }
        }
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
                "{} {}x{} warming={} reflections={} solver={:?} revision={}",
                scene.kind().label(),
                render_w,
                render_h,
                self.is_ray_warming_up(),
                settings.enable_reflections,
                settings.render_solver,
                self.graph.as_ref().map_or(0, |g| g.revision())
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
            }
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

#[cfg(all(test, feature = "native-jolt"))]
pub mod rocket_pad_light_witness {
    //! Production world-dry-lit capture for Rocket pad ground HDR; no rigid/plume composite.
    use super::super::pro_frame::{FrameOptions, ProFrameGraph, ProFrameTargets};
    use super::super::pro_resources;
    use super::super::pro_transport::ProTransportPass;
    use super::super::scene_buffers::SceneBuffers;
    use super::super::shader_profile::ShaderProfile;
    use super::super::shader_progress::ShaderProgress;
    use super::super::textures::{DecodedSceneTextures, SceneTextureRequirements, SceneTextures};
    use super::super::uniforms::{FrameState, OrbitalCoordinates, ViewState};
    use crate::camera::Camera;
    use crate::constants::scene_abi::line_light_prim;
    use crate::math::Vec3;
    use crate::scene::{
        pack_plume_exhaust_lights, rocket_authoring::{RocketAuthoring, RocketFrame},
        ActiveScene, GameSceneKind, SceneGpuData,
    };
    use crate::settings::Settings;
    use super::super::shader_profile::SceneRequirements;

    pub const WIDTH: u32 = 128;
    pub const HEIGHT: u32 = 128;
    pub const LIT_THRESHOLD: f32 = 0.001;
    const NEAR_PAD_EYE_HEIGHT_M: f64 = 15.;
    const NEAR_PAD_STANDOFF_M: f64 = 8.;

    #[derive(Debug)]
    pub struct GroundHdrMetrics {
        pub ground_pixels: usize,
        pub lit_pixels: usize,
        pub max_rgb: f32,
        pub mean_rgb: f32,
    }

    #[derive(Debug, Clone, Copy)]
    pub struct RawHdrSummary {
        pub pixels: usize,
        pub rgb_nonzero: usize,
        pub above_threshold: usize,
        pub max_rgb: f32,
        pub mean_rgb: f32,
    }

    #[derive(Debug)]
    pub struct PackedLightDiag {
        pub count: u32,
        pub max_emission: f32,
        pub max_radius: f32,
        pub first_p0: [f32; 3],
        pub first_p1: [f32; 3],
        pub first_emission: f32,
        pub min_endpoint_y: f32,
        pub max_endpoint_y: f32,
    }

    #[derive(Debug)]
    pub struct WitnessFrameDiag {
        pub profile_id: &'static str,
        pub profile_line_lighting: bool,
        pub requirements: SceneRequirements,
        pub profile_validate_ok: bool,
        pub frame_line_light_count: f32,
        pub enable_sun: f32,
        pub enable_atmosphere: f32,
        pub enable_shadows: f32,
        pub ambient_method: f32,
        pub render_solver_mode: f32,
        pub gravity_body_radius: f32,
        pub skip_specular: bool,
        pub indirect: bool,
        pub camera_height: f32,
        pub terrain_enabled: bool,
    }

    #[derive(Debug, Clone, PartialEq)]
    pub struct GroundFramingStats {
        pub ground_pixels: usize,
        pub hit_distance_min: f32,
        pub hit_distance_max: f32,
        pub hit_distance_span: f32,
        pub center_hit_distance: f32,
        pub target_distance: f32,
        pub world_span_m: f32,
        pub aim_surface_points: usize,
    }

    #[derive(Debug)]
    pub struct Capture {
        pub line_light_count: u32,
        pub metrics: GroundHdrMetrics,
        pub output_raw: RawHdrSummary,
        pub direct_raw: RawHdrSummary,
        pub lights: PackedLightDiag,
        pub frame_diag: WitnessFrameDiag,
        pub framing: GroundFramingStats,
    }

    pub struct Harness {
        pub device: wgpu::Device,
        pub queue: wgpu::Queue,
        authored: ActiveScene,
        pub authored_camera: Camera,
        camera: Camera,
        near_pad_target: Option<Vec3>,
        near_pad_aim_points: usize,
        buffers: SceneBuffers,
        textures: SceneTextures,
        graph: ProFrameGraph,
        targets: ProFrameTargets,
        frame: FrameState,
        view: ViewState,
        color: wgpu::Texture,
    }

    pub fn scene_gpu_for_rocket(
        authored: &ActiveScene,
        camera: &Camera,
        rocket: &RocketFrame,
    ) -> Result<SceneGpuData, String> {
        let shift = authored.render_origin().sub(camera.pos).as_f32();
        let mut gpu = authored.to_gpu().shifted_by(shift);
        let vehicle = authored.body_center_world().add(Vec3::new(
            rocket.state[1],
            rocket.state[2],
            rocket.state[3],
        ));
        pack_plume_exhaust_lights(&mut gpu, &rocket.plume_lights, vehicle, camera.pos)?;
        Ok(gpu)
    }

    pub fn open() -> Result<(Harness, String), String> {
        let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
            Ok("vulkan") => wgpu::Backends::VULKAN,
            Ok("dx12") => wgpu::Backends::DX12,
            _ => return Err("Set AIR_GPU_BACKEND=vulkan or dx12".into()),
        };
        let setup = super::super::instance::configure_descriptor(wgpu::InstanceDescriptor {
            backends: backend,
            ..Default::default()
        })?;
        assert!(!setup.legacy_fallback);
        let instance = wgpu::Instance::new(&setup.descriptor);
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        }))
        .ok_or("No GPU adapter")?;
        let features = ProTransportPass::required_features();
        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                required_features: features,
                required_limits: ProTransportPass::aggregate_limits(),
                ..Default::default()
            },
            None,
        ))
        .map_err(|e| e.to_string())?;
        let adapter_info = format!("{:?}; compiler={:?}", adapter.get_info(), setup.compiler_note);
        let authored = ActiveScene::new(GameSceneKind::Rocket);
        assert_eq!(
            ShaderProfile::for_scene(&authored, 0),
            ShaderProfile::WorldDryLit,
        );
        let camera = authored.default_camera();
        let basis = camera.basis_for_scene(&authored);
        let mut settings = authored.default_settings();
        settings.enable_sun = false;
        settings.sun_intensity = 0.;
        settings.enable_atmosphere = false;
        settings.enable_reflections = false;
        settings.enable_shadows = false;
        let mut frame = FrameState::default();
        frame.apply_scene_settings(&authored, &settings);
        frame.render_width = WIDTH as f32;
        frame.render_height = HEIGHT as f32;
        frame.line_light_count = 0.;
        frame.time = 0.25;
        let view = ViewState {
            orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
                camera.pos.sub(authored.body_center_world()),
                authored.gravity_body_radius_f64(),
            )),
            ray_y_sign: -1.,
            coverage_sample_index: 0,
            resolution_width: WIDTH as f32,
            resolution_height: HEIGHT as f32,
            eye_offset_x: 0.,
            cam_pos: [0.; 3],
            cam_yaw: camera.yaw as f32,
            cam_pitch: camera.pitch as f32,
            cam_roll: camera.roll as f32,
            body_center: authored.body_center_at(camera.pos),
            camera_height: witness_camera_height(&authored, &camera),
            render_origin: camera.pos.as_f32(),
            cam_forward: Some(basis.forward.as_f32()),
            cam_right: Some(basis.right.as_f32()),
            cam_up: Some(basis.up.as_f32()),
        };
        let root = super::super::textures::resource_root()?;
        let decoded = DecodedSceneTextures::load_for_scene(
            &root,
            1024,
            SceneTextureRequirements::WORLD_ONLY,
        )?;
        let textures = decoded.upload(&device, &queue, None)?;
        let mut buffers = SceneBuffers::new_with_water_capability(&device, false);
        let profile = ShaderProfile::WorldDryLit;
        if !profile.capabilities().world_geometry {
            return Err(format!(
                "Rocket pad witness profile {} lacks world geometry / local terrain support",
                profile.id()
            ));
        }
        let terrain = match &authored {
            ActiveScene::Planet(planet) => planet.terrain_packet(),
            _ => None,
        };
        if let Some(packet) = terrain {
            buffers.upload_terrain(&device, &queue, packet)?;
        } else {
            return Err(
                "Rocket pad witness requires authored Planet.terrain_packet(); missing shared DEM"
                    .into(),
            );
        }
        if !buffers.terrain_enabled() {
            return Err("Rocket pad witness DEM upload did not enable local terrain".into());
        }
        use crate::scene::surface_packets::contract::water;
        buffers.upload_water(&queue, &[0.; water::HEADER_FLOATS])?;
        let progress = ShaderProgress::default();
        let graph =
            pollster::block_on(ProFrameGraph::new(&device, profile, &progress))?;
        let color = pro_resources::image(
            &device,
            "rocket-pad-ground",
            WIDTH,
            HEIGHT,
            wgpu::TextureFormat::Rgba16Float,
        )?;
        let focus = pro_resources::image(
            &device,
            "rocket-pad-focus",
            WIDTH,
            HEIGHT,
            wgpu::TextureFormat::Rgba16Float,
        )?;
        let targets = graph.create_targets(&device, &color, &focus)?;
        Ok((
            Harness {
                device,
                queue,
                authored,
                authored_camera: camera.clone(),
                camera,
                near_pad_target: None,
                near_pad_aim_points: 0,
                buffers,
                textures,
                graph,
                targets,
                frame,
                view,
                color,
            },
            adapter_info,
        ))
    }

    pub fn set_authored_camera(harness: &mut Harness) {
        harness.near_pad_target = None;
        harness.near_pad_aim_points = 0;
        apply_harness_camera(harness, harness.authored_camera.clone());
    }

    /// Near-pad witness view from nozzle/emitter surface projection; geometry-only, not HDR acceptance.
    pub fn set_near_pad_camera(harness: &mut Harness, rocket: &RocketFrame) -> Result<(), String> {
        let body_center = harness.authored.body_center_world();
        let radius = harness.authored.gravity_body_radius_f64();
        let vehicle = vehicle_world(&harness.authored, rocket);
        let surfaces =
            pad_aim_surface_points(&harness.authored, rocket, vehicle, body_center, radius)?;
        let (camera, target) = near_pad_camera_from_surfaces(
            &harness.authored,
            &surfaces,
            vehicle,
            body_center,
            radius,
        )?;
        harness.near_pad_aim_points = surfaces.len();
        harness.near_pad_target = Some(target);
        apply_harness_camera(harness, camera);
        Ok(())
    }

    fn apply_harness_camera(harness: &mut Harness, camera: Camera) {
        harness.camera = camera;
        let authored = &harness.authored;
        let basis = harness.camera.basis_for_scene(authored);
        harness.view = ViewState {
            orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
                harness.camera.pos.sub(authored.body_center_world()),
                authored.gravity_body_radius_f64(),
            )),
            ray_y_sign: -1.,
            coverage_sample_index: 0,
            resolution_width: WIDTH as f32,
            resolution_height: HEIGHT as f32,
            eye_offset_x: 0.,
            cam_pos: [0.; 3],
            cam_yaw: harness.camera.yaw as f32,
            cam_pitch: harness.camera.pitch as f32,
            cam_roll: harness.camera.roll as f32,
            body_center: authored.body_center_at(harness.camera.pos),
            camera_height: witness_camera_height(authored, &harness.camera),
            render_origin: harness.camera.pos.as_f32(),
            cam_forward: Some(basis.forward.as_f32()),
            cam_right: Some(basis.right.as_f32()),
            cam_up: Some(basis.up.as_f32()),
        };
    }

    pub fn near_pad_camera(scene: &ActiveScene, rocket: &RocketFrame) -> Result<(Camera, Vec3), String> {
        let body_center = scene.body_center_world();
        let radius = scene.gravity_body_radius_f64();
        let vehicle = vehicle_world(scene, rocket);
        let surfaces = pad_aim_surface_points(scene, rocket, vehicle, body_center, radius)?;
        near_pad_camera_from_surfaces(scene, &surfaces, vehicle, body_center, radius)
    }

    fn near_pad_camera_from_surfaces(
        scene: &ActiveScene,
        surfaces: &[Vec3],
        vehicle: Vec3,
        body_center: Vec3,
        radius: f64,
    ) -> Result<(Camera, Vec3), String> {
        if surfaces.is_empty() {
            return Err("No nozzle/emitter surface projections for near-pad witness".into());
        }
        let mut target = Vec3::ZERO;
        for p in surfaces {
            target = target.add(*p);
        }
        target = target.scale(1. / surfaces.len() as f64);
        let up = Vec3::body_up(target, body_center);
        let vehicle_surface = dem_pad_surface(scene, vehicle)?;
        let mut tangent = target.sub(vehicle_surface);
        let vertical = tangent.dot(up);
        tangent = tangent.sub(up.scale(vertical));
        if tangent.length() < 1e-3 {
            let (east, _) = Vec3::tangent_basis(up);
            tangent = east;
        } else {
            tangent = tangent.normalize();
        }
        let eye = target
            .add(up.scale(NEAR_PAD_EYE_HEIGHT_M))
            .add(tangent.scale(NEAR_PAD_STANDOFF_M));
        let mut camera = Camera::at_planet_spawn(scene.render_origin());
        camera.pos = eye;
        camera.look_at(target, body_center);
        Ok((camera, target))
    }

    fn vehicle_world(scene: &ActiveScene, rocket: &RocketFrame) -> Vec3 {
        scene.body_center_world().add(Vec3::new(
            rocket.state[1],
            rocket.state[2],
            rocket.state[3],
        ))
    }

    fn nozzle_world(vehicle: Vec3, rocket: &RocketFrame, nozzle: [f64; 3]) -> Vec3 {
        let right = Vec3::new(
            rocket.columns[0][0],
            rocket.columns[0][1],
            rocket.columns[0][2],
        );
        let forward = Vec3::new(
            rocket.columns[1][0],
            rocket.columns[1][1],
            rocket.columns[1][2],
        );
        let up_neg = Vec3::new(
            rocket.columns[2][0],
            rocket.columns[2][1],
            rocket.columns[2][2],
        );
        vehicle
            .add(right.scale(nozzle[0]))
            .add(forward.scale(nozzle[1]))
            .add(up_neg.scale(-nozzle[2]))
    }

    fn dem_pad_surface(scene: &ActiveScene, world: Vec3) -> Result<Vec3, String> {
        let ActiveScene::Planet(planet) = scene else {
            return Err("Rocket pad witness requires planet scene with DEM".into());
        };
        let relative = world.sub(scene.render_origin());
        let (clearance, up) = planet
            .ground_clearance(relative)
            .ok_or_else(|| "Rocket pad witness aim point outside authored DEM".to_string())?;
        Ok(world.sub(up.scale(clearance)))
    }

    /// Height above authored DEM when available; mean-sphere fallback for diagnostic only.
    pub fn witness_camera_height(scene: &ActiveScene, camera: &Camera) -> f32 {
        let ActiveScene::Planet(planet) = scene else {
            return camera.height_above_surface(scene);
        };
        if let Some((clearance, _)) = planet.ground_clearance(camera.pos.sub(scene.render_origin()))
        {
            clearance.max(0.) as f32
        } else {
            camera.height_above_surface(scene)
        }
    }

    pub fn dem_surface_under(scene: &ActiveScene, world: Vec3) -> Result<Vec3, String> {
        dem_pad_surface(scene, world)
    }

    fn pad_aim_surface_points(
        scene: &ActiveScene,
        rocket: &RocketFrame,
        vehicle: Vec3,
        _body_center: Vec3,
        _radius: f64,
    ) -> Result<Vec<Vec3>, String> {
        let mut locals: Vec<[f64; 3]> = rocket
            .plume_lights
            .iter()
            .map(|light| light.p0)
            .collect();
        if locals.is_empty() {
            let authored = RocketAuthoring::shared();
            for nozzle in &authored.render.nozzles {
                let world = nozzle_world(vehicle, rocket, *nozzle);
                let offset = world.sub(vehicle);
                if !offset.x.is_finite() || !offset.y.is_finite() || !offset.z.is_finite() {
                    return Err("Nonfinite nozzle offset for near-pad witness".into());
                }
                locals.push([offset.x, offset.y, offset.z]);
            }
        }
        Ok(locals
            .iter()
            .map(|local| {
                let world = vehicle.add(Vec3::new(local[0], local[1], local[2]));
                dem_pad_surface(scene, world)
            })
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn capture(harness: &mut Harness, rocket: &RocketFrame) -> Result<Capture, String> {
        harness.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let gpu = scene_gpu_for_rocket(&harness.authored, &harness.camera, rocket)?;
        let lights = summarize_packed_lights(&gpu);
        harness.frame.line_light_count = gpu.line_light_count as f32;
        harness.frame.sphere_count = gpu.sphere_count as f32;
        harness.frame.box_count = gpu.box_count as f32;
        let options = FrameOptions::from_frame(&harness.frame);
        let requirements = SceneRequirements::from_frame(&harness.frame, &harness.buffers);
        let profile = harness.graph.profile;
        let frame_diag = WitnessFrameDiag {
            profile_id: profile.id(),
            profile_line_lighting: profile.capabilities().line_lighting,
            requirements,
            profile_validate_ok: profile.validate(requirements).is_ok(),
            frame_line_light_count: harness.frame.line_light_count,
            enable_sun: harness.frame.enable_sun,
            enable_atmosphere: harness.frame.enable_atmosphere,
            enable_shadows: harness.frame.enable_shadows,
            ambient_method: harness.frame.ambient_method,
            render_solver_mode: harness.frame.render_solver_mode,
            gravity_body_radius: harness.frame.gravity_body_radius,
            skip_specular: options.skip_specular,
            indirect: options.indirect,
            camera_height: harness.view.camera_height,
            terrain_enabled: harness.buffers.terrain_enabled(),
        };
        harness.buffers.upload(&harness.queue, &gpu);
        let captured = harness.graph.trace.capture_view(
            &harness.device,
            &harness.frame,
            &harness.view,
            &harness.buffers,
            &harness.textures,
        )?;
        let mut encoder = harness
            .device
            .create_command_encoder(&Default::default());
        let surface_shift = harness.authored.render_origin().sub(harness.camera.pos);
        harness.buffers.encode_surface_rebase(
            &harness.device,
            &mut encoder,
            [surface_shift.x, surface_shift.y, surface_shift.z],
        )?;
        harness.graph.encode(
            &harness.device,
            &mut encoder,
            &captured,
            &mut harness.targets,
            options,
        )?;
        harness.queue.submit([encoder.finish()]);
        let color = read_texture(
            &harness.device,
            &harness.queue,
            &harness.color,
            8,
        );
        let direct_tex = harness.targets.diagnostic_images()[0].1;
        let direct = read_texture(&harness.device, &harness.queue, direct_tex, 8);
        let hit0 = read_texture(
            &harness.device,
            &harness.queue,
            &harness.targets.primary.textures()[0],
            16,
        );
        let material = read_texture(
            &harness.device,
            &harness.queue,
            &harness.targets.primary.textures()[2],
            8,
        );
        let output_raw = summarize_raw_hdr(&color);
        let direct_raw = summarize_raw_hdr(&direct);
        let metrics = measure_ground_hdr(&color, &hit0, &material);
        let target_distance = harness
            .near_pad_target
            .map(|target| harness.camera.pos.sub(target).length() as f32)
            .unwrap_or(0.);
        let framing = measure_ground_framing(
            &hit0,
            &material,
            &harness.camera,
            &harness.frame,
            &harness.view,
            target_distance,
            harness.near_pad_aim_points,
        );
        if pollster::block_on(harness.device.pop_error_scope()).is_some() {
            return Err("GPU validation during Rocket pad ground capture".into());
        }
        assert!(
            metrics.ground_pixels > 64,
            "Need gravity-body ground coverage: {metrics:?}"
        );
        Ok(Capture {
            line_light_count: gpu.line_light_count,
            metrics,
            output_raw,
            direct_raw,
            lights,
            frame_diag,
            framing,
        })
    }

    pub fn summarize_raw_hdr(color: &[u8]) -> RawHdrSummary {
        let pixels = WIDTH as usize * HEIGHT as usize;
        assert_eq!(color.len(), pixels * 8);
        let mut rgb_nonzero = 0usize;
        let mut above_threshold = 0usize;
        let mut max_rgb = 0f32;
        let mut rgb_sum = 0f32;
        for i in 0..pixels {
            let rgb = rgba16(&color[i * 8..i * 8 + 8]);
            let peak = rgb[0].max(rgb[1]).max(rgb[2]);
            if rgb[0] != 0. || rgb[1] != 0. || rgb[2] != 0. {
                rgb_nonzero += 1;
            }
            max_rgb = max_rgb.max(peak);
            rgb_sum += (rgb[0] + rgb[1] + rgb[2]) / 3.;
            if peak > LIT_THRESHOLD {
                above_threshold += 1;
            }
        }
        RawHdrSummary {
            pixels,
            rgb_nonzero,
            above_threshold,
            max_rgb,
            mean_rgb: rgb_sum / pixels as f32,
        }
    }

    pub fn summarize_packed_lights(gpu: &SceneGpuData) -> PackedLightDiag {
        let mut diag = PackedLightDiag {
            count: gpu.line_light_count,
            max_emission: 0.,
            max_radius: 0.,
            first_p0: [0.; 3],
            first_p1: [0.; 3],
            first_emission: 0.,
            min_endpoint_y: f32::INFINITY,
            max_endpoint_y: f32::NEG_INFINITY,
        };
        if gpu.line_light_count == 0 {
            diag.min_endpoint_y = 0.;
            diag.max_endpoint_y = 0.;
            return diag;
        }
        for index in 0..gpu.line_light_count as usize {
            let b = index * line_light_prim::FLOATS;
            let p0 = [
                gpu.line_light_data[b + line_light_prim::P0_RADIUS],
                gpu.line_light_data[b + line_light_prim::P0_RADIUS + 1],
                gpu.line_light_data[b + line_light_prim::P0_RADIUS + 2],
            ];
            let p1 = [
                gpu.line_light_data[b + line_light_prim::P1_EMISSION],
                gpu.line_light_data[b + line_light_prim::P1_EMISSION + 1],
                gpu.line_light_data[b + line_light_prim::P1_EMISSION + 2],
            ];
            let radius = gpu.line_light_data[b + line_light_prim::P0_RADIUS + 3];
            let emission = gpu.line_light_data[b + line_light_prim::P1_EMISSION + 3];
            diag.max_emission = diag.max_emission.max(emission);
            diag.max_radius = diag.max_radius.max(radius);
            for y in [p0[1], p1[1]] {
                diag.min_endpoint_y = diag.min_endpoint_y.min(y);
                diag.max_endpoint_y = diag.max_endpoint_y.max(y);
            }
            if index == 0 {
                diag.first_p0 = p0;
                diag.first_p1 = p1;
                diag.first_emission = emission;
            }
        }
        diag
    }

    pub fn format_framing_diag(label: &str, capture: &Capture) -> String {
        format!(
            "{label} framing ground={} aim_pts={} hit=[{:.2},{:.2}] span={:.2} center={:.2} \
target={:.2} world_span={:.2} cam_h={:.2}",
            capture.framing.ground_pixels,
            capture.framing.aim_surface_points,
            capture.framing.hit_distance_min,
            capture.framing.hit_distance_max,
            capture.framing.hit_distance_span,
            capture.framing.center_hit_distance,
            capture.framing.target_distance,
            capture.framing.world_span_m,
            capture.frame_diag.camera_height,
        )
    }

    pub fn format_witness_diag(label: &str, capture: &Capture) -> String {
        format!(
            "{label}: lines={} ground={}/lit={} gmax/gmean={:.4}/{:.4} \
out nz/th/max/mean={}/{}/{:.4}/{:.4} direct nz/th/max/mean={}/{}/{:.4}/{:.4} \
lights count={} em0={:.3} p0={:?} p1={:?} y=[{:.1},{:.1}] cam_h={:.1} \
frame line={:.0} sun={:.0} atm={:.0} sh={:.0} amb={:.0} solver={:.0} \
profile={} cap_lines={} req_lines={} validate={} skip_spec={} indirect={}",
            capture.line_light_count,
            capture.metrics.ground_pixels,
            capture.metrics.lit_pixels,
            capture.metrics.max_rgb,
            capture.metrics.mean_rgb,
            capture.output_raw.rgb_nonzero,
            capture.output_raw.above_threshold,
            capture.output_raw.max_rgb,
            capture.output_raw.mean_rgb,
            capture.direct_raw.rgb_nonzero,
            capture.direct_raw.above_threshold,
            capture.direct_raw.max_rgb,
            capture.direct_raw.mean_rgb,
            capture.lights.count,
            capture.lights.first_emission,
            capture.lights.first_p0,
            capture.lights.first_p1,
            capture.lights.min_endpoint_y,
            capture.lights.max_endpoint_y,
            capture.frame_diag.camera_height,
            capture.frame_diag.frame_line_light_count,
            capture.frame_diag.enable_sun,
            capture.frame_diag.enable_atmosphere,
            capture.frame_diag.enable_shadows,
            capture.frame_diag.ambient_method,
            capture.frame_diag.render_solver_mode,
            capture.frame_diag.profile_id,
            capture.frame_diag.profile_line_lighting,
            capture.frame_diag.requirements.line_lighting,
            capture.frame_diag.profile_validate_ok,
            capture.frame_diag.skip_specular,
            capture.frame_diag.indirect,
        )
    }

    pub fn measure_ground_framing(
        hit0: &[u8],
        material: &[u8],
        camera: &Camera,
        frame: &FrameState,
        view: &ViewState,
        target_distance: f32,
        aim_surface_points: usize,
    ) -> GroundFramingStats {
        let pixels = (WIDTH * HEIGHT) as usize;
        assert_eq!(hit0.len(), pixels * 16);
        assert_eq!(material.len(), pixels * 8);
        let basis = if let (Some(f), Some(r), Some(u)) =
            (view.cam_forward, view.cam_right, view.cam_up)
        {
            (
                Vec3::new(f[0] as f64, f[1] as f64, f[2] as f64).normalize(),
                Vec3::new(r[0] as f64, r[1] as f64, r[2] as f64).normalize(),
                Vec3::new(u[0] as f64, u[1] as f64, u[2] as f64).normalize(),
            )
        } else {
            let b = crate::math::camera_basis(
                view.cam_yaw as f64,
                view.cam_pitch as f64,
                view.cam_roll as f64,
            );
            (b.forward, b.right, b.up)
        };
        let aspect = view.resolution_width / view.resolution_height;
        let fov_scale = (frame.fov.to_radians() * 0.5).tan() as f64;
        let center_index = ((HEIGHT / 2) * WIDTH + WIDTH / 2) as usize;
        let mut ground_pixels = 0usize;
        let mut hit_min = f32::INFINITY;
        let mut hit_max = 0f32;
        let mut center_hit = 0f32;
        let mut world_points: Vec<Vec3> = Vec::new();
        for i in 0..pixels {
            let distance = f32::from_le_bytes(
                hit0[i * 16 + 12..i * 16 + 16]
                    .try_into()
                    .expect("hit0 stride"),
            );
            let mat = rgba16(&material[i * 8..i * 8 + 8]);
            if !is_gravity_ground(mat, distance) {
                continue;
            }
            ground_pixels += 1;
            hit_min = hit_min.min(distance);
            hit_max = hit_max.max(distance);
            let x = (i % WIDTH as usize) as f32;
            let y = (i / WIDTH as usize) as f32;
            if i == center_index {
                center_hit = distance;
            }
            let uv_x = (x + 0.5) / view.resolution_width;
            let uv_y = (y + 0.5) / view.resolution_height;
            let screen_x = f64::from((uv_x - 0.5) * aspect);
            let screen_y = f64::from((uv_y - 0.5) * view.ray_y_sign);
            let dir = basis
                .0
                .add(basis.1.scale(screen_x * fov_scale))
                .add(basis.2.scale(screen_y * fov_scale))
                .normalize();
            world_points.push(camera.pos.add(dir.scale(distance as f64)));
        }
        let world_span_m = if world_points.len() < 2 {
            0.
        } else {
            let mut span = 0f32;
            for a in 0..world_points.len() {
                for b in a + 1..world_points.len() {
                    span = span.max(world_points[a].sub(world_points[b]).length() as f32);
                }
            }
            span
        };
        GroundFramingStats {
            ground_pixels,
            hit_distance_min: if ground_pixels == 0 {
                0.
            } else {
                hit_min
            },
            hit_distance_max: hit_max,
            hit_distance_span: if ground_pixels == 0 {
                0.
            } else {
                hit_max - hit_min
            },
            center_hit_distance: center_hit,
            target_distance,
            world_span_m,
            aim_surface_points,
        }
    }

    pub fn measure_ground_hdr(color: &[u8], hit0: &[u8], material: &[u8]) -> GroundHdrMetrics {
        let pixels = (WIDTH * HEIGHT) as usize;
        assert_eq!(color.len(), pixels * 8);
        assert_eq!(hit0.len(), pixels * 16);
        assert_eq!(material.len(), pixels * 8);
        let mut ground_pixels = 0usize;
        let mut lit_pixels = 0usize;
        let mut max_rgb = 0f32;
        let mut rgb_sum = 0f32;
        for i in 0..pixels {
            let distance = f32::from_le_bytes(
                hit0[i * 16 + 12..i * 16 + 16]
                    .try_into()
                    .expect("hit0 stride"),
            );
            let mat = rgba16(&material[i * 8..i * 8 + 8]);
            if !is_gravity_ground(mat, distance) {
                continue;
            }
            ground_pixels += 1;
            let rgb = rgba16(&color[i * 8..i * 8 + 8]);
            let peak = rgb[0].max(rgb[1]).max(rgb[2]);
            max_rgb = max_rgb.max(peak);
            rgb_sum += (rgb[0] + rgb[1] + rgb[2]) / 3.;
            if peak > LIT_THRESHOLD {
                lit_pixels += 1;
            }
        }
        GroundHdrMetrics {
            ground_pixels,
            lit_pixels,
            max_rgb,
            mean_rgb: if ground_pixels == 0 {
                0.
            } else {
                rgb_sum / ground_pixels as f32
            },
        }
    }

    fn is_gravity_ground(material: [f32; 4], distance: f32) -> bool {
        distance.is_finite()
            && distance > 0.
            && material[2] == 1.
            && material[3] == -1.
    }

    fn rgba16(bytes: &[u8]) -> [f32; 4] {
        std::array::from_fn(|channel| {
            half(u16::from_le_bytes([bytes[channel * 2], bytes[channel * 2 + 1]]))
        })
    }

    fn half(word: u16) -> f32 {
        let sign = if word & 0x8000 == 0 { 1. } else { -1. };
        let exponent = (word >> 10) & 31;
        let fraction = word & 1023;
        match exponent {
            0 => sign * f32::from(fraction) * 2f32.powi(-24),
            31 => {
                if fraction == 0 {
                    sign * f32::INFINITY
                } else {
                    f32::NAN
                }
            }
            _ => sign * (1. + f32::from(fraction) / 1024.) * 2f32.powi(i32::from(exponent) - 15),
        }
    }

    fn read_texture(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        texture: &wgpu::Texture,
        bytes_per_pixel: u32,
    ) -> Vec<u8> {
        let width = texture.width();
        let height = texture.height();
        let row = (width * bytes_per_pixel).div_ceil(256) * 256;
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("rocket-pad-readback"),
            size: u64::from(row) * u64::from(height),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(row),
                    rows_per_image: Some(height),
                },
            },
            texture.size(),
        );
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        buffer
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| tx.send(result).unwrap());
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        let mapped = buffer.slice(..).get_mapped_range();
        let mut bytes = Vec::new();
        for y in 0..height {
            let start = (y * row) as usize;
            bytes.extend_from_slice(&mapped[start..start + (width * bytes_per_pixel) as usize]);
        }
        drop(mapped);
        buffer.unmap();
        bytes
    }

}
