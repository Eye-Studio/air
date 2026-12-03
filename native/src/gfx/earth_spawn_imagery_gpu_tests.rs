//! Opt-in spawn satellite imagery color readback (Planet / WorldDry), not production defaults.

use crate::constants::BODY_RADIUS;
use crate::gfx::{
    instance,
    pro_frame::{FrameOptions, ProFrameGraph},
    pro_resources,
    pro_transport::ProTransportPass,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    shader_progress::ShaderProgress,
    textures::{
        mipmap::MipmapPass, project_root, DecodedSceneTextures, SceneTextureRequirements,
        SceneTextures,
    },
    uniforms::{FrameState, ViewState},
};
use crate::scene::pack_scene_gpu;
use crate::gfx::indexed_bmng_imagery_residency_host::NativeIndexedBmngImageryResidencyHost;
use crate::world::earth_spawn_imagery::{self, SPAWN_TERRAIN_TILE};
use crate::world::indexed_bmng_imagery::{
    contains_point_in_z7_window, imagery_window_at_z7, indexed_bmng_pack_root_rel,
};
use crate::world::indexed_bmng_imagery_residency::IndexedBmngImageryLiveContext;
use std::path::PathBuf;

const WIDTH: u32 = 1;
const HEIGHT: u32 = 1;
const ALT_M: f32 = 120_000.0;
const COLOR_MIN_DELTA: f32 = 0.01;
const FALLBACK_EPS: f32 = 0.002;

fn geodetic_nadir_view(radial: [f32; 3], altitude: f32) -> ViewState {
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
        resolution_width: WIDTH as f32,
        resolution_height: HEIGHT as f32,
        eye_offset_x: 0.0,
        cam_pos: radial.map(|v| v * (BODY_RADIUS as f32 + altitude)),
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

fn radial_at_lat_deg(lat: f32) -> [f32; 3] {
    radial_at_lat_lon_deg(lat, 0.0)
}

fn radial_at_lat_lon_deg(lat: f32, lon: f32) -> [f32; 3] {
    let lat_r = lat.to_radians();
    let lon_r = lon.to_radians();
    [
        lon_r.sin() * lat_r.cos(),
        lat_r.sin(),
        lon_r.cos() * lat_r.cos(),
    ]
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

fn read_texture_bytes(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    bytes_per_pixel: u32,
) -> Vec<u8> {
    let width = texture.width();
    let height = texture.height();
    let row = (width * bytes_per_pixel).div_ceil(256) * 256;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("earth-spawn-imagery-readback"),
        size: u64::from(row) * u64::from(height),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: Some(height),
            },
        },
        texture.size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv_timeout(std::time::Duration::from_secs(30))
        .unwrap()
        .unwrap();
    let mapped = buffer.slice(..).get_mapped_range();
    let mut bytes = Vec::new();
    for y in 0..height {
        let start = (y * row) as usize;
        bytes.extend_from_slice(&mapped[start..start + (width * bytes_per_pixel) as usize]);
    }
    drop(mapped);
    buffer.unmap();
    bytes
}

