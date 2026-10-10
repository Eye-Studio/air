//! Vulkan wgpu24 execution probe for candidate character-shadow GPU refit.
//! Not RHI integration, game activation, or FPS evidence.
use serde::Deserialize;
use std::sync::{Arc, Mutex};
use wgpu::util::DeviceExt;

const POISON: f32 = -123456.0;
const PREFIXES: [u32; 2] = [0, 192];
const SUFFIX: usize = 64;
const UNIFORM: u64 = 96;
// Fixture comparison policy, not a general cancellation-safe error bound.
fn xyz_tol(expected: f32) -> f32 {
    8.0 * f32::EPSILON * expected.abs().max(1.0)
}

#[derive(Deserialize)]
struct Level {
    offset: u32,
    count: u32,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    pose: Vec<f32>,
    model: Vec<f32>,
    expected: Vec<f32>,
    #[serde(rename = "expectStatus")]
    expect_status: u32,
    #[serde(rename = "negativeZeroPose")]
    negative_zero_pose: Vec<usize>,
    #[serde(rename = "negativeZeroExpected")]
    negative_zero_expected: Vec<usize>,
}

#[derive(Deserialize)]
struct Fixture {
    #[serde(rename = "vertexCount")]
    vertex_count: u32,
    #[serde(rename = "triangleCount")]
    triangle_count: u32,
    #[serde(rename = "nodeCount")]
    node_count: u32,
    metadata: Vec<u32>,
    topology: Vec<f32>,
    levels: Vec<Level>,
    cases: Vec<Case>,
}

fn main() {
    let args: Vec<_> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: character-refit-probe <WGSL_PATH> <FIXTURE_JSON>");
        eprintln!("source-only: no GPU execution");
        std::process::exit(2);
    }
    if let Err(error) = pollster::block_on(run(&args[1], &args[2])) {
        eprintln!("FAIL: character-refit-probe: {error}");
        std::process::exit(1);
    }
}

fn entry(
    binding: u32,
    ty: wgpu::BufferBindingType,
    min: Option<u64>,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty,
            has_dynamic_offset: false,
            min_binding_size: min.and_then(std::num::NonZeroU64::new),
        },
        count: None,
    }
}

fn pack_uniform(model: &[f32], shape: [u32; 4], phase: [u32; 4]) -> [u8; 96] {
    let mut bytes = [0u8; 96];
    bytes[..64].copy_from_slice(bytemuck::cast_slice(model));
    bytes[64..80].copy_from_slice(bytemuck::cast_slice(&shape));
    bytes[80..96].copy_from_slice(bytemuck::cast_slice(&phase));
    bytes
}

fn seed_output(out: &mut [f32], base: usize, topology: &[f32], packet: usize) {
    out.fill(POISON);
    out[base..base + topology.len()].copy_from_slice(topology);
    // Triangle region stays poisoned (topology is nodes only).
    let tri = base + topology.len();
    out[tri..base + packet].fill(POISON);
}

fn poison_ok(out: &[f32], base: usize, packet: usize) -> bool {
    out[..base].iter().all(|v| *v == POISON)
        && out[base + packet..]
            .iter()
            .all(|v| *v == POISON)
}

fn node_valid(out: &[f32], base: usize, node: usize) -> bool {
    let b = base + node * 8;
    (0..3).all(|k| {
        let lo = out[b + k];
        let hi = out[b + 4 + k];
        lo.is_finite() && hi.is_finite() && lo <= hi
    })
}

fn bounds_contain(out: &[f32], base: usize, nodes: usize, tris: usize) -> Result<(), String> {
    let tri_base = base + nodes * 8;
    for i in 0..nodes {
        if !node_valid(out, base, i) {
            return Err(format!("node {i} invalid lo/hi"));
        }
        let b = base + i * 8;
        let tri = out[b + 7];
        if tri >= 0.0 {
            let t = tri as usize;
            if t >= tris {
                return Err(format!("leaf {i} triangle {t} OOB"));
            }
            for v in 0..3 {
                for k in 0..3 {
                    let x = out[tri_base + t * 16 + v * 3 + k];
                    if !(x.is_finite() && x >= out[b + k] && x <= out[b + 4 + k]) {
                        return Err(format!("leaf {i} misses vert {v} axis {k}"));
                    }
                }
            }
        } else {
            let left = i + 1;
            if left >= nodes {
                return Err(format!("internal {i} missing left"));
            }
            let right = out[base + left * 8 + 3] as usize;
            if right <= left || right >= nodes {
                return Err(format!("internal {i} bad right {right}"));
            }
            for k in 0..3 {
                let plo = out[b + k];
                let phi = out[b + 4 + k];
                let clo = out[base + left * 8 + k].min(out[base + right * 8 + k]);
                let chi = out[base + left * 8 + 4 + k].max(out[base + right * 8 + 4 + k]);
                if plo > clo || phi < chi {
                    return Err(format!("internal {i} misses child bounds axis {k}"));
                }
            }
        }
    }
    Ok(())
}

