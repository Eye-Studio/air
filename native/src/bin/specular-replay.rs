//! Replays captured submitted WGSL/resources, not regenerated game shaders.
#[path = "specular-replay/capture_io.rs"]
mod capture_io;
#[path = "../gfx/dxc_discovery.rs"]
mod dxc_discovery;
#[path = "../gfx/instance.rs"]
mod instance;
#[path = "specular-replay/ray_dump.rs"]
mod ray_dump;

use capture_io::Capture;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    error::Error,
    io::Write,
    num::NonZeroU64,
    path::{Path, PathBuf},
    time::Instant,
};
type Result<T> = std::result::Result<T, Box<dyn Error>>;
fn phase_wall_ms(start: Instant, end: Instant) -> f64 {
    end.duration_since(start).as_secs_f64() * 1000.0
}

fn compile_phase_logging(value: Option<&std::ffi::OsStr>) -> Result<bool> {
    match value.and_then(std::ffi::OsStr::to_str) {
        None if value.is_none() => Ok(false),
        Some("0") => Ok(false),
        Some("1") => Ok(true),
        _ => Err("AIR_REPLAY_COMPILE_PHASES must be 0 or 1".into()),
    }
}

fn optimized_shader_mode(value: Option<&std::ffi::OsStr>) -> Result<bool> {
    match value.and_then(std::ffi::OsStr::to_str) {
        None if value.is_none() => Ok(false),
        Some("build") => Ok(false),
        Some("optimized") => Ok(true),
        _ => Err("AIR_REPLAY_SHADER_MODE must be build or optimized".into()),
    }
}

fn replay_shader_flags(mut flags: wgpu::InstanceFlags, optimized: bool) -> wgpu::InstanceFlags {
    if optimized {
        flags.remove(wgpu::InstanceFlags::DEBUG);
        flags.insert(wgpu::InstanceFlags::VALIDATION);
    }
    flags
}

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
struct ProfileTimestamps {
    stage_sums: Vec<f64>,
    tile_stage_dispatch_ms: Vec<Value>,
}

fn decode_profile_timestamps(
    packet: &[u8],
    stages: &[Value],
    tiles: &[Value],
    period_ns: f64,
) -> Result<ProfileTimestamps> {
    let count = profile_query_count(stages.len(), tiles.len(), true)? as usize;
    if stages.is_empty() || tiles.is_empty() || packet.len() != count * 8 {
        return Err("Invalid profile timestamp packet extent".into());
    }
    if !period_ns.is_finite() || period_ns <= 0.0 {
        return Err("Invalid timestamp period".into());
    }
    for stage in stages {
        if stage["id"].as_str().filter(|id| !id.is_empty()).is_none() {
            return Err("Missing profile stage id".into());
        }
    }
    let tick = |index: usize| -> u64 {
        u64::from_le_bytes(packet[index * 8..index * 8 + 8].try_into().unwrap())
    };
    let outer_start = tick(0);
    let outer_end = tick(1);
    if outer_end < outer_start {
        return Err("Invalid GPU timestamp order".into());
    }
    let mut stage_sums = vec![0.0; stages.len()];
    let mut rows = Vec::with_capacity((count - 2) / 2);
    let mut previous_end = outer_start;
    for (tile_index, tile) in tiles.iter().enumerate() {
        for (index, sum) in stage_sums.iter_mut().enumerate() {
            let pair = 2 + (tile_index * stages.len() + index) * 2;
            let start = tick(pair);
            let end = tick(pair + 1);
            if start < previous_end || end < start || end > outer_end {
                return Err("Invalid stage timestamp order or outer bounds".into());
            }
            let ms = (end - start) as f64 * period_ns / 1e6;
            // Preserve the original tile-major accumulation and conversion order.
            *sum += ms;
            if !ms.is_finite() || !sum.is_finite() || (end > start && !(ms > 0.0)) {
                return Err("Nonfinite or underflowed profile duration".into());
            }
            rows.push(json!({"tileIndex":tile_index,"stageIndex":index,
                "id":stages[index]["id"],"tile":tile,
                "startTick":start.to_string(),"endTick":end.to_string(),
                "ms":if end > start { Some(ms) } else { None },
                "measurable":end > start}));
            previous_end = end;
        }
    }
    Ok(ProfileTimestamps { stage_sums, tile_stage_dispatch_ms: rows })
}
fn bounded_count(value: Option<&str>, default: u32, min: u32, max: u32) -> Result<u32> {
    let n = match value {
        Some(v) => v.parse::<u32>()?,
        None => default,
    };
    if !(min..=max).contains(&n) {
        return Err("Replay count outside bounded range".into());
    }
    Ok(n)
}

