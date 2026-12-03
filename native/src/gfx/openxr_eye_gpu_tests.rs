//! Opt-in Vulkan primary-trace gate: stereo `CameraView` tangents reach distinct GPU hits
//! without OpenXR runtime, HMD, swapchain import, or compositor proof.

use super::{
    pack_presentation_trace_view, validate_openxr_stereo_target_extents,
    validate_presentation_trace_frame, GpuRenderer, PresentationTracePacket,
};
use crate::gfx::{
    pro_frame::{FrameOptions, ProFrameGraph},
    pro_resources,
    pro_transport::ProTransportPass,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    shader_progress::ShaderProgress,
    textures::SceneTextures,
    uniforms::FrameState,
};
use crate::math::Vec3;
use crate::presentation::{CameraView, EyeProjection};
use crate::scene::{pack_scene_gpu, ActiveScene, GameSceneKind, SphereInstance};

const WIDTH: u32 = 25;
const HEIGHT: u32 = 19;

/// Same layout as `pro_frame::gpu_tests::read_bytes` (canonical primary readback).
fn read_primary_bytes(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    bytes_per_pixel: u32,
) -> Vec<u8> {
    let width = texture.width();
    let height = texture.height();
    let row = (width * bytes_per_pixel).div_ceil(256) * 256;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("openxr-eye-primary-readback"),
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
            tx.send(result).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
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

fn finite_hit0_pixels(bytes: &[u8], label: &str) {
    assert_eq!(bytes.len() % 16, 0, "{label}: hit0 bytes");
    for (pixel, chunk) in bytes.chunks_exact(16).enumerate() {
        let values: [f32; 4] = std::array::from_fn(|c| {
            f32::from_le_bytes(chunk[c * 4..c * 4 + 4].try_into().unwrap())
        });
        assert!(
            values.iter().all(|v| v.is_finite()),
            "{label} pixel {pixel}: {values:?}"
        );
    }
}

fn center_hit0(bytes: &[u8], width: u32, height: u32) -> ([f32; 3], f32) {
    let center = (height / 2 * width + width / 2) as usize;
    let base = center * 16;
    let normal = std::array::from_fn(|c| {
        f32::from_le_bytes(bytes[base + c * 4..base + c * 4 + 4].try_into().unwrap())
    });
    let distance = f32::from_le_bytes(bytes[base + 12..base + 16].try_into().unwrap());
    (normal, distance)
}

fn tangent_basis(forward: [f64; 3]) -> ([f64; 3], [f64; 3]) {
    let mut right = [forward[2], 0.0, -forward[0]];
    let len = (right[0] * right[0] + right[2] * right[2]).sqrt();
    if len < 1e-12 {
        right = [1.0, 0.0, 0.0];
    } else {
        right = [right[0] / len, 0.0, right[2] / len];
    }
    let up = [
        forward[1] * right[2] - forward[2] * right[1],
        forward[2] * right[0] - forward[0] * right[2],
        forward[0] * right[1] - forward[1] * right[0],
    ];
    (right, up)
}

fn presentation_eye(
    x_offset: f64,
    tangents: EyeProjection,
    forward: [f64; 3],
) -> CameraView {
    let (right, up) = tangent_basis(forward);
    CameraView {
        position: [x_offset, 0.0, 0.0],
        right,
        up,
        forward,
        projection: tangents,
    }
}

fn analytic_sphere_hit_distance(
    origin: [f64; 3],
    direction: [f64; 3],
    center: [f64; 3],
    radius: f64,
) -> Option<f64> {
    let oc = [
        origin[0] - center[0],
        origin[1] - center[1],
        origin[2] - center[2],
    ];
    let b = oc[0] * direction[0] + oc[1] * direction[1] + oc[2] * direction[2];
    let c = oc[0] * oc[0] + oc[1] * oc[1] + oc[2] * oc[2] - radius * radius;
    let disc = b * b - c;
    if disc < 0.0 {
        return None;
    }
    let t0 = -b - disc.sqrt();
    let t1 = -b + disc.sqrt();
    if t0 > 1e-9 {
        return Some(t0);
    }
    if t1 > 1e-9 {
        return Some(t1);
    }
    None
}

fn capture_primary_hit0(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &ProFrameGraph,
    frame: &FrameState,
    packet: &PresentationTracePacket,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
) -> Vec<u8> {
    let scene = pro_resources::image(
        device,
        "stereo-eye-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .expect("scene image");
    let focus = pro_resources::image(
        device,
        "stereo-eye-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .expect("focus image");
    let mut targets = graph
        .create_targets(device, &scene, &focus)
        .expect("trace targets");
    let captured = graph
        .trace
        .capture_view_with_eye_projection(
            device,
            frame,
            &packet.view_state,
            buffers,
            textures,
            Some(packet.eye_projection),
        )
        .expect("presentation trace snapshot");
    let mut encoder = device.create_command_encoder(&Default::default());
    graph
        .encode(
            device,
            &mut encoder,
            &captured,
            &mut targets,
            FrameOptions::from_frame(frame),
        )
        .expect("primary trace encode");
    queue.submit([encoder.finish()]);
    let hit = read_primary_bytes(device, queue, &targets.primary.textures()[0], 16);
    finite_hit0_pixels(&hit, "stereo-eye hit0");
    hit
}

/// Mirrors `encode_openxr_stereo_into_imported`: per-eye prepare/encode, separate `queue.submit`
/// before the next eye's prepare (avoids shared queue-write alias on scene/uniform uploads).
fn capture_stereo_asymmetric_primary_ordered(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &ProFrameGraph,
    frame: &FrameState,
    left_packet: &PresentationTracePacket,
    right_packet: &PresentationTracePacket,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    scene_gpu_left: &crate::scene::SceneGpuData,
    scene_gpu_right: &crate::scene::SceneGpuData,
) -> (Vec<u8>, Vec<u8>) {
    validate_openxr_stereo_target_extents(
        (WIDTH, HEIGHT),
        (WIDTH, HEIGHT),
        (WIDTH, HEIGHT),
    )
    .expect("stereo swapchain extents before first queue submit");
    buffers.upload(&queue, scene_gpu_left);
    let left_hit = capture_primary_hit0(
        device,
        queue,
        graph,
        frame,
        left_packet,
        buffers,
        textures,
    );
    buffers.upload(&queue, scene_gpu_right);
    let right_hit = capture_primary_hit0(
        device,
        queue,
        graph,
        frame,
        right_packet,
        buffers,
        textures,
    );
    (left_hit, right_hit)
}

#[test]
#[ignore = "Opt-in Vulkan stereo asymmetric ordered per-eye submit; AIR_GPU_BACKEND=vulkan; AIR_NATIVE_OPENXR_EYE_PROJECTION_GPU=1; production extent gate + presentation trace readback"]
fn native_openxr_stereo_asymmetric_ordered_submit_gpu() {
    match std::env::var("AIR_NATIVE_OPENXR_EYE_PROJECTION_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_OPENXR_EYE_PROJECTION_GPU=1 for this opt-in stereo eye GPU gate"),
    }
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        other => panic!("Vulkan-only gate; AIR_GPU_BACKEND must be vulkan (got {:?})", other),
    };

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("Requested GPU adapter unavailable");
    let required = ProTransportPass::aggregate_limits();
    assert!(
        required.check_limits(&adapter.limits()),
        "adapter must satisfy aggregate Pro contract"
    );
    let (device, queue) = pollster::block_on(adapter.request_device(
        &GpuRenderer::vulkan_openxr_device_descriptor(),
        None,
    ))
    .expect("Vulkan device for stereo ordered eye trace");

    let left_tangents =
        EyeProjection::from_angles(-0.58, 0.42, -0.39, 0.56).expect("left eye tangents");
    let right_tangents =
        EyeProjection::from_angles(-0.38, 0.62, -0.41, 0.54).expect("right eye tangents");
    assert_ne!(left_tangents.tangents(), right_tangents.tangents());

    let forward = [0.0, 0.0, 1.0];
    let left_cam = presentation_eye(-0.03125, left_tangents, forward);
    let right_cam = presentation_eye(0.03125, right_tangents, forward);
    let scene = ActiveScene::new(GameSceneKind::LabRoom);
    let render_origin = scene.render_origin();
    let left_packet = pack_presentation_trace_view(&left_cam, render_origin, &scene, WIDTH, HEIGHT);
    let right_packet = pack_presentation_trace_view(&right_cam, render_origin, &scene, WIDTH, HEIGHT);

    let mirror_world = render_origin.add(Vec3::new(0.5, 0.0, 4.0));
    let mirror_radius = 1.5_f32;
    let mut frame = FrameState {
        render_width: WIDTH as f32,
        render_height: HEIGHT as f32,
        sphere_count: 1.0,
        enable_reflections: 0.0,
        enable_atmosphere: 0.0,
        enable_sun: 0.0,
        motion_blur_amount: 0.0,
        dof_mode: 0.0,
        enable_lens_ghosts: 0.0,
        enable_lens_streak: 0.0,
        time: 1.0,
        ..Default::default()
    };
    frame.apply_lab_scene();
    validate_presentation_trace_frame(&frame).expect("presentation frame gate");

    let sphere_for_eye = |eye: &PresentationTracePacket| SphereInstance {
        center: mirror_world.sub(eye.world_eye).as_f32(),
        radius: mirror_radius,
        color: [0.08, 0.12, 0.2],
        reflectivity: 1.0,
        roughness: 0.0,
        emission: 0.0,
    };
    let scene_gpu_left =
        pack_scene_gpu(std::slice::from_ref(&sphere_for_eye(&left_packet)), &[], &[])
            .shifted_by(left_packet.anchor.sub(left_packet.world_eye).as_f32());
    let scene_gpu_right =
        pack_scene_gpu(std::slice::from_ref(&sphere_for_eye(&right_packet)), &[], &[])
            .shifted_by(right_packet.anchor.sub(right_packet.world_eye).as_f32());

    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    let textures = SceneTextures::minimal(&device, &queue);
    let graph =
        pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::Lab, &ShaderProgress::default()))
            .expect("Lab primary graph");
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    let (left_hit, right_hit) = capture_stereo_asymmetric_primary_ordered(
        &device,
        &queue,
        &graph,
        &frame,
        &left_packet,
        &right_packet,
        &buffers,
        &textures,
        &scene_gpu_left,
        &scene_gpu_right,
    );
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    assert_ne!(left_hit, right_hit, "ordered per-eye submits must not alias primary buffers");
    let (_, left_distance) = center_hit0(&left_hit, WIDTH, HEIGHT);
    let (_, right_distance) = center_hit0(&right_hit, WIDTH, HEIGHT);
    assert!((left_distance - right_distance).abs() > 0.002);
    println!(
        "Stereo ordered asymmetric PASS: parallax={:.4}",
        (left_distance - right_distance).abs()
    );
}

