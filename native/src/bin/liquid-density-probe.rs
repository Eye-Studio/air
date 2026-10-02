//! Executes the common liquid-density WGSL on Vulkan against independent fixtures.
use serde::Deserialize;
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    positions: Vec<f32>,
    bucket_count: u32,
    max_visits: u32,
    h: f32,
    mass: f32,
    rest_density: f32,
    epsilon: f32,
    expected: Vec<f64>,
    #[serde(default)]
    expect_failure: bool,
}
fn main() {
    pollster::block_on(run());
}
async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(
        args.len(),
        3,
        "usage: liquid-density-probe <shared WGSL> <fixtures JSON>"
    );
    let source = std::fs::read_to_string(&args[1]).unwrap();
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[2]).unwrap()).unwrap();
    assert!(!cases.is_empty(), "empty fixture is not acceptance");
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = instance
        .request_adapter(&Default::default())
        .await
        .expect("Vulkan adapter");
    let timestamps = adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    let descriptor = wgpu::DeviceDescriptor {
        required_features: if timestamps {
            wgpu::Features::TIMESTAMP_QUERY
        } else {
            wgpu::Features::empty()
        },
        ..Default::default()
    };
    let (device, queue) = adapter.request_device(&descriptor, None).await.unwrap();
    println!("liquid-density-probe adapter={:?}", adapter.get_info());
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
                        read_only: binding == 1,
                    }
                },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        })
        .collect();
    let group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("shared liquid ABI"),
        entries: &entries,
    });
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid compute"),
        bind_group_layouts: &[&group_layout],
        push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("shared liquid density"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let pipelines = [
        "clearCells",
        "buildCells",
        "densityLambda",
        "projectPositions",
        "commitPositions",
    ]
    .map(|entry| {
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
        panic!("liquid pipeline validation: {error}");
    }
    let mut particles = 0;
    for case in cases.iter() {
        assert!(!case.positions.is_empty() && case.positions.len() % 4 == 0);
        let count = case.positions.len() / 4;
        assert!(count <= 8192 && case.bucket_count > 0 && case.bucket_count <= 65536);
        assert!(case.positions.iter().all(|x| x.is_finite()));
        assert_eq!(case.expected.len(), count * 8);
        let words = [
            count as u32,
            case.bucket_count,
            case.max_visits,
            0,
            case.h.to_bits(),
            case.mass.to_bits(),
            case.rest_density.to_bits(),
            case.epsilon.to_bits(),
        ];
        let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("liquid params"),
            contents: bytemuck::cast_slice(&words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let positions = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("frozen particle positions"),
            contents: bytemuck::cast_slice(&case.positions),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let scratch = |size| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("liquid scratch"),
                size,
                mapped_at_creation: false,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            })
        };
        let heads = scratch(case.bucket_count as u64 * 4);
        let next = scratch(count as u64 * 4);
        let constraints = scratch(count as u64 * 16);
        let corrected = scratch(count as u64 * 16);
        let committed = scratch(count as u64 * 16);
        let status = scratch(16);
        let buffers = [
            &params,
            &positions,
            &heads,
            &next,
            &constraints,
            &corrected,
            &status,
            &committed,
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
            label: Some("liquid bindings"),
            layout: &group_layout,
            entries: &bindings,
        });
        let size = count as u64 * 32 + 32;
        let query = timestamps.then(|| {
            device.create_query_set(&wgpu::QuerySetDescriptor {
                label: Some("density diagnostic timing"),
                ty: wgpu::QueryType::Timestamp,
                count: 2,
            })
        });
        let timing = timestamps.then(|| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("density timestamp resolve"),
                size: 16,
                mapped_at_creation: false,
                usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
            })
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("diagnostic-only fluid readback"),
            size,
            mapped_at_creation: false,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        });
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut encoder = device.create_command_encoder(&Default::default());
        for (i, pipeline) in pipelines.iter().enumerate() {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("liquid phase barrier"),
                timestamp_writes: query.as_ref().and_then(|q| {
                    (i == 0 || i == pipelines.len() - 1).then_some(
                        wgpu::ComputePassTimestampWrites {
                            query_set: q,
                            beginning_of_pass_write_index: (i == 0).then_some(0),
                            end_of_pass_write_index: (i == pipelines.len() - 1).then_some(1),
                        },
                    )
                }),
            });
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            let lanes = if i == 0 {
                case.bucket_count.max(4)
            } else {
                count as u32
            };
            pass.dispatch_workgroups(lanes.div_ceil(64), 1, 1);
        }
        encoder.copy_buffer_to_buffer(&constraints, 0, &readback, 0, count as u64 * 16);
        encoder.copy_buffer_to_buffer(
            &committed,
            0,
            &readback,
            count as u64 * 16,
            count as u64 * 16,
        );
        encoder.copy_buffer_to_buffer(&status, 0, &readback, count as u64 * 32, 16);
        if let (Some(q), Some(t)) = (&query, &timing) {
            encoder.resolve_query_set(q, 0..2, t, 0);
            encoder.copy_buffer_to_buffer(t, 0, &readback, count as u64 * 32 + 16, 16);
        }
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await {
            panic!("liquid dispatch validation: {error}");
        }
        let mapped = slice.get_mapped_range();
        let flags = u32::from_le_bytes(mapped[count * 32..count * 32 + 4].try_into().unwrap());
        let elapsed_ms = query.as_ref().map(|_| {
            let offset = count * 32 + 16;
            let start = u64::from_le_bytes(mapped[offset..offset + 8].try_into().unwrap());
            let end = u64::from_le_bytes(mapped[offset + 8..offset + 16].try_into().unwrap());
            assert!(end >= start, "timestamp ordering");
            (end - start) as f64 * queue.get_timestamp_period() as f64 / 1e6
        });
        if case.expect_failure {
            assert_ne!(flags, 0, "{} must invalidate the candidate", case.name);
            let published: &[f32] = bytemuck::cast_slice(&mapped[count * 16..count * 32]);
            for (i, (got, original)) in published.iter().zip(&case.positions).enumerate() {
                assert_eq!(
                    got.to_bits(),
                    original.to_bits(),
                    "{} rollback component{i}",
                    case.name
                );
            }
        } else {
            assert_eq!(flags, 0, "{} unexpectedly invalid: {flags}", case.name);
            let actual: &[f32] = bytemuck::cast_slice(&mapped[..count * 32]);
            for (i, (&got, &want)) in actual.iter().zip(&case.expected).enumerate() {
                let error = (got as f64 - want).abs();
                let tolerance = 2e-7 + 3e-4 * want.abs();
                assert!(
                    got.is_finite() && error <= tolerance,
                    "{} component{i}: GPU{got} expected{want} error{error} tolerance{tolerance}",
                    case.name
                );
            }
            particles += count;
        }
        drop(mapped);
        readback.unmap();
        println!(
            "PASS {} particles={} flags={} diagnostic_gpu_ms={:?}",
            case.name, count, flags, elapsed_ms
        );
    }
    println!(
        "PASS {} fixtures, {} numerical particle cases; not scene/FPS acceptance",
        cases.len(),
        particles
    );
}
