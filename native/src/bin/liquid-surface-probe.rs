//! Execute verbatim common reconstruction WGSL; CPU oracle lives in JS.
use serde::Deserialize;
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    positions: Vec<f32>,
    uniform_words: Vec<u32>,
    node_count: u32,
    bucket_count: u32,
    frozen: Vec<f32>,
    initial_published: Vec<f32>,
    #[serde(default)]
    vessel: Vec<f32>,
}

fn main() { pollster::block_on(run()); }
async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 4, "liquid-surface-probe <WGSL> <fixtures> <results>");
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[2]).unwrap()).unwrap();
    assert!(!cases.is_empty());
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: wgpu::Backends::VULKAN, ..Default::default() });
    let adapter = instance.request_adapter(&Default::default()).await.expect("Vulkan adapter");
    let (device, queue) = adapter.request_device(&Default::default(), None).await.unwrap();
    println!("liquid-surface-probe adapter={:?}", adapter.get_info());
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("liquid surface ABI"),
        entries: &(0..9).map(|binding| wgpu::BindGroupLayoutEntry {
            binding, visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: if binding == 0 { wgpu::BufferBindingType::Uniform }
                    else { wgpu::BufferBindingType::Storage { read_only: binding == 1 || binding == 7 || binding == 8 } },
                has_dynamic_offset: false, min_binding_size: None,
            }, count: None,
        }).collect::<Vec<_>>(),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid surface pipeline layout"), bind_group_layouts: &[&layout], push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("common liquid surface"), source: wgpu::ShaderSource::Wgsl(std::fs::read_to_string(&args[1]).unwrap().into()),
    });
    let pipelines = ["surfaceClearCells", "surfaceFitDomain", "surfaceBuildCells", "surfaceReconstruct", "surfacePublish"].map(|entry| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry), layout: Some(&pipeline_layout), module: &module, entry_point: Some(entry),
            compilation_options: Default::default(), cache: None,
        })
    });
    if let Some(error) = device.pop_error_scope().await { panic!("surface pipelines: {error}"); }
    let mut results = Vec::new();
    for case in &cases {
        assert_eq!(case.uniform_words.len(), 20);
        assert!(case.node_count > 0 && case.node_count <= 64u32.pow(3));
        assert!(case.bucket_count > 0 && case.bucket_count <= 65536);
        assert_eq!(case.frozen.len(), 32 + case.node_count as usize * 4);
        assert_eq!(case.initial_published.len(), case.frozen.len());
        assert_eq!(case.positions.len() % 4, 0);
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST;
        let init = |label, contents: &[u8], usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(label), contents, usage,
        });
        let scratch = |label, size| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label), size, usage: storage, mapped_at_creation: false,
        });
        let uniform = init("surface parameters", bytemuck::cast_slice(&case.uniform_words), wgpu::BufferUsages::UNIFORM);
        let mut particles = case.positions.clone(); if particles.is_empty() { particles.resize(4, 0.0); }
        let positions = init("committed liquid particles", bytemuck::cast_slice(&particles), storage);
        let heads = scratch("surface heads", case.bucket_count as u64 * 4);
        let next = scratch("surface links", (case.positions.len() as u64).max(4));
        let fitted = case.uniform_words[18] == 1.0f32.to_bits();
        let candidate = scratch("surface candidate nodes", (case.node_count as u64 + u64::from(fitted)) * 16);
        let status = scratch("surface aggregate status", 16);
        let public = init("surface public", bytemuck::cast_slice(&case.initial_published), storage);
        let frozen = init("surface frozen", bytemuck::cast_slice(&case.frozen), storage);
        let mut pose = case.vessel.clone(); if pose.is_empty() { pose.resize(4, 0.0); }
        let vessel = init("surface committed vessel", bytemuck::cast_slice(&pose), storage);
        let buffers = [&uniform, &positions, &heads, &next, &candidate, &status, &public, &frozen, &vessel];
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("surface resources"), layout: &layout,
            entries: &buffers.iter().enumerate().map(|(i, buffer)| wgpu::BindGroupEntry {
                binding: i as u32, resource: buffer.as_entire_binding(),
            }).collect::<Vec<_>>(),
        });
        let bytes = case.frozen.len() as u64 * 4;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("surface diagnostic readback"), size: bytes + 16, mapped_at_creation: false,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        });
        let counts = [case.bucket_count.max(4), 1, case.uniform_words[0], case.node_count, case.node_count.max(8)];
        let mut encoder = device.create_command_encoder(&Default::default());
        for (i, pipeline) in pipelines.iter().enumerate() {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("surface phase"), timestamp_writes: None });
            pass.set_pipeline(pipeline); pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(counts[i].div_ceil(64).max(1), 1, 1);
        }
        encoder.copy_buffer_to_buffer(&public, 0, &readback, 0, bytes);
        encoder.copy_buffer_to_buffer(&status, 0, &readback, bytes, 16);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..); let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| { tx.send(r).unwrap(); });
        device.poll(wgpu::Maintain::Wait); rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await { panic!("surface {}: {error}", case.name); }
        let mapped = slice.get_mapped_range();
        let actual = bytemuck::cast_slice::<u8, f32>(&mapped[..bytes as usize]);
        let flags = bytemuck::cast_slice::<u8, u32>(&mapped[bytes as usize..]);
        results.push(serde_json::json!({ "name": case.name, "actual": actual, "status": flags }));
        println!("EXECUTED {} nodes={} flags={}", case.name, case.node_count, flags[0]);
        drop(mapped); readback.unmap();
    }
    std::fs::write(&args[3], serde_json::to_vec(&results).unwrap()).unwrap();
}
