//! Bounded standalone Vulkan surface-force probe. Independent CPU oracle is external.
use serde::Deserialize;
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    positions: Vec<f32>,
    uniform_words: Vec<u32>,
    frozen: Vec<f32>,
    initial_published: Vec<f32>,
    #[serde(default, alias = "csr_offsets")]
    csr_offsets: Option<Vec<u32>>,
    #[serde(default, alias = "csr_neighbors")]
    csr_neighbors: Option<Vec<u32>>,
}
fn main() { pollster::block_on(run()); }
async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 4, "liquid-surface-tension-probe <WGSL> <fixturesJSON> <resultsJSON>");
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[2]).unwrap()).unwrap();
    assert!(!cases.is_empty() && cases.len() <= 1024, "bounded nonempty fixture batch");
    let uniform_words = cases[0].uniform_words.len();
    assert!(matches!(uniform_words, 8 | 12 | 16), "32-byte CSF, 48-byte fluid or 64-byte boundary energy uniform");
    assert!(cases.iter().all(|case| case.uniform_words.len() == uniform_words), "one uniform ABI per batch");
    for case in &cases {
        assert_eq!(case.csr_offsets.is_some(), case.csr_neighbors.is_some(), "csr offsets and neighbors are both-or-neither");
    }
    let csr_mode = cases[0].csr_offsets.is_some();
    assert!(cases.iter().all(|case| case.csr_offsets.is_some() == csr_mode), "one CSR or all-pairs layout per batch");
    assert!(!csr_mode || uniform_words == 16, "CSR mode only for params16 ABI boundary shader");
    let binding_count = if csr_mode { 9u32 } else { 7 };
    let max_particles = if csr_mode { 65536u32 } else { 512 };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN, ..Default::default()
    });
    let adapter = instance.request_adapter(&Default::default()).await.expect("Vulkan adapter");
    let (device, queue) = adapter.request_device(&wgpu::DeviceDescriptor {
        required_features: wgpu::Features::empty(), ..Default::default()
    }, None).await.unwrap();
    println!("liquid-surface-tension-probe adapter={:?}", adapter.get_info());
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("standalone CSF ABI"),
        entries: &(0..binding_count).map(|binding| wgpu::BindGroupLayoutEntry {
            binding, visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: if binding == 0 { wgpu::BufferBindingType::Uniform }
                    else { wgpu::BufferBindingType::Storage {
                        read_only: binding == 1 || binding == 6 || binding >= 7,
                    } },
                has_dynamic_offset: false,
                min_binding_size: wgpu::BufferSize::new(if binding == 0 { uniform_words as u64 * 4 }
                    else if binding >= 7 { 4 } else { 16 }),
            }, count: None,
        }).collect::<Vec<_>>(),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("standalone CSF pipelines"), bind_group_layouts: &[&layout], push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("verbatim CSF prototype"),
        source: wgpu::ShaderSource::Wgsl(std::fs::read_to_string(&args[1]).unwrap().into()),
    });
    let pipelines = ["clearSurfaceTension", "densitySurfaceTension", "forceSurfaceTension", "publishSurfaceTension"]
        .map(|entry| device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry), layout: Some(&pipeline_layout), module: &module, entry_point: Some(entry),
            compilation_options: Default::default(), cache: None,
        }));
    if let Some(error) = device.pop_error_scope().await { panic!("CSF pipelines: {error}"); }
    let mut results = Vec::new();
    for case in cases {
        assert!(matches!(case.uniform_words.len(), 8 | 12 | 16), "supported surface energy uniform");
        assert_eq!(case.positions.len() % 4, 0, "vec4 positions");
        assert!(case.positions.len() <= max_particles as usize * 4, "bounded particle allocation");
        assert!(case.frozen.len() >= 4 && case.frozen.len() <= max_particles as usize * 4);
        assert_eq!(case.frozen.len() % 4, 0, "vec4 frozen forces");
        assert_eq!(case.initial_published.len(), case.frozen.len(), "full rollback capacity");
        // Bound dispatch independently of malicious count/maxVisits words.
        let count = if uniform_words == 16 {
            case.uniform_words[0].saturating_add(case.uniform_words[1])
        } else { case.uniform_words[0] };
        let dispatch_count = count.min(max_particles).max(1);
        let capacity = case.frozen.len() as u32 / 4;
        let scratch_count = dispatch_count.max(capacity);
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST;
        let init = |label, contents: &[u8], usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(label), contents, usage,
        });
        let scratch = |label, size| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label), size, usage: storage, mapped_at_creation: false,
        });
        let uniform = init("CSF parameters", bytemuck::cast_slice(&case.uniform_words), wgpu::BufferUsages::UNIFORM);
        let mut particles = case.positions;
        // Nonempty bindings are required; never fabricate a valid missing particle.
        if particles.is_empty() { particles.resize(4, f32::NAN); }
        let positions = init("CSF positions", bytemuck::cast_slice(&particles), storage);
        let densities = scratch("CSF densities", u64::from(scratch_count) * 16);
        let candidate = scratch("CSF candidate acceleration", u64::from(scratch_count) * 16);
        let status = scratch("CSF sticky status and counters", 16);
        let published = init("CSF public", bytemuck::cast_slice(&case.initial_published), storage);
        let frozen = init("CSF frozen", bytemuck::cast_slice(&case.frozen), storage);
        let mut buffers = vec![uniform, positions, densities, candidate, status, published, frozen];
        if csr_mode {
            // Host owns GPU buffer sizes only. Row contents, self, sort, and budgets stay with the shader.
            let mut offsets = case.csr_offsets.expect("csr offsets");
            let mut neighbors = case.csr_neighbors.expect("csr neighbors");
            assert!(offsets.len() <= max_particles as usize + 1, "csr offset buffer");
            assert!(neighbors.len() <= 16_000_000, "csr edges");
            if offsets.is_empty() { offsets.push(0); }
            if neighbors.is_empty() { neighbors.push(0); }
            buffers.push(init("CSR offsets", bytemuck::cast_slice(&offsets), storage));
            buffers.push(init("CSR neighbors", bytemuck::cast_slice(&neighbors), storage));
        }
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("CSF resources"), layout: &layout,
            entries: &buffers.iter().enumerate().map(|(i, buffer)| wgpu::BindGroupEntry {
                binding: i as u32, resource: buffer.as_entire_binding(),
            }).collect::<Vec<_>>(),
        });
        let bytes = case.frozen.len() as u64 * 4;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("CSF diagnostic readback"), size: bytes + 16,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        let counts = [1, dispatch_count, dispatch_count, capacity];
        for (i, pipeline) in pipelines.iter().enumerate() {
            // Separate passes establish host-ordered storage dependencies.
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("standalone CSF phase"), timestamp_writes: None,
            });
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(counts[i].div_ceil(64), 1, 1);
        }
        encoder.copy_buffer_to_buffer(&buffers[5], 0, &readback, 0, bytes);
        encoder.copy_buffer_to_buffer(&buffers[4], 0, &readback, bytes, 16);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| { tx.send(r).unwrap(); });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await { panic!("CSF {}: {error}", case.name); }
        let mapped = slice.get_mapped_range();
        let actual = bytemuck::cast_slice::<u8, f32>(&mapped[..bytes as usize]);
        let flags = bytemuck::cast_slice::<u8, u32>(&mapped[bytes as usize..]);
        let mut record = serde_json::json!({ "name": case.name, "actual": actual, "status": flags });
        if csr_mode { record["mode"] = serde_json::json!("csr"); }
        results.push(record);
        println!("EXECUTED {} count={} status={:?}", case.name, count, flags);
        drop(mapped);
        readback.unmap();
    }
    std::fs::write(&args[3], serde_json::to_vec(&results).unwrap()).unwrap();
}
