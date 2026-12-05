//! Native indexed BMNG publication: CPU path always; GPU HDR witness opt-in.

use crate::constants::BODY_RADIUS;
use crate::gfx::{
    indexed_bmng_imagery_residency_host::{
        bmng_terrain_array_layer_count_for_scene, IndexedBmngImageryResidencyHost,
    },
    initialization::{native_bmng_data_root, native_packaged_imagery_root},
    textures::{
        bmng_terrain_array_layer_count, native_bmng_cross_level_blend_active,
        TERRAIN_IMAGERY_ARRAY_LAYERS,
    },
    pro_frame::{FrameOptions, ProFrameGraph},
    pro_resources,
    pro_transport::ProTransportPass,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    shader_progress::ShaderProgress,
    textures::SceneTextures,
    uniforms::{FrameState, OrbitalCoordinates, ViewState},
};
use crate::math::{ball_camera_basis, surface_frame, Vec3};
use crate::scene::{pack_scene_gpu, ActiveScene, GameSceneKind};
use crate::world::earth_spawn_imagery::{CpuRgbaAtlas, SPAWN_ATLAS_SIZE, SPAWN_TERRAIN_TILE};
use crate::world::indexed_bmng_imagery::{
    admit_indexed_bmng_window_atlas, admit_indexed_bmng_z7_window_atlas, imagery_window_at_z7,
    indexed_bmng_pack_root_rel, indexed_bmng_window_at, IndexedBmngZ7WindowAtlas,
};
use crate::world::indexed_bmng_imagery_residency::ResidencyPhase;
use crate::world::indexed_bmng_imagery_residency::{
    body_fixed_geodetic_degrees, bmng_cross_level_weight_from_blend,
    bmng_primary_physical_from_blend, indexed_imagery_demand_zoom, pack_bmng_terrain_blend,
};
use std::time::{Duration, Instant};
const WIDTH: u32 = 17;
const HEIGHT: u32 = 13;
/// Strong cross-LOD HDR witness nadir (verified offline contrast z7/z6).
const CROSS_HDR_LAT: f64 = 23.228;
const CROSS_HDR_LON: f64 = 2.124;
/// Promoted-primary host witness nadir (z7 east neighbor / parent z6 overlap).
const PROMOTE_WITNESS_LAT: f64 = 23.0;
const PROMOTE_WITNESS_LON: f64 = 1.6;
/// One FP16 ULP near unit-magnitude HDR terrain samples.
const FP16_DISTINGUISHABLE: f32 = 0.0009765625;
const HDR_WITNESS_OFFSETS: [(i32, i32); 5] = [(0, 0), (-2, 0), (2, 0), (0, -2), (0, 2)];
type HdrWitnessSamples = [[f32; 4]; 5];

fn test_imagery_hosts() -> (std::path::PathBuf, std::path::PathBuf, IndexedBmngImageryResidencyHost) {
    let bmng_root = native_bmng_data_root();
    let packaged_root = native_packaged_imagery_root();
    let host = IndexedBmngImageryResidencyHost::from_roots(&bmng_root, &packaged_root);
    (bmng_root, packaged_root, host)
}

fn rebind_readback_requested_backend() -> wgpu::Backends {
    match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    }
}

fn require_rebind_readback_bmng_data_root() {
    std::env::var("AIR_NATIVE_BMNG_DATA_ROOT")
        .expect("explicit BMNG data root required for rebind readback witness");
}

