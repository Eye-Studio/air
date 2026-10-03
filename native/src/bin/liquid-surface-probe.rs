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
    assert!(args.len() == 4 || args.len() == 6,
        "liquid-surface-probe <WGSL> <fixtures> <results> [--timing-samples 1..100]");
    let timing_samples = if args.len() == 6 {
        assert_eq!(args[4], "--timing-samples");
        let count: u32 = args[5].parse().expect("integer timing sample count");
        assert!((1..=100).contains(&count), "timing samples must be 1..100");
        count
    } else { 0 };
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[2]).unwrap()).unwrap();
    assert!(!cases.is_empty());
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: wgpu::Backends::VULKAN, ..Default::default() });
    let adapter = instance.request_adapter(&Default::default()).await.expect("Vulkan adapter");
    let features = if timing_samples > 0 { wgpu::Features::TIMESTAMP_QUERY } else { wgpu::Features::empty() };
    assert!(adapter.features().contains(features), "adapter lacks requested GPU timestamp queries");
    let (device, queue) = adapter.request_device(&wgpu::DeviceDescriptor {
        required_features: features, ..Default::default()
    }, None).await.unwrap();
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
        let growing = case.uniform_words[19] == 1.0f32.to_bits();
        assert!(case.node_count > 0 && case.node_count <= if growing { 1048576 } else { 64u32.pow(3) });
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
        let candidate = scratch("surface candidate nodes", (case.node_count as u64 + if growing { 3 } else { u64::from(fitted) }) * 16);
        let indirect = growing.then(|| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("surface generated dispatch"), size: 16, mapped_at_creation: false,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::INDIRECT,
        }));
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
        let queries_per_sample = if fitted { 10 } else { 8 };
        let timing_bytes = u64::from(timing_samples) * u64::from(queries_per_sample) * 8;
        let queries = (timing_samples > 0).then(|| device.create_query_set(&wgpu::QuerySetDescriptor {
            label: Some("surface phase GPU timestamps"), ty: wgpu::QueryType::Timestamp, count: timing_samples * queries_per_sample,
        }));
        let timing_resolve = (timing_samples > 0).then(|| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("surface timestamp resolve"), size: timing_bytes, mapped_at_creation: false,
            usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
        }));
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("surface diagnostic readback"), size: bytes + 16 + timing_bytes, mapped_at_creation: false,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        });
        let counts = [case.bucket_count.max(4), 1, case.uniform_words[0], case.node_count, case.node_count.max(8)];
        let mut encoder = device.create_command_encoder(&Default::default());
        // One untimed warmup, then repeated reconstruction of the same immutable snapshot.
        // Never include mapping/polling time in the GPU measurements.
        for repeat in 0..=timing_samples {
            for (i, pipeline) in pipelines.iter().enumerate() {
                // Match the production owner's legacy four-phase dispatch.
                if i == 1 && !fitted { continue; }
                if i == 3 {
                    if let Some(args) = &indirect {
                        encoder.copy_buffer_to_buffer(&candidate, 32, args, 0, 16);
                    }
                }
                let timestamp_writes = queries.as_ref().filter(|_| repeat > 0).map(|set| {
                    let phase_index = if !fitted && i > 1 { i - 1 } else { i };
                    let index = (repeat - 1) * queries_per_sample + phase_index as u32 * 2;
                    wgpu::ComputePassTimestampWrites {
                        query_set: set, beginning_of_pass_write_index: Some(index), end_of_pass_write_index: Some(index + 1),
                    }
                });
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("surface phase"), timestamp_writes });
                pass.set_pipeline(pipeline); pass.set_bind_group(0, &group, &[]);
                if i == 3 && growing {
                    pass.dispatch_workgroups_indirect(indirect.as_ref().unwrap(), 0);
                } else {
                    pass.dispatch_workgroups(counts[i].div_ceil(64).max(1), 1, 1);
                }
            }
        }
        if let (Some(set), Some(resolve)) = (&queries, &timing_resolve) {
            encoder.resolve_query_set(set, 0..timing_samples * queries_per_sample, resolve, 0);
            encoder.copy_buffer_to_buffer(resolve, 0, &readback, bytes + 16, timing_bytes);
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
        let flags = bytemuck::cast_slice::<u8, u32>(&mapped[bytes as usize..bytes as usize + 16]);
        let mut result = serde_json::json!({ "name": case.name, "actual": actual, "status": flags });
        if timing_samples > 0 {
            let ticks = bytemuck::cast_slice::<u8, u64>(&mapped[bytes as usize + 16..]);
            let period_ms = f64::from(queue.get_timestamp_period()) / 1_000_000.0;
            let samples: Vec<Vec<Option<f64>>> = ticks.chunks_exact(queries_per_sample as usize).map(|sample| {
                (0..5).map(|i| {
                    if i == 1 && !fitted { return None; }
                    let index = if !fitted && i > 1 { i - 1 } else { i };
                    assert!(sample[index * 2 + 1] >= sample[index * 2], "nonmonotonic GPU timestamps");
                    Some((sample[index * 2 + 1] - sample[index * 2]) as f64 * period_ms)
                }).collect()
            }).collect();
            result["gpuTiming"] = serde_json::json!({
                "unit": "ms", "phases": ["clear", "fit", "build", "reconstruct", "publish"],
                "samples": samples, "untimedWarmups": 1,
                "scope": "surface compute phases only; immutable snapshot; excludes fluid/view/readback/host",
                "adapter": format!("{:?}", adapter.get_info()),
            });
        }
        results.push(result);
        println!("EXECUTED {} nodes={} flags={}", case.name, case.node_count, flags[0]);
        drop(mapped); readback.unmap();
    }
    std::fs::write(&args[3], serde_json::to_vec(&results).unwrap()).unwrap();
}