fn compare_success(
    out: &[f32],
    base: usize,
    expected: &[f32],
    nodes: usize,
    tris: usize,
) -> Result<(f32, bool), String> {
    let packet = nodes * 8 + tris * 16;
    if expected.len() != packet {
        return Err("expected length mismatch".into());
    }
    let mut max_delta = 0.0_f32;
    let mut all_finite = true;
    for i in 0..nodes {
        let o = base + i * 8;
        let e = i * 8;
        // Exact protected topology.
        if out[o + 3] != expected[e + 3] || out[o + 7] != expected[e + 7] {
            return Err(format!("node {i} topology mismatch"));
        }
        for k in [0usize, 1, 2, 4, 5, 6] {
            let got = out[o + k];
            let want = expected[e + k];
            all_finite &= got.is_finite() && want.is_finite();
            let d = (got - want).abs();
            max_delta = max_delta.max(d);
            if d > xyz_tol(want) {
                return Err(format!("node {i} slot {k}: GPU {got} expected {want} delta={d}"));
            }
        }
    }
    let tb = base + nodes * 8;
    let te = nodes * 8;
    for t in 0..tris {
        for k in 0..16 {
            let got = out[tb + t * 16 + k];
            let want = expected[te + t * 16 + k];
            all_finite &= got.is_finite() && want.is_finite();
            if k < 9 {
                let d = (got - want).abs();
                max_delta = max_delta.max(d);
                if d > xyz_tol(want) {
                    return Err(format!("tri {t} xyz {k}: GPU {got} expected {want} delta={d}"));
                }
            } else if got.to_bits() != want.to_bits() {
                return Err(format!("tri {t} uv/pad {k}: GPU {got} expected {want}"));
            }
        }
    }
    if !all_finite { return Err("nonfinite GPU or reference output".into()); }
    bounds_contain(out, base, nodes, tris)?;
    Ok((max_delta, all_finite))
}

