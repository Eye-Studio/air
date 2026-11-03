//! Execute the exact small writer into rgba32float. No scene/FPS acceptance.
use serde_json::{json, Value};
use std::{error::Error, fs, path::Path, sync::mpsc, time::Instant};
type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn read_input(dir: &Path, name: &str, maximum: u64) -> Result<Vec<u8>> {
    if Path::new(name).file_name().and_then(|s| s.to_str()) != Some(name) {
        return Err("Local filename required".into());
    }
    let path = dir.join(name);
    if fs::metadata(&path)?.len() > maximum {
        return Err("Fixture input budget".into());
    }
    Ok(fs::read(path)?)
}
fn run(path: &Path) -> Result<Value> {
    if fs::metadata(path)?.len() > 1024 * 1024 {
        return Err("Fixture JSON budget".into());
    }
    let fixture: Value = serde_json::from_slice(&fs::read(path)?)?;
    let dir = path.parent().ok_or("Fixture directory")?;
    let width = u32::try_from(fixture["width"].as_u64().ok_or("Width")?)?;
    let height = u32::try_from(fixture["height"].as_u64().ok_or("Height")?)?;
    if width == 0 || height == 0 || width > 2048 || height > 2048 {
        return Err("Target budget".into());
    }
    let code = fixture["code"].as_str().ok_or("Shader")?;
    let uniform = read_input(dir, "uniform.bin", 496)?;
    let relief = read_input(dir, "relief.bin", 64 * 1024 * 1024)?;
    let plan = read_input(dir, "plan.bin", 16384)?;
    if uniform.len() != 496
        || relief.len() < 64
        || relief.len() % 4 != 0
        || plan.len() < 80
        || plan.len() % 16 != 0
    {
        return Err("Buffer ABI".into());
    }
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("Vulkan adapter")?;
    let info = adapter.get_info();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("actual point seed writer"),
            required_features: wgpu::Features::empty(),
            required_limits: adapter.limits(),
            memory_hints: wgpu::MemoryHints::Performance,
        },
        None,
    ))?;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let start = Instant::now();
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("point seed exact WGSL"),
        source: wgpu::ShaderSource::Wgsl(code.into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("point seed actual texture"),
        layout: None,
        module: &module,
        entry_point: Some("pointSeedMain"),
        compilation_options: Default::default(),
        cache: None,
    });
    device.poll(wgpu::Maintain::Wait);
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.to_string().into());
    }
    let compile_ms = start.elapsed().as_secs_f64() * 1000.;
    let make_buffer = |name, bytes: &[u8], kind| {
        let b = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(name),
            size: bytes.len() as u64,
            usage: kind | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(&b, 0, bytes);
        b
    };
    let ub = make_buffer("uniform", &uniform, wgpu::BufferUsages::UNIFORM);
    let rb = make_buffer("relief", &relief, wgpu::BufferUsages::STORAGE);
    let pb = make_buffer("plan", &plan, wgpu::BufferUsages::STORAGE);
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("actual rgba32float seed"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba32Float,
        usage: wgpu::TextureUsages::STORAGE_BINDING
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_DST
            | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let poison = vec![0xa5; (width * height * 16) as usize];
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &poison,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(width * 16),
            rows_per_image: Some(height),
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    let target_view = texture.create_view(&Default::default());
    let scene = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 2,
                resource: ub.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 18,
                resource: rb.as_entire_binding(),
            },
        ],
    });
    let target = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(1),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&target_view),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: pb.as_entire_binding(),
            },
        ],
    });
    let row = (width * 16).div_ceil(256) * 256;
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("seed padded readback"),
        size: (row * height) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("exact point writer"),
            timestamp_writes: None,
        });
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &scene, &[]);
        pass.set_bind_group(1, &target, &[]);
        pass.dispatch_workgroups(width.div_ceil(8), height.div_ceil(8), 1);
    }
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture: &texture,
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
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    queue.submit([encoder.finish()]);
    let slice = readback.slice(..);
    let (tx, rx) = mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    device.poll(wgpu::Maintain::Wait);
    rx.recv_timeout(std::time::Duration::from_secs(15))??;
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.to_string().into());
    }
    let data = slice.get_mapped_range();
    let pixel = |x: u32, y: u32| -> [f32; 4] {
        std::array::from_fn(|c| {
            let at = (y * row + x * 16) as usize + c * 4;
            f32::from_le_bytes(data[at..at + 4].try_into().unwrap())
        })
    };
    let (mut positive, mut unknown, mut invalid) = (0, 0, 0);
    for y in 0..height {
        for x in 0..width {
            let p = pixel(x, y);
            if p[..3].iter().any(|v| *v != 0.) || !p[3].is_finite() {
                invalid += 1;
            } else if p[3] > 0.01 && p[3] <= 50000. {
                positive += 1;
            } else if p[3] == -1. {
                unknown += 1;
            } else {
                invalid += 1;
            }
        }
    }
    let mut samples = Vec::new();
    for y in 0..16.min(height) {
        for x in 0..16.min(width) {
            let px = (((x as f64 + 0.5) * width as f64 / 16.min(width) as f64).floor()) as u32;
            let py = (((y as f64 + 0.5) * height as f64 / 16.min(height) as f64).floor()) as u32;
            samples.push(json!({ "x": px, "y": py, "distance": pixel(px, py)[3] }));
        }
    }
    drop(data);
    readback.unmap();
    texture.destroy();
    readback.destroy();
    ub.destroy();
    rb.destroy();
    pb.destroy();
    device.destroy();
    Ok(
        json!({ "schema": 1, "status": "COMPLETE", "width": width, "height": height, "positive": positive, "unknown": unknown, "invalid": invalid,
        "samples": samples, "compileMillis": compile_ms, "adapter": format!("{:?}", info),
        "scope": "Exact shader wrote actual rgba32float texture, poisoned RGB overwritten; no game image, frame timing or FPS acceptance" }),
    )
}
fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 2 {
        return Err("point-seed-probe fixture.json report.json".into());
    }
    let result = run(Path::new(&args[0]));
    let output = match &result {
        Ok(v) => v.clone(),
        Err(e) => json!({ "status": "ERROR", "error": e.to_string() }),
    };
    fs::write(&args[1], serde_json::to_vec_pretty(&output)?)?;
    result.map(|_| ())
}
