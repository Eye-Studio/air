use std::sync::Arc;

use winit::window::Window;

use crate::camera::Camera;
use crate::gfx::frame_targets::FrameTargets;
use crate::gfx::pipelines::{
    create_post_pipelines, create_ray_bind_group_layout, create_scene_bind_group,
    PostPipelines,
};
use std::sync::mpsc;

use crate::gfx::ray_init::{
    poll_ray_warmup, spawn_ray_warmup, spawn_texture_preload, RayWarmupState,
};
use crate::gfx::textures::DecodedSceneTextures;
use crate::gfx::scene_buffers::SceneBuffers;
use crate::gfx::textures::SceneTextures;
use crate::gfx::uniforms::{write_post_uniforms, write_uniforms, FrameState, PostCameraState, ViewState};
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
    ray_bind_group_layout: wgpu::BindGroupLayout,
    ray_pipeline: Option<wgpu::RenderPipeline>,
    ray_warmup: RayWarmupState,
    texture_preload: Option<mpsc::Receiver<Result<DecodedSceneTextures, String>>>,
    predecoded_textures: Option<DecodedSceneTextures>,
    max_texture_dim: u32,
    post_pipelines: PostPipelines,
    uniform_buffer: wgpu::Buffer,
    post_uniform_buffer: wgpu::Buffer,
    scene_bind_group: wgpu::BindGroup,
    frame_targets: FrameTargets,

    uniform_data: Vec<f32>,
    post_uniform_data: Vec<f32>,
    frame_state: FrameState,
    scene_gpu_base: SceneGpuData,
    prev_post_camera: PostCameraState,
    post_camera_valid: bool,
}

