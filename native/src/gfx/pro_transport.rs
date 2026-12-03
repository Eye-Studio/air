//! Shared tiled transport owner for Direct, glass, specular and glossy graphs.
use super::pipelines::create_scene_bind_group_layout_with_relief;
use super::pro_resources::{self, ImageBinding};
use super::pro_trace::{ProTraceTargets, ProTraceView};
use super::shader_profile::ShaderProfile;
use super::shader_progress::ShaderProgress;
use super::transport_tile_plan::{plan, TilePlan};
use std::{collections::HashMap, num::NonZeroU64, sync::Arc};
use wgpu::util::DeviceExt;

struct Stage {
    id: String,
    pipeline: wgpu::ComputePipeline,
    readonly: bool,
    depth: u32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TransportKind {
    Direct,
    Glass,
    Specular,
    Glossy,
}
impl TransportKind {
    pub fn id(self) -> &'static str {
        match self {
            Self::Direct => "direct",
            Self::Glass => "glass",
            Self::Specular => "specular",
            Self::Glossy => "glossy",
        }
    }
}

pub type ProDirectPass = ProTransportPass;
pub type ProDirectTargets = ProTransportTargets;

pub struct ProTransportPass {
    owner: Arc<()>,
    scene_layout: wgpu::BindGroupLayout,
    target_layout: wgpu::BindGroupLayout,
    scratch_layouts: [wgpu::BindGroupLayout; 2],
    stages: Vec<Stage>,
    stride: u64,
    output_format: wgpu::TextureFormat,
    profile: ShaderProfile,
    kind: TransportKind,
    specs: Vec<ImageBinding>,
    output_binding: u32,
}
struct PlanResources {
    plan: TilePlan,
    _parameters: wgpu::Buffer,
    groups: [wgpu::BindGroup; 2],
}
pub struct ProTransportTargets {
    owner: Arc<()>,
    width: u32,
    height: u32,
    tile_extent: u32,
    output: wgpu::Texture,
    _view: wgpu::TextureView,
    group: wgpu::BindGroup,
    scratch: wgpu::Buffer,
    plans: HashMap<(u32, u32), PlanResources>,
}
impl ProTransportTargets {
    pub fn output(&self) -> &wgpu::Texture {
        &self.output
    }
}

/// Largest `min_binding_size` across native uniform slots (frame ABI, post, character, blit).
pub fn aggregate_uniform_binding_bytes() -> u32 {
    use crate::constants::{post_abi, UNIFORM_BUFFER_SIZE};
    [
        UNIFORM_BUFFER_SIZE as u32,
        post_abi::SIZE_BYTES as u32,
        512, // `character_pass` binding layout
        32,  // presentation blit layout
    ]
    .into_iter()
    .max()
    .unwrap_or(512)
}

/// Every manifest stage id must map to a fixed `frame_profile` bucket or profiling is disabled.
fn glass_stage_attribution_ready(stages: &[Stage]) -> bool {
    !stages.is_empty()
        && stages
            .iter()
            .all(|stage| super::frame_profile::glass_stage_slot(&stage.id).is_some())
}

/// Widest Pro transport target layout (`specular` in `ray-resource-contract.json` group 1).
const AGGREGATE_STORAGE_TEXTURES_PER_STAGE: u32 = 7;
const PRO_TRANSPORT_STORAGE_TEXTURES_PER_STAGE: u32 = 5;

fn renderer_contract_base() -> wgpu::Limits {
    wgpu::Limits {
        max_uniform_buffer_binding_size: aggregate_uniform_binding_bytes(),
        ..Default::default()
    }
}

fn describe_renderer_limit_shortfall(required: &wgpu::Limits, supported: &wgpu::Limits) -> String {
    let mut gaps = Vec::new();
    if required.max_uniform_buffer_binding_size > supported.max_uniform_buffer_binding_size {
        gaps.push(format!(
            "max_uniform_buffer_binding_size required {} > adapter {}",
            required.max_uniform_buffer_binding_size, supported.max_uniform_buffer_binding_size
        ));
    }
    if required.max_storage_textures_per_shader_stage
        > supported.max_storage_textures_per_shader_stage
    {
        gaps.push(format!(
            "max_storage_textures_per_shader_stage required {} > adapter {} (e.g. SwiftShader GLES fallback reports 4; widest Pro transport image layout needs {})",
            required.max_storage_textures_per_shader_stage,
            supported.max_storage_textures_per_shader_stage,
            AGGREGATE_STORAGE_TEXTURES_PER_STAGE
        ));
    }
    if gaps.is_empty() {
        "unspecified wgpu::Limits mismatch (see adapter.limits())".into()
    } else {
        gaps.join("; ")
    }
}

