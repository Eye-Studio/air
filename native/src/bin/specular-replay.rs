//! Replays captured submitted WGSL/resources, not regenerated game shaders.
#[path = "specular-replay/capture_io.rs"]
mod capture_io;
#[path = "specular-replay/output_diagnostics.rs"]
mod output_diagnostics;
#[path = "specular-replay/stage_probe.rs"]
mod stage_probe;
#[path = "specular-replay/sky_probe.rs"]
mod sky_probe;
#[path = "specular-replay/solar_source.rs"]
mod solar_source;
#[path = "specular-replay/query_probe.rs"]
mod query_probe;
#[path = "../gfx/dxc_discovery.rs"]
mod dxc_discovery;
#[path = "../gfx/instance.rs"]
mod instance_policy;

// Exercise the exact vendor admission helpers without copying their logic.
#[cfg(test)]
#[path = "../../vendor/wgpu-hal/src/vulkan/air_pipeline_ir.rs"]
mod air_pipeline_ir;
#[cfg(test)]
#[path = "../../vendor/wgpu-hal/src/dx12/air_compile_timing.rs"]
mod air_compile_timing;
#[cfg(test)]
#[path = "../../vendor/wgpu-hal/src/dx12/air_compile_artifacts.rs"]
mod air_compile_artifacts;

