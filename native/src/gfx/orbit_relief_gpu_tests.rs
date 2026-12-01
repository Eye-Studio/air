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

/// Frozen ETOPO overview-v1 low-sun witness (Himalaya foothills → ridge); mirrors
/// `tests/global-positive-field-interval.test.mjs` and is not runtime config.
mod low_sun_himalaya_witness {
    pub const RECEIVER_LAT: f64 = 27.5;
    pub const RECEIVER_LON: f64 = 86.3;
    pub const SUN_TARGET_LAT: f64 = 27.51;
    pub const SUN_TARGET_LON: f64 = 86.8;
    pub const SUN_TARGET_HEIGHT_M: f64 = 4_000.0;
    pub const SURFACE_BIAS_M: f32 = 25.0;
    pub const SUN_RAY_BIAS_M: f32 = 2.0;
    pub const MIN_MARCH_M: f32 = 15.0;
    pub const MARCH_STEP_M: f32 = 80.0;
    pub const MAX_MARCH_M: f32 = 60_000.0;
    pub const RELIEF_SURFACE_TOL_M: f32 = 1.0;
}

fn unit_from_lat_lon(lat: f64, lon: f64) -> [f32; 3] {
    let la = lat.to_radians();
    let lo = lon.to_radians();
    [
        (la.cos() * lo.sin()) as f32,
        la.sin() as f32,
        (la.cos() * lo.cos()) as f32,
    ]
}

fn pos_from_geodetic(lat: f64, lon: f64, height_m: f64, radius: f32) -> [f32; 3] {
    let unit = unit_from_lat_lon(lat, lon);
    let scale = radius + height_m as f32;
    unit.map(|v| v * scale)
}

fn normalize3(v: [f32; 3]) -> [f32; 3] {
    let len = (f64::from(v[0]).powi(2) + f64::from(v[1]).powi(2) + f64::from(v[2]).powi(2))
        .sqrt()
        .max(1e-12);
    v.map(|c| c / len as f32)
}

fn sub3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale3(a: [f32; 3], s: f32) -> [f32; 3] {
    a.map(|v| v * s)
}

fn cross3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// Radial altitude above the QA sphere from the actual ray origin (`uCameraHeight` contract).
fn radial_altitude_m(cam_pos: [f32; 3]) -> f32 {
    let r = (f64::from(cam_pos[0]).powi(2)
        + f64::from(cam_pos[1]).powi(2)
        + f64::from(cam_pos[2]).powi(2))
    .sqrt();
    (r - f64::from(RADIUS)).max(0.0) as f32
}

/// Camera basis with forward along `forward` and up near the local geodetic normal.
fn relief_ray_view(world_ray_origin: [f32; 3], forward: [f32; 3], geodetic_up: [f32; 3]) -> ViewState {
    let forward = normalize3(forward);
    let geodetic_up = normalize3(geodetic_up);
    let mut right = cross3(geodetic_up, forward);
    let mut right_len = (f64::from(right[0]).powi(2)
        + f64::from(right[1]).powi(2)
        + f64::from(right[2]).powi(2))
    .sqrt();
    if right_len < 1e-6 {
        let reference = if f64::from(forward[1]).abs() < 0.9 {
            [0.0, 1.0, 0.0]
        } else {
            [1.0, 0.0, 0.0]
        };
        right = cross3(reference, forward);
        right_len = (f64::from(right[0]).powi(2)
            + f64::from(right[1]).powi(2)
            + f64::from(right[2]).powi(2))
        .sqrt();
    }
    right = right.map(|v| v / right_len.max(1e-12) as f32);
    let up = normalize3(cross3(forward, right));
    let camera_height = radial_altitude_m(world_ray_origin);
    ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: 1.0,
        resolution_height: 1.0,
        eye_offset_x: 0.0,
        cam_pos: world_ray_origin,
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0; 3],
        camera_height,
        render_origin: [0.0; 3],
        cam_forward: Some(forward),
        cam_right: Some(right),
        cam_up: Some(up),
    }
}

