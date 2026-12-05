//! Native indexed BMNG publication: CPU path always; GPU HDR witness opt-in.
//!
//! Ignored ETOPO WorldCover GPU A/B (`native_publication_worldcover_etopo_z12_primary_witness`):
//! ```text
//! set AIR_GPU_BACKEND=vulkan
//! set AIR_NATIVE_BMNG_DATA_ROOT=<absolute indexed BMNG pack>
//! set AIR_QA_ETOPO60_ROOT=<absolute tiles-60s>
//! set AIR_NATIVE_WORLDCOVER_DATA_ROOT=<absolute annual-v3 cook root>
//! cargo test -p gl-native native_publication_worldcover_etopo_z12_primary_witness ^
//!   --manifest-path native/Cargo.toml --features native-jolt -- --ignored --nocapture
//! ```

use crate::constants::BODY_RADIUS;
use crate::gfx::{
    indexed_bmng_imagery_residency_host::IndexedBmngImageryResidencyHost,
    initialization::{native_bmng_data_root, native_packaged_imagery_root},
    pro_frame::{FrameOptions, ProFrameGraph},
    pro_resources,
    pro_transport::ProTransportPass,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    shader_progress::ShaderProgress,
    textures::SceneTextures,
    uniforms::{FrameState, OrbitalCoordinates, ViewState},
};
use crate::math::{ball_camera_basis, surface_frame, CameraBasis, Vec3};
use crate::scene::pack_scene_gpu;
use crate::world::earth_spawn_imagery::SPAWN_TERRAIN_TILE;
use crate::world::indexed_bmng_imagery::{
    admit_indexed_bmng_z7_window_atlas, imagery_window_at_z7, indexed_bmng_pack_root_rel,
    indexed_bmng_window_at,
};
const WIDTH: u32 = 17;
const HEIGHT: u32 = 13;

const WITNESS_WIDTH: u32 = 1280;
const WITNESS_HEIGHT: u32 = 800;
const WITNESS_SITE_LAT: f64 = 46.5;
const WITNESS_SITE_LON: f64 = 9.5;
/// DEM clearance at the witness camera; drives WorldCover z12 admission (not reference-sphere altitude).
const WITNESS_AGL_M: f64 = 500.0;
const WITNESS_Z12_SOURCE_ZOOM: u32 = 12;
const WITNESS_Z12_TILE_KEY: &str = "imagery/12/4312/989";
const WITNESS_MISS_PATCH: i32 = 2;

#[derive(Clone, Debug)]
struct PrimaryCenterCapture {
    hdr: [f32; 4],
    hit0: [f32; 4],
    /// gbufHit1.rgb = albedo; `.w` = reflectivity (not used for imagery A/B).
    albedo: [f32; 4],
    /// gbufHit2.z = `packHitFlags` (gbufHit2 is roughness, emission, flags, sphereId).
    packed_hit_flags: f32,
    /// Bounded hit0/gbufHit1 samples around center when center misses (never sky-substituted).
    miss_patch: Vec<(i32, i32, [f32; 4], [f32; 3])>,
}

fn log_bmng_hdr_phase_host_wall(label: &str, started: std::time::Instant) {
    let host_wall_ms = started.elapsed().as_secs_f64() * 1000.0;
    let ts_unix_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(f64::NAN);
    println!(
        "BMNG HDR phase={label} host_wall_ms={host_wall_ms:.3} ts_unix_ms={ts_unix_ms:.3}"
    );
}

fn test_imagery_hosts() -> (std::path::PathBuf, std::path::PathBuf, IndexedBmngImageryResidencyHost) {
    let bmng_root = native_bmng_data_root();
    let packaged_root = native_packaged_imagery_root();
    let host = IndexedBmngImageryResidencyHost::from_roots(&bmng_root, &packaged_root);
    (bmng_root, packaged_root, host)
}