fn environment_count(name: &str, default: u32, min: u32, max: u32) -> Result<u32> {
    match std::env::var(name) {
        Ok(value) => bounded_count(Some(&value), default, min, max),
        Err(std::env::VarError::NotPresent) => Ok(default),
        Err(error) => Err(error.into()),
    }
}

fn dump_filename(sha256: &str, backend: &str, repeat: u32) -> Result<String> {
    if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Dump requires a 64-digit capture SHA256".into());
    }
    if !matches!(backend, "vulkan" | "dx12") || repeat >= 32 {
        return Err("Invalid dump backend or repeat".into());
    }
    Ok(format!(
        "{}-{backend}-repeat-{repeat:02}.rgba16float",
        sha256.to_ascii_lowercase()
    ))
}

fn preflight_dumps(
    directory: &Path,
    sha256: &str,
    backend: &str,
    repeats: u32,
) -> Result<Vec<PathBuf>> {
    if directory.as_os_str().is_empty() || !directory.is_dir() {
        return Err("AIR_REPLAY_DUMP_DIR must name an existing directory".into());
    }
    let directory = directory.canonicalize()?;
    let mut paths = Vec::new();
    for repeat in 0..repeats {
        let path = directory.join(dump_filename(sha256, backend, repeat)?);
        match std::fs::symlink_metadata(&path) {
            Ok(_) => return Err(format!("Refusing existing dump: {}", path.display()).into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        paths.push(path);
    }
    Ok(paths)
}

fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() < 2 || args.len() > 3 {
        return Err(
            "Usage: specular-replay FILE [vulkan|dx12] [OMIT_STAGE|mutate-input|profile-stages|profile-markers]"
                .into(),
        );
    }
    let repeats = environment_count("AIR_REPLAY_REPEATS", 2, 2, 32)?;
    let reheat = environment_count("AIR_REPLAY_REHEAT", 0, 0, 16)?;
    let optimized_shaders = optimized_shader_mode(std::env::var_os("AIR_REPLAY_SHADER_MODE").as_deref())?;
    let compile_phases = compile_phase_logging(std::env::var_os("AIR_REPLAY_COMPILE_PHASES").as_deref())?;
    if compile_phases {
        // Never inherit broad RUST_LOG filters that could dump full generated HLSL.
        env_logger::Builder::new()
            .filter_level(log::LevelFilter::Off)
            .filter_module("air::compile_phase", log::LevelFilter::Info)
            .format_timestamp(None)
            .try_init()?;
    }
    let c = capture_io::load(Path::new(&args[0]))?;
    let backend = match args[1].as_str() {
        "vulkan" => wgpu::Backends::VULKAN,
        "dx12" => wgpu::Backends::DX12,
        _ => return Err("Unknown backend".into()),
    };
    let dump_paths = std::env::var_os("AIR_REPLAY_DUMP_DIR")
        .map(|directory| preflight_dumps(Path::new(&directory), &c.sha256, &args[1], repeats))
        .transpose()?;
    let control = args.get(2).map(String::as_str);
    let ray_dump = ray_dump::from_environment(&c, &args[1], repeats, control, reheat)?;
    let mutate_input = control == Some("mutate-input");
    let profile_stages = control == Some("profile-stages");
    let profile_markers = control == Some("profile-markers");
    let omit = control.filter(|_| !mutate_input && !profile_stages && !profile_markers);
    let stages = c.metadata["manifest"]["stages"]
        .as_array()
        .ok_or("Missing stages")?;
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
    let mut setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })?;
    setup.descriptor.flags = replay_shader_flags(setup.descriptor.flags, optimized_shaders);
    println!(
        "{}",
        json!({
            "compiler":setup.compiler_note,
            "legacyFallback":setup.legacy_fallback,
            "instanceFlags":setup.descriptor.flags.bits(),
            "shaderDebug":setup.descriptor.flags.contains(wgpu::InstanceFlags::DEBUG),
            "validation":setup.descriptor.flags.contains(wgpu::InstanceFlags::VALIDATION),
            "compilePhaseLogging":compile_phases,
            "shaderMode":if optimized_shaders { "optimized" } else { "build" }
        })
    );
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("No GPU adapter")?;
    let info = adapter.get_info();
    println!(
        "{}",
        json!({"captureSha256":c.sha256,"repeats":repeats,"reheat":reheat,"recordStride":c.metadata["transport"]["plan"]["recordStride"],"adapter":info.name,"backend":format!("{:?}",info.backend),"capture":args[0],"omit":omit,"mutateInput":mutate_input,"profileStages":profile_stages,"profileMarkers":profile_markers})
    );
    let mut required = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    if !adapter.features().contains(required) {
        return Err("Missing storage texture feature".into());
    }
    let timestamps = adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY);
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
            let usage = if id == "group0:0" || id == "group2:1" {
                wgpu::BufferUsages::UNIFORM
            } else {
                wgpu::BufferUsages::STORAGE
            };
            Resource::Buffer(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(id),
                size: d["size"].as_u64().ok_or("Buffer size")?,
                usage: usage
                    | wgpu::BufferUsages::COPY_DST
                    | if ray_dump.is_some() && id == "group2:0" {
                        wgpu::BufferUsages::COPY_SRC
                    } else {
                        wgpu::BufferUsages::empty()
                    },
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
    for stage in stages {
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
        // API wall intervals, not isolated Naga/driver costs: async work may spill between phases.
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(s(&stage["id"])?),
            source: wgpu::ShaderSource::Wgsl(s(&stage["code"])?.into()),
        });
        let shader_module_end = Instant::now();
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
        let pipeline_create_end = Instant::now();
        device.poll(wgpu::Maintain::Wait);
        let pipeline_wait_end = Instant::now();
        println!(
            "{}",
            json!({
                "stage":stage["id"],
                "compileWallMs":phase_wall_ms(start, pipeline_wait_end),
                "shaderModuleWallMs":phase_wall_ms(start, shader_module_end),
                "pipelineCreateWallMs":phase_wall_ms(shader_module_end, pipeline_create_end),
                "pipelineWaitWallMs":phase_wall_ms(pipeline_create_end, pipeline_wait_end)
            })
        );
    }
    device.poll(wgpu::Maintain::Wait);
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.into());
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
    let encode_graph = |encoder: &mut wgpu::CommandEncoder, timed: bool| -> Result<()> {
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("exact-captured-specular"),
                timestamp_writes: query.as_ref().filter(|_| timed).map(|query_set| {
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
                    if profile_markers {
                        pass.push_debug_group(s(&stage["id"])?);
                    }
                    pass.set_pipeline(&pipelines[index]);
                    pass.set_bind_group(0, &scene, &[]);
                    pass.set_bind_group(1, &effects, &[]);
                    pass.set_bind_group(2, &transport_groups[index], &[n(&tile["dynamicOffset"])?]);
                    let pair = if timed && profile_stages {
                        2 + ((tile_index * stages.len() + index) * 2) as u32
                    } else {
                        0
                    };
                    if timed && profile_stages {
                        pass.write_timestamp(query.as_ref().unwrap(), pair);
                    }
                    pass.dispatch_workgroups(
                        n(&tile["workgroupsX"])?,
                        n(&tile["workgroupsY"])?,
                        n(&stage["workgroupsZ"])?,
                    );
                    if timed && profile_stages {
                        pass.write_timestamp(query.as_ref().unwrap(), pair + 1);
                    }
                    if profile_markers {
                        pass.pop_debug_group();
                    }
                }
            }
        }
        Ok(())
    };
    let poison = 0x7e01u16
        .to_le_bytes()
        .repeat(width as usize * height as usize * 4);
    let mut failed = false;
    for repeat in 0..repeats {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        restore(&c, &queue, &resources)?;
        if reheat > 0 {
            let mut encoder = device.create_command_encoder(&Default::default());
            for _ in 0..reheat {
                encode_graph(&mut encoder, false)?;
            }
            queue.submit([encoder.finish()]);
            // Warmup must not supply intermediate state to the checked draw.
            restore(&c, &queue, &resources)?;
        }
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
        encode_graph(&mut encoder, true)?;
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
        rx.recv()??;
        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            return Err(error.into());
        }
        let mapped = readback.slice(..).get_mapped_range();
        let mut output_digest = Sha256::new();
        for y in 0..height as usize {
            let start = y * row as usize;
            output_digest.update(&mapped[start..start + width as usize * 8]);
        }
        let output_sha256 = format!("{:x}", output_digest.finalize());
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
        let profile = if profile_stages {
            Some(decode_profile_timestamps(
                &mapped[image_bytes as usize..], stages, tiles,
                queue.get_timestamp_period() as f64,
            )?)
        } else {
            None
        };
        // Diagnostic raw half-float bytes only: no row padding or timestamps.
        let dump_bytes = dump_paths.as_ref().map(|_| {
            let mut bytes = Vec::with_capacity(width as usize * height as usize * 8);
            for y in 0..height as usize {
                let start = y * row as usize;
                bytes.extend_from_slice(&mapped[start..start + width as usize * 8]);
            }
            bytes
        });
        drop(mapped);
        readback.unmap();
        if let (Some(paths), Some(bytes)) = (&dump_paths, dump_bytes) {
            let path = &paths[repeat as usize];
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)?;
            file.write_all(&bytes)?;
        }
        println!(
            "{}",
            json!({"outputSha256":output_sha256,"repeat":repeat,"mismatchedHalfWords":mismatch,"nonfiniteHalfWords":nonfinite,"maxAbsoluteError":max_error,"firstMismatch":first,"exact":mismatch==0&&nonfinite==0,"gpuDispatchMs":gpu_ms,"stageDispatchMs":profile.as_ref().map(|p| stages.iter().zip(&p.stage_sums).map(|(s,ms)|json!({"id":s["id"],"ms":ms})).collect::<Vec<_>>()),"tileStageDispatchMs":profile.as_ref().map(|p| &p.tile_stage_dispatch_ms),"timestampPeriodNs":if profile_stages { Some(queue.get_timestamp_period() as f64) } else { None },"performanceAccepted":false})
        );
        failed |= mismatch != 0 || nonfinite != 0;
        if let Some(plan) = &ray_dump {
            let checked_output = json!({"outputSha256":output_sha256,"mismatchedHalfWords":mismatch,
                "nonfiniteHalfWords":nonfinite,"exact":mismatch==0&&nonfinite==0});
            plan.execute(
                &c,
                &device,
                &queue,
                &pipelines,
                &transport_groups,
                &scene,
                &effects,
                &resources,
                repeat,
                &checked_output,
            )?;
        }
    }
    device.poll(wgpu::Maintain::Wait);
    if failed {
        return Err("Replay output is not bit-exact; no tolerance was silently applied".into());
    }
    Ok(())
}

