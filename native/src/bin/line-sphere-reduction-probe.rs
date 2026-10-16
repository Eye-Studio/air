//! Standalone wgpu 24 readback for an external line-sphere analytic visibility shader.
//! CLI: line-sphere-reduction-probe <shader.wgsl> <output.bin> <vulkan|dx12>
use std::io::{Read, Write};

const RECORD_COUNT: usize = 4096;
const RECORD_BYTES: u64 = 16;
const OUTPUT_BYTES: u64 = RECORD_COUNT as u64 * RECORD_BYTES;
const MAX_SHADER_BYTES: usize = 1024 * 1024;

fn main() {
    pollster::block_on(run());
}

async fn run() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 4 {
        panic!("usage: line-sphere-reduction-probe <shader.wgsl> <output.bin> <vulkan|dx12>");
    }
    let shader_path = &args[1];
    let output_path = &args[2];
    let backend_name = &args[3];
    let backends = match backend_name.as_str() {
        "vulkan" => wgpu::Backends::VULKAN,
        "dx12" => wgpu::Backends::DX12,
        _ => panic!("explicit vulkan or dx12 backend required"),
    };
    let expected_backend = match backend_name.as_str() {
        "vulkan" => wgpu::Backend::Vulkan,
        "dx12" => wgpu::Backend::Dx12,
        _ => unreachable!(),
    };
    if std::path::Path::new(output_path).exists() {
        panic!("output already exists: {output_path}");
    }

    let source = read_shader(shader_path);
    assert_shader_contract(&source);

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends,
        ..Default::default()
    });
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        })
        .await
        .expect("explicit backend adapter required");
    let info = adapter.get_info();
    if info.backend != expected_backend {
        panic!(
            "adapter backend {:?} does not match requested {backend_name}",
            info.backend
        );
    }
    println!(
        "adapter={} backend={backend_name} wgpu_backend={:?}",
        info.name, info.backend
    );

    let (device, queue) = adapter
        .request_device(
            &wgpu::DeviceDescriptor {
                label: Some("line-sphere-reduction-probe"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default(),
                memory_hints: wgpu::MemoryHints::Performance,
            },
            None,
        )
        .await
        .expect("device");

    device.push_error_scope(wgpu::ErrorFilter::Validation);

    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("line-sphere-reduction"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let bind_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("line-sphere-output"),
        entries: &[wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: false },
                has_dynamic_offset: false,
                min_binding_size: std::num::NonZeroU64::new(OUTPUT_BYTES),
            },
            count: None,
        }],
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("line-sphere-reduction"),
        bind_group_layouts: &[&bind_layout],
        push_constant_ranges: &[],
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("line-sphere-reduction"),
        layout: Some(&pipeline_layout),
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });

    let storage = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("line-sphere-records"),
        size: OUTPUT_BYTES,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let staging = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("line-sphere-readback"),
        size: OUTPUT_BYTES,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("line-sphere-output"),
        layout: &bind_layout,
        entries: &[wgpu::BindGroupEntry {
            binding: 0,
            resource: storage.as_entire_binding(),
        }],
    });

    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
        label: Some("line-sphere-reduction"),
    });
    {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("line-sphere-reduction"),
            timestamp_writes: None,
        });
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bind_group, &[]);
        pass.dispatch_workgroups(64, 1, 1);
    }
    encoder.copy_buffer_to_buffer(&storage, 0, &staging, 0, OUTPUT_BYTES);
    queue.submit(Some(encoder.finish()));

    let (sender, receiver) = std::sync::mpsc::channel();
    staging
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            sender.send(result).expect("map callback");
        });
    device.poll(wgpu::Maintain::Wait);
    receiver
        .recv()
        .expect("map callback")
        .expect("map full output");
    let bytes = staging.slice(..).get_mapped_range().to_vec();
    staging.unmap();
    if bytes.len() != OUTPUT_BYTES as usize {
        panic!("readback length {} != {OUTPUT_BYTES}", bytes.len());
    }

    if let Some(error) = device.pop_error_scope().await {
        panic!("validation: {error}");
    }

    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(output_path)
        .expect("output must not already exist");
    file.write_all(&bytes)
        .expect("write little-endian record bytes");
    println!("records={RECORD_COUNT} bytes={OUTPUT_BYTES} output={output_path}");
}

fn read_shader(path: &str) -> String {
    let mut file = std::fs::File::open(path).unwrap_or_else(|error| panic!("open shader {path}: {error}"));
    let mut bytes = Vec::new();
    file.take((MAX_SHADER_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .unwrap_or_else(|error| panic!("read shader {path}: {error}"));
    if bytes.is_empty() || bytes.len() > MAX_SHADER_BYTES {
        panic!("shader source must be 1..=1MiB");
    }
    String::from_utf8(bytes).expect("shader source must be utf-8")
}

fn has_workgroup_64(source: &str) -> bool {
    for (index, _) in source.match_indices("@workgroup_size(") {
        let rest = &source[index + "@workgroup_size(".len()..];
        let size = rest.split([',', ')']).next().unwrap_or("").trim();
        if size == "64" {
            return true;
        }
    }
    false
}

fn assert_shader_contract(source: &str) {
    assert!(source.contains("fn main"), "compute entry main required");
    assert!(has_workgroup_64(source), "workgroup_size 64 required");
    assert!(source.contains("@group(0)"), "group 0 required");
    assert!(source.contains("@binding(0)"), "binding 0 required");
    assert!(
        source.contains("array<vec4u") || source.contains("array<vec4<u32>"),
        "output storage array<vec4u> required"
    );
}