#[test]
#[ignore = "Opt-in Vulkan stereo eye projection primary trace; AIR_GPU_BACKEND=vulkan; AIR_NATIVE_OPENXR_EYE_PROJECTION_GPU=1; no OpenXR runtime/HMD; primary readback only"]
fn native_openxr_eye_projection_offscreen_gpu() {
    match std::env::var("AIR_NATIVE_OPENXR_EYE_PROJECTION_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_OPENXR_EYE_PROJECTION_GPU=1 for this opt-in stereo eye GPU gate"),
    }
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        other => panic!("Vulkan-only gate; AIR_GPU_BACKEND must be vulkan (got {:?})", other),
    };

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("Requested GPU adapter unavailable");
    let required = ProTransportPass::aggregate_limits();
    assert!(
        required.check_limits(&adapter.limits()),
        "adapter must satisfy aggregate Pro contract"
    );
    let (device, queue) = pollster::block_on(adapter.request_device(
        &GpuRenderer::vulkan_openxr_device_descriptor(),
        None,
    ))
    .expect("Vulkan device for stereo eye trace");
    println!(
        "Stereo eye primary trace adapter: {:?}",
        adapter.get_info()
    );

    let left_tangents =
        EyeProjection::from_angles(-0.58, 0.42, -0.39, 0.56).expect("left eye tangents");
    let right_tangents =
        EyeProjection::from_angles(-0.38, 0.62, -0.41, 0.54).expect("right eye tangents");
    assert_ne!(
        left_tangents.tangents(),
        right_tangents.tangents(),
        "deliberately asymmetric per-eye tangents"
    );

    let forward = [0.0, 0.0, 1.0];
    let left_cam = presentation_eye(-0.03125, left_tangents, forward);
    let right_cam = presentation_eye(0.03125, right_tangents, forward);
    assert!(
        (left_cam.position[0] - right_cam.position[0]).abs() > 0.05,
        "stereo baseline must separate eyes"
    );

    let scene = ActiveScene::new(GameSceneKind::LabRoom);
    let render_origin = scene.render_origin();
    let left_packet = pack_presentation_trace_view(
        &left_cam,
        render_origin,
        &scene,
        WIDTH,
        HEIGHT,
    );
    let right_packet = pack_presentation_trace_view(
        &right_cam,
        render_origin,
        &scene,
        WIDTH,
        HEIGHT,
    );
    assert_eq!(left_packet.view_state.cam_roll, 0.0);
    assert_eq!(right_packet.view_state.cam_roll, 0.0);
    assert_eq!(left_packet.view_state.cam_pos, [0.0; 3]);

    let mirror_world = render_origin.add(Vec3::new(0.5, 0.0, 4.0));
    let mirror_radius = 1.5_f32;
    let mut frame = FrameState {
        fov: 60.0,
        render_width: WIDTH as f32,
        render_height: HEIGHT as f32,
        sphere_count: 1.0,
        enable_reflections: 0.0,
        enable_atmosphere: 0.0,
        enable_sun: 0.0,
        motion_blur_amount: 0.0,
        dof_mode: 0.0,
        enable_lens_ghosts: 0.0,
        enable_lens_streak: 0.0,
        time: 1.0,
        ..Default::default()
    };
    frame.apply_lab_scene();
    validate_presentation_trace_frame(&frame).expect("presentation frame gate");

    let mirror_center = [
        mirror_world.x,
        mirror_world.y,
        mirror_world.z,
    ];
    let sphere_for_eye = |eye: &PresentationTracePacket| SphereInstance {
        center: mirror_world.sub(eye.world_eye).as_f32(),
        radius: mirror_radius,
        color: [0.08, 0.12, 0.2],
        reflectivity: 1.0,
        roughness: 0.0,
        emission: 0.0,
    };
    let shift_left = left_packet.anchor.sub(left_packet.world_eye).as_f32();
    let shift_right = right_packet.anchor.sub(right_packet.world_eye).as_f32();
    let scene_gpu_left =
        pack_scene_gpu(std::slice::from_ref(&sphere_for_eye(&left_packet)), &[], &[])
            .shifted_by(shift_left);
    let scene_gpu_right =
        pack_scene_gpu(std::slice::from_ref(&sphere_for_eye(&right_packet)), &[], &[])
            .shifted_by(shift_right);

    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    let textures = SceneTextures::minimal(&device, &queue);
    let progress = ShaderProgress::default();
    let graph =
        pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::Lab, &progress))
            .expect("Lab primary graph");
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    let (left_hit, right_hit) = capture_stereo_asymmetric_primary_ordered(
        &device,
        &queue,
        &graph,
        &frame,
        &left_packet,
        &right_packet,
        &buffers,
        &textures,
        &scene_gpu_left,
        &scene_gpu_right,
    );
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "stereo eye primary trace validation errors"
    );

    assert_ne!(
        left_hit, right_hit,
        "distinct per-eye captures must not reuse identical primary buffers"
    );

    let (left_normal, left_distance) = center_hit0(&left_hit, WIDTH, HEIGHT);
    let (right_normal, right_distance) = center_hit0(&right_hit, WIDTH, HEIGHT);
    assert!(left_distance > 0.1 && right_distance > 0.1, "center rays must hit geometry");
    assert!(
        (left_distance - right_distance).abs() > 0.002,
        "expected horizontal parallax on hit distance: left={left_distance} right={right_distance}"
    );

    let mirror_radius_f64 = f64::from(mirror_radius);
    for (label, packet, distance, normal, camera) in [
        ("left", &left_packet, left_distance, left_normal, &left_cam),
        ("right", &right_packet, right_distance, right_normal, &right_cam),
    ] {
        let dir = camera.ray([0.5, 0.5]).expect("analytic center ray");
        let origin = [
            packet.world_eye.x,
            packet.world_eye.y,
            packet.world_eye.z,
        ];
        let expected = analytic_sphere_hit_distance(
            origin,
            dir,
            mirror_center,
            mirror_radius_f64,
        )
        .expect("analytic sphere hit");
        assert!(
            (distance as f64 - expected).abs() < 0.03,
            "{label} GPU distance {distance} vs analytic {expected}"
        );
        assert!(
            normal[0].abs() + normal[1].abs() + normal[2].abs() > 0.01,
            "{label} normal must be non-degenerate"
        );
    }

    println!(
        "Stereo eye offscreen primary trace PASS: left_dist={left_distance:.4} right_dist={right_distance:.4} parallax={:.4}",
        (left_distance - right_distance).abs()
    );
}
