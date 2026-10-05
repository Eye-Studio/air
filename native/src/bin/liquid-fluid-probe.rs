//! Combined Vulkan liquid substep diagnostic: motion, density, frame bridge.
//! Optional composed root-frame witness (len9 CLI) encodes the RHI stepFrame schedule.
//! observeOnly cases retain solver rejection as diagnostic output, not acceptance.
use serde::Deserialize;
use std::num::NonZeroU64;
use wgpu::util::DeviceExt;
#[path = "liquid-fluid-probe/surface_step.rs"]
mod surface_step;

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
    #[serde(default)]
    observe_only: bool,
    #[serde(default)]
    stage_diagnostics: bool,
    #[serde(default)]
    surface_energy_words: Option<Vec<u32>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RootSubstep {
    parameters: Vec<f32>,
    limits: Vec<u32>,
    density: Density,
    #[serde(default)]
    fail_density_iteration: Option<u32>,
    #[serde(default)]
    inject_work_overflow: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RootCase {
    name: String,
    positions: Vec<f32>,
    velocities: Vec<f32>,
    vessel_state: Vec<f32>,
    substeps: Vec<RootSubstep>,
    #[serde(default)]
    expect_failure: bool,
}

struct FluidPipelines<'a> {
    motion: &'a [wgpu::ComputePipeline; 3],
    density: &'a [wgpu::ComputePipeline; 5],
    clear_frame: &'a wgpu::ComputePipeline,
    fold_motion: &'a wgpu::ComputePipeline,
    fold_density: &'a wgpu::ComputePipeline,
    prepare: &'a wgpu::ComputePipeline,
    reconstruct: &'a wgpu::ComputePipeline,
    commit_frame: &'a wgpu::ComputePipeline,
    validate_vessel: &'a wgpu::ComputePipeline,
    prepare_vessel: &'a wgpu::ComputePipeline,
    commit_vessel: &'a wgpu::ComputePipeline,
}

struct FluidBindGroups<'a> {
    motion_initial: &'a wgpu::BindGroup,
    motion_static: &'a wgpu::BindGroup,
    density: &'a wgpu::BindGroup,
    density_failure: &'a wgpu::BindGroup,
    bridge_frame: &'a wgpu::BindGroup,
    bridge_prepare: &'a wgpu::BindGroup,
    reconstruct: &'a wgpu::BindGroup,
    vessel_prepare: &'a wgpu::BindGroup,
    vessel_commit: &'a wgpu::BindGroup,
}

struct FluidSubstepParams {
    clear_status: bool,
    count: u32,
    bucket_count: u32,
    iterations: u32,
    fail_density_iteration: Option<u32>,
    density_snapshot_bytes: u64,
}

/// Shared combined-pass schedule for legacy single-step and root private substeps.
fn encode_combined_substep(
    encoder: &mut wgpu::CommandEncoder,
    pipes: &FluidPipelines<'_>,
    groups: &FluidBindGroups<'_>,
    params: &FluidSubstepParams,
    status: &wgpu::Buffer,
    density_history: &wgpu::Buffer,
    trial_p: &wgpu::Buffer,
    new_trial_p: &wgpu::Buffer,
    trial_v: &wgpu::Buffer,
    prediction_p: &wgpu::Buffer,
    prediction_v: &wgpu::Buffer,
    particle_bytes: u64,
    stage_trace: Option<&wgpu::Buffer>,
    initial_candidates: Option<(&wgpu::Buffer, &wgpu::Buffer, &wgpu::Buffer)>,
) {
    let mut stage_index = 0u64;
    if params.clear_status {
        dispatch(encoder, pipes.clear_frame, groups.bridge_frame, 1);
    }
    for (i, pipe) in pipes.motion.iter().enumerate() {
        dispatch(
            encoder,
            pipe,
            groups.motion_initial,
            if i == 0 { 1 } else { params.count.div_ceil(64) },
        );
    }
    dispatch(encoder, pipes.fold_motion, groups.bridge_frame, 1);
    if particle_bytes > 0 {
        encoder.copy_buffer_to_buffer(trial_p, 0, prediction_p, 0, particle_bytes);
        encoder.copy_buffer_to_buffer(trial_v, 0, prediction_v, 0, particle_bytes);
    }
    snapshot_stage(encoder, status, stage_trace, &mut stage_index);
    if let Some((positions, velocities, trace)) = initial_candidates {
        encoder.copy_buffer_to_buffer(positions, 0, trace, 0, particle_bytes);
        encoder.copy_buffer_to_buffer(velocities, 0, trace, particle_bytes, particle_bytes);
    }
    let particle_groups = params.count.div_ceil(64);
    for iteration in 0..params.iterations {
        let iteration_group = if params.fail_density_iteration == Some(iteration) {
            groups.density_failure
        } else {
            groups.density
        };
        for (i, pipe) in pipes.density.iter().enumerate() {
            let groups_n = if i == 0 {
                params.bucket_count.max(4).div_ceil(64)
            } else {
                particle_groups
            };
            dispatch(encoder, pipe, iteration_group, groups_n);
        }
        encoder.copy_buffer_to_buffer(
            status,
            256,
            density_history,
            iteration as u64 * params.density_snapshot_bytes,
            params.density_snapshot_bytes,
        );
        dispatch(encoder, pipes.fold_density, groups.bridge_frame, 1);
        snapshot_stage(encoder, status, stage_trace, &mut stage_index);
        dispatch(
            encoder,
            pipes.prepare,
            groups.bridge_prepare,
            particle_groups,
        );
        for (i, pipe) in pipes.motion.iter().enumerate() {
            dispatch(
                encoder,
                pipe,
                groups.motion_static,
                if i == 0 { 1 } else { particle_groups },
            );
        }
        dispatch(encoder, pipes.fold_motion, groups.bridge_frame, 1);
        snapshot_stage(encoder, status, stage_trace, &mut stage_index);
        if particle_bytes > 0 {
            encoder.copy_buffer_to_buffer(new_trial_p, 0, trial_p, 0, particle_bytes);
        }
    }
    dispatch(
        encoder,
        pipes.reconstruct,
        groups.reconstruct,
        particle_groups,
    );
    dispatch(encoder, pipes.validate_vessel, groups.vessel_commit, 1);
    snapshot_stage(encoder, status, stage_trace, &mut stage_index);
    dispatch(encoder, pipes.prepare_vessel, groups.vessel_prepare, 1);
    snapshot_stage(encoder, status, stage_trace, &mut stage_index);
    dispatch(
        encoder,
        pipes.commit_frame,
        groups.bridge_frame,
        particle_groups,
    );
    dispatch(encoder, pipes.commit_vessel, groups.vessel_commit, 1);
    snapshot_stage(encoder, status, stage_trace, &mut stage_index);
}

