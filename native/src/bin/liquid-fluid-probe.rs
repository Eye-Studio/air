//! Combined Vulkan liquid substep diagnostic: motion, density, frame bridge.
use serde::Deserialize;
use std::num::NonZeroU64;
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Density {
    h: f32,
    mass: f32,
    rest_density: f32,
    epsilon: f32,
    bucket_count: u32,
    max_visits: u32,
    iterations: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    parameters: Vec<f32>,
    limits: Vec<u32>,
    positions: Vec<f32>,
    velocities: Vec<f32>,
    density: Density,
    expected: Vec<f64>,
    vessel_state: Vec<f32>,
    #[serde(default)]
    expect_failure: bool,
    #[serde(default)]
    fail_density_iteration: Option<u32>,
    #[serde(default)]
    previous_name: Option<String>,
}

fn storage_ty(read_only: bool) -> wgpu::BindingType {
    wgpu::BindingType::Buffer {
        ty: if read_only {
            wgpu::BufferBindingType::Storage { read_only: true }
        } else {
            wgpu::BufferBindingType::Storage { read_only: false }
        },
        has_dynamic_offset: false,
        min_binding_size: None,
    }
}

fn bind_layout(device: &wgpu::Device, label: &str, readonly: &[u32]) -> wgpu::BindGroupLayout {
    let entries: Vec<_> = (0..8)
        .map(|binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: if binding == 0 {
                wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                }
            } else {
                storage_ty(readonly.contains(&binding))
            },
            count: None,
        })
        .collect();
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some(label),
        entries: &entries,
    })
}

fn pipeline(
    device: &wgpu::Device,
    layout: &wgpu::PipelineLayout,
    module: &wgpu::ShaderModule,
    entry: &'static str,
) -> wgpu::ComputePipeline {
    device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(entry),
        layout: Some(layout),
        module,
        entry_point: Some(entry),
        compilation_options: Default::default(),
        cache: None,
    })
}

fn bind_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    resources: [wgpu::BindingResource<'_>; 8],
) -> wgpu::BindGroup {
    let entries: Vec<_> = resources
        .into_iter()
        .enumerate()
        .map(|(i, resource)| wgpu::BindGroupEntry {
            binding: i as u32,
            resource,
        })
        .collect();
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("liquid fluid bindings"),
        layout,
        entries: &entries,
    })
}

fn entire(buffer: &wgpu::Buffer) -> wgpu::BindingResource<'_> {
    buffer.as_entire_binding()
}

fn slice(buffer: &wgpu::Buffer, offset: u64, size: u64) -> wgpu::BindingResource<'_> {
    wgpu::BindingResource::Buffer(wgpu::BufferBinding {
        buffer,
        offset,
        size: Some(NonZeroU64::new(size).unwrap()),
    })
}

fn dispatch(
    encoder: &mut wgpu::CommandEncoder,
    pipeline: &wgpu::ComputePipeline,
    group: &wgpu::BindGroup,
    groups: u32,
) {
    let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
        label: Some("liquid fluid phase"),
        timestamp_writes: None,
    });
    pass.set_pipeline(pipeline);
    pass.set_bind_group(0, group, &[]);
    pass.dispatch_workgroups(groups.max(1), 1, 1);
}

fn main() {
    pollster::block_on(run());
}