fn smooth_ray_occluded_cpu(
    ro: [f32; 3],
    rd: [f32; 3],
    max_march_m: f32,
    step_m: f32,
    min_march_m: f32,
) -> bool {
    let mut t = min_march_m;
    while t < max_march_m {
        let p = add3(ro, scale3(rd, t));
        let r = (f64::from(p[0]).powi(2) + f64::from(p[1]).powi(2) + f64::from(p[2]).powi(2))
            .sqrt() as f32;
        if r < RADIUS {
            return true;
        }
        t += step_m;
    }
    false
}

/// Mirrors `reliefRayFirstHitM` in global-positive-field-interval.test.mjs; `None` = miss.
fn relief_ray_first_hit_m(
    ro: [f32; 3],
    rd: [f32; 3],
    packet: &crate::world::relief_packet::GlobalReliefPacket,
    max_march_m: f32,
    step_m: f32,
    min_march_m: f32,
    tol_m: f32,
) -> Option<f32> {
    let mut t = min_march_m;
    while t < max_march_m {
        let [x, y, z] = std::array::from_fn(|i| f64::from(ro[i]) + f64::from(rd[i]) * f64::from(t));
        let r = x.hypot(y).hypot(z);
        let lat = (y / r).clamp(-1.0, 1.0).asin().to_degrees();
        let lon = x.atan2(z).to_degrees();
        let h = relief_sample_height_m(packet, lat, lon);
        if r - f64::from(RADIUS) < f64::from(h) - f64::from(tol_m) {
            return Some(t);
        }
        t += step_m;
    }
    None
}

/// Mirrors `solarRayOccluded` in global-positive-field-interval.test.mjs.
fn relief_ray_occluded_cpu(
    ro: [f32; 3],
    rd: [f32; 3],
    packet: &crate::world::relief_packet::GlobalReliefPacket,
    max_march_m: f32,
    step_m: f32,
    min_march_m: f32,
    tol_m: f32,
) -> bool {
    relief_ray_first_hit_m(ro, rd, packet, max_march_m, step_m, min_march_m, tol_m).is_some()
}

fn etopo_low_sun_shadow_rays(
    sample_height_m: f32,
) -> ([f32; 3], [f32; 3], [f32; 3]) {
    use low_sun_himalaya_witness as cfg;
    let surface = pos_from_geodetic(
        cfg::RECEIVER_LAT,
        cfg::RECEIVER_LON,
        f64::from(sample_height_m),
        RADIUS,
    );
    let up = unit_from_lat_lon(cfg::RECEIVER_LAT, cfg::RECEIVER_LON);
    let sun_target = pos_from_geodetic(
        cfg::SUN_TARGET_LAT,
        cfg::SUN_TARGET_LON,
        cfg::SUN_TARGET_HEIGHT_M,
        RADIUS,
    );
    let sun_dir = normalize3(sub3(sun_target, surface));
    let shadow_ro = add3(
        add3(surface, scale3(up, cfg::SURFACE_BIAS_M)),
        scale3(sun_dir, cfg::SUN_RAY_BIAS_M),
    );
    // Mirror Node `f32` uniform store path for GPU-matched witness origins.
    let f32_pose = |v: [f32; 3]| v.map(f32::from);
    (
        f32_pose(shadow_ro),
        f32_pose(sun_dir),
        f32_pose(up),
    )
}

pub(super) fn overview_cell_trace_source(mut source: String) -> String {
    let start = source.find("fn globalReliefTraceSample(").expect("overview sample start");
    let end = start + source[start..].find("\n}").expect("overview sample end") + 2;
    source.replace_range(start..end, include_str!("overview_relief_cell_qa.wgsl"));
    source
}

