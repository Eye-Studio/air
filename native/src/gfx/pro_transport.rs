//! Shared tiled transport owner for Direct, glass, specular and glossy graphs.
use super::pipelines::create_scene_bind_group_layout_with_relief;
use super::pro_resources::{self, ImageBinding};
use super::pro_trace::{ProTraceTargets, ProTraceView};
use super::shader_profile::ShaderProfile;
use super::shader_progress::ShaderProgress;
use super::transport_tile_plan::{plan, plan_fixed, TilePlan};
use std::{collections::HashMap, num::NonZeroU64, sync::Arc};
use wgpu::util::DeviceExt;

struct Stage {
    id: String,
    pipeline: wgpu::ComputePipeline,
    readonly: bool,
    depth: u32,
}
fn has_fixed_layout(graph: &serde_json::Value) -> bool {
    [graph, &graph["manifest"]].iter().any(|value|
        ["layoutKind", "fixedBindingBytes", "banks"].iter().any(|key| value.get(*key).is_some()))
}
fn graph_with_fixed_fallback(mut graph: serde_json::Value, profile: ShaderProfile,
    kind: TransportKind, max_binding: u64, max_buffer: u64) -> Result<serde_json::Value, String> {
    if has_fixed_layout(&graph) {
        if profile != ShaderProfile::Lab || kind != TransportKind::Specular {
            return Err("Fixed Specular source cannot select another scene/transport".into());
        }
        let supported = super::split_color_layout::SplitColorLayout::parse(&graph)
            .map(|layout| layout.bytes <= max_binding && layout.bytes <= max_buffer).unwrap_or(false);
        if !supported {
            log::warn!("Split-color capability/limit mismatch; using canonical compact source");
            graph = profile.graph("specular-dry-compact")?;
        }
    }
    Ok(graph)
}

// Compact dry records have one invocation per leaf. Materializing aggregates
// avoids an Adreno compiler failure without changing lighting or buffer layout.
fn compact_leaf_source(id: &str, source: &str, compact_base: bool) -> Result<String, String> {
    let rewritten = if id == "specularLighting" || id == "specularSolarLighting" {
        let function = if id == "specularLighting" { "specularLightLeaf" } else { "specularSolarLight" };
        let old = format!("let leaf = specularStageRecords[recordIndex].leaf;\n  specularStageRecords[recordIndex].leaf.color = {function}(leaf, false);");
        let new = format!("var leaf = specularStageRecords[recordIndex].leaf;\n  let color = {function}(leaf, false);\n  leaf.color = color;\n  specularStageRecords[recordIndex].leaf = leaf;");
        if source.matches(&old).count() != 1 { return Err(format!("Unexpected compact leaf store in {id}")); }
        source.replace(&old, &new)
    } else if id == "specularCompose" {
        const REFLECTION_HELPER: &str = r#"fn specularCompactReflectionColor(pixel: SpecularCompactPixel) -> vec3f {
  let base = pixel.base;
  var color = pixel.leaf.color;
  color = attenuatePrimaryWater(base.reflOrigin, pixel.leaf.hit, color);
  return attenuatePrimaryWater(base.camPos, base.primaryHit, color);
}"#;
        const MIX_HELPER: &str = r#"fn specularCompactMix(pixel: SpecularCompactPixel) -> vec3f {
  let base = pixel.base;
  if (base.applyReflection < 0.5) { return base.baseColor; }
  let reflColor = specularCompactReflectionColor(pixel);
  return mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);
}"#;
        const DRY_COMPACT_REFLECTION_HELPER: &str = r#"fn specularCompactReflectionColor(pixel: SpecularCompactPixel) -> vec3f {
  return pixel.leaf.color;
}"#;
        let reflection_helper = if compact_base { DRY_COMPACT_REFLECTION_HELPER } else { REFLECTION_HELPER };
        if !source.contains(reflection_helper) || !source.contains(MIX_HELPER) {
            return Err("Unexpected compact Compose lighting helpers".into());
        }
        let guard = "if (recordIndex >= arrayLength(&specularStageRecords)) { return; }";
        if source.matches(guard).count() != 1
            || source.matches("color = specularCompactMix(specularStageRecords[recordIndex]);").count() != 1 {
            return Err("Unexpected compact Compose source".into());
        }
        let source = source.replace("specularStageRecords[recordIndex]", "record");
        let source = source.replace(guard, &format!("{guard}\n  let record = specularStageRecords[recordIndex];"));
        let attenuation = if compact_base { "" } else {
            "reflColor = attenuatePrimaryWater(base.reflOrigin, record.leaf.hit, reflColor);\n      reflColor = attenuatePrimaryWater(base.camPos, base.primaryHit, reflColor);"
        };
        source.replace("color = specularCompactMix(record);", &format!("let base = record.base;\n    color = base.baseColor;\n    if (!(base.applyReflection < 0.5)) {{\n      var reflColor = record.leaf.color;\n      {attenuation}\n      color = mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);\n    }}"))
    } else { source.to_string() };
    Ok(rewritten)
}