fn read_scene_center(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> [f32; 4] {
    let bytes = read_texture_bytes(device, queue, texture, 8);
    let rgba: [f32; 4] = std::array::from_fn(|c| {
        half(u16::from_le_bytes([bytes[c * 2], bytes[c * 2 + 1]]))
    });
    assert!(rgba.iter().all(|v| v.is_finite()), "nonfinite HDR {rgba:?}");
    rgba
}

fn primary_center_planet_hit(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> f32 {
    let hit = read_texture_bytes(device, queue, texture, 16);
    f32::from_le_bytes(hit[12..16].try_into().unwrap())
}

fn rgb_l1(a: [f32; 4], b: [f32; 4]) -> f32 {
    (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs()
}

struct ImageryHarness {
    device: wgpu::Device,
    queue: wgpu::Queue,
    graph: ProFrameGraph,
    buffers: SceneBuffers,
    textures: SceneTextures,
    scene: wgpu::Texture,
    focus: wgpu::Texture,
}

impl ImageryHarness {
    fn render(&self, frame: &FrameState, view: &ViewState) -> [f32; 4] {
        self.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let captured = self
            .graph
            .trace
            .capture_view(&self.device, frame, view, &self.buffers, &self.textures)
            .expect("capture_view");
        let mut targets = self
            .graph
            .create_targets(&self.device, &self.scene, &self.focus)
            .unwrap();
        let mut encoder = self.device.create_command_encoder(&Default::default());
        self.graph
            .encode(
                &self.device,
                &mut encoder,
                &captured,
                &mut targets,
                FrameOptions {
                    skip_specular: true,
                    glossy: false,
                    indirect: false,
                    dof: false,
                },
            )
            .unwrap();
        self.queue.submit([encoder.finish()]);
        self.device.poll(wgpu::Maintain::Wait);
        assert!(
            pollster::block_on(self.device.pop_error_scope()).is_none(),
            "GPU validation"
        );
        let planet_hit = primary_center_planet_hit(
            &self.device,
            &self.queue,
            &targets.primary.textures()[0],
        );
        assert!(
            planet_hit > 0.0,
            "nadir view must hit planet before HDR color compare (hit.w={planet_hit})"
        );
        read_scene_center(&self.device, &self.queue, &self.scene)
    }
}

#[test]
#[ignore = "Opt-in Earth spawn imagery GPU color QA; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_EARTH_SPAWN_IMAGERY_GPU=1; installed z7 quartet at assets/world/imagery/nasa-blue-marble; primary-only WorldDry; no other GPU workload"]
fn native_earth_spawn_imagery_readback_gpu() {
    match std::env::var("AIR_NATIVE_EARTH_SPAWN_IMAGERY_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_EARTH_SPAWN_IMAGERY_GPU=1 for this opt-in imagery readback"),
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
    .unwrap();
    assert!(!setup.legacy_fallback);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!(
        "Earth spawn imagery adapter: {:?}; compiler={:?}",
        adapter.get_info(),
        setup.compiler_note
    );
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
        | ProTransportPass::required_features();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();

    let root = project_root();
    let Some(spawn) = earth_spawn_imagery::try_load(&root) else {
        panic!(
            "Harness limit: requires verified spawn quartet under {} (see earth_spawn_imagery::try_load)",
            root.join("assets/world/imagery/nasa-blue-marble").display()
        );
    };
    assert_eq!(spawn.terrain_tile, SPAWN_TERRAIN_TILE);
    let decoded = DecodedSceneTextures::load_for_scene(
        &root,
        4096,
        SceneTextureRequirements::WORLD_ONLY,
    )
    .expect("parent BMNG ground texture");
    let mipmaps = pollster::block_on(MipmapPass::new_with_format(
        &device,
        wgpu::TextureFormat::Rgba8UnormSrgb,
    ))
    .expect("sRGB terrain mipmap pass");
    let (textures, tile_abi) = DecodedSceneTextures::upload_with_spawn(
        &device,
        &queue,
        &decoded,
        None,
        Some(&mipmaps),
        Some(&spawn),
        false,
    )
    .expect("spawn atlas upload");
    assert_eq!(tile_abi, Some(SPAWN_TERRAIN_TILE));

    let progress = ShaderProgress::default();
    let graph =
        pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::WorldDry, &progress)).unwrap();
    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.upload(&queue, &pack_scene_gpu(&[], &[], &[]));
    let scene = pro_resources::image(
        &device,
        "earth-spawn-imagery-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "earth-spawn-imagery-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let harness = ImageryHarness {
        device,
        queue,
        graph,
        buffers,
        textures,
        scene,
        focus,
    };

    let mut frame = FrameState {
        gravity_body_radius: BODY_RADIUS as f32,
        render_width: WIDTH as f32,
        render_height: HEIGHT as f32,
        enable_atmosphere: 0.0,
        enable_reflections: 0.0,
        enable_aa: 0.0,
        aperture: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };

    let inside = geodetic_nadir_view(radial_at_lat_deg(23.0), ALT_M);
    let outside = geodetic_nadir_view(radial_at_lat_deg(60.0), ALT_M);

    frame.terrain_tile = [0.0; 4];
    let inside_off = harness.render(&frame, &inside);
    let outside_off = harness.render(&frame, &outside);

    frame.terrain_tile = spawn.terrain_tile;
    let inside_on = harness.render(&frame, &inside);
    let outside_on = harness.render(&frame, &outside);

    let delta_inside = rgb_l1(inside_off, inside_on);
    let delta_outside = rgb_l1(outside_off, outside_on);
    assert!(
        delta_inside > COLOR_MIN_DELTA,
        "terrain_tile on must change inside-window shaded color, not only allocate atlas (Δ={delta_inside} off={inside_off:?} on={inside_on:?})"
    );
    assert!(
        delta_outside < FALLBACK_EPS,
        "outside-window must stay on parent fallback when atlas publishes ABI (Δ={delta_outside} off={outside_off:?} on={outside_on:?})"
    );
    println!(
        "Earth spawn imagery readback: tile={:?} insideΔ={delta_inside} outsideΔ={delta_outside}",
        spawn.terrain_tile,
    );
}

/// West adjacent-z7 QA window (`imagery-window/7/127/47`) per `prepare-indexed-bmng-qa-fixture.mjs`.
const INDEXED_BMNG_QA_INSIDE_LAT: f64 = 23.0;
const INDEXED_BMNG_QA_INSIDE_LON: f64 = 0.0;
/// Longitude inside both west/east z7 window bounds on the shared column-128 overlap seam.
const INDEXED_BMNG_QA_OVERLAP_LON: f64 = 0.9;
const INDEXED_BMNG_OVERLAP_HANDOFF_WAIT_SECS: u64 = 5;
/// West→east longitude samples: west interior, overlap seam, east exit (adjacent z7 QA fixtures).
const INDEXED_BMNG_MOVING_CAMERA_LONS: &[f64] = &[-0.35, 0.0, 0.45, INDEXED_BMNG_QA_OVERLAP_LON, 1.2, 1.6];
const INDEXED_BMNG_MOVING_CAMERA_HANDOFF_WAIT_SECS: u64 = 8;
const INDEXED_BMNG_MOVING_CAMERA_MAX_RESIDENCY_FRAMES: u32 = 96;

fn bmng_headless_coverage_label(
    lat: f64,
    lon: f64,
    terrain_tile: [f32; 4],
) -> &'static str {
    if terrain_tile == [0.0; 4] {
        return "fallback";
    }
    let [lat_max, lon_min, lon_max, lat_min] = terrain_tile.map(f64::from);
    let published = crate::world::indexed_bmng_imagery::IndexedBmngZ7WindowBounds {
        lat_min, lat_max, lon_min, lon_max,
    };
    assert!(contains_point_in_z7_window(published, lat, lon),
        "published atlas does not cover moving camera ({lat}, {lon}): {terrain_tile:?}");
    "valid"
}

#[test]
#[ignore = "Opt-in indexed BMNG GPU HDR QA; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU=1; AIR_INDEXED_BMNG_QA_FIXTURE project root with staged 11-file tiles-lod; optional AIR_INDEXED_BMNG_GPU_OVERLAP_FRAME_ACCEPTANCE=1 same-level west->east overlap handoff (distinct from default lon-1.6 teleport fallback); production admit_indexed_bmng_z7_window_atlas + publish_spawn_imagery_atlas (not spawn quartet); primary-only WorldDry"]
fn native_indexed_bmng_imagery_readback_gpu() {
    match std::env::var("AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU=1 for this opt-in indexed BMNG GPU readback"),
    }
    let dateline_root = std::env::var_os("AIR_INDEXED_BMNG_DATELINE_FIXTURE");
    let dateline = dateline_root.is_some();
    let qa_fixture_root = PathBuf::from(dateline_root.unwrap_or_else(|| {
        std::env::var_os("AIR_INDEXED_BMNG_QA_FIXTURE")
            .expect("Set AIR_INDEXED_BMNG_QA_FIXTURE to the staged project root")
    }));
    let pack_rel = indexed_bmng_pack_root_rel();
    assert!(
        qa_fixture_root.join(pack_rel).join("manifest.json").is_file(),
        "QA fixture root must contain {pack_rel}/manifest.json"
    );
    let admission_root = match std::env::var_os("AIR_NATIVE_BMNG_DATA_ROOT") {
        Some(external_root) => {
            assert_eq!(PathBuf::from(external_root), qa_fixture_root);
            let missing = qa_fixture_root.join("qa-missing-default-bmng-root");
            assert!(!missing.join(pack_rel).join("manifest.json").exists());
            println!("Indexed BMNG host QA: default pack absent; using external root");
            missing
        }
        None => qa_fixture_root,
    };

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
    .unwrap();
    assert!(!setup.legacy_fallback);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!(
        "Indexed BMNG imagery adapter: {:?}; compiler={:?}",
        adapter.get_info(),
        setup.compiler_note
    );
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
        | ProTransportPass::required_features();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();

    let inside_lat = if dateline { 66.0 } else { INDEXED_BMNG_QA_INSIDE_LAT };
    let inside_lon = if dateline { 179.9 } else { INDEXED_BMNG_QA_INSIDE_LON };
    let window = imagery_window_at_z7(inside_lat, inside_lon)
        .expect("QA window plan");
    assert_eq!(window.window_key, if dateline { "imagery-window/7/255/16" } else { "imagery-window/7/127/47" });
    assert!(
        contains_point_in_z7_window(
            window.bounds,
            inside_lat,
            inside_lon,
        ),
        "inside witness must lie in admitted window bounds {:?}",
        window.bounds
    );
    assert!(
        !contains_point_in_z7_window(window.bounds, 60.0, inside_lon),
        "outside witness lat must fall outside admitted window bounds"
    );

    let root = project_root();
    let decoded = DecodedSceneTextures::load_for_scene(
        &root,
        4096,
        SceneTextureRequirements::WORLD_ONLY,
    )
    .expect("parent BMNG ground texture from worktree project_root()");
    let mipmaps = pollster::block_on(MipmapPass::new_with_format(
        &device,
        wgpu::TextureFormat::Rgba8UnormSrgb,
    ))
    .expect("sRGB terrain mipmap pass");
    let (textures, tile_abi) = DecodedSceneTextures::upload_with_spawn(
        &device,
        &queue,
        &decoded,
        None,
        Some(&mipmaps),
        None,
        true,
    )
    .expect("reserved spawn terrain slot (coarse parent, placeholder atlas)");
    assert_eq!(tile_abi, None, "must not preload fixed spawn quartet atlas");

    let progress = ShaderProgress::default();
    let graph =
        pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::WorldDry, &progress)).unwrap();
    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.upload(&queue, &pack_scene_gpu(&[], &[], &[]));
    let scene = pro_resources::image(
        &device,
        "indexed-bmng-imagery-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "indexed-bmng-imagery-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let harness = ImageryHarness {
        device,
        queue,
        graph,
        buffers,
        textures,
        scene,
        focus,
    };

    let mut frame = FrameState {
        gravity_body_radius: BODY_RADIUS as f32,
        render_width: WIDTH as f32,
        render_height: HEIGHT as f32,
        enable_atmosphere: 0.0,
        enable_reflections: 0.0,
        enable_aa: 0.0,
        aperture: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };

    if dateline {
        frame.sun_dir = radial_at_lat_lon_deg(inside_lat as f32, 180.0);
    }
    let inside = geodetic_nadir_view(
        radial_at_lat_lon_deg(inside_lat as f32, inside_lon as f32),
        ALT_M,
    );
    let outside = geodetic_nadir_view(radial_at_lat_lon_deg(60.0, inside_lon as f32), ALT_M);
    let wrapped = dateline.then(|| geodetic_nadir_view(
        radial_at_lat_lon_deg(inside_lat as f32, -179.9), ALT_M,
    ));

    frame.terrain_tile = [0.0; 4];
    let inside_off = harness.render(&frame, &inside);
    let outside_off = harness.render(&frame, &outside);
    let wrapped_off = wrapped.as_ref().map(|view| harness.render(&frame, view));

    let mut residency = NativeIndexedBmngImageryResidencyHost::new(true);
    residency.bind_planet_scene(1);
    residency.adopt_warmup_terrain_mips(Some(mipmaps));
    if dateline {
        residency.observe_projected_camera(
            inside.cam_pos, inside.body_center, admission_root.clone(), 20_000.0, BODY_RADIUS as f32,
        );
        assert!(!residency.has_admission_transport(), "distant footprint must not start a tile read");
    }
    residency.observe_projected_camera(
        inside.cam_pos, inside.body_center, admission_root.clone(), 100.0, BODY_RADIUS as f32,
    );
    assert_eq!(
        residency.owner().target_window_key(),
        Some(window.window_key.as_str()),
    );
    let wait_for_atlas = |host: &mut NativeIndexedBmngImageryResidencyHost| {
        assert!(host.has_admission_transport(), "indexed admission did not start");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while host.has_admission_transport() && std::time::Instant::now() < deadline {
            host.poll_admission();
            if host.has_admission_transport() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }
        assert!(host.owner().has_pending_publication(), "indexed admission did not finish");
    };
    let publish = |host: &mut NativeIndexedBmngImageryResidencyHost, frame: &mut FrameState| {
        host.publish_frame_boundary(
            &harness.device,
            &harness.queue,
            &harness.textures,
            frame,
            IndexedBmngImageryLiveContext { scene_activation: 1 },
        )
        .expect("indexed runtime frame-boundary publication");
    };
    wait_for_atlas(&mut residency);
    publish(&mut residency, &mut frame);
    assert_eq!(frame.terrain_tile, window.terrain_tile);
    let inside_on = harness.render(&frame, &inside);
    let outside_on = harness.render(&frame, &outside);

    let delta_inside = rgb_l1(inside_off, inside_on);
    let delta_outside = rgb_l1(outside_off, outside_on);
    assert!(
        delta_inside > COLOR_MIN_DELTA,
        "terrain_tile on must change inside-window shaded HDR color (Δ={delta_inside} off={inside_off:?} on={inside_on:?})"
    );
    assert!(
        delta_outside < FALLBACK_EPS,
        "outside-window must stay on parent fallback when atlas publishes ABI (Δ={delta_outside} off={outside_off:?} on={outside_on:?})"
    );
    println!(
        "Indexed BMNG imagery readback: window={} tile={:?} insideΔ={delta_inside} outsideΔ={delta_outside}",
        window.window_key,
        window.terrain_tile,
    );

    if std::env::var("AIR_INDEXED_BMNG_GPU_LEVEL_TRANSITION").as_deref() == Ok("1") {
        let parent = crate::world::indexed_bmng_imagery::indexed_bmng_window_at(
            inside_lat, inside_lon, 6,
        ).unwrap();
        let mut previous_tile = frame.terrain_tile;
        let mut previous_hdr = inside_on;
        let radial = radial_at_lat_lon_deg(inside_lat as f32, inside_lon as f32);
        let metres_per_pixel_per_metre =
            super::indexed_bmng_imagery_residency_host::indexed_bmng_nadir_footprint(
                1.0, frame.fov, inside.resolution_height,
            );
        for (target_footprint, target) in [(800.0, &parent), (100.0, &window)] {
            let camera = geodetic_nadir_view(radial, target_footprint / metres_per_pixel_per_metre);
            let footprint = super::indexed_bmng_imagery_residency_host::indexed_bmng_nadir_footprint(
                camera.camera_height, frame.fov, camera.resolution_height,
            );
            residency.observe_projected_camera(
                camera.cam_pos, camera.body_center, admission_root.clone(), footprint,
                BODY_RADIUS as f32,
            );
            assert_eq!(residency.owner().target_window_key(), Some(target.window_key.as_str()));
            publish(&mut residency, &mut frame);
            assert_eq!(frame.terrain_tile, previous_tile);
            assert_eq!(harness.render(&frame, &inside), previous_hdr);
            wait_for_atlas(&mut residency);
            publish(&mut residency, &mut frame);
            assert_eq!(frame.terrain_tile, target.terrain_tile);
            let hdr = harness.render(&frame, &inside);
            assert!(rgb_l1(hdr, inside_off) > COLOR_MIN_DELTA);
            previous_tile = frame.terrain_tile;
            previous_hdr = hdr;
        }
        assert_eq!(previous_hdr, inside_on);
        println!("Indexed BMNG GPU verified z7 -> z6 -> z7 without an overview frame");
    }

    if let Some(wrapped) = wrapped {
        residency.observe_projected_camera(
            wrapped.cam_pos, wrapped.body_center, admission_root.clone(), 100.0, BODY_RADIUS as f32,
        );
        assert_eq!(residency.owner().target_window_key(), Some(window.window_key.as_str()));
        assert!(!residency.has_admission_transport(), "dateline crossing must retain the resident atlas");
        publish(&mut residency, &mut frame);
        assert_eq!(frame.terrain_tile, window.terrain_tile);
        let delta_wrapped = rgb_l1(wrapped_off.unwrap(), harness.render(&frame, &wrapped));
        assert!(delta_wrapped > COLOR_MIN_DELTA, "wrapped-side atlas HDR delta={delta_wrapped}");
        println!("Indexed BMNG dateline crossing retained the atlas; wrapped HDR delta={delta_wrapped}");
        residency.observe_projected_camera(
            wrapped.cam_pos, wrapped.body_center, admission_root.clone(), 20_000.0, BODY_RADIUS as f32,
        );
        publish(&mut residency, &mut frame);
        assert_eq!(frame.terrain_tile, [0.0; 4]);
        assert!(!residency.has_admission_transport());
        assert_eq!(harness.render(&frame, &wrapped), wrapped_off.unwrap());
        residency.observe_projected_camera(
            wrapped.cam_pos, wrapped.body_center, admission_root, 100.0, BODY_RADIUS as f32,
        );
        wait_for_atlas(&mut residency);
        publish(&mut residency, &mut frame);
        assert_eq!(frame.terrain_tile, window.terrain_tile);
        let delta_reentry = rgb_l1(wrapped_off.unwrap(), harness.render(&frame, &wrapped));
        assert_eq!(delta_reentry, delta_wrapped);
        println!("Indexed BMNG projected footprint: detail -> exact parent -> same detail");
        return;
    }

    if std::env::var("AIR_INDEXED_BMNG_GPU_OVERLAP_FRAME_ACCEPTANCE").as_deref() == Ok("1") {
        let overlap_lon = INDEXED_BMNG_QA_OVERLAP_LON;
        let east_overlap = imagery_window_at_z7(INDEXED_BMNG_QA_INSIDE_LAT, overlap_lon)
            .expect("east overlap window plan");
        assert_eq!(east_overlap.window_key, "imagery-window/7/128/47");
        assert!(
            contains_point_in_z7_window(window.bounds, INDEXED_BMNG_QA_INSIDE_LAT, overlap_lon),
            "overlap witness must lie inside west window bounds {:?}",
            window.bounds
        );
        assert!(
            contains_point_in_z7_window(
                east_overlap.bounds,
                INDEXED_BMNG_QA_INSIDE_LAT,
                overlap_lon,
            ),
            "overlap witness must lie inside east window bounds {:?}",
            east_overlap.bounds
        );
        let overlap_view = geodetic_nadir_view(
            radial_at_lat_lon_deg(INDEXED_BMNG_QA_INSIDE_LAT as f32, overlap_lon as f32),
            ALT_M,
        );
        // Keep the 1x1 nadir probe's actual footprint consistent with the admission request.
        frame.fov = (2.0 * (50.0_f32 / ALT_M).atan()).to_degrees();
        let detail_footprint = super::indexed_bmng_imagery_residency_host::indexed_bmng_nadir_footprint(
            ALT_M, frame.fov, overlap_view.resolution_height,
        );
        let west_tile = frame.terrain_tile;
        frame.terrain_tile = [0.0; 4];
        let overlap_coarse_hdr = harness.render(&frame, &overlap_view);
        frame.terrain_tile = west_tile;
        let overlap_hdr_before = harness.render(&frame, &overlap_view);
        let renderer_like_handoff = |host: &mut NativeIndexedBmngImageryResidencyHost,
                                     frame: &mut FrameState| {
            host.poll_admission();
            host.observe_projected_camera(
                overlap_view.cam_pos,
                overlap_view.body_center,
                admission_root.clone(),
                detail_footprint,
                BODY_RADIUS as f32,
            );
            publish(host, frame);
            assert_ne!(
                frame.terrain_tile,
                [0.0; 4],
                "overlap handoff rejected: coarse parent publication"
            );
        };
        residency.observe_projected_camera(
            overlap_view.cam_pos,
            overlap_view.body_center,
            admission_root.clone(),
            detail_footprint,
            BODY_RADIUS as f32,
        );
        assert_eq!(
            residency.owner().target_window_key(),
            Some(east_overlap.window_key.as_str()),
            "overlap camera must plan the east z7 window"
        );
        renderer_like_handoff(&mut residency, &mut frame);
        if frame.terrain_tile == window.terrain_tile
            && !residency.has_admission_transport()
            && !residency.owner().has_inflight_admission()
            && !residency.owner().has_pending_publication()
        {
            panic!(
                "overlap z7 handoff has no prefetch: east plan {:?} while west tile {:?} remains published",
                east_overlap.window_key,
                window.window_key,
            );
        }
        let deadline = std::time::Instant::now()
            + std::time::Duration::from_secs(INDEXED_BMNG_OVERLAP_HANDOFF_WAIT_SECS);
        let mut east_reached = false;
        while std::time::Instant::now() < deadline {
            renderer_like_handoff(&mut residency, &mut frame);
            if frame.terrain_tile == east_overlap.terrain_tile
                && residency.owner().target_window_key() == Some(east_overlap.window_key.as_str())
            {
                east_reached = true;
                break;
            }
            if residency.has_admission_transport() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }
        assert!(
            east_reached,
            "overlap handoff did not reach east key {:?} within {}s (bounded wait)",
            east_overlap.window_key,
            INDEXED_BMNG_OVERLAP_HANDOFF_WAIT_SECS,
        );
        let overlap_hdr_after = harness.render(&frame, &overlap_view);
        assert!(
            rgb_l1(overlap_hdr_after, overlap_hdr_before) < FALLBACK_EPS,
            "shared overlap tile HDR must stay stable (before={overlap_hdr_before:?} after={overlap_hdr_after:?})"
        );
        assert!(
            rgb_l1(overlap_hdr_after, overlap_coarse_hdr) > COLOR_MIN_DELTA,
            "overlap HDR must remain detail, not coarse parent (coarse_off={overlap_coarse_hdr:?} after={overlap_hdr_after:?})"
        );
        println!(
            "Indexed BMNG overlap-frame GPU acceptance: west={} -> east={} lon={overlap_lon} stableΔ={}",
            window.window_key,
            east_overlap.window_key,
            rgb_l1(overlap_hdr_after, overlap_hdr_before),
        );
        return;
    }

    let east_lon = 1.6;
    let east_window = imagery_window_at_z7(INDEXED_BMNG_QA_INSIDE_LAT, east_lon).unwrap();
    assert_eq!(east_window.window_key, "imagery-window/7/128/47");
    assert!(!contains_point_in_z7_window(window.bounds, INDEXED_BMNG_QA_INSIDE_LAT, east_lon));
    let east = geodetic_nadir_view(
        radial_at_lat_lon_deg(INDEXED_BMNG_QA_INSIDE_LAT as f32, east_lon as f32),
        ALT_M,
    );
    residency.observe_camera(east.cam_pos, east.body_center, admission_root.clone());
    publish(&mut residency, &mut frame);
    assert_eq!(frame.terrain_tile, [0.0; 4], "west atlas must be retired on exit");
    let east_off = harness.render(&frame, &east);
    let west_after_exit = harness.render(&frame, &inside);
    assert!(rgb_l1(inside_off, west_after_exit) < FALLBACK_EPS);

    residency.observe_camera(east.cam_pos, east.body_center, admission_root);
    wait_for_atlas(&mut residency);
    publish(&mut residency, &mut frame);
    assert_eq!(frame.terrain_tile, east_window.terrain_tile);
    let east_on = harness.render(&frame, &east);
    let delta_east = rgb_l1(east_off, east_on);
    assert!(delta_east > COLOR_MIN_DELTA, "east window HDR delta={delta_east}");
    println!("Indexed BMNG imagery transition: west -> coarse -> east; east HDR delta={delta_east}");
}

