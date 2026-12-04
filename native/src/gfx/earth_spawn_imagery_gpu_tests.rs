//! Native indexed BMNG publication: CPU path always; GPU HDR witness opt-in.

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
use crate::math::{ball_camera_basis, surface_frame, Vec3};
use crate::scene::pack_scene_gpu;
use crate::world::earth_spawn_imagery::SPAWN_TERRAIN_TILE;
use crate::world::indexed_bmng_imagery::{
    admit_indexed_bmng_z7_window_atlas, imagery_window_at_z7, indexed_bmng_pack_root_rel,
};
const WIDTH: u32 = 17;
const HEIGHT: u32 = 13;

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
