//! Opt-in offscreen acceptance, not ordinary scene or performance acceptance.

use super::global_relief::{GlobalReliefStorage, ReliefSnapshot};
use crate::world::relief_packet::GlobalReliefPacket;
use serde::Deserialize;
use std::{path::PathBuf, sync::Arc};
use wgpu::util::DeviceExt;

const TOLERANCE_M: f64 = 0.5;
const SENTINEL: f32 = -99999.0;
const ENTRY: &str = "reliefStorageQa";
const PROBE: &str = r#"
@group(0) @binding(19) var<storage, read> reliefQaCoords: array<vec2f>;
@group(0) @binding(20) var<storage, read_write> reliefQaResults: array<vec4f>;

@compute @workgroup_size(64)
fn reliefStorageQa(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&reliefQaCoords)) { return; }
  let valid = globalReliefHeaderOk();
  if (!valid) {
    reliefQaResults[i] = vec4f(-99999.0, 0.0, globalRelief[2], globalRelief[3]);
    return;
  }
  let coord = reliefQaCoords[i];
  reliefQaResults[i] = vec4f(globalReliefCoarseHeight(coord.x, coord.y),
    1.0, globalRelief[2], globalRelief[3]);
}
"#;

#[test]
#[ignore = "requires AIR_GPU_BACKEND and AIR_QA_FINE_WINDOW"]
fn native_fine_relief_radial_gpu() {
    use super::{orbit_relief_gpu_tests::radial_view, uniforms::{write_uniforms, FrameState}};
    use crate::world::{default_relief::load_default_relief, fine_relief::FineReliefWindow};
    let root = PathBuf::from(std::env::var_os("AIR_QA_FINE_WINDOW").unwrap());
    let radius = 6_371_000.;
    let window = FineReliefWindow::decode(load_default_relief(radius).unwrap(),
        &std::fs::read(root.join("window.json")).unwrap(), &std::fs::read(root.join("window.bin")).unwrap()).unwrap();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup = super::instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend, ..Default::default()
    }).unwrap();
    assert!(backend != wgpu::Backends::DX12 || !setup.legacy_fallback);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        force_fallback_adapter: false, compatible_surface: None,
    })).unwrap();
    println!("Fine relief GPU: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
    let pipeline = checked(&device, "fine trace pipeline", || {
        let production = concat!(
                include_str!("../../shaders/generated/ray-profiles/world-dry-fine-relief/ray-trace.wgsl"),
                r#"
@group(0) @binding(20) var<storage, read_write> qa: array<vec4f>;
@compute @workgroup_size(1) fn fineRadialQa() {
  let origin = uCamPos();
  let up = normalize(origin - uBodyCenter());
  let ll = globalReliefLatLon(up);
  let t = intersectGlobalReliefDistance(origin, uCamForward(), 0.01, 100000.0);
  qa[0] = vec4f(t, globalReliefSampleHeight(ll.x, ll.y), ll);
}
"#
        );
        let mode = std::env::var("AIR_QA_FINE_TRACE_EXTENDED").unwrap_or_default();
        let source = if mode == "1" {
            let limit = "let stepLimit = GLOBAL_RELIEF_MAX_STEPS;";
            assert_eq!(production.matches(limit).count(), 1);
            production.replace(limit, "let stepLimit = 1024;")
        } else if mode == "directional" {
            let limit = "let stepLimit = GLOBAL_RELIEF_MAX_STEPS;";
            let rate = "var rate = trace.y * rdLen;";
            assert_eq!(production.matches(limit).count(), 1);
            assert_eq!(production.matches(rate).count(), 1);
            production.replace(limit, concat!(
                "let stepLimit = GLOBAL_RELIEF_MAX_STEPS;\n",
                r#"
  // The straight ray's impact parameter is constant. Within the outer
  // shell it bounds the magnitude of the radial derivative. Before a
  // first hit from above, the radius is at least the inner shell radius.
  let skyUp = normalize(uCamPos() - uBodyCenter());
  let rayOrigin = skyUp * (R + uCameraHeight()) + (ro - uCamPos());
  let outer = (R + maxH) * 1.0001;
  let impactRatio = max(0.0, length(cross(rayOrigin / outer, rd / rdLen)) - 0.0001);
  let radialUpper = sqrt(max(0.0, 1.0 - min(impactRatio, 1.0) * min(impactRatio, 1.0)));
  let heightSlope = sqrt(max(0.0, globalRelief[6] * globalRelief[6] - 1.0));
  let directionalRate = (radialUpper + heightSlope + 0.0001) * rdLen;
"#
            )).replace(rate, concat!(
                "var rate = trace.y * rdLen;\n",
                "    if (f > 0.0) { rate = min(rate, directionalRate); }"
            ))
        } else {
            production.to_owned()
        };
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("fine-relief-radial-qa"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("fine-relief-radial-qa"), layout: None, module: &module,
            entry_point: Some("fineRadialQa"), compilation_options: Default::default(), cache: None,
        })
    });
    let buffer = |words: &[f32], usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: None, contents: bytemuck::cast_slice(words), usage,
    });
    let relief = buffer(&window.trace_words().unwrap(), wgpu::BufferUsages::STORAGE);
    let frame = FrameState { gravity_body_radius: radius as f32, ..Default::default() };
    let radial_cases = [(23.0_f64, 179.999_f64), (23., -179.999), (25., 180.),
        (29.75, 179.9), (23., 175.25), (23., -175.25), (23., 170.)];
    let grazing_cases = [(23.0, 179.999, -5.0), (23., -179.999, -3.0),
        (29.75, 179.9, -5.0), (23., 179.999, 3.0)];
    let mut skipped_roots = 0;
    for (lat, lon, tilt) in radial_cases.into_iter().map(|(lat, lon)| (lat, lon, -90.0_f64))
        .chain(grazing_cases) {
        use crate::math::Vec3;
        let (s, c) = lat.to_radians().sin_cos();
        let (x, z) = lon.to_radians().sin_cos();
        let up = Vec3::new(c*x, s, c*z);
        let east = Vec3::new(z, 0., -x);
        let (sin, cos) = tilt.to_radians().sin_cos();
        let dir = up.scale(sin).add(east.scale(cos));
        let expected = window.height_at(lat, lon).unwrap();
        let radial = tilt == -90.;
        let altitude = if radial { 50_000. } else { (expected + 250.) as f32 };
        let mut view = radial_view(up.as_f32(), altitude, false);
        view.cam_forward = Some(dir.as_f32());
        let mut words = vec![0.0; crate::constants::UNIFORM_BUFFER_SIZE / 4];
        write_uniforms(&mut words, &frame, &view);
        let uniform = buffer(&words, wgpu::BufferUsages::UNIFORM);
        let result = buffer(&[f32::NAN; 4], wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC);
        checked(&device, "fine trace dispatch", || {
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None, layout: &pipeline.get_bind_group_layout(0),
                entries: &[(0, &uniform), (18, &relief), (20, &result)].map(|(binding, value)|
                    wgpu::BindGroupEntry { binding, resource: value.as_entire_binding() }),
            });
            let mut encoder = device.create_command_encoder(&Default::default());
            {
                let mut pass = encoder.begin_compute_pass(&Default::default());
                pass.set_pipeline(&pipeline);
                pass.set_bind_group(0, &group, &[]);
                pass.dispatch_workgroups(1, 1, 1);
            }
            queue.submit([encoder.finish()]);
        });
        let bytes = read_buffer(&device, &queue, &result);
        let [distance, height, _, _]: [f32; 4] = std::array::from_fn(|i|
            f32::from_le_bytes(bytes[i*4..(i+1)*4].try_into().unwrap()));
        let height_error = (f64::from(height) - expected).abs();
        assert!(height_error < 0.25);
        if radial {
            let root_error = (f64::from(altitude - distance) - expected).abs();
            println!("{lat}/{lon}: sample error={height_error:.4}m trace error={root_error:.4}m");
            assert!(distance > 0. && root_error < 0.5);
        } else {
            let origin = up.scale(radius + f64::from(altitude));
            let field = |t| {
                let p = origin.add(dir.scale(t));
                let latitude = p.y.atan2(p.x.hypot(p.z)).to_degrees();
                let longitude = p.x.atan2(p.z).to_degrees();
                p.length() - radius - window.height_at(latitude, longitude).unwrap()
            };
            let bracket = (1..=12_500).map(|i| f64::from(i) * 8.).find(|&t| field(t) <= 0.);
            if let Some(mut hi) = bracket {
                let mut lo = hi - 8.;
                for _ in 0..28 {
                    let mid = (lo + hi) * 0.5;
                    if field(mid) <= 0. { hi = mid; } else { lo = mid; }
                }
                let error = (f64::from(distance) - hi).abs();
                println!("{lat}/{lon} tilt {tilt}: GPU={distance:.3}m CPU={hi:.3}m error={error:.3}m");
                if distance <= 0. {
                    skipped_roots += 1;
                } else {
                    assert!(error < 12.);
                }
            } else {
                println!("{lat}/{lon} tilt {tilt}: CPU miss, GPU={distance}");
                assert!(distance < 0.);
            }
        }
    }
    assert_eq!(skipped_roots, 0, "fine profile missed expected grazing intersections");
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Sampler {
    body_radius: f64,
    absolute_tolerance_m: f64,
    samples: Vec<Sample>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sample {
    latitude: f64,
    longitude: f64,
    height: f64,
}

pub(super) fn checked<T>(device: &wgpu::Device, label: &str, action: impl FnOnce() -> T) -> T {
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let result = action();
    device.poll(wgpu::Maintain::Wait);
    let error = pollster::block_on(device.pop_error_scope());
    assert!(error.is_none(), "{label}: GPU validation: {error:?}");
    result
}

// Blocking maps are confined to this bounded, explicitly ignored QA test.
fn mapped_bytes(device: &wgpu::Device, buffer: &wgpu::Buffer) -> Vec<u8> {
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv_timeout(std::time::Duration::from_secs(30))
        .expect("readback callback timed out")
        .expect("readback mapping failed");
    let view = buffer.slice(..).get_mapped_range();
    let bytes = view.to_vec();
    drop(view);
    buffer.unmap();
    bytes
}

pub(super) fn read_buffer(device: &wgpu::Device, queue: &wgpu::Queue, source: &wgpu::Buffer) -> Vec<u8> {
    checked(device, "complete relief buffer readback", || {
        let staging = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("relief-qa-full-readback"),
            size: source.size(),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_buffer_to_buffer(source, 0, &staging, 0, source.size());
        queue.submit([encoder.finish()]);
        mapped_bytes(device, &staging)
    })
}

fn sample_snapshot(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    pipeline: &wgpu::ComputePipeline,
    snapshot: &ReliefSnapshot,
    fixture: &Sampler,
) {
    let coords: Vec<[f32; 2]> = fixture
        .samples
        .iter()
        .map(|s| [s.latitude as f32, s.longitude as f32])
        .collect();
    let bytes = checked(device, "production relief helper dispatch", || {
        let input = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("relief-qa-coordinates"),
            contents: bytemuck::cast_slice(&coords),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let poison = vec![[f32::NAN; 4]; coords.len()];
        let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("relief-qa-poisoned-results"),
            contents: bytemuck::cast_slice(&poison),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        });
        let staging = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("relief-qa-sample-readback"),
            size: output.size(),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("relief-qa-only-reachable-bindings"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 18,
                    resource: snapshot.buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 19,
                    resource: input.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 20,
                    resource: output.as_entire_binding(),
                },
            ],
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups((coords.len() as u32).div_ceil(64), 1, 1);
        }
        encoder.copy_buffer_to_buffer(&output, 0, &staging, 0, output.size());
        queue.submit([encoder.finish()]);
        mapped_bytes(device, &staging)
    });
    let dimensions = snapshot.packet.as_ref().map(|p| p.dimensions());
    let header = read_buffer(device, queue, &snapshot.buffer);
    let word = |i: usize| f32::from_le_bytes(header[i * 4..i * 4 + 4].try_into().unwrap());
    let mut maximum_error_m = 0.0f64;
    for (i, (raw, expected)) in bytes.chunks_exact(16).zip(&fixture.samples).enumerate() {
        let values: Vec<f32> = raw
            .chunks_exact(4)
            .map(|v| f32::from_le_bytes(v.try_into().unwrap()))
            .collect();
        assert!(
            values.iter().all(|v| v.is_finite()),
            "sample {i}: {values:?}"
        );
        assert_eq!([values[2], values[3]], [word(2), word(3)]);
        if let Some((width, height)) = dimensions {
            assert_eq!([values[2], values[3]], [width as f32, height as f32]);
            assert_eq!(values[1], 1.0);
            let error = (f64::from(values[0]) - expected.height).abs();
            maximum_error_m = maximum_error_m.max(error);
            assert!(
                error <= TOLERANCE_M,
                "sample {i} ({}, {}): GPU {}, reference {}, error {error}m > {TOLERANCE_M}m",
                expected.latitude,
                expected.longitude,
                values[0],
                expected.height
            );
        } else {
            assert_eq!(values[0], SENTINEL, "disabled sample {i} was sampled");
            assert_eq!(values[1], 0.0);
        }
    }
    println!(
        "Relief sampler: generation={} active={} max_error_m={maximum_error_m}",
        snapshot.generation,
        dimensions.is_some()
    );
}