fn snapshot_stage(encoder: &mut wgpu::CommandEncoder, status: &wgpu::Buffer,
    trace: Option<&wgpu::Buffer>, index: &mut u64) {
    if let Some(trace) = trace {
        for (word, offset) in [0, 256, 512].into_iter().enumerate() {
            encoder.copy_buffer_to_buffer(status, offset, trace, *index * 48 + word as u64 * 16, 16);
        }
        *index += 1;
    }
}

fn diagnostic_stage_names(iterations: u32) -> Vec<String> {
    let mut names = vec!["initialMotion".to_string()];
    for i in 0..iterations {
        names.push(format!("density-{i}")); names.push(format!("correction-{i}"));
    }
    names.extend(["velocityAndCapacity", "vesselPrepare", "publication"].map(str::to_string));
    names
}

#[test]
fn stage_trace_has_one_record_per_snapshot() {
    for iterations in [1, 4, 16] {
        let names = diagnostic_stage_names(iterations);
        assert_eq!(names.len(), (4 + iterations * 2) as usize);
        assert_eq!(names[0], "initialMotion");
        assert_eq!(names[1], "density-0");
        assert_eq!(names[2], "correction-0");
        assert_eq!(names.last().unwrap(), "publication");
    }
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

fn binding_bytes(count: usize) -> u64 {
    (count.max(1) as u64) * 16
}

fn density_uniform_words(count: u32, density: &Density) -> [u32; 8] {
    [
        count,
        density.bucket_count,
        density.max_visits,
        0,
        density.h.to_bits(),
        density.mass.to_bits(),
        density.rest_density.to_bits(),
        density.epsilon.to_bits(),
    ]
}

fn static_parameter_words(parameters: &[f32], limits: &[u32]) -> Vec<u32> {
    let mut static_params = parameters.to_vec();
    static_params[0] = 0.0;
    static_params[1] = 0.0;
    static_params[2] = 0.0;
    static_params[3] = 1.0;
    static_params[10] = 0.0;
    for i in 0..8 {
        static_params[12 + i] = static_params[20 + i];
    }
    let mut words: Vec<u32> = static_params.iter().map(|x| x.to_bits()).collect();
    words.extend_from_slice(limits);
    words
}

fn motion_parameter_words(parameters: &[f32], limits: &[u32]) -> Vec<u32> {
    let mut words: Vec<u32> = parameters.iter().map(|x| x.to_bits()).collect();
    words.extend_from_slice(limits);
    words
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
        source: wgpu::ShaderSource::Wgsl(
            include_str!("../../../shaders/compute/liquid-root.wgsl").into(),
        ),
    });
    let validate = pipeline(device, &pl, &module, "validateRootPublication");
    let publish = pipeline(device, &pl, &module, "publishRoot");
    if let Some(error) = device.pop_error_scope().await {
        panic!("root pipelines: {error}");
    }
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
        let init = |label, bytes: &[u8], usage| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some(label),
                contents: bytes,
                usage,
            })
        };
        let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC;
        let uniform = init(
            "root count",
            bytemuck::cast_slice(&[count, 0u32, 0, 0]),
            wgpu::BufferUsages::UNIFORM,
        );
        let mut flags = vec![0u32; status_words];
        flags[0] = flag;
        let status = init("root sticky flags", bytemuck::cast_slice(&flags), storage);
        let p = [1.0f32, 2.0, 3.0, 4.0, -1.0, -2.0, -3.0, -4.0];
        let v = [0.1f32, 0.2, 0.3, 8.0, -0.1, -0.2, -0.3, 9.0];
        let body = [
            1.0f32,
            2.0,
            3.0,
            7.0,
            0.0,
            0.0,
            0.0,
            1.0,
            2_000_000.0,
            0.155,
            11.0,
            12.0,
        ];
        let wp = init(
            "private root positions",
            bytemuck::cast_slice(&p[..working_count * 4]),
            storage,
        );
        let wv = init("private root velocities", bytemuck::cast_slice(&v), storage);
        let wb = init("private root vessel", bytemuck::cast_slice(&body), storage);
        let cp = init(
            "public root positions",
            bytemuck::cast_slice(&[99.0f32; 8]),
            storage,
        );
        let cv = init(
            "public root velocities",
            bytemuck::cast_slice(&[99.0f32; 8]),
            storage,
        );
        let cb = init(
            "public root vessel",
            bytemuck::cast_slice(&vec![99.0f32; vessel_count * 4]),
            storage,
        );
        let group = bind_group(
            device,
            &layout,
            [
                entire(&uniform),
                entire(&status),
                entire(&wp),
                entire(&wv),
                entire(&wb),
                entire(&cp),
                entire(&cv),
                entire(&cb),
            ],
        );
        let body_bytes = (vessel_count * 16) as u64;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("root diagnostic readback"),
            size: 68 + body_bytes,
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
        slice.map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await {
            panic!("root witness {label}: {error}");
        }
        let mapped = slice.get_mapped_range();
        let result_flag = bytemuck::cast_slice::<u8, u32>(&mapped[..4])[0];
        assert_eq!(result_flag == 0, accepted, "root flag {label}");
        let values = bytemuck::cast_slice::<u8, f32>(&mapped[4..]);
        let mut expected = vec![99.0f32; 16 + vessel_count * 4];
        if accepted {
            if count != 0 {
                expected[..8].copy_from_slice(&p);
                expected[8..16].copy_from_slice(&v);
            }
            expected[16..].copy_from_slice(&body);
        }
        assert!(
            values
                .iter()
                .zip(&expected)
                .all(|(a, b)| a.to_bits() == b.to_bits()),
            "root publication {label}"
        );
        drop(mapped);
        readback.unmap();
        println!("PASS root publication {label}");
    }
}