fn assert_rebind_readback_adapter_backend(requested: wgpu::Backends, adapter: &wgpu::Adapter) {
    let adapter_info = adapter.get_info();
    println!(
        "BMNG rebind readback adapter: {:?} backend={:?}",
        adapter_info,
        adapter_info.backend
    );
    let expected = match requested {
        wgpu::Backends::VULKAN => wgpu::Backend::Vulkan,
        wgpu::Backends::DX12 => wgpu::Backend::Dx12,
        _ => panic!("AIR_GPU_BACKEND must be vulkan or dx12"),
    };
    assert_eq!(
        adapter_info.backend,
        expected,
        "adapter backend must match AIR_GPU_BACKEND"
    );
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
fn native_bmng_default_texture_array_is_single_layer() {
    assert_eq!(bmng_terrain_array_layer_count(), TERRAIN_IMAGERY_ARRAY_LAYERS);
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter for layer contract");
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let (_, _, host) = test_imagery_hosts();
    let textures = host.bootstrap_textures(&device, &queue);
    assert_eq!(textures.terrain_texture().depth_or_array_layers(), 1);

    let planet = ActiveScene::new(GameSceneKind::Planet);
    let orbit = ActiveScene::new(GameSceneKind::Orbit);
    let lab = ActiveScene::new(GameSceneKind::LabRoom);
    let pack = host.residency().pack_installed();
    let earth_layers = bmng_terrain_array_layer_count_for_scene(&planet, pack);
    let orbit_layers = bmng_terrain_array_layer_count_for_scene(&orbit, pack);
    assert_eq!(bmng_terrain_array_layer_count_for_scene(&lab, pack), 1);
    if native_bmng_cross_level_blend_active() && pack {
        assert_eq!(earth_layers, 2);
        assert_eq!(orbit_layers, 2);
        let scoped =
            host.bootstrap_textures_for_scene(&device, &queue, Some(&planet));
        assert_eq!(scoped.terrain_texture().depth_or_array_layers(), earth_layers);
    } else {
        assert_eq!(earth_layers, 1);
        assert_eq!(orbit_layers, 1);
    }

    let two_layer_fixture =
        crate::gfx::textures::SceneTextures::minimal_with_array_layers(&device, &queue, 2);
    assert_eq!(
        two_layer_fixture.terrain_texture().depth_or_array_layers(),
        2
    );
}

#[test]
#[ignore = "Explicit BMNG rebind readback; AIR_NATIVE_BMNG_DATA_ROOT with installed pyramid and AIR_GPU_BACKEND=vulkan or dx12"]
fn native_rebind_after_texture_swap_single_layer_clears_cross_blend_tail() {
    require_rebind_readback_bmng_data_root();
    let backend = rebind_readback_requested_backend();
    let (bmng_root, _packaged, mut host) = test_imagery_hosts();
    let east_anchor = imagery_window_at_z7(23.0, 1.6).expect("east anchor");
    let atlas = admit_indexed_bmng_z7_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        east_anchor.x0,
        east_anchor.y0,
    )
    .expect("installed BMNG z7 atlas at explicit data root");
    let witness = atlas.rgba.pixels[0..4].to_vec();
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter for single-layer rebind");
    assert_rebind_readback_adapter_backend(backend, &adapter);
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let old_textures = host.bootstrap_textures(&device, &queue);
    let mut frame = FrameState::default();
    frame.apply_planet_scene();
    host.publish_cpu_atlas(
        &queue,
        &old_textures,
        &mut frame,
        &atlas.rgba,
        atlas.terrain_tile,
        &atlas.window_key,
    );
    let fresh = SceneTextures::minimal_with_array_layers(&device, &queue, 1);
    assert_eq!(fresh.terrain_texture().depth_or_array_layers(), 1);
    host.rebind_after_texture_swap(&queue, &fresh, &mut frame);
    assert_eq!(frame.bmng_terrain_blend, [0.0; 4]);
    assert_eq!(frame.bmng_terrain_secondary_bounds, [0.0; 4]);
    assert_eq!(frame.terrain_tile, atlas.terrain_tile);
    let texel = read_bmng_terrain_texel_rgba8(
        &device,
        &queue,
        fresh.terrain_texture(),
        0,
        0,
        0,
    );
    assert_eq!(&texel, witness.as_slice());
    println!(
        "PASS native bmng-rebind-readback {:?}: single-layer cross-blend tail cleared and layer0 texel witness; numeric GPU readback only, not visual acceptance",
        adapter.get_info().backend
    );
}

