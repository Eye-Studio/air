//! Opt-in production primary visibility QA, not game/physics or window acceptance.

use crate::gfx::{
    instance,
    pro_trace::ProTracePass,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    textures::SceneTextures,
    uniforms::{FrameState, ViewState},
};
use crate::math::{ball_camera_basis, Vec3};
use crate::scene::{ActiveScene, GameSceneKind};
use crate::settings::Settings;
use crate::world::{
    default_relief::load_default_relief,
    relief_packet::{RegionalFineReliefPacket, BASE_HEADER_FLOATS},
};
use std::sync::Arc;

// Fixed Earth dimensions are a QA fixture, not runtime body authority.
const RADIUS: f32 = 6_371_000.0;
const DISTANCE_TOLERANCE_M: f32 = 20.0;
const LOCAL_DEM_TOLERANCE_M: f32 = 2.0;

fn lat_lon_radial_view(lat_deg: f64, lon_deg: f64, altitude_m: f32) -> ViewState {
    let lat = lat_deg.to_radians();
    let lon = lon_deg.to_radians();
    let radial = [
        (lat.cos() * lon.sin()) as f32,
        lat.sin() as f32,
        (lat.cos() * lon.cos()) as f32,
    ];
    radial_view(radial, altitude_m, false)
}

fn env_f64(name: &str) -> Option<f64> {
    std::env::var(name)
        .ok()
        .and_then(|value| value.parse::<f64>().ok())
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

fn primary_hit_pixels(
    trace: &ProTracePass,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    frame: &FrameState,
    view: &ViewState,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    surface_shift: Option<[f64; 3]>,
) -> ([f32; 4], [f32; 4]) {
    let targets = trace.create_targets(device, 1, 1).unwrap();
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
    let mut encoder = device.create_command_encoder(&Default::default());
    if let Some(shift) = surface_shift {
        buffers
            .encode_surface_rebase(device, &mut encoder, shift)
            .expect("production camera-relative terrain rebase");
    }
    let captured = trace
        .capture_view(device, frame, view, buffers, textures)
        .unwrap();
    trace.encode(&mut encoder, &captured, &targets).unwrap();
    queue.submit([encoder.finish()]);
    let pixels: Vec<_> = targets
        .textures()
        .iter()
        .map(|texture| read_pixel(device, queue, texture))
        .collect();
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "primary trace validation"
    );
    assert!(
        pixels.iter().flatten().all(|v| v.is_finite()),
        "primary outputs must be finite: {pixels:?}"
    );
    (pixels[0], pixels[2])
}

