use super::*;
use crate::gfx::pro_transport::ProTransportPass;

fn render_empty_actor_frame(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    ready: &RayWarmupResult,
) -> Vec<u8> {
    use crate::gfx::{
        pro_frame::FrameOptions,
        pro_resources,
        scene_buffers::SceneBuffers,
        uniforms::{FrameState, ViewState},
    };
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let image = pro_resources::image(
        device,
        "warmup-frame",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        device,
        "warmup-focus",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = ready.graph.create_targets(device, &image, &focus).unwrap();
    let buffers = SceneBuffers::new_with_water_capability(device, false);
    buffers.upload(
        queue,
        &crate::scene::pack_scene_gpu(
            &[crate::scene::SphereInstance {
                center: [0., 0., 4.],
                radius: 1.,
                color: [1., 0.2, 0.05],
                reflectivity: 0.,
                roughness: 1.,
                emission: 2.,
            }],
            &[],
            &[],
        ),
    );
    let frame = FrameState {
        fov: 60.,
        sphere_count: 1.,
        box_count: 0.,
        line_light_count: 0.,
        gravity_body_radius: 0.,
        render_width: 13.,
        render_height: 9.,
        ambient_method: 1.,
        enable_atmosphere: 0.,
        enable_sun: 0.,
        enable_reflections: 0.,
        enable_aa: 0.,
        aperture: 0.,
        dof_mode: 0.,
        enable_lens_ghosts: 0.,
        enable_lens_streak: 0.,
        glow_strength: 0.,
        cloud_layer: [0.; 4],
        time: 12.5,
        ..Default::default()
    };
    let camera = ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.,
        coverage_sample_index: 0,
        resolution_width: 13.,
        resolution_height: 9.,
        eye_offset_x: 0.,
        cam_pos: [0.; 3],
        cam_yaw: 0.,
        cam_pitch: 0.,
        cam_roll: 0.,
        body_center: [0.; 3],
        camera_height: 0.,
        render_origin: [0.; 3],
        cam_forward: Some([0., 0., 1.]),
        cam_right: Some([1., 0., 0.]),
        cam_up: Some([0., 1., 0.]),
    };
    let view = ready
        .graph
        .trace
        .capture_view(device, &frame, &camera, &buffers, &ready.scene_textures)
        .unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    ready
        .graph
        .encode(
            device,
            &mut encoder,
            &view,
            &mut targets,
            FrameOptions::default(),
        )
        .unwrap();
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("warmup-readback"),
        size: 256 * 9,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture: &image,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &output,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(256),
                rows_per_image: Some(9),
            },
        },
        image.size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    output
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            tx.send(result).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = output.slice(..).get_mapped_range();
    let bytes: Vec<u8> = (0..9)
        .flat_map(|row| mapped[row * 256..row * 256 + 13 * 8].iter().copied())
        .collect();
    assert!(
        bytes
            .chunks_exact(2)
            .all(|word| u16::from_le_bytes([word[0], word[1]]) & 0x7c00 != 0x7c00),
        "nonfinite HDR output"
    );
    assert!(
        bytes
            .chunks_exact(8)
            .any(|pixel| pixel[..6].iter().any(|v| *v != 0)),
        "no radiance witness"
    );
    drop(mapped);
    output.unmap();
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    bytes
}

#[test]
#[ignore = "Real background native warmup; set AIR_GPU_BACKEND=vulkan or dx12"]
fn actorless_native_warmup_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("AIR_GPU_BACKEND=vulkan or dx12 required"),
    };
    let setup = crate::gfx::instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..wgpu::InstanceDescriptor::from_env_or_default()
    })
    .unwrap();
    println!(
        "Warmup compiler policy: {:?}, legacy={}",
        setup.compiler_note, setup.legacy_fallback
    );
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!("Warmup adapter: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: ProTransportPass::required_features(),
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    // Same shader profile, different content requests: shader ID alone is not a valid key.
    let mut actorless_image = None;
    let reuse_base = std::env::var("AIR_NATIVE_WARMUP_REUSE_BASE_QA").as_deref() == Ok("1");
    let mut cached = None;
    for actors in [SceneActors::None, SceneActors::Astronaut] {
        let request = WarmupRequest::new(ShaderProfile::WorldDry, actors);
        let progress = ShaderProgress::default();
        request.queue_progress(&progress).unwrap();
        let started = Instant::now();
        let reused = cached.is_some();
        let mut state = spawn_ray_warmup(
            device.clone(),
            queue.clone(),
            request,
            32,
            progress.clone(),
            cached.take(),
            std::sync::Arc::new(()),
        );
        let ready = loop {
            if let Some(result) = poll_ray_warmup(&mut state) {
                break result.unwrap();
            }
            assert!(
                started.elapsed().as_secs() < 180,
                "warmup timeout: {:?}",
                progress.rows()
            );
            device.poll(wgpu::Maintain::Poll);
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        assert_eq!(ready.request, request);
        assert_eq!(ready.graph.profile, request.profile);
        assert_eq!(ready.character.is_some(), actors == SceneActors::Astronaut);
        let rows = progress.rows();
        assert!(rows.iter().all(|r| r.state == "ready"), "{rows:?}");
        assert_eq!(
            rows.iter().any(|r| r.id == "character"),
            actors == SceneActors::Astronaut
        );
        for row in &rows {
            let loaded_content = matches!(row.id.as_str(), "textures" | "character");
            assert_eq!(row.milliseconds.is_some(), !reused || loaded_content, "{row:?}");
        }
        println!(
            "{request:?}: {}ms, rows={rows:?}",
            started.elapsed().as_millis()
        );
        assert!(!state.is_running());
        assert!(poll_ray_warmup(&mut state).is_none());
        let pixels = render_empty_actor_frame(&device, &queue, &ready);
        if actors == SceneActors::None {
            actorless_image = Some(pixels);
            if reuse_base {
                cached = Some(ready.graph);
            }
        } else {
            assert_eq!(
                actorless_image.as_ref().unwrap(),
                &pixels,
                "unused actor resource demand changed environment frame"
            );
        }
    }
    device.poll(wgpu::Maintain::Wait);
}
