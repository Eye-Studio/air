//! Opt-in production primary visibility QA, not game/physics or window acceptance.

use crate::gfx::{
    global_relief_transaction::{
        NativeReliefGenerationTransaction, ReliefGenerationRequest, ReliefLiveContext,
    },
    instance,
    pro_trace::ProTracePass,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    textures::SceneTextures,
    uniforms::{FrameState, ViewState},
};
use crate::scene::GameSceneKind;
use crate::world::{default_relief::load_default_relief, relief_packet::BASE_HEADER_FLOATS};

// Fixed Earth dimensions are a QA fixture, not runtime body authority.
const RADIUS: f32 = 6_371_000.0;
const DISTANCE_TOLERANCE_M: f32 = 20.0;

/// Same geodetic radial basis as `native_earth_overview_relief_readback_gpu`.
fn overview_geodetic_view(radial: [f32; 3], altitude: f32) -> ViewState {
    let forward = radial.map(|v| -v);
    let right = [1.0, 0.0, 0.0];
    let up = [
        right[1] * forward[2] - right[2] * forward[1],
        right[2] * forward[0] - right[0] * forward[2],
        right[0] * forward[1] - right[1] * forward[0],
    ];
    ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: 1.0,
        resolution_height: 1.0,
        eye_offset_x: 0.0,
        cam_pos: radial.map(|v| v * (RADIUS + altitude)),
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0; 3],
        camera_height: altitude,
        render_origin: [0.0; 3],
        cam_forward: Some(forward),
        cam_right: Some(right),
        cam_up: Some(up),
    }
}

fn radial_view(radial: [f32; 3], altitude: f32, outward: bool) -> ViewState {
    let sign = if outward { 1.0 } else { -1.0 };
    let forward = radial.map(|v| v * sign);
    let right = [1.0, 0.0, 0.0];
    // right x forward: a consistent orthonormal camera basis at both axes.
    let up = [
        right[1] * forward[2] - right[2] * forward[1],
        right[2] * forward[0] - right[0] * forward[2],
        right[0] * forward[1] - right[1] * forward[0],
    ];
    ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: 1.0,
        resolution_height: 1.0,
        eye_offset_x: 0.0,
        cam_pos: radial.map(|v| v * (RADIUS + altitude)),
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0; 3],
        camera_height: altitude,
        render_origin: [0.0; 3],
        cam_forward: Some(forward),
        cam_right: Some(right),
        cam_up: Some(up),
    }
}

fn half(word: u16) -> f32 {
    let sign = if word & 0x8000 == 0 { 1.0 } else { -1.0 };
    let exponent = (word >> 10) & 31;
    let fraction = word & 1023;
    match exponent {
        0 => sign * f32::from(fraction) * 2.0f32.powi(-24),
        31 if fraction == 0 => sign * f32::INFINITY,
        31 => f32::NAN,
        _ => sign * (1.0 + f32::from(fraction) / 1024.0) * 2.0f32.powi(i32::from(exponent) - 15),
    }
}

// Submit-before-map, padded rows and blocking polling are QA-only, as in
// pro_frame_gpu_tests::read_bytes. Keep this module independently wireable.
fn read_pixel(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> [f32; 4] {
    let bytes_per_channel = match texture.format() {
        wgpu::TextureFormat::Rgba32Float => 4,
        wgpu::TextureFormat::Rgba16Float => 2,
        format => panic!("Unexpected primary format: {format:?}"),
    };
    assert_eq!((texture.width(), texture.height()), (1, 1));
    let staging = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("orbit-relief-primary-readback"),
        size: 256,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &staging,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(256),
                rows_per_image: Some(1),
            },
        },
        texture.size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    staging
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv_timeout(std::time::Duration::from_secs(30))
        .expect("primary readback callback timed out")
        .expect("primary readback mapping failed");
    let mapped = staging.slice(..).get_mapped_range();
    let pixel = std::array::from_fn(|channel| {
        let offset = channel * bytes_per_channel;
        if bytes_per_channel == 4 {
            f32::from_le_bytes(mapped[offset..offset + 4].try_into().unwrap())
        } else {
            half(u16::from_le_bytes(
                mapped[offset..offset + 2].try_into().unwrap(),
            ))
        }
    });
    drop(mapped);
    staging.unmap();
    pixel
}