fn primary_hit_distance(
    trace: &ProTracePass,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    frame: &FrameState,
    view: &ViewState,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    surface_shift: Option<[f64; 3]>,
) -> f32 {
    let (hit, _material) =
        primary_hit_pixels(trace, device, queue, frame, view, buffers, textures, surface_shift);
    assert!(
        hit[3].is_finite() && hit[3] > 0.0,
        "expected positive finite hit, got {hit:?}"
    );
    hit[3]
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

#[test]
#[ignore = "Planet overview-v1 + local DEM coexistence GPU QA; AIR_GPU_BACKEND=vulkan or dx12"]
fn native_planet_overview_local_dem_coexistence_gpu() {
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
    .expect("compiler policy");
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .expect("device");
    let authored = ActiveScene::new(GameSceneKind::Planet);
    assert_eq!(
        ShaderProfile::for_scene(&authored, 0),
        ShaderProfile::WorldDryRelief,
        "Route must reuse world-dry-relief, not a new profile"
    );
    let trace = pollster::block_on(ProTracePass::new_for_profile(
        &device,
        ShaderProfile::WorldDryRelief,
    ))
    .expect("WorldDryRelief trace");
    let dry = pollster::block_on(ProTracePass::new_for_profile(&device, ShaderProfile::WorldDry))
        .expect("WorldDry control trace");
    let textures = SceneTextures::minimal(&device, &queue);
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&authored, &Settings::default());
    frame.render_width = 1.0;
    frame.render_height = 1.0;
    frame.aperture = 0.0;
    frame.enable_aa = 0.0;
    frame.enable_atmosphere = 0.0;
    frame.cloud_layer = [0.0; 4];
    // Far equator ray compares the real embedded overview to the previous sphere path.
    let baseline = load_default_relief(authored.gravity_body_radius_f64()).expect("overview packet");
    let (width, height) = baseline.dimensions();
    let texel = |x, y| baseline.words()[BASE_HEADER_FLOATS + y * width + x];
    let equator_height = (texel(width / 2 - 1, height / 2 - 1)
        + texel(width / 2, height / 2 - 1)
        + texel(width / 2 - 1, height / 2)
        + texel(width / 2, height / 2)) * 0.25;
    let equator_view = radial_view([0.0, 0.0, 1.0], 100_000.0, false);
    assert_eq!(frame.gravity_body_radius, RADIUS);
    let mut near = SceneBuffers::new_with_global_relief(&device, baseline.clone()).expect("baseline");
    let mut control = SceneBuffers::new_with_water_capability(&device, false);
    let near_dist = primary_hit_distance(
        &trace,
        &device,
        &queue,
        &frame,
        &equator_view,
        &near,
        &textures,
        None,
    );
    let sphere_dist = primary_hit_distance(
        &dry,
        &device,
        &queue,
        &frame,
        &equator_view,
        &control,
        &textures,
        None,
    );
    assert!(
        equator_height.abs() > DISTANCE_TOLERANCE_M
            && (sphere_dist - near_dist - equator_height).abs() <= DISTANCE_TOLERANCE_M,
        "Overview must match baked far elevation: overview={near_dist}m sphere={sphere_dist}m expected height={equator_height}m"
    );

    // Local ray: DEM lattice only (no authored boxes); production encode_surface_rebase.
    let planet = match &authored {
        ActiveScene::Planet(p) => p,
        _ => unreachable!(),
    };
    let house = &planet.boxes[0];
    let center = planet.render_origin.add(Vec3::new(
        house.center[0] as f64, house.center[1] as f64, house.center[2] as f64,
    ));
    let up = Vec3::new(house.axis_y[0] as f64, house.axis_y[1] as f64, house.axis_y[2] as f64);
    let anchor = center.sub(up.scale(house.half[1] as f64));
    let eye_alt = 30.0;
    let lattice_clearance = planet
        .ground_clearance(anchor.sub(planet.render_origin))
        .expect("CPU terrain oracle")
        .0;
    let camera_pos = anchor.add(up.scale(eye_alt - lattice_clearance));
    let basis = ball_camera_basis(camera_pos, planet.body_center, 0.0, -90.0, 0.0);
    let surface_shift = authored.render_origin().sub(camera_pos);
    let terrain_packet = planet.terrain_packet().expect("shared Earth DEM");
    let rebase = [surface_shift.x, surface_shift.y, surface_shift.z];
    let local_view = ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: 1.0,
        resolution_height: 1.0,
        eye_offset_x: 0.0,
        cam_pos: [0.0; 3],
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: authored.body_center_at(camera_pos),
        camera_height: eye_alt as f32,
        render_origin: camera_pos.as_f32(),
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
    };
    let witness_local =
        |label: &str, pass: &ProTracePass, overview: &SceneBuffers| -> f32 {
            let (hit, material) = primary_hit_pixels(
                pass,
                &device,
                &queue,
                &frame,
                &local_view,
                overview,
                &textures,
                Some(rebase),
            );
            assert!(
                (hit[3] - eye_alt as f32).abs() <= LOCAL_DEM_TOLERANCE_M,
                "{label}: local DEM oracle {eye_alt}m, GPU={}",
                hit[3]
            );
            assert_eq!(
                material[2], 1.0,
                "{label}: local terrain uses the gravity-body hit flag"
            );
            assert!(
                material[3] < 0.0,
                "{label}: terrain identity, not authored box/sphere id {material:?}"
            );
            hit[3]
        };
    near.upload_terrain(&device, &queue, terrain_packet)
        .expect("local DEM upload");
    let local_baseline = witness_local("with overview", &trace, &near);
    control
        .upload_terrain(&device, &queue, terrain_packet)
        .expect("local DEM upload on control");
    let local_control = witness_local("local-only control", &dry, &control);
    assert!(
        (local_baseline - local_control).abs() <= LOCAL_DEM_TOLERANCE_M,
        "Overview must not move local DEM hit: {local_baseline}m vs {local_control}m"
    );
    println!(
        "Planet coexistence: far overview {near_dist}m vs sphere {sphere_dist}m; local {local_baseline}m vs {local_control}m"
    );
}