#[cfg(test)]
mod profile_tests {
    use super::*;
    #[test]
    fn shader_mode_is_explicit_and_preserves_validation_and_other_flags() {
        use std::ffi::OsStr;
        assert!(!optimized_shader_mode(None).unwrap());
        assert!(!optimized_shader_mode(Some(OsStr::new("build"))).unwrap());
        assert!(optimized_shader_mode(Some(OsStr::new("optimized"))).unwrap());
        for value in ["", "0", "1", "release", "Optimized", " optimized"] {
            assert!(optimized_shader_mode(Some(OsStr::new(value))).is_err());
        }
        for bits in 0..32 {
            let flags = wgpu::InstanceFlags::from_bits_retain(bits);
            assert_eq!(replay_shader_flags(flags, false), flags);
            let optimized = replay_shader_flags(flags, true);
            assert!(!optimized.contains(wgpu::InstanceFlags::DEBUG));
            assert!(optimized.contains(wgpu::InstanceFlags::VALIDATION));
            assert_eq!(optimized.bits(), (bits & !wgpu::InstanceFlags::DEBUG.bits())
                | wgpu::InstanceFlags::VALIDATION.bits());
        }
    }
    #[test]
    fn dump_names_are_deterministic_leaves_and_repeat_specific() {
        let sha = "AB".repeat(32);
        let name = dump_filename(&sha, "vulkan", 0).unwrap();
        assert_eq!(
            name,
            format!("{}-vulkan-repeat-00.rgba16float", "ab".repeat(32))
        );
        assert_eq!(Path::new(&name).components().count(), 1);
        assert_ne!(name, dump_filename(&sha, "vulkan", 1).unwrap());
        assert_ne!(name, dump_filename(&sha, "dx12", 0).unwrap());
        assert!(dump_filename(&sha, "dx12", 31).is_ok());
    }
    #[test]
    fn dump_names_reject_unsafe_or_invalid_components() {
        let sha = "ab".repeat(32);
        for invalid in ["", "../capture", &"g".repeat(64), &"a".repeat(63)] {
            assert!(dump_filename(invalid, "vulkan", 0).is_err());
        }
        for backend in ["", "../dx12", "dx12/file", "dx12\\file", "Vulkan"] {
            assert!(dump_filename(&sha, backend, 0).is_err());
        }
        assert!(dump_filename(&sha, "dx12", 32).is_err());
    }
    #[test]
    fn replay_counts_are_explicit_and_bounded() {
        assert_eq!(bounded_count(None, 2, 2, 32).unwrap(), 2);
        assert_eq!(bounded_count(Some("32"), 2, 2, 32).unwrap(), 32);
        for value in ["0", "1", "33", "-1", "NaN", "3.5", ""] {
            assert!(bounded_count(Some(value), 2, 2, 32).is_err(), "{value}");
        }
        assert_eq!(bounded_count(None, 0, 0, 16).unwrap(), 0);
        assert!(bounded_count(Some("17"), 0, 0, 16).is_err());
    }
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

