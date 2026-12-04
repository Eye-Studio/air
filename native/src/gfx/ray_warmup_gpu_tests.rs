use super::*;
use crate::gfx::pro_transport::ProTransportPass;
use crate::gfx::textures::SceneTextures;
use crate::gfx::ProPreviewLaunch;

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
        orbital_geometry: false,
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
    let scene_textures = ready
        .scene_textures
        .as_ref()
        .expect("warmup without prior preview publish");
    let view = ready
        .graph
        .trace()
        .capture_view(device, &frame, &camera, &buffers, scene_textures)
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

fn dispatch_progressive_preview_launch(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    launch: &ProPreviewLaunch,
    scene_textures: &SceneTextures,
) -> Vec<u8> {
    use crate::gfx::{
        pro_resources,
        scene_buffers::SceneBuffers,
        uniforms::{FrameState, ViewState},
    };
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let image = pro_resources::image(
        device,
        "progressive-preview-scene",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        device,
        "progressive-preview-focus",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let targets = launch
        .create_preview_targets(device, &image, &focus)
        .unwrap();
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
        orbital_geometry: false,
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
    let view = launch
        .trace
        .capture_view(device, &frame, &camera, &buffers, scene_textures)
        .unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    launch
        .encode_preview_launch(&mut encoder, &view, &targets)
        .unwrap();
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("progressive-preview-readback"),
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
            buffer: &readback,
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
    readback
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            tx.send(result).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = readback.slice(..).get_mapped_range();
    let bytes: Vec<u8> = (0..9)
        .flat_map(|row| mapped[row * 256..row * 256 + 13 * 8].iter().copied())
        .collect();
    assert!(
        bytes
            .chunks_exact(2)
            .all(|word| u16::from_le_bytes([word[0], word[1]]) & 0x7c00 != 0x7c00),
        "nonfinite HDR scene output"
    );
    assert!(
        bytes
            .chunks_exact(8)
            .any(|pixel| pixel[..6].iter().any(|v| *v != 0)),
        "preview launch produced clear-only scene HDR"
    );
    drop(mapped);
    readback.unmap();
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    bytes
}

#[test]
#[ignore = "Real GPU progressive preview Trace->Preview->Output; AIR_GPU_BACKEND=vulkan or dx12"]
fn progressive_preview_launch_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("AIR_GPU_BACKEND=vulkan or dx12 required"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..wgpu::InstanceDescriptor::from_env_or_default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: ProTransportPass::required_features(),
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let request = WarmupRequest {
        profile: ShaderProfile::WorldDry,
        actors: SceneActors::None,
    };
    let progressive = crate::gfx::shader_progress::ProgressiveLaunchPolicy::resolve(
        adapter.get_info().backend,
        request.profile,
        super::ordinary_world_dry_earth_or_rocket(request),
        crate::gfx::shader_progress::ProgressiveLaunchEnv::ForceOn,
    );
    let progress = ShaderProgress::default();
    request.queue_progress(&progress, progressive).unwrap();
    let started = Instant::now();
    let mut state = spawn_ray_warmup(
        device.clone(),
        queue.clone(),
        request,
        32,
        progress.clone(),
        progressive,
    );
    let mut dispatched = false;
    loop {
        match poll_ray_warmup(&mut state) {
            Some(RayWarmupPoll::Preview(ready)) => {
                assert_eq!(ready.request, request);
                dispatch_progressive_preview_launch(
                    &device,
                    &queue,
                    &ready.launch,
                    &ready.scene_textures,
                );
                dispatched = true;
            }
            Some(RayWarmupPoll::Terminal(result)) => {
                let terminal = result.unwrap();
                assert_eq!(terminal.request, request);
                assert!(terminal.graph.preview_launch().is_some());
                if !dispatched {
                    let launch = terminal.graph.preview_launch().unwrap();
                    let scene_textures = terminal
                        .scene_textures
                        .as_ref()
                        .expect("non-display progressive warmup keeps scene textures");
                    dispatch_progressive_preview_launch(
                        &device,
                        &queue,
                        &launch,
                        scene_textures,
                    );
                    dispatched = true;
                }
                let rows = progress.rows();
                assert!(rows.iter().all(|r| r.state == "ready"), "{rows:?}");
                assert!(rows.iter().any(|r| r.id == "preview"));
                assert!(rows.iter().any(|r| r.id == "output"));
                break;
            }
            None => {}
        }
        assert!(
            started.elapsed().as_secs() < 180,
            "progressive preview warmup timeout: {:?}",
            progress.rows()
        );
        device.poll(wgpu::Maintain::Poll);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert!(dispatched);
    device.poll(wgpu::Maintain::Wait);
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
    for actors in [SceneActors::None, SceneActors::Astronaut] {
        let request = WarmupRequest {
            profile: ShaderProfile::WorldDry,
            actors,
        };
        let progress = ShaderProgress::default();
        request
            .queue_progress(&progress, crate::gfx::shader_progress::ProgressiveLaunchPolicy::DISABLED)
            .unwrap();
        let started = Instant::now();
        let mut state = spawn_ray_warmup(
            device.clone(),
            queue.clone(),
            request,
            32,
            progress.clone(),
            crate::gfx::shader_progress::ProgressiveLaunchPolicy::DISABLED,
        );
        let ready = loop {
            match poll_ray_warmup(&mut state) {
                Some(crate::gfx::ray_init::RayWarmupPoll::Preview(_)) => {}
                Some(crate::gfx::ray_init::RayWarmupPoll::Terminal(result)) => {
                    break result.unwrap();
                }
                None => {}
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
        assert!(rows.iter().all(|r| r.milliseconds.is_some()));
        println!(
            "{request:?}: {}ms, rows={rows:?}",
            started.elapsed().as_millis()
        );
        assert!(!state.is_running());
        assert!(poll_ray_warmup(&mut state).is_none());
        let pixels = render_empty_actor_frame(&device, &queue, &ready);
        if actors == SceneActors::None {
            actorless_image = Some(pixels);
        } else {
            assert_eq!(
                actorless_image.as_ref().unwrap(),
                &pixels,
                "unused actor resource demand changed environment frame"
            );
        }
        drop(ready);
    }
    device.poll(wgpu::Maintain::Wait);
}

fn dispatch_orbit_relief_progressive_preview(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    launch: &ProPreviewLaunch,
    scene_textures: &SceneTextures,
) -> Vec<u8> {
    use crate::gfx::orbit_relief_gpu_tests::radial_view;
    use crate::gfx::{
        pro_resources,
        scene_buffers::SceneBuffers,
        uniforms::FrameState,
    };
    use crate::world::default_relief::load_default_relief;

    const RADIUS: f32 = 6_371_000.0;
    assert_eq!(launch.profile, ShaderProfile::WorldDryRelief);
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let image = pro_resources::image(
        device,
        "orbit-progressive-preview-scene",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        device,
        "orbit-progressive-preview-focus",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let targets = launch
        .create_preview_targets(device, &image, &focus)
        .unwrap();
    let packet = load_default_relief(f64::from(RADIUS)).expect("embedded relief packet");
    let buffers = SceneBuffers::new_with_global_relief(device, packet).unwrap();
    let frame = FrameState {
        gravity_body_radius: RADIUS,
        render_width: 13.,
        render_height: 9.,
        sphere_count: 0.,
        ..Default::default()
    };
    let camera = radial_view([0.0, 0.0, 1.0], 100_000.0, false);
    let view = launch
        .trace
        .capture_view(device, &frame, &camera, &buffers, scene_textures)
        .unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    launch
        .encode_preview_launch(&mut encoder, &view, &targets)
        .unwrap();
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("orbit-progressive-preview-readback"),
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
            buffer: &readback,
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
    readback
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            tx.send(result).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = readback.slice(..).get_mapped_range();
    let bytes: Vec<u8> = (0..9)
        .flat_map(|row| mapped[row * 256..row * 256 + 13 * 8].iter().copied())
        .collect();
    assert!(
        bytes
            .chunks_exact(2)
            .all(|word| u16::from_le_bytes([word[0], word[1]]) & 0x7c00 != 0x7c00),
        "nonfinite HDR preview scene output"
    );
    assert!(
        bytes
            .chunks_exact(8)
            .any(|pixel| pixel[..6].iter().any(|v| *v != 0)),
        "orbit relief preview launch produced clear-only scene HDR"
    );
    drop(mapped);
    readback.unmap();
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    bytes
}

fn render_orbit_relief_canonical_frame(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    ready: &RayWarmupResult,
    scene_textures: &SceneTextures,
) -> Vec<u8> {
    use crate::gfx::orbit_relief_gpu_tests::radial_view;
    use crate::gfx::{
        pro_frame::FrameOptions,
        pro_resources,
        scene_buffers::SceneBuffers,
        uniforms::FrameState,
    };
    use crate::world::default_relief::load_default_relief;

    const RADIUS: f32 = 6_371_000.0;
    assert_eq!(ready.graph.profile, ShaderProfile::WorldDryRelief);
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let image = pro_resources::image(
        device,
        "orbit-canonical-scene",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        device,
        "orbit-canonical-focus",
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = ready
        .graph
        .create_targets(device, &image, &focus)
        .unwrap();
    let packet = load_default_relief(f64::from(RADIUS)).expect("embedded relief packet");
    let buffers = SceneBuffers::new_with_global_relief(device, packet).unwrap();
    let frame = FrameState {
        gravity_body_radius: RADIUS,
        render_width: 13.,
        render_height: 9.,
        sphere_count: 0.,
        ..Default::default()
    };
    let camera = radial_view([0.0, 0.0, 1.0], 100_000.0, false);
    let view = ready
        .graph
        .trace()
        .capture_view(device, &frame, &camera, &buffers, scene_textures)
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
        label: Some("orbit-canonical-readback"),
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
        "nonfinite HDR canonical output"
    );
    assert!(
        bytes
            .chunks_exact(8)
            .any(|pixel| pixel[..6].iter().any(|v| *v != 0)),
        "canonical publication produced clear-only scene HDR"
    );
    drop(mapped);
    output.unmap();
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    bytes
}

#[test]
fn orbit_early_preview_armed_does_not_change_earth_world_dry_progressive_default() {
    use crate::gfx::shader_progress::ProgressiveLaunchPolicy;
    let earth = WarmupRequest {
        profile: ShaderProfile::WorldDry,
        actors: SceneActors::Astronaut,
    };
    let env = ProgressiveLaunchPolicy::read_env();
    let expected = ProgressiveLaunchPolicy::resolve_with_scene_inputs(
        wgpu::Backend::Dx12,
        ShaderProfile::WorldDry,
        true,
        true,
        env,
        true,
    );
    let via_worker = resolve_progressive_launch_policy_for_scene_inputs(
        wgpu::Backend::Dx12,
        earth,
        true,
        true,
    );
    assert_eq!(via_worker, expected);
}

#[test]
#[ignore = "Opt-in Orbit WorldDryRelief progressive preview witness; Windows+AIR_GPU_BACKEND=dx12; AIR_NATIVE_ORBIT_PREVIEW_GPU=1; topology/HDR radiance only, not preview==canonical visual acceptance"]
fn orbit_world_dry_relief_progressive_preview_gpu() {
    match std::env::var("AIR_NATIVE_ORBIT_PREVIEW_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_ORBIT_PREVIEW_GPU=1 for this bounded witness"),
    }
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Orbit early preview policy requires AIR_GPU_BACKEND=dx12 on Windows"),
    };
    let request = WarmupRequest {
        profile: ShaderProfile::WorldDryRelief,
        actors: SceneActors::None,
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..wgpu::InstanceDescriptor::from_env_or_default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    assert_eq!(adapter.get_info().backend, wgpu::Backend::Dx12);
    let progressive = super::resolve_progressive_launch_policy_for_scene_inputs(
        adapter.get_info().backend,
        request,
        true,
        true,
    );
    assert!(
        progressive.compile_progressive_core && progressive.display_progressive_preview,
        "orbit armed policy must compile and display preview on Windows DX12: {progressive:?}"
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
    let progress = ShaderProgress::default();
    request.queue_progress(&progress, progressive).unwrap();
    let rows = progress.rows();
    let queued: Vec<_> = rows.iter().map(|r| r.id.as_str()).collect();
    assert!(
        queued.iter().copied().eq([
            "textures",
            "trace",
            "preview",
            "output",
            "directPrepare",
            "directLighting",
            "directSolarVisibility",
            "directSolarLighting",
            "directCompose",
            "atmosphere"
        ]
        .into_iter()),
        "unexpected progressive checklist order: {queued:?}"
    );
    let started = Instant::now();
    let mut state = spawn_ray_warmup(
        device.clone(),
        queue.clone(),
        request,
        32,
        progress.clone(),
        progressive,
    );
    let mut preview_bytes = None;
    let mut preview_textures = None;
    let mut preview_before_terminal = false;
    loop {
        match poll_ray_warmup(&mut state) {
            Some(RayWarmupPoll::Preview(ready)) => {
                assert!(!preview_before_terminal);
                preview_before_terminal = true;
                assert_eq!(ready.request.profile, ShaderProfile::WorldDryRelief);
                assert_eq!(ready.profile, ShaderProfile::WorldDryRelief);
                assert_eq!(ready.launch.profile, ShaderProfile::WorldDryRelief);
                let bytes = dispatch_orbit_relief_progressive_preview(
                    &device,
                    &queue,
                    &ready.launch,
                    &ready.scene_textures,
                );
                preview_bytes = Some(bytes);
                preview_textures = Some(ready.scene_textures);
            }
            Some(RayWarmupPoll::Terminal(result)) => {
                let terminal = result.unwrap();
                assert_eq!(terminal.request.profile, ShaderProfile::WorldDryRelief);
                assert!(preview_before_terminal, "Preview event must precede terminal");
                assert!(terminal.scene_textures.is_none(), "textures stay with preview publish");
                let launch = terminal.graph.preview_launch().expect("canonical retains launch");
                assert_eq!(launch.profile, ShaderProfile::WorldDryRelief);
                assert!(
                    terminal.graph.preview_pass().is_some(),
                    "canonical graph retains owned preview pass after finish_progressive_launch"
                );
                let textures = preview_textures.as_ref().expect("preview-owned scene textures");
                let canonical_bytes =
                    render_orbit_relief_canonical_frame(&device, &queue, &terminal, textures);
                let preview = preview_bytes.expect("preview witness bytes");
                assert_ne!(
                    preview, canonical_bytes,
                    "intentionally incomplete preview must not be asserted equal to canonical HDR; witness only"
                );
                let rows = progress.rows();
                assert!(rows.iter().all(|r| r.state == "ready"), "{rows:?}");
                assert!(rows.iter().map(|r| r.id.as_str()).eq(queued.iter().copied()));
                break;
            }
            None => {}
        }
        assert!(
            started.elapsed().as_secs() < 300,
            "orbit relief progressive warmup timeout: {:?}",
            progress.rows()
        );
        device.poll(wgpu::Maintain::Poll);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    device.poll(wgpu::Maintain::Wait);
}
