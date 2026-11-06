//! Opt-in generated shared-source numerical QA, never a runtime packet admission.
use super::{
    global_relief_gpu_tests::{checked, read_buffer},
    instance,
    uniforms::{write_uniforms, FrameState, ViewState},
};
use crate::constants::UNIFORM_BUFFER_SIZE;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap},
    path::Path,
};
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Fixture {
    schema_version: u32,
    profile: String,
    radius: f64,
    camera_height: f32,
    domain_distance_tolerance: f32,
    files: BTreeMap<String, String>,
    cases: Vec<Case>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Case {
    id: String,
    equivalent_to: Option<String>,
    packet: String,
    queries: String,
    expected: Vec<Expected>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Expected {
    expected_root: Option<f64>,
    root_tolerance: f64,
    minimum_domain_distance: f64,
    expected_eligible: Option<u32>,
}

fn file_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}
fn read(root: &Path, files: &BTreeMap<String, String>, name: &str) -> Vec<u8> {
    assert!(file_name(name), "Fixture paths must be local leaf names");
    let expected = files.get(name).expect("Unhashed fixture input");
    let path = root.join(name);
    assert!(std::fs::metadata(&path).unwrap().len() <= 64 * 1024 * 1024);
    let bytes = std::fs::read(path).unwrap();
    assert_eq!(
        format!("{:x}", Sha256::digest(&bytes)),
        *expected,
        "{name}: hash"
    );
    bytes
}
fn floats(bytes: &[u8]) -> Vec<f32> {
    assert_eq!(bytes.len() % 4, 0);
    bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect()
}

#[test]
fn fixture_paths_are_local_leaf_names() {
    for name in ["", ".", "..", "../x", "a/b", "a\\b", "C:x", "x\n"] {
        assert!(!file_name(name));
    }
    assert!(file_name("packet-0.bin"));
}

#[test]
#[ignore = "AIR_POINT_FINE_QA_FIXTURE and AIR_GPU_BACKEND=vulkan|dx12 required; no other GPU work"]
fn native_point_fine_domain_gpu() {
    let root = std::path::PathBuf::from(
        std::env::var_os("AIR_POINT_FINE_QA_FIXTURE").expect("Explicit exported fixture directory"),
    );
    let path = root.join("fixture.json");
    assert!(std::fs::metadata(&path).unwrap().len() <= 8 * 1024 * 1024);
    let json = std::fs::read(path).unwrap();
    let fixture: Fixture = serde_json::from_slice(&json).unwrap();
    assert_eq!(fixture.schema_version, 1);
    assert!(matches!(
        fixture.profile.as_str(),
        "full" | "single-point-v3-fused"
    ));
    assert_eq!(fixture.radius, 6_371_000.0);
    assert_eq!(fixture.camera_height, 200_000.0);
    assert_eq!(fixture.domain_distance_tolerance, 2.0);
    assert!(!fixture.cases.is_empty() && fixture.cases.len() <= 32);
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Explicit backend required"),
    };
    let setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .unwrap();
    if backend == wgpu::Backends::DX12 {
        assert!(!matches!(
            setup.descriptor.backend_options.dx12.shader_compiler,
            wgpu::Dx12Compiler::Fxc
        ));
    }
    println!(
        "Point/fine compiler: {:?}; fixture SHA {:x}",
        setup.compiler_note,
        Sha256::digest(&json)
    );
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!("Point/fine adapter: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let pipelines: Vec<_> = ["canonical.wgsl", "optimized.wgsl"]
        .into_iter()
        .map(|name| {
            let source = String::from_utf8(read(&root, &fixture.files, name)).unwrap();
            let start = std::time::Instant::now();
            let pipeline = checked(&device, "shared numerical pipeline", || {
                let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some(name),
                    source: wgpu::ShaderSource::Wgsl(source.into()),
                });
                device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some(name),
                    layout: None,
                    module: &module,
                    entry_point: Some("pointFineDomainProbe"),
                    compilation_options: Default::default(),
                    cache: None,
                })
            });
            println!(
                "Point/fine pipeline {name} wall_ms={:.3}",
                start.elapsed().as_secs_f64() * 1000.0
            );
            pipeline
        })
        .collect();
    let frame = FrameState {
        gravity_body_radius: fixture.radius as f32,
        ..Default::default()
    };
    let view = ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: 1.0,
        resolution_height: 1.0,
        eye_offset_x: 0.0,
        cam_pos: [0.0, 0.0, frame.gravity_body_radius + fixture.camera_height],
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0; 3],
        camera_height: fixture.camera_height,
        render_origin: [0.0; 3],
        cam_forward: Some([0.0, 0.0, -1.0]),
        cam_right: Some([1.0, 0.0, 0.0]),
        cam_up: Some([0.0, 1.0, 0.0]),
    };
    let mut data = vec![0.0; UNIFORM_BUFFER_SIZE / 4];
    write_uniforms(&mut data, &frame, &view);
    let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("shared packed frame"),
        contents: bytemuck::cast_slice(&data),
        usage: wgpu::BufferUsages::UNIFORM,
    });
    let mut outputs = HashMap::new();
    let mut witnesses = 0;
    let mut retained = 0;
    for case in &fixture.cases {
        assert!(!case.expected.is_empty() && case.expected.len() <= 512);
        let queries = read(&root, &fixture.files, &case.queries);
        assert_eq!(queries.len(), case.expected.len() * 32);
        assert!(floats(&queries).iter().all(|f| f.is_finite()));
        let packet = read(&root, &fixture.files, &case.packet);
        let words = floats(&packet);
        assert!(words.len() >= 16);
        if fixture.profile == "single-point-v3-fused" {
            assert_eq!(
                words[0], 3.0,
                "fused capability excludes v4; full profile tests its fallback"
            );
        }
        let descriptor = words[15] as usize;
        assert!(descriptor + 40 <= words.len());
        let buffers = [
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("QA point packet"),
                contents: &packet,
                usage: wgpu::BufferUsages::STORAGE,
            }),
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("QA f32 queries"),
                contents: &queries,
                usage: wgpu::BufferUsages::STORAGE,
            }),
        ];
        let poison = vec![f32::from_bits(0x7fc00001); case.expected.len() * 12];
        let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("poisoned domain results"),
            contents: bytemuck::cast_slice(&poison),
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_DST
                | wgpu::BufferUsages::COPY_SRC,
        });
        let mut canonical_hits = vec![false; case.expected.len()];
        for (kind, pipeline) in pipelines.iter().enumerate() {
            let group = checked(&device, "reachable QA bindings", || {
                device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("same production frame and packet"),
                    layout: &pipeline.get_bind_group_layout(0),
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: uniform.as_entire_binding(),
                        },
                        wgpu::BindGroupEntry {
                            binding: 18,
                            resource: buffers[0].as_entire_binding(),
                        },
                        wgpu::BindGroupEntry {
                            binding: 19,
                            resource: buffers[1].as_entire_binding(),
                        },
                        wgpu::BindGroupEntry {
                            binding: 20,
                            resource: output.as_entire_binding(),
                        },
                    ],
                })
            });
            let mut previous = None;
            for repeat in 0..2 {
                checked(&device, "poisoned complete numerical dispatch", || {
                    queue.write_buffer(&output, 0, bytemuck::cast_slice(&poison));
                    let mut encoder = device.create_command_encoder(&Default::default());
                    {
                        let mut pass = encoder.begin_compute_pass(&Default::default());
                        pass.set_pipeline(pipeline);
                        pass.set_bind_group(0, &group, &[]);
                        pass.dispatch_workgroups((case.expected.len() as u32).div_ceil(64), 1, 1);
                    }
                    queue.submit([encoder.finish()]);
                });
                let bytes = read_buffer(&device, &queue, &output);
                if let Some(ref old) = previous {
                    assert_eq!(&bytes, old, "{}: repeated program output", case.id);
                }
                let values = floats(&bytes);
                for (i, (v, expected)) in values.chunks_exact(12).zip(&case.expected).enumerate() {
                    assert!(
                        v.iter().all(|f| f.is_finite()),
                        "{} program{kind} ray{i}: output poison",
                        case.id
                    );
                    assert_eq!(
                        (v[10], v[11]),
                        (1.0, 12345.0),
                        "{} ray{i}: header/completion",
                        case.id
                    );
                    if let Some(flag) = expected.expected_eligible {
                        assert_eq!(v[3], flag as f32, "{} ray{i}: domain", case.id);
                    }
                    if v[3] > 0.5 {
                        if kind == 1 {
                            assert_eq!(
                                &v[4..7],
                                &v[0..3],
                                "{} ray{i}: trace must consume the domain certificate",
                                case.id
                            );
                            assert_eq!(v[7], 0.0, "spatial certificate is not directional");
                        }
                        assert!(v[1] >= 1.0 && v[1] <= words[descriptor + 3]);
                        assert!(
                            v[2] > 1.0 && f64::from(v[2]) <= expected.minimum_domain_distance + 2.0,
                            "{} ray{i}: cap {} exceeds independent domain distance {}",
                            case.id,
                            v[2],
                            expected.minimum_domain_distance
                        );
                        if kind == 1 && repeat == 0 {
                            witnesses += 1;
                        }
                    }
                    assert!(
                        expected.root_tolerance.is_finite()
                            && (2.0..=100.0).contains(&expected.root_tolerance)
                    );
                    if v[8] >= 0.0 {
                        let root = expected.expected_root.expect("unexpected GPU hit");
                        assert!(
                            (f64::from(v[8]) - root).abs() <= expected.root_tolerance,
                            "{} program{kind} ray{i}: root {} expected {} +/-{}",
                            case.id,
                            v[8],
                            root,
                            expected.root_tolerance
                        );
                        assert!(
                            v[9].abs() <= (v[8].abs() * 2e-6).max(2.0),
                            "{} ray{i}: canonical residual {}",
                            case.id,
                            v[9]
                        );
                        if kind == 0 {
                            canonical_hits[i] = true;
                        }
                        if kind == 1 && repeat == 0 && canonical_hits[i] {
                            retained += 1;
                        }
                    } else if kind == 1 {
                        assert!(
                            expected.expected_root.is_none(),
                            "{} ray{i}: lost oracle hit",
                            case.id
                        );
                    }
                }
                println!(
                    "Point/fine case={} program={kind} repeat={repeat} SHA={:x}",
                    case.id,
                    Sha256::digest(&bytes)
                );
                previous = Some(bytes);
            }
            if kind == 1 {
                assert!(outputs.insert(case.id.clone(), previous.unwrap()).is_none());
            }
        }
    }
    for case in &fixture.cases {
        if let Some(ref other) = case.equivalent_to {
            assert_eq!(
                outputs[&case.id], outputs[other],
                "{}: fallback must be bit-exact in same enabled pipeline",
                case.id
            );
        }
    }
    assert!(
        witnesses > 0 && retained > 0,
        "Need active-domain and retained-root witnesses"
    );
    println!("Point/fine PASS cases={} active_domain_witnesses={witnesses} retained_hits={retained}; no FPS acceptance", fixture.cases.len());
}