    fn timestamp_packet(ticks: &[u64]) -> Vec<u8> {
        ticks.iter().flat_map(|tick| tick.to_le_bytes()).collect()
    }

    #[test]
    fn profile_rows_preserve_ticks_metadata_and_original_sums() {
        let stages = vec![json!({"id":"expand"}), json!({"id":"solar"})];
        let tiles = vec![json!({"x":0,"width":8}), json!({"x":8,"width":3})];
        let base = (1u64 << 53) + 17;
        let offsets = [0, 200, 1, 14, 15, 15, 20, 39, 40, 101];
        let ticks: Vec<u64> = offsets.iter().map(|offset| base + offset).collect();
        let period = 2.75;
        let decoded = decode_profile_timestamps(
            &timestamp_packet(&ticks), &stages, &tiles, period,
        ).unwrap();
        let mut old_sums = vec![0.0; stages.len()];
        for tile_index in 0..tiles.len() {
            for (index, sum) in old_sums.iter_mut().enumerate() {
                let pair = 2 + (tile_index * stages.len() + index) * 2;
                *sum += ticks[pair + 1].checked_sub(ticks[pair]).unwrap() as f64
                    * period / 1e6;
            }
        }
        for (actual, old) in decoded.stage_sums.iter().zip(old_sums) {
            assert_eq!(actual.to_bits(), old.to_bits());
        }
        assert_eq!(decoded.tile_stage_dispatch_ms.len(), 4);
        for (ordinal, row) in decoded.tile_stage_dispatch_ms.iter().enumerate() {
            let pair = 2 + ordinal * 2;
            assert_eq!(row["tileIndex"], json!(ordinal / 2));
            assert_eq!(row["stageIndex"], json!(ordinal % 2));
            assert_eq!(row["id"], stages[ordinal % 2]["id"]);
            assert_eq!(row["tile"], tiles[ordinal / 2]);
            assert_eq!(row["startTick"], ticks[pair].to_string());
            assert_eq!(row["endTick"], ticks[pair + 1].to_string());
        }
        assert_eq!(decoded.tile_stage_dispatch_ms[0]["measurable"], true);
        assert_eq!(decoded.tile_stage_dispatch_ms[0]["ms"], json!(13.0 * period / 1e6));
        assert_eq!(decoded.tile_stage_dispatch_ms[1]["measurable"], false);
        assert!(decoded.tile_stage_dispatch_ms[1]["ms"].is_null());
    }