#[test]
fn native_publication_path_updates_terrain_tile_and_layer0_cpu() {
    let (bmng_root, _packaged, mut host) = test_imagery_hosts();
    let overview = host
        .residency()
        .overview_atlas()
        .expect("packaged spawn overview quartet");
    let overview_tile = host
        .residency()
        .overview_terrain_tile()
        .expect("overview terrain_tile ABI");
    assert_eq!(overview_tile, SPAWN_TERRAIN_TILE);
    let overview_witness = overview.rgba.pixels[0..4].to_vec();

    let east_anchor = imagery_window_at_z7(23.0, 1.6).expect("east of packaged overview lon edge");
    assert_eq!((east_anchor.x0, east_anchor.y0), (128, 47));
    let atlas = match admit_indexed_bmng_z7_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        east_anchor.x0,
        east_anchor.y0,
    ) {
        Ok(atlas) => atlas,
        Err(error) => {
            if std::env::var("AIR_NATIVE_BMNG_DATA_ROOT").is_ok() {
                panic!("indexed BMNG required at explicit data root: {error}");
            }
            eprintln!("skip: indexed BMNG pyramid not installed at {bmng_root:?}: {error}");
            return;
        }
    };

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter for CPU publication upload");
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let textures = host.bootstrap_textures(&device, &queue);
    let mut frame = FrameState::default();
    frame.apply_planet_scene();
    frame.gravity_body_radius = BODY_RADIUS as f32;

    let pub_ = host.publish_cpu_atlas(
        &queue,
        &textures,
        &mut frame,
        &atlas.rgba,
        atlas.terrain_tile,
        &atlas.window_key,
    );
    assert_eq!(pub_.terrain_tile, atlas.terrain_tile);
    assert_eq!(pub_.window_key, atlas.window_key);
    assert_ne!(pub_.terrain_tile, overview_tile);
    assert_ne!(pub_.window_key, "imagery-window/7/127/47");

    host.restore_overview_gpu(&queue, &textures, &mut frame);
    let (restored_rgba, restored_tile) = host
        .residency()
        .current_layer0_upload()
        .expect("overview layer0 after restore");
    assert_eq!(restored_tile, overview_tile);
    assert_eq!(frame.terrain_tile, restored_tile);
    assert_eq!(
        &restored_rgba.pixels[0..4],
        overview_witness.as_slice(),
        "restore must republish packaged overview texels"
    );

    host.rebind_after_texture_swap(&queue, &textures, &mut frame);
    assert_eq!(frame.terrain_tile, overview_tile);
}

#[test]
#[ignore = "Requires AIR_NATIVE_BMNG_DATA_ROOT with installed pyramid and AIR_GPU_BACKEND=vulkan or dx12"]
fn native_publication_changes_hdr_primary_center() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    std::env::var("AIR_NATIVE_BMNG_DATA_ROOT")
        .expect("explicit BMNG data root required for HDR witness");
    let (bmng_root, _packaged, mut host) = test_imagery_hosts();
    let overview_tile = host
        .residency()
        .overview_terrain_tile()
        .expect("packaged overview while BMNG is external");
    let anchor = imagery_window_at_z7(23.0, 1.6).expect("east anchor past overview lon 1.40625");
    assert_eq!((anchor.x0, anchor.y0), (128, 47));
    let phase_real_bmng_loading = std::time::Instant::now();
    let atlas = admit_indexed_bmng_z7_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        anchor.x0,
        anchor.y0,
    )
    .expect("installed BMNG at explicit data root");
    log_bmng_hdr_phase_host_wall("real_bmng_loading", phase_real_bmng_loading);

    let phase_adapter_device = std::time::Instant::now();
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("GPU adapter");
    let adapter_info = adapter.get_info();
    println!(
        "BMNG HDR adapter: {:?} backend={:?}",
        adapter_info,
        adapter_info.backend
    );
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: ProTransportPass::required_features(),
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    log_bmng_hdr_phase_host_wall("adapter_device", phase_adapter_device);

    let phase_bootstrap = std::time::Instant::now();
    let textures = host.bootstrap_textures(&device, &queue);
    log_bmng_hdr_phase_host_wall("bootstrap", phase_bootstrap);

    let progress = ShaderProgress::default();
    let phase_pro_frame_graph_new = std::time::Instant::now();
    let graph =
        pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::WorldDry, &progress)).unwrap();
    log_bmng_hdr_phase_host_wall("pro_frame_graph_new", phase_pro_frame_graph_new);
    for row in progress.rows() {
        if row.state == "ready" {
            if let Some(host_wall_ms) = row.milliseconds {
                let ts_unix_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs_f64() * 1000.0)
                    .unwrap_or(f64::NAN);
                println!(
                    "BMNG HDR shader_pipeline id={} state={} host_wall_ms={host_wall_ms:.3} ts_unix_ms={ts_unix_ms:.3}",
                    row.id, row.state
                );
            }
        }
    }
    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.upload(&queue, &pack_scene_gpu(&[], &[], &[]));
    let scene = pro_resources::image(
        &device,
        "bmng-imagery-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "bmng-imagery-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();

    let body_center = Vec3::new(1e12, -1e12, 1e12);
    let (_origin, up, east, _north) = surface_frame(body_center, BODY_RADIUS, 23.0, 1.6);
    let eye = body_center
        .add(up.scale(BODY_RADIUS + 2500.0))
        .add(east.scale(4_000.0));
    let basis = ball_camera_basis(eye, body_center, 0.0, -90.0, 0.0);
    let mut frame = FrameState::default();
    frame.apply_planet_scene();
    frame.gravity_body_radius = BODY_RADIUS as f32;
    if let Some(tile) = host.residency().published_terrain_tile() {
        frame.terrain_tile = tile;
    }
    frame.render_width = WIDTH as f32;
    frame.render_height = HEIGHT as f32;
    frame.fov = 75.0;

    let view = ViewState {
        orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
            eye.sub(body_center),
            BODY_RADIUS,
        )),
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: WIDTH as f32,
        resolution_height: HEIGHT as f32,
        eye_offset_x: 0.0,
        cam_pos: [0.0; 3],
        cam_yaw: 0.0,
        cam_pitch: -90.0,
        cam_roll: 0.0,
        body_center: body_center.sub(eye).as_f32(),
        camera_height: 2500.0,
        render_origin: eye.as_f32(),
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
    };

    let phase_initial_render_readback = std::time::Instant::now();
    let before_overview = render_center(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &frame,
        &view,
    );
    log_bmng_hdr_phase_host_wall("initial_render_readback", phase_initial_render_readback);
    assert_eq!(frame.terrain_tile, overview_tile);

    let phase_atlas_publish = std::time::Instant::now();
    host.publish_cpu_atlas(
        &queue,
        &textures,
        &mut frame,
        &atlas.rgba,
        atlas.terrain_tile,
        &atlas.window_key,
    );
    log_bmng_hdr_phase_host_wall("atlas_publish", phase_atlas_publish);

    let phase_post_publish_render_readback = std::time::Instant::now();
    let inside_window = render_center(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &frame,
        &view,
    );
    log_bmng_hdr_phase_host_wall("post_publish_render_readback", phase_post_publish_render_readback);
    let inside_diff = inside_window
        .iter()
        .zip(before_overview.iter())
        .map(|(a, b)| (a - b).abs())
        .sum::<f32>();
    assert!(
        inside_diff > 0.02,
        "indexed atlas at nadir must change HDR center: diff={inside_diff}"
    );
    assert_eq!(frame.terrain_tile, atlas.terrain_tile);

    // The residency source is still overview; the ordinary frame poll must
    // replace both the directly published test atlas and its bounds.
    assert!(host.poll_frame(&queue, &textures, &mut frame).is_none());
    let (restored_rgba, restored_tile) = host
        .residency()
        .current_layer0_upload()
        .expect("overview pixels after restore");
    assert_eq!(restored_tile, overview_tile);
    assert_eq!(frame.terrain_tile, restored_tile);
    assert_eq!(
        host.residency()
            .overview_atlas()
            .map(|o| o.rgba.pixels[0..4].to_vec()),
        Some(restored_rgba.pixels[0..4].to_vec())
    );

    let outside_overview = render_center(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &frame,
        &view,
    );
    let outside_diff = outside_overview
        .iter()
        .zip(before_overview.iter())
        .map(|(a, b)| (a - b).abs())
        .sum::<f32>();
    assert!(
        outside_diff < 0.02,
        "overview restore must match before HDR: {outside_diff}"
    );
}