fn capture_error(
    trace: &ProTracePass,
    device: &wgpu::Device,
    frame: &FrameState,
    view: &ViewState,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
) -> String {
    match trace.capture_view(device, frame, view, buffers, textures) {
        Ok(_) => panic!("Invalid relief/profile owner was admitted"),
        Err(error) => error,
    }
}

#[test]
#[ignore = "Explicit production relief trace GPU QA; set AIR_GPU_BACKEND=vulkan or dx12"]
fn native_orbit_relief_trace_gpu() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn"))
        .is_test(true)
        .try_init();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .expect("ordinary native compiler policy");
    if backend == wgpu::Backends::DX12 {
        assert!(
            !setup.legacy_fallback,
            "DX12 QA requires the ordinary DXC pair"
        );
    }
    println!("Orbit relief compiler policy: {:?}", setup.compiler_note);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("requested backend has no adapter");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    assert!(adapter.features().contains(features));
    let limits = wgpu::Limits::default();
    assert!(limits.check_limits(&adapter.limits()));
    println!("Orbit relief trace adapter: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: limits,
            ..Default::default()
        },
        None,
    ))
    .expect("production trace device");
    let trace = pollster::block_on(ProTracePass::new_for_profile(
        &device,
        ShaderProfile::WorldDryRelief,
    ))
    .expect("production WorldDryRelief trace pipeline");
    let dry = pollster::block_on(ProTracePass::new_for_profile(
        &device,
        ShaderProfile::WorldDry,
    ))
    .expect("production WorldDry control pipeline");

    let packet = load_default_relief(f64::from(RADIUS)).expect("embedded relief packet");
    let words = packet.words();
    let north_height = words[7]; // Shared base contract NORTH_POLE_WORD.
    let (width, height) = packet.dimensions();
    assert_eq!((width % 2, height % 2), (0, 0));
    // +Z is longitude zero in globalReliefLatLon (atan2(x, z)).
    // At latitude=longitude=0 the cell-centred ERP coordinates are
    // (width/2 - 0.5, height/2 - 0.5): four equal bilinear weights.
    let texel = |x: usize, y: usize| words[BASE_HEADER_FLOATS + y * width + x];
    let equator_height = ((f64::from(texel(width / 2 - 1, height / 2 - 1))
        + f64::from(texel(width / 2, height / 2 - 1)))
        + (f64::from(texel(width / 2 - 1, height / 2)) + f64::from(texel(width / 2, height / 2))))
        * 0.25;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let buffers = SceneBuffers::new_with_global_relief(&device, packet.clone())
        .expect("owned production relief buffer");
    let missing = SceneBuffers::new_with_water_capability(&device, false);
    let textures = SceneTextures::minimal(&device, &queue);
    let frame = FrameState {
        gravity_body_radius: RADIUS,
        render_width: 1.0,
        render_height: 1.0,
        aperture: 0.0,
        enable_aa: 0.0,
        enable_atmosphere: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };
    let north = radial_view([0.0, 1.0, 0.0], 200_000.0, false);
    assert!(
        capture_error(&trace, &device, &frame, &north, &missing, &textures)
            .contains("requires an owned packet")
    );
    let error = capture_error(&dry, &device, &frame, &north, &buffers, &textures);
    assert!(error.contains("exceed shader profile world-dry"), "{error}");
    let targets = trace.create_targets(&device, 1, 1).unwrap();
    assert_eq!(targets.textures().len(), 4);
    assert_eq!(
        targets.textures()[0].format(),
        wgpu::TextureFormat::Rgba32Float
    );
    device.poll(wgpu::Maintain::Wait);
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "owner setup validation"
    );

    // Production has analytic rings, not an off switch. North rays never cross
    // their equatorial band; the equatorial eye is BELOW the 200km ring so its
    // inward ray also cannot hit it. No authored primitives/terrain/water/actor.
    for (label, view, expected, radial) in [
        (
            "NorthPole",
            north,
            Some(200_000.0 - north_height),
            [0.0, 1.0, 0.0],
        ),
        (
            "Equator",
            radial_view([0.0, 0.0, 1.0], 100_000.0, false),
            Some((100_000.0 - equator_height) as f32),
            [0.0, 0.0, 1.0],
        ),
        (
            "OffPlanet",
            radial_view([0.0, 1.0, 0.0], 200_000.0, true),
            None,
            [0.0, 1.0, 0.0],
        ),
    ] {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        for texture in targets.textures() {
            let poison = match texture.format() {
                wgpu::TextureFormat::Rgba32Float => 0x7fc00001u32.to_le_bytes().repeat(4),
                wgpu::TextureFormat::Rgba16Float => 0x7e01u16.to_le_bytes().repeat(4),
                format => panic!("Unexpected primary format: {format:?}"),
            };
            queue.write_texture(
                texture.as_image_copy(),
                &poison,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(poison.len() as u32),
                    rows_per_image: Some(1),
                },
                texture.size(),
            );
        }
        // capture_view uses the production scene layout and owned binding 18.
        let captured = trace
            .capture_view(&device, &frame, &view, &buffers, &textures)
            .unwrap();
        let mut encoder = device.create_command_encoder(&Default::default());
        trace.encode(&mut encoder, &captured, &targets).unwrap();
        queue.submit([encoder.finish()]);
        let pixels: Vec<_> = targets
            .textures()
            .iter()
            .map(|texture| read_pixel(&device, &queue, texture))
            .collect();
        let error = pollster::block_on(device.pop_error_scope());
        assert!(error.is_none(), "{label}: GPU validation: {error:?}");
        assert!(
            pixels.iter().flatten().all(|v| v.is_finite()),
            "{label}: {pixels:?}"
        );
        // Generated storePrimaryHit: target0 = normal.xyz/distance,
        // target2 = roughness/emission/packed flags/sphereId; body flag = 1.
        let hit = pixels[0];
        if let Some(distance) = expected {
            assert!(hit[3] > 0.0, "{label}: invalid hit {hit:?}");
            assert!(
                (hit[3] - distance).abs() <= DISTANCE_TOLERANCE_M,
                "{label}: GPU {}m, packet oracle {distance}m, tolerance {DISTANCE_TOLERANCE_M}m",
                hit[3]
            );
            assert_eq!(
                pixels[2][2], 1.0,
                "{label}: must be body, not ring/actor/water"
            );
            assert_eq!(pixels[2][3], -1.0, "{label}: not an authored sphere");
            let norm = (hit[0] * hit[0] + hit[1] * hit[1] + hit[2] * hit[2]).sqrt();
            let dot = hit[0] * radial[0] + hit[1] * radial[1] + hit[2] * radial[2];
            assert!(
                (norm - 1.0).abs() <= 0.01,
                "{label}: nonunit normal {hit:?}"
            );
            assert!(
                dot > 0.8,
                "{label}: implausible outward relief normal {hit:?}"
            );
        } else {
            assert!(hit[3] < 0.0, "{label}: expected miss, got {hit:?}");
            assert_eq!(pixels[2][2], 0.0, "miss must not retain body flags");
        }
        println!(
            "{label}: primary={hit:?}, material={:?}, expected={expected:?}",
            pixels[2]
        );
    }
}