#[test]
#[ignore = "Explicit promoted-primary rebind readback; AIR_NATIVE_BMNG_DATA_ROOT, AIR_BMNG_TERRAIN_BLEND=1, AIR_NATIVE_BMNG_CROSS_LEVEL_BLEND=1, installed pack, AIR_GPU_BACKEND=vulkan or dx12"]
fn native_rebind_after_texture_swap_promoted_primary_targets_physical_layer_one() {
    if !native_bmng_cross_level_blend_active() {
        panic!("Set AIR_BMNG_TERRAIN_BLEND=1 and AIR_NATIVE_BMNG_CROSS_LEVEL_BLEND=1");
    }
    require_rebind_readback_bmng_data_root();
    let backend = rebind_readback_requested_backend();
    let (bmng_root, _, mut host) = test_imagery_hosts();
    assert!(
        host.residency().pack_installed(),
        "installed indexed BMNG pack required for promoted-primary rebind readback"
    );
    let z7_anchor =
        imagery_window_at_z7(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON).expect("z7 cross anchor");
    let z7 = admit_indexed_bmng_z7_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        z7_anchor.x0,
        z7_anchor.y0,
    )
    .expect("promoted-primary z7 atlas at explicit data root");
    let z6_anchor =
        indexed_bmng_window_at(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON, 6).expect("z6 parent anchor");
    let z6 = admit_indexed_bmng_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        6,
        z6_anchor.x0,
        z6_anchor.y0,
    )
    .expect("promoted-primary z6 atlas at explicit data root");
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter for promoted-primary rebind");
    assert_rebind_readback_adapter_backend(backend, &adapter);
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let planet = ActiveScene::new(GameSceneKind::Planet);
    let textures = host.bootstrap_textures_for_scene(&device, &queue, Some(&planet));
    publish_cross_layer_pair(&queue, &textures, &mut host, &z7, &z6);
    host.residency_mut().inject_cross_promote_ready_for_test(
        &z7.window_key,
        &z6.window_key,
        z6.clone(),
    );
    let mut frame = FrameState::default();
    frame.apply_planet_scene();
    let radius = BODY_RADIUS as f32;
    let posting = std::f32::consts::PI * radius / 512.0;
    let foot_z6 = posting / 64.0;
    let optics = crate::gfx::indexed_bmng_imagery_residency_host::BmngCameraOptics {
        nadir_footprint_m: foot_z6,
        body_radius_m: radius,
        camera_height_m: 2_500.0,
    };
    let nadir_relative =
        radial_nadir_body_relative(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON);
    for _ in 0..4 {
        host.note_camera_nadir(&planet, nadir_relative, Some(optics));
    }
    assert!(
        host
            .poll_frame(&planet, &queue, &textures, &mut frame, Some(optics))
            .is_some(),
        "promotion to physical primary 1"
    );
    assert_eq!(host.residency().bmng_primary_physical_layer(), 1);
    let witness = host
        .residency()
        .current_layer0_upload()
        .expect("resident z6 atlas")
        .0
        .pixels[0..4]
        .to_vec();

    let fresh = SceneTextures::minimal_with_array_layers(&device, &queue, 2);
    assert_eq!(fresh.terrain_texture().depth_or_array_layers(), 2);
    host.rebind_after_texture_swap(&queue, &fresh, &mut frame);
    assert_eq!(frame.bmng_terrain_blend, pack_bmng_terrain_blend(0.0, 1));
    assert_eq!(bmng_primary_physical_from_blend(frame.bmng_terrain_blend), 1);
    assert_eq!(frame.bmng_terrain_secondary_bounds, [0.0; 4]);
    assert_eq!(frame.terrain_tile, z6.terrain_tile);

    let primary_texel = read_bmng_terrain_texel_rgba8(
        &device,
        &queue,
        fresh.terrain_texture(),
        1,
        0,
        0,
    );
    let inactive_texel = read_bmng_terrain_texel_rgba8(
        &device,
        &queue,
        fresh.terrain_texture(),
        0,
        0,
        0,
    );
    assert_eq!(&primary_texel, witness.as_slice(), "resident on layer 1");
    assert_eq!(
        inactive_texel,
        [128, 128, 255, 255],
        "fresh inactive layer keeps placeholder seed"
    );
    assert_ne!(primary_texel, inactive_texel);
    println!(
        "PASS native bmng-rebind-readback {:?}: promoted-primary physical layer 1 rebind and dual-layer texel witnesses; numeric GPU readback only, not visual acceptance",
        adapter.get_info().backend
    );
}

