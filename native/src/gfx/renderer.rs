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
    poll_ray_warmup, spawn_ray_warmup, PresentationDeviceHealth, RayWarmupState, SceneActors,
    WarmupRequest,
};
use super::pro_trace::{
    log_overview_cell_runtime_trace_arm, resolve_overview_cell_runtime_trace_selection,
    OverviewCellRuntimeTraceArm,
};
use crate::gfx::scene_buffers::SceneBuffers;
use crate::world::relief_packet::GlobalReliefPacket;
use crate::gfx::textures::SceneTextures;
use crate::gfx::uniforms::{write_post_uniforms, FrameState, PostCameraState, ViewState};
use crate::presentation::EyeProjection;
use crate::scene::{ActiveScene, GameSceneKind, SceneGpuData};

/// Windowed Orbit CPU `surface.present` cadence (not display FPS); inert unless frame profile is on.
#[derive(Default)]
struct OrbitWindowPresentCadence {
    scene_activation: u64,
    /// Last `load_scene` was `GameSceneKind::Orbit` (not Earth/Rocket sharing WorldDryRelief).
    orbit_window_scene: bool,
    first_base_logged: bool,
    warmup_started: Option<std::time::Instant>,
    window_attach_logged: [bool; 3],
    previous_present: Option<std::time::Instant>,
    gap: OrbitOptionalPresentGapTrack,
}

#[derive(Default)]
struct OrbitOptionalPresentGapTrack {
    tracking: bool,
    post_worker_tail: bool,
    kind: Option<OptionalKind>,
    max_interval_ms: f64,
    over_100ms_count: u16,
    over_100ms_logs: u8,
}

const ORBIT_PRESENT_GAP_MS: f64 = 100.0;
const ORBIT_PRESENT_GAP_LOG_BUDGET: u8 = 8;

impl OrbitOptionalPresentGapTrack {
    fn begin(&mut self, kind: OptionalKind) {
        self.tracking = true;
        self.post_worker_tail = false;
        self.kind = Some(kind);
        self.max_interval_ms = 0.0;
        self.over_100ms_count = 0;
        self.over_100ms_logs = 0;
    }

    fn finish_session(&mut self) {
        if let Some(kind) = self.kind.take() {
            log::info!(
                "frame-profile orbit CPU present-cadence optional-warmup {kind:?} max-ms={:.3} over-100ms-count={} (not display FPS)",
                self.max_interval_ms,
                self.over_100ms_count
            );
        }
        self.tracking = false;
        self.post_worker_tail = false;
        self.max_interval_ms = 0.0;
        self.over_100ms_count = 0;
        self.over_100ms_logs = 0;
    }

    fn note_interval(&mut self, interval_ms: f64) {
        if interval_ms > self.max_interval_ms {
            self.max_interval_ms = interval_ms;
        }
        if interval_ms > ORBIT_PRESENT_GAP_MS {
            self.over_100ms_count = self.over_100ms_count.saturating_add(1);
            if self.over_100ms_logs < ORBIT_PRESENT_GAP_LOG_BUDGET {
                self.over_100ms_logs += 1;
                if let Some(kind) = self.kind {
                    log::info!(
                        "frame-profile orbit CPU present-cadence optional-warmup {kind:?} gap-ms={interval_ms:.3} (not display FPS)"
                    );
                }
            }
        }
    }
}
use crate::settings::Settings;
use crate::ui::UiLayer;

pub struct GpuRenderer {
    window: Option<Arc<Window>>,
    surface: Option<wgpu::Surface<'static>>,
    #[cfg(target_os = "android")]
    instance: Option<wgpu::Instance>,
    #[cfg(target_os = "android")]
    presentation_adapter: Option<wgpu::Adapter>,
    #[cfg(target_os = "android")]
    presentation_device_health: PresentationDeviceHealth,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    /// Format expected by `encode_gameplay_into_color_target` (OpenXR sRGB swapchain when windowless).
    presentation_color_format: wgpu::TextureFormat,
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
        std::sync::Arc<()>,
    )>,
    optional_failures: Vec<(OptionalKind, String)>,
    cached_relief_reflections: Option<OptionalPasses>,
    cached_relief_base: Option<(OverviewCellRuntimeTraceArm, ProFrameGraph)>,
    overview_cell_runtime_trace_arm: OverviewCellRuntimeTraceArm,
    progressive_cloud_session: bool,
    progressive_cloud_first_presented: bool,
    graph_session: std::sync::Arc<()>,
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
    #[cfg(target_os = "windows")]
    earth_descent_capture: Option<super::earth_descent_capture::EarthDescentCapture>,
    orbit_window_present_cadence: OrbitWindowPresentCadence,
}

/// Extent and wgpu format for imported OpenXR per-eye color targets (windowless bootstrap).
pub struct GameplayExternalTargetContract {
    pub width: u32,
    pub height: u32,
    pub format: wgpu::TextureFormat,
}

/// Caller-owned color attachment for extracted gameplay encoding (OpenXR swapchain import).
pub struct GameplayColorTarget<'a> {
    pub color: &'a wgpu::TextureView,
    pub width: u32,
    pub height: u32,
    /// When set, must match the renderer surface format (window) or OpenXR bridge sRGB mapping.
    pub format: Option<wgpu::TextureFormat>,
}

/// Desktop window path shares temporal post/history; external eyes must not.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GameplayTemporalPolicy {
    Window,
    IsolatedEye,
}

#[derive(Debug)]
pub enum GameplayEncodeError {
    NotReady,
    ExtentMismatch {
        internal: (u32, u32),
        target: (u32, u32),
    },
    FormatMismatch {
        expected: wgpu::TextureFormat,
        actual: wgpu::TextureFormat,
    },
    Encode(String),
}

pub struct GameplayEncodeOutput {
    pub submission_index: wgpu::SubmissionIndex,
}

/// Borrowed OpenXR frame + swapchain bridge handles for one stereo gameplay transaction.
#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub struct OpenXrStereoGameplayHost<'a> {
    pub frame_waiter: &'a mut openxr::FrameWaiter,
    pub frame_stream: &'a mut openxr::FrameStream<openxr::Vulkan>,
    pub blend_mode: openxr::EnvironmentBlendMode,
    pub session: &'a openxr::Session<openxr::Vulkan>,
    pub reference_space: &'a openxr::Space,
    pub bridge: &'a mut crate::platform::openxr_swapchain::VulkanOpenXrStereoSwapchainBridge,
    pub world_from_local: crate::presentation::RigidPose,
    pub render_origin: [f64; 3],
}

/// Validated predicted-time stereo cameras from one `begin_frame` locate (no duplicate locate).
#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub struct OpenXrStereoGameplayPrepare<'a> {
    pub cameras: &'a [crate::presentation::CameraView; 2],
}

/// Host-owned gameplay snapshot plus optional equal world shift for both encode eyes (compositor poses unchanged).
#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub struct OpenXrStereoGameplayPrepareResult {
    pub snapshot: crate::player::gameplay::GameSnapshot,
    pub eye_world_translation: [f64; 3],
    pub suppress_local_character: bool,
}

/// Horizontal player displacement relative to spawn; Y stays 0 (lab floor locomotion).
#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub(crate) fn horizontal_player_eye_translation(
    spawn: crate::math::Vec3,
    current: crate::math::Vec3,
) -> [f64; 3] {
    let delta = current.sub(spawn);
    [delta.x, 0.0, delta.z]
}

#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub(crate) fn admit_openxr_eye_world_translation(
    translation: [f64; 3],
) -> Result<[f64; 3], &'static str> {
    if translation.iter().any(|v| !v.is_finite()) {
        return Err("OpenXR eye world translation must be finite");
    }
    Ok(translation)
}

#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub(crate) fn render_origin_with_eye_translation(
    render_origin_world: crate::math::Vec3,
    translation: [f64; 3],
) -> crate::math::Vec3 {
    render_origin_world.add(crate::math::Vec3::new(
        translation[0],
        translation[1],
        translation[2],
    ))
}

#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OpenXrStereoGameplayOutcome {
    Skipped,
    ImageWaitTimeout,
    Presented,
}

#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
#[derive(Debug)]
pub enum OpenXrStereoGameplayError {
    Presentation(&'static str),
    OpenXr(openxr::sys::Result),
    Bridge(crate::platform::openxr_swapchain::OpenXrSwapchainError),
    BridgePoisoned,
    Encode(GameplayEncodeError),
    /// Host gameplay callback failed after view validation; frame already ended with zero layers.
    Gameplay(String),
}

enum GameplayViewCamera<'a> {
    Window(&'a Camera),
    Presentation(&'a crate::presentation::CameraView, crate::math::Vec3),
}

struct GameplayFramePrepared {
    render_w: u32,
    render_h: u32,
    camera_pos: crate::math::Vec3,
    anchor: crate::math::Vec3,
    view: ViewState,
    post_cam: PostCameraState,
    prev_cam: PostCameraState,
    reset_motion: bool,
    update_shared_temporal: bool,
    presentation_view: Option<crate::presentation::CameraView>,
    eye_projection: Option<EyeProjection>,
    character_uniforms: Option<[f32; 128]>,
    rigid_frame: Option<[f32; 104]>,
    plume_frame: Option<super::rocket_plume::PlumeFrame>,
    fog_frame: Option<[f32; 32]>,
    profile_slot: Option<usize>,
    prepare_cpu_ms: Option<[f64; 6]>,
    character_cpu_ms: Option<[f64; 4]>,
}

fn openxr_swapchain_wgpu_formats() -> [wgpu::TextureFormat; 2] {
    [
        wgpu::TextureFormat::Rgba8UnormSrgb,
        wgpu::TextureFormat::Bgra8UnormSrgb,
    ]
}

fn validate_external_target_contract(
    contract: &GameplayExternalTargetContract,
) -> Result<(), String> {
    if contract.width == 0 || contract.height == 0 {
        return Err("OpenXR gameplay bootstrap: external target extent must be non-zero".into());
    }
    if !openxr_swapchain_wgpu_formats().contains(&contract.format) {
        return Err(
            "OpenXR gameplay bootstrap: external target format must be Rgba8UnormSrgb or Bgra8UnormSrgb (swapchain bridge)"
                .into(),
        );
    }
    Ok(())
}

fn validate_external_target_against_device_limits(
    contract: &GameplayExternalTargetContract,
    limits: &wgpu::Limits,
) -> Result<(), String> {
    let max_dim = limits.max_texture_dimension_2d;
    if contract.width > max_dim || contract.height > max_dim {
        return Err(format!(
            "OpenXR gameplay bootstrap: external target {0}x{1} exceeds device max_texture_dimension_2d ({max_dim})",
            contract.width, contract.height
        ));
    }
    Ok(())
}

fn validate_presentation_encode(frame: &FrameState) -> Result<(), String> {
    if frame.motion_blur_amount > 0.0001 {
        return Err("Presentation encode: motion blur is gated".into());
    }
    if frame.dof_mode > 0.5 {
        return Err("Presentation encode: DOF optional pass is gated".into());
    }
    if frame.enable_lens_ghosts > 0.5 || frame.enable_lens_streak > 0.5 {
        return Err("Presentation encode: lens optics are gated".into());
    }
    Ok(())
}

fn validate_openxr_stereo_target_extents(
    internal: (u32, u32),
    left_extent: (u32, u32),
    right_extent: (u32, u32),
) -> Result<(), GameplayEncodeError> {
    let (render_w, render_h) = internal;
    for &(width, height) in &[left_extent, right_extent] {
        if width < render_w || height < render_h {
            return Err(GameplayEncodeError::ExtentMismatch {
                internal: (render_w, render_h),
                target: (width, height),
            });
        }
    }
    Ok(())
}

fn validate_window_surface_extent(
    width: u32,
    height: u32,
    limits: &wgpu::Limits,
) -> Result<(), String> {
    let max_dim = limits.max_texture_dimension_2d;
    if width > max_dim || height > max_dim {
        return Err(format!(
            "Window surface ({width},{height}) exceeds device max_texture_dimension_2d ({max_dim})"
        ));
    }
    Ok(())
}

struct RendererSharedGpu {
    max_texture_dim: u32,
    scene_buffers: SceneBuffers,
    scene_textures: SceneTextures,
    post_pipelines: PostPipelines,
    post_uniform_buffer: wgpu::Buffer,
    frame_targets: FrameTargets,
    frame_profile: Option<super::frame_profile::FrameProfile>,
}

impl GpuRenderer {
    /// Device contract for `VulkanOpenXrSession::create_session_with_guard` before the adapter is known.
    pub fn vulkan_openxr_device_descriptor() -> wgpu::DeviceDescriptor<'static> {
        wgpu::DeviceDescriptor {
            label: Some("gl-native-device"),
            required_features: ProTransportPass::required_features(),
            required_limits: ProTransportPass::aggregate_limits(),
            memory_hints: wgpu::MemoryHints::Performance,
        }
    }

    fn required_device_features(adapter: &wgpu::Adapter) -> wgpu::Features {
        ProTransportPass::required_features()
            | super::frame_profile::optional_features(adapter.features())
    }

    /// Desktop device request after the adapter is chosen (adds optional frame-profile features).
    pub fn device_descriptor(adapter: &wgpu::Adapter) -> wgpu::DeviceDescriptor<'static> {
        wgpu::DeviceDescriptor {
            label: Some("gl-native-device"),
            required_features: Self::required_device_features(adapter),
            required_limits: ProTransportPass::aggregate_limits(),
            memory_hints: wgpu::MemoryHints::Performance,
        }
    }