#[cfg(feature = "native-jolt")]
#[test]
#[ignore = "GPU: AIR_GPU_BACKEND, AIR_NATIVE_BMNG_DATA_ROOT, AIR_QA_ETOPO60_ROOT, absolute AIR_NATIVE_WORLDCOVER_DATA_ROOT annual-v3 Alps z12"]
fn native_publication_worldcover_etopo_z12_primary_witness() {
    use crate::gfx::worldcover_imagery_residency::{
        native_worldcover_data_root, plan_detail_imagery_demand,
    };
    use crate::scene::{player_shape, surface_packets::contract::water, ActiveScene, PlanetScene};
    use crate::settings::Settings;
    use crate::world::worldcover_imagery::{planet_imagery_tile_at, terrain_tile_from_bounds};

    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let bmng_root = std::env::var("AIR_NATIVE_BMNG_DATA_ROOT").expect("AIR_NATIVE_BMNG_DATA_ROOT");
    let tiles_root =
        std::path::PathBuf::from(std::env::var_os("AIR_QA_ETOPO60_ROOT").expect("AIR_QA_ETOPO60_ROOT"));
    let worldcover_root = native_worldcover_data_root().expect("absolute AIR_NATIVE_WORLDCOVER_DATA_ROOT");
    assert!(
        worldcover_root.is_absolute(),
        "WorldCover root must be absolute: {:?}",
        worldcover_root
    );
    println!(
        "WorldCover ETOPO GPU witness roots bmng={bmng_root} etopo60={} worldcover={}",
        tiles_root.display(),
        worldcover_root.display()
    );

    let site = format!("{WITNESS_SITE_LAT},{WITNESS_SITE_LON}");
    let phase_asset_admission = std::time::Instant::now();
    let planet =
        PlanetScene::etopo_qa_spawn_with_tiles(&site, None, Some(&tiles_root)).expect("ETOPO tile pack");
    let scene = ActiveScene::Planet(planet);
    let ActiveScene::Planet(planet_ref) = &scene else {
        panic!("witness requires Planet");
    };
    let fine = planet_ref
        .prepared_fine_relief()
        .expect("streamed fine relief from ETOPO60 pack")
        .clone();
    let terrain_live = planet_ref.terrain_packet().expect("contact mesh packet");

    let z12_tile = planet_imagery_tile_at(WITNESS_SITE_LAT, WITNESS_SITE_LON, WITNESS_Z12_SOURCE_ZOOM)
        .expect("z12 tile at witness site");
    assert_eq!(z12_tile.key, WITNESS_Z12_TILE_KEY);
    let z12_terrain_tile = terrain_tile_from_bounds(z12_tile.bounds);
    let demand_plan = plan_detail_imagery_demand(WITNESS_SITE_LAT, WITNESS_SITE_LON, WITNESS_AGL_M)
        .expect("WorldCover demand at witness AGL");
    assert!(
        demand_plan.zoom >= WITNESS_Z12_SOURCE_ZOOM,
        "demand zoom must admit z{} footprint",
        WITNESS_Z12_SOURCE_ZOOM
    );
    println!(
        "WorldCover admission preflight: demand_key={} source_zoom>={WITNESS_Z12_SOURCE_ZOOM} z12_key={}",
        demand_plan.key, z12_tile.key
    );

    let (bmng_data_root, _packaged, mut host) = test_imagery_hosts();
    assert_eq!(bmng_data_root.to_string_lossy(), bmng_root);
    host.on_scene_changed(&scene);
    assert!(
        host.worldcover_residency().is_some(),
        "host must wire WorldCover when AIR_NATIVE_WORLDCOVER_DATA_ROOT is set"
    );

    let bmng_anchor =
        indexed_bmng_window_at(WITNESS_SITE_LAT, WITNESS_SITE_LON, 7).expect("z7 BMNG anchor at Alps");
    let bmng_atlas = admit_indexed_bmng_z7_window_atlas(
        &bmng_data_root,
        indexed_bmng_pack_root_rel(),
        bmng_anchor.x0,
        bmng_anchor.y0,
    )
    .expect("BMNG control window at witness site");
    let bmng_spread = atlas_rgba_channel_range(&bmng_atlas.rgba);
    assert!(
        bmng_spread >= 12,
        "BMNG control atlas must be non-uniform at {site}: spread={bmng_spread}"
    );
    log_bmng_hdr_phase_host_wall("worldcover_asset_admission", phase_asset_admission);

    let phase_adapter_device = std::time::Instant::now();
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("GPU adapter");
    let adapter_info = adapter.get_info();
    println!(
        "WorldCover ETOPO witness adapter: {:?} backend={:?}",
        adapter_info, adapter_info.backend
    );
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: ProTransportPass::required_features(),
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    log_bmng_hdr_phase_host_wall("worldcover_adapter_device", phase_adapter_device);

    let phase_bootstrap = std::time::Instant::now();
    let textures = host.bootstrap_textures(&device, &queue);
    log_bmng_hdr_phase_host_wall("worldcover_bootstrap", phase_bootstrap);

    let progress = ShaderProgress::default();
    let profile = ShaderProfile::for_scene(&scene, 0);
    assert_eq!(profile, ShaderProfile::WorldDryFineRelief);
    let phase_pro_frame_graph_new = std::time::Instant::now();
    let graph = pollster::block_on(ProFrameGraph::new(&device, profile, &progress)).unwrap();
    log_bmng_hdr_phase_host_wall("worldcover_pro_frame_graph_new", phase_pro_frame_graph_new);
    for row in progress.rows() {
        if row.state == "ready" {
            if let Some(host_wall_ms) = row.milliseconds {
                let ts_unix_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs_f64() * 1000.0)
                    .unwrap_or(f64::NAN);
                println!(
                    "WorldCover ETOPO shader_pipeline id={} state={} host_wall_ms={host_wall_ms:.3} ts_unix_ms={ts_unix_ms:.3}",
                    row.id, row.state
                );
            }
        }
    }

    let mut buffers = SceneBuffers::new_with_fine_relief(&device, &fine).expect("fine GPU storage");
    let water_disabled = [0.0; water::HEADER_FLOATS];
    buffers
        .upload_scene_surfaces(&device, &queue, terrain_live, &water_disabled)
        .expect("local contact mesh");
    assert!(buffers.terrain_enabled());

    let mut camera = scene.default_camera();
    let player_radial = planet_ref
        .surface_player_center()
        .expect("ETOPO spawn player radial");
    let up = Vec3::body_up(scene.render_origin(), scene.body_center_world());
    let foot_target = scene
        .render_origin()
        .add(player_radial)
        .sub(up.scale(player_shape::RADIUS + 0.05));
    camera.look_at(foot_target, scene.body_center_world());

    let relative = camera.pos.sub(scene.render_origin());
    let (spawn_clearance, _) = planet_ref
        .ground_clearance(relative)
        .expect("spawn clearance above contact mesh");
    let lift_m = WITNESS_AGL_M - spawn_clearance;
    if lift_m.abs() > 1e-3 {
        camera.pos = camera.pos.add(up.scale(lift_m));
    }

    let witness_relative = camera.pos.sub(scene.render_origin());
    let (terrain_clearance, mesh_up) = planet_ref
        .ground_clearance(witness_relative)
        .expect("witness clearance after AGL lift");
    let contact_target = camera.pos.sub(mesh_up.scale(terrain_clearance));
    camera.look_at(contact_target, scene.body_center_world());

    let sphere_altitude = camera.render_altitude(&scene);
    println!(
        "WorldCover witness camera: terrain_clearance_m={terrain_clearance:.4} reference_sphere_altitude_m={sphere_altitude:.3} witness_agl_m={WITNESS_AGL_M} source_lat={WITNESS_SITE_LAT} source_lon={WITNESS_SITE_LON}"
    );
    assert!(
        (terrain_clearance - WITNESS_AGL_M).abs() <= 2.0,
        "camera must sit at DEM clearance for WorldCover demand, clearance={terrain_clearance}"
    );
    assert!(
        (f64::from(sphere_altitude) - terrain_clearance).abs() > 0.5,
        "do not conflate reference-sphere altitude with DEM clearance"
    );

    let basis = camera.basis_for_scene(&scene);
    let shift = scene.render_origin().sub(camera.pos);
    buffers.upload(&queue, &scene.to_gpu().shifted_by(shift.as_f32()));

    let (hdr_scene, hdr_focus) = witness_output_textures(&device);
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&scene, &Settings::default());
    if let Some(tile) = host.residency().published_terrain_tile() {
        frame.terrain_tile = tile;
    }
    frame.render_width = WITNESS_WIDTH as f32;
    frame.render_height = WITNESS_HEIGHT as f32;

    witness_ray_preflight(
        &basis,
        f64::from(frame.fov),
        &camera.pos,
        contact_target,
        terrain_clearance,
    );

    let view = witness_view_state(&scene, &camera, &basis, sphere_altitude);

    let phase_surface_rebase = std::time::Instant::now();
    let mut surface_rebase = device.create_command_encoder(&Default::default());
    buffers
        .encode_surface_rebase(&device, &mut surface_rebase, [shift.x, shift.y, shift.z])
        .unwrap();
    queue.submit([surface_rebase.finish()]);
    log_bmng_hdr_phase_host_wall("worldcover_surface_rebase", phase_surface_rebase);

    let phase_render_readback_terrain_preflight = std::time::Instant::now();
    let terrain_before_imagery = render_primary_center_capture(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &hdr_scene,
        &hdr_focus,
        &frame,
        &view,
    );
    log_bmng_hdr_phase_host_wall(
        "worldcover_render_readback_terrain_preflight",
        phase_render_readback_terrain_preflight,
    );
    println!(
        "WorldCover terrain preflight (before imagery): hit0={:?} gbufHit1_rgb={:?}",
        terrain_before_imagery.hit0,
        &terrain_before_imagery.albedo[0..3]
    );
    assert_primary_terrain_hit(&terrain_before_imagery, "terrain before imagery");

    let phase_bmng_atlas_publish = std::time::Instant::now();
    host.publish_cpu_atlas(
        &queue,
        &textures,
        &mut frame,
        &bmng_atlas.rgba,
        bmng_atlas.terrain_tile,
        &bmng_atlas.window_key,
    );
    log_bmng_hdr_phase_host_wall("worldcover_bmng_atlas_publish", phase_bmng_atlas_publish);

    let phase_render_readback_bmng_control = std::time::Instant::now();
    let bmng_control = render_primary_center_capture(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &hdr_scene,
        &hdr_focus,
        &frame,
        &view,
    );
    log_bmng_hdr_phase_host_wall(
        "worldcover_render_readback_bmng_control",
        phase_render_readback_bmng_control,
    );
    assert_primary_terrain_hit(&bmng_control, "BMNG control");

    let mut worldcover_gpu_pub = None;
    let body_relative_camera = camera.pos.sub(scene.body_center_world());
    let phase_worldcover_publication_wait = std::time::Instant::now();
    for _ in 0..600 {
        host.note_camera_view(&scene, body_relative_camera, basis.forward);
        if let Some(pub_) = host.poll_frame(&queue, &textures, &mut frame) {
            if pub_.window_key.starts_with("worldcover-demand") {
                worldcover_gpu_pub = Some(pub_);
                break;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    log_bmng_hdr_phase_host_wall(
        "worldcover_publication_wait",
        phase_worldcover_publication_wait,
    );
    let wc_pub = worldcover_gpu_pub.expect(
        "WorldCover must reach GPU layer0 via host poll (decode log alone is not visual proof)",
    );
    assert_eq!(
        host.worldcover_residency()
            .and_then(|wc| wc.published_source_zoom()),
        Some(WITNESS_Z12_SOURCE_ZOOM),
        "resident source zoom must be z12"
    );
    assert!(
        host.worldcover_residency()
            .and_then(|wc| wc.published_demand_key())
            .is_some_and(|k| k.contains("imagery/12/")),
        "published demand must retain z12 identity"
    );
    assert!(
        terrain_tile_contains_site(frame.terrain_tile, WITNESS_SITE_LAT, WITNESS_SITE_LON),
        "layer0 terrain_tile bounds must cover witness site at nadir: tile={:?}",
        frame.terrain_tile
    );
    assert!(
        terrain_tile_contains_site(z12_terrain_tile, WITNESS_SITE_LAT, WITNESS_SITE_LON),
        "z12 footprint must contain site"
    );
    let (wc_rgba, wc_tile) = host
        .worldcover_residency()
        .and_then(|wc| wc.current_layer0_upload())
        .expect("resident CPU atlas after GPU publish");
    let wc_spread = atlas_rgba_channel_range(wc_rgba);
    assert!(
        wc_spread >= 8,
        "WorldCover atlas must be non-uniform at {site}: spread={wc_spread}"
    );
    println!(
        "WorldCover GPU publication tile={wc_tile:?} window_key={} rgba_spread={wc_spread}",
        wc_pub.window_key
    );

    let phase_render_readback_worldcover = std::time::Instant::now();
    let worldcover_arm = render_primary_center_capture(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &hdr_scene,
        &hdr_focus,
        &frame,
        &view,
    );
    log_bmng_hdr_phase_host_wall(
        "worldcover_render_readback_worldcover",
        phase_render_readback_worldcover,
    );
    assert_primary_terrain_hit(&worldcover_arm, "WorldCover arm");

    let hit_l1 = hit0_distance_l1(&bmng_control.hit0, &worldcover_arm.hit0);
    let albedo_l1 = rgb_l1(&bmng_control.albedo, &worldcover_arm.albedo);
    let hdr_l1 = rgba_l1(&bmng_control.hdr, &worldcover_arm.hdr);
    println!(
        "WorldCover vs BMNG center A/B: hit0_l1={hit_l1:.6e} gbufHit1_rgb_l1={albedo_l1:.6e} hdr_l1={hdr_l1:.6e}"
    );
    assert!(
        hit_l1 < 1.0e-4,
        "imagery toggle must not move primary geometry: bmng={:?} wc={:?}",
        bmng_control.hit0,
        worldcover_arm.hit0
    );
    assert!(
        albedo_l1 > 0.01 || hdr_l1 > 0.02,
        "WorldCover must change gbufHit1 albedo or HDR vs BMNG control: albedo_l1={albedo_l1} hdr_l1={hdr_l1}"
    );

    use crate::scene::surface_packets::contract::terrain;
    let terrain_disabled = [0.0; terrain::HEADER_FLOATS];
    buffers
        .upload_scene_surfaces(&device, &queue, &terrain_disabled, &water_disabled)
        .expect("disable local contact mesh");
    assert!(!buffers.terrain_enabled());
    let phase_render_readback_without_dem = std::time::Instant::now();
    let without_dem = render_primary_center_capture(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &hdr_scene,
        &hdr_focus,
        &frame,
        &view,
    );
    log_bmng_hdr_phase_host_wall(
        "worldcover_render_readback_without_dem",
        phase_render_readback_without_dem,
    );
    let dem_depth_delta = (worldcover_arm.hit0[3] - without_dem.hit0[3]).abs();
    println!(
        "WorldCover DEM control: with_local={:?} without_local={:?} depth_delta={dem_depth_delta}",
        worldcover_arm.hit0, without_dem.hit0
    );
    assert!(
        dem_depth_delta > 0.05,
        "primary must resolve local contact mesh, not only global parent"
    );
}

/// Mirrors `proCameraRay` / `proScreenUv` at the witness framebuffer center (`ray_y_sign=-1`).
fn witness_center_pro_camera_ray(basis: &CameraBasis, fov_degrees: f64) -> Vec3 {
    let w = f64::from(WITNESS_WIDTH);
    let h = f64::from(WITNESS_HEIGHT);
    let scale = (fov_degrees.to_radians() * 0.5).tan();
    let px = f64::from(WITNESS_WIDTH / 2);
    let py = f64::from(WITNESS_HEIGHT / 2);
    let uv_x = (px + 0.5 - w * 0.5) / h;
    let uv_y = -((py + 0.5 - h * 0.5) / h);
    basis
        .forward
        .add(basis.right.scale(uv_x * scale))
        .add(basis.up.scale(uv_y * scale))
        .normalize()
}

fn witness_ray_preflight(
    basis: &CameraBasis,
    fov_degrees: f64,
    camera_pos: &Vec3,
    contact_target: Vec3,
    terrain_clearance_m: f64,
) {
    let rd = witness_center_pro_camera_ray(basis, fov_degrees);
    let to_contact = contact_target.sub(*camera_pos);
    let expected_range_m = to_contact.length();
    let dot_to_target = rd.dot(to_contact.normalize());
    println!(
        "WorldCover ray preflight: dot_to_contact={dot_to_target:.8} expected_range_m={expected_range_m:.4} clearance_m={terrain_clearance_m:.4}"
    );
    assert!(
        dot_to_target > 0.999,
        "center proCameraRay must aim at contact-grid point after AGL lift (dot={dot_to_target})"
    );
    assert!(
        (expected_range_m - terrain_clearance_m).abs() <= 3.0,
        "range along center ray should match DEM clearance: range={expected_range_m} clearance={terrain_clearance_m}"
    );
}

fn witness_view_state(
    scene: &crate::scene::ActiveScene,
    camera: &crate::camera::Camera,
    basis: &CameraBasis,
    sphere_altitude: f32,
) -> ViewState {
    ViewState {
        orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
            camera.pos.sub(scene.body_center_world()),
            scene.gravity_body_radius_f64(),
        )),
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: WITNESS_WIDTH as f32,
        resolution_height: WITNESS_HEIGHT as f32,
        eye_offset_x: 0.0,
        cam_pos: [0.0; 3],
        cam_yaw: camera.yaw as f32,
        cam_pitch: camera.pitch as f32,
        cam_roll: camera.roll as f32,
        body_center: scene.body_center_at(camera.pos),
        camera_height: sphere_altitude,
        render_origin: camera.pos.as_f32(),
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
    }
}