impl GpuRenderer {
    pub async fn new(window: Arc<Window>) -> Result<(Self, UiLayer), String> {
        let size = window.inner_size();
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: wgpu::Backends::all(),
            ..Default::default()
        });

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
        let (device, queue) = adapter
            .request_device(
                &wgpu::DeviceDescriptor {
                    label: Some("gl-native-device"),
                    required_features: wgpu::Features::empty(),
                    required_limits: wgpu::Limits::default(),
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
            .find(|f| f.is_srgb())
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

        let scene_buffers = SceneBuffers::new(&device);
        let scene_textures = SceneTextures::minimal(&device, &queue);
        let ray_bind_group_layout = create_ray_bind_group_layout(&device);
        log::info!("Creating post/blit pipelines…");
        let post_pipelines = create_post_pipelines(&device, format);

        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("frame-uniforms"),
            size: crate::constants::UNIFORM_BUFFER_SIZE as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let post_uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("post-uniforms"),
            size: crate::constants::post_abi::SIZE_BYTES as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let scene_bind_group = create_scene_bind_group(
            &device,
            &ray_bind_group_layout,
            &uniform_buffer,
            &scene_buffers,
            &scene_textures,
        );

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
                ray_bind_group_layout,
                ray_pipeline: None,
                ray_warmup: RayWarmupState::Idle,
                texture_preload: Some(spawn_texture_preload(max_texture_dim)),
                predecoded_textures: None,
                max_texture_dim,
                post_pipelines,
                uniform_buffer,
                post_uniform_buffer,
                scene_bind_group,
                frame_targets,
                uniform_data: vec![0.0; crate::constants::UNIFORM_BUFFER_SIZE / 4],
                post_uniform_data: vec![0.0; crate::constants::post_abi::FLOATS],
                frame_state: FrameState::default(),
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
                    fov:Settings::default().fov,
                    ray_y_sign:1.0,
                    cam_pos: [0.0; 3],
                    cam_forward: [0.0, 0.0, 1.0],
                    cam_right: [1.0, 0.0, 0.0],
                    cam_up: [0.0, 1.0, 0.0],
                },
                post_camera_valid: false,
            };

        Ok((renderer, ui))
    }

    fn poll_texture_preload(&mut self) {
        let Some(rx) = &self.texture_preload else {
            return;
        };
        match rx.try_recv() {
            Ok(Ok(decoded)) => {
                log::info!("Texture preload ready");
                self.predecoded_textures = Some(decoded);
                self.texture_preload = None;
            }
            Ok(Err(err)) => {
                log::warn!("Texture preload failed: {err}");
                self.texture_preload = None;
            }
            Err(mpsc::TryRecvError::Empty) => {}
            Err(mpsc::TryRecvError::Disconnected) => {
                self.texture_preload = None;
            }
        }
    }

    pub fn start_ray_warmup(&mut self) {
        if self.ray_pipeline.is_some() || self.ray_warmup.is_running() {
            return;
        }
        if matches!(self.ray_warmup, RayWarmupState::Failed(_)) {
            self.ray_warmup = RayWarmupState::Idle;
        }
        self.poll_texture_preload();
        log::info!("Starting background ray warmup…");
        self.ray_warmup = spawn_ray_warmup(
            self.device.clone(),
            self.queue.clone(),
            self.ray_bind_group_layout.clone(),
            self.max_texture_dim,
            self.predecoded_textures.take(),
        );
    }

    /// Poll background compile. Returns true when ray pipeline became ready.
    pub fn poll_ray_warmup(&mut self) -> bool {
        self.poll_texture_preload();
        if self.ray_pipeline.is_some() {
            return false;
        }
        let Some(result) = poll_ray_warmup(&mut self.ray_warmup) else {
            return false;
        };
        match result {
            Ok(ready) => {
                self.scene_textures = ready.scene_textures;
                self.ray_pipeline = Some(ready.ray_pipeline);
                self.scene_bind_group = create_scene_bind_group(
                    &self.device,
                    &self.ray_bind_group_layout,
                    &self.uniform_buffer,
                    &self.scene_buffers,
                    &self.scene_textures,
                );
                log::info!("Ray warmup complete");
                true
            }
            Err(err) => {
                log::error!("Ray warmup error: {err}");
                false
            }
        }
    }

    pub fn is_ray_ready(&self) -> bool {
        self.ray_pipeline.is_some()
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

    pub fn load_scene(&mut self, scene: &ActiveScene, settings: &Settings) {
        self.scene_gpu_base = scene.to_gpu();
        self.post_camera_valid = false;
        self.frame_targets.first_pass = true;
        self.apply_settings(scene, settings);
    }

    pub fn apply_settings(&mut self, scene: &ActiveScene, settings: &Settings) {
        if scene.use_lab_materials() {
            self.frame_state.apply_lab_scene();
        } else {
            self.frame_state.apply_planet_scene();
        }

        self.frame_state.fov = settings.fov;
        self.frame_state.aperture = settings.aperture;
        self.frame_state.exposure = settings.exposure;
        self.frame_state.focus_dist = settings.focus_dist;
        self.frame_state.sun_intensity = settings.sun_intensity;
        self.frame_state.enable_sun = if settings.enable_sun { 1.0 } else { 0.0 };
        self.frame_state.enable_atmosphere = if settings.enable_atmosphere { 1.0 } else { 0.0 };
        self.frame_state.atmosphere_density = settings.atmosphere_density;
        self.frame_state.enable_reflections = if settings.enable_reflections { 1.0 } else { 0.0 };
        self.frame_state.enable_shadows = if settings.enable_shadows { 1.0 } else { 0.0 };
        self.frame_state.enable_smart_reflections = if settings.enable_smart_reflections {
            1.0
        } else {
            0.0
        };
        self.frame_state.shadow_method = settings.shadow_method;
        self.frame_state.ambient_method = settings.ambient_method;
        self.frame_state.dof_mode = settings.dof_mode;
        self.frame_state.dof_noise_resample = if settings.dof_noise_resample { 1.0 } else { 0.0 };
        self.frame_state.compute_sharpness = settings.compute_sharpness;
        self.frame_state.glow_strength = settings.glow_strength;
        self.frame_state.reflection_max_dist = settings.reflection_max_dist;
        self.frame_state.enable_lens_ghosts = if settings.enable_lens_ghosts { 1.0 } else { 0.0 };
        self.frame_state.enable_lens_streak = if settings.enable_lens_streak { 1.0 } else { 0.0 };
        self.frame_state.enable_aa = if settings.enable_aa { 1.0 } else { 0.0 };
        self.frame_state.show_crosshair = if settings.show_crosshair { 1.0 } else { 0.0 };
        self.frame_state.frame_alpha = settings.frame_alpha();
        self.frame_state.motion_blur_amount = settings.motion_blur;
        self.frame_state.gravity_body_radius = scene.gravity_body_radius();
        self.ensure_render_size(settings);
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
        build_ui: impl FnMut(&egui::Context),
        hud_label: &str,
    ) -> Result<(), wgpu::SurfaceError> {
        self.apply_settings(scene, settings);

        let (render_w, render_h) = self.render_size(settings);
        let basis = camera.basis_for_scene(scene);
        let camera_pos = camera.pos;

        let anchor = scene.render_origin();
        let shift = anchor.sub(camera_pos).as_f32();
        let render_origin = camera_pos.as_f32();
        let cam_local = [0.0, 0.0, 0.0];
        let scene_gpu = self.scene_gpu_base.shifted_by(shift);

        self.frame_state.time = time;
        self.frame_state.sphere_count = scene_gpu.sphere_count as f32;
        self.frame_state.box_count = scene_gpu.box_count as f32;
        self.frame_state.line_light_count = scene_gpu.line_light_count as f32;
        self.frame_state.render_width = render_w as f32;
        self.frame_state.render_height = render_h as f32;

        if draw_scene {
            self.scene_buffers.upload(&self.queue, &scene_gpu);
        }

        let ray_ready = self.ray_pipeline.is_some();

        let view = ViewState {
            orbital_coordinates: Some(super::uniforms::OrbitalCoordinates::from_body_relative(
                camera_pos.sub(scene.body_center_world()),
                scene.gravity_body_radius_f64(),
            )),
            ray_y_sign: 1.0,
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
            fov:self.frame_state.fov,
            ray_y_sign:1.0,
            cam_pos: cam_local,
            cam_forward: basis.forward.as_f32(),
            cam_right: basis.right.as_f32(),
            cam_up: basis.up.as_f32(),
        };
        let prev_cam = if self.post_camera_valid {
            self.prev_post_camera.clone()
        } else {
            post_cam.clone()
        };
        let reset_motion = !self.post_camera_valid;

        write_uniforms(&mut self.uniform_data, &self.frame_state, &view);
        self.queue.write_buffer(
            &self.uniform_buffer,
            0,
            bytemuck::cast_slice(&self.uniform_data),
        );

        let output = self.surface.get_current_texture()?;
        let canvas_view = output
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });

        if draw_scene && ray_ready {
            self.frame_targets.begin_frame();

            {
                let load = if self.frame_targets.first_pass {
                    wgpu::LoadOp::Clear(wgpu::Color::BLACK)
                } else {
                    wgpu::LoadOp::Load
                };
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("ray-pass"),
                    color_attachments: &[
                        Some(wgpu::RenderPassColorAttachment {
                            view: &self.frame_targets.scene_view,
                            resolve_target: None,
                            ops: wgpu::Operations {
                                load,
                                store: wgpu::StoreOp::Store,
                            },
                        }),
                        Some(wgpu::RenderPassColorAttachment {
                            view: &self.frame_targets.focus_view,
                            resolve_target: None,
                            ops: wgpu::Operations {
                                load,
                                store: wgpu::StoreOp::Store,
                            },
                        }),
                    ],
                    depth_stencil_attachment: None,
                    occlusion_query_set: None,
                    timestamp_writes: None,
                });
                pass.set_pipeline(self.ray_pipeline.as_ref().expect("ray pipeline"));
                pass.set_bind_group(0, &self.scene_bind_group, &[]);
                pass.draw(0..6, 0..1);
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

            self.prev_post_camera = post_cam;
            self.post_camera_valid = true;

            if self.frame_state.motion_blur_amount > 0.0001 {
                self.frame_targets.encode_velocity_tiles(&mut encoder, &self.post_pipelines);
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
                pass.set_pipeline(&self.post_pipelines.blit_pipeline);
                pass.set_bind_group(0, &self.frame_targets.blit_bind_group, &[]);
                pass.draw(0..6, 0..1);
            }

            self.frame_targets
                .copy_post_to_history(&mut encoder);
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

        self.queue.submit(Some(encoder.finish()));
        output.present();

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