#[test]
#[ignore = "Regional relief source bind + primary depth witness; AIR_GPU_BACKEND=vulkan or dx12 plus coordinator transfer paths"]
fn native_regional_relief_source_gpu_witness() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn"))
        .is_test(true)
        .try_init();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let manifest_path = std::env::var_os("AIR_REGIONAL_RELIEF_MANIFEST")
        .expect("Set AIR_REGIONAL_RELIEF_MANIFEST to coordinator regional manifest.json");
    let payload_path = std::env::var_os("AIR_REGIONAL_RELIEF_PAYLOAD")
        .expect("Set AIR_REGIONAL_RELIEF_PAYLOAD to coordinator regional payload.bin");
    let manifest = std::fs::read(manifest_path).expect("read regional manifest");
    let payload = std::fs::read(payload_path).expect("read regional payload");
    let body_radius = env_f64("AIR_REGIONAL_RELIEF_BODY_RADIUS").unwrap_or(f64::from(RADIUS));
    let regional_packet = Arc::new(
        RegionalFineReliefPacket::decode(&manifest, &payload, body_radius)
            .expect("regional fine relief admission"),
    );
    let sample_lat = env_f64("AIR_REGIONAL_GPU_SAMPLE_LAT").unwrap_or(25.0);
    let sample_lon = env_f64("AIR_REGIONAL_GPU_SAMPLE_LON").unwrap_or(0.0);
    let sample_alt = std::env::var("AIR_REGIONAL_GPU_SAMPLE_ALT_M")
        .ok()
        .and_then(|value| value.parse::<f32>().ok())
        .unwrap_or(100_000.0);
    let setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .expect("compiler policy");
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .expect("device");
    let overview_trace = pollster::block_on(ProTracePass::new_for_profile(
        &device,
        ShaderProfile::WorldDryRelief,
    ))
    .expect("overview relief trace");
    let regional_trace = pollster::block_on(ProTracePass::new_for_profile(
        &device,
        ShaderProfile::WorldDryRegionalRelief,
    ))
    .expect("regional relief trace");
    let overview_packet = load_default_relief(body_radius).expect("shared overview packet");
    let overview_buffers =
        SceneBuffers::new_with_global_relief(&device, overview_packet).expect("overview buffer");
    let regional_buffers = SceneBuffers::new_with_regional_fine_relief(&device, regional_packet)
        .expect("regional buffer");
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
    let view = lat_lon_radial_view(sample_lat, sample_lon, sample_alt);
    let cross_overview = capture_error(
        &regional_trace,
        &device,
        &frame,
        &view,
        &overview_buffers,
        &textures,
    );
    assert!(
        cross_overview.contains("Incompatible relief source"),
        "{cross_overview}"
    );
    let cross_regional = capture_error(
        &overview_trace,
        &device,
        &frame,
        &view,
        &regional_buffers,
        &textures,
    );
    assert!(
        cross_regional.contains("Incompatible relief source"),
        "{cross_regional}"
    );
    let overview_dist = primary_hit_distance(
        &overview_trace,
        &device,
        &queue,
        &frame,
        &view,
        &overview_buffers,
        &textures,
        None,
    );
    let regional_dist = primary_hit_distance(
        &regional_trace,
        &device,
        &queue,
        &frame,
        &view,
        &regional_buffers,
        &textures,
        None,
    );
    assert!(
        (overview_dist - regional_dist).abs() > DISTANCE_TOLERANCE_M,
        "Coordinator fixture must differ at ({sample_lat},{sample_lon}) alt={sample_alt}m: overview={overview_dist}m regional={regional_dist}m"
    );
    println!(
        "Regional witness ({sample_lat},{sample_lon}) alt={sample_alt}m: overview depth {overview_dist}m, regional depth {regional_dist}m"
    );
}

fn load_regional_fixture(
    manifest_var: &str,
    payload_var: &str,
    body_radius: f64,
) -> Arc<RegionalFineReliefPacket> {
    let manifest_path = std::env::var_os(manifest_var)
        .unwrap_or_else(|| panic!("Set {manifest_var} to coordinator regional manifest.json"));
    let payload_path = std::env::var_os(payload_var)
        .unwrap_or_else(|| panic!("Set {payload_var} to coordinator regional payload.bin"));
    let manifest = std::fs::read(manifest_path).expect("read regional manifest");
    let payload = std::fs::read(payload_path).expect("read regional payload");
    Arc::new(
        RegionalFineReliefPacket::decode(&manifest, &payload, body_radius)
            .expect("regional fine relief admission"),
    )
}