fn assert_same_snapshot(before: &ReliefSnapshot, after: &ReliefSnapshot) {
    assert_eq!(before.generation, after.generation);
    assert_eq!(before.buffer, after.buffer);
    match (&before.packet, &after.packet) {
        (Some(a), Some(b)) => assert!(Arc::ptr_eq(a, b)),
        (None, None) => {}
        _ => panic!("prepare/rejection changed published packet"),
    }
}

#[test]
#[ignore = "Explicit native GPU relief gate; AIR_GPU_BACKEND and AIR_RELIEF_TRANSFER_DIR required"]
fn native_global_relief_storage_gpu() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn"))
        .is_test(true)
        .try_init();
    let root = PathBuf::from(
        std::env::var_os("AIR_RELIEF_TRANSFER_DIR")
            .expect("Set AIR_RELIEF_TRANSFER_DIR to the actual shared transfer fixture"),
    );
    let fixture: Sampler =
        serde_json::from_slice(&std::fs::read(root.join("sampler.json")).unwrap()).unwrap();
    assert_eq!(fixture.body_radius, 6_371_000.0);
    assert_eq!(
        fixture.absolute_tolerance_m, TOLERANCE_M,
        "tolerance must be declared before execution"
    );
    assert!(!fixture.samples.is_empty() && fixture.samples.len() <= 4096);
    for sample in &fixture.samples {
        assert!(sample.height.is_finite());
        for coordinate in [sample.latitude, sample.longitude] {
            assert!(coordinate.is_finite());
            assert_eq!(
                f64::from(coordinate as f32),
                coordinate,
                "oracle coordinate must already be f32-valued"
            );
        }
    }
    let payload = std::fs::read(root.join("payload.bin")).unwrap();
    assert_eq!(
        payload.len(),
        9_331_264,
        "use the actual complete 2160x1080 transfer"
    );
    let packet = Arc::new(
        GlobalReliefPacket::decode(
            &std::fs::read(root.join("manifest.json")).unwrap(),
            &payload,
            fixture.body_radius,
        )
        .unwrap(),
    );
    assert_eq!(packet.dimensions(), (2160, 1080));
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup = super::instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .expect("ordinary native compiler policy");
    if backend == wgpu::Backends::DX12 {
        assert!(
            !setup.legacy_fallback,
            "DX12 acceptance requires the ordinary DXC pair"
        );
    }
    println!("Relief QA compiler policy: {:?}", setup.compiler_note);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("requested backend has no adapter");
    println!(
        "Global relief QA adapter: {:?}; samples={}, tolerance={}m",
        adapter.get_info(),
        fixture.samples.len(),
        TOLERANCE_M
    );
    let (device, queue) =
        pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
    let pipeline = checked(&device, "actual generated relief shader pipeline", || {
        let source = format!(
            "{}\n{PROBE}",
            include_str!("../../shaders/generated/global-relief-trace.wgsl")
        );
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("actual-global-relief-with-qa-entry"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("relief-qa-auto-layout"),
            layout: None,
            module: &module,
            entry_point: Some(ENTRY),
            compilation_options: Default::default(),
            cache: None,
        })
    });
    let mut owner = checked(&device, "initial owner", || {
        GlobalReliefStorage::new(&device, fixture.body_radius)
    })
    .unwrap();
    let initial = owner.snapshot();
    assert!(initial.packet.is_none());
    let initial_bytes = read_buffer(&device, &queue, &initial.buffer);
    sample_snapshot(&device, &queue, &pipeline, &initial, &fixture);

    let prepared = checked(&device, "prepare unpublished", || {
        owner.prepare(&device, Some(packet.clone()))
    })
    .unwrap();
    assert_same_snapshot(&initial, &owner.snapshot());
    assert_eq!(
        read_buffer(&device, &queue, &owner.snapshot().buffer),
        initial_bytes
    );
    checked(&device, "commit active", || owner.commit(prepared)).unwrap();
    let active = owner.snapshot();
    assert_eq!(active.generation, initial.generation + 1);
    assert!(Arc::ptr_eq(active.packet.as_ref().unwrap(), &packet));
    assert_eq!(read_buffer(&device, &queue, &active.buffer), payload);
    sample_snapshot(&device, &queue, &pipeline, &active, &fixture);
    assert_eq!(read_buffer(&device, &queue, &initial.buffer), initial_bytes);
    sample_snapshot(&device, &queue, &pipeline, &initial, &fixture);

    let stale = checked(&device, "prepare stale candidate", || {
        owner.prepare(&device, None)
    })
    .unwrap();
    let same_packet = Arc::new(
        GlobalReliefPacket::decode(
            &std::fs::read(root.join("manifest.json")).unwrap(),
            &payload,
            fixture.body_radius,
        )
        .unwrap(),
    );
    let same = checked(&device, "prepare equal payload", || {
        owner.prepare(&device, Some(same_packet))
    })
    .unwrap();
    assert_same_snapshot(&active, &owner.snapshot());
    checked(&device, "publish equal payload", || owner.commit(same)).unwrap();
    let republished = owner.snapshot();
    assert_eq!(republished.generation, active.generation + 1);
    assert_eq!(
        republished.buffer, active.buffer,
        "equal SHA must reuse immutable buffer"
    );
    assert!(checked(&device, "reject stale", || owner.commit(stale)).is_err());
    assert_same_snapshot(&republished, &owner.snapshot());

    let mut foreign = checked(&device, "foreign owner", || {
        GlobalReliefStorage::new(&device, fixture.body_radius)
    })
    .unwrap();
    // Equal generations isolate owner identity from the stale-candidate guard.
    for _ in 0..republished.generation {
        let advance = checked(&device, "advance foreign preparation", || {
            foreign.prepare(&device, None)
        })
        .unwrap();
        checked(&device, "advance foreign generation", || {
            foreign.commit(advance)
        })
        .unwrap();
    }
    assert_eq!(foreign.snapshot().generation, republished.generation);
    let candidate = checked(&device, "foreign candidate", || {
        foreign.prepare(&device, Some(packet.clone()))
    })
    .unwrap();
    assert!(checked(&device, "reject foreign owner", || owner.commit(candidate)).is_err());
    assert_same_snapshot(&republished, &owner.snapshot());
    let mut wrong_body: serde_json::Value =
        serde_json::from_slice(&std::fs::read(root.join("manifest.json")).unwrap()).unwrap();
    wrong_body["bodyRadius"] = serde_json::json!(fixture.body_radius + 1.0);
    let wrong_packet = Arc::new(
        GlobalReliefPacket::decode(
            &serde_json::to_vec(&wrong_body).unwrap(),
            &payload,
            fixture.body_radius + 1.0,
        )
        .unwrap(),
    );
    assert!(owner
        .prepare(&device, Some(wrong_packet))
        .err()
        .unwrap()
        .contains("different body"));
    assert_same_snapshot(&republished, &owner.snapshot());
    let mut limited = wgpu::DeviceDescriptor::default();
    limited.required_limits.max_storage_buffer_binding_size = 1024;
    let (other_device, other_queue) =
        pollster::block_on(adapter.request_device(&limited, None)).unwrap();
    let limited_owner = GlobalReliefStorage::new(&other_device, fixture.body_radius).unwrap();
    let limited_before = limited_owner.snapshot();
    let error = limited_owner
        .prepare(&other_device, Some(packet.clone()))
        .err()
        .unwrap();
    assert!(error.contains("storage limits"));
    assert_same_snapshot(&limited_before, &limited_owner.snapshot());
    assert_eq!(
        read_buffer(&other_device, &other_queue, &limited_before.buffer),
        vec![0u8; limited_before.buffer.size() as usize]
    );
    let cross_device = checked(&device, "original-device rejection scope", || {
        checked(&other_device, "foreign-device rejection scope", || {
            owner.prepare(&other_device, Some(packet))
        })
    });
    assert!(cross_device.is_err(), "prepare must reject another device");
    assert_same_snapshot(&republished, &owner.snapshot());

    let disable = checked(&device, "prepare disable", || owner.prepare(&device, None)).unwrap();
    assert_same_snapshot(&republished, &owner.snapshot());
    checked(&device, "publish disable", || owner.commit(disable)).unwrap();
    let disabled = owner.snapshot();
    assert!(disabled.packet.is_none());
    assert_eq!(disabled.generation, republished.generation + 1);
    sample_snapshot(&device, &queue, &pipeline, &disabled, &fixture);
    let again = checked(&device, "prepare already disabled", || {
        owner.prepare(&device, None)
    })
    .unwrap();
    checked(&device, "republish disabled", || owner.commit(again)).unwrap();
    let disabled_again = owner.snapshot();
    assert!(disabled_again.packet.is_none());
    assert_eq!(disabled_again.generation, disabled.generation + 1);
    assert_eq!(disabled_again.buffer, disabled.buffer);
    sample_snapshot(&device, &queue, &pipeline, &disabled_again, &fixture);
    drop(owner);
    assert_eq!(read_buffer(&device, &queue, &active.buffer), payload);
    assert_eq!(read_buffer(&device, &queue, &republished.buffer), payload);
    sample_snapshot(&device, &queue, &pipeline, &active, &fixture);
    assert_eq!(read_buffer(&device, &queue, &initial.buffer), initial_bytes);
    sample_snapshot(&device, &queue, &pipeline, &initial, &fixture);
    println!("Relief QA passed: {} exact payload bytes, {} samples <= {}m, immutable snapshots and transaction rejection", payload.len(), fixture.samples.len(), TOLERANCE_M);
}