#[test]
#[ignore = "Opt-in indexed BMNG moving-camera headless trace; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU=1; AIR_INDEXED_BMNG_GPU_MOVING_CAMERA_HEADLESS=1; AIR_INDEXED_BMNG_QA_FIXTURE west/east adjacent z7 fixtures; headless 1x1 WorldDry poll/observe/publish (frame elapsed is not FPS)"]
fn native_indexed_bmng_imagery_moving_camera_headless_gpu() {
    match std::env::var("AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU=1 for this opt-in indexed BMNG GPU readback"),
    }
    match std::env::var("AIR_INDEXED_BMNG_GPU_MOVING_CAMERA_HEADLESS").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_INDEXED_BMNG_GPU_MOVING_CAMERA_HEADLESS=1 for this moving-camera headless BMNG route"),
    }
    let qa_fixture_root = PathBuf::from(
        std::env::var_os("AIR_INDEXED_BMNG_QA_FIXTURE")
            .expect("Set AIR_INDEXED_BMNG_QA_FIXTURE to the staged project root"),
    );
    let pack_rel = indexed_bmng_pack_root_rel();
    assert!(
        qa_fixture_root.join(pack_rel).join("manifest.json").is_file(),
        "QA fixture root must contain {pack_rel}/manifest.json"
    );
    let admission_root = match std::env::var_os("AIR_NATIVE_BMNG_DATA_ROOT") {
        Some(external_root) => {
            assert_eq!(PathBuf::from(external_root), qa_fixture_root);
            qa_fixture_root.join("qa-missing-default-bmng-root")
        }
        None => qa_fixture_root.clone(),
    };

    let west_window = imagery_window_at_z7(INDEXED_BMNG_QA_INSIDE_LAT, INDEXED_BMNG_QA_INSIDE_LON)
        .expect("west z7 QA window");
    assert_eq!(west_window.window_key, "imagery-window/7/127/47");
    let east_window = imagery_window_at_z7(INDEXED_BMNG_QA_INSIDE_LAT, 1.6).expect("east z7 QA window");
    assert_eq!(east_window.window_key, "imagery-window/7/128/47");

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
    .unwrap();
    assert!(!setup.legacy_fallback);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!(
        "Indexed BMNG moving-camera headless adapter: {:?}; compiler={:?}",
        adapter.get_info(),
        setup.compiler_note
    );
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
        | ProTransportPass::required_features();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();

    let root = project_root();
    let decoded = DecodedSceneTextures::load_for_scene(&root, 4096, SceneTextureRequirements::WORLD_ONLY)
        .expect("coarse parent BMNG ground texture");
    let mipmaps = pollster::block_on(MipmapPass::new_with_format(
        &device,
        wgpu::TextureFormat::Rgba8UnormSrgb,
    ))
    .expect("sRGB terrain mipmap pass");
    let (textures, tile_abi) = DecodedSceneTextures::upload_with_spawn(
        &device,
        &queue,
        &decoded,
        None,
        Some(&mipmaps),
        None,
        true,
    )
    .expect("reserved spawn terrain slot");
    assert_eq!(tile_abi, None);

    let progress = ShaderProgress::default();
    let graph =
        pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::WorldDry, &progress)).unwrap();
    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.upload(&queue, &pack_scene_gpu(&[], &[], &[]));
    let scene = pro_resources::image(
        &device,
        "indexed-bmng-moving-camera-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "indexed-bmng-moving-camera-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let harness = ImageryHarness {
        device,
        queue,
        graph,
        buffers,
        textures,
        scene,
        focus,
    };

    let mut frame = FrameState {
        gravity_body_radius: BODY_RADIUS as f32,
        render_width: WIDTH as f32,
        render_height: HEIGHT as f32,
        enable_atmosphere: 0.0,
        enable_reflections: 0.0,
        enable_aa: 0.0,
        aperture: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };
    frame.fov = (2.0 * (50.0_f32 / ALT_M).atan()).to_degrees();
    let detail_footprint =
        super::indexed_bmng_imagery_residency_host::indexed_bmng_nadir_footprint(
            ALT_M,
            frame.fov,
            HEIGHT as f32,
        );

    let mut coarse_baselines: Vec<([f32; 4], f64)> = Vec::new();
    let saved_tile = frame.terrain_tile;
    frame.terrain_tile = [0.0; 4];
    for &lon in INDEXED_BMNG_MOVING_CAMERA_LONS {
        let view = geodetic_nadir_view(
            radial_at_lat_lon_deg(INDEXED_BMNG_QA_INSIDE_LAT as f32, lon as f32),
            ALT_M,
        );
        coarse_baselines.push((harness.render(&frame, &view), lon));
    }
    frame.terrain_tile = saved_tile;

    let mut residency = NativeIndexedBmngImageryResidencyHost::new(true);
    residency.bind_planet_scene(1);
    residency.adopt_warmup_terrain_mips(Some(mipmaps));

    let publish = |host: &mut NativeIndexedBmngImageryResidencyHost, frame: &mut FrameState| {
        host.publish_frame_boundary(
            &harness.device,
            &harness.queue,
            &harness.textures,
            frame,
            IndexedBmngImageryLiveContext { scene_activation: 1 },
        )
        .expect("indexed runtime frame-boundary publication");
    };

    let west_radial =
        radial_at_lat_lon_deg(INDEXED_BMNG_QA_INSIDE_LAT as f32, INDEXED_BMNG_QA_INSIDE_LON as f32);
    let west_view = geodetic_nadir_view(west_radial, ALT_M);
    residency.observe_projected_camera(
        west_view.cam_pos,
        west_view.body_center,
        admission_root.clone(),
        detail_footprint,
        BODY_RADIUS as f32,
    );
    assert_eq!(
        residency.owner().target_window_key(),
        Some(west_window.window_key.as_str()),
    );
    let bootstrap_deadline =
        std::time::Instant::now() + std::time::Duration::from_secs(INDEXED_BMNG_MOVING_CAMERA_HANDOFF_WAIT_SECS);
    while (residency.has_admission_transport() || residency.owner().has_pending_publication())
        && std::time::Instant::now() < bootstrap_deadline
    {
        residency.poll_admission();
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert!(
        !residency.has_admission_transport(),
        "west bootstrap admission must finish within handoff wait"
    );
    assert!(
        residency.owner().has_pending_publication(),
        "west bootstrap must stage a pending publication"
    );
    publish(&mut residency, &mut frame);
    assert_eq!(frame.terrain_tile, west_window.terrain_tile);

    let mut publication_count: u32 = 0;
    let mut residency_frames: u32 = 0;
    let mut receipts: Vec<(f64, String, String, f32, f64, Option<f64>)> = Vec::new();
    let mut last_west_valid = false;
    let mut last_overlap_valid = false;
    let mut last_east_owner: Option<String> = None;

    for &lon in INDEXED_BMNG_MOVING_CAMERA_LONS {
        let view = geodetic_nadir_view(
            radial_at_lat_lon_deg(INDEXED_BMNG_QA_INSIDE_LAT as f32, lon as f32),
            ALT_M,
        );
        let planned = imagery_window_at_z7(INDEXED_BMNG_QA_INSIDE_LAT, lon)
            .ok()
            .map(|w| w.window_key.clone())
            .unwrap_or_else(|| "none".into());
        let coarse_hdr = coarse_baselines
            .iter()
            .find(|(_, sample_lon)| (*sample_lon - lon).abs() < f64::EPSILON)
            .map(|(hdr, _)| *hdr)
            .expect("coarse baseline per longitude sample");
        let sample_deadline = std::time::Instant::now()
            + std::time::Duration::from_secs(INDEXED_BMNG_MOVING_CAMERA_HANDOFF_WAIT_SECS);
        let mut sample_done = false;
        let mut settled_owner = String::new();
        let mut settled_coverage = "fallback";
        while !sample_done && std::time::Instant::now() < sample_deadline {
            residency_frames += 1;
            assert!(
                residency_frames <= INDEXED_BMNG_MOVING_CAMERA_MAX_RESIDENCY_FRAMES,
                "bounded moving-camera trace exceeded {INDEXED_BMNG_MOVING_CAMERA_MAX_RESIDENCY_FRAMES} residency frames"
            );
            let frame_started = std::time::Instant::now();
            residency.poll_admission();
            residency.observe_projected_camera(
                view.cam_pos,
                view.body_center,
                admission_root.clone(),
                detail_footprint,
                BODY_RADIUS as f32,
            );
            let owner_key = residency
                .owner()
                .target_window_key()
                .unwrap_or("none")
                .to_string();
            publish(&mut residency, &mut frame);
            let upload_submit_ms = residency.take_level_publication_witness().map(|w| {
                publication_count += 1;
                w.upload_submit_ms
            });
            let hdr = harness.render(&frame, &view);
            let coverage = bmng_headless_coverage_label(
                INDEXED_BMNG_QA_INSIDE_LAT,
                lon,
                frame.terrain_tile,
            );
            let hdr_delta = rgb_l1(hdr, coarse_hdr);
            assert_ne!(coverage, "fallback", "unexpected coarse frame at lon={lon}");
            if lon == INDEXED_BMNG_QA_OVERLAP_LON {
                assert!(hdr_delta > COLOR_MIN_DELTA, "overlap HDR must differ from coarse");
            }
            let frame_elapsed_ms = frame_started.elapsed().as_secs_f64() * 1000.0;
            receipts.push((
                lon,
                planned.clone(),
                owner_key.clone(),
                frame.terrain_tile[0],
                frame_elapsed_ms,
                upload_submit_ms,
            ));
            println!(
                "BMNG moving-camera headless frame lon={lon:.3} planned={planned} owner={owner_key} coverage={coverage} hdr_delta={hdr_delta:.6} terrain_tile.x={:.6} publication_count={publication_count} frame_elapsed_ms={frame_elapsed_ms:.3} upload_submit_ms={}",
                frame.terrain_tile[0],
                upload_submit_ms
                    .map(|v| format!("{v:.3}"))
                    .unwrap_or_else(|| "none".into()),
            );
            sample_done = !residency.has_admission_transport()
                && !residency.owner().has_inflight_admission()
                && !residency.owner().has_pending_publication();
            if sample_done {
                settled_owner = owner_key;
                settled_coverage = coverage;
            }
            if !sample_done {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }
        assert!(sample_done, "moving-camera sample lon={lon} did not settle within handoff wait");
        if lon < INDEXED_BMNG_QA_OVERLAP_LON {
            assert_eq!(
                settled_owner,
                west_window.window_key,
                "settled owner footprint must match west z7 window (lon={lon})"
            );
        } else {
            assert_eq!(
                settled_owner,
                east_window.window_key,
                "settled owner footprint must match east/overlap z7 window (lon={lon})"
            );
        }
        assert_eq!(
            settled_owner, planned,
            "shader owner footprint must match z7 plan at lon={lon}"
        );
        if lon == INDEXED_BMNG_QA_INSIDE_LON {
            last_west_valid = settled_coverage == "valid";
        }
        if (lon - INDEXED_BMNG_QA_OVERLAP_LON).abs() < f64::EPSILON {
            last_overlap_valid = settled_coverage == "valid";
        }
        if lon >= 1.6 {
            last_east_owner = Some(settled_owner);
        }
    }

    assert_eq!(publication_count, 2, "expected the west and east atlas publications");
    assert!(last_west_valid, "west interior lon=0 must reach valid detail coverage");
    assert!(
        last_overlap_valid,
        "overlap lon={INDEXED_BMNG_QA_OVERLAP_LON} must remain valid detail (not parent fallback)"
    );
    assert_eq!(
        last_east_owner.as_deref(),
        Some(east_window.window_key.as_str()),
        "east exit must plan the east adjacent z7 window"
    );
    let trace_wall_ms: f64 = receipts.iter().map(|r| r.4).sum();
    println!(
        "Indexed BMNG moving-camera headless trace: samples={} residency_frames={} publication_count={} trace_frame_elapsed_sum_ms={trace_wall_ms:.3} (synchronized headless elapsed; not FPS)",
        INDEXED_BMNG_MOVING_CAMERA_LONS.len(),
        residency_frames,
        publication_count,
    );
}