#[test]
fn native_cross_mid_band_note_interest_and_poll_frame_no_extra_decode() {
    if !native_bmng_cross_level_blend_active() {
        return;
    }
    let (_, _, mut host) = test_imagery_hosts();
    if !host.residency().pack_installed() {
        return;
    }
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter for cross mid-band CPU witness");
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let planet = ActiveScene::new(GameSceneKind::Planet);
    let textures = host.bootstrap_textures_for_scene(&device, &queue, Some(&planet));
    assert_eq!(textures.terrain_texture().depth_or_array_layers(), 2);
    let cross_z7 =
        imagery_window_at_z7(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON).expect("Sahara cross z7");
    assert_eq!(
        (cross_z7.x0, cross_z7.y0),
        (128, 47),
        "injected cross tile at {PROMOTE_WITNESS_LAT}N {PROMOTE_WITNESS_LON}E"
    );
    let z7_lon_step = 180.0 / 128.0;
    let primary_z7 = imagery_window_at_z7(
        PROMOTE_WITNESS_LAT,
        PROMOTE_WITNESS_LON - z7_lon_step,
    )
    .expect("Sahara primary z7 west neighbor");
    assert_eq!(
        (primary_z7.x0, primary_z7.y0),
        (127, 47),
        "injected primary west of cross z7"
    );
    let z6_anchor = indexed_bmng_window_at(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON, 6)
        .expect("Sahara z6 parent for cross pair");
    host.residency_mut().inject_cross_visible_pair_for_test(
        &primary_z7.window_key,
        &cross_z7.window_key,
        true,
    );
    let radius = BODY_RADIUS as f32;
    let posting = std::f32::consts::PI * radius / 512.0;
    let foot_pub_z7 = posting / 128.0;
    let optics = crate::gfx::indexed_bmng_imagery_residency_host::BmngCameraOptics {
        nadir_footprint_m: foot_pub_z7,
        body_radius_m: radius,
        camera_height_m: 2_500.0,
    };
    let nadir_relative =
        radial_nadir_body_relative(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON);
    let mut frame = FrameState::default();
    frame.apply_planet_scene();
    for _ in 0..4 {
        host.note_camera_nadir(&planet, nadir_relative, Some(optics));
    }
    let (witness_lat, witness_lon) =
        body_fixed_geodetic_degrees(nadir_relative).expect("witness body-relative geodetic");
    let demand_zoom = indexed_imagery_demand_zoom(
        f64::from(optics.camera_height_m),
        f64::from(foot_pub_z7),
        f64::from(radius),
        Some(7),
    );
    assert_eq!(demand_zoom, 7, "z7 posting selects demand zoom 7");
    let demand_z7 = indexed_bmng_window_at(witness_lat, witness_lon, demand_zoom)
        .expect("witness demand z7 window");
    assert!(
        demand_z7.window_key == primary_z7.window_key
            || demand_z7.window_key == cross_z7.window_key,
        "demand {:?} inside injected z7 pair",
        demand_z7.window_key
    );
    let demand_z6 = indexed_bmng_window_at(witness_lat, witness_lon, 6).expect("witness z6 parent");
    assert_eq!(demand_z6.window_key, z6_anchor.window_key);
    assert!(!host.residency().decode_scheduled_for_test());
    let _ = host.poll_frame(&planet, &queue, &textures, &mut frame, Some(optics));
    assert!(
        bmng_cross_level_weight_from_blend(frame.bmng_terrain_blend).abs() < 1.0e-4,
        "mid-band steady weight"
    );
    assert_eq!(bmng_primary_physical_from_blend(frame.bmng_terrain_blend), 0);
}