/// Matches overview-v1 `globalReliefCoarseHeight` / `decodeGlobalRelief.sampleHeight`.
pub(super) fn relief_sample_height_m(packet: &crate::world::relief_packet::GlobalReliefPacket, lat: f64, lon: f64) -> f32 {
    let words = packet.words();
    let width = words[2] as usize;
    let height = words[3] as usize;
    let w = f64::from(words[2]);
    let h = f64::from(words[3]);
    let north_pole = f64::from(words[7]);
    let south_pole = f64::from(words[8]);
    let mut lon_n = lon + 180.0;
    lon_n -= 360.0 * lon_n.floor();
    if lon_n < 0.0 {
        lon_n += 360.0;
    }
    let x = lon_n / 360.0 * w - 0.5;
    let raw_y = (90.0 - lat) / 180.0 * h - 0.5;
    let y = raw_y.clamp(0.0, h - 1.0);
    let ix = x.floor() as i32;
    let iy = y.floor() as i32;
    let fx = x - f64::from(ix);
    let fy = y - f64::from(iy);
    let wrap_x = |cx: i32| -> usize { (cx as isize).rem_euclid(width as isize) as usize };
    let texel = |cx: i32, cy: i32| -> f32 {
        let yy = cy.clamp(0, height as i32 - 1) as usize;
        words[BASE_HEADER_FLOATS + yy * width + wrap_x(cx)]
    };
    if raw_y < 0.0 {
        let row0 = f64::from(texel(ix, 0)) * (1.0 - fx) + f64::from(texel(ix + 1, 0)) * fx;
        return (north_pole + (row0 - north_pole) * (raw_y + 0.5) * 2.0) as f32;
    }
    if raw_y > h - 1.0 {
        let row_s = f64::from(texel(ix, height as i32 - 1)) * (1.0 - fx)
            + f64::from(texel(ix + 1, height as i32 - 1)) * fx;
        return (south_pole + (row_s - south_pole) * (h - 0.5 - raw_y) * 2.0) as f32;
    }
    let row_a = f64::from(texel(ix, iy)) * (1.0 - fx) + f64::from(texel(ix + 1, iy)) * fx;
    let row_b = f64::from(texel(ix, iy + 1)) * (1.0 - fx) + f64::from(texel(ix + 1, iy + 1)) * fx;
    (row_a * (1.0 - fy) + row_b * fy) as f32
}