async fn run_root_frames(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    motion_bgl: &wgpu::BindGroupLayout,
    density_bgl: &wgpu::BindGroupLayout,
    bridge_bgl: &wgpu::BindGroupLayout,
    root_bgl: &wgpu::BindGroupLayout,
    pipes: &FluidPipelines<'_>,
    root_validate: &wgpu::ComputePipeline,
    root_publish: &wgpu::ComputePipeline,
    root_cases: &[RootCase],
    results_path: &str,
) {
    let mut root_results = Vec::new();
    for case in root_cases {
        let count = case.positions.len() / 4;
        assert!(count <= 8192);
        assert_eq!(case.positions.len(), count * 4);
        assert_eq!(case.velocities.len(), count * 4);
        assert_eq!(case.vessel_state.len(), 12);
        assert!(!case.substeps.is_empty() && case.substeps.len() <= 16);
        assert!(case
            .positions
            .iter()
            .chain(&case.velocities)
            .chain(&case.vessel_state)
            .all(|v| v.is_finite()));
        for step in &case.substeps {
            assert_eq!(step.parameters.len(), 28);
            assert_eq!(step.limits.len(), 4);
            assert_eq!(step.limits[0], count as u32);
            assert!(step.density.iterations >= 1 && step.density.iterations <= 4);
            assert!(step.density.bucket_count > 0 && step.density.bucket_count <= 65536);
            assert!(step.parameters.iter().all(|v| v.is_finite()));
            if let Some(iteration) = step.fail_density_iteration {
                assert!(
                    case.expect_failure && iteration > 0 && iteration < step.density.iterations
                );
            }
        }

        let particle_bytes = (count as u64) * 16;
        let bind_bytes = binding_bytes(count);
        let max_buckets = case
            .substeps
            .iter()
            .map(|s| s.density.bucket_count)
            .max()
            .unwrap();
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

        let mut public_p_init = case.positions.clone();
        let mut public_v_init = case.velocities.clone();
        if count == 0 {
            public_p_init = vec![0.0; 4];
            public_v_init = vec![0.0; 4];
        }
        let public_p = persist(
            "root public positions",
            bytemuck::cast_slice(&public_p_init),
        );
        let public_v = persist(
            "root public velocities",
            bytemuck::cast_slice(&public_v_init),
        );
        let public_vessel = persist(
            "root public vessel",
            bytemuck::cast_slice(&case.vessel_state),
        );
        let working_p = persist(
            "root working positions",
            bytemuck::cast_slice(&public_p_init),
        );
        let working_v = persist(
            "root working velocities",
            bytemuck::cast_slice(&public_v_init),
        );
        let working_vessel = persist(
            "root working vessel",
            bytemuck::cast_slice(&case.vessel_state),
        );
        let frozen_p = scratch("root frozen positions", bind_bytes);
        let frozen_v = scratch("root frozen velocities", bind_bytes);
        let frozen_vessel = scratch("root frozen vessel", 48);
        let trial_p = scratch("root trial positions", bind_bytes);
        let trial_v = scratch("root trial velocities", bind_bytes);
        let prediction_p = scratch("root prediction positions", bind_bytes);
        let prediction_v = scratch("root prediction velocities", bind_bytes);
        let new_trial_p = scratch("root static output positions", bind_bytes);
        let new_trial_v = scratch("root static output velocities", bind_bytes);
        let motion_cand_p = scratch("root motion candidate positions", bind_bytes);
        let motion_cand_v = scratch("root motion candidate velocities", bind_bytes);
        let density_heads = scratch("root density heads", max_buckets as u64 * 4);
        let density_next = scratch("root density next", (count.max(1) as u64) * 4);
        let density_constraints = scratch("root density constraints", bind_bytes);
        let density_corrected = scratch("root density corrected private", bind_bytes);
        let density_published = scratch("root density published private", bind_bytes);
        let candidate_vessel = scratch("root candidate vessel", 48);
        let status = scratch("root aggregate status 528", 528);

        let n_substeps = case.substeps.len();
        let density_flag_words: u64 = case
            .substeps
            .iter()
            .map(|s| s.density.iterations as u64)
            .sum();
        let substep_flag_buf = scratch("root substep flags", n_substeps as u64 * 4);
        let density_hist_buf = scratch("root density flag history", density_flag_words.max(1) * 16);
        let vessel_hist_buf = scratch("root vessel history", n_substeps as u64 * 48);
        let particle_hist_size = particle_bytes * 4 * n_substeps as u64;
        let particle_hist_buf = scratch(
            "root particle input/output history",
            particle_hist_size.max(16),
        );

        let original_public_p = public_p_init.clone();
        let original_public_v = public_v_init.clone();
        let original_vessel = case.vessel_state.clone();

        let root_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("root publication count"),
            contents: bytemuck::cast_slice(&[count as u32, 0u32, 0, 0]),
            usage: wgpu::BufferUsages::UNIFORM,
        });

        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut encoder = device.create_command_encoder(&Default::default());
        let mut density_hist_offset = 0u64;
        // Bind groups / uniforms must outlive encoder.finish + submit.
        let mut retained_uniforms: Vec<wgpu::Buffer> = Vec::new();
        let mut retained_groups: Vec<wgpu::BindGroup> = Vec::new();
        let mut retained_histories: Vec<wgpu::Buffer> = Vec::new();

        for (step_i, step) in case.substeps.iter().enumerate() {
            if step.inject_work_overflow {
                assert!(step_i > 0 && case.expect_failure);
                let injection = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("diagnostic saturated root counter"),
                    contents: bytemuck::cast_slice(&[u32::MAX]),
                    usage: wgpu::BufferUsages::COPY_SRC,
                });
                encoder.copy_buffer_to_buffer(&injection, 0, &status, 4, 4);
                retained_uniforms.push(injection);
            }
            let motion_words = motion_parameter_words(&step.parameters, &step.limits);
            let static_words = static_parameter_words(&step.parameters, &step.limits);
            let density_words = density_uniform_words(count as u32, &step.density);
            let mut failure_words = density_words;
            failure_words[2] = 1;
            let original_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("root substep motion uniform"),
                contents: bytemuck::cast_slice(&motion_words),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let static_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("root substep static uniform"),
                contents: bytemuck::cast_slice(&static_words),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let density_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("root substep density uniform"),
                contents: bytemuck::cast_slice(&density_words),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let failure_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("root diagnostic late density failure"),
                contents: bytemuck::cast_slice(&failure_words),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let step_density_history = scratch(
                "root per-substep density flags",
                step.density.iterations as u64 * 16,
            );

            if particle_bytes > 0 {
                let history = step_i as u64 * particle_bytes * 4;
                encoder.copy_buffer_to_buffer(
                    &working_p,
                    0,
                    &particle_hist_buf,
                    history,
                    particle_bytes,
                );
                encoder.copy_buffer_to_buffer(
                    &working_v,
                    0,
                    &particle_hist_buf,
                    history + particle_bytes,
                    particle_bytes,
                );
                encoder.copy_buffer_to_buffer(&working_p, 0, &frozen_p, 0, particle_bytes);
                encoder.copy_buffer_to_buffer(&working_v, 0, &frozen_v, 0, particle_bytes);
            }
            encoder.copy_buffer_to_buffer(&working_vessel, 0, &frozen_vessel, 0, 48);

            retained_uniforms.push(original_uniform);
            retained_uniforms.push(static_uniform);
            retained_uniforms.push(density_uniform);
            retained_uniforms.push(failure_uniform);
            let u_base = retained_uniforms.len() - 4;
            retained_histories.push(step_density_history);
            let hist_i = retained_histories.len() - 1;

            retained_groups.push(bind_group(
                device,
                motion_bgl,
                [
                    entire(&retained_uniforms[u_base]),
                    entire(&frozen_p),
                    entire(&frozen_v),
                    entire(&motion_cand_p),
                    entire(&motion_cand_v),
                    slice(&status, 512, 16),
                    entire(&trial_p),
                    entire(&trial_v),
                ],
            ));
            retained_groups.push(bind_group(
                device,
                motion_bgl,
                [
                    entire(&retained_uniforms[u_base + 1]),
                    entire(&trial_p),
                    entire(&trial_v),
                    entire(&motion_cand_p),
                    entire(&motion_cand_v),
                    slice(&status, 512, 16),
                    entire(&new_trial_p),
                    entire(&new_trial_v),
                ],
            ));
            retained_groups.push(bind_group(
                device,
                density_bgl,
                [
                    entire(&retained_uniforms[u_base + 2]),
                    entire(&trial_p),
                    entire(&density_heads),
                    entire(&density_next),
                    entire(&density_constraints),
                    entire(&density_corrected),
                    slice(&status, 256, 16),
                    entire(&density_published),
                ],
            ));
            retained_groups.push(bind_group(
                device,
                density_bgl,
                [
                    entire(&retained_uniforms[u_base + 3]),
                    entire(&trial_p),
                    entire(&density_heads),
                    entire(&density_next),
                    entire(&density_constraints),
                    entire(&density_corrected),
                    slice(&status, 256, 16),
                    entire(&density_published),
                ],
            ));
            retained_groups.push(bind_group(
                device,
                bridge_bgl,
                [
                    entire(&retained_uniforms[u_base]),
                    entire(&frozen_p),
                    entire(&frozen_v),
                    entire(&trial_p),
                    entire(&trial_v),
                    entire(&status),
                    entire(&working_p),
                    entire(&working_v),
                ],
            ));
            retained_groups.push(bind_group(
                device,
                bridge_bgl,
                [
                    entire(&retained_uniforms[u_base]),
                    entire(&frozen_p),
                    entire(&frozen_v),
                    entire(&trial_p),
                    entire(&trial_v),
                    entire(&status),
                    entire(&density_published),
                    entire(&working_v),
                ],
            ));
            retained_groups.push(bind_group(
                device,
                bridge_bgl,
                [
                    entire(&retained_uniforms[u_base]),
                    entire(&frozen_vessel),
                    entire(&frozen_vessel),
                    entire(&trial_p),
                    entire(&trial_v),
                    entire(&status),
                    entire(&candidate_vessel),
                    entire(&working_vessel),
                ],
            ));
            retained_groups.push(bind_group(
                device,
                bridge_bgl,
                [
                    entire(&retained_uniforms[u_base]),
                    entire(&frozen_vessel),
                    entire(&candidate_vessel),
                    entire(&trial_p),
                    entire(&trial_v),
                    entire(&status),
                    entire(&working_vessel),
                    entire(&working_v),
                ],
            ));
            retained_groups.push(bind_group(device, bridge_bgl, [
                entire(&retained_uniforms[u_base]), entire(&prediction_p), entire(&prediction_v),
                entire(&trial_p), entire(&trial_v), entire(&status),
                entire(&working_p), entire(&working_v),
            ]));
            let g_base = retained_groups.len() - 9;
            let groups = FluidBindGroups {
                motion_initial: &retained_groups[g_base],
                motion_static: &retained_groups[g_base + 1],
                density: &retained_groups[g_base + 2],
                density_failure: &retained_groups[g_base + 3],
                bridge_frame: &retained_groups[g_base + 4],
                bridge_prepare: &retained_groups[g_base + 5],
                vessel_prepare: &retained_groups[g_base + 6],
                vessel_commit: &retained_groups[g_base + 7],
                reconstruct: &retained_groups[g_base + 8],
            };
            encode_combined_substep(
                &mut encoder,
                pipes,
                &groups,
                &FluidSubstepParams {
                    clear_status: step_i == 0,
                    count: count as u32,
                    bucket_count: step.density.bucket_count,
                    iterations: step.density.iterations,
                    fail_density_iteration: step.fail_density_iteration,
                    density_snapshot_bytes: 16,
                },
                &status,
                &retained_histories[hist_i],
                &trial_p,
                &new_trial_p,
                &trial_v,
                &prediction_p,
                &prediction_v,
                particle_bytes,
                None,
                None,
            );
            encoder.copy_buffer_to_buffer(&status, 0, &substep_flag_buf, step_i as u64 * 4, 4);
            encoder.copy_buffer_to_buffer(
                &retained_histories[hist_i],
                0,
                &density_hist_buf,
                density_hist_offset,
                step.density.iterations as u64 * 16,
            );
            density_hist_offset += step.density.iterations as u64 * 16;
            if particle_bytes > 0 {
                let history = step_i as u64 * particle_bytes * 4;
                encoder.copy_buffer_to_buffer(
                    &working_p,
                    0,
                    &particle_hist_buf,
                    history + particle_bytes * 2,
                    particle_bytes,
                );
                encoder.copy_buffer_to_buffer(
                    &working_v,
                    0,
                    &particle_hist_buf,
                    history + particle_bytes * 3,
                    particle_bytes,
                );
            }
            encoder.copy_buffer_to_buffer(
                &working_vessel,
                0,
                &vessel_hist_buf,
                step_i as u64 * 48,
                48,
            );
        }

        retained_groups.push(bind_group(
            device,
            root_bgl,
            [
                entire(&root_uniform),
                entire(&status),
                entire(&working_p),
                entire(&working_v),
                entire(&working_vessel),
                entire(&public_p),
                entire(&public_v),
                entire(&public_vessel),
            ],
        ));
        {
            let root_group = &retained_groups[retained_groups.len() - 1];
            dispatch(&mut encoder, root_validate, root_group, 1);
            dispatch(
                &mut encoder,
                root_publish,
                root_group,
                (count as u32).div_ceil(64),
            );
        }

        let status_off = particle_bytes * 2;
        let flags_off = status_off + 16;
        let density_off = flags_off + n_substeps as u64 * 4;
        let vessel_hist_off = density_off + density_flag_words * 16;
        let public_vessel_off = vessel_hist_off + n_substeps as u64 * 48;
        let particle_hist_off = public_vessel_off + 48;
        let readback_size = particle_hist_off + particle_hist_size;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("root frame diagnostic readback"),
            size: readback_size.max(48),
            mapped_at_creation: false,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        });
        if particle_bytes > 0 {
            encoder.copy_buffer_to_buffer(&public_p, 0, &readback, 0, particle_bytes);
            encoder.copy_buffer_to_buffer(&public_v, 0, &readback, particle_bytes, particle_bytes);
        }
        encoder.copy_buffer_to_buffer(&status, 0, &readback, status_off, 16);
        encoder.copy_buffer_to_buffer(
            &substep_flag_buf,
            0,
            &readback,
            flags_off,
            n_substeps as u64 * 4,
        );
        if density_flag_words > 0 {
            encoder.copy_buffer_to_buffer(
                &density_hist_buf,
                0,
                &readback,
                density_off,
                density_flag_words * 16,
            );
        }
        encoder.copy_buffer_to_buffer(
            &vessel_hist_buf,
            0,
            &readback,
            vessel_hist_off,
            n_substeps as u64 * 48,
        );
        encoder.copy_buffer_to_buffer(&public_vessel, 0, &readback, public_vessel_off, 48);
        if particle_hist_size > 0 {
            encoder.copy_buffer_to_buffer(
                &particle_hist_buf,
                0,
                &readback,
                particle_hist_off,
                particle_hist_size,
            );
        }
        queue.submit([encoder.finish()]);
        // Retain encoded bind groups/uniforms until after submit.
        drop((retained_uniforms, retained_groups, retained_histories));

        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await {
            panic!("root frame {}: {error}", case.name);
        }
        let mapped = slice.get_mapped_range();
        let actual: Vec<f32> = if particle_bytes > 0 {
            bytemuck::cast_slice(&mapped[..particle_bytes as usize * 2]).to_vec()
        } else {
            Vec::new()
        };
        let status4: &[u32] =
            bytemuck::cast_slice(&mapped[status_off as usize..status_off as usize + 16]);
        let substep_flags: &[u32] =
            bytemuck::cast_slice(&mapped[flags_off as usize..density_off as usize]);
        let density_flat: &[u32] = if density_flag_words > 0 {
            bytemuck::cast_slice(&mapped[density_off as usize..vessel_hist_off as usize])
        } else {
            &[]
        };
        let mut density_flags_by_substep = Vec::new();
        let mut density_counters_by_substep = Vec::new();
        let mut dens_cursor = 0usize;
        for step in &case.substeps {
            let n = step.density.iterations as usize;
            let counters: Vec<Vec<u32>> = density_flat[dens_cursor..dens_cursor + n * 4]
                .chunks_exact(4)
                .map(|a| a.to_vec())
                .collect();
            density_flags_by_substep.push(counters.iter().map(|a| a[0]).collect::<Vec<_>>());
            density_counters_by_substep.push(counters);
            dens_cursor += n * 4;
        }
        let vessel_hist_bytes = bytemuck::cast_slice::<u8, f32>(
            &mapped[vessel_hist_off as usize..public_vessel_off as usize],
        );
        let mut vessel_history = Vec::new();
        for i in 0..n_substeps {
            vessel_history.push(vessel_hist_bytes[i * 12..(i + 1) * 12].to_vec());
        }
        let vessel_actual: &[f32] =
            bytemuck::cast_slice(&mapped[public_vessel_off as usize..particle_hist_off as usize]);
        let particle_history_flat: &[f32] =
            bytemuck::cast_slice(&mapped[particle_hist_off as usize..]);
        let mut particle_input_history = Vec::new();
        let mut particle_history = Vec::new();
        for i in 0..n_substeps {
            let start = i * count * 16;
            particle_input_history.push(particle_history_flat[start..start + count * 8].to_vec());
            particle_history
                .push(particle_history_flat[start + count * 8..start + count * 16].to_vec());
        }

        if case.expect_failure {
            if particle_bytes > 0 {
                for (got, want) in actual[..count * 4].iter().zip(&original_public_p) {
                    assert_eq!(
                        got.to_bits(),
                        want.to_bits(),
                        "{} failure public P changed",
                        case.name
                    );
                }
                for (got, want) in actual[count * 4..].iter().zip(&original_public_v) {
                    assert_eq!(
                        got.to_bits(),
                        want.to_bits(),
                        "{} failure public V changed",
                        case.name
                    );
                }
            }
            for (got, want) in vessel_actual.iter().zip(&original_vessel) {
                assert_eq!(
                    got.to_bits(),
                    want.to_bits(),
                    "{} failure public vessel changed",
                    case.name
                );
            }
        } else {
            assert_eq!(
                status4[0], 0,
                "{} unexpected root failure {}",
                case.name, status4[0]
            );
            assert!(
                actual.iter().chain(vessel_actual).all(|v| v.is_finite()),
                "{} non-finite public root output",
                case.name
            );
        }

        root_results.push(serde_json::json!({
            "name": case.name,
            "actual": actual,
            "vesselActual": vessel_actual,
            "status": status4,
            "substepFlags": substep_flags,
            "densityFlagsBySubstep": density_flags_by_substep,
            "densityCountersBySubstep": density_counters_by_substep,
            "particleInputHistory": particle_input_history,
            "particleHistory": particle_history,
            "vesselHistory": vessel_history,
        }));
        println!(
            "PASS root {} substeps={} count={} status={}",
            case.name, n_substeps, count, status4[0]
        );
        drop(mapped);
        readback.unmap();
    }
    std::fs::write(
        results_path,
        serde_json::to_vec_pretty(&root_results).unwrap(),
    )
    .unwrap();
    println!(
        "PASS {} composed root frames; not adaptive-budget/surface/scene acceptance",
        root_cases.len()
    );
}