const POSITIVE_FIELD_AB_DEPTH_EPS: f32 = 1e-3;

fn trace_primary_hit(
    trace: &super::pro_trace::ProTracePass,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    frame: &FrameState,
    view: &ViewState,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
) -> [f32; 4] {
    let targets = trace.create_targets(device, 1, 1).unwrap();
    for texture in targets.textures() {
        let poison = match texture.format() {
            wgpu::TextureFormat::Rgba32Float => 0x7fc00001u32.to_le_bytes().repeat(4),
            wgpu::TextureFormat::Rgba16Float => 0x7e01u16.to_le_bytes().repeat(4),
            format => panic!("Unexpected primary format: {format:?}"),
        };
        queue.write_texture(
            texture.as_image_copy(),
            &poison,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(poison.len() as u32),
                rows_per_image: Some(1),
            },
            texture.size(),
        );
    }
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let captured = trace
        .capture_view(device, frame, view, buffers, &textures)
        .unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    trace.encode(&mut encoder, &captured, &targets).unwrap();
    queue.submit([encoder.finish()]);
    let pixel = read_pixel(device, queue, &targets.textures()[0]);
    let error = pollster::block_on(device.pop_error_scope());
    assert!(
        error.is_none(),
        "trace GPU validation: {error:?}"
    );
    pixel
}