use capture_io::Capture;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, error::Error, io::{Read, Write}, num::NonZeroU64, path::{Path, PathBuf}, time::Instant};
type Result<T> = std::result::Result<T, Box<dyn Error>>;
fn n(v: &Value) -> Result<u32> {
    Ok(u32::try_from(v.as_u64().ok_or("Expected u32")?)?)
}
fn s(v: &Value) -> Result<&str> {
    v.as_str().ok_or_else(|| "Expected string".into())
}
fn format(v: &Value) -> Result<wgpu::TextureFormat> {
    Ok(match s(v)? {
        "rgba8unorm" => wgpu::TextureFormat::Rgba8Unorm,
        "rgba8unorm-srgb" => wgpu::TextureFormat::Rgba8UnormSrgb,
        "rgba16float" => wgpu::TextureFormat::Rgba16Float,
        "rgba32float" => wgpu::TextureFormat::Rgba32Float,
        "r32float" => wgpu::TextureFormat::R32Float,
        _ => return Err("Unsupported captured texture format".into()),
    })
}
fn texel_bytes(v: &Value) -> Result<u32> {
    Ok(match s(v)? {
        "rgba16float" => 8,
        "rgba32float" => 16,
        _ => 4,
    })
}
fn layout_entry(v: &Value) -> Result<wgpu::BindGroupLayoutEntry> {
    let ty = if v.get("buffer").is_some() {
        let b = &v["buffer"];
        wgpu::BindingType::Buffer {
            ty: match b["type"].as_str().unwrap_or("uniform") {
                "uniform" => wgpu::BufferBindingType::Uniform,
                "storage" => wgpu::BufferBindingType::Storage { read_only: false },
                "read-only-storage" => wgpu::BufferBindingType::Storage { read_only: true },
                _ => return Err("Unknown buffer layout".into()),
            },
            has_dynamic_offset: b["hasDynamicOffset"].as_bool().unwrap_or(false),
            min_binding_size: NonZeroU64::new(b["minBindingSize"].as_u64().unwrap_or(0)),
        }
    } else if v.get("storageTexture").is_some() {
        let t = &v["storageTexture"];
        if t["viewDimension"].as_str().unwrap_or("2d") != "2d" {
            return Err("Only 2d storage supported".into());
        }
        wgpu::BindingType::StorageTexture {
            format: format(&t["format"])?,
            view_dimension: wgpu::TextureViewDimension::D2,
            access: match t["access"].as_str().unwrap_or("write-only") {
                "write-only" => wgpu::StorageTextureAccess::WriteOnly,
                "read-only" => wgpu::StorageTextureAccess::ReadOnly,
                "read-write" => wgpu::StorageTextureAccess::ReadWrite,
                _ => return Err("Unknown storage access".into()),
            },
        }
    } else if v.get("texture").is_some() {
        let t = &v["texture"];
        if t["viewDimension"].as_str().unwrap_or("2d") != "2d" {
            return Err("Only 2d sampled views supported".into());
        }
        wgpu::BindingType::Texture {
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: t["multisampled"].as_bool().unwrap_or(false),
            sample_type: match t["sampleType"].as_str().unwrap_or("float") {
                "float" => wgpu::TextureSampleType::Float { filterable: true },
                "unfilterable-float" => wgpu::TextureSampleType::Float { filterable: false },
                _ => return Err("Unsupported sample type".into()),
            },
        }
    } else if v.get("sampler").is_some() {
        wgpu::BindingType::Sampler(match v["sampler"]["type"].as_str().unwrap_or("filtering") {
            "filtering" => wgpu::SamplerBindingType::Filtering,
            "non-filtering" => wgpu::SamplerBindingType::NonFiltering,
            _ => return Err("Comparison sampler unsupported by replay".into()),
        })
    } else {
        return Err("Unknown captured layout entry".into());
    };
    Ok(wgpu::BindGroupLayoutEntry {
        binding: n(&v["binding"])?,
        visibility: wgpu::ShaderStages::from_bits(n(&v["visibility"])?)
            .ok_or("Unknown visibility")?,
        ty,
        count: None,
    })
}
enum Resource {
    Buffer(wgpu::Buffer),
    Texture(wgpu::Texture, wgpu::TextureView),
    Sampler(wgpu::Sampler),
}
fn make_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    descriptor: &Value,
    group: usize,
    resources: &HashMap<String, Resource>,
) -> Result<wgpu::BindGroup> {
    let mut entries = Vec::new();
    for entry in descriptor["entries"]
        .as_array()
        .ok_or("Missing layout entries")?
    {
        let binding = n(&entry["binding"])?;
        let id = format!("group{group}:{binding}");
        let resource = match resources.get(&id).ok_or("Missing GPU resource")? {
            Resource::Buffer(buffer) => wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                buffer,
                offset: 0,
                size: if id == "group2:1" {
                    NonZeroU64::new(16)
                } else {
                    None
                },
            }),
            Resource::Texture(_, view) => wgpu::BindingResource::TextureView(view),
            Resource::Sampler(sampler) => wgpu::BindingResource::Sampler(sampler),
        };
        entries.push(wgpu::BindGroupEntry { binding, resource });
    }
    Ok(device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("captured-bind-group"),
        layout,
        entries: &entries,
    }))
}
fn restore(c: &Capture, queue: &wgpu::Queue, resources: &HashMap<String, Resource>) -> Result<()> {
    for r in c.metadata["inputs"].as_array().ok_or("Missing inputs")? {
        let id = s(&r["id"])?;
        for part in r["parts"].as_array().ok_or("Missing parts")? {
            let bytes = c.part_bytes(part)?;
            match resources.get(id).ok_or("Missing restore resource")? {
                Resource::Buffer(buffer) => queue.write_buffer(buffer, 0, bytes),
                Resource::Texture(texture, _) => queue.write_texture(
                    wgpu::TexelCopyTextureInfo {
                        texture,
                        mip_level: n(&part["mip"])?,
                        origin: wgpu::Origin3d {
                            x: 0,
                            y: 0,
                            z: n(&part["layer"])?,
                        },
                        aspect: wgpu::TextureAspect::All,
                    },
                    bytes,
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(
                            n(&part["width"])? * texel_bytes(&r["descriptor"]["format"])?,
                        ),
                        rows_per_image: Some(n(&part["height"])?),
                    },
                    wgpu::Extent3d {
                        width: n(&part["width"])?,
                        height: n(&part["height"])?,
                        depth_or_array_layers: 1,
                    },
                ),
                _ => return Err("Sampler in byte inputs".into()),
            }
        }
    }
    Ok(())
}
fn half(v: u16) -> f32 {
    let sign = if v & 0x8000 != 0 { -1.0 } else { 1.0 };
    let e = (v >> 10) & 31;
    let f = v & 1023;
    match e {
        0 => sign * f as f32 * 2f32.powi(-24),
        31 => {
            if f == 0 {
                sign * f32::INFINITY
            } else {
                f32::NAN
            }
        }
        _ => sign * (1.0 + f as f32 / 1024.0) * 2f32.powi(e as i32 - 15),
    }
}
fn profile_query_count(stages: usize, tiles: usize, enabled: bool) -> Result<u32> {
    if !enabled {
        return Ok(2);
    }
    let count = stages
        .checked_mul(tiles)
        .and_then(|n| n.checked_mul(2))
        .and_then(|n| n.checked_add(2))
        .filter(|n| *n <= 8192)
        .ok_or("Profile exceeds query budget")?;
    Ok(count as u32)
}
fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let diagnostic_directory = output_directory(&args)?;
    if args.len() < 2 || args.len() > 5 {
        return Err(
            "Usage: specular-replay FILE [vulkan|dx12] [OMIT_STAGE|mutate-input|profile-stages|compile-expand-stats|dump-differences NEW_ABSOLUTE_DIRECTORY|probe-stages PLAN_JSON NEW_ABSOLUTE_DIRECTORY|probe-solar-source PLAN_JSON NEW_ABSOLUTE_DIRECTORY|query-counters REQUEST_JSON NEW_ABSOLUTE_DIRECTORY|point-cell-reuse REQUEST_JSON NEW_ABSOLUTE_DIRECTORY]"
                .into(),
        );
    }
    let c = capture_io::load(Path::new(&args[0]))?;
    let backend = match args[1].as_str() {
        "vulkan" => wgpu::Backends::VULKAN,
        "dx12" => wgpu::Backends::DX12,
        _ => return Err("Unknown backend".into()),
    };
    let control = args.get(2).map(String::as_str);
    let query_mode = control == Some("query-counters");
    let cell_reuse_mode = control == Some("point-cell-reuse");
    let comparison_mode = query_mode || cell_reuse_mode;
    let cell_reuse_plan = if cell_reuse_mode {
        let mut text = String::new();
        std::fs::File::open(&args[3])?.take(1024 * 1024 + 1).read_to_string(&mut text)?;
        if text.len() > 1024 * 1024 { return Err("Cell request exceeds 1 MiB".into()); }
        let request = serde_json::from_str::<Value>(&text)?;
        query_probe::verify_capture(Path::new(&args[0]), &request)?;
        Some(query_probe::admit_cell_reuse(&c.metadata, &request)?)
    } else { None };
    let query_plan = if query_mode {
        let mut text = String::new();
        std::fs::File::open(&args[3])?.take(1024 * 1024 + 1).read_to_string(&mut text)?;
        if text.len() > 1024 * 1024 { return Err("Counter request exceeds 1 MiB".into()); }
        let request = serde_json::from_str::<Value>(&text)?;
        query_probe::verify_capture(Path::new(&args[0]), &request)?;
        Some(query_probe::admit(&c.metadata, &request)?)
    } else { None };
    let sky_component = control.and_then(sky_probe::component);
    let solar_source_mode = control == Some("probe-solar-source");
    let mut solar_source_request = None;
    let omit_probe_copy = control == Some("probe-stages-omit-copy");
    let mut sky_hash_candidate = None;
    let mut sky_original_source = None;
    let probe_plan = if control == Some("probe-stages") || omit_probe_copy || sky_component.is_some() || solar_source_mode {
        let mut text = String::new();
        std::fs::File::open(&args[3])?.take(1024 * 1024 + 1).read_to_string(&mut text)?;
        if text.len() > 1024 * 1024 { return Err("Probe request exceeds 1 MiB".into()); }
        let request: Value = serde_json::from_str(&text)?;
        if solar_source_mode { solar_source_request = Some(request.clone()); }
        if sky_component == Some("candidate") {
            sky_hash_candidate = Some(request["skyHashCandidate"].as_str().ok_or("Candidate hash source required")?.to_owned());
            sky_original_source = Some(request["skyOriginalSource"].as_str().ok_or("Candidate original source required")?.to_owned());
        }
        Some(stage_probe::admit(&c.metadata, &request)?)
    } else { None };
    let probe_layout = probe_plan.as_ref().map(|plan| stage_probe::word_layout(
        c.metadata["manifest"]["stages"][0]["code"].as_str().ok_or("Captured probe source missing")?, plan.stride,
    )).transpose()?;
    if let (Some(plan), Some(layout)) = (&probe_plan, &probe_layout) {
        for stage in c.metadata["manifest"]["stages"].as_array().ok_or("Missing probe stages")? {
            if stage_probe::word_layout(stage["code"].as_str().ok_or("Probe source missing")?, plan.stride)? != *layout {
                return Err("Captured stage record layouts differ".into());
            }
        }
    }
    let mutate_input = control == Some("mutate-input");
    let profile_stages = control == Some("profile-stages");
    let compile_stats = control == Some("compile-expand-stats");
    if compile_stats
        && (!cfg!(feature = "vulkan-executable-statistics")
            || backend != wgpu::Backends::VULKAN
            || std::env::var("AIR_VK_PIPELINE_EXECUTABLE_STATS").as_deref() != Ok("specularExpand"))
    {
        return Err("Compile statistics requires Vulkan, the diagnostic build feature and explicit process selection".into());
    }
    let omit = control.filter(|_| !mutate_input && !profile_stages && !compile_stats && diagnostic_directory.is_none());
    let stages = c.metadata["manifest"]["stages"]
        .as_array()
        .ok_or("Missing stages")?;
    let solar_source_candidate = if let Some(request) = &solar_source_request {
        let solar = stages.iter().filter(|stage| stage["id"] == "specularSolarLighting").collect::<Vec<_>>();
        if solar.len() != 1 { return Err("Exactly one Solar stage required".into()); }
        Some(solar_source::admit(s(&solar[0]["code"])?, request, probe_plan.as_ref().unwrap().stride)?)
    } else { None };
    if let Some(component) = sky_component {
        if c.metadata["manifest"]["bank"]["cloudTransport"] != false {
            return Err("Four-component sky diagnosis requires explicitly disabled clouds".into());
        }
        let solar = stages.iter().filter(|stage| stage["id"] == "specularSolarLighting").collect::<Vec<_>>();
        if solar.len() != 1 { return Err("One captured Solar stage required for sky diagnosis".into()); }
        if component == "candidate" {
            if sky_original_source.as_deref() != solar[0]["code"].as_str() { return Err("Candidate plan original Solar source differs".into()); }
            sky_probe::select_candidate(s(&solar[0]["code"])?, sky_hash_candidate.as_deref().unwrap())?;
        } else { sky_probe::select(s(&solar[0]["code"])?, component)?; }
    }
    let tiles = c.metadata["transport"]["plan"]["tiles"]
        .as_array()
        .ok_or("Missing tiles")?;
    let query_count = profile_query_count(stages.len(), tiles.len(), profile_stages)?;
    if omit.is_some_and(|id| !stages.iter().any(|stage| stage["id"].as_str() == Some(id))) {
        return Err("Unknown omitted stage".into());
    }
    if c.metadata["transport"]["passGrouping"] != "grouped" {
        return Err("Replay currently requires grouped capture".into());
    }
    for view in c.metadata["views"].as_array().ok_or("Missing views")? {
        if !view["descriptor"].as_object().is_some_and(|v| v.is_empty()) {
            return Err("Replay currently requires original default texture views".into());
        }
    }
    let artifacts = std::env::var_os("AIR_DX12_HLSL_DIRECTORY").map(PathBuf::from);
    admit_artifacts(artifacts.as_deref(),diagnostic_directory.as_deref(),backend==wgpu::Backends::DX12,
        std::env::var("AIR_DX12_COMPILE_PHASES").as_deref()==Ok("specularSolarLighting"),cfg!(feature="dx12-compile-timing"))?;
    if let Some(directory) = &diagnostic_directory {
        // Exclusive directory creation prevents silently overwriting earlier evidence.
        std::fs::create_dir(directory)?;
    }
    let descriptor = wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    };
    let setup = instance_policy::configure_descriptor(descriptor)?;
    if backend == wgpu::Backends::DX12 {
        println!("{}", json!({"operation":"compiler-policy","note":setup.compiler_note,
            "legacyFallback":setup.legacy_fallback,"instanceFlags":format!("{:?}",setup.descriptor.flags),
            "debugShaderCompilation":setup.descriptor.flags.contains(wgpu::InstanceFlags::DEBUG)}));
    }
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("No GPU adapter")?;
    let info = adapter.get_info();
    if let Some(plan) = &query_plan {
        let limits = adapter.limits();
        let expand = stages.iter().find(|s| s["id"] == "specularExpand").unwrap();
        let mut storage_count = 1;
        for group in expand["bindGroups"].as_array().ok_or("Counter layouts missing")? {
            storage_count += group["entries"].as_array().ok_or("Counter entries missing")?.iter()
                .filter(|entry| matches!(entry["buffer"]["type"].as_str(), Some("storage" | "read-only-storage"))).count();
        }
        if limits.max_bind_groups < 4 || storage_count > limits.max_storage_buffers_per_shader_stage as usize
            || plan.bytes > limits.max_storage_buffer_binding_size as u64 || plan.bytes > limits.max_buffer_size {
            return Err("Counter group/storage limits exceeded".into());
        }
    }
    println!(
        "{}",
        json!({"adapter":info.name,"backend":format!("{:?}",info.backend),"capture":args[0],"omit":omit,"mutateInput":mutate_input,"profileStages":profile_stages})
    );
    let mut required = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    if !adapter.features().contains(required) {
        return Err("Missing storage texture feature".into());
    }
    let timestamps = probe_plan.is_none() && adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    if timestamps {
        required |= wgpu::Features::TIMESTAMP_QUERY;
    }
    if profile_stages {
        let feature =
            wgpu::Features::TIMESTAMP_QUERY | wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES;
        if !adapter.features().contains(feature) {
            return Err("Adapter cannot profile inside the original grouped pass".into());
        }
        required |= feature;
    }
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("full-specular-replay"),
            required_features: required,
            required_limits: adapter.limits(),
            memory_hints: wgpu::MemoryHints::Performance,
        },
        None,
    ))?;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut resources = HashMap::new();
    for r in c.metadata["inputs"]
        .as_array()
        .unwrap()
        .iter()
        .chain(c.metadata["output"].as_array().unwrap())
    {
        let d = &r["descriptor"];
        let id = s(&r["id"])?;
        let resource = if d["kind"] == "buffer" {
            if d["offset"] != 0 {
                return Err("Replay buffer subranges are not implemented".into());
            }
            let usage = replay_buffer_usage(id, probe_plan.is_some());
            Resource::Buffer(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(id),
                size: d["size"].as_u64().ok_or("Buffer size")?,
                usage,
                mapped_at_creation: false,
            }))
        } else {
            let usage = if id.starts_with("group0:") {
                wgpu::TextureUsages::TEXTURE_BINDING
            } else {
                wgpu::TextureUsages::STORAGE_BINDING
            };
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(id),
                size: wgpu::Extent3d {
                    width: n(&d["width"])?,
                    height: n(&d["height"])?,
                    depth_or_array_layers: n(&d["layers"])?,
                },
                mip_level_count: n(&d["mipLevelCount"])?,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: format(&d["format"])?,
                usage: usage | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            Resource::Texture(texture, view)
        };
        resources.insert(id.to_string(), resource);
    }
    let sampler = &c.metadata["sampler"]["descriptor"];
    if sampler.get("compare").is_some() {
        return Err("Comparison sampler not supported".into());
    }
    let address = |key| -> Result<_> {
        Ok(match sampler[key].as_str().unwrap_or("clamp-to-edge") {
            "repeat" => wgpu::AddressMode::Repeat,
            "clamp-to-edge" => wgpu::AddressMode::ClampToEdge,
            "mirror-repeat" => wgpu::AddressMode::MirrorRepeat,
            _ => return Err("Unknown sampler address".into()),
        })
    };
    let filter = |key| -> Result<_> {
        Ok(match sampler[key].as_str().unwrap_or("nearest") {
            "linear" => wgpu::FilterMode::Linear,
            "nearest" => wgpu::FilterMode::Nearest,
            _ => return Err("Unknown sampler filter".into()),
        })
    };
    resources.insert(
        "group0:2".into(),
        Resource::Sampler(device.create_sampler(&wgpu::SamplerDescriptor {
            address_mode_u: address("addressModeU")?,
            address_mode_v: address("addressModeV")?,
            address_mode_w: address("addressModeW")?,
            mag_filter: filter("magFilter")?,
            min_filter: filter("minFilter")?,
            mipmap_filter: filter("mipmapFilter")?,
            lod_min_clamp: sampler["lodMinClamp"].as_f64().unwrap_or(0.0) as f32,
            lod_max_clamp: sampler["lodMaxClamp"].as_f64().unwrap_or(32.0) as f32,
            anisotropy_clamp: sampler["maxAnisotropy"].as_u64().unwrap_or(1).try_into()?,
            ..Default::default()
        })),
    );
    let create_layout = |d: &Value| -> Result<_> {
        Ok(
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("captured-layout"),
                entries: &d["entries"]
                    .as_array()
                    .ok_or("Layout entries")?
                    .iter()
                    .map(layout_entry)
                    .collect::<Result<Vec<_>>>()?,
            }),
        )
    };
    let scene_layout = create_layout(&stages[0]["bindGroups"][0])?;
    let effect_layout = create_layout(&stages[0]["bindGroups"][1])?;
    let scene = make_group(
        &device,
        &scene_layout,
        &stages[0]["bindGroups"][0],
        0,
        &resources,
    )?;
    let effects = make_group(
        &device,
        &effect_layout,
        &stages[0]["bindGroups"][1],
        1,
        &resources,
    )?;
    let mut pipelines = Vec::new();
    let mut transport_groups = Vec::new();
    let mut sky_shader_identity = Value::Null;
    let counter_resources = query_plan.as_ref().map(|plan| {
        let storage = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("diagnostic-query-records"), size: plan.bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("diagnostic-query-readback"), size: plan.bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("diagnostic-query-layout"), entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0, visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false },
                    has_dynamic_offset: false, min_binding_size: NonZeroU64::new(plan.bytes) }, count: None,
            }],
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("diagnostic-query-group"), layout: &layout,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: storage.as_entire_binding() }],
        });
        (storage, readback, layout, group)
    });
    let mut counter_pipeline = None;
    for stage in stages {
        if compile_stats && stage["id"] != "specularExpand" {
            continue;
        }
        if stage["bindGroups"][0] != stages[0]["bindGroups"][0]
            || stage["bindGroups"][1] != stages[0]["bindGroups"][1]
        {
            return Err("Captured shared layouts differ".into());
        }
        let transport = create_layout(&stage["bindGroups"][2])?;
        transport_groups.push(make_group(
            &device,
            &transport,
            &stage["bindGroups"][2],
            2,
            &resources,
        )?);
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[&scene_layout, &effect_layout, &transport],
            push_constant_ranges: &[],
        });
        let start = Instant::now();
        let original_code = s(&stage["code"])?;
        let diagnostic_code = if stage["id"] == "specularSolarLighting" && solar_source_mode {
            solar_source_candidate.clone()
        } else if stage["id"] == "specularSolarLighting" {
            sky_component.map(|component| if component == "candidate" {
                sky_probe::select_candidate(original_code,sky_hash_candidate.as_deref().unwrap())
            } else { sky_probe::select(original_code, component) }).transpose()?
        } else { None };
        if let Some(code) = &diagnostic_code {
            sky_shader_identity = json!({"originalSha256":format!("{:x}",Sha256::digest(original_code.as_bytes())),
                "diagnosticSha256":format!("{:x}",Sha256::digest(code.as_bytes()))});
        }
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(s(&stage["id"])?),
            source: wgpu::ShaderSource::Wgsl(diagnostic_code.as_deref().unwrap_or(original_code).into()),
        });
        pipelines.push(
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(s(&stage["id"])?),
                layout: Some(&layout),
                module: &module,
                entry_point: Some(s(&stage["entryPoint"])?),
                compilation_options: Default::default(),
                cache: None,
            }),
        );
        device.poll(wgpu::Maintain::Wait);
        println!(
            "{}",
            json!({"stage":stage["id"],"compileWallMs":start.elapsed().as_secs_f64()*1000.0})
        );
        if stage["id"] == "specularExpand" {
            if let Some(plan) = query_plan.as_ref().or(cell_reuse_plan.as_ref()) {
                let start = Instant::now();
                let mut layouts = vec![&scene_layout, &effect_layout, &transport];
                if let Some((_, _, counter_layout, _)) = &counter_resources { layouts.push(counter_layout); }
                let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("query-only-pipeline-layout"),
                    bind_group_layouts: &layouts, push_constant_ranges: &[],
                });
                let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("query-only-expand"), source: wgpu::ShaderSource::Wgsl(plan.code.as_str().into()),
                });
                counter_pipeline = Some(device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some("query-only-expand"), layout: Some(&layout), module: &module,
                    entry_point: Some("specularMain"), compilation_options: Default::default(), cache: None,
                }));
                device.poll(wgpu::Maintain::Wait);
                println!("{}", json!({"stage":if cell_reuse_mode { "cellReuseExpand" } else { "instrumentedExpand" },"compileWallMs":start.elapsed().as_secs_f64()*1000.0}));
            }
        }
    }
    device.poll(wgpu::Maintain::Wait);
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.into());
    }
    if compile_stats {
        println!(
            "{}",
            json!({"operation":"compile-expand-stats","pipelineValidation":"passed","dispatches":0,
            "note":"Inspect AIR_PIPELINE_STATISTICS record; compilation success alone does not prove statistics availability"})
        );
        return Ok(());
    }
    let output = &c.metadata["output"][0];
    if output["descriptor"]["format"] != "rgba16float" {
        return Err("Expected rgba16float output".into());
    }
    let expected = c.part_bytes(&output["parts"][0])?;
    let Resource::Texture(output_texture, _) = &resources["group1:9"] else {
        return Err("Missing output texture".into());
    };
    let width = n(&c.metadata["frame"]["targetWidth"])?;
    let height = n(&c.metadata["frame"]["targetHeight"])?;
    let row = (width * 8).div_ceil(256) * 256;
    let image_bytes = row as u64 * height as u64;
    let timestamp_bytes = query_count as u64 * 8;
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("replay-output"),
        size: image_bytes + timestamp_bytes,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let query = timestamps.then(|| {
        device.create_query_set(&wgpu::QuerySetDescriptor {
            label: Some("whole-captured-specular"),
            ty: wgpu::QueryType::Timestamp,
            count: query_count,
        })
    });
    let resolved = timestamps.then(|| {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("captured-timestamps"),
            size: timestamp_bytes,
            usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        })
    });
    let poison = 0x7e01u16
        .to_le_bytes()
        .repeat(width as usize * height as usize * 4);
    let probe_readback = probe_plan.as_ref().map(|plan| device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("selected-stage-records"), size: plan.total_bytes,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
    }));
    let mut failed = false;
    let mut same_backend_reference = None;
    for repeat in 0..if cell_reuse_mode { 40 } else if query_mode { 4 } else { 2 } {
        let candidate_arm = if cell_reuse_mode { matches!(repeat % 4, 1 | 2) } else { query_mode && repeat > 0 };
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        restore(&c, &queue, &resources)?;
        if mutate_input {
            let Resource::Texture(incoming, _) = resources
                .get("group1:4")
                .ok_or("Missing mutation control input")?
            else {
                return Err("Mutation control requires incoming HDR texture".into());
            };
            if incoming.format() != wgpu::TextureFormat::Rgba16Float {
                return Err("Mutation control requires rgba16float".into());
            }
            queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: incoming,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                &[0; 8],
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(8),
                    rows_per_image: Some(1),
                },
                wgpu::Extent3d {
                    width: 1,
                    height: 1,
                    depth_or_array_layers: 1,
                },
            );
        }
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: output_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &poison,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 8),
                rows_per_image: Some(height),
            },
            output_texture.size(),
        );
        let mut encoder = device.create_command_encoder(&Default::default());
        if let Some((storage, _, _, _)) = &counter_resources { encoder.clear_buffer(storage, 0, None); }
        if let (Some(plan), Some(readback)) = (&probe_plan, &probe_readback) {
            queue.write_buffer(readback, 0, &0xdeadbeefu32.to_le_bytes().repeat(plan.total_bytes as usize / 4));
            let Resource::Buffer(scratch) = &resources["group2:0"] else { return Err("Probe scratch buffer missing".into()); };
            // Diagnostic-only pass boundaries permit copies before the tile scratch is reused.
            for (tile_index, tile) in tiles.iter().enumerate() {
                for (index, stage) in stages.iter().enumerate() {
                    {
                        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                            label: Some("stage-checkpoint-only"), timestamp_writes: None,
                        });
                        pass.set_pipeline(&pipelines[index]);
                        pass.set_bind_group(0, &scene, &[]);
                        pass.set_bind_group(1, &effects, &[]);
                        pass.set_bind_group(2, &transport_groups[index], &[n(&tile["dynamicOffset"])?]);
                        pass.dispatch_workgroups(n(&tile["workgroupsX"])?, n(&tile["workgroupsY"])?, n(&stage["workgroupsZ"])?);
                    }
                    for (copy_index, copy) in plan.copies.iter().enumerate().filter(|(_,copy)| copy.tile_index == tile_index && copy.stage_index == index) {
                        if omit_probe_copy && copy_index == 0 { continue; }
                        encoder.copy_buffer_to_buffer(scratch, copy.source_offset, readback, copy.destination_offset, plan.stride);
                    }
                }
            }
        } else {
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("exact-captured-specular"),
                timestamp_writes: query.as_ref().map(|query_set| {
                    wgpu::ComputePassTimestampWrites {
                        query_set,
                        beginning_of_pass_write_index: Some(0),
                        end_of_pass_write_index: Some(1),
                    }
                }),
            });
            for (tile_index, tile) in tiles.iter().enumerate() {
                for (index, stage) in stages.iter().enumerate() {
                    if stage["id"].as_str() == omit {
                        continue;
                    }
                    let instrumented = candidate_arm && stage["id"] == "specularExpand";
                    pass.set_pipeline(if instrumented { counter_pipeline.as_ref().unwrap() } else { &pipelines[index] });
                    pass.set_bind_group(0, &scene, &[]);
                    pass.set_bind_group(1, &effects, &[]);
                    pass.set_bind_group(2, &transport_groups[index], &[n(&tile["dynamicOffset"])?]);
                    if instrumented && query_mode { pass.set_bind_group(3, &counter_resources.as_ref().unwrap().3, &[]); }
                    let pair = if profile_stages {
                        2 + ((tile_index * stages.len() + index) * 2) as u32
                    } else {
                        0
                    };
                    if profile_stages {
                        pass.write_timestamp(query.as_ref().unwrap(), pair);
                    }
                    pass.dispatch_workgroups(
                        n(&tile["workgroupsX"])?,
                        n(&tile["workgroupsY"])?,
                        n(&stage["workgroupsZ"])?,
                    );
                    if profile_stages {
                        pass.write_timestamp(query.as_ref().unwrap(), pair + 1);
                    }
                }
            }
        }
        }
        if let Some((storage, readback, _, _)) = &counter_resources {
            // Wrong-marker control changes only completion evidence, not the rendered image.
            if repeat == 2 { encoder.clear_buffer(storage, 0, Some(4)); }
            encoder.copy_buffer_to_buffer(storage, 0, readback, 0, query_plan.as_ref().unwrap().bytes);
        }
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: output_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(row),
                    rows_per_image: Some(height),
                },
            },
            output_texture.size(),
        );
        if let (Some(query), Some(resolved)) = (&query, &resolved) {
            encoder.resolve_query_set(query, 0..query_count, resolved, 0);
            encoder.copy_buffer_to_buffer(resolved, 0, &readback, image_bytes, timestamp_bytes);
        }
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        readback.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        device.poll(wgpu::Maintain::Wait);
        let mapping = rx.recv();
        let validation = pollster::block_on(device.pop_error_scope());
        mapping??;
        if let Some(error) = validation {
            return Err(error.into());
        }
        let mapped = readback.slice(..).get_mapped_range();
        let mut mismatch = 0u64;
        let mut nonfinite = 0u64;
        let mut max_error = 0f32;
        let mut first = None;
        for y in 0..height as usize {
            for x in 0..width as usize * 4 {
                let src = y * row as usize + x * 2;
                let dst = (y * width as usize * 4 + x) * 2;
                let a = u16::from_le_bytes([mapped[src], mapped[src + 1]]);
                let b = u16::from_le_bytes([expected[dst], expected[dst + 1]]);
                if a != b {
                    mismatch += 1;
                    if first.is_none() {
                        first = Some(json!({"x":x/4,"y":y,"channel":x%4,"actual":a,"expected":b}));
                    }
                }
                let af = half(a);
                let bf = half(b);
                if !af.is_finite() || !bf.is_finite() {
                    nonfinite += 1;
                } else {
                    max_error = max_error.max((af - bf).abs());
                }
            }
        }
        let gpu_ms = if timestamps {
            let start = u64::from_le_bytes(
                mapped[image_bytes as usize..image_bytes as usize + 8].try_into()?,
            );
            let end = u64::from_le_bytes(
                mapped[image_bytes as usize + 8..image_bytes as usize + 16].try_into()?,
            );
            Some(
                end.checked_sub(start)
                    .ok_or("Invalid GPU timestamp order")? as f64
                    * queue.get_timestamp_period() as f64
                    / 1e6,
            )
        } else {
            None
        };
        let mut stage_sums = vec![0.0; stages.len()];
        if profile_stages {
            for tile_index in 0..tiles.len() {
                for (index, sum) in stage_sums.iter_mut().enumerate() {
                    let byte =
                        image_bytes as usize + (2 + (tile_index * stages.len() + index) * 2) * 8;
                    let start = u64::from_le_bytes(mapped[byte..byte + 8].try_into()?);
                    let end = u64::from_le_bytes(mapped[byte + 8..byte + 16].try_into()?);
                    *sum += end
                        .checked_sub(start)
                        .ok_or("Invalid stage timestamp order")? as f64
                        * queue.get_timestamp_period() as f64
                        / 1e6;
                }
            }
        }
        let diagnostic_bytes = diagnostic_directory.as_ref().map(|_| {
            let mut packed = Vec::with_capacity(expected.len());
            for y in 0..height as usize {
                packed.extend_from_slice(&mapped[y * row as usize..y * row as usize + width as usize * 8]);
            }
            packed
        });
        drop(mapped);
        readback.unmap();
        if let Some((_, buffer, _, _)) = &counter_resources {
            let (tx, rx) = std::sync::mpsc::channel();
            buffer.slice(..).map_async(wgpu::MapMode::Read, move |result| { let _ = tx.send(result); });
            device.poll(wgpu::Maintain::Wait); rx.recv()??;
            let mapped = buffer.slice(..).get_mapped_range();
            let raw = mapped.to_vec();
            drop(mapped); buffer.unmap();
            let path = diagnostic_directory.as_ref().unwrap().join(format!("query-{repeat}.bin"));
            let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path)?;
            file.write_all(&raw)?;
            if repeat > 0 { query_probe::check_records(&raw, query_plan.as_ref().unwrap().bytes, repeat == 2)?; }
            println!("{}", json!({"operation":"query-records","repeat":repeat,"raw":path,
                "sha256":format!("{:x}",Sha256::digest(&raw)),"wrongMarkerControl":repeat==2}));
        }
        if let (Some(directory), Some(actual)) = (&diagnostic_directory, diagnostic_bytes) {
            let mut query_diagnostic = Value::Null;
            if comparison_mode {
                if repeat == 0 { same_backend_reference = Some(actual.clone()); }
                let exact = same_backend_reference.as_ref() == Some(&actual);
                failed |= !exact;
                query_diagnostic = json!({"baselineOutputSha256":format!("{:x}",Sha256::digest(same_backend_reference.as_ref().unwrap())),
                    "sameBackendExact":exact,"role":match repeat {0=>"reference",2=>"wrong-marker-control",3=>"recovery",_=>"counter"},
                    "instrumented":repeat>0,"scope":"Same-device Vulkan image equivalence, not captured Chrome exactness or FPS"});
                println!("{}", json!({"operation":"query-same-backend-image","repeat":repeat,"exact":exact}));
                if cell_reuse_mode {
                    query_diagnostic = json!({"baselineOutputSha256":format!("{:x}",Sha256::digest(same_backend_reference.as_ref().unwrap())),
                        "sameBackendExact":exact,"candidateArm":candidate_arm,"warmup":repeat<8,"gpuDispatchMs":gpu_ms,
                        "sourceCounterFree":true,"performanceAccepted":false});
                }
            }
            let mut differences = output_diagnostics::analyze_rgba16(expected, &actual, width, height)?;
            if cell_reuse_mode { differences.as_object_mut().unwrap().remove("mismatches"); }
            let mut report = json!({"scope":"Cross-backend output diagnosis; no tolerance or performance acceptance",
                "repeat":repeat,"adapter":info.name,"backend":format!("{:?}",info.backend),
                "capture":args[0],"expectedOutputSha256":format!("{:x}",Sha256::digest(expected)),
                "actualOutputSha256":format!("{:x}",Sha256::digest(&actual)),"differences":differences});
            if comparison_mode { report["queryCounterDiagnostic"] = query_diagnostic; }
            if let Some(component) = sky_component {
                report["skyComponentDiagnostic"] = json!({"component":component,
                    "modifiedStage":"specularSolarLighting", "productionShaderChanged":false,
                    "shaderIdentity":sky_shader_identity,
                    "note":"Component return selection can change compiler context; not an unchanged-output or performance gate"});
            }
            if let Some(candidate) = &solar_source_candidate {
                report["shaderSourceCandidate"] = solar_source::identity(
                    solar_source_request.as_ref().unwrap()["solarOriginalSource"].as_str().unwrap(), candidate);
            }
            if let (Some(plan), Some(buffer)) = (&probe_plan, &probe_readback) {
                let (tx, rx) = std::sync::mpsc::channel();
                buffer.slice(..).map_async(wgpu::MapMode::Read, move |result| { let _ = tx.send(result); });
                device.poll(wgpu::Maintain::Wait); rx.recv()??;
                let mapped = buffer.slice(..).get_mapped_range();
                let records = plan.decode(&mapped);
                drop(mapped); buffer.unmap();
                report["stageProbes"] = records?;
                report["stageProbeWordLayout"] = probe_layout.as_ref().unwrap().clone();
                report["diagnosticPassBoundaries"] = json!(true);
            }
            let path = directory.join(format!("repeat-{repeat}.json"));
            let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path)?;
            file.write_all(serde_json::to_string_pretty(&report)?.as_bytes())?;
            file.write_all(b"\n")?;
            println!("{}", json!({"operation":"dump-differences","repeat":repeat,"report":path}));
            if cell_reuse_mode && report["queryCounterDiagnostic"]["sameBackendExact"] != true {
                return Err("Cell reuse changed the Vulkan image; failing report retained, no cost acceptance".into());
            }
        }
        println!(
            "{}",
            json!({"repeat":repeat,"mismatchedHalfWords":mismatch,"nonfiniteHalfWords":nonfinite,"maxAbsoluteError":max_error,"firstMismatch":first,"exact":mismatch==0&&nonfinite==0,"gpuDispatchMs":gpu_ms,"stageDispatchMs":if profile_stages { Some(stages.iter().zip(&stage_sums).map(|(s,ms)|json!({"id":s["id"],"ms":ms})).collect::<Vec<_>>()) } else { None },"performanceAccepted":false})
        );
        failed |= nonfinite != 0 || (!comparison_mode && mismatch != 0);
    }
    device.poll(wgpu::Maintain::Wait);
    if failed {
        return Err("Replay output is not bit-exact; no tolerance was silently applied".into());
    }
    Ok(())
}