    fn initialize_shared_gpu_resources(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        post_blit_format: wgpu::TextureFormat,
        frame_width: u32,
        frame_height: u32,
    ) -> RendererSharedGpu {
        let max_texture_dim = device
            .limits()
            .max_texture_dimension_2d
            .min(crate::constants::MAX_SCENE_TEXTURE_DIM);
        let scene_buffers = SceneBuffers::new_with_water_capability(device, false);
        let scene_textures = SceneTextures::minimal(device, queue);
        log::info!("Creating post/blit pipelines…");
        let post_pipelines = create_post_pipelines(device, post_blit_format);
        let post_uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("post-uniforms"),
            size: crate::constants::post_abi::SIZE_BYTES as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let init_scale = Settings::default().pixel_scale.clamp(1.0, 4.0).round() as u32;
        let init_rw = (frame_width / init_scale).max(1);
        let init_rh = (frame_height / init_scale).max(1);
        let frame_targets = FrameTargets::new(
            device,
            init_rw,
            init_rh,
            &post_pipelines.post_bind_group_layout,
            &post_pipelines.tile_bind_group_layout,
            &post_pipelines.blit_bind_group_layout,
            &post_pipelines.blit_sampler,
            &post_uniform_buffer,
        );
        let frame_profile = super::frame_profile::FrameProfile::new(device, queue);
        if super::frame_profile::requested() {
            log::info!(
                "frame-profile enabled={} gpu={}",
                frame_profile.is_some(),
                frame_profile
                    .as_ref()
                    .is_some_and(|p| p.gpu_timestamps_enabled())
            );
        }
        RendererSharedGpu {
            max_texture_dim,
            scene_buffers,
            scene_textures,
            post_pipelines,
            post_uniform_buffer,
            frame_targets,
            frame_profile,
        }
    }

    fn fresh_renderer_state(
        window: Option<Arc<Window>>,
        surface: Option<wgpu::Surface<'static>>,
        device: wgpu::Device,
        queue: wgpu::Queue,
        config: wgpu::SurfaceConfiguration,
        presentation_color_format: wgpu::TextureFormat,
        backend_name: String,
        adapter_name: String,
        shared: RendererSharedGpu,
        #[cfg(target_os = "android")] presentation_device_health: PresentationDeviceHealth,
    ) -> Self {
        Self {
            window,
            surface,
            #[cfg(target_os = "android")]
            instance: None,
            #[cfg(target_os = "android")]
            presentation_adapter: None,
            #[cfg(target_os = "android")]
            presentation_device_health,
            device,
            queue,
            config,
            presentation_color_format,
            backend_name,
            adapter_name,
            scene_buffers: shared.scene_buffers,
            scene_textures: shared.scene_textures,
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
            overview_cell_runtime_trace_arm: OverviewCellRuntimeTraceArm::Production,
            progressive_cloud_session: false,
            progressive_cloud_first_presented: false,
            graph_session: std::sync::Arc::new(()),
            ray_warmup: RayWarmupState::Idle,
            max_texture_dim: shared.max_texture_dim,
            post_pipelines: shared.post_pipelines,
            post_uniform_buffer: shared.post_uniform_buffer,
            frame_targets: shared.frame_targets,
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
            frame_profile: shared.frame_profile,
            relief_generation: None,
            scene_activation: 0,
            spawn_imagery_residency: NativeEarthSpawnImageryResidencyHost::new(false),
            indexed_bmng_imagery_residency: NativeIndexedBmngImageryResidencyHost::new(false),
            spawn_terrain_mipmap_pass: None,
            #[cfg(target_os = "windows")]
            earth_descent_capture: None,
            orbit_window_present_cadence: OrbitWindowPresentCadence::default(),
        }
    }

    fn optional_glass_specular_worker(&self) -> Option<OptionalKind> {
        self.optional_job.as_ref().and_then(|(_, kind, _, _)| {
            matches!(kind, OptionalKind::Glass | OptionalKind::Specular).then_some(*kind)
        })
    }

    fn reset_orbit_window_present_cadence(&mut self, scene_activation: u64) {
        let orbit_window_scene = self.orbit_window_present_cadence.orbit_window_scene;
        self.orbit_window_present_cadence = OrbitWindowPresentCadence {
            scene_activation,
            orbit_window_scene,
            ..OrbitWindowPresentCadence::default()
        };
    }

    fn orbit_window_optional_attach_profile_active(&self) -> bool {
        self.frame_profile.is_some()
            && self.has_window_surface()
            && self.orbit_window_present_cadence.orbit_window_scene
    }

    fn maybe_log_orbit_window_optional_attach_elapsed(&mut self, kind: OptionalKind) {
        let slot = match kind {
            OptionalKind::Reflections => 0,
            OptionalKind::Glass => 1,
            OptionalKind::Specular => 2,
            _ => return,
        };
        if !self.orbit_window_optional_attach_profile_active() {
            return;
        }
        if self.orbit_window_present_cadence.window_attach_logged[slot] {
            return;
        }
        let Some(warmup_start) = self.orbit_window_present_cadence.warmup_started else {
            return;
        };
        self.orbit_window_present_cadence.window_attach_logged[slot] = true;
        let since_ms = (std::time::Instant::now() - warmup_start).as_secs_f64() * 1000.0;
        log::info!(
            "frame-profile orbit CPU present-cadence graph-attach {kind:?} window-attach-ms={since_ms:.3} since-warmup-start (not display FPS)"
        );
    }

    fn note_orbit_optional_glass_specular_worker_started(&mut self, kind: OptionalKind) {
        if self.frame_profile.is_none() {
            return;
        }
        self.orbit_window_present_cadence.gap.begin(kind);
    }

    fn note_orbit_optional_glass_specular_worker_finished(&mut self, kind: OptionalKind) {
        if self.frame_profile.is_none() {
            return;
        }
        if self.orbit_window_present_cadence.gap.tracking
            && self.orbit_window_present_cadence.gap.kind == Some(kind)
        {
            self.orbit_window_present_cadence.gap.tracking = false;
            self.orbit_window_present_cadence.gap.post_worker_tail = true;
        }
    }

    fn record_orbit_window_surface_present_cadence(
        &mut self,
        scene: &ActiveScene,
        draw_scene: bool,
        ray_ready: bool,
    ) {
        if self.frame_profile.is_none() || !self.has_window_surface() {
            return;
        }
        if scene.kind() != GameSceneKind::Orbit {
            return;
        }
        if self.orbit_window_present_cadence.scene_activation != self.scene_activation {
            self.reset_orbit_window_present_cadence(self.scene_activation);
        }
        let now = std::time::Instant::now();
        if draw_scene
            && ray_ready
            && !self.orbit_window_present_cadence.first_base_logged
        {
            self.orbit_window_present_cadence.first_base_logged = true;
            if let Some(warmup_start) = self.orbit_window_present_cadence.warmup_started {
                let since_ms = (now - warmup_start).as_secs_f64() * 1000.0;
                log::info!(
                    "frame-profile orbit CPU present-cadence first-base-present-ms={since_ms:.3} since-warmup-start (not display FPS)"
                );
            }
        }
        if let Some(kind) = self.optional_glass_specular_worker() {
            if !self.orbit_window_present_cadence.gap.tracking
                || self.orbit_window_present_cadence.gap.kind != Some(kind)
            {
                self.orbit_window_present_cadence.gap.begin(kind);
            }
        }
        let gap_active = self.orbit_window_present_cadence.gap.tracking
            || self.orbit_window_present_cadence.gap.post_worker_tail;
        if gap_active {
            if let Some(previous) = self.orbit_window_present_cadence.previous_present {
                let interval_ms = (now - previous).as_secs_f64() * 1000.0;
                self.orbit_window_present_cadence
                    .gap
                    .note_interval(interval_ms);
                if self.orbit_window_present_cadence.gap.post_worker_tail
                    && self.optional_glass_specular_worker().is_none()
                {
                    self.orbit_window_present_cadence.gap.finish_session();
                }
            }
        }
        self.orbit_window_present_cadence.previous_present = Some(now);
    }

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

        ProTransportPass::admit_renderer_contract(
            &adapter,
            Self::required_device_features(&adapter),
        )?;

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
            .request_device(&Self::device_descriptor(&adapter), None)
            .await
            .map_err(|e| format!("request_device: {e}"))?;

        let caps = surface.get_capabilities(&adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| !f.is_srgb())
            .unwrap_or(caps.formats[0]);

        let surface_usage = {
            #[cfg(target_os = "windows")]
            {
                super::earth_descent_capture::presentation_surface_usage(caps.usages)
            }
            #[cfg(not(target_os = "windows"))]
            {
                wgpu::TextureUsages::RENDER_ATTACHMENT
            }
        };
        let width = size.width.max(1);
        let height = size.height.max(1);
        validate_window_surface_extent(width, height, &device.limits())?;
        let config = wgpu::SurfaceConfiguration {
            usage: surface_usage,
            format,
            width,
            height,
            present_mode: wgpu::PresentMode::AutoVsync,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &config);

        let shared = Self::initialize_shared_gpu_resources(&device, &queue, format, config.width, config.height);
        log::info!("GPU backend: {backend_name}");
        log::info!("GPU adapter: {adapter_name}");
        log::info!("Surface {format:?} {}x{}", config.width, config.height);
        log::info!("Scene texture cap: {}px", shared.max_texture_dim);

        #[cfg(target_os = "android")]
        let presentation_device_health = PresentationDeviceHealth::install(&device);

        let ui = UiLayer::new(&window, &device, format);
        let mut renderer = Self::fresh_renderer_state(
            Some(window),
            Some(surface),
            device,
            queue,
            config,
            format,
            backend_name,
            adapter_name,
            shared,
            #[cfg(target_os = "android")]
            presentation_device_health,
        );
        #[cfg(target_os = "android")]
        {
            renderer.instance = Some(instance);
            renderer.presentation_adapter = Some(adapter);
        }
        #[cfg(target_os = "windows")]
        {
            if super::earth_descent_capture::requested() {
                if super::earth_descent_capture::capture_admitted(surface_usage) {
                    renderer.earth_descent_capture = Some(
                        super::earth_descent_capture::EarthDescentCapture::new(
                            &renderer.device,
                            format,
                            renderer.config.width,
                            renderer.config.height,
                        )?,
                    );
                } else {
                    log::warn!(
                        "Earth BMNG descent capture: surface caps usage={:?} lacks COPY_SRC; continuing without capture",
                        caps.usages
                    );
                }
            }
        }