    #[test]
    fn profile_packet_rejects_extent_order_and_outer_bound_errors() {
        let stages = vec![json!({"id":"a"}), json!({"id":"b"})];
        let tiles = vec![json!({"x":0}), json!({"x":1})];
        let valid = [100, 200, 110, 120, 120, 130, 140, 150, 160, 170];
        let packet = timestamp_packet(&valid);
        for length in [0, 16, packet.len() - 1] {
            assert!(decode_profile_timestamps(&packet[..length], &stages, &tiles, 1.0).is_err());
        }
        let mut extra = packet.clone();
        extra.push(0);
        assert!(decode_profile_timestamps(&extra, &stages, &tiles, 1.0).is_err());
        for (index, value) in [(1, 99), (2, 99), (3, 109), (4, 119), (9, 201)] {
            let mut invalid = valid;
            invalid[index] = value;
            assert!(decode_profile_timestamps(
                &timestamp_packet(&invalid), &stages, &tiles, 1.0,
            ).is_err(), "tick {index}");
        }
        for period in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::MAX, f64::from_bits(1)] {
            assert!(decode_profile_timestamps(&packet, &stages, &tiles, period).is_err());
        }
        assert!(decode_profile_timestamps(&timestamp_packet(&[0, 0]), &[], &tiles, 1.0).is_err());
        assert!(decode_profile_timestamps(&timestamp_packet(&[0, 0]), &stages, &[], 1.0).is_err());
        assert!(decode_profile_timestamps(&packet, &stages, &vec![json!({}); 3000], 1.0).is_err());
        assert!(decode_profile_timestamps(&packet, &[json!({}), json!({"id":"b"})], &tiles, 1.0).is_err());
    }
}
