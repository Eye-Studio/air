//! Shared tiled Direct transport. Geometry and all lighting remain shared WGSL.
use super::pipelines::create_scene_bind_group_layout;
use super::pro_trace::{ProTraceTargets, ProTraceView};
use super::shader_profile::ShaderProfile;
use super::transport_tile_plan::{plan, TilePlan};
use std::{collections::HashMap, num::NonZeroU64, sync::Arc};
use wgpu::util::DeviceExt;

struct Stage {
    id: String,
    pipeline: wgpu::ComputePipeline,
    readonly: bool,
    depth: u32,
}
pub struct ProDirectPass {
    owner: Arc<()>,
    scene_layout: wgpu::BindGroupLayout,
    target_layout: wgpu::BindGroupLayout,
    scratch_layouts: [wgpu::BindGroupLayout; 2],
    stages: Vec<Stage>,
    stride: u64,
    output_format: wgpu::TextureFormat,
    profile: ShaderProfile,
}
struct PlanResources {
    plan: TilePlan,
    _parameters: wgpu::Buffer,
    groups: [wgpu::BindGroup; 2],
}
pub struct ProDirectTargets {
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
impl ProDirectTargets {
    pub fn output(&self) -> &wgpu::Texture {
        &self.output
    }
}

fn resource_entries() -> Result<Vec<wgpu::BindGroupLayoutEntry>, String> {
    let json: serde_json::Value = serde_json::from_str(include_str!(
        "../../shaders/generated/ray-resource-contract.json"
    ))
    .map_err(|e| e.to_string())?;
    if json["schemaVersion"] != 1 || json["passLayouts"]["direct"] != "shade" {
        return Err("Unsupported Direct resource contract".into());
    }
    let mut entries = Vec::new();
    for item in json["layouts"]["shade"]
        .as_array()
        .ok_or("Missing Direct target contract")?
    {
        let binding = item["binding"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .ok_or("Invalid Direct binding")?;
        let texture = &item["storageTexture"];
        let format = match texture["format"].as_str() {
            Some("rgba32float") => wgpu::TextureFormat::Rgba32Float,
            Some("rgba16float") => wgpu::TextureFormat::Rgba16Float,
            _ => return Err("Unsupported Direct format".into()),
        };
        let access = match texture["access"].as_str() {
            Some("read-only") => wgpu::StorageTextureAccess::ReadOnly,
            Some("write-only") => wgpu::StorageTextureAccess::WriteOnly,
            _ => return Err("Unsupported Direct target access".into()),
        };
        if texture["viewDimension"] != "2d" {
            return Err("Unsupported Direct target dimension".into());
        }
        entries.push(wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::StorageTexture {
                access,
                format,
                view_dimension: wgpu::TextureViewDimension::D2,
            },
            count: None,
        });
    }
    if entries.len() != 5
        || entries
            .iter()
            .enumerate()
            .any(|(i, e)| e.binding != i as u32)
    {
        return Err("Direct target binding shape changed".into());
    }
    Ok(entries)
}

impl ProDirectPass {
    pub fn required_features() -> wgpu::Features {
        wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
    }
    pub fn required_limits() -> wgpu::Limits {
        wgpu::Limits {
            max_storage_textures_per_shader_stage: 5,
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
        if !device.features().contains(Self::required_features())
            || !Self::required_limits().check_limits(&device.limits())
        {
            return Err("Device does not meet shared Direct storage requirements".into());
        }
        let graph = profile.direct_graph()?;
        let stride = graph["bytesPerPixel"]
            .as_u64()
            .ok_or("Missing Direct record stride")?;
        if stride == 0 || stride % 16 != 0 {
            return Err("Invalid Direct scratch stride".into());
        }
        let descriptors = graph["stages"]
            .as_array()
            .ok_or("Missing Direct stage order")?;
        if descriptors.is_empty() {
            return Err("Empty Direct graph".into());
        }
        // Validate fallible metadata before opening a GPU error scope.
        let target_entries = resource_entries()?;
        let output_format = match target_entries[4].ty {
            wgpu::BindingType::StorageTexture {
                format,
                access: wgpu::StorageTextureAccess::WriteOnly,
                ..
            } => format,
            _ => return Err("Direct output must be a write-only storage texture".into()),
        };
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
        let scene_layout = create_scene_bind_group_layout(device, wgpu::ShaderStages::COMPUTE);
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
                return Err(format!("Direct stage {id}: {error}"));
            }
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
        })
    }
    pub fn create_targets(
        &self,
        device: &wgpu::Device,
        primary: &ProTraceTargets,
        tile_extent: u32,
    ) -> Result<ProDirectTargets, String> {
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
        let mut entries = primary
            .views()
            .iter()
            .enumerate()
            .map(|(i, v)| wgpu::BindGroupEntry {
                binding: i as u32,
                resource: wgpu::BindingResource::TextureView(v),
            })
            .collect::<Vec<_>>();
        entries.push(wgpu::BindGroupEntry {
            binding: 4,
            resource: wgpu::BindingResource::TextureView(&view),
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("pro-direct-targets"),
            layout: &self.target_layout,
            entries: &entries,
        });
        let scratch = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("pro-direct-bounded-scratch"),
            size: base.scratch_bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Ok(ProDirectTargets {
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
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("direct-tiled-light-transport"),
            timestamp_writes: None,
        });
        pass.set_bind_group(0, view.scene_bind_group(), &[]);
        pass.set_bind_group(1, &targets.group, &[]);
        for tile in &resources.plan.tiles {
            for stage in &self.stages {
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
            }
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "pro_direct_gpu_tests.rs"]
mod gpu_tests;