async fn check_vessel_capacity(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    layout: &wgpu::BindGroupLayout,
    validate: &wgpu::ComputePipeline,
    case: &Case,
) {
    for (label, candidate_bytes, public_bytes) in
        [("short candidate", 16, 48), ("short public", 48, 16)]
    {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let buffer = |size| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size,
                mapped_at_creation: false,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            })
        };
        let mut words: Vec<u32> = case.parameters.iter().map(|x| x.to_bits()).collect();
        words.extend_from_slice(&case.limits);
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("capacity witness parameters"),
            contents: bytemuck::cast_slice(&words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let frozen = buffer(48);
        let candidate = buffer(candidate_bytes);
        let trial_p = buffer(16);
        let trial_v = buffer(16);
        let status = buffer(528);
        let sentinel = vec![7.0f32; public_bytes as usize / 4];
        let public = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("unchanged public sentinel"),
            contents: bytemuck::cast_slice(&sentinel),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        });
        let unused = buffer(16);
        let group = bind_group(
            device,
            layout,
            [
                entire(&uniform),
                entire(&frozen),
                entire(&candidate),
                entire(&trial_p),
                entire(&trial_v),
                entire(&status),
                entire(&public),
                entire(&unused),
            ],
        );
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("capacity witness readback"),
            size: 20,
            mapped_at_creation: false,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        dispatch(&mut encoder, validate, &group, 1);
        encoder.copy_buffer_to_buffer(&status, 0, &readback, 0, 4);
        encoder.copy_buffer_to_buffer(&public, 0, &readback, 4, 16);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await {
            panic!("capacity witness: {error}");
        }
        let mapped = slice.get_mapped_range();
        assert_ne!(
            bytemuck::cast_slice::<u8, u32>(&mapped[..4])[0],
            0,
            "malformed commit accepted"
        );
        assert!(bytemuck::cast_slice::<u8, f32>(&mapped[4..])
            .iter()
            .all(|v| v.to_bits() == 7.0f32.to_bits()));
        drop(mapped);
        readback.unmap();
        println!("PASS vessel commit capacity {label}");
    }
}

async fn check_root_publication(device: &wgpu::Device, queue: &wgpu::Queue) {
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let layout = bind_layout(device, "liquid root publication ABI", &[2, 3, 4]);
    let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid root publication"),
        bind_group_layouts: &[&layout],
        push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("shared liquid root publication"),
        source: wgpu::ShaderSource::Wgsl(include_str!("../../../shaders/compute/liquid-root.wgsl").into()),
    });
    let validate = pipeline(device, &pl, &module, "validateRootPublication");
    let publish = pipeline(device, &pl, &module, "publishRoot");
    if let Some(error) = device.pop_error_scope().await { panic!("root pipelines: {error}"); }
    for (label, count, flag, status_words, working_count, vessel_count, accepted) in [
        ("success", 2u32, 0u32, 132usize, 2usize, 3usize, true),
        ("empty particles", 0, 0, 132, 2, 3, true),
        ("late sticky failure", 2, 1, 132, 2, 3, false),
        ("short working particles", 2, 0, 132, 1, 3, false),
        ("short committed vessel", 2, 0, 132, 2, 1, false),
        ("short status", 2, 0, 1, 2, 3, false),
        ("excess population", 8193, 0, 132, 2, 3, false),
    ] {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let init = |label, bytes: &[u8], usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(label), contents: bytes, usage,
        });
        let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC;
        let uniform = init("root count", bytemuck::cast_slice(&[count, 0u32, 0, 0]), wgpu::BufferUsages::UNIFORM);
        let mut flags = vec![0u32; status_words]; flags[0] = flag;
        let status = init("root sticky flags", bytemuck::cast_slice(&flags), storage);
        let p = [1.0f32, 2.0, 3.0, 4.0, -1.0, -2.0, -3.0, -4.0];
        let v = [0.1f32, 0.2, 0.3, 8.0, -0.1, -0.2, -0.3, 9.0];
        let body = [1.0f32, 2.0, 3.0, 7.0, 0.0, 0.0, 0.0, 1.0, 2_000_000.0, 0.155, 11.0, 12.0];
        let wp = init("private root positions", bytemuck::cast_slice(&p[..working_count * 4]), storage);
        let wv = init("private root velocities", bytemuck::cast_slice(&v), storage);
        let wb = init("private root vessel", bytemuck::cast_slice(&body), storage);
        let cp = init("public root positions", bytemuck::cast_slice(&[99.0f32; 8]), storage);
        let cv = init("public root velocities", bytemuck::cast_slice(&[99.0f32; 8]), storage);
        let cb = init("public root vessel", bytemuck::cast_slice(&vec![99.0f32; vessel_count * 4]), storage);
        let group = bind_group(device, &layout, [entire(&uniform), entire(&status), entire(&wp),
            entire(&wv), entire(&wb), entire(&cp), entire(&cv), entire(&cb)]);
        let body_bytes = (vessel_count * 16) as u64;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("root diagnostic readback"), size: 68 + body_bytes,
            mapped_at_creation: false,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        dispatch(&mut encoder, &validate, &group, 1);
        dispatch(&mut encoder, &publish, &group, count.div_ceil(64));
        encoder.copy_buffer_to_buffer(&status, 0, &readback, 0, 4);
        encoder.copy_buffer_to_buffer(&cp, 0, &readback, 4, 32);
        encoder.copy_buffer_to_buffer(&cv, 0, &readback, 36, 32);
        encoder.copy_buffer_to_buffer(&cb, 0, &readback, 68, body_bytes);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| { tx.send(r).unwrap(); });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await { panic!("root witness {label}: {error}"); }
        let mapped = slice.get_mapped_range();
        let result_flag = bytemuck::cast_slice::<u8, u32>(&mapped[..4])[0];
        assert_eq!(result_flag == 0, accepted, "root flag {label}");
        let values = bytemuck::cast_slice::<u8, f32>(&mapped[4..]);
        let mut expected = vec![99.0f32; 16 + vessel_count * 4];
        if accepted {
            if count != 0 { expected[..8].copy_from_slice(&p); expected[8..16].copy_from_slice(&v); }
            expected[16..].copy_from_slice(&body);
        }
        assert!(values.iter().zip(&expected).all(|(a, b)| a.to_bits() == b.to_bits()), "root publication {label}");
        drop(mapped); readback.unmap();
        println!("PASS root publication {label}");
    }
}