        Ok((renderer, ui))
    }

    /// Real gameplay renderer on the OpenXR session `Device`/`Queue` (Vulkan import). Windowless
    /// external color contract only (no desktop mirror surface until separate presentation exists).
    #[cfg(all(
        feature = "openxr-vulkan",
        any(target_os = "windows", target_os = "android")
    ))]
    pub fn new_from_vulkan_openxr_session(
        session: &crate::platform::openxr_vulkan::VulkanOpenXrSession,
        external: GameplayExternalTargetContract,
    ) -> Result<(Self, Option<UiLayer>), String> {
        use crate::platform::openxr_vulkan::admission;

        validate_external_target_contract(&external)?;
        validate_external_target_against_device_limits(&external, &session.device.limits())?;
        admission::admit_openxr_gameplay_session(session)?;

        let backend_name = format!("{:?}", session.wgpu_adapter.get_info().backend);
        let adapter_name = session.wgpu_adapter.get_info().name.clone();
        if session.wgpu_adapter.get_info().backend != wgpu::Backend::Vulkan {
            return Err("OpenXR gameplay bootstrap requires Vulkan backend".into());
        }

        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format: external.format,
            width: external.width,
            height: external.height,
            present_mode: wgpu::PresentMode::AutoVsync,
            alpha_mode: wgpu::CompositeAlphaMode::Opaque,
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };

        let shared = Self::initialize_shared_gpu_resources(
            &session.device,
            &session.queue,
            external.format,
            external.width,
            external.height,
        );
        log::info!("GPU backend (OpenXR session): {backend_name}");
        log::info!("GPU adapter (OpenXR session): {adapter_name}");
        log::info!(
            "OpenXR external target {:?} {}x{} (windowless)",
            external.format,
            external.width,
            external.height,
        );
        log::info!("Scene texture cap: {}px", shared.max_texture_dim);

        let device = session.device.clone();
        let queue = session.queue.clone();
        admission::admit_renderer_session_device_queue(session, &device, &queue)
            .map_err(|message| message.to_string())?;
        let renderer = Self::fresh_renderer_state(
            None,
            None,
            device,
            queue,
            config,
            external.format,
            backend_name,
            adapter_name,
            shared,
            #[cfg(target_os = "android")]
            PresentationDeviceHealth::install(&session.device),
        );
        Ok((renderer, None))
    }

    pub fn has_window_surface(&self) -> bool {
        self.surface.is_some()
    }

    /// True when Android may drop the platform surface but keep device-local scene graphs.
    pub fn can_detach_presentation_for_suspend(&self) -> bool {
        self.surface.is_some()
            && super::ray_init::suspend_presentation_eligible(
                self.ray_warmup.is_running(),
                self.optional_job.is_some(),
                self.queued_warmup,
            )
    }

    /// Release window/surface owners before the native window is destroyed. Scene GPU stays live.
    #[cfg(target_os = "android")]
    pub fn detach_presentation_for_suspend(&mut self) -> Result<(), &'static str> {
        if self.surface.is_none() {
            return Err("no window surface to detach");
        }
        self.attest_openxr_queue_exclusive()?;
        if !super::ray_init::suspend_presentation_eligible(
            self.ray_warmup.is_running(),
            self.optional_job.is_some(),
            self.queued_warmup,
        ) {
            return Err("shader workers still active");
        }
        if let Err(error) = PresentationDeviceHealth::poll_before_presentation_transaction(
            &self.device,
            &self.presentation_device_health,
        ) {
            log::warn!("Android detach blocked: {error}");
            if self.presentation_device_health.is_lost() {
                return Err("GPU device lost");
            }
            return Err("GPU device unusable");
        }
        self.window = None;
        self.surface = None;
        log::info!("Android presentation detached; GPU device and scene graph retained");
        Ok(())
    }

    /// Bind a replacement window after suspend. Falls back to cold `GpuRenderer::new` on failure.
    #[cfg(target_os = "android")]
    pub async fn reattach_presentation(
        &mut self,
        window: Arc<Window>,
        settings: &Settings,
    ) -> Result<UiLayer, String> {
        if self.surface.is_some() {
            return Err("presentation already attached".into());
        }
        PresentationDeviceHealth::poll_before_presentation_transaction(
            &self.device,
            &self.presentation_device_health,
        )?;
        let instance = self
            .instance
            .as_ref()
            .ok_or_else(|| "missing wgpu instance for reattach".to_string())?;
        let adapter = self
            .presentation_adapter
            .as_ref()
            .ok_or_else(|| "missing presentation adapter for reattach".to_string())?;

        let surface = instance
            .create_surface(window.clone())
            .map_err(|e| format!("reattach create_surface: {e}"))?;

        let caps = surface.get_capabilities(adapter);
        let format = self.presentation_color_format;
        if !caps.formats.contains(&format) {
            return Err(format!(
                "surface rejects retained presentation format {format:?}; supported {:?}",
                caps.formats
            ));
        }

        let size = window.inner_size();
        let width = size.width.max(1);
        let height = size.height.max(1);
        validate_window_surface_extent(width, height, &self.device.limits())?;
        let alpha_mode = if caps.alpha_modes.contains(&self.config.alpha_mode) {
            self.config.alpha_mode
        } else if caps.alpha_modes.contains(&wgpu::CompositeAlphaMode::Opaque) {
            wgpu::CompositeAlphaMode::Opaque
        } else {
            return Err(format!(
                "surface has no compatible alpha mode; offered {:?}",
                caps.alpha_modes
            ));
        };
        let present_mode = if caps.present_modes.contains(&self.config.present_mode) {
            self.config.present_mode
        } else if caps.present_modes.contains(&wgpu::PresentMode::Fifo) {
            // AutoVsync is resolved by wgpu; backends advertise only concrete modes.
            wgpu::PresentMode::AutoVsync
        } else {
            return Err(format!(
                "surface has no compatible present mode; offered {:?}",
                caps.present_modes
            ));
        };

        let config = wgpu::SurfaceConfiguration {
            usage: self.config.usage,
            format,
            width: size.width.max(1),
            height: size.height.max(1),
            present_mode,
            alpha_mode,
            view_formats: self.config.view_formats.clone(),
            desired_maximum_frame_latency: self.config.desired_maximum_frame_latency,
        };

        let device = &self.device;
        let health = &self.presentation_device_health;
        PresentationDeviceHealth::configure_presentation_surface(device, health, || {
            surface.configure(device, &config);
        })?;

        self.config = config;
        self.window = Some(window.clone());
        self.surface = Some(surface);
        self.ensure_render_size(settings);
        let (rw, rh) = self.render_size(settings);
        self.frame_state.render_width = rw as f32;
        self.frame_state.render_height = rh as f32;

        let ui = UiLayer::new(&window, &self.device, format);
        log::info!(
            "Android presentation reattached {:?} {}x{} (adapter {})",
            format,
            self.config.width,
            self.config.height,
            self.adapter_name,
        );
        Ok(ui)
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
            && self.cached_relief_base.as_ref().is_some_and(|(arm, _)| {
                *arm == self.overview_cell_runtime_trace_arm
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
            self.graph_session.clone(),
        );
    }

    fn record_progressive_cloud_failure_once(&mut self, error: String) {
        if !self
            .optional_failures
            .iter()
            .any(|(kind, _)| *kind == OptionalKind::ProgressiveCloudCanonical)
        {
            self.optional_failures
                .push((OptionalKind::ProgressiveCloudCanonical, error));
        }
    }

    pub fn poll_ray_warmup(&mut self) -> bool {
        let mut became_ready = false;
        let warmup_started = if self.frame_profile.is_some() {
            self.ray_warmup_started_at()
        } else {
            None
        };
        let warmup_job = self.ray_warmup.running_job();
        let session = self.graph_session.clone();
        if let Some(result) = poll_ray_warmup(&mut self.ray_warmup) {
            let accepted = warmup_job.as_ref().is_some_and(|job| {
                job.request == self.requested_warmup
                    && std::sync::Arc::ptr_eq(&job.session, &session)
            });
            if !accepted {
                log::warn!(
                    "Ignored stale ray warmup completion profile={}",
                    warmup_job
                        .map(|j| j.request.profile.id())
                        .unwrap_or("unknown")
                );
            } else {
            match result {
                Ok(ready) => {
                    if let Some(started) = warmup_started {
                        self.reset_orbit_window_present_cadence(self.scene_activation);
                        self.orbit_window_present_cadence.warmup_started = Some(started);
                    }
                    self.scene_textures = ready.scene_textures;
                    self.frame_state.terrain_tile =
                        ready.earth_spawn_terrain_tile.unwrap_or([0.0; 4]);
                    let mut graph = ready.graph;
                    graph.bind_graph_session(&self.graph_session);
                    self.graph = Some(graph);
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
                Err(error) => {
                    log::error!("ray-warmup failed: {error}");
                }
            }
            }
        }
        let optional_result =
            self.optional_job
                .as_ref()
                .and_then(|(_, _, rx, _)| match rx.try_recv() {
                    Ok(result) => Some(result),
                    Err(mpsc::TryRecvError::Empty) => None,
                    Err(mpsc::TryRecvError::Disconnected) => {
                        Some(Err("Optional shader worker disconnected".into()))
                    }
                });
        if let Some(result) = optional_result {
            let (request, kind, _, job_session) = self.optional_job.take().unwrap();
            let glass_specular_finished =
                matches!(kind, OptionalKind::Glass | OptionalKind::Specular);
            let session = self.graph_session.clone();
            let accepted = request == self.requested_warmup
                && std::sync::Arc::ptr_eq(&job_session, &session)
                && self
                    .graph
                    .as_ref()
                    .is_some_and(|graph| graph.graph_session_matches(&session));
            if !accepted {
                log::warn!(
                    "Ignored stale optional completion: {kind:?} profile={}",
                    request.profile.id()
                );
            } else {
                match result {
                    Ok(passes) => {
                        if let Some(graph) = &mut self.graph {
                            let revision_before = graph.revision();
                            let published = graph.attach(passes);
                            if kind == OptionalKind::ProgressiveCloudCanonical && !published {
                                self.record_progressive_cloud_failure_once(
                                    "Progressive cloud canonical attach rejected".into(),
                                );
                            } else if graph.revision() > revision_before {
                                if kind == OptionalKind::ProgressiveCloudCanonical {
                                    log::info!(
                                        "Shared Pro progressive cloud canonical ready profile={}",
                                        request.profile.id()
                                    );
                                } else {
                                    log::info!(
                                        "Shared Pro optional ready: {kind:?} profile={}",
                                        request.profile.id()
                                    );
                                }
                                self.graph_targets = None;
                                self.post_camera_valid = false;
                                self.frame_targets.first_pass = true;
                                self.maybe_log_orbit_window_optional_attach_elapsed(kind);
                            }
                        }
                    }
                    Err(error) => {
                        log::error!("Optional {kind:?}: {error}");
                        if kind == OptionalKind::ProgressiveCloudCanonical {
                            self.record_progressive_cloud_failure_once(error);
                        } else {
                            self.optional_failures.push((kind, error));
                        }
                    }
                }
            }
            if accepted && glass_specular_finished {
                self.note_orbit_optional_glass_specular_worker_finished(kind);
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

    /// Windows orbit-reentry wait-cloud QA: canonical Direct+Atmosphere attached on the live
    /// graph session, optional publish finished, and this frame's targets match graph owner.
    pub fn witness_orbit_reentry_canonical_cloud_present(&self) -> bool {
        if !ShaderProfile::native_progressive_cloud_first_present_for_window_presentation() {
            return false;
        }
        if self
            .optional_job
            .as_ref()
            .is_some_and(|(_, kind, _, job_session)| {
                *kind == OptionalKind::ProgressiveCloudCanonical
                    && std::sync::Arc::ptr_eq(job_session, &self.graph_session)
            })
        {
            return false;
        }
        if self.optional_failures.iter().any(|(kind, _)| {
            *kind == OptionalKind::ProgressiveCloudCanonical
        }) {
            return false;
        }
        let Some(graph) = &self.graph else {
            return false;
        };
        if !graph.graph_session_matches(&self.graph_session) {
            return false;
        }
        if graph.needs_progressive_cloud_canonical() {
            return false;
        }
        if !graph.has(OptionalKind::ProgressiveCloudCanonical) {
            return false;
        }
        let Some(targets) = &self.graph_targets else {
            return false;
        };
        graph.active_owner_matches_targets(targets)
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

    fn progressive_cloud_window_presentation_active(&self) -> bool {
        self.progressive_cloud_session
            && self.has_window_surface()
            && ShaderProfile::native_progressive_cloud_first_present_for_window_presentation()
    }

    fn schedule_progressive_cloud_canonical(&mut self) {
        if !self.progressive_cloud_window_presentation_active()
            || !self.progressive_cloud_first_presented
        {
            return;
        }
        if self.ray_warmup.is_running() || self.optional_job.is_some() {
            return;
        }
        let Some(graph) = &self.graph else {
            return;
        };
        if !graph.needs_progressive_cloud_canonical() {
            return;
        }
        if self
            .optional_failures
            .iter()
            .any(|(kind, _)| *kind == OptionalKind::ProgressiveCloudCanonical)
        {
            return;
        }
        let profile = graph.profile;
        let request = self.requested_warmup;
        if request.profile != ShaderProfile::WorldDryRelief
            || !ShaderProfile::native_progressive_cloud_first_present_for_window_presentation()
        {
            return;
        }
        if let Err(error) = ProFrameGraph::queue_progressive_cloud_canonical(&self.progress) {
            self.record_progressive_cloud_failure_once(error);
            return;
        }
        let progress = self.progress.clone();
        let device = self.device.clone();
        let job_session = self.graph_session.clone();
        let (tx, rx) = mpsc::channel();
        let kind = OptionalKind::ProgressiveCloudCanonical;
        log::debug!(
            "Shared Pro progressive cloud canonical after present profile={}",
            profile.id()
        );
        match std::thread::Builder::new()
            .name("pro-optional-warmup".into())
            .spawn(move || {
                let result = pollster::block_on(OptionalPasses::compile(
                    &device,
                    profile,
                    kind,
                    &progress,
                ));
                let _ = tx.send(result);
            }) {
            Ok(_) => self.optional_job = Some((request, kind, rx, job_session)),
            Err(e) => self.record_progressive_cloud_failure_once(format!("Shader worker: {e}")),
        }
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
                let revision_before = graph.revision();
                graph.attach(passes);
                if graph.revision() > revision_before {
                    self.maybe_log_orbit_window_optional_attach_elapsed(kind);
                }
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
            Ok(_) => {
                self.optional_job = Some((request, kind, rx, self.graph_session.clone()));
                if matches!(kind, OptionalKind::Glass | OptionalKind::Specular) {
                    self.note_orbit_optional_glass_specular_worker_started(kind);
                }
            }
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

    /// Presentation stereo path rejects motion blur, DOF, and lens optics (see `validate_presentation_encode`).
    pub fn admit_presentation_settings(settings: &crate::settings::Settings) -> Result<(), &'static str> {
        if settings.motion_blur > 0.0001 {
            return Err("Presentation encode: motion blur is gated");
        }
        if settings.dof_mode > 0.5 {
            return Err("Presentation encode: DOF optional pass is gated");
        }
        if settings.enable_lens_ghosts || settings.enable_lens_streak {
            return Err("Presentation encode: lens optics are gated");
        }
        Ok(())
    }

    /// Fail closed before an OpenXR stereo transaction if background workers may touch the session queue.
    pub fn attest_openxr_queue_exclusive(&self) -> Result<(), &'static str> {
        if self.ray_warmup.is_running() {
            return Err("ray warmup thread still running");
        }
        if self.optional_job.is_some() {
            return Err("optional shader worker in flight");
        }
        if self.queued_warmup {
            return Err("queued warmup pending");
        }
        Ok(())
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
        let planet_relief_qa = ShaderProfile::planet_global_relief_qa_enabled()
            || matches!(scene, ActiveScene::Planet(p) if p.prepared_global_relief().is_some());
        let (profile, relief) = resolve_warmup_profile_and_relief(
            scene,
            scene_gpu_base.line_light_count,
            planet_relief_qa,
        )?;
        let spawn_imagery_env = ShaderProfile::native_earth_satellite_imagery_enabled();
        let indexed_admission = ShaderProfile::native_indexed_bmng_imagery_admission();
        let indexed_imagery_env = match indexed_admission {
            crate::gfx::shader_profile::NativeIndexedBmngImageryAdmission::EnvOn => true,
            crate::gfx::shader_profile::NativeIndexedBmngImageryAdmission::ForcedOff => false,
            crate::gfx::shader_profile::NativeIndexedBmngImageryAdmission::DeferInstalledPack => {
                matches!(
                    scene.kind(),
                    crate::scene::GameSceneKind::Planet | crate::scene::GameSceneKind::Orbit
                ) && self
                    .indexed_bmng_imagery_residency
                    .admit_installed_pack_from_resource_root(&project_root())
            }
        };
        if spawn_imagery_env && indexed_imagery_env {
            log::info!(
                "Both AIR_NATIVE_EARTH_SATELLITE_IMAGERY and indexed BMNG residency enabled; indexed BMNG takes precedence"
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
        let relief_packet = relief.as_deref();
        let overview_trace_selection = resolve_overview_cell_runtime_trace_selection(
            planet_relief_qa,
            on_planet,
            relief_packet,
        );
        log_overview_cell_runtime_trace_arm(
            overview_trace_selection,
            planet_relief_qa,
            on_planet,
            relief_packet,
        );
        let trace_arm = overview_trace_selection.arm();
        let progressive_cloud_session = profile == ShaderProfile::WorldDryRelief
            && self.has_window_surface()
            && ShaderProfile::native_progressive_cloud_first_present_for_window_presentation();
        self.progressive_cloud_session = progressive_cloud_session;
        self.progressive_cloud_first_presented = false;
        let request = WarmupRequest {
            profile,
            actors,
            earth_spawn_imagery: satellite_imagery_opt_in,
            overview_cell: overview_trace_selection.overview_cell,
            progressive_cloud_boot: progressive_cloud_session,
        };
        let staged_planet_relief = prepare_planet_relief_frame_transaction(
            &self.device,
            scene,
            self.scene_activation,
            relief.as_ref(),
            planet_relief_qa,
        )?;
        let warmup_request_changed = request != self.requested_warmup;
        let trace_arm_changed = trace_arm != self.overview_cell_runtime_trace_arm;
        let replacement_buffers = if warmup_request_changed || trace_arm_changed {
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
        if warmup_request_changed || trace_arm_changed {
            self.graph_session = std::sync::Arc::new(());
            let previous_trace_arm = self.overview_cell_runtime_trace_arm;
            self.requested_warmup = request;
            self.overview_cell_runtime_trace_arm = trace_arm;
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
                self.cached_relief_base = Some((previous_trace_arm, graph));
            }
            self.graph_targets = None;
            self.optional_failures.clear();
            self.progress = ShaderProgress::default();
            self.reset_orbit_window_present_cadence(self.scene_activation);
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
        self.orbit_window_present_cadence.orbit_window_scene =
            scene_kind == GameSceneKind::Orbit;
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

    /// Frame-boundary ETOPO local patch: stage GPU, accept Jolt, then swap live terrain.
    #[cfg(feature = "native-jolt")]
    pub fn replace_earth_site_contact_terrain(
        &mut self,
        packet: &[f32],
        accept_contact: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        self.scene_buffers.replace_contact_terrain_after(
            &self.device,
            &self.queue,
            packet,
            accept_contact,
        )?;
        self.post_camera_valid = false;
        self.frame_targets.first_pass = true;
        self.note_camera_moved();
        Ok(())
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
        if let Err(error) = validate_window_surface_extent(width, height, &self.device.limits()) {
            log::error!("resize: {error}");
            return;
        }
        self.config.width = width;
        self.config.height = height;
        if let Some(surface) = self.surface.as_ref() {
            surface.configure(&self.device, &self.config);
        } else {
            log::error!("resize: no window surface (OpenXR windowless renderer)");
        }
        self.ensure_render_size(settings);
        let (rw, rh) = self.render_size(settings);
        self.frame_state.render_width = rw as f32;
        self.frame_state.render_height = rh as f32;
        #[cfg(target_os = "windows")]
        if let Some(capture) = self.earth_descent_capture.as_mut() {
            capture.resize(&self.device, width.max(1), height.max(1));
        }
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
        let descent_capture_serial = {
            #[cfg(target_os = "windows")]
            {
                self.earth_descent_capture
                    .as_mut()
                    .map(|capture| capture.begin_present_frame(&self.device))
            }
            #[cfg(not(target_os = "windows"))]
            {
                None::<u64>
            }
        };
        let previous_bmng_bounds = self.frame_state.terrain_tile;
        let prepared_at = std::time::Instant::now();
        let prepared = self
            .prepare_gameplay_frame(
                time,
                GameplayViewCamera::Window(camera),
                scene,
                settings,
                draw_scene,
                GameplayTemporalPolicy::Window,
                gameplay,
                rocket,
                false,
            )
            .map_err(|error| {
                log::error!("Gameplay prepare: {error}");
                wgpu::SurfaceError::Other
            })?;
        let (render_w, render_h) = (prepared.render_w, prepared.render_h);
        let ray_ready = self.is_ray_ready();
        let pending_stochastic_tick =
            self.begin_gameplay_submission_stochastic_sample_tick(draw_scene, ray_ready);
        #[cfg(target_os = "windows")]
        if let Some(capture) = self.earth_descent_capture.as_mut() {
            let planet_draw = draw_scene
                && ray_ready
                && scene.kind() == GameSceneKind::Planet;
            capture.note_ray_ready_drawn_frame(planet_draw);
        }
        let profile_slot = prepared.profile_slot;
        let character_at = std::time::Instant::now();
        let surface = self
            .surface
            .as_ref()
            .ok_or(wgpu::SurfaceError::Lost)?;
        let output = surface.get_current_texture()?;
        let acquired_at = std::time::Instant::now();
        let canvas_view = output
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });
        self.encode_gameplay_into_encoder(
            &mut encoder,
            &prepared,
            &GameplayColorTarget {
                color: &canvas_view,
                width: self.config.width,
                height: self.config.height,
                format: None,
            },
            scene,
            settings,
            draw_scene,
            GameplayTemporalPolicy::Window,
            descent_capture_serial,
        )
        .map_err(|error| {
            log::error!("Pro frame admission: {error}");
            wgpu::SurfaceError::Other
        })?;
        if profile_slot.is_some() {
            self.frame_profile.as_ref().unwrap().stamp(&mut encoder, 10);
        }
        ui.render(
            self.window.as_deref().expect("ui render requires window"),
            &self.device,
            &self.queue,
            &mut encoder,
            &canvas_view,
            self.config.width,
            self.config.height,
            build_ui,
        );

        #[cfg(target_os = "windows")]
        let descent_copied = self
            .earth_descent_capture
            .as_mut()
            .map(|capture| {
                capture.encode_swapchain_copy(&mut encoder, &output.texture, &self.device)
            })
            .unwrap_or(false);

        if let Some(slot) = profile_slot {
            let p = self.frame_profile.as_ref().unwrap();
            p.stamp(&mut encoder, 11);
            p.resolve(&mut encoder, slot);
        }
        let encoded_at = std::time::Instant::now();
        self.queue.submit(Some(encoder.finish()));
        self.commit_gameplay_submission_stochastic_sample_tick(pending_stochastic_tick);
        #[cfg(target_os = "windows")]
        if let (Some(capture), Some(serial)) = (
            self.earth_descent_capture.as_mut(),
            descent_capture_serial,
        ) {
            capture.submitted_frame(&self.device, descent_copied, serial);
        }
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
        self.commit_gameplay_frame_state(&prepared, draw_scene);
        output.present();
        self.record_orbit_window_surface_present_cadence(scene, draw_scene, ray_ready);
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
                if let Some(breakdown) = prepared.prepare_cpu_ms {
                    p.prepare_cpu(&profile_label, breakdown);
                }
                if let Some(breakdown) = prepared.character_cpu_ms {
                    p.character_cpu(&profile_label, breakdown);
                }
            }
        }

        let _ = hud_label;
        if let Some(window) = self.window.as_ref() {
            window.set_title(&format!(
                "gl — native | {} | {} | {}",
                self.backend_name,
                self.adapter_name,
                scene.kind().label()
            ));
        }

        // Present the usable base graph before letting an optional compiler
        // worker contend with the render path for the same device.
        if draw_scene && ray_ready {
            if self.progressive_cloud_window_presentation_active()
                && !self.progressive_cloud_first_presented
            {
                self.progressive_cloud_first_presented = true;
            }
            self.schedule_progressive_cloud_canonical();
            self.schedule_optional();
        } else if let Some(p) = &mut self.frame_profile {
            p.idle_present();
        }

        Ok(())
    }

    /// Real gameplay encoder for a caller-owned color view and presentation eye camera.
    pub fn encode_gameplay_into_color_target(
        &mut self,
        time: f32,
        eye: &crate::presentation::CameraView,
        render_origin_world: crate::math::Vec3,
        target: GameplayColorTarget<'_>,
        scene: &ActiveScene,
        settings: &Settings,
        gameplay: Option<&crate::player::gameplay::GameSnapshot>,
        rocket: Option<&crate::scene::rocket_authoring::RocketFrame>,
    ) -> Result<GameplayEncodeOutput, GameplayEncodeError> {
        if !self.is_ray_ready() {
            return Err(GameplayEncodeError::NotReady);
        }
        validate_presentation_encode(&self.frame_state)
            .map_err(GameplayEncodeError::Encode)?;
        if let Some(expected) = target.format {
            if expected != self.presentation_color_format {
                return Err(GameplayEncodeError::FormatMismatch {
                    expected: self.presentation_color_format,
                    actual: expected,
                });
            }
        }
        let (render_w, render_h) = self.render_size(settings);
        if target.width < render_w || target.height < render_h {
            return Err(GameplayEncodeError::ExtentMismatch {
                internal: (render_w, render_h),
                target: (target.width, target.height),
            });
        }
        let prepared = self
            .prepare_gameplay_frame(
                time,
                GameplayViewCamera::Presentation(eye, render_origin_world),
                scene,
                settings,
                true,
                GameplayTemporalPolicy::IsolatedEye,
                gameplay,
                rocket,
                false,
            )
            .map_err(|message| GameplayEncodeError::Encode(message))?;
        let pending_stochastic_tick =
            self.begin_gameplay_submission_stochastic_sample_tick(true, true);
        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });
        self.encode_gameplay_into_encoder(
            &mut encoder,
            &prepared,
            &target,
            scene,
            settings,
            true,
            GameplayTemporalPolicy::IsolatedEye,
            None,
        )
        .map_err(GameplayEncodeError::Encode)?;
        let profile_slot = prepared.profile_slot;
        if profile_slot.is_some() {
            self.frame_profile.as_ref().unwrap().stamp(&mut encoder, 10);
        }
        if let Some(slot) = profile_slot {
            let p = self.frame_profile.as_ref().unwrap();
            p.stamp(&mut encoder, 11);
            p.resolve(&mut encoder, slot);
        }
        let submission_index = self.queue.submit(Some(encoder.finish()));
        self.commit_gameplay_submission_stochastic_sample_tick(pending_stochastic_tick);
        self.commit_gameplay_frame_state(&prepared, true);
        Ok(GameplayEncodeOutput { submission_index })
    }

    /// Host-owned OpenXR stereo display interval: locate, acquire/wait/import, ordered per-eye Pro
    /// encode/submit, queue wait, runtime release, projection `xrEndFrame`. Caller must already own a running session.
    ///
    /// # Safety
    ///
    /// Caller must hold exclusive use of this renderer's `device` and `queue` (the OpenXR session
    /// Vulkan queue imported into wgpu) for the whole call. Do not interleave `queue.submit`,
    /// `device.poll`, ray/optional warmup workers, imagery residency uploads, or raw `VkQueue`
    /// submits on the same `VkDevice` until this returns. The renderer must be the one created via
    /// `new_from_vulkan_openxr_session` for that session (no second wgpu device on a cloned queue).
    #[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
    pub unsafe fn submit_openxr_stereo_gameplay_frame(
        &mut self,
        host: OpenXrStereoGameplayHost<'_>,
        time: f32,
        scene: &ActiveScene,
        settings: &Settings,
        prepare_snapshot: Option<
            &mut dyn FnMut(
                OpenXrStereoGameplayPrepare<'_>,
            ) -> Result<OpenXrStereoGameplayPrepareResult, String>,
        >,
        rocket: Option<&crate::scene::rocket_authoring::RocketFrame>,
        acquire_timeout: openxr::Duration,
    ) -> Result<OpenXrStereoGameplayOutcome, OpenXrStereoGameplayError> {
        use crate::platform::openxr_frame::{
            begin_frame, stereo_projection_layer, stereo_projection_views, StereoEyeSubImage,
            TimingGate,
        };
        use crate::platform::openxr_swapchain::{AcquireReadyPairError, StereoEye};
        use openxr as xr;

        let OpenXrStereoGameplayHost {
            frame_waiter,
            frame_stream,
            blend_mode,
            session,
            reference_space,
            bridge,
            world_from_local,
            render_origin,
        } = host;

        let mut gate = TimingGate::default();
        let frame = begin_frame(frame_waiter, frame_stream, blend_mode)
            .map_err(OpenXrStereoGameplayError::OpenXr)?;

        let located = match frame.try_locate_stereo(session, reference_space, &mut gate) {
            None => {
                frame
                    .finish_skip()
                    .map_err(OpenXrStereoGameplayError::OpenXr)?;
                return Ok(OpenXrStereoGameplayOutcome::Skipped);
            }
            Some(Err(reason)) => {
                frame
                    .finish_skip()
                    .map_err(OpenXrStereoGameplayError::OpenXr)?;
                return Err(OpenXrStereoGameplayError::Presentation(reason));
            }
            Some(Ok(located)) => located,
        };

        let cameras = located
            .cameras(world_from_local, render_origin)
            .map_err(|reason| OpenXrStereoGameplayError::Presentation(reason))?;
        let render_origin_world = crate::math::Vec3::new(
            render_origin[0],
            render_origin[1],
            render_origin[2],
        );

        let (gameplay, eye_world_translation, suppress_local_character) = match prepare_snapshot {
            None => (None, [0.0; 3], false),
            Some(prepare) => match prepare(OpenXrStereoGameplayPrepare { cameras: &cameras }) {
                Ok(result) => match admit_openxr_eye_world_translation(result.eye_world_translation) {
                    Ok(translation) => (
                        Some(result.snapshot),
                        translation,
                        result.suppress_local_character,
                    ),
                    Err(reason) => {
                        frame
                            .finish_skip()
                            .map_err(OpenXrStereoGameplayError::OpenXr)?;
                        return Err(OpenXrStereoGameplayError::Presentation(reason));
                    }
                },
                Err(message) => {
                    frame
                        .finish_skip()
                        .map_err(OpenXrStereoGameplayError::OpenXr)?;
                    return Err(OpenXrStereoGameplayError::Gameplay(message));
                }
            },
        };
        let gameplay = gameplay.as_ref();
        let render_origin_encode =
            render_origin_with_eye_translation(render_origin_world, eye_world_translation);

        let imported = match bridge.try_acquire_ready_pair(acquire_timeout) {
            Ok(Ok(ready)) => match unsafe {
                ready.import_into_attachments(&self.device, &self.queue)
            } {
                Ok(pair) => pair,
                Err(crate::platform::openxr_swapchain::ImportFailure::BridgePoisoned) => {
                    return Err(OpenXrStereoGameplayError::BridgePoisoned);
                }
                Err(crate::platform::openxr_swapchain::ImportFailure::Recovered(e)) => {
                    return Err(OpenXrStereoGameplayError::Bridge(e));
                }
            },
            Ok(Err(_timeout)) => {
                frame
                    .finish_skip()
                    .map_err(OpenXrStereoGameplayError::OpenXr)?;
                return Ok(OpenXrStereoGameplayOutcome::ImageWaitTimeout);
            }
            Err(AcquireReadyPairError::PartialReady(partial)) => {
                let _ = partial.abort();
                frame
                    .finish_skip()
                    .map_err(OpenXrStereoGameplayError::OpenXr)?;
                return Ok(OpenXrStereoGameplayOutcome::ImageWaitTimeout);
            }
            Err(AcquireReadyPairError::Fatal(e)) => {
                return Err(OpenXrStereoGameplayError::Bridge(e));
            }
        };

        let presentation_format = self.presentation_color_format;
        let (left_w, left_h) = bridge.eye_extent(StereoEye::Left);
        let (right_w, right_h) = bridge.eye_extent(StereoEye::Right);

        let submission_index = match self.encode_openxr_stereo_into_imported(
            time,
            &cameras,
            render_origin_encode,
            &imported,
            presentation_format,
            (left_w, left_h),
            (right_w, right_h),
            scene,
            settings,
            gameplay,
            rocket,
            suppress_local_character,
        ) {
            Ok(submission_index) => submission_index,
            Err(error) => {
                unsafe {
                    let _ = bridge.release_stereo(imported);
                }
                frame
                    .finish_skip()
                    .map_err(OpenXrStereoGameplayError::OpenXr)?;
                return Err(OpenXrStereoGameplayError::Encode(error));
            }
        };

        self.device
            .poll(wgpu::Maintain::WaitForSubmissionIndex(submission_index));

        unsafe {
            bridge
                .release_stereo(imported)
                .map_err(OpenXrStereoGameplayError::Bridge)?;
        }

        bridge
            .with_projection_swapchains(|left_chain, right_chain| {
                let views = stereo_projection_views(
                    &located,
                    [
                        StereoEyeSubImage {
                            swapchain: left_chain,
                            width: left_w,
                            height: left_h,
                        },
                        StereoEyeSubImage {
                            swapchain: right_chain,
                            width: right_w,
                            height: right_h,
                        },
                    ],
                )
                .map_err(OpenXrStereoGameplayError::Presentation)?;
                let layer = stereo_projection_layer(reference_space, &views);
                let base: &xr::CompositionLayerBase<'_, xr::Vulkan> = &layer;
                frame.finish(&[base]).map_err(OpenXrStereoGameplayError::OpenXr)
            })
            .map_err(OpenXrStereoGameplayError::Bridge)??;

        Ok(OpenXrStereoGameplayOutcome::Presented)
    }

    #[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
    fn encode_openxr_stereo_into_imported(
        &mut self,
        time: f32,
        cameras: &[crate::presentation::CameraView; 2],
        render_origin_world: crate::math::Vec3,
        imported: &crate::platform::openxr_swapchain::StereoImportedPair,
        format: wgpu::TextureFormat,
        left_extent: (u32, u32),
        right_extent: (u32, u32),
        scene: &ActiveScene,
        settings: &Settings,
        gameplay: Option<&crate::player::gameplay::GameSnapshot>,
        rocket: Option<&crate::scene::rocket_authoring::RocketFrame>,
        suppress_local_character: bool,
    ) -> Result<wgpu::SubmissionIndex, GameplayEncodeError> {
        if !self.is_ray_ready() {
            return Err(GameplayEncodeError::NotReady);
        }
        validate_presentation_encode(&self.frame_state).map_err(GameplayEncodeError::Encode)?;

        if format != self.presentation_color_format {
            return Err(GameplayEncodeError::FormatMismatch {
                expected: self.presentation_color_format,
                actual: format,
            });
        }
        let (render_w, render_h) = self.render_size(settings);
        validate_openxr_stereo_target_extents(
            (render_w, render_h),
            left_extent,
            right_extent,
        )?;

        let pending_stochastic_tick =
            self.begin_gameplay_submission_stochastic_sample_tick(true, true);

        let targets: [(&wgpu::TextureView, (u32, u32)); 2] = [
            (&imported.left, left_extent),
            (&imported.right, right_extent),
        ];
        let labels = ["xr-stereo-left", "xr-stereo-right"];
        let mut last_prepared = None;
        let mut last_submission = None;
        let mut first_submission = None;

        for (eye, &(view, (width, height))) in targets.iter().enumerate() {
            let prepared = match self.prepare_gameplay_frame(
                time,
                GameplayViewCamera::Presentation(&cameras[eye], render_origin_world),
                scene,
                settings,
                true,
                GameplayTemporalPolicy::IsolatedEye,
                gameplay,
                rocket,
                suppress_local_character,
            ) {
                Ok(prepared) => prepared,
                Err(message) => {
                    Self::fence_openxr_stereo_prior_submission(&self.device, first_submission);
                    return Err(GameplayEncodeError::Encode(message));
                }
            };
            let mut encoder = self
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some(labels[eye]),
                });
            if let Err(message) = self.encode_gameplay_into_encoder(
                &mut encoder,
                &prepared,
                &GameplayColorTarget {
                    color: view,
                    width,
                    height,
                    format: Some(format),
                },
                scene,
                settings,
                true,
                GameplayTemporalPolicy::IsolatedEye,
                None,
            ) {
                Self::fence_openxr_stereo_prior_submission(&self.device, first_submission);
                return Err(GameplayEncodeError::Encode(message));
            }
            let finalize_profile = eye == targets.len() - 1;
            if finalize_profile {
                if let Some(slot) = prepared.profile_slot {
                    let p = self.frame_profile.as_ref().unwrap();
                    p.stamp(&mut encoder, 10);
                    p.stamp(&mut encoder, 11);
                    p.resolve(&mut encoder, slot);
                }
            }
            let submission_index = self.queue.submit(Some(encoder.finish()));
            if eye == 0 {
                first_submission = Some(submission_index);
            } else {
                last_submission = Some(submission_index);
            }
            last_prepared = Some(prepared);
        }

        let submission_index = last_submission
            .expect("stereo encode always submits left and right eyes");
        self.commit_gameplay_submission_stochastic_sample_tick(pending_stochastic_tick);
        if let Some(prepared) = last_prepared {
            self.commit_gameplay_frame_state(&prepared, true);
        }
        Ok(submission_index)
    }

    #[cfg(all(
        feature = "openxr-vulkan",
        any(target_os = "windows", target_os = "android")
    ))]
    fn fence_openxr_stereo_prior_submission(
        device: &wgpu::Device,
        prior: Option<wgpu::SubmissionIndex>,
    ) {
        if let Some(index) = prior {
            device.poll(wgpu::Maintain::WaitForSubmissionIndex(index));
        }
    }

    fn camera_for_presentation(
        view: &crate::presentation::CameraView,
        render_origin: crate::math::Vec3,
        scene: &ActiveScene,
    ) -> Camera {
        use crate::camera::CameraMode;
        use crate::math::Vec3;
        let pos = render_origin.add(Vec3::new(
            view.position[0],
            view.position[1],
            view.position[2],
        ));
        let up = Vec3::body_up(pos, scene.body_center_world());
        let (east, north) = Vec3::tangent_basis(up);
        let forward = Vec3::new(view.forward[0], view.forward[1], view.forward[2]).normalize();
        let yaw = forward.dot(east).atan2(forward.dot(north)).to_degrees();
        let pitch = forward.dot(up).clamp(-1., 1.).asin().to_degrees();
        Camera {
            pos,
            yaw,
            pitch,
            // Synthetic window camera only: eye roll lives in CameraView basis / actor VP pack.
            roll: 0.0,
            mode: CameraMode::Free,
            move_speed: 0.0,
        }
    }

    fn prepare_gameplay_frame(
        &mut self,
        time: f32,
        camera: GameplayViewCamera<'_>,
        scene: &ActiveScene,
        settings: &Settings,
        draw_scene: bool,
        temporal: GameplayTemporalPolicy,
        gameplay: Option<&crate::player::gameplay::GameSnapshot>,
        rocket: Option<&crate::scene::rocket_authoring::RocketFrame>,
        suppress_local_character: bool,
    ) -> Result<GameplayFramePrepared, String> {
        let mut prepare_clock = (super::frame_profile::android_prepare_breakdown_active()
            && self.frame_profile.is_some())
        .then(super::frame_profile::PrepareBreakdownClock::start);
        self.apply_settings(scene, settings);
        let (render_w, render_h) = self.render_size(settings);
        let anchor = scene.render_origin();
        let mut owned_camera = None;
        let (presentation_view, eye_projection) = match &camera {
            GameplayViewCamera::Presentation(view, _) => (Some(*view), Some(view.projection)),
            GameplayViewCamera::Window(_) => (None, None),
        };
        let (camera_pos, basis, cam_local, render_origin, camera_ref) = match camera {
            GameplayViewCamera::Window(camera) => {
                let basis = camera.basis_for_scene(scene);
                (
                    camera.pos,
                    basis,
                    [0.0_f32, 0.0, 0.0],
                    camera.pos.as_f32(),
                    camera,
                )
            }
            GameplayViewCamera::Presentation(view, render_origin_world) => {
                owned_camera = Some(Self::camera_for_presentation(
                    view,
                    render_origin_world,
                    scene,
                ));
                let camera = owned_camera.as_ref().unwrap();
                let basis = crate::math::CameraBasis {
                    forward: crate::math::Vec3::new(
                        view.forward[0],
                        view.forward[1],
                        view.forward[2],
                    )
                    .normalize(),
                    right: crate::math::Vec3::new(view.right[0], view.right[1], view.right[2])
                        .normalize(),
                    up: crate::math::Vec3::new(view.up[0], view.up[1], view.up[2]).normalize(),
                };
                let world_pos = render_origin_world.add(crate::math::Vec3::new(
                    view.position[0],
                    view.position[1],
                    view.position[2],
                ));
                (
                    world_pos,
                    basis,
                    [0.0_f32, 0.0, 0.0],
                    world_pos.as_f32(),
                    camera,
                )
            }
        };
        let shift = anchor.sub(camera_pos).as_f32();
        let mut scene_gpu = self.scene_gpu_base.shifted_by(shift);
        if let Some(gameplay) = gameplay {
            if gameplay.spheres.len() != scene_gpu.sphere_count as usize
                || gameplay.previous_spheres.len() != gameplay.spheres.len()
            {
                return Err("Gameplay/render sphere topology mismatch".into());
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
        if let Some(clock) = prepare_clock.as_mut() {
            clock.mark();
        }
        if draw_scene {
            self.scene_buffers.upload(&self.queue, &scene_gpu);
        }
        if let Some(clock) = prepare_clock.as_mut() {
            clock.mark();
        }
        let ray_ready = self.is_ray_ready();
        let cam_roll = if presentation_view.is_some() {
            0.0
        } else {
            camera_ref.roll as f32
        };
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
            cam_yaw: camera_ref.yaw as f32,
            cam_pitch: camera_ref.pitch as f32,
            cam_roll,
            body_center: scene.body_center_at(camera_pos),
            camera_height: camera_ref.height_above_surface(scene),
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
        let update_shared_temporal = temporal == GameplayTemporalPolicy::Window;
        let reset_motion = !self.post_camera_valid
            || temporal == GameplayTemporalPolicy::IsolatedEye;
        let prev_cam = if update_shared_temporal && self.post_camera_valid {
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
        if update_shared_temporal {
            self.frame_state.previous_camera = if self.post_camera_valid {
                Some(prev_cam.clone())
            } else {
                None
            };
        } else {
            self.frame_state.previous_camera = None;
        };
        if self.character.is_none() || suppress_local_character {
            self.frame_state.character_bvh_nodes = 0;
            self.frame_state.character_tri_count = 0.;
        }
        if let Some(clock) = prepare_clock.as_mut() {
            clock.mark();
        }
        let (character_uniforms, character_cpu_ms) = if draw_scene && ray_ready && !suppress_local_character
        {
            if let Some(character) = &mut self.character {
                if self.reset_character {
                    character.reset_scene(scene);
                    self.reset_character = false;
                }
                let mut character_clock = (super::frame_profile::android_character_breakdown_active()
                    && self.frame_profile.is_some())
                .then(super::frame_profile::CharacterPrepareBreakdownClock::start);
                let uniforms = if let Some(clock) = character_clock.as_mut() {
                    if let Some(camera_view) = presentation_view.as_ref() {
                        character.prepare_with_camera_view_and_breakdown(
                            &self.queue,
                            time as f64,
                            camera_ref,
                            scene,
                            &self.frame_state,
                            render_w,
                            render_h,
                            reset_motion,
                            gameplay.map(|g| &g.character),
                            gameplay.map(|g| g.spheres.as_slice()),
                            camera_view,
                            clock,
                        )
                    } else {
                        character.prepare_with_breakdown(
                            &self.queue,
                            time as f64,
                            camera_ref,
                            scene,
                            &self.frame_state,
                            render_w,
                            render_h,
                            reset_motion,
                            gameplay.map(|g| &g.character),
                            gameplay.map(|g| g.spheres.as_slice()),
                            clock,
                        )
                    }
                } else if let Some(camera_view) = presentation_view.as_ref() {
                    character.prepare_with_camera_view(
                        &self.queue,
                        time as f64,
                        camera_ref,
                        scene,
                        &self.frame_state,
                        render_w,
                        render_h,
                        reset_motion,
                        gameplay.map(|g| &g.character),
                        gameplay.map(|g| g.spheres.as_slice()),
                        camera_view,
                    )
                } else {
                    character.prepare(
                        &self.queue,
                        time as f64,
                        camera_ref,
                        scene,
                        &self.frame_state,
                        render_w,
                        render_h,
                        reset_motion,
                        gameplay.map(|g| &g.character),
                        gameplay.map(|g| g.spheres.as_slice()),
                    )
                }
                .map_err(|error| format!("Character preparation: {error}"))?;
                self.scene_buffers
                    .upload_character(&self.device, &self.queue, &character.shadow.data)
                    .map_err(|error| format!("Character BVH upload: {error}"))?;
                let character_cpu_ms = character_clock.map(|mut clock| {
                    clock.mark();
                    clock.finish()
                });
                self.frame_state.character_bvh_nodes = character.shadow.node_count() as u32;
                self.frame_state.character_tri_count = 0.;
                (Some(uniforms), character_cpu_ms)
            } else {
                (None, None)
            }
        } else {
            (None, None)
        };
        if let Some(clock) = prepare_clock.as_mut() {
            clock.mark();
        }
        let rigid_frame = if draw_scene && ray_ready {
            self.rigid
                .as_ref()
                .map(|rigid| {
                    if let ActiveScene::Planet(p) = scene {
                        if let Some(forest) = p.forest.as_ref() {
                            if let Some(camera_view) = presentation_view.as_ref() {
                                return rigid
                                    .prepare_static_with_camera_view(
                                        forest,
                                        camera_ref,
                                        scene,
                                        &self.frame_state,
                                        render_w,
                                        render_h,
                                        reset_motion,
                                        camera_view,
                                    )
                                    .map(Some);
                            }
                            return rigid
                                .prepare_static(
                                    forest,
                                    camera_ref,
                                    scene,
                                    &self.frame_state,
                                    render_w,
                                    render_h,
                                    reset_motion,
                                )
                                .map(Some);
                        }
                    }
                    rocket
                        .map(|pose| {
                            if let Some(camera_view) = presentation_view.as_ref() {
                                rigid.prepare_with_camera_view(
                                    pose,
                                    camera_ref,
                                    scene,
                                    &self.frame_state,
                                    render_w,
                                    render_h,
                                    reset_motion,
                                    camera_view,
                                )
                            } else {
                                rigid.prepare(
                                    pose,
                                    camera_ref,
                                    scene,
                                    &self.frame_state,
                                    render_w,
                                    render_h,
                                    reset_motion,
                                )
                            }
                        })
                        .transpose()
                })
                .transpose()
                .map_err(|error| format!("Rigid preparation: {error}"))?
                .flatten()
        } else {
            None
        };
        let plume_frame = self
            .plume
            .as_ref()
            .zip(rocket)
            .zip(rigid_frame.as_ref())
            .map(|((_, pose), frame)| {
                super::native_rigid::NativeRigid::prepare_plume(pose, camera_ref, scene, frame)
            })
            .transpose()
            .map_err(|error| format!("Rocket plume preparation: {error}"))?;
        let fog_frame = if self.frame_state.enable_atmosphere > 0.5 && draw_scene && ray_ready {
            match scene {
                ActiveScene::Planet(p) => p
                    .forest
                    .as_ref()
                    .map(|forest| {
                        super::local_fog::pack_forest_frame(
                            forest,
                            camera_ref,
                            scene,
                            &self.frame_state,
                            render_w,
                            render_h,
                        )
                    })
                    .transpose()
                    .map_err(|error| format!("Local fog frame: {error}"))?,
                _ => None,
            }
        } else {
            None
        };
        if let Some(clock) = prepare_clock.as_mut() {
            clock.mark();
        }
        let profile_slot = if draw_scene && ray_ready {
            self.frame_profile
                .as_mut()
                .and_then(|p| p.begin(&self.device))
        } else {
            None
        };
        if let Some(clock) = prepare_clock.as_mut() {
            clock.mark();
        }
        let prepare_cpu_ms = prepare_clock.map(super::frame_profile::PrepareBreakdownClock::finish);
        Ok(GameplayFramePrepared {
            render_w,
            render_h,
            camera_pos,
            anchor,
            view,
            post_cam,
            prev_cam,
            reset_motion,
            update_shared_temporal,
            presentation_view: presentation_view.copied(),
            eye_projection,
            character_uniforms,
            rigid_frame,
            plume_frame,
            fog_frame,
            profile_slot,
            prepare_cpu_ms,
            character_cpu_ms,
        })
    }

    fn next_stochastic_sample_tick(committed: u32) -> u32 {
        if committed < 0x00ff_ffff {
            committed + 1
        } else {
            1
        }
    }

    /// Frame tick for uniforms during this submission; `Some` value commits only after a successful queue submit.
    fn plan_gameplay_submission_stochastic_sample_tick(
        committed: u32,
        draw_scene: bool,
        ray_ready: bool,
    ) -> (u32, Option<u32>) {
        if draw_scene && ray_ready {
            let tick = Self::next_stochastic_sample_tick(committed);
            (tick, Some(tick))
        } else {
            (committed, None)
        }
    }

    fn begin_gameplay_submission_stochastic_sample_tick(
        &mut self,
        draw_scene: bool,
        ray_ready: bool,
    ) -> Option<u32> {
        let (frame_tick, pending) = Self::plan_gameplay_submission_stochastic_sample_tick(
            self.stochastic_sample_tick,
            draw_scene,
            ray_ready,
        );
        self.frame_state.stochastic_sample_tick = frame_tick;
        pending
    }

    fn commit_gameplay_submission_stochastic_sample_tick(&mut self, pending: Option<u32>) {
        if let Some(tick) = pending {
            self.stochastic_sample_tick = tick;
        }
    }

    fn commit_gameplay_frame_state(&mut self, prepared: &GameplayFramePrepared, draw_scene: bool) {
        let ray_ready = self.is_ray_ready();
        if draw_scene && ray_ready && prepared.update_shared_temporal {
            self.prev_post_camera = prepared.post_cam.clone();
            self.previous_ray_eye = Some(prepared.camera_pos);
            self.post_camera_valid = true;
        }
        if let (Some(rigid), Some(frame)) = (&mut self.rigid, prepared.rigid_frame) {
            rigid.commit(frame);
        }
        if let (Some(character), Some(uniforms)) =
            (&mut self.character, prepared.character_uniforms)
        {
            character.commit(uniforms);
        }
    }

    fn encode_gameplay_into_encoder(
        &mut self,
        encoder: &mut wgpu::CommandEncoder,
        prepared: &GameplayFramePrepared,
        target: &GameplayColorTarget<'_>,
        scene: &ActiveScene,
        settings: &Settings,
        draw_scene: bool,
        temporal: GameplayTemporalPolicy,
        descent_capture_serial: Option<u64>,
    ) -> Result<(), String> {
        let render_w = prepared.render_w;
        let render_h = prepared.render_h;
        let ray_ready = self.is_ray_ready();
        let view = &prepared.view;
        let post_cam = &prepared.post_cam;
        let prev_cam = &prepared.prev_cam;
        let reset_motion = prepared.reset_motion;
        let character_uniforms = prepared.character_uniforms.as_ref();
        let rigid_frame = prepared.rigid_frame.as_ref();
        let plume_frame = prepared.plume_frame.as_ref();
        let fog_frame = prepared.fog_frame.as_ref();
        let profile_slot = prepared.profile_slot;
        let upscale = render_w < target.width || render_h < target.height;
        let presentation_encode = temporal == GameplayTemporalPolicy::IsolatedEye;

        if profile_slot.is_some() {
            self.frame_profile.as_ref().unwrap().stamp(encoder, 0);
        }

        if draw_scene && ray_ready {
            if let Err(error) = self.publish_staged_relief_at_frame_boundary(scene) {
                return Err(format!("Global relief publication: {error}"));
            }
            if self.indexed_bmng_imagery_residency.env_session_active() {
                self.indexed_bmng_imagery_residency.poll_admission();
                if self.indexed_bmng_imagery_residency.owner().enabled() {
                    let footprint = indexed_bmng_nadir_footprint(
                        view.camera_height,
                        self.frame_state.fov,
                        view.resolution_height,
                    );
                    let body_radius = self.frame_state.gravity_body_radius;
                    self.indexed_bmng_imagery_residency.observe_projected_camera(
                        prepared.camera_pos.as_f32(),
                        scene.body_center_world().as_f32(),
                        project_root(),
                        footprint,
                        body_radius,
                    );
                    if let Err(error) = self.indexed_bmng_imagery_residency.publish_frame_boundary(
                        &self.device,
                        &self.queue,
                        &self.scene_textures,
                        &mut self.frame_state,
                        IndexedBmngImageryLiveContext {
                            scene_activation: self.scene_activation,
                        },
                        footprint,
                        body_radius,
                    ) {
                        return Err(format!("Indexed BMNG imagery publication: {error}"));
                    }
                    #[cfg(target_os = "windows")]
                    if let (Some(capture), Some(serial), Some(witness)) = (
                        self.earth_descent_capture.as_mut(),
                        descent_capture_serial,
                        self.indexed_bmng_imagery_residency
                            .take_level_publication_witness(),
                    ) {
                        capture.note_level_publication(witness, serial);
                    }
                }
            }
            if self.spawn_imagery_residency.env_session_active() {
                self.spawn_imagery_residency.poll_admission();
                if self.spawn_imagery_residency.owner().enabled() {
                    self.spawn_imagery_residency.observe_camera(
                        prepared.camera_pos.as_f32(),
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
                        return Err(format!("Earth spawn imagery publication: {error}"));
                    }
                }
            }
            self.frame_targets.begin_frame();
            self.frame_targets
                .write_blit(&self.queue, settings.show_crosshair, settings.enable_aa);

            let graph = self.graph.as_ref().expect("ready Pro graph");
            let surface_shift = prepared.anchor.sub(prepared.camera_pos);
            self.scene_buffers.encode_surface_rebase(
                &self.device,
                encoder,
                [
                    surface_shift.x,
                    surface_shift.y,
                    surface_shift.z,
                ],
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
            let eye_projection = if presentation_encode {
                prepared.eye_projection
            } else {
                None
            };
            let captured = graph.trace.capture_view_with_eye_projection(
                &self.device,
                &self.frame_state,
                view,
                &self.scene_buffers,
                &self.scene_textures,
                eye_projection,
            )?;
            debug_assert!(
                presentation_encode
                    .then(|| prepared.eye_projection.is_some())
                    .unwrap_or(true),
                "presentation encode expects an eye projection"
            );
            #[cfg(target_os = "windows")]
            {
                if temporal == GameplayTemporalPolicy::Window {
                    if let (Some(capture), Some(serial)) = (
                        self.earth_descent_capture.as_mut(),
                        descent_capture_serial,
                    ) {
                        let staged = capture.stage_limb_roi_pro_copy(
                            &self.device,
                            Some(serial),
                            target.width,
                            target.height,
                            render_w,
                            render_h,
                        );
                        self.graph_targets.as_mut().unwrap().limb_roi_shot = staged;
                    }
                }
            }
            graph.encode_scene_fog_profiled(
                &self.device,
                encoder,
                &captured,
                self.graph_targets.as_mut().unwrap(),
                FrameOptions::from_frame(&self.frame_state),
                self.character
                    .as_ref()
                    .zip(character_uniforms)
                    .map(|(character, uniforms)| CharacterComposition {
                        pass: &character.pass,
                        uniforms,
                        materials: &self.scene_textures,
                    }),
                self.rigid
                    .as_ref()
                    .zip(rigid_frame)
                    .map(|(asset, frame)| RigidComposition {
                        pass: &asset.pass,
                        frame,
                        color: &asset.color,
                        sampler: &asset.sampler,
                        plume: self.plume.as_ref().zip(plume_frame),
                    }),
                self.fog.as_mut().zip(fog_frame),
                profile_slot.and(self.frame_profile.as_ref()),
            )?;
            self.frame_targets.mark_view_drawn();

            write_post_uniforms(
                &mut self.post_uniform_data,
                render_w as f32,
                render_h as f32,
                &self.frame_state,
                post_cam,
                prev_cam,
                reset_motion,
            );
            self.queue.write_buffer(
                &self.post_uniform_buffer,
                0,
                bytemuck::cast_slice(&self.post_uniform_data),
            );

            if self.frame_state.motion_blur_amount > 0.0001 && !presentation_encode {
                self.frame_targets
                    .encode_velocity_tiles(encoder, &self.post_pipelines);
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
                        view: target.color,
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
                    if upscale {
                        &self.post_pipelines.upscale_pipeline
                    } else {
                        &self.post_pipelines.blit_pipeline
                    },
                );
                pass.set_bind_group(0, &self.frame_targets.blit_bind_group, &[]);
                pass.draw(0..6, 0..1);
            }

            if temporal == GameplayTemporalPolicy::Window {
                self.frame_targets.copy_post_to_history(encoder);
            }
        } else {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("menu-clear"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target.color,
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
    let prepared = match scene {
        ActiveScene::Planet(p) => p.prepared_global_relief().cloned(),
        _ => None,
    };
    let admit_relief = planet_relief_qa || prepared.is_some();
    let mut profile =
        ShaderProfile::for_scene_with_planet_relief_qa(scene, line_light_count, admit_relief);
    let relief = if profile.capabilities().global_relief {
        let expected_radius = scene.gravity_body_radius_f64();
        if let Some(packet) = prepared {
            Some(packet)
        } else {
            match load_default_relief(expected_radius) {
                Ok(packet) => Some(packet),
                Err(error)
                    if scene.kind() == crate::scene::GameSceneKind::Planet && admit_relief =>
                {
                    profile = ShaderProfile::WorldDry;
                    None
                }
                Err(error) => return Err(error),
            }
        }
    } else {
        None
    };
    Ok((profile, relief))
}

/// Production presentation trace inputs shared by opt-in stereo eye GPU gates.
#[cfg(test)]
pub(crate) struct PresentationTracePacket {
    pub view_state: ViewState,
    pub eye_projection: EyeProjection,
    pub world_eye: crate::math::Vec3,
    pub anchor: crate::math::Vec3,
}

#[cfg(test)]
pub(crate) fn validate_presentation_trace_frame(frame: &FrameState) -> Result<(), String> {
    validate_presentation_encode(frame)
}

#[cfg(test)]
pub(crate) fn pack_presentation_trace_view(
    camera_view: &crate::presentation::CameraView,
    render_origin_world: crate::math::Vec3,
    scene: &ActiveScene,
    render_w: u32,
    render_h: u32,
) -> PresentationTracePacket {
    use crate::math::{CameraBasis, Vec3};
    let synthetic =
        GpuRenderer::camera_for_presentation(camera_view, render_origin_world, scene);
    let basis = CameraBasis {
        forward: Vec3::new(
            camera_view.forward[0],
            camera_view.forward[1],
            camera_view.forward[2],
        )
        .normalize(),
        right: Vec3::new(
            camera_view.right[0],
            camera_view.right[1],
            camera_view.right[2],
        )
        .normalize(),
        up: Vec3::new(camera_view.up[0], camera_view.up[1], camera_view.up[2]).normalize(),
    };
    let world_eye = render_origin_world.add(Vec3::new(
        camera_view.position[0],
        camera_view.position[1],
        camera_view.position[2],
    ));
    let view_state = ViewState {
        orbital_coordinates: Some(super::uniforms::OrbitalCoordinates::from_body_relative(
            world_eye.sub(scene.body_center_world()),
            scene.gravity_body_radius_f64(),
        )),
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: render_w as f32,
        resolution_height: render_h as f32,
        eye_offset_x: 0.0,
        cam_pos: [0.0; 3],
        cam_yaw: synthetic.yaw as f32,
        cam_pitch: synthetic.pitch as f32,
        cam_roll: 0.0,
        body_center: scene.body_center_at(world_eye),
        camera_height: synthetic.height_above_surface(scene) as f32,
        render_origin: world_eye.as_f32(),
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
    };
    PresentationTracePacket {
        view_state,
        eye_projection: camera_view.projection,
        world_eye,
        anchor: scene.render_origin(),
    }
}

#[cfg(test)]
mod gameplay_encoding_tests {
    use super::*;
    use crate::constants::scene_abi::frame_uniforms as abi;
    use crate::gfx::uniforms::{apply_eye_projection_tangents, pack_eye_projection_tangents, write_uniforms};
    use crate::presentation::EyeProjection;

    #[test]
    fn mono_trace_uniform_snapshot_keeps_zero_tangent_sentinel() {
        let frame = FrameState::default();
        let view = ViewState {
            orbital_coordinates: None,
            ray_y_sign: -1.0,
            coverage_sample_index: 0,
            resolution_width: 640.0,
            resolution_height: 360.0,
            eye_offset_x: 0.0,
            cam_pos: [0.0; 3],
            cam_yaw: 0.0,
            cam_pitch: 0.0,
            cam_roll: 0.0,
            body_center: [0.0; 3],
            camera_height: 0.0,
            render_origin: [0.0; 3],
            cam_forward: None,
            cam_right: None,
            cam_up: None,
        };
        let mut words = vec![0.0; crate::constants::UNIFORM_BUFFER_SIZE / 4];
        write_uniforms(&mut words, &frame, &view);
        apply_eye_projection_tangents(&mut words, None);
        assert_eq!(
            &words[abi::EYE_PROJECTION_TANGENTS..abi::EYE_PROJECTION_TANGENTS + 4],
            &pack_eye_projection_tangents(None),
        );
    }

    #[test]
    fn presentation_trace_uniform_snapshot_packs_eye_projection_tangents() {
        let projection = EyeProjection::from_angles(-0.5, 0.5, -0.45, 0.55).unwrap();
        let frame = FrameState::default();
        let view = ViewState {
            orbital_coordinates: None,
            ray_y_sign: -1.0,
            coverage_sample_index: 0,
            resolution_width: 800.0,
            resolution_height: 600.0,
            eye_offset_x: 0.0,
            cam_pos: [0.0; 3],
            cam_yaw: 0.0,
            cam_pitch: 0.0,
            cam_roll: 12.0,
            body_center: [0.0; 3],
            camera_height: 1.0,
            render_origin: [10.0, 0.0, 0.0],
            cam_forward: Some([0.0, 0.0, -1.0]),
            cam_right: Some([1.0, 0.0, 0.0]),
            cam_up: Some([0.0, 1.0, 0.0]),
        };
        let mut words = vec![0.0; crate::constants::UNIFORM_BUFFER_SIZE / 4];
        write_uniforms(&mut words, &frame, &view);
        apply_eye_projection_tangents(&mut words, Some(projection));
        assert_eq!(
            &words[abi::EYE_PROJECTION_TANGENTS..abi::EYE_PROJECTION_TANGENTS + 4],
            &pack_eye_projection_tangents(Some(projection)),
        );
    }

    #[test]
    fn presentation_encode_gates_motion_blur() {
        let mut frame = FrameState::default();
        frame.motion_blur_amount = 0.1;
        assert!(validate_presentation_encode(&frame).is_err());
    }

    #[test]
    fn presentation_settings_gate_matches_frame_encode() {
        let mut settings = crate::settings::Settings::default();
        settings.motion_blur = 0.1;
        assert!(GpuRenderer::admit_presentation_settings(&settings).is_err());
        settings.motion_blur = 0.0;
        settings.dof_mode = 1.0;
        assert!(GpuRenderer::admit_presentation_settings(&settings).is_err());
        settings.dof_mode = 0.0;
        settings.enable_lens_ghosts = true;
        assert!(GpuRenderer::admit_presentation_settings(&settings).is_err());
    }

    #[test]
    fn temporal_policies_stay_distinct_for_history_isolation() {
        assert_ne!(GameplayTemporalPolicy::Window, GameplayTemporalPolicy::IsolatedEye);
    }

    #[test]
    fn openxr_stereo_target_extents_validates_both_eyes_before_submit() {
        assert!(validate_openxr_stereo_target_extents(
            (100, 100),
            (200, 200),
            (200, 200),
        )
        .is_ok());
        let right_err = validate_openxr_stereo_target_extents(
            (100, 100),
            (200, 200),
            (50, 200),
        )
        .unwrap_err();
        assert!(matches!(
            right_err,
            GameplayEncodeError::ExtentMismatch {
                internal: (100, 100),
                target: (50, 200),
            }
        ));
        let left_err = validate_openxr_stereo_target_extents(
            (100, 100),
            (50, 200),
            (200, 200),
        )
        .unwrap_err();
        assert!(matches!(
            left_err,
            GameplayEncodeError::ExtentMismatch {
                internal: (100, 100),
                target: (50, 200),
            }
        ));
    }

    #[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
    mod openxr_lab_eye_translation_tests {
        use super::*;
        use crate::math::Vec3;

        #[test]
        fn horizontal_player_displacement_zeros_vertical() {
            let t = horizontal_player_eye_translation(
                Vec3::new(1.0, 2.0, 3.0),
                Vec3::new(4.0, 9.0, 7.0),
            );
            assert_eq!(t, [3.0, 0.0, 4.0]);
        }

        #[test]
        fn equal_shift_applies_to_render_origin_once() {
            let origin = Vec3::new(10.0, 1.0, -2.0);
            let shifted = render_origin_with_eye_translation(origin, [0.5, 0.0, -1.0]);
            assert!((shifted.x - 10.5).abs() < 1e-9);
            assert!((shifted.y - 1.0).abs() < 1e-9);
            assert!((shifted.z - (-3.0)).abs() < 1e-9);
        }

        #[test]
        fn rejects_non_finite_translation() {
            assert!(admit_openxr_eye_world_translation([f64::NAN, 0.0, 0.0]).is_err());
            assert!(admit_openxr_eye_world_translation([0.0, f64::INFINITY, 0.0]).is_err());
            assert_eq!(
                admit_openxr_eye_world_translation([0.0; 3]).unwrap(),
                [0.0; 3]
            );
        }
    }

    #[test]
    fn vulkan_openxr_device_descriptor_stays_within_aggregate_limits() {
        let desc = GpuRenderer::vulkan_openxr_device_descriptor();
        let limits = ProTransportPass::aggregate_limits();
        assert!(desc.required_limits.check_limits(&limits));
    }

    #[test]
    fn aggregate_uniform_binding_tracks_scene_abi_not_wgpu_default() {
        let limits = ProTransportPass::aggregate_limits();
        assert_eq!(
            limits.max_uniform_buffer_binding_size,
            crate::gfx::pro_transport::aggregate_uniform_binding_bytes()
        );
        assert!(
            limits.max_uniform_buffer_binding_size < 16 * 1024,
            "contract must not inherit wgpu Default 64 KiB uniform request"
        );
    }

    #[test]
    fn aggregate_limits_admit_16kib_uniform_adapter() {
        let required = ProTransportPass::aggregate_limits();
        let mut supported = required.clone();
        supported.max_uniform_buffer_binding_size = 16 * 1024;
        assert!(required.check_limits(&supported));
    }

    #[test]
    fn aggregate_limits_reject_undersized_uniform_and_storage_texture_caps() {
        let required = ProTransportPass::aggregate_limits();
        let mut too_small_uniform = required.clone();
        too_small_uniform.max_uniform_buffer_binding_size = 256;
        assert!(!required.check_limits(&too_small_uniform));

        let mut too_few_storage_textures = required.clone();
        too_few_storage_textures.max_storage_textures_per_shader_stage = 6;
        assert!(!required.check_limits(&too_few_storage_textures));
    }

    #[test]
    fn window_surface_admits_tall_phone_extent_on_capable_adapter() {
        assert!(validate_window_surface_extent(
            1080,
            2400,
            &wgpu::Limits {
                max_texture_dimension_2d: 4096,
                ..Default::default()
            },
        )
        .is_ok());
    }

    #[test]
    fn window_surface_rejects_extent_above_adapter_limit() {
        let err = validate_window_surface_extent(
            1080,
            2400,
            &wgpu::Limits {
                max_texture_dimension_2d: 2048,
                ..Default::default()
            },
        )
        .unwrap_err();
        assert!(err.contains("max_texture_dimension_2d"));
        assert!(err.contains("2400"));
    }

    #[test]
    fn external_target_contract_rejects_zero_extent() {
        let err = validate_external_target_contract(&GameplayExternalTargetContract {
            width: 0,
            height: 720,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
        })
        .unwrap_err();
        assert!(err.contains("extent"));
    }

    #[test]
    fn external_target_contract_requires_swapchain_bridge_srgb() {
        assert!(validate_external_target_contract(&GameplayExternalTargetContract {
            width: 1920,
            height: 1080,
            format: wgpu::TextureFormat::Rgba8Unorm,
        })
        .is_err());
        assert!(validate_external_target_contract(&GameplayExternalTargetContract {
            width: 1920,
            height: 1080,
            format: wgpu::TextureFormat::Bgra8UnormSrgb,
        })
        .is_ok());
    }

    #[test]
    fn external_target_contract_rejects_extent_above_device_limit() {
        let err = validate_external_target_against_device_limits(
            &GameplayExternalTargetContract {
                width: 8192,
                height: 720,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
            },
            &wgpu::Limits {
                max_texture_dimension_2d: 4096,
                ..Default::default()
            },
        )
        .unwrap_err();
        assert!(err.contains("max_texture_dimension_2d"));
    }

    #[test]
    fn gameplay_device_descriptor_exposes_pro_transport_features() {
        let desc = GpuRenderer::vulkan_openxr_device_descriptor();
        assert!(!desc.required_features.is_empty() || desc.required_limits.max_texture_dimension_2d > 0);
        assert_eq!(desc.label, Some("gl-native-device"));
    }
}

#[cfg(test)]
mod stochastic_submission_tick_tests {
    use super::GpuRenderer;

    #[test]
    fn next_stochastic_sample_tick_is_nonzero_and_bounded() {
        assert_eq!(GpuRenderer::next_stochastic_sample_tick(0), 1);
        assert_eq!(GpuRenderer::next_stochastic_sample_tick(1), 2);
        assert_eq!(GpuRenderer::next_stochastic_sample_tick(0x00ff_ffff - 1), 0x00ff_ffff);
        assert_eq!(GpuRenderer::next_stochastic_sample_tick(0x00ff_ffff), 1);
    }

    #[test]
    fn submission_tick_plans_once_and_commits_only_after_success() {
        let (frame, pending) = GpuRenderer::plan_gameplay_submission_stochastic_sample_tick(4, true, true);
        assert_eq!(frame, 5);
        assert_eq!(pending, Some(5));
        let (menu_frame, menu_pending) =
            GpuRenderer::plan_gameplay_submission_stochastic_sample_tick(4, false, true);
        assert_eq!(menu_frame, 4);
        assert_eq!(menu_pending, None);
        let (warming_frame, warming_pending) =
            GpuRenderer::plan_gameplay_submission_stochastic_sample_tick(9, true, false);
        assert_eq!(warming_frame, 9);
        assert_eq!(warming_pending, None);
    }

    #[test]
    fn stereo_submission_reuses_one_planned_tick_for_both_eyes() {
        let first =
            GpuRenderer::plan_gameplay_submission_stochastic_sample_tick(10, true, true);
        let second =
            GpuRenderer::plan_gameplay_submission_stochastic_sample_tick(10, true, true);
        assert_eq!(first, second);
        assert_eq!(first.0, 11);
    }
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

    #[cfg(feature = "native-jolt")]
    #[test]
    fn earth_site_scene_admits_overview_relief_without_qa_env() {
        let planet = crate::scene::PlanetScene::etopo_qa_spawn("23,0").expect("site scene");
        let scene = ActiveScene::Planet(planet);
        let (profile, relief) =
            resolve_warmup_profile_and_relief(&scene, 0, false).expect("prepared overview");
        assert_eq!(profile, ShaderProfile::WorldDryRelief);
        assert!(relief.is_some());
    }
}

#[cfg(test)]
#[path = "openxr_eye_gpu_tests.rs"]
mod openxr_eye_gpu_tests;