fn render_center(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &ProFrameGraph,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    scene: &wgpu::Texture,
    focus: &wgpu::Texture,
    frame: &FrameState,
    view: &ViewState,
) -> [f32; 4] {
    let captured = graph
        .trace()
        .capture_view(device, frame, view, buffers, textures)
        .unwrap();
    let mut targets = graph.create_targets(device, scene, focus).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph
        .encode(device, &mut encoder, &captured, &mut targets, FrameOptions::default())
        .unwrap();
    queue.submit([encoder.finish()]);
    let cx = WIDTH / 2;
    let cy = HEIGHT / 2;
    read_rgba16_center(device, queue, scene, cx, cy)
}

fn read_rgba16_center(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    x: u32,
    y: u32,
) -> [f32; 4] {
    const TEXEL_BYTES: u32 = 8;
    let bytes_per_row = TEXEL_BYTES
        .div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
        * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let staging = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("bmng-readback"),
        size: u64::from(bytes_per_row),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d { x, y, z: 0 },
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &staging,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(bytes_per_row),
                rows_per_image: Some(1),
            },
        },
        wgpu::Extent3d {
            width: 1,
            height: 1,
            depth_or_array_layers: 1,
        },
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    staging
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let bytes = staging.slice(..).get_mapped_range();
    let mut out = [0f32; 4];
    for i in 0..4 {
        let word = u16::from_le_bytes([bytes[i * 2], bytes[i * 2 + 1]]);
        out[i] = half_to_f32(word);
    }
    drop(bytes);
    staging.unmap();
    out
}

