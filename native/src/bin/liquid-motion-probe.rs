//! Actual Vulkan gravity/moving-glass prediction and atomic position/velocity commit.
use serde::Deserialize;
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    parameters: Vec<f32>,
    limits: Vec<u32>,
    positions: Vec<f32>,
    velocities: Vec<f32>,
    expected: Vec<f64>,
    #[serde(default)]
    expect_failure: bool,
    #[serde(default)]
    previous_name: Option<String>,
}
fn main() {
    pollster::block_on(run());
}
async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert!(
        args.len() == 4 || args.len() == 5,
        "usage: liquid-motion-probe <contact WGSL> <motion WGSL> <fixture JSON> [results JSON]"
    );
    let source = format!(
        "{}\n{}",
        std::fs::read_to_string(&args[1]).unwrap(),
        std::fs::read_to_string(&args[2]).unwrap()
    );
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[3]).unwrap()).unwrap();
    assert!(!cases.is_empty());
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = instance
        .request_adapter(&Default::default())
        .await
        .expect("Vulkan adapter");
    let (device, queue) = adapter
        .request_device(&Default::default(), None)
        .await
        .unwrap();
    println!("liquid-motion-probe adapter={:?}", adapter.get_info());
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let entries: Vec<_> = (0..8)
        .map(|binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: if binding == 0 {
                    wgpu::BufferBindingType::Uniform
                } else {
                    wgpu::BufferBindingType::Storage {
                        read_only: binding == 1 || binding == 2,
                    }
                },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        })
        .collect();
    let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("liquid motion ABI"),
        entries: &entries,
    });
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid motion"),
        bind_group_layouts: &[&bgl],
        push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("shared liquid gravity and glass"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let pipelines = ["clearMotion", "predictLiquid", "commitMotion"].map(|entry| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry),
            layout: Some(&layout),
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        })
    });
    if let Some(error) = device.pop_error_scope().await {
        panic!("motion pipeline validation: {error}");
    }
    let mut results = Vec::new();
    let mut previous: Option<(String, wgpu::Buffer, wgpu::Buffer, usize)> = None;
    for case in &cases {
        let count = case.positions.len() / 4;
        assert!(count > 0 && count <= 8192 && case.positions.len() == count * 4);
        assert_eq!(case.velocities.len(), count * 4);
        assert_eq!(case.expected.len(), count * 8);
        assert_eq!(case.parameters.len(), 28);
        assert_eq!(case.limits.len(), 4);
        assert_eq!(case.limits[0], count as u32);
        assert!(case
            .positions
            .iter()
            .chain(&case.velocities)
            .chain(&case.parameters)
            .all(|v| v.is_finite()));
        let mut words: Vec<u32> = case.parameters.iter().map(|x| x.to_bits()).collect();
        words.extend_from_slice(&case.limits);
        let init = |label, contents: &[u8], usage| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some(label),
                contents,
                usage,
            })
        };
        let params = init(
            "motion params",
            bytemuck::cast_slice(&words),
            wgpu::BufferUsages::UNIFORM,
        );
        let positions = init(
            "original positions",
            bytemuck::cast_slice(&case.positions),
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        );
        let velocities = init(
            "original velocities",
            bytemuck::cast_slice(&case.velocities),
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        );
        let scratch = |size| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("motion scratch"),
                size,
                mapped_at_creation: false,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            })
        };
        let candidates = scratch(count as u64 * 16);
        let candidate_velocities = scratch(count as u64 * 16);
        let status = scratch(16);
        let published = scratch(count as u64 * 16);
        let published_velocities = scratch(count as u64 * 16);
        let buffers = [
            &params,
            &positions,
            &velocities,
            &candidates,
            &candidate_velocities,
            &status,
            &published,
            &published_velocities,
        ];
        let bindings: Vec<_> = buffers
            .iter()
            .enumerate()
            .map(|(i, b)| wgpu::BindGroupEntry {
                binding: i as u32,
                resource: b.as_entire_binding(),
            })
            .collect();
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("motion bindings"),
            layout: &bgl,
            entries: &bindings,
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("diagnostic motion readback"),
            size: count as u64 * 32 + 16,
            mapped_at_creation: false,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        });
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut encoder = device.create_command_encoder(&Default::default());
        if let Some(name) = &case.previous_name {
            let (last_name, last_positions, last_velocities, last_count) =
                previous.as_ref().expect("missing previous GPU state");
            assert_eq!(name, last_name);
            assert_eq!(*last_count, count);
            assert!(
                !case.expect_failure,
                "chained rollback requires original GPU-state readback oracle"
            );
            encoder.copy_buffer_to_buffer(last_positions, 0, &positions, 0, count as u64 * 16);
            encoder.copy_buffer_to_buffer(last_velocities, 0, &velocities, 0, count as u64 * 16);
        }
        for (i, pipeline) in pipelines.iter().enumerate() {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("motion phase barrier"),
                timestamp_writes: None,
            });
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(
                if i == 0 {
                    1
                } else {
                    (count as u32).div_ceil(64)
                },
                1,
                1,
            );
        }
        encoder.copy_buffer_to_buffer(&published, 0, &readback, 0, count as u64 * 16);
        encoder.copy_buffer_to_buffer(
            &published_velocities,
            0,
            &readback,
            count as u64 * 16,
            count as u64 * 16,
        );
        encoder.copy_buffer_to_buffer(&status, 0, &readback, count as u64 * 32, 16);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await {
            panic!("motion dispatch validation: {error}");
        }
        let mapped = slice.get_mapped_range();
        let actual: &[f32] = bytemuck::cast_slice(&mapped[..count * 32]);
        let stats: &[u32] = bytemuck::cast_slice(&mapped[count * 32..]);
        if case.expect_failure {
            assert_ne!(stats[0], 0, "{} expected failure", case.name);
            for (i, (got, want)) in actual
                .iter()
                .zip(case.positions.iter().chain(&case.velocities))
                .enumerate()
            {
                assert_eq!(
                    got.to_bits(),
                    want.to_bits(),
                    "{} rollback component{i}",
                    case.name
                );
            }
        } else {
            assert_eq!(
                stats[0], 0,
                "{} unexpected motion failure, work={}",
                case.name, stats[1]
            );
            for (i, (got, want)) in actual.iter().zip(&case.expected).enumerate() {
                let tolerance = if i < count * 4 { 2e-5 } else { 5e-4 } + want.abs() * 2e-4;
                assert!(
                    got.is_finite() && (*got as f64 - want).abs() <= tolerance,
                    "{} component{i}: GPU{got} expected{want} tolerance{tolerance}",
                    case.name
                );
            }
        }
        assert!(
            stats[1] as u64 <= count as u64 * case.limits[1] as u64,
            "work bound"
        );
        results.push(serde_json::json!({"name": case.name, "actual": actual, "status": stats}));
        println!(
            "PASS {} count={} flags={} work={}",
            case.name, count, stats[0], stats[1]
        );
        drop(mapped);
        readback.unmap();
        previous = Some((case.name.clone(), published, published_velocities, count));
    }
    if let Some(path) = args.get(4) {
        std::fs::write(path, serde_json::to_vec_pretty(&results).unwrap()).unwrap();
    }
    println!(
        "PASS {} motion fixtures; not density/full fluid/scene acceptance",
        cases.len()
    );
}