async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert!(
        matches!(args.len(), 6 | 7 | 8 | 9),
        "usage: liquid-fluid-probe <contact> <motion> <density> <bridge> <fixtures> [results] [energyWGSL | <root fixtures> <root results>]"
    );
    let contact = std::fs::read_to_string(&args[1]).unwrap();
    let motion_src = format!("{contact}\n{}", std::fs::read_to_string(&args[2]).unwrap());
    let density_src = std::fs::read_to_string(&args[3]).unwrap();
    let bridge_src = format!("{contact}\n{}", std::fs::read_to_string(&args[4]).unwrap());
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[5]).unwrap()).unwrap();
    assert!(!cases.is_empty(), "empty fixture is not acceptance");
    let root_cases: Option<Vec<RootCase>> = if args.len() == 9 {
        let roots: Vec<RootCase> =
            serde_json::from_slice(&std::fs::read(&args[7]).unwrap()).unwrap();
        assert!(!roots.is_empty(), "empty root fixture is not acceptance");
        Some(roots)
    } else {
        None
    };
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
    let surface_pipelines = if args.len() == 8 {
        Some(surface_step::Pipelines::new(&device, &std::fs::read_to_string(&args[7]).unwrap(),
            include_str!("../../../shaders/compute/liquid-surface-kick.wgsl")))
    } else { None };
    assert!(surface_pipelines.is_some() || cases.iter().all(|case| case.surface_energy_words.is_none()),
        "surface energy packets require the shared energy shader CLI argument");
    check_root_publication(&device, &queue).await;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let motion_bgl = bind_layout(&device, "liquid motion ABI", &[1, 2]);
    let density_bgl = bind_layout(&device, "liquid density ABI", &[1]);
    let bridge_bgl = bind_layout(&device, "liquid bridge ABI", &[1, 2, 3]);
    let root_bgl = bind_layout(&device, "liquid root publication ABI", &[2, 3, 4]);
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
    let root_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("liquid root"),
        bind_group_layouts: &[&root_bgl],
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
    let root_mod = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("shared liquid root"),
        source: wgpu::ShaderSource::Wgsl(
            include_str!("../../../shaders/compute/liquid-root.wgsl").into(),
        ),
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
    let root_validate = pipeline(&device, &root_pl, &root_mod, "validateRootPublication");
    let root_publish = pipeline(&device, &root_pl, &root_mod, "publishRoot");
    if let Some(error) = device.pop_error_scope().await {
        panic!("liquid fluid pipeline validation: {error}");
    }

    let pipes = FluidPipelines {
        motion: &motion_pipes,
        density: &density_pipes,
        clear_frame: &clear_frame,
        fold_motion: &fold_motion,
        fold_density: &fold_density,
        prepare: &prepare,
        reconstruct: &reconstruct,
        commit_frame: &commit_frame,
        validate_vessel: &validate_vessel,
        prepare_vessel: &prepare_vessel,
        commit_vessel: &commit_vessel,
    };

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
        if case.observe_only {
            assert!(case.expected.is_empty());
        } else {
            assert_eq!(case.expected.len(), count * 8);
        }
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
        let motion_words = motion_parameter_words(&case.parameters, &case.limits);
        let static_words = static_parameter_words(&case.parameters, &case.limits);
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
        let density_words = density_uniform_words(count as u32, &case.density);
        let density_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("density uniform"),
            contents: bytemuck::cast_slice(&density_words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let frame_p = persist("frame positions", bytemuck::cast_slice(&case.positions));
        let frame_v = persist("frame velocities", bytemuck::cast_slice(&case.velocities));
        let trial_p = scratch("private trial positions", bytes);
        let trial_v = scratch("private trial velocities", bytes);
        let prediction_p = scratch("prediction positions", bytes);
        let prediction_v = scratch("prediction velocities", bytes);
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
        let surface_step = case.surface_energy_words.as_ref().map(|words| {
            surface_step::Step::new(&device, surface_pipelines.as_ref().unwrap(), words,
                case.parameters[3], count as u32, &frame_p, &frame_v, &status)
        });
        let motion_initial = bind_group(
            &device,
            &motion_bgl,
            [
                entire(&original_uniform),
                entire(&frame_p),
                entire(surface_step.as_ref().map(|step| &step.velocity).unwrap_or(&frame_v)),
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
        let stage_count = 4 + case.density.iterations * 2;
        let reconstruct_group = bind_group(&device, &bridge_bgl, [
            entire(&original_uniform), entire(&prediction_p), entire(&prediction_v),
            entire(&trial_p), entire(&trial_v), entire(&status),
            entire(&public_p), entire(&public_v),
        ]);
        let trace_bytes = if case.stage_diagnostics { u64::from(stage_count) * 48 } else { 0 };
        let stage_trace = case.stage_diagnostics.then(|| scratch("fluid stage status trace", trace_bytes));
        let candidate_trace = case.stage_diagnostics.then(|| scratch("initial motion candidates", bytes * 2));
        let candidate_trace_bytes = if case.stage_diagnostics { bytes * 2 } else { 0 };
        let surface_status_offset = bytes * 2 + 16 + case.density.iterations as u64 * 4 + 48 + trace_bytes + candidate_trace_bytes;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("diagnostic fluid readback"),
            size: surface_status_offset + if surface_step.is_some() {16} else {0},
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
        let groups = FluidBindGroups {
            motion_initial: &motion_initial,
            motion_static: &motion_static,
            density: &density_group,
            density_failure: &failure_group,
            bridge_frame: &bridge_frame,
            bridge_prepare: &bridge_prepare,
            vessel_prepare: &vessel_prepare_group,
            vessel_commit: &vessel_commit_group,
            reconstruct: &reconstruct_group,
        };
        if let Some(step) = &surface_step {
            dispatch(&mut encoder, &clear_frame, &bridge_frame, 1);
            step.encode(&mut encoder, surface_pipelines.as_ref().unwrap());
        }
        encode_combined_substep(
            &mut encoder,
            &pipes,
            &groups,
            &FluidSubstepParams {
                clear_status: surface_step.is_none(),
                count: count as u32,
                bucket_count: case.density.bucket_count,
                iterations: case.density.iterations,
                fail_density_iteration: case.fail_density_iteration,
                density_snapshot_bytes: 4,
            },
            &status,
            &density_history,
            &trial_p,
            &new_trial_p,
            &trial_v,
            &prediction_p,
            &prediction_v,
            bytes,
            stage_trace.as_ref(),
            candidate_trace.as_ref().map(|trace| (&motion_cand_p, &motion_cand_v, trace)),
        );
        encoder.copy_buffer_to_buffer(&public_p, 0, &readback, 0, bytes);
        if let Some(step) = &surface_step {
            encoder.copy_buffer_to_buffer(&step.status,0,&readback,surface_status_offset,16);
        }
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
        if let Some(trace) = &stage_trace {
            encoder.copy_buffer_to_buffer(trace, 0, &readback, vessel_offset + 48, trace_bytes);
        }
        if let Some(trace) = &candidate_trace {
            encoder.copy_buffer_to_buffer(trace, 0, &readback, vessel_offset + 48 + trace_bytes, candidate_trace_bytes);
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
            panic!("liquid fluid dispatch validation: {error}");
        }
        let mapped = slice.get_mapped_range();
        let actual: &[f32] = bytemuck::cast_slice(&mapped[..count * 32]);
        let stats: &[u32] = bytemuck::cast_slice(&mapped[count * 32..count * 32 + 16]);
        let density_flags: &[u32] =
            bytemuck::cast_slice(&mapped[count * 32 + 16..vessel_offset as usize]);
        let vessel_actual: &[f32] = bytemuck::cast_slice(&mapped[vessel_offset as usize..vessel_offset as usize + 48]);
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
        let rejected = case.expect_failure || (case.observe_only && stats[0] != 0);
        if rejected || case.parameters[3] == 0.0 {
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
        if rejected {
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
            assert!(
                actual.iter().all(|v| v.is_finite()),
                "non-finite healthy particle snapshot"
            );
            assert!(
                vessel_actual.iter().all(|v| v.is_finite()),
                "non-finite healthy vessel snapshot"
            );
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
        let mut result = serde_json::json!({
            "name": case.name,
            "observeOnly": case.observe_only,
            "actual": actual,
            "status": stats,
            "densityFlags": density_flags,
            "vesselActual": vessel_actual,
            "vesselInput": vessel_input,
        });
        if surface_step.is_some() {
            let words: &[u32] = bytemuck::cast_slice(&mapped[surface_status_offset as usize..]);
            result["surfaceStatus"] = serde_json::json!(words);
        }
        if case.stage_diagnostics {
            let trace_start = vessel_offset as usize + 48;
            let trace_end = trace_start + trace_bytes as usize;
            let trace: &[u32] = bytemuck::cast_slice(&mapped[trace_start..trace_end]);
            let names = diagnostic_stage_names(case.density.iterations);
            let stages: Vec<_> = names.iter().zip(trace.chunks_exact(12)).map(|(name, words)| {
                serde_json::json!({ "name": name, "aggregate": &words[..4],
                    "density": &words[4..8], "motion": &words[8..12] })
            }).collect();
            assert_eq!(stages.len(), stage_count as usize);
            result["stages"] = serde_json::json!(stages);
            let candidates: &[f32] = bytemuck::cast_slice(&mapped[trace_end..surface_status_offset as usize]);
            result["initialMotionCandidates"] = serde_json::json!(candidates);
        }
        results.push(result);
        println!(
            "{} {} count={} flags={} work={}",
            if case.observe_only {
                "OBSERVED"
            } else {
                "PASS"
            },
            case.name,
            count,
            stats[0],
            stats[1]
        );
        let vessel_snapshot = vessel_actual.to_vec();
        previous_particles = Some(actual.to_vec());
        drop(mapped);
        readback.unmap();
        if case.observe_only && rejected {
            if let Some(path) = args.get(6) {
                std::fs::write(path, serde_json::to_vec_pretty(&results).unwrap()).unwrap();
            }
            panic!("{} observational frame rejected; saved prefix, later authored poses are not committed", case.name);
        }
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
        "PASS {} strict combined fixtures; OBSERVED {} diagnostics; not root-frame/surface/scene acceptance",
        cases.iter().filter(|c| !c.observe_only).count(), cases.iter().filter(|c| c.observe_only).count()
    );

    if let Some(roots) = root_cases.as_ref() {
        run_root_frames(
            &device,
            &queue,
            &motion_bgl,
            &density_bgl,
            &bridge_bgl,
            &root_bgl,
            &pipes,
            &root_validate,
            &root_publish,
            roots,
            &args[8],
        )
        .await;
    }
}
