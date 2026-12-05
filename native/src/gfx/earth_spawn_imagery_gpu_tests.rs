//! Native indexed BMNG publication: CPU path always; GPU HDR witness opt-in.
//!
//! Ignored ETOPO WorldCover GPU A/B (`native_publication_worldcover_etopo_z12_primary_witness`, QA `d479af050`):
//! ```text
//! set AIR_GPU_BACKEND=vulkan
//! set AIR_NATIVE_BMNG_DATA_ROOT=<absolute indexed BMNG pack>
//! set AIR_QA_ETOPO60_ROOT=<absolute tiles-60s>
//! set AIR_NATIVE_WORLDCOVER_DATA_ROOT=<absolute annual-v3 cook root> (optional if packaged annual-v3 is admitted)
//! cargo test -p gl-native native_publication_worldcover_etopo_z12_primary_witness ^
//!   --manifest-path native/Cargo.toml --features native-jolt -- --ignored --nocapture
//! ```
//! Opt-in deterministic motion / residency / timing extension (same shader scene and host):
//! ```text
//! set AIR_QA_WORLDCOVER_MOTION=1
//! set AIR_FRAME_PROFILE=1
//! set AIR_FRAME_PROFILE_DIRECT=1
//! ```
//! Records bounded CPU capture vs encode+submit separately from `FrameProfile` GPU intervals
//! (`encode_profiled`) when timestamp queries are enabled; reports p50/p95 for stationary holds at
//! each of the five contact east offsets vs traversing the same poses with zero tile publications.
//! When in-pass timestamps are supported, also reports Direct prepare/local/solar-visibility/
//! solar-lighting/compose medians and p95 per pose. One submit per frame after shared-buffer rebase;
//! batch-drains profile readbacks after each window. Not interactive FPS.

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
use crate::world::earth_spawn_imagery::{
    build_terrain_imagery_gpu_mips, SPAWN_TERRAIN_TILE, TerrainImagerySourceLayout,
};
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
/// Tile-demand anchors along the Alps z12 parent (`imagery/12/4312/989`); ETOPO contact stays at spawn.
const WITNESS_TILE_LON_MIN: f64 = 9.5;
const WITNESS_TILE_LON_MAX: f64 = 9.515;
/// East offsets (m) within the fixed ETOPO contact window for GPU motion/rebase (no Jolt streaming).
const WITNESS_CONTACT_MOTION_EAST_M: [f64; 5] = [0.0, 96.0, 192.0, 288.0, 384.0];
const MOTION_TIMING_WARMUP: u32 = 8;
const MOTION_TIMING_SAMPLES: u32 = 32;
const WORLD_COVER_FALLBACK_HEIGHT_M: f64 = 25_000.0;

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

    let chain = build_terrain_imagery_gpu_mips(&atlas.rgba, TerrainImagerySourceLayout::BmngOpaqueStraight)
        .expect("bmng gpu mips");
    let pub_ = host.publish_terrain_imagery(
        &queue,
        &textures,
        &mut frame,
        &chain,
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
    let chain = build_terrain_imagery_gpu_mips(&atlas.rgba, TerrainImagerySourceLayout::BmngOpaqueStraight)
        .expect("bmng gpu mips");
    host.publish_terrain_imagery(
        &queue,
        &textures,
        &mut frame,
        &chain,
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

    let motion_qa = std::env::var("AIR_QA_WORLDCOVER_MOTION").as_deref() == Ok("1");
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
    let mut required_features = ProTransportPass::required_features();
    if motion_qa {
        std::env::set_var("AIR_FRAME_PROFILE", "1");
        std::env::set_var("AIR_FRAME_PROFILE_DIRECT", "1");
        required_features |= wgpu::Features::TIMESTAMP_QUERY
            | wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS
            | crate::gfx::frame_profile::optional_features(adapter.features());
        assert!(
            adapter.features().contains(
                wgpu::Features::TIMESTAMP_QUERY.union(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS)
            ),
            "AIR_QA_WORLDCOVER_MOTION requires GPU timestamp queries on the adapter"
        );
    }
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features,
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
    let bmng_chain = build_terrain_imagery_gpu_mips(
        &bmng_atlas.rgba,
        TerrainImagerySourceLayout::BmngOpaqueStraight,
    )
    .expect("bmng gpu mips");
    host.publish_terrain_imagery(
        &queue,
        &textures,
        &mut frame,
        &bmng_chain,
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

    if motion_qa {
        buffers
            .upload_scene_surfaces(&device, &queue, terrain_live, &water_disabled)
            .expect("restore local contact mesh before motion QA");
        assert!(buffers.terrain_enabled());
        worldcover_deterministic_motion_qa(
            &scene,
            planet_ref,
            &fine,
            &camera,
            &basis,
            sphere_altitude,
            terrain_clearance,
            &mut host,
            &device,
            &queue,
            &graph,
            &mut buffers,
            &textures,
            &hdr_scene,
            &hdr_focus,
            &mut frame,
            &worldcover_arm,
        );
    }
}

#[cfg(feature = "native-jolt")]
const MOTION_GPU_PASS_TRACE: usize = 0;
#[cfg(feature = "native-jolt")]
const MOTION_GPU_PASS_DIRECT: usize = 1;
#[cfg(feature = "native-jolt")]
const MOTION_GPU_PASS_ATMOSPHERE: usize = 6;

#[cfg(feature = "native-jolt")]
#[derive(Clone, Debug, Default)]
struct MotionTimingReport {
    label: String,
    sample_frames: u32,
    publication_count: u32,
    cpu_capture_ms: Vec<f64>,
    cpu_encode_submit_ms: Vec<f64>,
    gpu_total_ms: Vec<f64>,
    gpu_trace_ms: Vec<f64>,
    gpu_direct_ms: Vec<f64>,
    gpu_atmosphere_ms: Vec<f64>,
    direct_prepare_ms: Vec<f64>,
    direct_local_ms: Vec<f64>,
    direct_solar_visibility_ms: Vec<f64>,
    direct_solar_lighting_ms: Vec<f64>,
    direct_compose_ms: Vec<f64>,
}

#[cfg(feature = "native-jolt")]
#[derive(Clone, Copy, Debug)]
enum MotionTimingMode {
    StationaryAtPose(usize),
    Traverse,
}

#[cfg(feature = "native-jolt")]
fn percentile_ms(mut sorted: Vec<f64>, p: f64) -> f64 {
    if sorted.is_empty() {
        return f64::NAN;
    }
    sorted.sort_by(f64::total_cmp);
    let index = ((p * sorted.len() as f64).ceil() as usize).saturating_sub(1);
    sorted[index.min(sorted.len() - 1)]
}

#[cfg(feature = "native-jolt")]
fn geodetic_up(lat: f64, lon: f64) -> Vec3 {
    let (sin_lat, cos_lat) = lat.to_radians().sin_cos();
    let (sin_lon, cos_lon) = lon.rem_euclid(360.0).to_radians().sin_cos();
    Vec3::new(cos_lat * sin_lon, sin_lat, cos_lat * cos_lon)
}

#[cfg(feature = "native-jolt")]
fn witness_camera_east_of_spawn(
    scene: &crate::scene::ActiveScene,
    planet: &crate::scene::PlanetScene,
    spawn_camera: &crate::camera::Camera,
    east_m: f64,
    agl_m: f64,
) -> Option<(crate::camera::Camera, f32)> {
    let (_origin, _up, east, _north) =
        surface_frame(scene.render_origin(), BODY_RADIUS, WITNESS_SITE_LAT, WITNESS_SITE_LON);
    let mut camera = spawn_camera.clone();
    camera.pos = spawn_camera.pos.add(east.scale(east_m));
    let up = Vec3::body_up(scene.render_origin(), scene.body_center_world());
    let relative = camera.pos.sub(scene.render_origin());
    let (terrain_clearance, mesh_up) = planet.ground_clearance(relative)?;
    let lift = agl_m - terrain_clearance;
    if lift.abs() > 1e-3 {
        camera.pos = camera.pos.add(up.scale(lift));
    }
    let witness_relative = camera.pos.sub(scene.render_origin());
    let (terrain_clearance, mesh_up) = planet.ground_clearance(witness_relative)?;
    let contact_target = camera.pos.sub(mesh_up.scale(terrain_clearance));
    camera.look_at(contact_target, scene.body_center_world());
    let sphere_altitude = camera.render_altitude(scene);
    if (terrain_clearance - agl_m).abs() > 2.5 {
        return None;
    }
    Some((camera, sphere_altitude))
}

#[cfg(feature = "native-jolt")]
fn shift_scene_upload(
    scene: &crate::scene::ActiveScene,
    camera: &crate::camera::Camera,
    buffers: &SceneBuffers,
    queue: &wgpu::Queue,
) -> [f64; 3] {
    let shift = scene.render_origin().sub(camera.pos);
    buffers.upload(
        &queue,
        &scene.to_gpu().shifted_by([shift.x as f32, shift.y as f32, shift.z as f32]),
    );
    [shift.x, shift.y, shift.z]
}

#[cfg(feature = "native-jolt")]
fn finish_motion_timing_report(report: &MotionTimingReport, direct_stages_supported: bool) {
    println!(
        "WorldCover motion timing {}: samples={} publications={} cpu_capture_p50_ms={:.3} cpu_capture_p95_ms={:.3} cpu_encode_submit_p50_ms={:.3} cpu_encode_submit_p95_ms={:.3} gpu_total_p50_ms={:.3} gpu_total_p95_ms={:.3} gpu_trace_p50_ms={:.3} gpu_trace_p95_ms={:.3} gpu_direct_p50_ms={:.3} gpu_direct_p95_ms={:.3} gpu_atmosphere_p50_ms={:.3} gpu_atmosphere_p95_ms={:.3}",
        report.label,
        report.sample_frames,
        report.publication_count,
        percentile_ms(report.cpu_capture_ms.clone(), 0.5),
        percentile_ms(report.cpu_capture_ms.clone(), 0.95),
        percentile_ms(report.cpu_encode_submit_ms.clone(), 0.5),
        percentile_ms(report.cpu_encode_submit_ms.clone(), 0.95),
        percentile_ms(report.gpu_total_ms.clone(), 0.5),
        percentile_ms(report.gpu_total_ms.clone(), 0.95),
        percentile_ms(report.gpu_trace_ms.clone(), 0.5),
        percentile_ms(report.gpu_trace_ms.clone(), 0.95),
        percentile_ms(report.gpu_direct_ms.clone(), 0.5),
        percentile_ms(report.gpu_direct_ms.clone(), 0.95),
        percentile_ms(report.gpu_atmosphere_ms.clone(), 0.5),
        percentile_ms(report.gpu_atmosphere_ms.clone(), 0.95),
    );
    if direct_stages_supported {
        println!(
            "WorldCover motion direct stages {}: prepare_p50_ms={:.3} prepare_p95_ms={:.3} local_p50_ms={:.3} local_p95_ms={:.3} solar_visibility_p50_ms={:.3} solar_visibility_p95_ms={:.3} solar_lighting_p50_ms={:.3} solar_lighting_p95_ms={:.3} compose_p50_ms={:.3} compose_p95_ms={:.3}",
            report.label,
            percentile_ms(report.direct_prepare_ms.clone(), 0.5),
            percentile_ms(report.direct_prepare_ms.clone(), 0.95),
            percentile_ms(report.direct_local_ms.clone(), 0.5),
            percentile_ms(report.direct_local_ms.clone(), 0.95),
            percentile_ms(report.direct_solar_visibility_ms.clone(), 0.5),
            percentile_ms(report.direct_solar_visibility_ms.clone(), 0.95),
            percentile_ms(report.direct_solar_lighting_ms.clone(), 0.5),
            percentile_ms(report.direct_solar_lighting_ms.clone(), 0.95),
            percentile_ms(report.direct_compose_ms.clone(), 0.5),
            percentile_ms(report.direct_compose_ms.clone(), 0.95),
        );
    } else {
        println!(
            "WorldCover motion direct stages {}: unavailable (inside-pass GPU timestamps not enabled on this device)",
            report.label
        );
    }
}

#[cfg(feature = "native-jolt")]
fn motion_profile_drain_batch(
    profile: &mut crate::gfx::frame_profile::FrameProfile,
    device: &wgpu::Device,
    expected: usize,
) -> Vec<([f64; 11], Option<[f64; 6]>)> {
    let mut out = Vec::with_capacity(expected);
    for _ in 0..expected.saturating_mul(64) {
        if out.len() >= expected {
            break;
        }
        if let Some(intervals) = profile.poll_ready_gpu_intervals(device) {
            out.push(intervals);
            continue;
        }
        device.poll(wgpu::Maintain::Wait);
    }
    assert_eq!(
        out.len(),
        expected,
        "motion profile readback expected {expected} GPU samples"
    );
    out
}

#[cfg(feature = "native-jolt")]
fn record_motion_gpu_pass_samples(
    report: &mut MotionTimingReport,
    intervals: &[([f64; 11], Option<[f64; 6]>)],
    direct_stages_supported: bool,
) {
    for (row, stages) in intervals {
        report.gpu_trace_ms.push(row[MOTION_GPU_PASS_TRACE]);
        report.gpu_direct_ms.push(row[MOTION_GPU_PASS_DIRECT]);
        report.gpu_atmosphere_ms.push(row[MOTION_GPU_PASS_ATMOSPHERE]);
        report.gpu_total_ms.push(row.iter().sum());
        if direct_stages_supported {
            if let Some(stage_ms) = stages {
                report.direct_prepare_ms.push(stage_ms[0]);
                report.direct_local_ms.push(stage_ms[1]);
                report.direct_solar_visibility_ms.push(stage_ms[2]);
                report.direct_solar_lighting_ms.push(stage_ms[3]);
                report.direct_compose_ms.push(stage_ms[4]);
            } else {
                report.direct_prepare_ms.push(f64::NAN);
                report.direct_local_ms.push(f64::NAN);
                report.direct_solar_visibility_ms.push(f64::NAN);
                report.direct_solar_lighting_ms.push(f64::NAN);
                report.direct_compose_ms.push(f64::NAN);
            }
        }
    }
}

#[cfg(feature = "native-jolt")]
fn worldcover_deterministic_motion_qa(
    scene: &crate::scene::ActiveScene,
    planet: &crate::scene::PlanetScene,
    _fine: &crate::world::fine_relief::FineReliefWindow,
    spawn_camera: &crate::camera::Camera,
    spawn_basis: &CameraBasis,
    spawn_sphere_altitude: f32,
    spawn_clearance: f64,
    host: &mut IndexedBmngImageryResidencyHost,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &ProFrameGraph,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    hdr_scene: &wgpu::Texture,
    hdr_focus: &wgpu::Texture,
    frame: &mut FrameState,
    baseline_capture: &PrimaryCenterCapture,
) {
    use crate::gfx::worldcover_imagery_residency::{
        plan_detail_imagery_demand, WorldcoverResidencyPhase,
    };
    use crate::world::worldcover_imagery::planet_imagery_tile_at;

    println!(
        "WorldCover motion QA start: witness_agl_m={WITNESS_AGL_M} tile_lon={WITNESS_TILE_LON_MIN}..{WITNESS_TILE_LON_MAX} contact_east_m={WITNESS_CONTACT_MOTION_EAST_M:?} (fixed ETOPO contact; no Jolt tile streaming)"
    );
    assert!(
        (spawn_clearance - WITNESS_AGL_M).abs() <= 2.0,
        "motion inherits stationary witness clearance"
    );

    let demand_cases = [
        ("z14_anchor_min", WITNESS_TILE_LON_MIN, 500.0, 14_u32),
        ("z14_anchor_max", WITNESS_TILE_LON_MAX, 500.0, 14_u32),
        ("z13_anchor_min", WITNESS_TILE_LON_MIN, 2_000.0, 13_u32),
        ("z13_anchor_max", WITNESS_TILE_LON_MAX, 2_000.0, 13_u32),
    ];
    let mut tile_publications = 0_u32;
    for (label, lon, height_m, expected_zoom) in demand_cases {
        let plan = plan_detail_imagery_demand(WITNESS_SITE_LAT, lon, height_m)
            .unwrap_or_else(|| panic!("{label} demand plan"));
        assert_eq!(
            plan.zoom, expected_zoom,
            "{label} height-driven zoom height_m={height_m}"
        );
        let z12 = planet_imagery_tile_at(WITNESS_SITE_LAT, lon, WITNESS_Z12_SOURCE_ZOOM)
            .expect("z12 tile");
        assert_eq!(
            z12.key, WITNESS_Z12_TILE_KEY,
            "{label} must share installed z12 parent"
        );
        let anchor_tile = planet_imagery_tile_at(WITNESS_SITE_LAT, lon, expected_zoom)
            .expect("anchor tile");
        println!(
            "WorldCover motion demand {label}: requested_zoom=z{} demand_key={} anchor_tile={} parent_z12={}",
            plan.zoom, plan.key, anchor_tile.key, z12.key
        );
        let up = geodetic_up(WITNESS_SITE_LAT, lon);
        let radius = scene.gravity_body_radius_f64();
        host.note_camera_view(scene, up.scale(radius + height_m), spawn_basis.forward);
        let mut saw_resident_parent = false;
        for _ in 0..300 {
            if let Some(pub_) = host.poll_frame(queue, textures, frame) {
                if pub_.window_key.starts_with("worldcover-demand") {
                    tile_publications += 1;
                    println!(
                        "WorldCover motion demand {label} publication: window_key={}",
                        pub_.window_key
                    );
                    assert!(
                        pub_.window_key.contains("imagery/12/"),
                        "installed parent must remain z12 for finer demand: {}",
                        pub_.window_key
                    );
                    saw_resident_parent = true;
                }
            } else if host
                .worldcover_residency()
                .and_then(|wc| wc.published_source_zoom())
                == Some(WITNESS_Z12_SOURCE_ZOOM)
            {
                saw_resident_parent = true;
            }
            if saw_resident_parent {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(
            saw_resident_parent,
            "{label} must reach resident z12 parent publication or residency"
        );
    }
    println!("WorldCover motion tile-demand publications={tile_publications}");

    let mut motion_steps = Vec::new();
    for &east_m in &WITNESS_CONTACT_MOTION_EAST_M {
        if let Some((camera, sphere_altitude)) =
            witness_camera_east_of_spawn(scene, planet, spawn_camera, east_m, WITNESS_AGL_M)
        {
            motion_steps.push((east_m, camera, sphere_altitude));
        }
    }
    assert!(
        motion_steps.len() >= 3,
        "need multiple in-contact motion samples; got {}",
        motion_steps.len()
    );
    println!(
        "WorldCover motion GPU steps (east_m): {:?}",
        motion_steps.iter().map(|s| s.0).collect::<Vec<_>>()
    );

    let mut targets = graph.create_targets(device, hdr_scene, hdr_focus).unwrap();
    let mut frame_profile = crate::gfx::frame_profile::FrameProfile::new(device, queue)
        .expect("AIR_FRAME_PROFILE=1 and timestamp queries required for motion pass attribution");
    let direct_stages_supported = frame_profile.direct_stage_detail_enabled();
    if direct_stages_supported {
        println!("WorldCover motion direct stages: inside-pass GPU timestamps enabled");
    } else {
        println!(
            "WorldCover motion direct stages: unavailable (adapter lacks TIMESTAMP_QUERY_INSIDE_PASSES)"
        );
    }

    let mut timing_reports = Vec::new();
    let mode_schedule: Vec<(MotionTimingMode, String)> = motion_steps
        .iter()
        .enumerate()
        .map(|(pose_index, step)| {
            (
                MotionTimingMode::StationaryAtPose(pose_index),
                format!("stationary_pose_east_m={:.0}", step.0),
            )
        })
        .chain(std::iter::once((
            MotionTimingMode::Traverse,
            "motion_traverse_five_poses".to_owned(),
        )))
        .collect();

    let spawn_stationary_view =
        witness_view_state(scene, spawn_camera, spawn_basis, spawn_sphere_altitude);

    for (mode, label) in mode_schedule {
        let mut report = MotionTimingReport {
            label: label.clone(),
            sample_frames: MOTION_TIMING_SAMPLES,
            ..Default::default()
        };
        let mut profile_labels = Vec::with_capacity(MOTION_TIMING_SAMPLES as usize);
        let mut gpu_intervals = Vec::with_capacity(MOTION_TIMING_SAMPLES as usize);

        let pose_index = match mode {
            MotionTimingMode::StationaryAtPose(index) => index,
            MotionTimingMode::Traverse => 0,
        };
        let pose_step = &motion_steps[pose_index];
        let pose_basis = pose_step.1.basis_for_scene(scene);
        let pose_view =
            witness_view_state(scene, &pose_step.1, &pose_basis, pose_step.2);
        let pose_shift = shift_scene_upload(scene, &pose_step.1, buffers, queue);
        let pose_body_rel = pose_step.1.pos.sub(scene.body_center_world());
        host.note_camera_view(scene, pose_body_rel, pose_basis.forward);
        let _ = host.poll_frame(queue, textures, frame);

        let stationary_pose_captured = if matches!(mode, MotionTimingMode::StationaryAtPose(_)) {
            let capture_start = std::time::Instant::now();
            let captured = graph
                .trace()
                .capture_view(device, frame, &pose_view, buffers, textures)
                .unwrap();
            report.cpu_capture_ms.push(capture_start.elapsed().as_secs_f64() * 1000.0);
            Some(captured)
        } else {
            None
        };

        for index in 0..MOTION_TIMING_WARMUP + MOTION_TIMING_SAMPLES {
            let measure = index >= MOTION_TIMING_WARMUP;
            let pose_index = match mode {
                MotionTimingMode::StationaryAtPose(index) => index,
                MotionTimingMode::Traverse => index as usize % motion_steps.len(),
            };
            let step = &motion_steps[pose_index];
            let mut shift = pose_shift;
            let mut traverse_captured = None;
            if let MotionTimingMode::Traverse = mode {
                let capture_start = std::time::Instant::now();
                shift = shift_scene_upload(scene, &step.1, buffers, queue);
                let basis = step.1.basis_for_scene(scene);
                let view = witness_view_state(scene, &step.1, &basis, step.2);
                let body_rel = step.1.pos.sub(scene.body_center_world());
                host.note_camera_view(scene, body_rel, basis.forward);
                if let Some(pub_) = host.poll_frame(queue, textures, frame) {
                    if pub_.window_key.starts_with("worldcover-demand") {
                        report.publication_count += 1;
                    }
                }
                traverse_captured = Some(
                    graph
                        .trace()
                        .capture_view(device, frame, &view, buffers, textures)
                        .unwrap(),
                );
                if measure {
                    report
                        .cpu_capture_ms
                        .push(capture_start.elapsed().as_secs_f64() * 1000.0);
                }
            }
            let captured = match mode {
                MotionTimingMode::StationaryAtPose(_) => {
                    stationary_pose_captured.as_ref().expect("pose capture")
                }
                MotionTimingMode::Traverse => traverse_captured.as_ref().expect("traverse capture"),
            };

            let encode_start = std::time::Instant::now();
            let profile_slot = if measure {
                if frame_profile.begin_raw_gpu_intervals().is_none() {
                    let pending = profile_labels.len() - gpu_intervals.len();
                    gpu_intervals.extend(motion_profile_drain_batch(
                        &mut frame_profile, device, pending,
                    ));
                }
                frame_profile
                    .begin_raw_gpu_intervals()
                    .expect("drained frame-profile slot")
            } else {
                usize::MAX
            };
            let mut encoder = device.create_command_encoder(&Default::default());
            if measure {
                frame_profile.stamp(&mut encoder, 0);
            }
            buffers
                .encode_surface_rebase(&device, &mut encoder, [shift[0], shift[1], shift[2]])
                .unwrap();
            if measure {
                graph
                    .encode_profiled(
                        device,
                        &mut encoder,
                        captured,
                        &mut targets,
                        FrameOptions::default(),
                        None,
                        Some(&frame_profile),
                    )
                    .unwrap();
                frame_profile.stamp(&mut encoder, 10);
                frame_profile.stamp(&mut encoder, 11);
                frame_profile.resolve(&mut encoder, profile_slot);
            } else {
                graph
                    .encode(
                        device,
                        &mut encoder,
                        captured,
                        &mut targets,
                        FrameOptions::default(),
                    )
                    .unwrap();
            }
            queue.submit([encoder.finish()]);
            if measure {
                report
                    .cpu_encode_submit_ms
                    .push(encode_start.elapsed().as_secs_f64() * 1000.0);
                let profile_label = format!("{label} east_m={:.0}", step.0);
                frame_profile.submitted(profile_slot, &profile_label);
                profile_labels.push(profile_label);
            }
        }

        let pending = profile_labels.len() - gpu_intervals.len();
        gpu_intervals.extend(motion_profile_drain_batch(
            &mut frame_profile,
            device,
            pending,
        ));
        record_motion_gpu_pass_samples(&mut report, &gpu_intervals, direct_stages_supported);
        assert_eq!(
            profile_labels.len(),
            MOTION_TIMING_SAMPLES as usize,
            "{label} profile labels"
        );
        if direct_stages_supported {
            let finite_stage_samples = report
                .direct_prepare_ms
                .iter()
                .filter(|v| v.is_finite())
                .count();
            assert!(
                finite_stage_samples == MOTION_TIMING_SAMPLES as usize,
                "{label} expected direct stage intervals for every sample, got {finite_stage_samples}"
            );
        }
        finish_motion_timing_report(&report, direct_stages_supported);
        timing_reports.push(report);
    }

    let stationary_total_p95 = percentile_ms(
        timing_reports
            .iter()
            .filter(|r| r.label.starts_with("stationary_pose_"))
            .flat_map(|r| r.gpu_total_ms.clone())
            .collect(),
        0.95,
    );
    let traverse_report = timing_reports
        .iter()
        .find(|r| r.label == "motion_traverse_five_poses")
        .expect("traverse timing report");
    let traverse_total_p95 = percentile_ms(traverse_report.gpu_total_ms.clone(), 0.95);
    let traverse_trace_p95 = percentile_ms(traverse_report.gpu_trace_ms.clone(), 0.95);
    let traverse_direct_p95 = percentile_ms(traverse_report.gpu_direct_ms.clone(), 0.95);
    let traverse_atmosphere_p95 = percentile_ms(traverse_report.gpu_atmosphere_ms.clone(), 0.95);
    let stationary_trace_p95 = percentile_ms(
        timing_reports
            .iter()
            .filter(|r| r.label.starts_with("stationary_pose_"))
            .flat_map(|r| r.gpu_trace_ms.clone())
            .collect(),
        0.95,
    );
    let stationary_direct_p95 = percentile_ms(
        timing_reports
            .iter()
            .filter(|r| r.label.starts_with("stationary_pose_"))
            .flat_map(|r| r.gpu_direct_ms.clone())
            .collect(),
        0.95,
    );
    let stationary_atmosphere_p95 = percentile_ms(
        timing_reports
            .iter()
            .filter(|r| r.label.starts_with("stationary_pose_"))
            .flat_map(|r| r.gpu_atmosphere_ms.clone())
            .collect(),
        0.95,
    );
    let cpu_capture_delta_p95 = percentile_ms(traverse_report.cpu_capture_ms.clone(), 0.95)
        - percentile_ms(
            timing_reports
                .iter()
                .filter(|r| r.label.starts_with("stationary_pose_"))
                .flat_map(|r| r.cpu_capture_ms.clone())
                .collect(),
            0.95,
        );
    println!(
        "WorldCover motion pass attribution: stationary_poses_gpu_total_p95_ms={stationary_total_p95:.3} traverse_gpu_total_p95_ms={traverse_total_p95:.3} delta_total_p95_ms={:.3} publications_during_timing={} trace_p95_delta_ms={:.3} direct_p95_delta_ms={:.3} atmosphere_p95_delta_ms={:.3} cpu_capture_p95_delta_ms={cpu_capture_delta_p95:.3}",
        traverse_total_p95 - stationary_total_p95,
        timing_reports.iter().map(|r| r.publication_count).sum::<u32>(),
        traverse_trace_p95 - stationary_trace_p95,
        traverse_direct_p95 - stationary_direct_p95,
        traverse_atmosphere_p95 - stationary_atmosphere_p95,
    );

    let restored_shift = shift_scene_upload(scene, spawn_camera, buffers, queue);
    let mut restore = device.create_command_encoder(&Default::default());
    buffers
        .encode_surface_rebase(device, &mut restore, restored_shift)
        .unwrap();
    queue.submit([restore.finish()]);
    let restored = render_primary_center_capture(
        device, queue, graph, buffers, textures, hdr_scene, hdr_focus, frame,
        &spawn_stationary_view,
    );
    let hit_l1 = hit0_distance_l1(&baseline_capture.hit0, &restored.hit0);
    assert!(
        hit_l1 < 1.0e-6,
        "stationary hit after motion must match the initial hit: {}",
        hit_l1
    );

    let outside_lon = WITNESS_TILE_LON_MAX + 0.12;
    let outside_plan = plan_detail_imagery_demand(WITNESS_SITE_LAT, outside_lon, WITNESS_AGL_M)
        .expect("outside parent demand");
    let outside_z12 = planet_imagery_tile_at(WITNESS_SITE_LAT, outside_lon, WITNESS_Z12_SOURCE_ZOOM)
        .expect("outside z12");
    assert_ne!(
        outside_z12.key, WITNESS_Z12_TILE_KEY,
        "fallback probe must leave admitted Alps parent tile"
    );
    println!(
        "WorldCover motion fallback preflight: outside_lon={outside_lon} demand_key={} outside_z12={}",
        outside_plan.key, outside_z12.key
    );
    let up = geodetic_up(WITNESS_SITE_LAT, outside_lon);
    let radius = scene.gravity_body_radius_f64();
    host.note_camera_view(scene, up.scale(radius + WITNESS_AGL_M), spawn_basis.forward);
    for _ in 0..120 {
        let _ = host.poll_frame(queue, textures, frame);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    let wc_phase = host
        .worldcover_residency()
        .map(|wc| wc.phase().clone())
        .unwrap_or(WorldcoverResidencyPhase::Fallback);
    assert!(
        !matches!(&wc_phase, WorldcoverResidencyPhase::Resident { demand_key } if demand_key.contains(WITNESS_Z12_TILE_KEY)),
        "outside parent must not retain Alps z12 resident: {wc_phase:?}"
    );

    let high_up = geodetic_up(WITNESS_SITE_LAT, WITNESS_TILE_LON_MIN);
    host.note_camera_view(
        scene,
        high_up.scale(radius + WORLD_COVER_FALLBACK_HEIGHT_M),
        spawn_basis.forward,
    );
    for _ in 0..60 {
        let _ = host.poll_frame(queue, textures, frame);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert_eq!(
        host.worldcover_residency()
            .map(|wc| wc.phase())
            .unwrap_or(&WorldcoverResidencyPhase::Fallback),
        &WorldcoverResidencyPhase::Fallback,
        "above WorldCover detail limit must restore fallback"
    );
    assert!(
        host.worldcover_residency()
            .and_then(|wc| wc.published_source_zoom())
            .is_none(),
        "high altitude must drop WorldCover source zoom"
    );
    println!("WorldCover motion QA complete: tile_publications={tile_publications}");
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