fn output_directory(args: &[String]) -> Result<Option<PathBuf>> {
    if matches!(args.get(2).map(String::as_str), Some("probe-stages" | "probe-stages-omit-copy" | "probe-solar-source" | "query-counters" | "point-cell-reuse"))
        || args.get(2).is_some_and(|control| sky_probe::component(control).is_some()) {
        let directory = args.get(4).filter(|_| args.len() == 5).map(PathBuf::from)
            .filter(|path| path.is_absolute()).ok_or("probe-stages requires PLAN_JSON and NEW_ABSOLUTE_DIRECTORY")?;
        return Ok(Some(directory));
    }
    if args.get(2).map(String::as_str) == Some("dump-differences") {
        let directory = args.get(3).filter(|_| args.len() == 4)
            .map(PathBuf::from).ok_or("dump-differences requires one new absolute directory")?;
        if !directory.is_absolute() {
            return Err("Diagnostic directory must be absolute".into());
        }
        return Ok(Some(directory));
    }
    if args.len() > 3 {
        return Err("Extra replay arguments are not supported".into());
    }
    Ok(None)
}

fn admit_artifacts(requested: Option<&Path>, output: Option<&Path>, dx12: bool, selected: bool, enabled: bool) -> Result<()> {
    if let Some(path)=requested {
        if !path.is_absolute() || !dx12 || !selected || !enabled || Some(path)!=output {
            return Err("HLSL export requires DX12 timing selection and the new diagnostic output directory".into());
        }
    }
    Ok(())
}

