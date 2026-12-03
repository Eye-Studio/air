//! Shared compute primary visibility. No shading or presentation substitute.
use super::pipelines::{
    create_scene_bind_group_layout_with_relief, create_scene_bind_group_with_relief,
};
use super::shader_profile::{SceneRequirements, ShaderProfile};
use super::{
    scene_buffers::SceneBuffers,
    textures::SceneTextures,
    uniforms::{apply_eye_projection_tangents, write_uniforms, FrameState, ViewState},
};
use crate::presentation::EyeProjection;
use wgpu::util::DeviceExt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ViewRect {
    pub width: u32,
    pub height: u32,
    pub offset_x: u32,
}

impl ViewRect {
    fn from_view(view: &ViewState) -> Result<Self, String> {
        let integer = |v: f32| {
            if v.is_finite() && v >= 0.0 && v.fract() == 0.0 && v <= 16_777_216.0 {
                Ok(v as u32)
            } else {
                Err("Nonintegral compute view rectangle".to_string())
            }
        };
        Ok(Self {
            width: integer(view.resolution_width)?,
            height: integer(view.resolution_height)?,
            offset_x: integer(view.eye_offset_x)?,
        })
    }
    pub fn validate(self, width: u32, height: u32) -> Result<(), String> {
        if self.width == 0
            || self.height == 0
            || self.height > height
            || self
                .offset_x
                .checked_add(self.width)
                .is_none_or(|end| end > width)
        {
            return Err("Trace view rectangle is outside owned targets".into());
        }
        Ok(())
    }
}

pub struct ProTracePass {
    scene_layout: wgpu::BindGroupLayout,
    target_layout: wgpu::BindGroupLayout,
    pipeline: wgpu::ComputePipeline,
    specs: Vec<TargetSpec>,
    profile: ShaderProfile,
}

#[derive(Clone, Debug)]
struct TargetSpec {
    binding: u32,
    format: wgpu::TextureFormat,
}