async fn run(wgsl_path: &str, fixture_path: &str) -> Result<(), String> {
    let wgsl = std::fs::read_to_string(wgsl_path).map_err(|e| format!("WGSL: {e}"))?;
    let mut fixture: Fixture = serde_json::from_slice(
        &std::fs::read(fixture_path).map_err(|e| format!("fixture: {e}"))?,
    )
    .map_err(|e| format!("fixture JSON: {e}"))?;
    let (v, t, n) = (
        fixture.vertex_count as usize,
        fixture.triangle_count as usize,
        fixture.node_count as usize,
    );
    if v == 0 || v > 1_000_000 || t == 0 || t > 131072 || n != t * 2 - 1 {
        return Err("invalid vertex/triangle/node counts".into());
    }
    let packet = n * 8 + t * 16;
    if fixture.topology.len() != n * 8 {
        return Err("topology length must be nodeCount*8".into());
    }
    let meta_need = t * 3 + t + (n - t);
    if fixture.metadata.len() != meta_need {
        return Err(format!("metadata length {} != {meta_need}", fixture.metadata.len()));
    }
    if fixture.cases.is_empty() || fixture.cases.len() > 64 {
        return Err("cases must be 1..=64".into());
    }
    for case in &mut fixture.cases {
        if case.pose.len() != v * 5 || case.model.len() != 16 || case.expected.len() != packet {
            return Err(format!("case {} pose/model/expected size", case.name));
        }
        // JSON numbers lose -0; the fixture's explicit indices preserve raw UV bits.
        for (values, indices) in [(&mut case.pose, &case.negative_zero_pose),
            (&mut case.expected, &case.negative_zero_expected)] {
            for &index in indices {
                if index >= values.len() || values[index] != 0.0 {
                    return Err(format!("{} invalid signed-zero witness", case.name));
                }
                values[index] = f32::from_bits(0x80000000);
            }
        }
    }

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = instance
        .request_adapter(&Default::default())
        .await
        .ok_or("Vulkan adapter")?;
    let supported = adapter.limits();
    // wgpu Limits::default() allows only 4 storage buffers; this kernel needs 5.
    if supported.max_storage_buffers_per_shader_stage < 5 {
        return Err(format!(
            "adapter max_storage_buffers_per_shader_stage={} < required minimum 5",
            supported.max_storage_buffers_per_shader_stage
        ));
    }
    let mut limits = supported.clone();
    limits.max_storage_buffers_per_shader_stage =
        limits.max_storage_buffers_per_shader_stage.max(5);
    let (device, queue) = adapter
        .request_device(
            &wgpu::DeviceDescriptor {
                required_limits: limits,
                ..Default::default()
            },
            None,
        )
        .await
        .map_err(|e| format!("request_device: {e}"))?;
    let info = adapter.get_info();
    println!(
        "adapter={info:?}; storageBuffersPerStage={}; prefixes={PREFIXES:?}; suffix={SUFFIX}",
        supported.max_storage_buffers_per_shader_stage
    );

    let errors = Arc::new(Mutex::new(Vec::<String>::new()));
    let captured = errors.clone();
    device.on_uncaptured_error(Box::new(move |e| {
        captured.lock().unwrap().push(e.to_string());
    }));

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("character-refit-common"),
        entries: &[
            entry(0, wgpu::BufferBindingType::Uniform, Some(UNIFORM)),
            entry(1, wgpu::BufferBindingType::Storage { read_only: true }, None),
            entry(2, wgpu::BufferBindingType::Storage { read_only: false }, None),
            entry(3, wgpu::BufferBindingType::Storage { read_only: true }, None),
            entry(4, wgpu::BufferBindingType::Storage { read_only: false }, None),
            entry(5, wgpu::BufferBindingType::Storage { read_only: false }, Some(4)),
        ],
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None,
        bind_group_layouts: &[&layout],
        push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("character-shadow-refit"),
        source: wgpu::ShaderSource::Wgsl(wgsl.into()),
    });
    let make_pipe = |entry_point: &'static str| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry_point),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some(entry_point),
            compilation_options: Default::default(),
            cache: None,
        })
    };
    let reset = make_pipe("shadowRefitReset");
    let transform = make_pipe("shadowRefitTransform");
    let leaves = make_pipe("shadowRefitLeaves");
    let reduce = make_pipe("shadowRefitReduce");
    if let Some(error) = device.pop_error_scope().await {
        return Err(format!("pipeline validation: {error}"));
    }

    let max_prefix = PREFIXES.iter().copied().max().unwrap() as usize;
    let out_floats = max_prefix + packet + SUFFIX;
    let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC;
    let pose_buf = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("pose"),
        size: (v * 5 * 4) as u64,
        usage: storage,
        mapped_at_creation: false,
    });
    let transformed = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("transformed"),
        size: (v * 16) as u64,
        usage: storage,
        mapped_at_creation: false,
    });
    let metadata = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("metadata"),
        contents: bytemuck::cast_slice(&fixture.metadata),
        usage: wgpu::BufferUsages::STORAGE,
    });
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("output"),
        size: (out_floats * 4) as u64,
        usage: storage,
        mapped_at_creation: false,
    });
    let status = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("status"),
        size: 4,
        usage: storage,
        mapped_at_creation: false,
    });
    let out_read = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("output-readback"),
        size: (out_floats * 4) as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let status_read = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("status-readback"),
        size: 4,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });

    let bind = |uniform: &wgpu::Buffer| {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: pose_buf.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: transformed.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: metadata.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: output.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: status.as_entire_binding(),
                },
            ],
        })
    };

    // Seed topology only once per relocated packet; all poses reuse that output.
    for &prefix in &PREFIXES {
        let base = prefix as usize;
        let mut previous = vec![0.0_f32; out_floats];
        seed_output(&mut previous, base, &fixture.topology, packet);
        queue.write_buffer(&output, 0, bytemuck::cast_slice(&previous));
        for round in 0..2 {
            for case in &fixture.cases {
                let base = prefix as usize;
                let shape = [
                    fixture.vertex_count,
                    fixture.triangle_count,
                    fixture.node_count,
                    prefix,
                ];
                queue.write_buffer(&pose_buf, 0, bytemuck::cast_slice(&case.pose));

                let body = pack_uniform(&case.model, shape, [0, 0, 0, 0]);
                let body_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("refit-body-uniform"),
                    contents: &body,
                    usage: wgpu::BufferUsages::UNIFORM,
                });
                let body_bind = bind(&body_uniform);
                let mut level_binds = Vec::with_capacity(fixture.levels.len());
                for level in &fixture.levels {
                    let bytes = pack_uniform(
                        &case.model,
                        shape,
                        [level.offset, level.count, 0, 0],
                    );
                    let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("refit-reduce-uniform"),
                        contents: &bytes,
                        usage: wgpu::BufferUsages::UNIFORM,
                    });
                    level_binds.push((uniform, level.count));
                }
                let level_groups: Vec<_> = level_binds
                    .iter()
                    .map(|(u, c)| (bind(u), *c))
                    .collect();

                device.push_error_scope(wgpu::ErrorFilter::Validation);
                let mut encoder = device.create_command_encoder(&Default::default());
                {
                    let mut pass = encoder.begin_compute_pass(&Default::default());
                    pass.set_pipeline(&reset);
                    pass.set_bind_group(0, &body_bind, &[]);
                    pass.dispatch_workgroups(1, 1, 1);
                    pass.set_pipeline(&transform);
                    pass.set_bind_group(0, &body_bind, &[]);
                    pass.dispatch_workgroups((v as u32).div_ceil(128), 1, 1);
                    pass.set_pipeline(&leaves);
                    pass.set_bind_group(0, &body_bind, &[]);
                    pass.dispatch_workgroups((t as u32).div_ceil(128), 1, 1);
                    pass.set_pipeline(&reduce);
                    for (group, count) in &level_groups {
                        pass.set_bind_group(0, group, &[]);
                        pass.dispatch_workgroups(count.div_ceil(128), 1, 1);
                    }
                }
                encoder.copy_buffer_to_buffer(&output, 0, &out_read, 0, (out_floats * 4) as u64);
                encoder.copy_buffer_to_buffer(&status, 0, &status_read, 0, 4);
                queue.submit(Some(encoder.finish()));

                let map = |buf: &wgpu::Buffer| {
                    let (tx, rx) = std::sync::mpsc::channel();
                    buf.slice(..).map_async(wgpu::MapMode::Read, move |r| tx.send(r).unwrap());
                    rx
                };
                let out_rx = map(&out_read);
                let st_rx = map(&status_read);
                device.poll(wgpu::Maintain::Wait);
                out_rx.recv().unwrap().map_err(|e| format!("output map: {e:?}"))?;
                st_rx.recv().unwrap().map_err(|e| format!("status map: {e:?}"))?;
                if let Some(error) = device.pop_error_scope().await {
                    return Err(format!(
                        "validation {}.{} prefix {prefix}: {error}",
                        case.name, round, prefix = prefix
                    ));
                }
                if !errors.lock().unwrap().is_empty() {
                    return Err(format!("uncaptured: {:?}", errors.lock().unwrap()));
                }

                let status_word = {
                    let view = status_read.slice(..).get_mapped_range();
                    let w = bytemuck::cast_slice::<u8, u32>(&view)[0];
                    drop(view);
                    status_read.unmap();
                    w
                };
                let gpu = {
                    let view = out_read.slice(..).get_mapped_range();
                    let v = bytemuck::cast_slice::<u8, f32>(&view).to_vec();
                    drop(view);
                    out_read.unmap();
                    v
                };

                if status_word != case.expect_status {
                    return Err(format!(
                        "{} round {round} prefix {prefix}: status {status_word} != {}",
                        case.name, case.expect_status
                    ));
                }
                if !poison_ok(&gpu, base, packet) {
                    return Err(format!(
                        "{} round {round} prefix {prefix}: prefix/suffix poison lost",
                        case.name
                    ));
                }

                if case.expect_status != 0 {
                    if gpu.iter().zip(&previous).any(|(a, b)| a.to_bits() != b.to_bits()) {
                        return Err(format!(
                            "{} round {round} prefix {prefix}: output changed on expectStatus!=0",
                            case.name
                        ));
                    }
                    println!(
                        "PASS {} round={round} prefix={prefix} status={status_word} output=unchanged poison=retained maxDelta=n/a",
                        case.name
                    );
                } else {
                    let (max_delta, finite) =
                        compare_success(&gpu, base, &case.expected, n, t).map_err(|e| {
                            format!("{} round {round} prefix {prefix}: {e}", case.name)
                        })?;
                    println!(
                        "PASS {} round={round} prefix={prefix} status={status_word} finite={finite} poison=retained maxDelta={max_delta:e}",
                        case.name
                    );
                }
                previous = gpu;
            }
        }
    }
    println!(
        "PASS: character-refit-probe Vulkan execution; {} cases x2 rounds x{} prefixes; nodes={n} tris={t}",
        fixture.cases.len(),
        PREFIXES.len()
    );
    Ok(())
}
