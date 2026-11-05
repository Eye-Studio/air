//! Test-only, headless indexed raster probe; not native-game or FPS acceptance.
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet, fs::{self, OpenOptions}, future::Future, io::{Read, Write},
    path::PathBuf, sync::{mpsc, Arc, Mutex}, task::{Context, Poll, Wake, Waker},
    time::{Duration, Instant},
};
use wgpu::util::DeviceExt;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_INPUT: u64 = 64 * 1024 * 1024;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan { schema: u32, width: u32, height: u32, wgsl: String, variants: Vec<Variant> }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Variant { id: String, meshes: Vec<Mesh> }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Mesh { positions: Vec<f32>, indices: Vec<u32>, uniforms: Vec<f32> }
fn require(ok: bool, message: &str) -> Result<()> {
    if !ok { return Err(message.into()); }
    Ok(())
}
fn hash(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }
fn validate(plan: &Plan) -> Result<()> {
    require(plan.schema == 1, "schema must be 1")?;
    require(plan.width > 0 && plan.height > 0 && plan.width <= 512 && plan.height <= 512
        && u64::from(plan.width) * u64::from(plan.height) <= 131072, "dimension budget")?;
    require(!plan.wgsl.is_empty() && plan.wgsl.len() <= 65536, "WGSL budget")?;
    require((1..=4).contains(&plan.variants.len()), "variant budget")?;
    let (mut positions, mut indices) = (0usize, 0usize);
    let mut ids = HashSet::new();
    for variant in &plan.variants {
        require(!variant.id.is_empty() && variant.id.len() <= 256
            && ids.insert(&variant.id), "empty, oversized or duplicate variant id")?;
        require((1..=4).contains(&variant.meshes.len()), "mesh budget")?;
        for mesh in &variant.meshes {
            positions += mesh.positions.len();
            indices += mesh.indices.len();
            require(positions <= 800000 && indices <= 1600000, "aggregate geometry budget")?;
            require(!mesh.positions.is_empty() && mesh.positions.len() % 3 == 0
                && !mesh.indices.is_empty() && mesh.indices.len() % 3 == 0, "triangle divisibility")?;
            require(mesh.indices.iter().all(|&i| (i as usize) < mesh.positions.len() / 3), "index range")?;
            require(mesh.uniforms.len() == 20, "uniforms must contain 20 floats")?;
            // Deliberately generous test-space bound, not a world-coordinate policy.
            require(mesh.positions.iter().chain(&mesh.uniforms)
                .all(|v| v.is_finite() && v.abs() <= 1.0e12), "nonfinite or unbounded float")?;
        }
    }
    let module = naga::front::wgsl::parse_str(&plan.wgsl)?;
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::empty()).validate(&module)?;
    Ok(())
}
type Faults = Arc<Mutex<Vec<String>>>;
fn healthy(faults: &Faults) -> Result<()> {
    let errors = faults.lock().map_err(|_| "GPU error lock poisoned")?;
    require(errors.is_empty(), &errors.join("; "))
}
struct Noop;
impl Wake for Noop { fn wake(self: Arc<Self>) {} }
fn bounded<F: Future>(device: &wgpu::Device, faults: &Faults, future: F) -> Result<F::Output> {
    let mut future = std::pin::pin!(future);
    let waker = Waker::from(Arc::new(Noop));
    let mut context = Context::from_waker(&waker);
    let deadline = Instant::now() + TIMEOUT;
    loop {
        device.poll(wgpu::Maintain::Poll);
        healthy(faults)?;
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) { return Ok(value); }
        require(Instant::now() < deadline, "GPU scope timeout")?;
        std::thread::sleep(Duration::from_millis(2));
    }
}
fn check_scope(device: &wgpu::Device, faults: &Faults) -> Result<()> {
    if let Some(error) = bounded(device, faults, device.pop_error_scope())? {
        return Err(error.to_string().into());
    }
    healthy(faults)
}
struct Destroy(wgpu::Device);
impl Drop for Destroy { fn drop(&mut self) { self.0.destroy(); } }
fn render(plan: &Plan) -> Result<Value> {
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN, ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None, force_fallback_adapter: false,
    })).ok_or("no Vulkan adapter")?;
    let info = adapter.get_info();
    require(info.backend == wgpu::Backend::Vulkan, "non-Vulkan adapter")?;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("indexed-terrain-probe"), required_features: wgpu::Features::empty(),
        required_limits: wgpu::Limits::default(), memory_hints: wgpu::MemoryHints::MemoryUsage,
    }, None))?;
    let destroy = Destroy(device);
    let device = &destroy.0;
    let faults: Faults = Arc::new(Mutex::new(Vec::new()));
    let sink = faults.clone();
    device.on_uncaptured_error(Box::new(move |error| {
        if let Ok(mut errors) = sink.lock() { errors.push(error.to_string()); }
    }));
    let sink = faults.clone();
    device.set_device_lost_callback(move |reason, message| {
        if let Ok(mut errors) = sink.lock() { errors.push(format!("device lost: {reason:?}: {message}")); }
    });
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("shared-terrain-WGSL"), source: wgpu::ShaderSource::Wgsl(plan.wgsl.as_str().into()),
    });
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: None, entries: &[wgpu::BindGroupLayoutEntry {
            binding: 0, visibility: wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false, min_binding_size: wgpu::BufferSize::new(80) }, count: None,
        }],
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None, bind_group_layouts: &[&layout], push_constant_ranges: &[],
    });
    let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: None, layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: &shader, entry_point: Some("terrainMeshVertex"),
            compilation_options: Default::default(),
            buffers: &[wgpu::VertexBufferLayout { array_stride: 12,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &[wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3,
                    offset: 0, shader_location: 0 }] }],
        },
        fragment: Some(wgpu::FragmentState {
            module: &shader, entry_point: Some("terrainMeshFragment"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState { format: wgpu::TextureFormat::Rgba32Float,
                blend: None, write_mask: wgpu::ColorWrites::ALL })],
        }),
        primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleList,
            front_face: wgpu::FrontFace::Ccw, cull_mode: None, ..Default::default() },
        depth_stencil: Some(wgpu::DepthStencilState { format: wgpu::TextureFormat::Depth32Float,
            depth_write_enabled: true, depth_compare: wgpu::CompareFunction::LessEqual,
            stencil: Default::default(), bias: Default::default() }),
        multisample: wgpu::MultisampleState::default(), multiview: None, cache: None,
    });
    check_scope(device, &faults)?;
    let size = wgpu::Extent3d { width: plan.width, height: plan.height, depth_or_array_layers: 1 };
    let texture = |format, usage| device.create_texture(&wgpu::TextureDescriptor {
        label: None, size, mip_level_count: 1, sample_count: 1,
        dimension: wgpu::TextureDimension::D2, format, usage, view_formats: &[],
    });
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let color = texture(wgpu::TextureFormat::Rgba32Float,
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC);
    let depth = texture(wgpu::TextureFormat::Depth32Float, wgpu::TextureUsages::RENDER_ATTACHMENT);
    let color_view = color.create_view(&Default::default());
    let depth_view = depth.create_view(&Default::default());
    let row_bytes = plan.width * 16;
    let padded = row_bytes.div_ceil(256) * 256;
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: None, size: u64::from(padded) * u64::from(plan.height),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    check_scope(device, &faults)?;
    let mut results = Vec::new();
    for variant in &plan.variants {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let meshes: Vec<_> = variant.meshes.iter().map(|mesh| {
            let buffer = |contents, usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: None, contents, usage,
            });
            let vertices = buffer(bytemuck::cast_slice(&mesh.positions), wgpu::BufferUsages::VERTEX);
            let indices = buffer(bytemuck::cast_slice(&mesh.indices), wgpu::BufferUsages::INDEX);
            let uniform = buffer(bytemuck::cast_slice(&mesh.uniforms), wgpu::BufferUsages::UNIFORM);
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None, layout: &layout, entries: &[wgpu::BindGroupEntry {
                    binding: 0, resource: uniform.as_entire_binding(),
                }],
            });
            (vertices, indices, uniform, group, mesh.indices.len() as u32)
        }).collect();
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None, color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &color_view, resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &depth_view, depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store,
                    }), stencil_ops: None,
                }), timestamp_writes: None, occlusion_query_set: None,
            });
            pass.set_pipeline(&pipeline);
            for (vertices, indices, _, group, count) in &meshes {
                pass.set_bind_group(0, group, &[]);
                pass.set_vertex_buffer(0, vertices.slice(..));
                pass.set_index_buffer(indices.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(0..*count, 0, 0..1);
            }
        }
        encoder.copy_texture_to_buffer(wgpu::TexelCopyTextureInfo {
            texture: &color, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All,
        }, wgpu::TexelCopyBufferInfo { buffer: &readback, layout: wgpu::TexelCopyBufferLayout {
            offset: 0, bytes_per_row: Some(padded), rows_per_image: Some(plan.height),
        } }, size);
        queue.submit(Some(encoder.finish()));
        let (sender, receiver) = mpsc::channel();
        readback.slice(..).map_async(wgpu::MapMode::Read, move |result| { let _ = sender.send(result); });
        let deadline = Instant::now() + TIMEOUT;
        loop {
            device.poll(wgpu::Maintain::Poll);
            healthy(&faults)?;
            match receiver.try_recv() {
                Ok(result) => { result?; break; }
                Err(mpsc::TryRecvError::Disconnected) => return Err("readback disconnected".into()),
                Err(mpsc::TryRecvError::Empty) => {}
            }
            require(Instant::now() < deadline, "readback timeout")?;
            std::thread::sleep(Duration::from_millis(2));
        }
        check_scope(device, &faults)?;
        let mapped = readback.slice(..).get_mapped_range();
        let mut words = Vec::<u32>::with_capacity((plan.width * plan.height * 4) as usize);
        let mut digest = Sha256::new();
        for row in mapped.chunks_exact(padded as usize) {
            for bytes in row[..row_bytes as usize].chunks_exact(4) {
                let word = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
                words.push(word);
                digest.update(word.to_le_bytes());
            }
        }
        drop(mapped);
        readback.unmap();
        results.push(json!({"id":variant.id,"words":words,"sha256":format!("{:x}",digest.finalize())}));
    }
    device.poll(wgpu::Maintain::Poll);
    healthy(&faults)?;
    Ok(json!({"schema":1,"adapter":{"name":info.name,"backend":format!("{:?}",info.backend),
        "vendor":info.vendor,"device":info.device,"deviceType":format!("{:?}",info.device_type),
        "driver":info.driver,"driverInfo":info.driver_info},"width":plan.width,"height":plan.height,
        "shaderSha256":hash(plan.wgsl.as_bytes()),"variants":results,"errors":[]}))
}
fn run() -> Result<()> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    require(args.len() == 2, "usage: indexed-terrain-probe PLAN.json NEW-OUTPUT.json (absolute paths)")?;
    let (input, output) = (PathBuf::from(&args[0]), PathBuf::from(&args[1]));
    require(input.is_absolute() && output.is_absolute(), "paths must be absolute")?;
    require(!output.try_exists()? && fs::symlink_metadata(&output).is_err(), "output already exists")?;
    require(output.parent().is_some_and(|p| p.is_dir()), "output parent missing")?;
    let file = fs::File::open(&input)?;
    require(file.metadata()?.is_file() && file.metadata()?.len() <= MAX_INPUT, "input file budget")?;
    let mut bytes = Vec::new();
    file.take(MAX_INPUT + 1).read_to_end(&mut bytes)?;
    require(bytes.len() as u64 <= MAX_INPUT, "input file budget")?;
    let plan: Plan = serde_json::from_slice(&bytes)?;
    validate(&plan)?;
    // Reserve before GPU work; never overwrite a racing writer or publish a failed probe.
    let mut file = OpenOptions::new().write(true).create_new(true).open(&output)?;
    let result = (|| -> Result<()> {
        let result = render(&plan)?;
        let bytes = serde_json::to_vec(&result)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        Ok(())
    })();
    drop(file);
    // Retain failed/partial evidence. Never remove a pathname a different writer
    // could replace after our owned handle closes; retries require a new path.
    result
}
fn main() {
    if let Err(error) = run() {
        eprintln!("indexed-terrain-probe: {error}");
        std::process::exit(1);
    }
}
