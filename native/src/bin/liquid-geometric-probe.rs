//! Bounded Vulkan geometric-field diagnostic, not the game renderer.
use serde::Deserialize;
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    queries: Vec<f32>,
    particles: Vec<f32>,
    uniform_words: Vec<u32>,
    frozen: Vec<f32>,
    initial_published: Vec<f32>,
    #[serde(default)]
    observe_only: bool,
}

fn main() { pollster::block_on(run()); }
async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 4, "liquid-geometric-probe <WGSL> <fixturesJSON> <resultsJSON>");
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[2]).unwrap()).unwrap();
    assert!(!cases.is_empty() && cases.len() <= 128, "bounded fixture batch");
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN, ..Default::default()
    });
    let adapter = instance.request_adapter(&Default::default()).await.expect("Vulkan adapter");
    let (device, queue) = adapter.request_device(&wgpu::DeviceDescriptor {
        required_features: wgpu::Features::empty(), ..Default::default()
    }, None).await.unwrap();
    println!("liquid-geometric-probe adapter={:?}", adapter.get_info());
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("geometric liquid diagnostic ABI"),
        entries: &(0..7).map(|binding| wgpu::BindGroupLayoutEntry {
            binding, visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: if binding == 0 { wgpu::BufferBindingType::Uniform }
                    else { wgpu::BufferBindingType::Storage { read_only: matches!(binding, 1 | 2 | 6) } },
                has_dynamic_offset: false,
                min_binding_size: wgpu::BufferSize::new(if binding == 0 { 32 } else { 16 }),
            }, count: None,
        }).collect::<Vec<_>>(),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("geometric liquid phases"), bind_group_layouts: &[&layout], push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("verbatim geometric liquid WGSL"),
        source: wgpu::ShaderSource::Wgsl(std::fs::read_to_string(&args[1]).unwrap().into()),
    });
    let pipelines = ["clearGeometricField", "reconstructGeometricField", "publishGeometricField"]
        .map(|entry| device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry), layout: Some(&pipeline_layout), module: &module, entry_point: Some(entry),
            compilation_options: Default::default(), cache: None,
        }));
    if let Some(error) = device.pop_error_scope().await { panic!("geometric pipelines: {error}"); }
    let mut results = Vec::new();
    for case in cases {
        assert_eq!(case.uniform_words.len(), 8, "32-byte uniform");
        assert!(!case.queries.is_empty() && case.queries.len() <= 4096 * 4 && case.queries.len() % 4 == 0);
        assert!(case.particles.len() <= 8192 * 4 && case.particles.len() % 4 == 0);
        assert!(!case.frozen.is_empty() && case.frozen.len() <= 8192 * 4 && case.frozen.len() % 4 == 0);
        assert!(!case.initial_published.is_empty() && case.initial_published.len() <= 8192 * 4
            && case.initial_published.len() % 4 == 0);
        // Only an explicit negative witness may bind insufficient rollback
        // storage. The ordinary host must reject before dispatch.
        if !case.observe_only {
            assert_eq!(case.frozen.len(), case.initial_published.len(), "rollback capacity");
        }
        let count = case.queries.len() as u32 / 4;
        let capacity = case.initial_published.len() as u32 / 4;
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST;
        let init = |label, contents: &[u8], usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(label), contents, usage,
        });
        let uniform = init("geometric parameters", bytemuck::cast_slice(&case.uniform_words), wgpu::BufferUsages::UNIFORM);
        let queries = init("geometric queries", bytemuck::cast_slice(&case.queries), storage);
        let mut particle_words = case.particles;
        if particle_words.is_empty() { particle_words.resize(4, f32::NAN); }
        let particles = init("geometric particles", bytemuck::cast_slice(&particle_words), storage);
        let bytes = case.initial_published.len() as u64 * 4;
        let candidate = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("geometric candidate"), size: bytes, usage: storage, mapped_at_creation: false,
        });
        let status = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("geometric status"), size: 16, usage: storage, mapped_at_creation: false,
        });
        let published = init("geometric published", bytemuck::cast_slice(&case.initial_published), storage);
        let frozen = init("geometric frozen", bytemuck::cast_slice(&case.frozen), storage);
        let buffers = [&uniform, &queries, &particles, &candidate, &status, &published, &frozen];
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("geometric resources"), layout: &layout,
            entries: &buffers.iter().enumerate().map(|(i, buffer)| wgpu::BindGroupEntry {
                binding: i as u32, resource: buffer.as_entire_binding(),
            }).collect::<Vec<_>>(),
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("geometric readback"), size: bytes + 16,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        for (pipeline, dispatch) in pipelines.iter().zip([1, count, capacity]) {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("geometric phase"), timestamp_writes: None,
            });
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(dispatch.div_ceil(64), 1, 1);
        }
        encoder.copy_buffer_to_buffer(&published, 0, &readback, 0, bytes);
        encoder.copy_buffer_to_buffer(&status, 0, &readback, bytes, 16);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| { tx.send(r).unwrap(); });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await { panic!("geometric {}: {error}", case.name); }
        let mapped = slice.get_mapped_range();
        let actual = bytemuck::cast_slice::<u8, f32>(&mapped[..bytes as usize]);
        let flags = bytemuck::cast_slice::<u8, u32>(&mapped[bytes as usize..]);
        results.push(serde_json::json!({ "name": case.name, "actual": actual, "status": flags }));
        println!("EXECUTED {} queries={count} status={flags:?}", case.name);
        drop(mapped);
        readback.unmap();
    }
    std::fs::write(&args[3], serde_json::to_vec(&results).unwrap()).unwrap();
}