#[test]
fn native_promoted_primary_replace_resident_publishes_physical_layer_one() {
    if !native_bmng_cross_level_blend_active() {
        return;
    }
    let (bmng_root, _, mut host) = test_imagery_hosts();
    assert!(
        host.residency().pack_installed(),
        "installed indexed BMNG pack required for promoted-primary witness"
    );
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => wgpu::Backends::VULKAN | wgpu::Backends::DX12,
    };
    let z7_anchor =
        imagery_window_at_z7(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON).expect("z7 cross anchor");
    let z7 = admit_indexed_bmng_z7_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        z7_anchor.x0,
        z7_anchor.y0,
    )
    .expect("promoted-primary z7 atlas");
    let z6_anchor =
        indexed_bmng_window_at(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON, 6).expect("z6 parent anchor");
    let z6 = admit_indexed_bmng_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        6,
        z6_anchor.x0,
        z6_anchor.y0,
    )
    .expect("promoted-primary z6 atlas");
    let z6_cols = 1u32 << (6 + 1);
    let adjacent_x0 = (z6_anchor.x0 + 1) % z6_cols;
    let adjacent_atlas = admit_indexed_bmng_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        6,
        adjacent_x0,
        z6_anchor.y0,
    )
    .expect("promoted-primary adjacent z6 atlas");
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("adapter for promoted primary");
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let planet = ActiveScene::new(GameSceneKind::Planet);
    let textures = host.bootstrap_textures_for_scene(&device, &queue, Some(&planet));
    publish_cross_layer_pair(&queue, &textures, &mut host, &z7, &z6);
    host.residency_mut().inject_cross_promote_ready_for_test(
        &z7.window_key,
        &z6.window_key,
        z6.clone(),
    );
    let mut frame = FrameState::default();
    frame.apply_planet_scene();
    let radius = BODY_RADIUS as f32;
    let posting = std::f32::consts::PI * radius / 512.0;
    let foot_z6 = posting / 64.0;
    let optics = crate::gfx::indexed_bmng_imagery_residency_host::BmngCameraOptics {
        nadir_footprint_m: foot_z6,
        body_radius_m: radius,
        camera_height_m: 2_500.0,
    };
    let nadir_relative =
        radial_nadir_body_relative(PROMOTE_WITNESS_LAT, PROMOTE_WITNESS_LON);
    for _ in 0..4 {
        host.note_camera_nadir(&planet, nadir_relative, Some(optics));
    }
    assert!(
        host
            .poll_frame(&planet, &queue, &textures, &mut frame, Some(optics))
            .is_some(),
        "z7→z6 promotion publication at z6 posting"
    );
    assert_eq!(
        frame.bmng_terrain_blend,
        pack_bmng_terrain_blend(0.0, 1)
    );
    assert_eq!(bmng_primary_physical_from_blend(frame.bmng_terrain_blend), 1);
    assert_eq!(
        host.residency().phase(),
        &ResidencyPhase::Resident {
            window_key: z6.window_key.clone(),
        }
    );
    assert_eq!(host.residency().bmng_primary_physical_layer(), 1);

    for _ in 0..4 {
        host.note_camera_nadir(&planet, nadir_relative, Some(optics));
    }
    let (witness_lat, witness_lon) =
        body_fixed_geodetic_degrees(nadir_relative).expect("witness body-relative geodetic");
    let demand_zoom = indexed_imagery_demand_zoom(
        f64::from(optics.camera_height_m),
        f64::from(foot_z6),
        f64::from(radius),
        Some(6),
    );
    assert_eq!(demand_zoom, 6, "z6 posting selects demand zoom 6");
    let demand_anchor = indexed_bmng_window_at(witness_lat, witness_lon, demand_zoom)
        .expect("witness demand z6 window");
    assert_eq!(demand_anchor.window_key, z6.window_key);
    assert_eq!(
        (demand_anchor.x0, demand_anchor.y0),
        (z6_anchor.x0, z6_anchor.y0)
    );
    let idle_deadline = Instant::now() + Duration::from_secs(60);
    while host.residency().decode_scheduled_for_test() && Instant::now() < idle_deadline {
        host.residency_mut()
            .pump_pending_decode_worker(&bmng_root);
        std::thread::sleep(Duration::from_millis(5));
    }
    let _ = host.poll_frame(&planet, &queue, &textures, &mut frame, Some(optics));
    assert!(
        !host.residency().decode_scheduled_for_test(),
        "steady promoted witness must not schedule decode"
    );
    assert_eq!(bmng_primary_physical_from_blend(frame.bmng_terrain_blend), 1);

    let step = 180.0 / (1u32 << 6) as f64;
    let half = step * 0.5;
    let adj_lon = -180.0 + f64::from(adjacent_x0) * step + half;
    let adj_lat = 90.0 - f64::from(z6_anchor.y0) * step - half;
    let adjacent_relative = radial_nadir_body_relative(adj_lat, adj_lon);
    let (adj_geo_lat, adj_geo_lon) =
        body_fixed_geodetic_degrees(adjacent_relative).expect("adjacent body-relative geodetic");
    let expected_adjacent_key = format!("imagery-window/6/{adjacent_x0}/{}", z6_anchor.y0);
    let adjacent_demand = indexed_bmng_window_at(adj_geo_lat, adj_geo_lon, demand_zoom)
        .expect("adjacent demand z6 window");
    assert_eq!(adjacent_demand.window_key, expected_adjacent_key);
    host.note_camera_nadir(&planet, adjacent_relative, Some(optics));
    let publish_deadline = Instant::now() + Duration::from_secs(60);
    let mut adjacent_key = None;
    while Instant::now() < publish_deadline {
        host.note_camera_nadir(&planet, adjacent_relative, Some(optics));
        if let Some(pub_) = host.poll_frame(&planet, &queue, &textures, &mut frame, Some(optics)) {
            adjacent_key = Some(pub_.window_key);
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let adjacent_key = adjacent_key.expect("adjacent same-z6 ReplacePrimaryLayer0 publication");
    assert_eq!(adjacent_key, expected_adjacent_key);
    assert_eq!(
        frame.bmng_terrain_blend,
        pack_bmng_terrain_blend(0.0, 1),
        "idle blend preserves physical primary 1"
    );
    assert_eq!(bmng_primary_physical_from_blend(frame.bmng_terrain_blend), 1);
    assert_eq!(
        frame.terrain_tile,
        adjacent_atlas.terrain_tile,
        "uniform terrain_tile follows adjacent resident bounds"
    );
    assert_eq!(host.residency().bmng_primary_physical_layer(), 1);
}

#[test]
#[ignore = "Requires AIR_NATIVE_BMNG_DATA_ROOT, cross-LOD env flags, AIR_GPU_BACKEND=vulkan or dx12"]
fn native_cross_level_two_layer_hdr_center_weighted() {
    if !native_bmng_cross_level_blend_active() {
        panic!("Set AIR_BMNG_TERRAIN_BLEND=1 and AIR_NATIVE_BMNG_CROSS_LEVEL_BLEND=1");
    }
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    std::env::var("AIR_NATIVE_BMNG_DATA_ROOT")
        .expect("explicit BMNG data root required for cross HDR witness");
    let (bmng_root, _, mut host) = test_imagery_hosts();

    let anchor = imagery_window_at_z7(CROSS_HDR_LAT, CROSS_HDR_LON).expect("cross HDR window");
    assert_eq!(
        (anchor.x0, anchor.y0),
        (129, 46),
        "z7 window at {CROSS_HDR_LAT}N {CROSS_HDR_LON}E"
    );
    assert_eq!(anchor.window_key, "imagery-window/7/129/46");
    let z7 = admit_indexed_bmng_z7_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        anchor.x0,
        anchor.y0,
    )
    .expect("z7 atlas");
    let z6_anchor =
        crate::world::indexed_bmng_imagery::indexed_bmng_window_at(CROSS_HDR_LAT, CROSS_HDR_LON, 6)
            .expect("z6 anchor");
    assert_eq!(
        (z6_anchor.x0, z6_anchor.y0),
        (64, 23),
        "z6 window at cross HDR nadir"
    );
    assert_eq!(z6_anchor.window_key, "imagery-window/6/64/23");
    let z6 = crate::world::indexed_bmng_imagery::admit_indexed_bmng_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        6,
        z6_anchor.x0,
        z6_anchor.y0,
    )
    .expect("z6 atlas");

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
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: ProTransportPass::required_features(),
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let planet = ActiveScene::new(GameSceneKind::Planet);
    let textures = host.bootstrap_textures_for_scene(&device, &queue, Some(&planet));
    let (graph, buffers, scene, focus) = cross_hdr_render_graph(&device, &queue);
    let view = radial_nadir_view(CROSS_HDR_LAT, CROSS_HDR_LON);
    let cross_frame = |blend: [f32; 4]| {
        let primary = bmng_primary_physical_from_blend(blend);
        let mut frame = FrameState::default();
        frame.apply_planet_scene();
        frame.gravity_body_radius = BODY_RADIUS as f32;
        frame.terrain_tile = if primary == 0 {
            z7.terrain_tile
        } else {
            z6.terrain_tile
        };
        frame.bmng_terrain_blend = blend;
        frame.bmng_terrain_secondary_bounds = if primary == 0 {
            z6.terrain_tile
        } else {
            z7.terrain_tile
        };
        frame.render_width = WIDTH as f32;
        frame.render_height = HEIGHT as f32;
        frame.fov = 75.0;
        frame
    };

    println!("cross-hdr-oracle: real-asset");
    publish_cross_layer_pair(&queue, &textures, &mut host, &z7, &z6);
    let z7_only = render_hdr_witness(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &cross_frame(pack_bmng_terrain_blend(0.0, 0)),
        &view,
    );
    let z6_only = render_hdr_witness(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &cross_frame(pack_bmng_terrain_blend(0.0, 1)),
        &view,
    );
    let midpoint = render_hdr_witness(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &cross_frame(pack_bmng_terrain_blend(0.5, 0)),
        &view,
    );
    assert_cross_blend_midpoint_oracle(&z7_only, &z6_only, &midpoint, "real-asset");

    host.residency_mut().inject_cross_promote_ready_for_test(
        &z7.window_key,
        &z6.window_key,
        z6.clone(),
    );
    let radius = BODY_RADIUS as f32;
    let posting = std::f32::consts::PI * radius / 512.0;
    let foot_z6 = posting / 64.0;
    let optics = crate::gfx::indexed_bmng_imagery_residency_host::BmngCameraOptics {
        nadir_footprint_m: foot_z6,
        body_radius_m: radius,
        camera_height_m: 2_500.0,
    };
    let nadir_relative = radial_nadir_body_relative(CROSS_HDR_LAT, CROSS_HDR_LON);
    let mut promote_frame = cross_frame(pack_bmng_terrain_blend(0.0, 0));
    for _ in 0..4 {
        host.note_camera_nadir(&planet, nadir_relative, Some(optics));
    }
    assert!(host
        .poll_frame(&planet, &queue, &textures, &mut promote_frame, Some(optics))
        .is_some());
    assert_eq!(
        bmng_primary_physical_from_blend(promote_frame.bmng_terrain_blend),
        1,
        "host promotion at z6 footprint"
    );
    assert!(
        bmng_cross_level_weight_from_blend(promote_frame.bmng_terrain_blend).abs() < 1.0e-4,
        "promoted endpoint idle weight"
    );
    let host_promoted = render_hdr_witness(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &promote_frame,
        &view,
    );
    let promote_gap = hdr_witness_max_rgb_distance(&host_promoted, &z6_only);
    assert!(
        promote_gap < FP16_DISTINGUISHABLE * 4.0,
        "host-promoted z6 endpoint matches manual z6-only: gap={promote_gap}"
    );

    println!("cross-hdr-oracle: synthetic-contrast");
    let shared_tile = z7.terrain_tile;
    let synth_a = solid_bmng_atlas(32, 64, 200);
    let synth_b = solid_bmng_atlas(210, 48, 32);
    let mut synth_z7 = z7.clone();
    let mut synth_z6 = z6.clone();
    synth_z7.rgba = synth_a;
    synth_z7.terrain_tile = shared_tile;
    synth_z6.rgba = synth_b;
    synth_z6.terrain_tile = shared_tile;
    publish_cross_layer_pair(&queue, &textures, &mut host, &synth_z7, &synth_z6);
    let syn_z7 = render_hdr_witness(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &cross_frame(pack_bmng_terrain_blend(0.0, 0)),
        &view,
    );
    let syn_z6 = render_hdr_witness(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &cross_frame(pack_bmng_terrain_blend(0.0, 1)),
        &view,
    );
    let syn_mid = render_hdr_witness(
        &device,
        &queue,
        &graph,
        &buffers,
        &textures,
        &scene,
        &focus,
        &cross_frame(pack_bmng_terrain_blend(0.5, 0)),
        &view,
    );
    assert_cross_blend_midpoint_oracle(&syn_z7, &syn_z6, &syn_mid, "synthetic-contrast");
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
    let atlas = admit_indexed_bmng_z7_window_atlas(
        &bmng_root,
        indexed_bmng_pack_root_rel(),
        anchor.x0,
        anchor.y0,
    )
    .expect("installed BMNG at explicit data root");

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

    let textures = host.bootstrap_textures(&device, &queue);
    let progress = ShaderProgress::default();
    let graph =
        pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::WorldDry, &progress)).unwrap();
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

    let view = radial_nadir_view(23.0, 1.6);
    let mut frame = FrameState::default();
    frame.apply_planet_scene();
    frame.gravity_body_radius = BODY_RADIUS as f32;
    if let Some(tile) = host.residency().published_terrain_tile() {
        frame.terrain_tile = tile;
    }
    frame.render_width = WIDTH as f32;
    frame.render_height = HEIGHT as f32;
    frame.fov = 75.0;

    let before_overview = render_hdr_witness(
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
    assert_eq!(frame.terrain_tile, overview_tile);

    host.publish_cpu_atlas(
        &queue,
        &textures,
        &mut frame,
        &atlas.rgba,
        atlas.terrain_tile,
        &atlas.window_key,
    );
    let inside_window = render_hdr_witness(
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
    let pub_endpoint_gap = hdr_witness_max_rgb_distance(&before_overview, &inside_window);
    assert!(
        pub_endpoint_gap > FP16_DISTINGUISHABLE,
        "overview vs published endpoint must exceed FP16: gap={pub_endpoint_gap}"
    );
    assert_eq!(frame.terrain_tile, atlas.terrain_tile);

    host.restore_overview_gpu(&queue, &textures, &mut frame);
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

    let outside_overview = render_hdr_witness(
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
    let restore_gap = hdr_witness_max_rgb_distance(&outside_overview, &before_overview);
    assert!(
        restore_gap < FP16_DISTINGUISHABLE,
        "overview restore must match pre-publish HDR witness: gap={restore_gap}"
    );
}

fn cross_hdr_render_graph(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
) -> (
    ProFrameGraph,
    SceneBuffers,
    wgpu::Texture,
    wgpu::Texture,
) {
    let progress = ShaderProgress::default();
    let graph =
        pollster::block_on(ProFrameGraph::new(device, ShaderProfile::WorldDry, &progress)).unwrap();
    let buffers = SceneBuffers::new_with_water_capability(device, false);
    buffers.upload(queue, &pack_scene_gpu(&[], &[], &[]));
    let scene = pro_resources::image(
        device,
        "bmng-cross-hdr",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        device,
        "bmng-cross-hdr-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    (graph, buffers, scene, focus)
}

fn publish_cross_layer_pair(
    queue: &wgpu::Queue,
    textures: &SceneTextures,
    host: &mut IndexedBmngImageryResidencyHost,
    z7: &IndexedBmngZ7WindowAtlas,
    z6: &IndexedBmngZ7WindowAtlas,
) {
    let mut scratch = FrameState::default();
    host.publish_cpu_atlas(
        queue,
        textures,
        &mut scratch,
        &z7.rgba,
        z7.terrain_tile,
        &z7.window_key,
    );
    let inactive = crate::world::indexed_bmng_imagery_residency::bmng_inactive_physical_layer(0);
    textures
        .publish_bmng_layer(queue, inactive, &z6.rgba)
        .expect("standby layer upload");
}

fn radial_nadir_body_relative(latitude: f64, longitude: f64) -> Vec3 {
    let (_origin, up, _east, _north) = surface_frame(Vec3::ZERO, BODY_RADIUS, latitude, longitude);
    up.scale(BODY_RADIUS as f64 + 2500.0)
}

fn radial_nadir_eye(latitude: f64, longitude: f64) -> Vec3 {
    let body_center = Vec3::new(1e12, -1e12, 1e12);
    let (_origin, up, _east, _north) = surface_frame(body_center, BODY_RADIUS, latitude, longitude);
    body_center.add(up.scale(BODY_RADIUS as f64 + 2500.0))
}

fn radial_nadir_view(latitude: f64, longitude: f64) -> ViewState {
    let body_center = Vec3::new(1e12, -1e12, 1e12);
    let eye = radial_nadir_eye(latitude, longitude);
    let basis = ball_camera_basis(eye, body_center, 0.0, -90.0, 0.0);
    ViewState {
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
    }
}

fn solid_bmng_atlas(red: u8, green: u8, blue: u8) -> CpuRgbaAtlas {
    let pixel = [red, green, blue, 255];
    let pixels = pixel
        .iter()
        .cycle()
        .take(SPAWN_ATLAS_SIZE as usize * SPAWN_ATLAS_SIZE as usize * 4)
        .copied()
        .collect();
    CpuRgbaAtlas {
        pixels,
        width: SPAWN_ATLAS_SIZE,
        height: SPAWN_ATLAS_SIZE,
    }
}

fn hdr_max_rgb_delta(a: [f32; 4], b: [f32; 4]) -> f32 {
    (0..3)
        .map(|i| (a[i] - b[i]).abs())
        .fold(0.0f32, f32::max)
}

fn hdr_witness_max_rgb_distance(a: &HdrWitnessSamples, b: &HdrWitnessSamples) -> f32 {
    a.iter()
        .zip(b.iter())
        .map(|(lhs, rhs)| hdr_max_rgb_delta(*lhs, *rhs))
        .fold(0.0f32, f32::max)
}

fn assert_cross_blend_midpoint_oracle(
    z7_only: &HdrWitnessSamples,
    z6_only: &HdrWitnessSamples,
    midpoint: &HdrWitnessSamples,
    label: &str,
) {
    let endpoint_gap = hdr_witness_max_rgb_distance(z7_only, z6_only);
    assert!(
        endpoint_gap > FP16_DISTINGUISHABLE,
        "{label}: z7-only vs z6-only endpoints must exceed FP16 (gap={endpoint_gap})"
    );
    let mid_to_z7 = hdr_witness_max_rgb_distance(midpoint, z7_only);
    let mid_to_z6 = hdr_witness_max_rgb_distance(midpoint, z6_only);
    assert!(
        mid_to_z7 > FP16_DISTINGUISHABLE,
        "{label}: midpoint must differ from z7-only (gap={mid_to_z7})"
    );
    assert!(
        mid_to_z6 > FP16_DISTINGUISHABLE,
        "{label}: midpoint must differ from z6-only (gap={mid_to_z6})"
    );
    assert!(
        mid_to_z7 < endpoint_gap && mid_to_z6 < endpoint_gap,
        "{label}: midpoint must sit strictly between endpoints"
    );
    let ratio_z7 = mid_to_z7 / endpoint_gap;
    let ratio_z6 = mid_to_z6 / endpoint_gap;
    assert!(
        ratio_z7 > 0.05 && ratio_z7 < 0.95 && ratio_z6 > 0.05 && ratio_z6 < 0.95,
        "{label}: midpoint distances must be interior to endpoints (r7={ratio_z7}, r6={ratio_z6})"
    );
    println!(
        "{label} hdr-oracle: endpoint_gap={endpoint_gap:.6} mid_to_z7={mid_to_z7:.6} mid_to_z6={mid_to_z6:.6}"
    );
}

fn render_hdr_witness(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &ProFrameGraph,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    scene: &wgpu::Texture,
    focus: &wgpu::Texture,
    frame: &FrameState,
    view: &ViewState,
) -> HdrWitnessSamples {
    let captured = graph
        .trace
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
    HDR_WITNESS_OFFSETS.map(|(dx, dy)| {
        let x = (cx as i32 + dx).clamp(0, WIDTH as i32 - 1) as u32;
        let y = (cy as i32 + dy).clamp(0, HEIGHT as i32 - 1) as u32;
        read_rgba16_center(device, queue, scene, x, y)
    })
}

fn read_bmng_terrain_texel_rgba8(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    layer: u32,
    x: u32,
    y: u32,
) -> [u8; 4] {
    const TEXEL_BYTES: u32 = 4;
    let bytes_per_row = TEXEL_BYTES
        .div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
        * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let staging = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("bmng-terrain-layer-readback"),
        size: u64::from(bytes_per_row),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d { x, y, z: layer },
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
    let out = [bytes[0], bytes[1], bytes[2], bytes[3]];
    drop(bytes);
    staging.unmap();
    out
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