#[cfg(test)]
fn adapter_fixture_limits() -> wgpu::Limits {
    let mut limits = ProTransportPass::aggregate_limits();
    limits.max_uniform_buffer_binding_size = 16 * 1024;
    limits
}

impl ProTransportPass {
    pub fn required_features() -> wgpu::Features {
        wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
    }
    pub fn required_limits() -> wgpu::Limits {
        let mut limits = renderer_contract_base();
        limits.max_storage_textures_per_shader_stage = PRO_TRANSPORT_STORAGE_TEXTURES_PER_STAGE;
        limits
    }
    pub fn aggregate_limits() -> wgpu::Limits {
        let mut limits = renderer_contract_base();
        limits.max_storage_textures_per_shader_stage = AGGREGATE_STORAGE_TEXTURES_PER_STAGE;
        limits
    }

    /// Pre-flight before `request_device`; surfaces adapter shortfalls without panicking.
    pub fn admit_renderer_contract(
        adapter: &wgpu::Adapter,
        required_features: wgpu::Features,
    ) -> Result<(), String> {
        let info = adapter.get_info();
        let supported_features = adapter.features();
        if !supported_features.contains(required_features) {
            let missing = required_features - supported_features;
            return Err(format!(
                "GPU adapter {:?} ({}) missing required wgpu features: {:?}",
                info.backend, info.name, missing
            ));
        }
        let required = Self::aggregate_limits();
        let supported = adapter.limits();
        if !required.check_limits(&supported) {
            return Err(format!(
                "GPU adapter {:?} ({}) limits below renderer contract: {}",
                info.backend,
                info.name,
                describe_renderer_limit_shortfall(&required, &supported)
            ));
        }
        Ok(())
    }
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        Self::new_for_profile(device, ShaderProfile::Full).await
    }
    pub async fn new_for_profile(
        device: &wgpu::Device,
        profile: ShaderProfile,
    ) -> Result<Self, String> {
        Self::new_for_graph(device, profile, TransportKind::Direct).await
    }
    pub async fn new_for_graph(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: TransportKind,
    ) -> Result<Self, String> {
        Self::new_reporting(device, profile, kind, &ShaderProgress::default()).await
    }
    pub async fn new_reporting(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: TransportKind,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_reporting_with_overrides(device, profile, kind, progress, &[], false, None).await
    }

    /// Single staged module compile with unchanged bind layouts (progressive canonical publish).
    pub async fn compile_stage_reporting(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: TransportKind,
        stage_id: &str,
        progress: &ShaderProgress,
        source: &'static str,
    ) -> Result<(String, wgpu::ComputePipeline, bool, u32), String> {
        if kind != TransportKind::Direct {
            return Err("Progressive canonical compile supports Direct prepare only".into());
        }
        let graph = profile.graph(kind.id())?;
        let stride = graph["bytesPerPixel"]
            .as_u64()
            .ok_or("Missing Direct record stride")?;
        if stride == 0 || stride % 16 != 0 {
            return Err("Invalid Direct scratch stride".into());
        }
        let descriptors = graph["stages"]
            .as_array()
            .ok_or("Missing Direct stage order")?;
        let descriptor = descriptors
            .iter()
            .find(|d| d["id"].as_str() == Some(stage_id))
            .ok_or("Missing Direct stage")?;
        let entry = descriptor["entryPoint"]
            .as_str()
            .ok_or("Missing Direct entry")?;
        let readonly = descriptor["readonly"]
            .as_bool()
            .ok_or("Missing Direct scratch access")?;
        let depth = descriptor
            .get("workgroupsZ")
            .map_or(Some(1), |v| v.as_u64())
            .and_then(|v| u32::try_from(v).ok())
            .filter(|d| {
                *d > 0 && *d <= device.limits().max_compute_workgroups_per_dimension
            })
            .ok_or("Invalid Direct dispatch depth")?;
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let scene_layout = create_scene_bind_group_layout_with_relief(
            device,
            wgpu::ShaderStages::COMPUTE,
            profile.capabilities().global_relief,
        );
        let specs = pro_resources::image_bindings(kind.id())?;
        let target_entries = pro_resources::layout_entries(&specs);
        let target_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("pro-direct-targets"),
            entries: &target_entries,
        });
        let scratch_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("pro-direct-scratch"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage {
                            read_only: readonly,
                        },
                        has_dynamic_offset: false,
                        min_binding_size: NonZeroU64::new(stride),
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: true,
                        min_binding_size: NonZeroU64::new(16),
                    },
                    count: None,
                },
            ],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("pro-direct-layout"),
            bind_group_layouts: &[&scene_layout, &target_layout, &scratch_layout],
            push_constant_ranges: &[],
        });
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("Direct stage {stage_id} layouts: {error}"));
        }
        let start = std::time::Instant::now();
        progress.start(stage_id);
        log::info!("compiling {stage_id} profile={}", profile.id());
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(stage_id),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(stage_id),
            layout: Some(&layout),
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        });
        if let Some(error) = device.pop_error_scope().await {
            progress.failed(stage_id);
            return Err(format!("Direct stage {stage_id}: {error}"));
        }
        progress.ready(stage_id);
        log::info!(
            "ready {stage_id} ({:.0}ms)",
            start.elapsed().as_secs_f64() * 1000.0
        );
        Ok((
            stage_id.to_string(),
            pipeline,
            readonly,
            depth,
        ))
    }

    pub fn replace_stage_pipeline(
        &mut self,
        stage_id: &str,
        pipeline: wgpu::ComputePipeline,
        readonly: bool,
        depth: u32,
    ) -> Result<(), String> {
        let stage = self
            .stages
            .iter_mut()
            .find(|s| s.id == stage_id)
            .ok_or("Missing Direct stage to replace")?;
        if stage.readonly != readonly || stage.depth != depth {
            return Err("Canonical Direct stage metadata mismatch".into());
        }
        stage.pipeline = pipeline;
        Ok(())
    }

    /// Opt-in QA only: production graph with one staged Direct module substituted.
    #[cfg(test)]
    pub async fn new_for_qa_direct_prepare_wgsl(
        device: &wgpu::Device,
        profile: ShaderProfile,
        prepare_source: &'static str,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_reporting_with_overrides(
            device,
            profile,
            TransportKind::Direct,
            progress,
            &[("directPrepare", prepare_source)],
            false,
            None,
        )
        .await
    }

    #[cfg(test)]
    pub async fn new_for_qa_cooperative_specular(
        device: &wgpu::Device,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_reporting_with_overrides(
            device, ShaderProfile::WorldDryRelief, TransportKind::Specular, progress,
            &[("specularSolarLighting", include_str!("../../shaders/generated/qa/cooperative-native-solar-remainder.wgsl"))],
            true,
            None,
        ).await
    }

    /// Opt-in QA: production transport graph with per-stage WGSL substitutions (`&'static` sources).
    #[cfg(test)]
    pub async fn new_for_qa_transport_overrides(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: TransportKind,
        progress: &ShaderProgress,
        overrides: &[(&str, &'static str)],
    ) -> Result<Self, String> {
        Self::new_reporting_with_overrides(
            device, profile, kind, progress, overrides, false, None,
        )
        .await
    }

    #[cfg(test)]
    pub async fn new_for_qa_reconstructed_glass(
        device: &wgpu::Device,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_reporting_with_overrides(
            device, ShaderProfile::WorldDryRelief, TransportKind::Glass, progress,
            &[
                ("glassPrepare", include_str!("../../shaders/generated/qa/reconstructed-glass-prepare.wgsl")),
                ("glassExpand", include_str!("../../shaders/generated/qa/reconstructed-glass-expand.wgsl")),
                ("glassLighting", include_str!("../../shaders/generated/qa/reconstructed-glass-lighting.wgsl")),
                ("glassSolarLighting", include_str!("../../shaders/generated/qa/reconstructed-glass-solar-lighting.wgsl")),
                ("glassCompose", include_str!("../../shaders/generated/qa/reconstructed-glass-compose.wgsl")),
            ],
            false,
            Some(912),
        ).await
    }

    pub(crate) async fn new_reporting_with_overrides(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: TransportKind,
        progress: &ShaderProgress,
        overrides: &[(&str, &'static str)],
        cooperative_sky: bool,
        stride_override: Option<u64>,
    ) -> Result<Self, String> {
        if !device.features().contains(Self::required_features()) {
            return Err("Device does not meet shared Direct storage requirements".into());
        }
        let graph = profile.graph(kind.id())?;
        let canonical_stride = graph["bytesPerPixel"]
            .as_u64()
            .ok_or("Missing Direct record stride")?;
        let stride = stride_override.unwrap_or(canonical_stride);
        if stride == 0 || stride % 16 != 0 {
            return Err("Invalid Direct scratch stride".into());
        }
        let descriptors = graph["stages"]
            .as_array()
            .ok_or("Missing Direct stage order")?;
        if descriptors.is_empty() {
            return Err("Empty Direct graph".into());
        }
        if stride_override.is_some() && (kind != TransportKind::Glass || canonical_stride != 1104
            || descriptors.len() != overrides.len()
            || !descriptors.iter().all(|d| overrides.iter().filter(|(id, _)| d["id"].as_str() == Some(*id)).count() == 1))
        {
            return Err("Glass scratch override requires all dry stages".into());
        }
        // Validate fallible metadata before opening a GPU error scope.
        let specs = pro_resources::image_bindings(kind.id())?;
        if device.limits().max_storage_textures_per_shader_stage < specs.len() as u32 {
            return Err("Device cannot bind selected transport graph".into());
        }
        let writes = specs
            .iter()
            .filter(|s| s.access == wgpu::StorageTextureAccess::WriteOnly)
            .collect::<Vec<_>>();
        if writes.len() != 1 || writes[0].binding < 4 {
            return Err("Tiled transport requires one non-primary output".into());
        }
        let output_binding = writes[0].binding;
        let output_format = writes[0].format;
        let target_entries = pro_resources::layout_entries(&specs);
        let mut descriptors = descriptors
            .iter()
            .map(|descriptor| {
                let file = descriptor["file"].as_str().ok_or("Missing Direct source")?;
                let id = descriptor["id"]
                    .as_str()
                    .ok_or("Missing Direct stage id")?
                    .to_string();
                let source = match overrides.iter().find(|(stage_id, _)| *stage_id == id) {
                    Some((_, src)) => *src,
                    None => profile.source(file)?,
                };
                let entry = descriptor["entryPoint"]
                    .as_str()
                    .ok_or("Missing Direct entry")?;
                let readonly = descriptor["readonly"]
                    .as_bool()
                    .ok_or("Missing Direct scratch access")?;
                let depth = descriptor
                    .get("workgroupsZ")
                    .map_or(Some(1), |v| v.as_u64())
                    .and_then(|v| u32::try_from(v).ok())
                    .filter(|d| {
                        *d > 0 && *d <= device.limits().max_compute_workgroups_per_dimension
                    })
                    .ok_or("Invalid Direct dispatch depth")?;
                Ok((id, source, entry, readonly, depth))
            })
            .collect::<Result<Vec<_>, String>>()?;
        if cooperative_sky {
            let index = descriptors.iter().position(|stage| stage.0 == "specularSolarLighting")
                .ok_or("Missing dry Specular solar stage")?;
            if kind != TransportKind::Specular || profile != ShaderProfile::WorldDryRelief
                || stride != 384 || descriptors[index].3 || descriptors[index].4 != 1
            {
                return Err("Cooperative Specular QA requires the compact dry relief graph".into());
            }
            descriptors.insert(index, (
                "specularCooperativeSky".into(),
                include_str!("../../shaders/generated/qa/cooperative-native-sky.wgsl"),
                "specularCooperativeSkyMain", false, 1,
            ));
        }
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let scene_layout = create_scene_bind_group_layout_with_relief(
            device,
            wgpu::ShaderStages::COMPUTE,
            profile.capabilities().global_relief,
        );
        let target_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("pro-direct-targets"),
            entries: &target_entries,
        });
        let scratch_layouts = [false, true].map(|readonly| {
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("pro-direct-scratch"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::COMPUTE,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Storage {
                                read_only: readonly,
                            },
                            has_dynamic_offset: false,
                            min_binding_size: NonZeroU64::new(stride),
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::COMPUTE,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Uniform,
                            has_dynamic_offset: true,
                            min_binding_size: NonZeroU64::new(16),
                        },
                        count: None,
                    },
                ],
            })
        });
        let layouts = scratch_layouts.each_ref().map(|s| {
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("pro-direct-layout"),
                bind_group_layouts: &[&scene_layout, &target_layout, s],
                push_constant_ranges: &[],
            })
        });
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("Direct layouts: {error}"));
        }
        let mut stages = Vec::new();
        for (id, source, entry, readonly, depth) in descriptors {
            let start = std::time::Instant::now();
            progress.start(&id);
            log::info!("compiling {id} profile={}", profile.id());
            device.push_error_scope(wgpu::ErrorFilter::Validation);
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(&id),
                source: wgpu::ShaderSource::Wgsl(source.into()),
            });
            let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(&id),
                layout: Some(&layouts[readonly as usize]),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            });
            if let Some(error) = device.pop_error_scope().await {
                progress.failed(&id);
                return Err(format!("Direct stage {id}: {error}"));
            }
            progress.ready(&id);
            log::info!(
                "ready {id} ({:.0}ms)",
                start.elapsed().as_secs_f64() * 1000.0
            );
            stages.push(Stage {
                id,
                pipeline,
                readonly,
                depth,
            });
        }
        Ok(Self {
            owner: Arc::new(()),
            scene_layout,
            target_layout,
            scratch_layouts,
            stages,
            stride,
            output_format,
            profile,
            kind,
            specs,
            output_binding,
        })
    }
    pub fn create_targets(
        &self,
        device: &wgpu::Device,
        primary: &ProTraceTargets,
        tile_extent: u32,
    ) -> Result<ProDirectTargets, String> {
        if self.kind != TransportKind::Direct {
            return Err("Non-Direct transport requires its explicit input images".into());
        }
        self.create_targets_with_inputs(device, primary, tile_extent, &[])
    }
    pub fn create_targets_with_inputs(
        &self,
        device: &wgpu::Device,
        primary: &ProTraceTargets,
        tile_extent: u32,
        inputs: &[(u32, &wgpu::Texture)],
    ) -> Result<ProTransportTargets, String> {
        if inputs.iter().any(|(b, _)| *b == self.output_binding) {
            return Err("Transport input aliases its output binding".into());
        }
        let (width, height) = primary.dimensions();
        let limits = device.limits();
        let base = plan(
            width,
            height,
            tile_extent,
            self.stride,
            limits.min_uniform_buffer_offset_alignment,
            limits.max_storage_buffer_binding_size as u64,
            limits.max_buffer_size,
        )?;
        let output = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("pro-direct-lit"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: self.output_format,
            usage: wgpu::TextureUsages::STORAGE_BINDING
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::COPY_DST
                | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let mut images = inputs.to_vec();
        images.push((self.output_binding, &output));
        let group =
            pro_resources::bind_images(device, &self.target_layout, &self.specs, primary, &images)?;
        let scratch = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("pro-direct-bounded-scratch"),
            size: base.scratch_bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Ok(ProTransportTargets {
            owner: self.owner.clone(),
            width,
            height,
            tile_extent,
            output,
            _view: view,
            group,
            scratch,
            plans: HashMap::new(),
        })
    }
    pub fn encode(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &mut ProDirectTargets,
    ) -> Result<(), String> {
        self.encode_profiled(device, encoder, view, targets, None)
    }

    pub fn encode_profiled(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &mut ProDirectTargets,
        profile: Option<&super::frame_profile::FrameProfile>,
    ) -> Result<(), String> {
        if !Arc::ptr_eq(&self.owner, &targets.owner) {
            return Err("Direct targets belong to another pipeline owner".into());
        }
        self.profile.validate(view.requirements())?;
        if !self.profile.capabilities().primary_water && view.water_mutable() {
            return Err("Water-free Direct requires a water-free buffer owner".into());
        }
        let rect = view.rectangle();
        rect.validate(targets.width, targets.height)?;
        let key = (rect.width, rect.height);
        if !targets.plans.contains_key(&key) {
            let limits = device.limits();
            let next = plan(
                rect.width,
                rect.height,
                targets.tile_extent,
                self.stride,
                limits.min_uniform_buffer_offset_alignment,
                limits.max_storage_buffer_binding_size as u64,
                limits.max_buffer_size,
            )?;
            if next.scratch_bytes > targets.scratch.size() {
                return Err("Direct view exceeds owned scratch".into());
            }
            let parameters = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("pro-direct-tile-parameters"),
                contents: &next.parameter_bytes,
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let groups = self.scratch_layouts.each_ref().map(|layout| {
                device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("pro-direct-tile-view"),
                    layout,
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: targets.scratch.as_entire_binding(),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                                buffer: &parameters,
                                offset: 0,
                                size: NonZeroU64::new(16),
                            }),
                        },
                    ],
                })
            });
            // Dropped bind groups remain retained by already recorded GPU commands.
            if targets.plans.len() >= 8 {
                targets.plans.clear();
            }
            targets.plans.insert(
                key,
                PlanResources {
                    plan: next,
                    _parameters: parameters,
                    groups,
                },
            );
        }
        let resources = &targets.plans[&key];
        let profile = profile.filter(|p| {
            self.kind == TransportKind::Glass
                && glass_stage_attribution_ready(&self.stages)
                && p.glass_admits(resources.plan.tiles.len(), self.stages.len())
        });
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("direct-tiled-light-transport"),
            timestamp_writes: None,
        });
        pass.set_bind_group(0, view.scene_bind_group(), &[]);
        pass.set_bind_group(1, &targets.group, &[]);
        for tile in &resources.plan.tiles {
            for stage in &self.stages {
                let timing = if self.kind == TransportKind::Glass {
                    profile.and_then(|p| p.glass_pair(&stage.id))
                } else {
                    None
                };
                if let Some((queries, start)) = timing {
                    pass.write_timestamp(queries, start);
                }
                pass.set_pipeline(&stage.pipeline);
                pass.set_bind_group(
                    2,
                    &resources.groups[stage.readonly as usize],
                    &[tile.dynamic_offset],
                );
                let [width, height] = tile.extent;
                let (x, y) = if stage.id == "specularCooperativeSky" {
                    let x = width.div_ceil(4);
                    (x, (width * height).div_ceil(4).div_ceil(x))
                } else {
                    (width.div_ceil(8), height.div_ceil(8))
                };
                pass.dispatch_workgroups(x, y, stage.depth);
                if let Some((queries, start)) = timing {
                    pass.write_timestamp(queries, start + 1);
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod limit_contract_tests {
    use super::*;

    #[test]
    fn uniform_contract_is_abi_derived_not_default_64k() {
        assert_eq!(aggregate_uniform_binding_bytes(), 512);
        let limits = ProTransportPass::aggregate_limits();
        assert_eq!(limits.max_uniform_buffer_binding_size, 512);
        assert!(limits.max_uniform_buffer_binding_size < 16 * 1024);
        assert_eq!(
            limits.max_texture_dimension_2d,
            wgpu::Limits::default().max_texture_dimension_2d,
            "device request must not inherit downlevel 2048 presentation cap"
        );
    }

    #[test]
    fn sixteen_kib_uniform_adapter_meets_aggregate_contract() {
        let required = ProTransportPass::aggregate_limits();
        let supported = adapter_fixture_limits();
        assert!(required.check_limits(&supported));
    }

    #[test]
    fn missing_genuine_capability_is_reported() {
        let required = ProTransportPass::aggregate_limits();
        let mut supported = adapter_fixture_limits();
        supported.max_storage_textures_per_shader_stage = 6;
        let message = describe_renderer_limit_shortfall(&required, &supported);
        assert!(message.contains("max_storage_textures_per_shader_stage"));
    }

    #[test]
    fn dry_glass_manifest_stage_ids_match_frame_profile_buckets() {
        for id in [
            "glassPrepare",
            "glassExpand",
            "glassLighting",
            "glassSolarLighting",
            "glassCompose",
            "glassSkyLighting",
        ] {
            assert!(
                super::super::frame_profile::glass_stage_slot(id).is_some(),
                "{id}"
            );
        }
        assert!(super::super::frame_profile::glass_stage_slot("specularCooperativeSky").is_none());
        assert!(super::super::frame_profile::glass_stage_slot("directPrepare").is_none());
    }
}

#[cfg(test)]
#[path = "pro_direct_gpu_tests.rs"]
mod gpu_tests;