const MAX_EXECUTION_STAGES: usize = 128;

fn execution_order(graph: &serde_json::Value) -> Result<Vec<usize>, String> {
    let descriptors = graph["stages"]
        .as_array()
        .ok_or("Missing Direct stage order")?;
    if descriptors.is_empty() || descriptors.len() > MAX_EXECUTION_STAGES {
        return Err("Direct stage catalog must contain 1..=128 stages".into());
    }
    let mut catalog = HashMap::new();
    for (index, descriptor) in descriptors.iter().enumerate() {
        let id = descriptor["id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or("Invalid Direct stage id")?;
        if catalog.insert(id, index).is_some() {
            return Err(format!("Duplicate Direct stage id: {id}"));
        }
    }
    let manifest = graph.get("manifest");
    if manifest.is_some_and(|value| !value.is_object()) {
        return Err("Invalid Direct manifest".into());
    }
    let Some(execution) = manifest.and_then(|value| value.get("executionStageIds")) else {
        return Ok((0..descriptors.len()).collect());
    };
    let execution = execution
        .as_array()
        .ok_or("Invalid Direct execution stage order")?;
    if execution.is_empty() || execution.len() > MAX_EXECUTION_STAGES {
        return Err("Direct execution order must contain 1..=128 stages".into());
    }
    let mut used = vec![false; descriptors.len()];
    let mut order = Vec::with_capacity(execution.len());
    for value in execution {
        let id = value
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or("Invalid Direct execution stage id")?;
        let index = *catalog
            .get(id)
            .ok_or_else(|| format!("Unknown Direct execution stage: {id}"))?;
        used[index] = true;
        order.push(index);
    }
    if used.contains(&false) {
        return Err("Direct execution order omits a catalog stage".into());
    }
    Ok(order)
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

enum ScratchLayout {
    Records(u64),
    Fixed(super::split_color_layout::SplitColorLayout),
}
impl ScratchLayout {
    fn binding_minimum(&self) -> u64 {
        match self { Self::Records(stride) => *stride, Self::Fixed(layout) => layout.bytes }
    }
    fn plan(&self, width: u32, height: u32, tile: u32, limits: &wgpu::Limits) -> Result<TilePlan, String> {
        match self {
            Self::Records(stride) => plan(width, height, tile, *stride,
                limits.min_uniform_buffer_offset_alignment, limits.max_storage_buffer_binding_size as u64, limits.max_buffer_size),
            Self::Fixed(layout) => plan_fixed(width, height, tile, layout.bytes, layout.capacity,
                limits.min_uniform_buffer_offset_alignment, limits.max_storage_buffer_binding_size as u64, limits.max_buffer_size),
        }
    }
}

pub struct ProTransportPass {
    owner: Arc<()>,
    scene_layout: wgpu::BindGroupLayout,
    target_layout: wgpu::BindGroupLayout,
    scratch_layouts: [wgpu::BindGroupLayout; 2],
    stages: Vec<Stage>,
    execution_order: Vec<usize>,
    storage: ScratchLayout,
    output_format: wgpu::TextureFormat,
    profile: ShaderProfile,
    kind: TransportKind,
    specs: Vec<ImageBinding>,
    output_binding: u32,
    density: Option<std::cell::RefCell<super::specular_density::DensityProbe>>,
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
    #[cfg(test)]
    pub(super) fn scratch_bytes(&self) -> u64 { self.scratch.size() }
    #[cfg(test)]
    pub(super) fn poison_scratch(&self, queue: &wgpu::Queue, bits: u32) {
        queue.write_buffer(&self.scratch, 0, &bits.to_le_bytes().repeat(self.scratch.size() as usize / 4));
    }
    pub fn output(&self) -> &wgpu::Texture {
        &self.output
    }
}

impl ProTransportPass {
    #[cfg(test)]
    pub(super) fn is_split_color(&self) -> bool { matches!(self.storage, ScratchLayout::Fixed(_)) }
    pub(super) fn validate_view(&self, view: &ProTraceView) -> Result<(), String> {
        self.profile.validate(view.requirements())?;
        if !self.profile.capabilities().primary_water && view.water_mutable() {
            return Err("Water-free Direct requires a water-free buffer owner".into());
        }
        if matches!(self.storage, ScratchLayout::Fixed(_)) {
            let requirements = view.requirements();
            if view.profile() != ShaderProfile::Lab || requirements.world_geometry || requirements.primary_water
                || view.water_mutable() {
                return Err("Split-color requires captured immutable dry Lab owner".into());
            }
        }
        Ok(())
    }
    #[cfg(test)]
    pub(super) fn omit_solar_negative_control(&mut self) {
        self.execution_order.retain(|&i| self.stages[i].id != "specularSolarLighting");
    }
    pub fn required_features() -> wgpu::Features {
        wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
    }
    pub fn required_limits() -> wgpu::Limits {
        wgpu::Limits {
            max_storage_textures_per_shader_stage: 5,
            ..Default::default()
        }
    }
    pub fn aggregate_limits() -> wgpu::Limits {
        wgpu::Limits {
            max_storage_textures_per_shader_stage: 7,
            ..Default::default()
        }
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
        if !device.features().contains(Self::required_features()) {
            return Err("Device does not meet shared Direct storage requirements".into());
        }
        let mut graph = graph_with_fixed_fallback(profile.graph(kind.id())?, profile, kind,
            u64::from(device.limits().max_storage_buffer_binding_size), device.limits().max_buffer_size)?;
        if cfg!(target_os = "android") && profile == ShaderProfile::Lab && kind == TransportKind::Specular
            && graph["layoutKind"] != "split-color-v1" {
            graph["compactLeafWorkaround"] = true.into();
        }
        Self::compile_graph(device, profile, kind, progress, graph).await
    }
    pub(super) async fn compile_graph(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: TransportKind,
        progress: &ShaderProgress,
        graph: serde_json::Value,
    ) -> Result<Self, String> {
        let execution_order = execution_order(&graph)?;
        let density_requested = cfg!(target_os = "android")
            && option_env!("AIR_ANDROID_SPECULAR_DENSITY") == Some("1")
            && profile == ShaderProfile::Lab && kind == TransportKind::Specular;
        let banked = has_fixed_layout(&graph);
        let storage = if banked {
            if profile != ShaderProfile::Lab || kind != TransportKind::Specular {
                return Err("Split-color requires Lab Specular".into());
            }
            let layout = super::split_color_layout::SplitColorLayout::parse(&graph)?;
            if layout.bytes > u64::from(device.limits().max_storage_buffer_binding_size)
                || layout.bytes > device.limits().max_buffer_size {
                return Err("Split-color fixed binding exceeds device limits".into());
            }
            ScratchLayout::Fixed(layout)
        } else {
            let stride = graph["bytesPerPixel"].as_u64().ok_or("Missing Direct record stride")?;
            if stride == 0 || stride % 16 != 0 { return Err("Invalid Direct scratch stride".into()); }
            ScratchLayout::Records(stride)
        };
        let stride = graph["bytesPerPixel"].as_u64();
        let compact_leaf_workaround = graph["compactLeafWorkaround"].as_bool().unwrap_or(false);
        let compact_base = graph["dryCompactBase"].as_bool().unwrap_or(false);
        if compact_base && (profile != ShaderProfile::Lab || kind != TransportKind::Specular
            || graph["id"] != "specular-dry-compact"
            || graph["params"]["dryWaterSource"] != true
            || graph["params"]["primaryWater"] != false
            || graph["manifest"]["layouts"]["SpecularStageBase"]["stride"] != 64
            || graph["manifest"]["layouts"]["SpecularCompactPixel"]["stride"] != 256
            || stride != Some(256)) {
            return Err("Invalid sealed dry compact Specular ABI".into());
        }
        if compact_leaf_workaround && (profile != ShaderProfile::Lab || kind != TransportKind::Specular
            || banked || stride != Some(if compact_base { 256 } else { 384 })) {
            return Err("Compact leaf workaround requires admitted dry Lab Specular ABI".into());
        }
        if density_requested {
            let field = |record: &str, name: &str| -> Option<u64> {
                graph["manifest"]["layouts"][record]["members"].as_array()?
                    .iter().find(|m| m["name"] == name)?["offset"].as_u64()
            };
            if !compact_base || stride != Some(256)
                || field("SpecularCompactPixel", "isSpecular") != Some(0)
                || field("SpecularCompactPixel", "base") != Some(16)
                || field("SpecularStageBase", "applyReflection") != Some(0)
                || field("SpecularCompactPixel", "leaf") != Some(80)
                || field("SpecularContinuationLeaf", "hit") != Some(32)
                || field("Hit", "t") != Some(0) {
                return Err("Density diagnostic requires exact sealed compact256 ABI".into());
            }
        }
        let descriptors = graph["stages"]
            .as_array()
            .ok_or("Missing Direct stage order")?;
        if descriptors.is_empty() {
            return Err("Empty Direct graph".into());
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
        let descriptors = descriptors
            .iter()
            .map(|descriptor| {
                let file = descriptor["file"].as_str().ok_or("Missing Direct source")?;
                let source = profile.source(file)?;
                let id = descriptor["id"]
                    .as_str()
                    .ok_or("Missing Direct stage id")?
                    .to_string();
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
                            min_binding_size: NonZeroU64::new(storage.binding_minimum()),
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
            let source = if compact_leaf_workaround {
                compact_leaf_source(&id, source, compact_base)?
            } else { source.to_string() };
            if super::frame_profile::requested() {
                use sha2::{Digest, Sha256};
                log::info!("transport-source graph={} layout={} stage={} bytes={} sha256={:x}",
                    graph["id"].as_str().unwrap_or("unknown"),
                    graph["layoutKind"].as_str().unwrap_or("aos"), id, source.len(),
                    Sha256::digest(source.as_bytes()));
            }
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
        let density = if density_requested {
            Some(std::cell::RefCell::new(super::specular_density::DensityProbe::new(device, stride.ok_or("Density requires records")?).await?))
        } else { None };
        Ok(Self {
            owner: Arc::new(()),
            scene_layout,
            target_layout,
            scratch_layouts,
            stages,
            execution_order,
            storage,
            output_format,
            profile,
            kind,
            specs,
            output_binding,
            density,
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
        let base = self.storage.plan(width, height, tile_extent, &limits)?;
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
        self.validate_view(view)?;
        let rect = view.rectangle();
        rect.validate(targets.width, targets.height)?;
        let key = (rect.width, rect.height);
        if !targets.plans.contains_key(&key) {
            let limits = device.limits();
            let next = self.storage.plan(rect.width, rect.height, targets.tile_extent, &limits)?;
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
        if let Some(diagnostic) = &self.density {
            if rect.offset_x != 0 || rect.width != targets.width || rect.height != targets.height {
                return Err("Density diagnostic requires one full-frame view".into());
            }
            let mut diagnostic = diagnostic.borrow_mut();
            diagnostic.poll(device);
            if diagnostic.begin_frame(device, rect.width, rect.height,
                &resources.plan.tiles, device.limits().min_uniform_buffer_offset_alignment,
                &targets.scratch)? {
                // Diagnostic frame only: end each tile's normal pass before
                // reading scratch, and count before the next tile reuses it.
                for (tile_index, tile) in resources.plan.tiles.iter().enumerate() {
                    {
                        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                            label: Some("density-diagnostic-normal-tile"), timestamp_writes: None,
                        });
                        pass.set_bind_group(0, view.scene_bind_group(), &[]);
                        pass.set_bind_group(1, &targets.group, &[]);
                        for &index in &self.execution_order {
                            let stage = &self.stages[index];
                            pass.set_pipeline(&stage.pipeline);
                            pass.set_bind_group(2, &resources.groups[stage.readonly as usize], &[tile.dynamic_offset]);
                            pass.dispatch_workgroups(tile.extent[0].div_ceil(8), tile.extent[1].div_ceil(8), stage.depth);
                        }
                    }
                    diagnostic.encode_tile(encoder, tile_index)?;
                }
                diagnostic.finish_frame(encoder)?;
                return Ok(());
            }
        }
        let profile = profile.filter(|p| {
            (self.kind == TransportKind::Glass || self.kind == TransportKind::Specular)
                && p.details_for_specular(self.kind == TransportKind::Specular)
                && self.stages
                .iter()
                .all(|stage| super::frame_profile::glass_stage_slot(&stage.id).is_some())
                && p.glass_admits(resources.plan.tiles.len(), self.execution_order.len())
        });
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("direct-tiled-light-transport"),
            timestamp_writes: None,
        });
        pass.set_bind_group(0, view.scene_bind_group(), &[]);
        pass.set_bind_group(1, &targets.group, &[]);
        for tile in &resources.plan.tiles {
            for &index in &self.execution_order {
                let stage = &self.stages[index];
                let timing = if self.kind == TransportKind::Glass || self.kind == TransportKind::Specular {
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
                pass.dispatch_workgroups(
                    tile.extent[0].div_ceil(8),
                    tile.extent[1].div_ceil(8),
                    stage.depth,
                );
                if let Some((queries, start)) = timing {
                    pass.write_timestamp(queries, start + 1);
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "pro_transport_schedule_tests.rs"]
mod schedule_tests;

#[cfg(test)]
mod fixed_fallback_tests {
    use super::*;
    #[test]
    fn fixed_graph_admission_and_dense_fallback_are_explicit_before_allocation() {
        let graph = ShaderProfile::Lab.graph("specular-split-color").unwrap();
        let resolve = |g, binding, buffer| graph_with_fixed_fallback(g, ShaderProfile::Lab,
            TransportKind::Specular, binding, buffer).unwrap();
        assert_eq!(resolve(graph.clone(),4194304,4194304)["id"], "specular-split-color");
        for (binding, buffer) in [(4194303,4194304),(4194304,4194303)] {
            let fallback = resolve(graph.clone(),binding,buffer);
            assert_eq!(fallback["id"], "specular-dry-compact");
            assert_eq!(fallback["bytesPerPixel"],256);
            assert!(fallback.get("layoutKind").is_none());
        }
        let mut malformed = graph.clone(); malformed["manifest"]["banks"][1]["offset"] = 0.into();
        assert_eq!(resolve(malformed,4194304,4194304)["id"], "specular-dry-compact");
        assert!(graph_with_fixed_fallback(graph, ShaderProfile::WorldDry, TransportKind::Specular,
            4194304,4194304).is_err());
    }
}

#[cfg(test)]
#[path = "pro_direct_gpu_tests.rs"]
mod gpu_tests;