fn half_to_f32(word: u16) -> f32 {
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

fn atlas_rgba_channel_range(atlas: &crate::world::earth_spawn_imagery::CpuRgbaAtlas) -> u8 {
    let samples = [(64u32, 64), (512, 64), (64, 512), (512, 512), (768, 768)];
    let mut min_v = 255u8;
    let mut max_v = 0u8;
    for &(x, y) in &samples {
        let base = ((y * atlas.width + x) * 4) as usize;
        for channel in 0..3 {
            let v = atlas.pixels[base + channel];
            min_v = min_v.min(v);
            max_v = max_v.max(v);
        }
    }
    max_v.saturating_sub(min_v)
}

fn terrain_tile_contains_site(tile: [f32; 4], lat: f64, lon: f64) -> bool {
    let lat_max = f64::from(tile[0]);
    let lon_min = f64::from(tile[1]);
    let lat_min = f64::from(tile[3]);
    let lon_max = f64::from(tile[2]);
    lat > lat_min && lat < lat_max && lon > lon_min && lon < lon_max
}

fn assert_primary_terrain_hit(capture: &PrimaryCenterCapture, label: &str) {
    assert!(
        capture.hit0[3] > 0.0 && capture.hit0[3].is_finite(),
        "{label} primary must hit terrain (avoid sky star sentinel): hit0={:?} miss_patch={:?}",
        capture.hit0,
        capture.miss_patch
    );
    assert_eq!(
        capture.packed_hit_flags as u32 & 1,
        1,
        "{label} center must be body/relief, not sky: packed_flags={} gbufHit1={:?} miss_patch={:?}",
        capture.packed_hit_flags,
        capture.albedo,
        capture.miss_patch
    );
}

fn witness_output_textures(device: &wgpu::Device) -> (wgpu::Texture, wgpu::Texture) {
    let scene = pro_resources::image(
        device,
        "worldcover-witness-scene",
        WITNESS_WIDTH,
        WITNESS_HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        device,
        "worldcover-witness-focus",
        WITNESS_WIDTH,
        WITNESS_HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    (scene, focus)
}

fn hit0_distance_l1(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    a.iter().zip(b).map(|(x, y)| (x - y).abs()).sum()
}

fn rgba_l1(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    a.iter().zip(b).map(|(x, y)| (x - y).abs()).sum()
}

fn rgb_l1(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    (0..3).map(|i| (a[i] - b[i]).abs()).sum()
}

fn render_primary_center_capture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &ProFrameGraph,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    scene: &wgpu::Texture,
    focus: &wgpu::Texture,
    frame: &FrameState,
    view: &ViewState,
) -> PrimaryCenterCapture {
    let captured = graph
        .trace()
        .capture_view(device, frame, view, buffers, textures)
        .unwrap();
    let mut targets = graph.create_targets(device, scene, focus).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph
        .encode(
            device,
            &mut encoder,
            &captured,
            &mut targets,
            FrameOptions::default(),
        )
        .unwrap();
    queue.submit([encoder.finish()]);
    let cx = WITNESS_WIDTH / 2;
    let cy = WITNESS_HEIGHT / 2;
    let hit0_tex = &targets.primary.textures()[0];
    let hit1_tex = &targets.primary.textures()[1];
    let hit0 = read_rgba32_center(device, queue, hit0_tex, cx, cy);
    let albedo = read_rgba16_center(device, queue, hit1_tex, cx, cy);
    let hit2 = read_rgba16_center(device, queue, &targets.primary.textures()[2], cx, cy);
    let mut miss_patch = Vec::new();
    if hit0[3] <= 0.0 {
        println!(
            "WorldCover center miss diagnostic source_lat={WITNESS_SITE_LAT} source_lon={WITNESS_SITE_LON} patch +/-{WITNESS_MISS_PATCH}"
        );
        for dy in -WITNESS_MISS_PATCH..=WITNESS_MISS_PATCH {
            for dx in -WITNESS_MISS_PATCH..=WITNESS_MISS_PATCH {
                let x = (cx as i32 + dx).clamp(0, WITNESS_WIDTH as i32 - 1) as u32;
                let y = (cy as i32 + dy).clamp(0, WITNESS_HEIGHT as i32 - 1) as u32;
                let patch_hit0 = read_rgba32_center(device, queue, hit0_tex, x, y);
                let patch_albedo = read_rgba16_center(device, queue, hit1_tex, x, y);
                if patch_hit0[3] <= 0.0 {
                    println!(
                        "  miss dx={dx} dy={dy} hit0={patch_hit0:?} gbufHit1_rgb={:?}",
                        &patch_albedo[0..3]
                    );
                }
                miss_patch.push((dx, dy, patch_hit0, [patch_albedo[0], patch_albedo[1], patch_albedo[2]]));
            }
        }
    }
    PrimaryCenterCapture {
        hdr: read_rgba16_center(device, queue, scene, cx, cy),
        hit0,
        albedo,
        packed_hit_flags: hit2[2],
        miss_patch,
    }
}

fn read_rgba32_center(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    x: u32,
    y: u32,
) -> [f32; 4] {
    const TEXEL_BYTES: u32 = 16;
    let bytes_per_row = TEXEL_BYTES
        .div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
        * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let staging = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("worldcover-hit0-readback"),
        size: u64::from(bytes_per_row),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d { x, y, z: 0 },
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &staging,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(bytes_per_row),
                rows_per_image: Some(1),
            },
        },
        wgpu::Extent3d {
            width: 1,
            height: 1,
            depth_or_array_layers: 1,
        },
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    staging
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let bytes = staging.slice(..).get_mapped_range();
    let mut out = [0f32; 4];
    for i in 0..4 {
        out[i] = f32::from_le_bytes(
            bytes[i * 4..i * 4 + 4]
                .try_into()
                .expect("hit0 channel bytes"),
        );
    }
    drop(bytes);
    staging.unmap();
    out
}
