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
struct Plan {
    schema: u32, width: u32, height: u32, wgsl: String, variants: Vec<Variant>,
    #[serde(default)]
    analytic_coverage: bool,
    #[serde(default)]
    clip_depth: bool,
    #[serde(default)]
    reverse_depth: bool,
    #[serde(default)]
    resident_origin: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Variant { id: String, meshes: Vec<Mesh> }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Mesh {
    positions: Vec<f32>, indices: Vec<u32>, uniforms: Vec<f32>,
    #[serde(default)]
    camera_uniforms: Option<Vec<f32>>,
}
fn require(ok: bool, message: &str) -> Result<()> {
    if !ok { return Err(message.into()); }
    Ok(())
}
fn hash(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }
fn depth_compare(analytic_coverage: bool, reverse_depth: bool) -> wgpu::CompareFunction {
    if reverse_depth { wgpu::CompareFunction::Greater }
    else if analytic_coverage { wgpu::CompareFunction::Less } else { wgpu::CompareFunction::LessEqual }
}
fn validate_analytic(mesh: &Mesh, width: u32, height: u32, clip_depth: bool, reverse_depth: bool) -> Result<()> {
    let m = &mesh.uniforms;
    require(m[12] == 0.0 && m[13] == 0.0 && m[15] == 0.0,
        "analytic matrix must map the local camera origin to zero xyw")?;
    let row = |i: usize| [f64::from(m[i]), f64::from(m[i + 4]), f64::from(m[i + 8])];
    let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let cross = |a: [f64; 3], b: [f64; 3]| [
        a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
    let (x, y, w) = (row(0), row(1), row(3));
    let determinant = dot(x, cross(y, w));
    let w2 = dot(w, w);
    require(determinant.is_finite() && determinant != 0.0 && w2 > 0.0,
        "analytic projection is singular")?;
    let project = |a: [f64; 3]| {
        let scale = dot(a, w) / w2;
        std::array::from_fn::<_, 3, _>(|i| a[i] - scale * w[i])
    };
    let (right, up) = (project(x), project(y));
    let (right2, up2) = (dot(right, right), dot(up, up));
    let area = cross(right, up);
    // Scale-relative squared rank margin (1e-6 angular/length ratio), not an absolute determinant gate.
    const RANK_EPSILON_SQUARED: f64 = 1.0e-12;
    require(right2 > RANK_EPSILON_SQUARED * dot(x, x)
        && up2 > RANK_EPSILON_SQUARED * dot(y, y)
        && dot(area, area) > RANK_EPSILON_SQUARED * right2 * up2,
        "analytic projection right/up rank is degenerate")?;
    if clip_depth || reverse_depth {
        let z = row(2);
        let a = dot(z, w) / w2;
        let residual = std::array::from_fn::<_, 3, _>(|i| z[i] - a * w[i]);
        require((w2 - 1.0).abs() <= 1.0e-5 && dot(residual, residual) <= 1.0e-12 * dot(z, z)
            && if reverse_depth { a <= 0.0 && m[14] > 0.0 } else { a >= 1.0 && m[14] < 0.0 },
            "depth clipping requires a matching forward/reverse perspective matrix")?;
    }
    let v = &m[16..20];
    require(v.iter().all(|x| x.is_finite() && x.fract() == 0.0)
        && v[0] >= 0.0 && v[1] >= 0.0 && v[2] > 0.0 && v[3] > 0.0
        && f64::from(v[0]) + f64::from(v[2]) <= f64::from(width)
        && f64::from(v[1]) + f64::from(v[3]) <= f64::from(height),
        "analytic viewport must be integral, positive-sized and inside target")?;
    for p in mesh.positions.chunks_exact(3) {
        let offset = if m.len() == 24 { &m[20..23] } else { &[0.0; 3] };
        let local: [f32; 3] = std::array::from_fn(|i| p[i] - offset[i]);
        let clip: [f32; 4] = std::array::from_fn(|row|
            m[row] * local[0] + m[4 + row] * local[1] + m[8 + row] * local[2] + m[12 + row]);
        require(clip.iter().all(|x| x.is_finite()) && (clip_depth || (clip[3] > 0.0
            && clip[2] >= 0.0 && clip[2] <= clip[3])),
            "analytic source vertex crosses camera, near or far plane")?;
    }
    Ok(())
}
fn analytic_triangles(mesh: &Mesh) -> Vec<[f32; 4]> {
    // Three tightly packed vec4 entries per triangle, in original index order.
    mesh.indices.iter().map(|&index| {
        let i = index as usize * 3;
        [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2], 1.0]
    }).collect()
}
fn validate(plan: &Plan) -> Result<()> {
    require(plan.schema == 1, "schema must be 1")?;
    require(plan.width > 0 && plan.height > 0 && plan.width <= 512 && plan.height <= 512
        && u64::from(plan.width) * u64::from(plan.height) <= 131072, "dimension budget")?;
    require(!plan.wgsl.is_empty() && plan.wgsl.len() <= 65536, "WGSL budget")?;
    require((1..=4).contains(&plan.variants.len()), "variant budget")?;
    require(!plan.clip_depth || plan.analytic_coverage, "depth clipping requires analytic coverage")?;
    require(!plan.resident_origin || plan.analytic_coverage, "resident origin requires analytic coverage")?;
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
            require(mesh.uniforms.len() == if plan.resident_origin { 24 } else { 20 },
                "uniforms must match the selected view layout (20 or 24 floats)")?;
            require(!plan.resident_origin || mesh.uniforms[23] == 0.0, "resident view padding must be zero")?;
            // Deliberately generous test-space bound, not a world-coordinate policy.
            require(mesh.positions.iter().chain(&mesh.uniforms)
                .all(|v| v.is_finite() && v.abs() <= 1.0e12), "nonfinite or unbounded float")?;
            if plan.analytic_coverage {
                validate_analytic(mesh, plan.width, plan.height, plan.clip_depth, plan.reverse_depth)?;
            }
        }
    }
    let module = naga::front::wgsl::parse_str(&plan.wgsl)?;
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::empty()).validate(&module)?;
    if plan.resident_origin {
        let view_size = module.global_variables.iter().find_map(|(_, variable)| {
            if variable.binding.as_ref().is_some_and(|b| b.group == 0 && b.binding == 0)
                && variable.space == naga::AddressSpace::Uniform {
                if let naga::TypeInner::Struct { span, .. } = module.types[variable.ty].inner {
                    return Some(span);
                }
            }
            None
        });
        require(view_size == Some(96), "resident view WGSL layout must contain 96 bytes")?;
    }
    let camera_size = module.global_variables.iter().find_map(|(_, variable)| {
        if variable.binding.as_ref().is_some_and(|b| b.group == 0 && b.binding == 2)
            && variable.space == naga::AddressSpace::Uniform {
            if let naga::TypeInner::Struct { span, .. } = module.types[variable.ty].inner {
                return Some(span as usize);
            }
        }
        None
    });
    for mesh in plan.variants.iter().flat_map(|v| &v.meshes) {
        match (&mesh.camera_uniforms, camera_size) {
            (None, None) => {},
            (Some(data), Some(size)) => {
                require(plan.analytic_coverage && size <= 16384 && size > 0
                    && data.len().checked_mul(4) == Some(size)
                    && data.iter().all(|v| v.is_finite() && v.abs() <= 1.0e12),
                    "canonical camera uniform layout/data mismatch")?;
            },
            _ => return Err("canonical camera uniform binding/data mismatch".into()),
        }
    }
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
    let mut layout_entries = vec![wgpu::BindGroupLayoutEntry {
            binding: 0, visibility: wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false, min_binding_size: wgpu::BufferSize::new(if plan.resident_origin { 96 } else { 80 }) }, count: None,
        }];
    if plan.analytic_coverage {
        layout_entries.push(wgpu::BindGroupLayoutEntry {
            binding: 1, visibility: wgpu::ShaderStages::VERTEX,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true },
                has_dynamic_offset: false, min_binding_size: wgpu::BufferSize::new(48) }, count: None,
        });
    }
    if plan.variants[0].meshes[0].camera_uniforms.is_some() {
        layout_entries.push(wgpu::BindGroupLayoutEntry {
            binding: 2, visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false, min_binding_size: None }, count: None,
        });
    }
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: None, entries: &layout_entries,
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None, bind_group_layouts: &[&layout], push_constant_ranges: &[],
    });
    let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: None, layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: &shader, entry_point: Some("terrainMeshVertex"),
            compilation_options: Default::default(),
            buffers: if plan.analytic_coverage { &[] } else { &[wgpu::VertexBufferLayout { array_stride: 12,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &[wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3,
                    offset: 0, shader_location: 0 }] }] },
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
            depth_write_enabled: true, depth_compare: depth_compare(plan.analytic_coverage, plan.reverse_depth),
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
            let vertices = (!plan.analytic_coverage).then(||
                buffer(bytemuck::cast_slice(&mesh.positions), wgpu::BufferUsages::VERTEX));
            let indices = (!plan.analytic_coverage).then(||
                buffer(bytemuck::cast_slice(&mesh.indices), wgpu::BufferUsages::INDEX));
            let packed_triangles = plan.analytic_coverage.then(|| analytic_triangles(mesh));
            let triangles = packed_triangles.as_ref().map(|packed|
                buffer(bytemuck::cast_slice(packed), wgpu::BufferUsages::STORAGE));
            let uniform = buffer(bytemuck::cast_slice(&mesh.uniforms), wgpu::BufferUsages::UNIFORM);
            let camera = mesh.camera_uniforms.as_ref().map(|data|
                buffer(bytemuck::cast_slice(data), wgpu::BufferUsages::UNIFORM));
            let mut entries = vec![wgpu::BindGroupEntry {
                binding: 0, resource: uniform.as_entire_binding(),
            }];
            if let Some(triangles) = &triangles {
                entries.push(wgpu::BindGroupEntry { binding: 1, resource: triangles.as_entire_binding() });
            }
            if let Some(camera) = &camera {
                entries.push(wgpu::BindGroupEntry { binding: 2, resource: camera.as_entire_binding() });
            }
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None, layout: &layout, entries: &entries,
            });
            // Retain all backing buffers through draw submission and readback.
            let viewport = [mesh.uniforms[16], mesh.uniforms[17], mesh.uniforms[18], mesh.uniforms[19]];
            (vertices, indices, uniform, triangles, camera, group, mesh.indices.len() as u32, viewport)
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
                        load: wgpu::LoadOp::Clear(if plan.reverse_depth { 0.0 } else { 1.0 }), store: wgpu::StoreOp::Store,
                    }), stencil_ops: None,
                }), timestamp_writes: None, occlusion_query_set: None,
            });
            pass.set_pipeline(&pipeline);
            for (vertices, indices, _, _, _, group, count, viewport) in &meshes {
                pass.set_bind_group(0, group, &[]);
                if plan.analytic_coverage {
                    // Supplied WGSL uses instance_index for the triangle and
                    // vertex_index 0..5 for its conservative bounding quad.
                    pass.set_viewport(viewport[0], viewport[1], viewport[2], viewport[3], 0.0, 1.0);
                    pass.draw(0..6, 0..(*count / 3));
                } else {
                    pass.set_vertex_buffer(0, vertices.as_ref().unwrap().slice(..));
                    pass.set_index_buffer(indices.as_ref().unwrap().slice(..), wgpu::IndexFormat::Uint32);
                    pass.draw_indexed(0..*count, 0, 0..1);
                }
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
        let mut result = render(&plan)?;
        // Bind readbacks to the exact bytes parsed, including camera/geometry.
        result["inputSha256"] = json!(hash(&bytes));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analytic_depth_policy_retains_first_equal_depth_draw() {
        assert_eq!(depth_compare(true, false), wgpu::CompareFunction::Less);
        assert_eq!(depth_compare(true, true), wgpu::CompareFunction::Greater);
    }

    #[test]
    fn indexed_depth_policy_preserves_less_equal() {
        assert_eq!(depth_compare(false, false), wgpu::CompareFunction::LessEqual);
    }

    fn plan(analytic_coverage: bool) -> Plan {
        Plan {
            schema: 1, width: 8, height: 8, analytic_coverage, clip_depth: false, reverse_depth: false,
            resident_origin: false,
            wgsl: "@compute @workgroup_size(1) fn testEntry() {}".into(),
            variants: vec![Variant { id: "test".into(), meshes: vec![Mesh {
                camera_uniforms: None,
                positions: vec![0.0, 0.0, 1.0, 1.0, 0.0, 1.0, 0.0, 1.0, 1.0],
                indices: vec![0, 1, 2],
                // Column-major: clip = (x, y, z/2, z), no camera translation.
                uniforms: vec![1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0,
                    0.0, 0.0, 0.5, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.0, 8.0],
            }] }],
        }
    }

    #[test]
    fn omitted_analytic_flag_defaults_to_old_mode() {
        let p: Plan = serde_json::from_value(json!({
            "schema": 1, "width": 8, "height": 8,
            "wgsl": "@compute @workgroup_size(1) fn testEntry() {}",
            "variants": [{"id": "old", "meshes": [{
                "positions": [0, 0, 0], "indices": [0, 0, 0], "uniforms": vec![0.0; 20]
            }]}]
        })).unwrap();
        assert!(!p.analytic_coverage);
        assert!(validate(&p).is_ok());
    }

    #[test]
    fn resident_view_requires_matching_layout_and_subtracts_camera_offset() {
        let mut p = plan(true);
        p.resident_origin = true;
        assert!(validate(&p).is_err());
        p.variants[0].meshes[0].uniforms.extend([64.0, 32.0, -16.0, 0.0]);
        for vertex in p.variants[0].meshes[0].positions.chunks_exact_mut(3) {
            for i in 0..3 { vertex[i] += [64.0, 32.0, -16.0][i]; }
        }
        assert!(validate(&p).unwrap_err().to_string().contains("96 bytes"));
        p.wgsl = "struct View { matrix: mat4x4f, viewport: vec4f, offset: vec4f, }; @group(0) @binding(0) var<uniform> view: View; @compute @workgroup_size(1) fn testEntry() {}".into();
        assert!(validate(&p).is_ok());
        p.variants[0].meshes[0].uniforms[23] = 1.0;
        assert!(validate(&p).is_err());
        p.variants[0].meshes[0].uniforms[23] = 0.0;
        p.analytic_coverage = false;
        assert!(validate(&p).is_err());
    }

    #[test]
    fn old_mode_keeps_original_matrix_viewport_and_clip_admission() {
        let mut p = plan(false);
        let mesh = &mut p.variants[0].meshes[0];
        mesh.uniforms[12] = 7.0;
        mesh.uniforms[13] = -2.0;
        mesh.uniforms[15] = 1.0;
        mesh.uniforms[16..20].copy_from_slice(&[-1.5, 99.0, 0.0, -3.0]);
        mesh.positions[2] = -1.0;
        assert!(validate(&p).is_ok());
        p.analytic_coverage = true;
        assert!(validate(&p).is_err());
    }

    #[test]
    fn analytic_accepts_depth_bias_and_contained_offset_viewport() {
        let mut p = plan(true);
        assert!(validate(&p).is_ok());
        let m = &mut p.variants[0].meshes[0].uniforms;
        m[14] = 0.25;
        m[16..20].copy_from_slice(&[2.0, 3.0, 6.0, 5.0]);
        assert!(validate(&p).is_ok());
    }

    #[test]
    fn analytic_rejects_non_camera_relative_matrix() {
        for index in [12, 13, 15] {
            let mut p = plan(true);
            p.variants[0].meshes[0].uniforms[index] = 0.001;
            assert!(validate(&p).unwrap_err().to_string().contains("local camera origin"));
        }
    }

    #[test]
    fn analytic_rejects_singular_and_relatively_rank_deficient_projection() {
        for (x, y, w) in [
            ([0.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]),
            ([1.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]),
            ([0.0, 0.0, 1.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]),
            ([1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 0.0]),
            ([1.0, 0.0, 0.0], [1.0, 1.0e-8, 0.0], [0.0, 0.0, 1.0]),
            ([1.0e-8, 0.0, 1.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]),
        ] {
            let mut p = plan(true);
            let m = &mut p.variants[0].meshes[0].uniforms;
            for (row, values) in [(0, x), (1, y), (3, w)] {
                for column in 0..3 { m[column * 4 + row] = values[column]; }
            }
            assert!(validate(&p).unwrap_err().to_string().contains("projection"));
            p.analytic_coverage = false;
            assert!(validate(&p).is_ok());
        }
    }

    #[test]
    fn analytic_rank_check_is_scale_relative_and_allows_mirroring() {
        for scale in [1.0e-8, -1.0, 1.0e8] {
            let mut p = plan(true);
            let m = &mut p.variants[0].meshes[0].uniforms;
            m[0] = scale;
            m[5] = scale.abs();
            assert!(validate(&p).is_ok());
        }
    }

    #[test]
    fn analytic_rejects_invalid_viewport_ranges() {
        for viewport in [
            [-1.0, 0.0, 8.0, 8.0], [0.0, -1.0, 8.0, 8.0],
            [0.0, 0.0, 0.0, 8.0], [0.0, 0.0, 8.0, -1.0],
            [0.5, 0.0, 7.0, 8.0], [0.0, 0.5, 8.0, 7.0],
            [0.0, 0.0, 7.5, 8.0], [0.0, 0.0, 8.0, 7.5],
            [1.0, 0.0, 8.0, 8.0], [0.0, 1.0, 8.0, 8.0],
            [0.0, 0.0, 9.0, 8.0], [0.0, 0.0, 8.0, 9.0],
        ] {
            let mut p = plan(true);
            p.variants[0].meshes[0].uniforms[16..20].copy_from_slice(&viewport);
            assert!(validate(&p).unwrap_err().to_string().contains("viewport"));
        }
    }

    #[test]
    fn analytic_accepts_closed_near_far_range() {
        for clip_z in [0.0, 1.0] {
            let mut p = plan(true);
            p.variants[0].meshes[0].uniforms[10] = clip_z;
            assert!(validate(&p).is_ok());
        }
    }

    #[test]
    fn analytic_rejects_camera_near_far_crossings_and_unused_vertices() {
        for z in [0.0, -1.0] {
            let mut p = plan(true);
            p.variants[0].meshes[0].positions[2] = z;
            assert!(validate(&p).is_err());
        }
        for clip_z in [-0.001, 1.001] {
            let mut p = plan(true);
            p.variants[0].meshes[0].uniforms[10] = clip_z;
            assert!(validate(&p).is_err());
        }
        let mut p = plan(true);
        p.variants[0].meshes[0].positions.extend_from_slice(&[0.0, 0.0, -1.0]);
        assert!(validate(&p).is_err());
    }

    #[test]
    fn both_modes_reject_nonfinite_and_unbounded_floats() {
        for analytic in [false, true] {
            for value in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, 1.1e12] {
                let mut p = plan(analytic);
                p.variants[0].meshes[0].positions[0] = value;
                assert!(validate(&p).is_err());
                for index in 0..20 {
                    let mut p = plan(analytic);
                    p.variants[0].meshes[0].uniforms[index] = value;
                    assert!(validate(&p).is_err());
                }
            }
        }
    }

    #[test]
    fn both_modes_preserve_shape_index_and_uniform_ranges() {
        for analytic in [false, true] {
            let mut p = plan(analytic);
            p.variants[0].meshes[0].indices[2] = 3;
            assert!(validate(&p).is_err());
            let mut p = plan(analytic);
            p.variants[0].meshes[0].indices.pop();
            assert!(validate(&p).is_err());
            let mut p = plan(analytic);
            p.variants[0].meshes[0].positions.pop();
            assert!(validate(&p).is_err());
            let mut p = plan(analytic);
            p.variants[0].meshes[0].uniforms.pop();
            assert!(validate(&p).is_err());
        }
    }

    #[test]
    fn canonical_camera_uniforms_follow_naga_struct_size() {
        let mut p = plan(true);
        p.wgsl = "struct Camera { a: vec4f, b: vec4f, }; @group(0) @binding(2) var<uniform> camera: Camera; @compute @workgroup_size(1) fn testEntry() {}".into();
        p.variants[0].meshes[0].camera_uniforms = Some(vec![0.0; 8]);
        assert!(validate(&p).is_ok());
        p.variants[0].meshes[0].camera_uniforms = Some(vec![0.0; 4]);
        assert!(validate(&p).is_err());
        p.variants[0].meshes[0].camera_uniforms = None;
        assert!(validate(&p).is_err());
    }

    #[test]
    fn clipped_mode_accepts_near_camera_and_far_crossings_only_with_physical_projection() {
        let mut p = plan(true);
        p.variants[0].meshes[0].uniforms[10] = 100.0 / 99.0;
        p.variants[0].meshes[0].uniforms[14] = -100.0 / 99.0;
        p.variants[0].meshes[0].positions[2] = -1.0;
        p.variants[0].meshes[0].positions[5] = 200.0;
        assert!(validate(&p).is_err());
        p.clip_depth = true;
        assert!(validate(&p).is_ok());
        p.variants[0].meshes[0].uniforms[2] = 0.25;
        assert!(validate(&p).is_err());
        p.variants[0].meshes[0].uniforms[2] = 0.0;
        p.variants[0].meshes[0].uniforms[14] = 1.0;
        assert!(validate(&p).is_err());
        p.analytic_coverage = false;
        assert!(validate(&p).is_err());
    }

    #[test]
    fn clipped_reverse_infinite_projection_preserves_empty_and_crossing_inputs() {
        let mut p = plan(true);
        p.reverse_depth = true; p.clip_depth = true;
        p.variants[0].meshes[0].uniforms[10] = 0.0;
        p.variants[0].meshes[0].uniforms[14] = 1.0;
        p.variants[0].meshes[0].positions[2] = -1.0;
        assert!(validate(&p).is_ok());
        p.clip_depth = false;
        assert!(validate(&p).is_err());
        p.clip_depth = true;
        for i in [2, 5, 8] { p.variants[0].meshes[0].positions[i] = -1.0; }
        assert!(validate(&p).is_ok());
        p.reverse_depth = false;
        assert!(validate(&p).is_err());
    }

    #[test]
    fn camera_uniforms_reject_wrong_mode_nonfinite_and_absent_binding() {
        let mut p = plan(true);
        p.variants[0].meshes[0].camera_uniforms = Some(vec![0.0; 4]);
        assert!(validate(&p).is_err());
        p.wgsl = "struct Camera { a: vec4f, }; @group(0) @binding(2) var<uniform> camera: Camera; @compute @workgroup_size(1) fn testEntry() {}".into();
        assert!(validate(&p).is_ok());
        p.analytic_coverage = false;
        assert!(validate(&p).is_err());
        p.analytic_coverage = true;
        p.variants[0].meshes[0].camera_uniforms.as_mut().unwrap()[0] = f32::NAN;
        assert!(validate(&p).is_err());
    }

    #[test]
    fn triangle_storage_is_tight_vec4_index_order_including_winding() {
        let mut p = plan(true);
        let mesh = &mut p.variants[0].meshes[0];
        mesh.indices = vec![2, 1, 0, 0, 1, 2];
        let packed = analytic_triangles(mesh);
        assert_eq!(std::mem::size_of_val(packed.as_slice()), 2 * 48);
        assert_eq!(packed, vec![
            [0.0, 1.0, 1.0, 1.0], [1.0, 0.0, 1.0, 1.0], [0.0, 0.0, 1.0, 1.0],
            [0.0, 0.0, 1.0, 1.0], [1.0, 0.0, 1.0, 1.0], [0.0, 1.0, 1.0, 1.0],
        ]);
    }
}