async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert!(
        args.len() == 6 || args.len() == 7,
        "usage: liquid-fluid-probe <contact WGSL> <motion WGSL> <density WGSL> <bridge WGSL> <fixture JSON> [results JSON]"
    );
    let contact = std::fs::read_to_string(&args[1]).unwrap();
    let motion_src = format!("{contact}\n{}", std::fs::read_to_string(&args[2]).unwrap());
    let density_src = std::fs::read_to_string(&args[3]).unwrap();
    let bridge_src = format!("{contact}\n{}", std::fs::read_to_string(&args[4]).unwrap());
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[5]).unwrap()).unwrap();
    assert!(!cases.is_empty(), "empty fixture is not acceptance");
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
    println!("liquid-fluid-probe adapter={:?}", adapter.get_info());
    check_root_publication(&device, &queue).await;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let motion_bgl = bind_layout(&device, "liquid motion ABI", &[1, 2]);
    let density_bgl = bind_layout(&device, "liquid density ABI", &[1]);
    let bridge_bgl = bind_layout(&device, "liquid bridge ABI", &[1, 2, 3]);
    let motion_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid motion"),
        bind_group_layouts: &[&motion_bgl],
        push_constant_ranges: &[],
    });
    let density_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid density"),
        bind_group_layouts: &[&density_bgl],
        push_constant_ranges: &[],
    });
    let bridge_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid bridge"),
        bind_group_layouts: &[&bridge_bgl],
        push_constant_ranges: &[],
    });
    let motion_mod = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("contact+motion"),
        source: wgpu::ShaderSource::Wgsl(motion_src.into()),
    });
    let density_mod = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("density"),
        source: wgpu::ShaderSource::Wgsl(density_src.into()),
    });
    let bridge_mod = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("contact+bridge"),
        source: wgpu::ShaderSource::Wgsl(bridge_src.into()),
    });
    let motion_pipes = ["clearMotion", "predictLiquid", "commitMotion"]
        .map(|entry| pipeline(&device, &motion_pl, &motion_mod, entry));
    let density_pipes = [
        "clearCells",
        "buildCells",
        "densityLambda",
        "projectPositions",
        "commitPositions",
    ]
    .map(|entry| pipeline(&device, &density_pl, &density_mod, entry));
    let clear_frame = pipeline(&device, &bridge_pl, &bridge_mod, "clearFrame");
    let fold_motion = pipeline(&device, &bridge_pl, &bridge_mod, "foldMotion");
    let fold_density = pipeline(&device, &bridge_pl, &bridge_mod, "foldDensity");
    let prepare = pipeline(&device, &bridge_pl, &bridge_mod, "prepareCorrection");
    let reconstruct = pipeline(&device, &bridge_pl, &bridge_mod, "reconstructVelocity");
    let commit_frame = pipeline(&device, &bridge_pl, &bridge_mod, "commitFrame");
    let prepare_vessel = pipeline(&device, &bridge_pl, &bridge_mod, "prepareVesselFrame");
    let commit_vessel = pipeline(&device, &bridge_pl, &bridge_mod, "commitVesselFrame");
    let validate_vessel = pipeline(&device, &bridge_pl, &bridge_mod, "validateVesselCommit");
    if let Some(error) = device.pop_error_scope().await {
        panic!("liquid fluid pipeline validation: {error}");
    }

    check_vessel_capacity(&device, &queue, &bridge_bgl, &validate_vessel, &cases[0]).await;

    let mut results = Vec::new();
    let mut previous: Option<(
        String,
        wgpu::Buffer,
        wgpu::Buffer,
        wgpu::Buffer,
        usize,
        Vec<f32>,
    )> = None;
    let mut previous_particles: Option<Vec<f32>> = None;
    for case in &cases {
        let count = case.positions.len() / 4;
        assert!(count > 0 && count <= 8192);
        assert_eq!(case.positions.len(), count * 4);
        assert_eq!(case.velocities.len(), count * 4);
        assert_eq!(case.expected.len(), count * 8);
        assert_eq!(case.parameters.len(), 28);
        assert_eq!(case.limits.len(), 4);
        assert_eq!(case.limits[0], count as u32);
        assert_eq!(case.vessel_state.len(), 12);
        assert!(case.density.iterations >= 1 && case.density.iterations <= 4);
        assert!(case.density.bucket_count > 0 && case.density.bucket_count <= 65536);
        assert!(case
            .positions
            .iter()
            .chain(&case.velocities)
            .chain(&case.parameters)
            .all(|v| v.is_finite()));
        let bytes = (count as u64) * 16;
        let persist = |label, contents: &[u8]| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some(label),
                contents,
                usage: wgpu::BufferUsages::STORAGE
                    | wgpu::BufferUsages::COPY_SRC
                    | wgpu::BufferUsages::COPY_DST,
            })
        };
        let scratch = |label, size| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size,
                mapped_at_creation: false,
                usage: wgpu::BufferUsages::STORAGE
                    | wgpu::BufferUsages::COPY_SRC
                    | wgpu::BufferUsages::COPY_DST,
            })
        };
        let mut motion_words: Vec<u32> = case.parameters.iter().map(|x| x.to_bits()).collect();
        motion_words.extend_from_slice(&case.limits);
        let mut static_params = case.parameters.clone();
        static_params[0] = 0.0;
        static_params[1] = 0.0;
        static_params[2] = 0.0;
        static_params[3] = 1.0;
        static_params[10] = 0.0;
        for i in 0..8 {
            static_params[12 + i] = static_params[20 + i];
        }
        let mut static_words: Vec<u32> = static_params.iter().map(|x| x.to_bits()).collect();
        static_words.extend_from_slice(&case.limits);
        let original_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("original motion uniform"),
            contents: bytemuck::cast_slice(&motion_words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let static_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("static correction uniform"),
            contents: bytemuck::cast_slice(&static_words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let density_words = [
            count as u32,
            case.density.bucket_count,
            case.density.max_visits,
            0,
            case.density.h.to_bits(),
            case.density.mass.to_bits(),
            case.density.rest_density.to_bits(),
            case.density.epsilon.to_bits(),
        ];
        let density_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("density uniform"),
            contents: bytemuck::cast_slice(&density_words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let frame_p = persist("frame positions", bytemuck::cast_slice(&case.positions));
        let frame_v = persist("frame velocities", bytemuck::cast_slice(&case.velocities));
        let trial_p = scratch("private trial positions", bytes);
        let trial_v = scratch("private trial velocities", bytes);
        let new_trial_p = scratch("static output positions", bytes);
        let new_trial_v = scratch("static output velocities", bytes);
        let motion_cand_p = scratch("motion candidate positions", bytes);
        let motion_cand_v = scratch("motion candidate velocities", bytes);
        let density_heads = scratch("density heads", case.density.bucket_count as u64 * 4);
        let density_next = scratch("density next", count as u64 * 4);
        let density_constraints = scratch("density constraints", bytes);
        let density_corrected = scratch("density corrected private", bytes);
        let density_published = scratch("density published public", bytes);
        let public_p = scratch("frame public positions", bytes);
        let public_v = scratch("frame public velocities", bytes);
        let frozen_vessel = persist(
            "frozen vessel/time",
            bytemuck::cast_slice(&case.vessel_state),
        );
        let candidate_vessel = scratch("candidate vessel/time", 48);
        let public_vessel = scratch("published vessel/time", 48);
        let status = scratch("aggregate status 528", 528);
        let motion_initial = bind_group(
            &device,
            &motion_bgl,
            [
                entire(&original_uniform),
                entire(&frame_p),
                entire(&frame_v),
                entire(&motion_cand_p),
                entire(&motion_cand_v),
                slice(&status, 512, 16),
                entire(&trial_p),
                entire(&trial_v),
            ],
        );
        let motion_static = bind_group(
            &device,
            &motion_bgl,
            [
                entire(&static_uniform),
                entire(&trial_p),
                entire(&trial_v),
                entire(&motion_cand_p),
                entire(&motion_cand_v),
                slice(&status, 512, 16),
                entire(&new_trial_p),
                entire(&new_trial_v),
            ],
        );
        let density_group_for = |uniform: &wgpu::Buffer| {
            bind_group(
                &device,
                &density_bgl,
                [
                    entire(uniform),
                    entire(&trial_p),
                    entire(&density_heads),
                    entire(&density_next),
                    entire(&density_constraints),
                    entire(&density_corrected),
                    slice(&status, 256, 16),
                    entire(&density_published),
                ],
            )
        };
        let density_group = density_group_for(&density_uniform);
        let mut failure_words = density_words;
        failure_words[2] = 1;
        let failure_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("diagnostic late density failure"),
            contents: bytemuck::cast_slice(&failure_words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let failure_group = density_group_for(&failure_uniform);
        if let Some(iteration) = case.fail_density_iteration {
            assert!(case.expect_failure && iteration > 0 && iteration < case.density.iterations);
        }
        let density_history = scratch(
            "diagnostic density flags",
            case.density.iterations as u64 * 4,
        );
        let bridge_frame = bind_group(
            &device,
            &bridge_bgl,
            [
                entire(&original_uniform),
                entire(&frame_p),
                entire(&frame_v),
                entire(&trial_p),
                entire(&trial_v),
                entire(&status),
                entire(&public_p),
                entire(&public_v),
            ],
        );
        let bridge_prepare = bind_group(
            &device,
            &bridge_bgl,
            [
                entire(&original_uniform),
                entire(&frame_p),
                entire(&frame_v),
                entire(&trial_p),
                entire(&trial_v),
                entire(&status),
                entire(&density_published),
                entire(&public_v),
            ],
        );
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("diagnostic fluid readback"),
            size: bytes * 2 + 16 + case.density.iterations as u64 * 4 + 48,
            mapped_at_creation: false,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        });
        let vessel_prepare_group = bind_group(
            &device,
            &bridge_bgl,
            [
                entire(&original_uniform),
                entire(&frozen_vessel),
                entire(&frozen_vessel),
                entire(&trial_p),
                entire(&trial_v),
                entire(&status),
                entire(&candidate_vessel),
                entire(&public_vessel),
            ],
        );
        let vessel_commit_group = bind_group(
            &device,
            &bridge_bgl,
            [
                entire(&original_uniform),
                entire(&frozen_vessel),
                entire(&candidate_vessel),
                entire(&trial_p),
                entire(&trial_v),
                entire(&status),
                entire(&public_vessel),
                entire(&public_v),
            ],
        );
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut encoder = device.create_command_encoder(&Default::default());
        if let Some(name) = &case.previous_name {
            let (last_name, last_p, last_v, last_vessel, last_count, _) =
                previous.as_ref().expect("missing previous fluid state");
            assert_eq!(name, last_name);
            assert_eq!(*last_count, count);
            assert!(
                !case.expect_failure,
                "chained failure requires frozen GPU-state oracle"
            );
            encoder.copy_buffer_to_buffer(last_p, 0, &frame_p, 0, bytes);
            encoder.copy_buffer_to_buffer(last_v, 0, &frame_v, 0, bytes);
            encoder.copy_buffer_to_buffer(last_vessel, 0, &frozen_vessel, 0, 48);
        }
        dispatch(&mut encoder, &clear_frame, &bridge_frame, 1);
        for (i, pipe) in motion_pipes.iter().enumerate() {
            dispatch(
                &mut encoder,
                pipe,
                &motion_initial,
                if i == 0 {
                    1
                } else {
                    (count as u32).div_ceil(64)
                },
            );
        }
        dispatch(&mut encoder, &fold_motion, &bridge_frame, 1);
        let particle_groups = (count as u32).div_ceil(64);
        for iteration in 0..case.density.iterations {
            let iteration_group = if case.fail_density_iteration == Some(iteration) {
                &failure_group
            } else {
                &density_group
            };
            for (i, pipe) in density_pipes.iter().enumerate() {
                let groups = if i == 0 {
                    case.density.bucket_count.max(4).div_ceil(64)
                } else {
                    particle_groups
                };
                dispatch(&mut encoder, pipe, iteration_group, groups);
            }
            encoder.copy_buffer_to_buffer(&status, 256, &density_history, iteration as u64 * 4, 4);
            dispatch(&mut encoder, &fold_density, &bridge_frame, 1);
            dispatch(&mut encoder, &prepare, &bridge_prepare, particle_groups);
            for (i, pipe) in motion_pipes.iter().enumerate() {
                dispatch(
                    &mut encoder,
                    pipe,
                    &motion_static,
                    if i == 0 { 1 } else { particle_groups },
                );
            }
            dispatch(&mut encoder, &fold_motion, &bridge_frame, 1);
            encoder.copy_buffer_to_buffer(&new_trial_p, 0, &trial_p, 0, bytes);
        }
        dispatch(&mut encoder, &reconstruct, &bridge_frame, particle_groups);
        dispatch(&mut encoder, &validate_vessel, &vessel_commit_group, 1);
        dispatch(&mut encoder, &prepare_vessel, &vessel_prepare_group, 1);
        dispatch(&mut encoder, &commit_frame, &bridge_frame, particle_groups);
        dispatch(&mut encoder, &commit_vessel, &vessel_commit_group, 1);
        encoder.copy_buffer_to_buffer(&public_p, 0, &readback, 0, bytes);
        encoder.copy_buffer_to_buffer(&public_v, 0, &readback, bytes, bytes);
        encoder.copy_buffer_to_buffer(&status, 0, &readback, bytes * 2, 16);
        encoder.copy_buffer_to_buffer(
            &density_history,
            0,
            &readback,
            bytes * 2 + 16,
            case.density.iterations as u64 * 4,
        );
        let vessel_offset = bytes * 2 + 16 + case.density.iterations as u64 * 4;
        encoder.copy_buffer_to_buffer(&public_vessel, 0, &readback, vessel_offset, 48);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await {
            panic!("liquid fluid dispatch validation: {error}");
        }
        let mapped = slice.get_mapped_range();
        let actual: &[f32] = bytemuck::cast_slice(&mapped[..count * 32]);
        let stats: &[u32] = bytemuck::cast_slice(&mapped[count * 32..count * 32 + 16]);
        let density_flags: &[u32] =
            bytemuck::cast_slice(&mapped[count * 32 + 16..vessel_offset as usize]);
        let vessel_actual: &[f32] = bytemuck::cast_slice(&mapped[vessel_offset as usize..]);
        let vessel_input = if case.previous_name.is_some() {
            &previous.as_ref().unwrap().5
        } else {
            &case.vessel_state
        };
        let particle_input: Vec<f32> = if case.previous_name.is_some() {
            previous_particles.as_ref().unwrap().clone()
        } else {
            case.positions
                .iter()
                .chain(&case.velocities)
                .copied()
                .collect()
        };
        if case.expect_failure || case.parameters[3] == 0.0 {
            for (got, original) in vessel_actual.iter().zip(vessel_input) {
                assert_eq!(
                    got.to_bits(),
                    original.to_bits(),
                    "vessel/time atomic rollback"
                );
            }
        } else {
            for i in 0..3 {
                assert_eq!(
                    vessel_actual[i].to_bits(),
                    case.parameters[20 + i].to_bits()
                );
            }
            assert_eq!(vessel_actual[3].to_bits(), case.vessel_state[3].to_bits());
            for i in 0..4 {
                assert_eq!(
                    vessel_actual[4 + i].to_bits(),
                    case.parameters[24 + i].to_bits()
                );
            }
            let expected_time =
                vessel_input[8] as f64 + vessel_input[9] as f64 + case.parameters[3] as f64;
            let actual_time = vessel_actual[8] as f64 + vessel_actual[9] as f64;
            let low_ulp = if vessel_actual[9] == 0.0 {
                2.0f64.powi(-149)
            } else {
                2.0f64
                    .powf((vessel_actual[9] as f64).abs().log2().floor() - 23.0)
                    .max(2.0f64.powi(-149))
            };
            assert!(
                (actual_time - expected_time).abs()
                    <= low_ulp * 0.5 + expected_time.abs() * f64::EPSILON * 2.0,
                "{} clock input={:?} actual={:?} dt={} expected={} actual={}",
                case.name,
                &case.vessel_state[8..10],
                &vessel_actual[8..10],
                case.parameters[3],
                expected_time,
                actual_time
            );
        }
        if let Some(iteration) = case.fail_density_iteration {
            assert!(density_flags[..iteration as usize]
                .iter()
                .all(|flag| *flag == 0));
            assert_ne!(
                density_flags[iteration as usize], 0,
                "late density failure not exercised"
            );
        }
        if case.expect_failure {
            assert_ne!(stats[0], 0, "{} expected failure", case.name);
            for (i, (got, want)) in actual.iter().zip(&particle_input).enumerate() {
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
                "{} unexpected fluid failure {}",
                case.name, stats[0]
            );
            if case.parameters[3] == 0.0 {
                for (got, original) in actual.iter().zip(&particle_input) {
                    assert_eq!(
                        got.to_bits(),
                        original.to_bits(),
                        "paused state must be bit-exact"
                    );
                }
            }
            for (i, (got, want)) in actual.iter().zip(&case.expected).enumerate() {
                let pos = i < count * 4;
                let tolerance =
                    if pos { 2e-5 } else { 1e-3 } + want.abs() * if pos { 2e-4 } else { 3e-4 };
                assert!(
                    got.is_finite() && (*got as f64 - want).abs() <= tolerance,
                    "{} component{i}: GPU{got} expected{want} tolerance{tolerance}",
                    case.name
                );
            }
        }
        results.push(serde_json::json!({
            "name": case.name,
            "actual": actual,
            "status": stats,
            "densityFlags": density_flags,
            "vesselActual": vessel_actual,
            "vesselInput": vessel_input,
        }));
        println!(
            "PASS {} count={} flags={} work={}",
            case.name, count, stats[0], stats[1]
        );
        let vessel_snapshot = vessel_actual.to_vec();
        previous_particles = Some(actual.to_vec());
        drop(mapped);
        readback.unmap();
        previous = Some((
            case.name.clone(),
            public_p,
            public_v,
            public_vessel,
            count,
            vessel_snapshot,
        ));
    }
    if let Some(path) = args.get(6) {
        std::fs::write(path, serde_json::to_vec_pretty(&results).unwrap()).unwrap();
    }
    println!(
        "PASS {} combined liquid fixtures; not root-frame/surface/scene acceptance",
        cases.len()
    );
}