fn primary_specs() -> Result<Vec<TargetSpec>, String> {
    let contract: serde_json::Value = serde_json::from_str(include_str!(
        "../../shaders/generated/ray-resource-contract.json"
    ))
    .map_err(|e| e.to_string())?;
    if contract["schemaVersion"] != 1
        || contract["sceneGroup"] != 0
        || contract["targetGroup"] != 1
        || contract["passLayouts"]["trace"] != "primary"
    {
        return Err("Unsupported shared Pro resource contract".into());
    }
    let entries = contract["layouts"]["primary"]
        .as_array()
        .ok_or("Missing primary target layout")?;
    let mut specs = Vec::new();
    for entry in entries {
        let binding = entry["binding"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .ok_or("Invalid primary binding")?;
        let texture = &entry["storageTexture"];
        if texture["access"] != "write-only" || texture["viewDimension"] != "2d" {
            return Err("Unsupported primary storage access".into());
        }
        let format = match texture["format"].as_str() {
            Some("rgba32float") => wgpu::TextureFormat::Rgba32Float,
            Some("rgba16float") => wgpu::TextureFormat::Rgba16Float,
            _ => return Err("Unsupported primary target format".into()),
        };
        specs.push(TargetSpec { binding, format });
    }
    if specs.len() != 4 || specs.iter().enumerate().any(|(i, s)| s.binding != i as u32) {
        return Err("Primary G-buffer binding shape changed".into());
    }
    Ok(specs)
}

pub struct ProTraceTargets {
    width: u32,
    height: u32,
    textures: Vec<wgpu::Texture>,
    views: Vec<wgpu::TextureView>,
    bind_group: wgpu::BindGroup,
}

/// Uniform snapshot and rectangle cannot diverge. Geometry/texture uploads
/// still belong to the frame owner and must precede submission of its encoder.
pub struct ProTraceView {
    rect: ViewRect,
    bind_group: wgpu::BindGroup,
    _uniform: wgpu::Buffer,
    requirements: SceneRequirements,
    water_mutable: bool,
}
impl ProTraceView {
    pub(crate) fn requirements(&self) -> SceneRequirements {
        self.requirements
    }
    pub(crate) fn water_mutable(&self) -> bool {
        self.water_mutable
    }
    pub(crate) fn scene_bind_group(&self) -> &wgpu::BindGroup {
        &self.bind_group
    }
    pub fn rectangle(&self) -> ViewRect {
        self.rect
    }
}

impl ProTraceTargets {
    pub fn textures(&self) -> &[wgpu::Texture] {
        &self.textures
    }
    pub fn views(&self) -> &[wgpu::TextureView] {
        &self.views
    }
    pub fn dimensions(&self) -> (u32, u32) {
        (self.width, self.height)
    }
}

impl ProTracePass {
    /// Mono default: legacy symmetric primary rays (`eyeProjectionTangents` all zero).
    pub fn capture_view(
        &self,
        device: &wgpu::Device,
        frame: &FrameState,
        view: &ViewState,
        buffers: &SceneBuffers,
        textures: &SceneTextures,
    ) -> Result<ProTraceView, String> {
        self.capture_view_with_eye_projection(device, frame, view, buffers, textures, None)
    }

    /// Immutable scene-uniform snapshot shared by trace, transports, and atomics.
    pub fn capture_view_with_eye_projection(
        &self,
        device: &wgpu::Device,
        frame: &FrameState,
        view: &ViewState,
        buffers: &SceneBuffers,
        textures: &SceneTextures,
        eye_projection: Option<EyeProjection>,
    ) -> Result<ProTraceView, String> {
        let requirements = SceneRequirements::from_frame(frame, buffers);
        self.profile.validate(requirements)?;
        if !self.profile.capabilities().primary_water && buffers.allows_water() {
            return Err("Water-free profile requires a water-free scene buffer owner".into());
        }
        if view.ray_y_sign != -1.0 {
            return Err("Compute view must use shared framebuffer-top-left ray Y".into());
        }
        if view.coverage_sample_index > 4 {
            return Err("Invalid compute coverage sample".into());
        }
        let rect = ViewRect::from_view(view)?;
        let mut words = vec![0.0; crate::constants::UNIFORM_BUFFER_SIZE / 4];
        write_uniforms(&mut words, frame, view);
        apply_eye_projection_tangents(&mut words, eye_projection);
        if words.iter().any(|v| !v.is_finite()) {
            return Err("Nonfinite compute view uniform".into());
        }
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("pro-trace-view-snapshot"),
            contents: bytemuck::cast_slice(&words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let relief_buffer = if self.profile.capabilities().global_relief {
            Some(
                buffers
                    .global_relief_buffer()
                    .ok_or("Global relief profile requires an owned packet")?,
            )
        } else {
            None
        };
        let bind_group = create_scene_bind_group_with_relief(
            device,
            &self.scene_layout,
            &uniform,
            buffers,
            textures,
            relief_buffer,
        );
        Ok(ProTraceView {
            rect,
            bind_group,
            _uniform: uniform,
            requirements,
            water_mutable: buffers.allows_water(),
        })
    }
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        Self::new_for_profile(device, ShaderProfile::Full).await
    }
    async fn build_for_source(
        device: &wgpu::Device,
        source: &str,
        profile: ShaderProfile,
    ) -> Result<Self, String> {
        let specs = primary_specs()?;
        if device.limits().max_storage_textures_per_shader_stage < specs.len() as u32 {
            return Err("Device cannot bind the shared primary G-buffer".into());
        }
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let scene_layout = create_scene_bind_group_layout_with_relief(
            device,
            wgpu::ShaderStages::COMPUTE,
            profile.capabilities().global_relief,
        );
        let entries = specs
            .iter()
            .map(|s| wgpu::BindGroupLayoutEntry {
                binding: s.binding,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::StorageTexture {
                    access: wgpu::StorageTextureAccess::WriteOnly,
                    format: s.format,
                    view_dimension: wgpu::TextureViewDimension::D2,
                },
                count: None,
            })
            .collect::<Vec<_>>();
        let target_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("pro-primary-targets"),
            entries: &entries,
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("pro-primary-layout"),
            bind_group_layouts: &[&scene_layout, &target_layout],
            push_constant_ranges: &[],
        });
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shared-pro-trace"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("pro-trace"),
            layout: Some(&layout),
            module: &shader,
            entry_point: Some("traceMain"),
            compilation_options: Default::default(),
            cache: None,
        });
        if let Some(error) = device.pop_error_scope().await {
            return Err(error.to_string());
        }
        Ok(Self {
            scene_layout,
            target_layout,
            pipeline,
            specs,
            profile,
        })
    }

    pub async fn new_for_profile(
        device: &wgpu::Device,
        profile: ShaderProfile,
    ) -> Result<Self, String> {
        let source = profile.trace_source()?;
        Self::build_for_source(device, source, profile).await
    }

    /// Opt-in QA only: production relief bindings with an alternate assembled trace module.
    pub(super) async fn new_for_overview_cell_opt_in(device: &wgpu::Device) -> Result<Self, String> {
        let source = if overview_cell_runtime_trace_radial_positive_return_arm_selected() {
            include_str!(
                "../../shaders/generated/qa/overview-relief-cell-runtime-trace-positive-return-radial-grazing.wgsl"
            )
        } else {
            include_str!("../../shaders/generated/qa/overview-relief-cell-runtime-trace.wgsl")
        };
        Self::build_for_source(device, source, ShaderProfile::WorldDryRelief).await
    }

    /// Alternate trace for test harnesses.
    #[cfg(test)]
    pub async fn new_for_qa_trace_wgsl(
        device: &wgpu::Device,
        source: &str,
    ) -> Result<Self, String> {
        Self::build_for_source(device, source, ShaderProfile::WorldDryRelief).await
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OverviewCellRuntimeTraceArm {
    Production,
    CellStepOnly,
    RadialPositiveReturn,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct OverviewCellRuntimeTraceSelection {
    pub overview_cell: bool,
    pub radial_positive_return: bool,
}

impl OverviewCellRuntimeTraceSelection {
    pub(crate) fn arm(self) -> OverviewCellRuntimeTraceArm {
        if !self.overview_cell {
            OverviewCellRuntimeTraceArm::Production
        } else if self.radial_positive_return {
            OverviewCellRuntimeTraceArm::RadialPositiveReturn
        } else {
            OverviewCellRuntimeTraceArm::CellStepOnly
        }
    }
}

pub(crate) fn overview_cell_runtime_trace_radial_positive_return_arm_selected() -> bool {
    cfg!(target_os = "windows")
        && std::env::var("AIR_NATIVE_OVERVIEW_CELL_TRACE_POSITIVE_RETURN_RADIAL")
            .as_deref()
            == Ok("1")
}

pub(crate) fn resolve_overview_cell_runtime_trace_selection(
    planet_relief_qa: bool,
    on_planet: bool,
    relief: Option<&crate::world::relief_packet::GlobalReliefPacket>,
) -> OverviewCellRuntimeTraceSelection {
    let env_trace =
        std::env::var("AIR_NATIVE_OVERVIEW_CELL_TRACE").as_deref() == Ok("1");
    let env_radial = overview_cell_runtime_trace_radial_positive_return_arm_selected();
    let overview_residency =
        relief.is_some_and(|packet| packet.words()[0] == 1.0 && packet.words()[9] == 0.0);
    let eligible = planet_relief_qa && on_planet && env_trace && overview_residency;
    OverviewCellRuntimeTraceSelection {
        overview_cell: eligible,
        radial_positive_return: eligible && env_radial,
    }
}

pub(crate) fn log_overview_cell_runtime_trace_arm(
    selection: OverviewCellRuntimeTraceSelection,
    planet_relief_qa: bool,
    on_planet: bool,
    relief: Option<&crate::world::relief_packet::GlobalReliefPacket>,
) {
    let env_trace =
        std::env::var("AIR_NATIVE_OVERVIEW_CELL_TRACE").as_deref() == Ok("1");
    let env_radial =
        std::env::var("AIR_NATIVE_OVERVIEW_CELL_TRACE_POSITIVE_RETURN_RADIAL").as_deref()
            == Ok("1");
    match selection.arm() {
        OverviewCellRuntimeTraceArm::RadialPositiveReturn => {
            log::info!(
                "Overview cell runtime trace arm: radial-gated positive-return QA (world-dry-relief profile)"
            );
        }
        OverviewCellRuntimeTraceArm::CellStepOnly => {
            log::info!("Overview cell runtime trace arm: cell-step only (no positive-return patch)");
        }
        OverviewCellRuntimeTraceArm::Production => {
            if env_trace || env_radial {
                let reason = if !cfg!(target_os = "windows") && env_radial {
                    "AIR_NATIVE_OVERVIEW_CELL_TRACE_POSITIVE_RETURN_RADIAL is Windows-only; using default trace"
                } else if !planet_relief_qa {
                    "AIR_PLANET_GLOBAL_RELIEF inactive; using default trace"
                } else if !on_planet {
                    "not Planet scene; using default trace"
                } else if !env_trace {
                    "AIR_NATIVE_OVERVIEW_CELL_TRACE inactive; using default trace"
                } else if relief.is_none() {
                    "no published relief packet; using default trace"
                } else {
                    "overview residency rejected (need words[0]==1 and words[9]==0; no fine/regional); using default trace"
                };
                log::info!("Overview cell runtime trace: {reason}");
            }
        }
    }
}

impl ProTracePass {

    pub fn create_targets(
        &self,
        device: &wgpu::Device,
        width: u32,
        height: u32,
    ) -> Result<ProTraceTargets, String> {
        if width == 0
            || height == 0
            || width > device.limits().max_texture_dimension_2d
            || height > device.limits().max_texture_dimension_2d
        {
            return Err("Invalid primary target dimensions".into());
        }
        let textures = self
            .specs
            .iter()
            .map(|s| {
                device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("pro-gbuffer"),
                    size: wgpu::Extent3d {
                        width,
                        height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: s.format,
                    usage: wgpu::TextureUsages::STORAGE_BINDING
                        | wgpu::TextureUsages::TEXTURE_BINDING
                        | wgpu::TextureUsages::COPY_SRC
                        | wgpu::TextureUsages::COPY_DST
                        | wgpu::TextureUsages::RENDER_ATTACHMENT,
                    view_formats: &[],
                })
            })
            .collect::<Vec<_>>();
        let views = textures
            .iter()
            .map(|t| t.create_view(&Default::default()))
            .collect::<Vec<_>>();
        let entries = self
            .specs
            .iter()
            .zip(&views)
            .map(|(s, v)| wgpu::BindGroupEntry {
                binding: s.binding,
                resource: wgpu::BindingResource::TextureView(v),
            })
            .collect::<Vec<_>>();
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("pro-gbuffer"),
            layout: &self.target_layout,
            entries: &entries,
        });
        Ok(ProTraceTargets {
            width,
            height,
            textures,
            views,
            bind_group,
        })
    }

    pub fn encode(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &ProTraceTargets,
    ) -> Result<(), String> {
        self.profile.validate(view.requirements())?;
        if !self.profile.capabilities().primary_water && view.water_mutable() {
            return Err("Water-free trace requires a water-free buffer owner".into());
        }
        let rect = view.rect;
        rect.validate(targets.width, targets.height)?;
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("pro-trace"),
            timestamp_writes: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &view.bind_group, &[]);
        pass.set_bind_group(1, &targets.bind_group, &[]);
        pass.dispatch_workgroups(rect.width.div_ceil(8), rect.height.div_ceil(8), 1);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn subrectangles_reject_empty_outside_and_overflow() {
        for rect in [
            ViewRect {
                width: 0,
                height: 1,
                offset_x: 0,
            },
            ViewRect {
                width: 1,
                height: 0,
                offset_x: 0,
            },
            ViewRect {
                width: 13,
                height: 10,
                offset_x: 5,
            },
            ViewRect {
                width: 13,
                height: 9,
                offset_x: 14,
            },
            ViewRect {
                width: 2,
                height: 1,
                offset_x: u32::MAX,
            },
        ] {
            assert!(rect.validate(26, 9).is_err());
        }
        assert!(ViewRect {
            width: 13,
            height: 9,
            offset_x: 5
        }
        .validate(26, 9)
        .is_ok());
    }
    #[test]
    fn actual_shared_target_contract_matches_primary() {
        let specs = primary_specs().unwrap();
        assert_eq!(specs[0].format, wgpu::TextureFormat::Rgba32Float);
        assert!(specs[1..]
            .iter()
            .all(|s| s.format == wgpu::TextureFormat::Rgba16Float));
    }

    #[test]
    fn capture_view_with_eye_projection_writes_tail_before_bind_group() {
        use crate::constants::scene_abi::frame_uniforms as abi;
        use crate::gfx::uniforms::pack_eye_projection_tangents;
        let projection = EyeProjection::from_angles(-0.4, 0.4, -0.35, 0.45).unwrap();
        let mut words = vec![0.0; crate::constants::UNIFORM_BUFFER_SIZE / 4];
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
        write_uniforms(&mut words, &frame, &view);
        apply_eye_projection_tangents(&mut words, Some(projection));
        assert_eq!(
            &words[abi::EYE_PROJECTION_TANGENTS..abi::EYE_PROJECTION_TANGENTS + 4],
            &pack_eye_projection_tangents(Some(projection)),
        );
        apply_eye_projection_tangents(&mut words, None);
        assert_eq!(
            &words[abi::EYE_PROJECTION_TANGENTS..abi::EYE_PROJECTION_TANGENTS + 4],
            &pack_eye_projection_tangents(None),
        );
    }
}