#[test]
#[ignore = "Live regional-v1 ProTrace A/B swap, retained snapshots, duplicate SHA; AIR_GPU_BACKEND=vulkan or dx12 plus coordinator ETOPO fixture pair A and B"]
fn native_regional_live_protrace_ab_swap_witness() {
    use super::global_relief_gpu_tests::read_buffer;

    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn"))
        .is_test(true)
        .try_init();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let body_radius = env_f64("AIR_REGIONAL_RELIEF_BODY_RADIUS").unwrap_or(f64::from(RADIUS));
    let packet_a = load_regional_fixture(
        "AIR_REGIONAL_RELIEF_MANIFEST_A",
        "AIR_REGIONAL_RELIEF_PAYLOAD_A",
        body_radius,
    );
    let packet_b = load_regional_fixture(
        "AIR_REGIONAL_RELIEF_MANIFEST_B",
        "AIR_REGIONAL_RELIEF_PAYLOAD_B",
        body_radius,
    );
    assert_ne!(
        packet_a.payload_sha256(),
        packet_b.payload_sha256(),
        "Coordinator fixture pair A/B must differ"
    );
    let sample_lat = env_f64("AIR_REGIONAL_GPU_SAMPLE_LAT").unwrap_or(25.0);
    let sample_lon = env_f64("AIR_REGIONAL_GPU_SAMPLE_LON").unwrap_or(0.0);
    let sample_alt = std::env::var("AIR_REGIONAL_GPU_SAMPLE_ALT_M")
        .ok()
        .and_then(|value| value.parse::<f32>().ok())
        .unwrap_or(100_000.0);
    let setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .expect("compiler policy");
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .expect("device");
    let trace = pollster::block_on(ProTracePass::new_for_profile(
        &device,
        ShaderProfile::WorldDryRegionalRelief,
    ))
    .expect("regional relief trace");
    let mut buffers =
        SceneBuffers::new_with_regional_fine_relief(&device, Arc::clone(&packet_a))
            .expect("regional buffer A");
    let in_flight = buffers
        .global_relief_snapshot()
        .expect("published regional snapshot");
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
    let view = lat_lon_radial_view(sample_lat, sample_lon, sample_alt);
    let dist_a = primary_hit_distance(
        &trace,
        &device,
        &queue,
        &frame,
        &view,
        &buffers,
        &textures,
        None,
    );
    let bytes_a = read_buffer(&device, &queue, &in_flight.buffer);
    let captured_a = trace.capture_view(&device, &frame, &view, &buffers, &textures)
        .expect("capture packet A before publication");
    let overview_packet = load_default_relief(body_radius).expect("shared overview packet");
    let overview_buffers =
        SceneBuffers::new_with_global_relief(&device, overview_packet).expect("overview buffer");
    let wrong_scope = overview_buffers.prepare_regional_v1_live_replacement(
        &device,
        Arc::clone(&packet_b),
    );
    assert!(
        wrong_scope.is_err(),
        "overview bank must reject regional live replacement"
    );
    let pre_publish = buffers.global_relief_snapshot().unwrap();
    let prepared_dup = buffers
        .prepare_regional_v1_live_replacement(&device, Arc::clone(&packet_a))
        .expect("duplicate SHA prepare");
    let published_dup = buffers
        .publish_prepared_global_relief(prepared_dup)
        .expect("duplicate SHA publish");
    assert_eq!(
        published_dup.buffer, pre_publish.buffer,
        "equal SHA must reuse immutable GPU buffer"
    );
    assert_eq!(
        published_dup.generation,
        pre_publish.generation + 1,
        "duplicate SHA still advances generation"
    );
    assert_eq!(
        primary_hit_distance(
            &trace,
            &device,
            &queue,
            &frame,
            &view,
            &buffers,
            &textures,
            None,
        ),
        dist_a,
        "duplicate SHA must not change primary depth"
    );
    buffers
        .replace_regional_v1_packet(&device, Arc::clone(&packet_b))
        .expect("publish regional packet B");
    let dist_b = primary_hit_distance(
        &trace,
        &device,
        &queue,
        &frame,
        &view,
        &buffers,
        &textures,
        None,
    );
    assert!(
        (dist_a - dist_b).abs() > DISTANCE_TOLERANCE_M,
        "Fixture A vs B must change primary depth at ({sample_lat},{sample_lon}): {dist_a}m vs {dist_b}m"
    );
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let targets_a = trace.create_targets(&device, 1, 1).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    trace.encode(&mut encoder, &captured_a, &targets_a).unwrap();
    queue.submit([encoder.finish()]);
    let dist_in_flight = read_pixel(&device, &queue, &targets_a.textures()[0])[3];
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    assert!(
        (dist_in_flight - dist_a).abs() <= DISTANCE_TOLERANCE_M,
        "Retained in-flight snapshot must stay on packet A: {dist_in_flight}m vs {dist_a}m"
    );
    assert_eq!(
        read_buffer(&device, &queue, &in_flight.buffer),
        bytes_a,
        "Retained GPU buffer bytes must remain immutable after publication"
    );
    println!(
        "Regional live swap ({sample_lat},{sample_lon}) alt={sample_alt}m: A={dist_a}m B={dist_b}m in-flight={dist_in_flight}m"
    );
}