/// GPU witness along frozen Himalaya solar rays using the shared overview-v1
/// `intersectGlobalReliefDistance` path from the QA trace pair (same distance root
/// embedded in `direct-solar-visibility.wgsl`). `shadeSolarVisibility` still calls
/// `directionalShadow`, which does not march ETOPO for gravity-body receivers.
#[test]
#[ignore = "Opt-in low-sun Himalaya relief ray Vulkan witness; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_LOW_SUN_GPU=1; shared QA trace pair; not shadeSolarVisibility scalar or FPS"]
fn native_global_positive_field_interval_low_sun_gpu() {
    match std::env::var("AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_LOW_SUN_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!(
            "Set AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_LOW_SUN_GPU=1 for low-sun GPU witness"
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
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("low-sun witness adapter");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    println!("Low-sun global positive field interval adapter: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .expect("low-sun witness device");
    let diagnostic_budget = std::env::var("AIR_LOW_SUN_DIAG_MARCH_STEPS").ok().map(|value| {
        let steps: u32 = value.parse().expect("diagnostic march steps must be an integer");
        assert!((1..=4096).contains(&steps), "diagnostic march steps out of range");
        println!("Low-sun QA diagnostic march budget: {steps}");
        steps
    });
    let trace_source = |source: &str| {
        if let Some(steps) = diagnostic_budget {
            const BUDGET: &str = "const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;";
            assert_eq!(source.matches(BUDGET).count(), 1);
            source.replace(BUDGET, &format!("const GLOBAL_RELIEF_MAX_STEPS: i32 = {steps};"))
        } else {
            source.to_owned()
        }
    };
    let baseline = pollster::block_on(super::pro_trace::ProTracePass::new_for_qa_trace_wgsl(
        &device,
        &trace_source(include_str!("../../shaders/generated/qa/global-positive-field-interval-baseline.wgsl")),
    ))
    .expect("low-sun baseline trace");
    let mut candidate_source = trace_source(include_str!("../../shaders/generated/qa/global-positive-field-interval-candidate.wgsl"));
    let cell_diagnostic = std::env::var("AIR_LOW_SUN_DIAG_OVERVIEW_CELL").as_deref() == Ok("1");
    if cell_diagnostic {
        assert!(diagnostic_budget.is_none(), "test the cell bound at the default march budget");
        candidate_source = overview_cell_trace_source(candidate_source);
    }
    let candidate = pollster::block_on(super::pro_trace::ProTracePass::new_for_qa_trace_wgsl(
        &device,
        &candidate_source,
    ))
    .expect("low-sun candidate trace");
    let packet = load_default_relief(f64::from(RADIUS)).expect("embedded ETOPO overview packet");
    assert_eq!(packet.words()[0], 1.0, "witness requires overview-v1 embedded ETOPO");
    assert!(
        packet.words()[5] - packet.words()[4] > 500.0,
        "ETOPO envelope must admit mountain-scale blockers"
    );
    let sample_height = relief_sample_height_m(
        &packet,
        low_sun_himalaya_witness::RECEIVER_LAT,
        low_sun_himalaya_witness::RECEIVER_LON,
    );
    let (shadow_ro, sun_dir, zenith_dir) = etopo_low_sun_shadow_rays(sample_height);
    use low_sun_himalaya_witness as cfg;
    let march = (
        cfg::MAX_MARCH_M,
        cfg::MARCH_STEP_M,
        cfg::MIN_MARCH_M,
        cfg::RELIEF_SURFACE_TOL_M,
    );
    assert!(
        !smooth_ray_occluded_cpu(shadow_ro, sun_dir, march.0, march.1, march.2),
        "CPU smooth-clear: low-sun solar ray must stay unobstructed on smooth sphere at sampleHeight={sample_height}"
    );
    assert!(
        relief_ray_occluded_cpu(shadow_ro, sun_dir, &packet, march.0, march.1, march.2, march.3),
        "CPU terrain blocker: low-sun solar ray must intersect ETOPO relief at sampleHeight={sample_height}"
    );
    assert!(
        !relief_ray_occluded_cpu(shadow_ro, zenith_dir, &packet, march.0, march.1, march.2, march.3),
        "CPU zenith clear: zenith must stay unobstructed after sampler alignment (sampleHeight={sample_height})"
    );
    let cpu_blocker_first_m = relief_ray_first_hit_m(
        shadow_ro,
        sun_dir,
        &packet,
        march.0,
        march.1,
        march.2,
        0.0,
    )
    .expect("CPU relief blocker first-hit oracle");
    let witness_altitude_m = radial_altitude_m(shadow_ro);
    let march_oracle_tol_m = march.1 + march.3 + DISTANCE_TOLERANCE_M;
    println!(
        "Low-sun CPU oracle: sampleHeight={sample_height} witnessAltitude={witness_altitude_m} smoothClear=true reliefBlocked=true zenithClear=true cpuBlockerFirstM={cpu_blocker_first_m} marchOracleTolM={march_oracle_tol_m}"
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
    let mut relief_buffers = SceneBuffers::new_with_water_capability(&device, false);
    relief_buffers.apply_global_relief_publication(publication.snapshot);
    assert!(relief_buffers.global_relief_enabled());
    let mut smooth_tx =
        NativeReliefGenerationTransaction::new(&device, f64::from(RADIUS)).unwrap();
    smooth_tx
        .stage(
            &device,
            ReliefGenerationRequest {
                generation: 2,
                scene: GameSceneKind::Planet,
                body_radius: f64::from(RADIUS),
                scene_activation,
                packet: Some(packet.clone()),
            },
        )
        .unwrap();
    let mut smooth_buffers = SceneBuffers::new_with_water_capability(&device, false);
    smooth_buffers.apply_global_relief_publication(smooth_tx.snapshot());
    assert!(
        !smooth_buffers.global_relief_enabled(),
        "smooth reference must not publish ETOPO before frame boundary"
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
    let up = unit_from_lat_lon(
        low_sun_himalaya_witness::RECEIVER_LAT,
        low_sun_himalaya_witness::RECEIVER_LON,
    );
    let cases: Vec<(&str, ViewState, &SceneBuffers, bool, bool)> = vec![
        (
            "LowSunReliefBlocked",
            relief_ray_view(shadow_ro, sun_dir, up),
            &relief_buffers,
            true,
            false,
        ),
        (
            "LowSunSmoothClear",
            relief_ray_view(shadow_ro, sun_dir, up),
            &smooth_buffers,
            false,
            false,
        ),
        (
            "ZenithControl",
            relief_ray_view(shadow_ro, zenith_dir, up),
            &relief_buffers,
            false,
            true,
        ),
    ];
    for (label, view, buffers, expect_relief_hit, expect_clear) in cases {
        assert_eq!(
            view.camera_height, witness_altitude_m,
            "{label}: camera_height must match radial altitude at shadow_ro"
        );
        let base = trace_primary_hit(
            &baseline, &device, &queue, &frame, &view, buffers, &textures,
        );
        let cand = trace_primary_hit(
            &candidate, &device, &queue, &frame, &view, buffers, &textures,
        );
        assert!(
            base.iter().chain(cand.iter()).all(|v| v.is_finite()),
            "{label}: nonfinite primary readback"
        );
        println!(
            "Low-sun interval witness {label}: baseDepth={:.6}m candDepth={:.6}m pairDelta={:.6}m reliefHit={expect_relief_hit} clear={expect_clear}",
            base[3],
            cand[3],
            (base[3] - cand[3]).abs()
        );
        assert!(
            (cell_diagnostic && expect_relief_hit && base[3] < 0.0)
                || (base[3] - cand[3]).abs() <= POSITIVE_FIELD_AB_DEPTH_EPS,
            "{label}: interval depth baseline {} vs candidate {} (eps={POSITIVE_FIELD_AB_DEPTH_EPS})",
            base[3],
            cand[3]
        );
        if expect_relief_hit {
            assert!((cell_diagnostic || base[3] > 0.0) && cand[3] > 0.0, "{label}: ETOPO must block solar ray");
            assert!(
                (cell_diagnostic || (base[3] - cpu_blocker_first_m).abs() <= march_oracle_tol_m)
                    && (cand[3] - cpu_blocker_first_m).abs() <= march_oracle_tol_m,
                "{label}: GPU depth base={base_d} cand={cand_d} vs CPU first-hit {cpu_blocker_first_m} (tol={march_oracle_tol_m})",
                base_d = base[3],
                cand_d = cand[3],
            );
        }
        if expect_clear {
            assert!(
                base[3] < 0.0 && cand[3] < 0.0,
                "{label}: zenith must miss ETOPO on both interval arms (base={} cand={})",
                base[3],
                cand[3]
            );
        }
        if !expect_relief_hit && !expect_clear {
            assert!(
                base[3] < 0.0 && cand[3] < 0.0,
                "{label}: smooth sphere reference must not block outward solar ray (base={} cand={})",
                base[3],
                cand[3]
            );
        }
    }
    println!(
        "Low-sun Himalaya GPU: source={} payload={} sampleHeight={sample_height} witnessAltitude={witness_altitude_m} abEps={POSITIVE_FIELD_AB_DEPTH_EPS} cpuOracleFirstM={cpu_blocker_first_m}; shared intersectGlobalReliefDistance via QA trace; not FPS",
        packet.source_sha256(),
        packet.payload_sha256(),
    );
}