fn replay_buffer_usage(id: &str, probe: bool) -> wgpu::BufferUsages {
    let base = if id == "group0:0" || id == "group2:1" { wgpu::BufferUsages::UNIFORM }
        else { wgpu::BufferUsages::STORAGE };
    base | wgpu::BufferUsages::COPY_DST | if probe && id == "group2:0" {
        wgpu::BufferUsages::COPY_SRC
    } else { wgpu::BufferUsages::empty() }
}

#[cfg(test)]
mod profile_tests {
    use super::*;
    #[test]
    fn query_budget_is_checked_before_gpu_creation() {
        assert_eq!(profile_query_count(5, 12, true).unwrap(), 122);
        assert_eq!(
            profile_query_count(usize::MAX, usize::MAX, false).unwrap(),
            2
        );
        assert!(profile_query_count(usize::MAX, 12, true).is_err());
        assert!(profile_query_count(5, 1000, true).is_err());
    }
    #[test]
    fn diagnostic_output_arguments_are_explicit_and_fail_closed() {
        let args = |values: &[&str]| values.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(output_directory(&args(&["capture", "vulkan"])).unwrap().is_none());
        assert!(output_directory(&args(&["capture", "vulkan", "dump-differences"])).is_err());
        assert!(output_directory(&args(&["capture", "vulkan", "dump-differences", "relative"])).is_err());
        assert!(output_directory(&args(&["capture", "vulkan", "profile-stages", "extra"])).is_err());
        assert!(output_directory(&args(&["capture", "dx12", "probe-solar-source", "plan", "relative"])).is_err());
        assert!(output_directory(&args(&["capture", "vulkan", "query-counters", "plan", "relative"])).is_err());
        assert!(output_directory(&args(&["capture", "vulkan", "query-counters"])).is_err());
        let absolute = std::env::temp_dir().join("air-replay-diagnostic");
        let valid = vec!["capture".into(), "vulkan".into(), "dump-differences".into(), absolute.to_string_lossy().into_owned()];
        assert_eq!(output_directory(&valid).unwrap(), Some(absolute));
    }
    #[test]
    fn checkpoint_usage_is_opt_in_and_only_for_the_actual_scratch_source() {
        assert!(!replay_buffer_usage("group2:0",false).contains(wgpu::BufferUsages::COPY_SRC));
        assert!(replay_buffer_usage("group2:0",true).contains(wgpu::BufferUsages::COPY_SRC));
        for id in ["group0:0","group0:1","group2:1"] {
            assert_eq!(replay_buffer_usage(id,false), replay_buffer_usage(id,true));
        }
    }
    #[test]
    fn hlsl_export_is_bound_to_the_exclusive_diagnostic_directory() {
        let path=std::env::temp_dir().join("air-artifact-test");
        assert!(admit_artifacts(Some(&path),Some(&path),true,true,true).is_ok());
        assert!(admit_artifacts(None,None,false,false,false).is_ok());
        for (output,dx12,selected,enabled) in [(None,true,true,true),(Some(path.as_path()),false,true,true),
            (Some(path.as_path()),true,false,true),(Some(path.as_path()),true,true,false)] {
            assert!(admit_artifacts(Some(&path),output,dx12,selected,enabled).is_err());
        }
        assert!(admit_artifacts(Some(Path::new("relative")),Some(Path::new("relative")),true,true,true).is_err());
    }
}