#[test]
#[ignore = "Opt-in global positive field interval Vulkan A/B; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_GPU=1; same embedded ETOPO packet; float32 primary readback; no other GPU workload"]
fn native_global_positive_field_interval_ab_gpu() {
    match std::env::var("AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!(
            "Set AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_GPU=1 for this opt-in interval A/B"
        ),
    }
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn"))
        .is_test(true)
        .try_init();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .expect("ordinary native compiler policy");
    if backend == wgpu::Backends::DX12 {
        assert!(
            !setup.legacy_fallback,
            "DX12 QA requires the ordinary DXC pair"
        );
    }
    println!(
        "Global positive field interval compiler: {:?}",
        setup.compiler_note
    );
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("requested backend has no adapter");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    println!("Global positive field interval adapter: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .expect("interval A/B trace device");
    let baseline = pollster::block_on(super::pro_trace::ProTracePass::new_for_qa_trace_wgsl(
        &device,
        include_str!("../../shaders/generated/qa/global-positive-field-interval-baseline.wgsl"),
    ))
    .expect("unfused overview-v1 baseline pipeline");
    let candidate = pollster::block_on(super::pro_trace::ProTracePass::new_for_qa_trace_wgsl(
        &device,
        include_str!("../../shaders/generated/qa/global-positive-field-interval-candidate.wgsl"),
    ))
    .expect("globalPositiveFieldInterval candidate pipeline");
    let packet = load_default_relief(f64::from(RADIUS)).expect("embedded ETOPO overview packet");
    let words = packet.words();
    let north_height = words[7];
    let (width, height) = packet.dimensions();
    let texel = |x: usize, y: usize| words[BASE_HEADER_FLOATS + y * width + x];
    let equator_height = ((f64::from(texel(width / 2 - 1, height / 2 - 1))
        + f64::from(texel(width / 2, height / 2 - 1)))
        + (f64::from(texel(width / 2 - 1, height / 2))
            + f64::from(texel(width / 2, height / 2))))
        * 0.25;
    assert!(
        north_height.abs() > 1.0 || equator_height.abs() > 1.0,
        "ETOPO oracle must be nontrivial"
    );
    assert_eq!(
        packet.words()[0], 1.0,
        "embedded ETOPO must be overview v1 for overview-v1 QA trace"
    );
    let scene_activation = 1u64;
    let mut tx = NativeReliefGenerationTransaction::new(&device, f64::from(RADIUS)).unwrap();
    tx.stage(
        &device,
        ReliefGenerationRequest {
            generation: 1,
            scene: GameSceneKind::Planet,
            body_radius: f64::from(RADIUS),
            scene_activation,
            packet: Some(packet.clone()),
        },
    )
    .unwrap();
    let publication = tx
        .publish_frame_boundary(ReliefLiveContext {
            scene: GameSceneKind::Planet,
            body_radius: f64::from(RADIUS),
            scene_activation,
        })
        .unwrap();
    let mut buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.apply_global_relief_publication(publication.snapshot);
    assert!(
        buffers.global_relief_enabled(),
        "interval QA must publish embedded ETOPO before trace"
    );
    let textures = SceneTextures::minimal(&device, &queue);
    let frame = FrameState {
        gravity_body_radius: RADIUS,
        render_width: 1.0,
        render_height: 1.0,
        aperture: 0.0,
        enable_aa: 0.0,
        enable_atmosphere: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };
    let expect_north = (200_000.0 - north_height) as f32;
    let expect_equator = (100_000.0 - equator_height) as f32;
    let expect_near = (5_000.0 - equator_height) as f32;
    let cases: Vec<(&str, ViewState, f32, f32)> = vec![
        (
            "NorthPoleClearInterval",
            overview_geodetic_view([0.0, 1.0, 0.0], 200_000.0),
            200_000.0,
            expect_north,
        ),
        (
            "EquatorClearInterval",
            overview_geodetic_view([0.0, 0.0, 1.0], 100_000.0),
            100_000.0,
            expect_equator,
        ),
        (
            "NearDemEquator",
            overview_geodetic_view([0.0, 0.0, 1.0], 5_000.0),
            5_000.0,
            expect_near,
        ),
        (
            "OffPlanetGrazing",
            radial_view([0.0, 1.0, 0.0], 200_000.0, true),
            200_000.0,
            -1.0,
        ),
    ];
    let mut smooth_witnesses = 0usize;
    let mut relief_witnesses = 0usize;
    for (label, view, smooth_altitude, etopo_relief) in cases {
        let grazing = etopo_relief < 0.0;
        let base = trace_primary_hit(
            &baseline, &device, &queue, &frame, &view, &buffers, &textures,
        );
        let cand = trace_primary_hit(
            &candidate, &device, &queue, &frame, &view, &buffers, &textures,
        );
        assert!(
            base.iter().chain(cand.iter()).all(|v| v.is_finite()),
            "{label}: nonfinite primary readback"
        );
        assert!(
            (base[3] - cand[3]).abs() <= POSITIVE_FIELD_AB_DEPTH_EPS,
            "{label}: baseline depth {} vs candidate {} (eps={POSITIVE_FIELD_AB_DEPTH_EPS})",
            base[3],
            cand[3]
        );
        if grazing {
            assert!(
                base[3] < 0.0 && cand[3] < 0.0,
                "{label}: outward grazing miss expected, base={} cand={}",
                base[3],
                cand[3]
            );
        } else {
            assert!(base[3] > 0.0 && cand[3] > 0.0, "{label}: expected hit");
            let near_smooth = (base[3] - smooth_altitude).abs() <= DISTANCE_TOLERANCE_M
                && (cand[3] - smooth_altitude).abs() <= DISTANCE_TOLERANCE_M;
            let near_etopo = (base[3] - etopo_relief).abs() <= DISTANCE_TOLERANCE_M
                && (cand[3] - etopo_relief).abs() <= DISTANCE_TOLERANCE_M;
            assert!(
                near_etopo,
                "{label}: GPU {}/{} must match ETOPO oracle {etopo_relief}m (smooth={smooth_altitude}m, tol {DISTANCE_TOLERANCE_M}m)",
                base[3],
                cand[3],
            );
            if near_smooth {
                smooth_witnesses += 1;
            }
            if near_etopo {
                relief_witnesses += 1;
            }
            if label == "NearDemEquator" {
                assert!(
                    !near_smooth,
                    "{label}: low-altitude witness must separate DEM from smooth sphere"
                );
            }
        }
        println!(
            "Positive field interval A/B {label}: baseDepth={} candDepth={} smooth={smooth_altitude} etopo={etopo_relief}",
            base[3],
            cand[3]
        );
    }
    assert!(
        relief_witnesses >= 1,
        "published overview packet must yield at least one ETOPO depth witness (had {relief_witnesses})"
    );
    assert!(
        smooth_witnesses + relief_witnesses >= 3,
        "hit arms must exercise interval oracles on the same embedded packet"
    );
    println!(
        "Global positive field interval A/B: source={} payload={} hN={north_height} hE={equator_height} tolM={DISTANCE_TOLERANCE_M} abEps={POSITIVE_FIELD_AB_DEPTH_EPS} smooth={smooth_witnesses} relief={relief_witnesses}; not FPS",
        packet.source_sha256(),
        packet.payload_sha256(),
    );
}
