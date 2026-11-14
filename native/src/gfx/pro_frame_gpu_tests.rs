use super::*;
use crate::gfx::{scene_buffers::SceneBuffers, textures::SceneTextures, uniforms::ViewState};
use crate::scene::{pack_scene_gpu, SphereInstance};

fn poison_half_image(queue: &wgpu::Queue, texture: &wgpu::Texture) {
    let bytes = 0x7e01u16.to_le_bytes().repeat((texture.width()*texture.height()*4) as usize);
    queue.write_texture(texture.as_image_copy(), &bytes, wgpu::TexelCopyBufferLayout {
        offset: 0, bytes_per_row: Some(texture.width()*8), rows_per_image: Some(texture.height()),
    }, texture.size());
}

pub(super) fn read_bytes(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    bytes_per_pixel: u32,
) -> Vec<u8> {
    let width = texture.width();
    let height = texture.height();
    let row = (width * bytes_per_pixel).div_ceil(256) * 256;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("pro-frame-admission-readback"),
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

fn half(word: u16) -> f32 {
    let sign = if word & 0x8000 == 0 { 1.0 } else { -1.0 };
    let exponent = (word >> 10) & 31;
    let fraction = word & 1023;
    match exponent {
        0 => sign * f32::from(fraction) * 2.0f32.powi(-24),
        31 => {
            if fraction == 0 {
                sign * f32::INFINITY
            } else {
                f32::NAN
            }
        }
        _ => sign * (1.0 + f32::from(fraction) / 1024.0) * 2.0f32.powi(i32::from(exponent) - 15),
    }
}

pub(super) fn finite_rgba(bytes: &[u8], label: &str) -> Vec<[f32; 4]> {
    bytes
        .chunks_exact(8)
        .enumerate()
        .map(|(pixel, rgba)| {
            let values: [f32; 4] = std::array::from_fn(|channel| {
                half(u16::from_le_bytes([
                    rgba[channel * 2],
                    rgba[channel * 2 + 1],
                ]))
            });
            assert!(
                values.iter().all(|v| v.is_finite()),
                "{label} pixel {pixel}: {values:?}"
            );
            values
        })
        .collect()
}

#[test]
#[ignore = "Explicit native frame GPU acceptance; set AIR_GPU_BACKEND=vulkan or dx12"]
fn native_pro_frame_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("metal") => wgpu::Backends::METAL,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan, dx12 or metal"),
    };
    let mut descriptor = wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    };
    if let Ok(directory) = std::env::var("AIR_DXC_DIRECTORY") {
        assert_eq!(backend, wgpu::Backends::DX12);
        let directory = std::path::Path::new(&directory);
        let dxc = directory.join("dxcompiler.dll");
        let dxil = directory.join("dxil.dll");
        assert!(
            dxc.is_file() && dxil.is_file(),
            "DXC requires both SDK libraries"
        );
        descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
            dxc_path: dxc.to_string_lossy().into_owned(),
            dxil_path: dxil.to_string_lossy().into_owned(),
        };
    }
    let instance = wgpu::Instance::new(&descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("Requested GPU adapter unavailable");
    let limits = wgpu::Limits {
        max_storage_textures_per_shader_stage: 7,
        ..Default::default()
    };
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    assert!(limits.check_limits(&adapter.limits()));
    assert!(adapter.features().contains(features));
    println!("Pro frame adapter: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: limits,
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let progress = ShaderProgress::default();
    let mut graph = pollster::block_on(ProFrameGraph::new(&device, ShaderProfile::Lab, &progress))
        .expect("Lab core graph compilation failed");

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let scene = pro_resources::image(
        &device,
        "frame-scene",
        65,
        45,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "frame-focus",
        65,
        45,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    let textures = SceneTextures::minimal(&device, &queue);
    // Center ray hits (0, 0, 2.586), normal ~(-1/3, 0, -0.943).
    // Its reflected ray ~(-0.629, 0, -0.778) intersects the off-camera emitter.
    let spheres = [
        SphereInstance {
            center: [0.5, 0.0, 4.0],
            radius: 1.5,
            color: [0.08, 0.12, 0.2],
            reflectivity: 1.0,
            roughness: 0.0,
            emission: 0.0,
        },
        SphereInstance {
            center: [-3.0, 0.0, -1.125],
            radius: 1.0,
            color: [1.0, 0.15, 0.025],
            reflectivity: 0.0,
            roughness: 0.0,
            emission: 8.0,
        },
    ];
    buffers.upload(&queue, &pack_scene_gpu(&spheres, &[], &[]));
    let mut frame = FrameState {
        fov: 60.0,
        sphere_count: 2.0,
        box_count: 0.0,
        line_light_count: 0.0,
        gravity_body_radius: 0.0,
        render_width: 65.0,
        render_height: 45.0,
        ambient_method: 1.0,
        enable_atmosphere: 0.0,
        enable_sun: 0.0,
        enable_reflections: 1.0,
        enable_smart_reflections: 0.0,
        reflection_blur_method: 0.0,
        reflection_max_dist: 140.0,
        enable_aa: 0.0,
        aperture: 0.0,
        dof_mode: 0.0,
        enable_lens_ghosts: 0.0,
        enable_lens_streak: 0.0,
        glow_strength: 0.0,
        cloud_layer: [0.0; 4],
        time: 12.5,
        ..Default::default()
    };
    let camera = ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: 65.0,
        resolution_height: 45.0,
        eye_offset_x: 0.0,
        cam_pos: [0.0; 3],
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0; 3],
        camera_height: 0.0,
        render_origin: [0.0; 3],
        cam_forward: Some([0.0, 0.0, 1.0]),
        cam_right: Some([1.0, 0.0, 0.0]),
        cam_up: Some([0.0, 1.0, 0.0]),
    };
    let view = graph
        .trace
        .capture_view(&device, &frame, &camera, &buffers, &textures)
        .unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph
        .encode(
            &device,
            &mut encoder,
            &view,
            &mut targets,
            FrameOptions::default(),
        )
        .unwrap();
    queue.submit([encoder.finish()]);
    let base_bytes = read_bytes(&device, &queue, &scene, 8);
    let base = finite_rgba(&base_bytes, "base scene");
    finite_rgba(&read_bytes(&device, &queue, &focus, 8), "base focus");
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "Core frame GPU validation failed"
    );

    // Poison primary visibility so even a trace-only partial encode is observable.
    let poison = 0x7fc00001u32.to_le_bytes().repeat(65 * 45 * 4);
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &targets.primary.textures()[0],
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &poison,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(65 * 16),
            rows_per_image: Some(45),
        },
        targets.primary.textures()[0].size(),
    );
    let owner = std::mem::replace(&mut targets.owner, std::sync::Arc::new(()));
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut rejected = device.create_command_encoder(&Default::default());
    let error = graph
        .encode(
            &device,
            &mut rejected,
            &view,
            &mut targets,
            FrameOptions::default(),
        )
        .unwrap_err();
    assert!(error.contains("owner and pipeline revision"));
    queue.submit([rejected.finish()]);
    assert_eq!(
        read_bytes(&device, &queue, &targets.primary.textures()[0], 16),
        poison
    );
    assert_eq!(read_bytes(&device, &queue, &scene, 8), base_bytes);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    targets.owner = owner;

    let optional = pollster::block_on(OptionalPasses::compile(
        &device,
        ShaderProfile::Lab,
        OptionalKind::Reflections,
        &progress,
    ))
    .expect("Lab reflections compilation failed");
    assert!(matches!(
        &optional,
        OptionalPasses::Reflections { glass: None, .. }
    ));
    graph.attach(optional);
    assert!(graph.has(OptionalKind::Reflections));
    assert_ne!(targets.revision, graph.revision());
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut rejected = device.create_command_encoder(&Default::default());
    let error = graph
        .encode(
            &device,
            &mut rejected,
            &view,
            &mut targets,
            FrameOptions::default(),
        )
        .unwrap_err();
    assert!(error.contains("owner and pipeline revision"));
    queue.submit([rejected.finish()]);
    assert_eq!(
        read_bytes(&device, &queue, &targets.primary.textures()[0], 16),
        poison
    );
    assert_eq!(read_bytes(&device, &queue, &scene, 8), base_bytes);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut reflected_targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph
        .encode(
            &device,
            &mut encoder,
            &view,
            &mut reflected_targets,
            FrameOptions::default(),
        )
        .unwrap();
    queue.submit([encoder.finish()]);
    let reflected = finite_rgba(&read_bytes(&device, &queue, &scene, 8), "reflected scene");
    finite_rgba(&read_bytes(&device, &queue, &focus, 8), "reflected focus");
    let hits = read_bytes(
        &device,
        &queue,
        &reflected_targets.primary.textures()[0],
        16,
    );
    let center = 22 * 65 + 32;
    // Primary hit0 stores normal.xyz and metric distance in alpha.
    let hit_distance =
        f32::from_le_bytes(hits[center * 16 + 12..center * 16 + 16].try_into().unwrap());
    assert!(
        (hit_distance - 2.5857863).abs() < 0.01,
        "Center ray must hit the mirror sphere: {hit_distance}"
    );
    let changed = base
        .iter()
        .zip(&reflected)
        .filter(|(a, b)| (0..3).any(|c| (a[c] - b[c]).abs() > 0.001))
        .count();
    assert!(changed > 0, "Reflections made no RGB difference");
    assert!(
        reflected[center][0] > base[center][0] + 0.01,
        "Off-camera red emitter missing from mirror: base={:?}, reflection={:?}",
        base[center],
        reflected[center]
    );
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "Reflection frame GPU validation failed"
    );
    println!("Lab core/reflections: {changed}/2925 changed pixels; center {:?} -> {:?}; foreign-owner and stale-revision admission passed", base[center], reflected[center]);

    // Open mirror fixture includes positive secondary sky misses. Solar is
    // required even with Sun disabled: Local intentionally leaves sky black.
    let sky_reference = read_bytes(&device, &queue, &scene, 8);
    let sky_intermediate = read_bytes(&device, &queue, reflected_targets.reflection.as_ref().unwrap().specular.output(), 8);
    let mut negative = pollster::block_on(crate::gfx::pro_transport::ProTransportPass::new_for_graph(
        &device, ShaderProfile::Lab, crate::gfx::pro_transport::TransportKind::Specular)).unwrap();
    negative.omit_solar_negative_control();
    graph.attach(OptionalPasses::Reflections { glass: None, specular: negative });
    reflected_targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph.encode(&device, &mut encoder, &view, &mut reflected_targets, FrameOptions::default()).unwrap();
    queue.submit([encoder.finish()]);
    let omitted = read_bytes(&device, &queue, &scene, 8);
    let omitted_intermediate = read_bytes(&device, &queue, reflected_targets.reflection.as_ref().unwrap().specular.output(), 8);
    assert!(omitted_intermediate != sky_intermediate, "Solar omission must alter actual intermediate image");
    let sky_changes = omitted.chunks_exact(8).zip(sky_reference.chunks_exact(8)).filter(|(a,b)| a != b).count();
    assert!(sky_changes > 0, "No-Sun fixture must positively witness secondary sky restoration");
    let canonical = pollster::block_on(crate::gfx::pro_transport::ProTransportPass::new_for_graph(
        &device, ShaderProfile::Lab, crate::gfx::pro_transport::TransportKind::Specular)).unwrap();
    graph.attach(OptionalPasses::Reflections { glass: None, specular: canonical });
    reflected_targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph.encode(&device, &mut encoder, &view, &mut reflected_targets, FrameOptions::default()).unwrap();
    queue.submit([encoder.finish()]);
    assert!(read_bytes(&device, &queue, &scene, 8) == sky_reference, "Canonical restoration must recover exact sky pixels");
    assert!(read_bytes(&device, &queue, reflected_targets.reflection.as_ref().unwrap().specular.output(), 8) == sky_intermediate);
    println!("No-Sun secondary sky: {sky_changes} positive omission pixels and exact canonical recovery");

    // Actual shared fixed-bank pipelines, with a positive sky witness above.
    let split_pass = pollster::block_on(crate::gfx::pro_transport::ProTransportPass::compile_graph(
        &device, ShaderProfile::Lab, crate::gfx::pro_transport::TransportKind::Specular,
        &progress, ShaderProfile::Lab.graph("specular-split-color").unwrap(),
    )).expect("Split-color shared source pipeline compilation");
    assert!(split_pass.is_split_color());
    graph.attach(OptionalPasses::Reflections { glass: None, specular: split_pass });
    reflected_targets = graph.create_targets(&device, &scene, &focus).unwrap();
    assert_eq!(reflected_targets.reflection.as_ref().unwrap().specular.scratch_bytes(), 4194304);
    for poison in [0x7fc00000, 0xa5a5a5a5] {
        reflected_targets.reflection.as_ref().unwrap().specular.poison_scratch(&queue, poison);
        poison_half_image(&queue, &scene);
        poison_half_image(&queue, reflected_targets.reflection.as_ref().unwrap().specular.output());
        let mut encoder = device.create_command_encoder(&Default::default());
        graph.encode(&device, &mut encoder, &view, &mut reflected_targets, FrameOptions::default()).unwrap();
        queue.submit([encoder.finish()]);
        assert!(read_bytes(&device, &queue, &scene, 8) == sky_reference, "Split-color positive sky final must be exact after poison");
        assert!(read_bytes(&device, &queue, reflected_targets.reflection.as_ref().unwrap().specular.output(), 8) == sky_intermediate,
            "Split-color positive sky intermediate must be exact after poison");
    }
    println!("Split-color sky: final/intermediate exact with NaN/A5 poisoned inactive banks; small view allocation4MiB");

    // Compare both complete images after alternating viewport widths, stereo
    // offsets, camera positions and a real target resize. No cached pixel mask.
    for (width, height, eye_parts) in [
        (65u32, 45u32, vec![(0u32,32u32,-0.1f32),(32,33,0.1)]),
        (37,19,vec![(0,37,0.25)]),
        (65,45,vec![(0,65,0.0)]),
    ] {
        frame.render_width = width as f32; frame.render_height = height as f32;
        let pair_scene = pro_resources::image(&device, "split-view-scene", width, height, wgpu::TextureFormat::Rgba16Float).unwrap();
        let pair_focus = pro_resources::image(&device, "split-view-focus", width, height, wgpu::TextureFormat::Rgba16Float).unwrap();
        let mut reference = None;
        for variant in ["specular", "specular-split-color"] {
            let pass = pollster::block_on(crate::gfx::pro_transport::ProTransportPass::compile_graph(
                &device, ShaderProfile::Lab, crate::gfx::pro_transport::TransportKind::Specular,
                &progress, ShaderProfile::Lab.graph(variant).unwrap())).unwrap();
            assert_eq!(pass.is_split_color(), variant == "specular-split-color");
            graph.attach(OptionalPasses::Reflections { glass: None, specular: pass });
            let mut pair_targets = graph.create_targets(&device, &pair_scene, &pair_focus).unwrap();
            if variant == "specular-split-color" {
                poison_half_image(&queue, &pair_scene);
                poison_half_image(&queue, pair_targets.reflection.as_ref().unwrap().specular.output());
            }
            for &(offset, eye_width, shift) in &eye_parts {
                let eye = ViewState {
                    orbital_coordinates: None, ray_y_sign: camera.ray_y_sign,
                    coverage_sample_index: camera.coverage_sample_index,
                    resolution_width: eye_width as f32, resolution_height: height as f32,
                    eye_offset_x: offset as f32, cam_pos: [shift,0.,0.],
                    cam_yaw: camera.cam_yaw, cam_pitch: camera.cam_pitch, cam_roll: camera.cam_roll,
                    body_center: camera.body_center, camera_height: camera.camera_height,
                    render_origin: camera.render_origin,
                    cam_forward: camera.cam_forward, cam_right: camera.cam_right, cam_up: camera.cam_up,
                };
                let eye_view = graph.trace.capture_view(&device, &frame, &eye, &buffers, &textures).unwrap();
                if variant == "specular-split-color" {
                    pair_targets.reflection.as_ref().unwrap().specular.poison_scratch(&queue, 0x7fc00000);
                }
                let mut encoder = device.create_command_encoder(&Default::default());
                graph.encode(&device, &mut encoder, &eye_view, &mut pair_targets, FrameOptions::default()).unwrap();
                queue.submit([encoder.finish()]);
            }
            let images = (read_bytes(&device, &queue, &pair_scene, 8),
                read_bytes(&device, &queue, pair_targets.reflection.as_ref().unwrap().specular.output(), 8));
            if let Some(expected) = &reference { assert!(&images == expected, "Split-color resize/stereo/view images differ {width}x{height}"); }
            else { reference = Some(images); }
        }
    }
    frame.render_width = 65.; frame.render_height = 45.;
    reflected_targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph.encode(&device, &mut encoder, &view, &mut reflected_targets, FrameOptions::default()).unwrap();
    queue.submit([encoder.finish()]);
    assert!(read_bytes(&device, &queue, &scene, 8) == sky_reference);
    println!("Split-color resize/stereo/view-change: complete final/intermediate exact; no stale color after poisoned views");

    // OFF must omit Specular commands, not merely take a shader passthrough.
    // Compare with the full pipeline under the same OFF uniforms, then recover ON.
    let reflected_bytes = read_bytes(&device, &queue, &scene, 8);
    let mut off_frame = FrameState { enable_reflections: 0., previous_camera: None, ..frame };
    off_frame.render_solver_mode = 0.;
    let off_view = graph.trace.capture_view(&device, &off_frame, &camera, &buffers, &textures).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph.encode(&device, &mut encoder, &off_view, &mut reflected_targets, FrameOptions::default()).unwrap();
    queue.submit([encoder.finish()]);
    let off_reference = read_bytes(&device, &queue, &scene, 8);
    finite_rgba(&off_reference, "full OFF reference");
    let poison_specular = 0x7e01u16.to_le_bytes().repeat(65 * 45 * 4);
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    {
        let image = reflected_targets.reflection.as_ref().unwrap().specular.output();
        queue.write_texture(image.as_image_copy(), &poison_specular,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(65 * 8), rows_per_image: Some(45) }, image.size());
    }
    for _ in 0..2 {
        let mut encoder = device.create_command_encoder(&Default::default());
        graph.encode(&device, &mut encoder, &off_view, &mut reflected_targets, FrameOptions::from_frame(&off_frame)).unwrap();
        queue.submit([encoder.finish()]);
        assert_eq!(read_bytes(&device, &queue, &scene, 8), off_reference, "Specular bypass must retain the full OFF output");
        assert_eq!(read_bytes(&device, &queue, reflected_targets.reflection.as_ref().unwrap().specular.output(), 8), poison_specular,
            "OFF Specular output must remain untouched");
    }
    let on_view = graph.trace.capture_view(&device, &frame, &camera, &buffers, &textures).unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph.encode(&device, &mut encoder, &on_view, &mut reflected_targets, FrameOptions::from_frame(&frame)).unwrap();
    queue.submit([encoder.finish()]);
    assert_eq!(read_bytes(&device, &queue, &scene, 8), reflected_bytes, "ON must restore the original reflected frame");
    finite_rgba(&read_bytes(&device, &queue, reflected_targets.reflection.as_ref().unwrap().specular.output(), 8), "recovered Specular output");
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("Specular demand OFF/OFF/ON: full OFF equality, untouched poison and original ON recovery passed");

    // Ordinary scene packet + native actor owner, not an isolated raster-only draw.
    let authored = crate::scene::ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
    let eye = authored.default_camera();
    let basis = eye.basis_for_scene(&authored);
    let decoded = crate::gfx::textures::DecodedSceneTextures::load_for_scene(
        &crate::gfx::textures::project_root(),
        1024,
        crate::gfx::textures::SceneTextureRequirements::LAB,
    )
    .unwrap();
    let mipmaps =
        pollster::block_on(crate::gfx::textures::mipmap::MipmapPass::new(&device)).unwrap();
    let authored_textures = decoded.upload(&device, &queue, Some(&mipmaps)).unwrap();
    let mut actor =
        pollster::block_on(crate::gfx::native_character::NativeCharacter::new(&device)).unwrap();
    actor.reset_scene(&authored);
    let packet = authored
        .to_gpu()
        .shifted_by(authored.render_origin().sub(eye.pos).as_f32());
    let mut actor_buffers = SceneBuffers::new_with_water_capability(&device, false);
    actor_buffers.upload(&queue, &packet);
    let mut f = FrameState {
        fov: 120.,
        render_width: 259.,
        render_height: 131.,
        sphere_count: packet.sphere_count as f32,
        box_count: packet.box_count as f32,
        line_light_count: packet.line_light_count as f32,
        aperture: 0.,
        enable_aa: 0.,
        ..Default::default()
    };
    f.apply_lab_scene();
    let actor_uniforms = actor
        .prepare(&queue, 0.4, &eye, &authored, &f, 259, 131, true, None, None)
        .unwrap();
    actor_buffers
        .upload_character(&device, &queue, &actor.shadow.data)
        .unwrap();
    assert!(
        actor_buffers.character_buffer.size() > 262144,
        "Full BVH must grow beyond old 4096-triangle allocation"
    );
    let v = ViewState {
        resolution_width: 259.,
        resolution_height: 131.,
        cam_yaw: eye.yaw as f32,
        cam_pitch: eye.pitch as f32,
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
        body_center: authored.body_center_at(eye.pos),
        render_origin: eye.pos.as_f32(),
        ..camera
    };
    let actor_scene = pro_resources::image(
        &device,
        "actor-final-scene",
        259,
        131,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let actor_focus = pro_resources::image(
        &device,
        "actor-final-focus",
        259,
        131,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut actor_targets = graph
        .create_targets(&device, &actor_scene, &actor_focus)
        .unwrap();
    let mut images = Vec::new();
    for mode in [0, 0, 1, 2] {
        f.character_bvh_nodes = if mode == 2 {
            actor.shadow.node_count() as u32
        } else {
            0
        };
        let view = graph
            .trace
            .capture_view(&device, &f, &v, &actor_buffers, &authored_textures)
            .unwrap();
        let mut encoder = device.create_command_encoder(&Default::default());
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        graph
            .encode_with_character(
                &device,
                &mut encoder,
                &view,
                &mut actor_targets,
                FrameOptions::default(),
                (mode > 0).then_some(CharacterComposition {
                    pass: &actor.pass,
                    uniforms: &actor_uniforms,
                    materials: &authored_textures,
                }),
            )
            .unwrap();
        queue.submit([encoder.finish()]);
        images.push(finite_rgba(
            &read_bytes(&device, &queue, &actor_scene, 8),
            "composed actor frame",
        ));
        assert!(
            pollster::block_on(device.pop_error_scope()).is_none(),
            "Actor frame validation mode{mode}"
        );
    }
    let material = finite_rgba(
        &read_bytes(&device, &queue, &actor_targets.primary.textures()[2], 8),
        "actor material",
    );
    let char_pixels = material
        .iter()
        .filter(|p| p[2] == 18. && p[3] == -1.)
        .count();
    assert!(
        char_pixels > 30,
        "Shared Pro frame must contain raster astronaut: {char_pixels}"
    );
    let base_repeat = images[0]
        .iter()
        .zip(&images[1])
        .filter(|(a, b)| a.iter().zip(b.iter()).any(|(x, y)| (x - y).abs() > 0.001))
        .count();
    println!("Repeated unmodified base changes: {base_repeat}");
    let silhouette_changes = images[1]
        .iter()
        .zip(&images[2])
        .filter(|(a, b)| a.iter().zip(b.iter()).any(|(x, y)| (x - y).abs() > 0.001))
        .count();
    let shadow_changes = images[2]
        .iter()
        .zip(&images[3])
        .zip(&material)
        .filter(|((a, b), m)| {
            m[2] != 18.
                && a[..3]
                    .iter()
                    .zip(&b[..3])
                    .any(|(x, y)| (x - y).abs() > 0.001)
        })
        .count();
    assert!(
        shadow_changes > 4,
        "Actual authored BVH must affect floor, not only actor pixels: {shadow_changes}"
    );
    let focus_pixels = finite_rgba(
        &read_bytes(&device, &queue, &actor_focus, 8),
        "composed log focus",
    );
    for (focus, m) in focus_pixels
        .iter()
        .zip(&material)
        .filter(|(_, m)| m[2] == 18.)
    {
        assert!(
            focus[1] > 0. && focus[1] < 8. && focus[0].is_finite(),
            "Actor focus must be final log depth: {focus:?}"
        );
    }
    println!("Native scene composition: {char_pixels} actor pixels / {silhouette_changes} silhouette changes / {shadow_changes} full-BVH floor shadow changes; final Output/log focus finite");
    // Compile the exact embedded Android rewrite beside canonical on the same
    // device, then compare an authored full-BVH frame with active Lab emitters.
    let canonical = read_bytes(&device, &queue, &actor_scene, 8);
    ShaderProfile::Lab.validate_dry_source_owner(actor_buffers.allows_water(), actor_buffers.water_enabled()).unwrap();
    let water_capable = SceneBuffers::new_with_water_capability(&device, true);
    assert!(ShaderProfile::Lab.validate_dry_source_owner(water_capable.allows_water(), water_capable.water_enabled()).is_err());
    assert!(graph.trace.capture_view(&device, &f, &v, &water_capable, &authored_textures).is_err(),
        "Mutable water owner must reject before any frame encoder writes");
    let canonical_specular = read_bytes(&device, &queue,
        actor_targets.reflection.as_ref().unwrap().specular.output(), 8);
    for variant in ["specular-dry-source", "specular-dry-compact", "specular-split-color"] {
    let mut candidate_graph = ShaderProfile::Lab.graph(variant).unwrap();
    if variant != "specular-split-color" { candidate_graph["compactLeafWorkaround"] = true.into(); }
    if variant == "specular-dry-compact" {
        let mut wrong_stride = candidate_graph.clone();
        wrong_stride["bytesPerPixel"] = 384.into();
        assert!(pollster::block_on(crate::gfx::pro_transport::ProTransportPass::compile_graph(
            &device, ShaderProfile::Lab, crate::gfx::pro_transport::TransportKind::Specular,
            &progress, wrong_stride,
        )).is_err(), "Mixed 384/256 ABI must reject before pipeline creation");
    }
    let candidate = pollster::block_on(crate::gfx::pro_transport::ProTransportPass::compile_graph(
        &device, ShaderProfile::Lab, crate::gfx::pro_transport::TransportKind::Specular,
        &progress, candidate_graph,
    )).expect("Android Lab aggregate rewrite compilation");
    assert_eq!(candidate.is_split_color(), variant == "specular-split-color");
    graph.attach(OptionalPasses::Reflections { glass: None, specular: candidate });
    let mut rejected = device.create_command_encoder(&Default::default());
    let stale_view = graph.trace.capture_view(&device, &f, &v, &actor_buffers, &authored_textures).unwrap();
    let error = graph.encode(&device, &mut rejected, &stale_view, &mut actor_targets, FrameOptions::default()).unwrap_err();
    assert!(error.contains("owner and pipeline revision"));
    queue.submit([rejected.finish()]);
    assert_eq!(read_bytes(&device, &queue, &actor_scene, 8), canonical, "Stale ABI targets must not write scene");
    actor_targets = graph.create_targets(&device, &actor_scene, &actor_focus).unwrap();
    if variant == "specular-split-color" {
        assert_eq!(actor_targets.reflection.as_ref().unwrap().specular.scratch_bytes(), 4194304);
        actor_targets.reflection.as_ref().unwrap().specular.poison_scratch(&queue, 0x7fc00000);
        poison_half_image(&queue, &actor_scene);
        poison_half_image(&queue, actor_targets.reflection.as_ref().unwrap().specular.output());
    }
    let query_view = graph.trace.capture_view(&device, &f, &v, &actor_buffers, &authored_textures).unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut encoder = device.create_command_encoder(&Default::default());
    graph.encode_with_character(&device, &mut encoder, &query_view, &mut actor_targets,
        FrameOptions::default(), Some(CharacterComposition {
            pass: &actor.pass, uniforms: &actor_uniforms, materials: &authored_textures,
        })).unwrap();
    queue.submit([encoder.finish()]);
    let query_bytes = read_bytes(&device, &queue, &actor_scene, 8);
    assert_eq!(canonical, query_bytes, "Android Lab aggregate rewrite must preserve authored full-BVH pixels");
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    assert_eq!(canonical_specular, read_bytes(&device, &queue,
        actor_targets.reflection.as_ref().unwrap().specular.output(), 8), "Dry source Specular output must preserve canonical pixels");
    let reflection_setting = f.enable_reflections;
    f.enable_reflections = 0.;
    let off_view = graph.trace.capture_view(&device, &f, &v, &actor_buffers, &authored_textures).unwrap();
    let off_options = FrameOptions::from_frame(&f);
    f.enable_reflections = reflection_setting;
    let specular_image = actor_targets.reflection.as_ref().unwrap().specular.output();
    let poison = 0x7e01u16.to_le_bytes().repeat(259 * 131 * 4);
    queue.write_texture(specular_image.as_image_copy(), &poison,
        wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(259 * 8), rows_per_image: Some(131) }, specular_image.size());
    let mut off_encoder = device.create_command_encoder(&Default::default());
    graph.encode_with_character(&device, &mut off_encoder, &off_view, &mut actor_targets,
        off_options, Some(CharacterComposition { pass: &actor.pass, uniforms: &actor_uniforms, materials: &authored_textures })).unwrap();
    queue.submit([off_encoder.finish()]);
    assert_eq!(read_bytes(&device, &queue, actor_targets.reflection.as_ref().unwrap().specular.output(), 8), poison, "OFF must omit {variant}");
    assert_ne!(read_bytes(&device, &queue, &actor_scene, 8), canonical, "Reflections must visibly affect the fixture for {variant}");
    let mut on_encoder = device.create_command_encoder(&Default::default());
    graph.encode_with_character(&device, &mut on_encoder, &query_view, &mut actor_targets,
        FrameOptions::from_frame(&f), Some(CharacterComposition { pass: &actor.pass, uniforms: &actor_uniforms, materials: &authored_textures })).unwrap();
    queue.submit([on_encoder.finish()]);
    assert_eq!(read_bytes(&device, &queue, &actor_scene, 8), canonical, "ON must recover {variant}");
    println!("Android Lab {variant}: bit-exact authored 259x131 full-BVH frame, partial tiles, stale-target rejection and OFF/ON poison controls");
    }


    // The final Output pass must retain character velocity, not zero it via an
    // invalid shared previous-camera flag. Rebase the presented eye in f64.
    actor.commit(actor_uniforms);
    let mut moved_eye = eye.clone();
    moved_eye.pos = eye.pos.add(basis.right.scale(0.5));
    actor_buffers.upload(
        &queue,
        &authored
            .to_gpu()
            .shifted_by(authored.render_origin().sub(moved_eye.pos).as_f32()),
    );
    let moving = actor
        .prepare(
            &queue, 0.416, &moved_eye, &authored, &f, 259, 131, false, None, None,
        )
        .unwrap();
    actor_buffers
        .upload_character(&device, &queue, &actor.shadow.data)
        .unwrap();
    f.previous_camera = Some(crate::gfx::uniforms::PostCameraState {
        fov: f.fov,
        ray_y_sign: -1.,
        cam_pos: eye.pos.sub(moved_eye.pos).as_f32(),
        cam_forward: basis.forward.as_f32(),
        cam_right: basis.right.as_f32(),
        cam_up: basis.up.as_f32(),
    });
    let moved_view = ViewState {
        body_center: authored.body_center_at(moved_eye.pos),
        render_origin: moved_eye.pos.as_f32(),
        ..v
    };
    let captured = graph
        .trace
        .capture_view(&device, &f, &moved_view, &actor_buffers, &authored_textures)
        .unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    graph
        .encode_with_character(
            &device,
            &mut encoder,
            &captured,
            &mut actor_targets,
            FrameOptions::default(),
            Some(CharacterComposition {
                pass: &actor.pass,
                uniforms: &moving,
                materials: &authored_textures,
            }),
        )
        .unwrap();
    queue.submit([encoder.finish()]);
    let final_focus = finite_rgba(
        &read_bytes(&device, &queue, &actor_focus, 8),
        "moving final focus",
    );
    let moved_material = finite_rgba(
        &read_bytes(&device, &queue, &actor_targets.primary.textures()[2], 8),
        "moving material",
    );
    let moving_pixels = final_focus
        .iter()
        .zip(&moved_material)
        .filter(|(focus, m)| m[2] == 18. && focus[2].abs() + focus[3].abs() > 1.)
        .count();
    assert!(
        moving_pixels > 30,
        "Final optical input lost actor screen velocity: {moving_pixels}"
    );
    println!("Final optical focus retains motion at {moving_pixels} actor pixels");
    let moving_banked = (read_bytes(&device, &queue, &actor_scene, 8),
        read_bytes(&device, &queue, actor_targets.reflection.as_ref().unwrap().specular.output(), 8),
        read_bytes(&device, &queue, &actor_focus, 8));
    let canonical_pass = pollster::block_on(crate::gfx::pro_transport::ProTransportPass::new_for_graph(
        &device, ShaderProfile::Lab, crate::gfx::pro_transport::TransportKind::Specular)).unwrap();
    graph.attach(OptionalPasses::Reflections { glass: None, specular: canonical_pass });
    actor_targets = graph.create_targets(&device, &actor_scene, &actor_focus).unwrap();
    poison_half_image(&queue, &actor_scene);
    let mut encoder = device.create_command_encoder(&Default::default());
    graph.encode_with_character(&device, &mut encoder, &captured, &mut actor_targets,
        FrameOptions::default(), Some(CharacterComposition {
            pass: &actor.pass, uniforms: &moving, materials: &authored_textures,
        })).unwrap();
    queue.submit([encoder.finish()]);
    assert!((read_bytes(&device, &queue, &actor_scene, 8),
        read_bytes(&device, &queue, actor_targets.reflection.as_ref().unwrap().specular.output(), 8),
        read_bytes(&device, &queue, &actor_focus, 8)) == moving_banked,
        "Moving full actor final/intermediate/focus must match canonical");
    println!("Split-color moving full actor: canonical final/intermediate/focus exact with positive velocity witness");
    if std::env::var_os("AIR_CHARACTER_CPU_BENCH").is_some() {
        let start = std::time::Instant::now();
        for i in 0..20 {
            actor
                .prepare(
                    &queue,
                    0.4 + i as f64 * 0.016,
                    &eye,
                    &authored,
                    &f,
                    259,
                    131,
                    false,
                    None,
                    None,
                )
                .unwrap();
        }
        println!("Character CPU prepare mean: {:.3}ms (20 posed full-BVH frames, no draw/readback in timer)",start.elapsed().as_secs_f64()*1000./20.);
    }
}
