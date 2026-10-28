use super::*;
use crate::gfx::{scene_buffers::SceneBuffers, textures::SceneTextures, uniforms::ViewState};
use crate::scene::{pack_scene_gpu, SphereInstance};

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

#[test]
#[ignore = "Explicit production Glass-only graph/binding witness; AIR_GPU_BACKEND required"]
fn native_glass_only_frame_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=dx12 or vulkan"),
    };
    let setup = crate::gfx::instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .unwrap();
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .unwrap();
    println!("Glass-only adapter: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: ProTransportPass::required_features(),
            required_limits: ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let progress = ShaderProgress::default();
    let mut graph = pollster::block_on(ProFrameGraph::new(
        &device,
        ShaderProfile::WorldDry,
        &progress,
    ))
    .unwrap();
    let scene = pro_resources::image(
        &device,
        "glass-only-scene",
        1,
        1,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "glass-only-focus",
        1,
        1,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut stale = graph.create_targets(&device, &scene, &focus).unwrap();
    let old_revision = graph.revision();
    let owner = graph.publication_owner();
    graph.attach(
        pollster::block_on(OptionalPasses::compile(
            &device,
            ShaderProfile::WorldDry,
            OptionalKind::Glass,
            &progress,
        ))
        .unwrap(),
    );
    assert!(graph.has(OptionalKind::Glass));
    assert!(!graph.has(OptionalKind::Specular));
    assert_eq!(graph.revision(), old_revision + 1);
    assert!(std::sync::Arc::ptr_eq(&owner, &graph.publication_owner()));
    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    let textures = SceneTextures::minimal(&device, &queue);
    let frame = FrameState {
        render_width: 1.,
        render_height: 1.,
        gravity_body_radius: 0.,
        enable_atmosphere: 0.,
        enable_sun: 0.,
        aperture: 0.,
        enable_aa: 0.,
        glow_strength: 0.,
        cloud_layer: [0.; 4],
        ..Default::default()
    };
    let camera = ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.,
        coverage_sample_index: 0,
        resolution_width: 1.,
        resolution_height: 1.,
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
    let view = graph
        .trace
        .capture_view(&device, &frame, &camera, &buffers, &textures)
        .unwrap();
    let mut encoder = device.create_command_encoder(&Default::default());
    assert!(graph
        .encode(
            &device,
            &mut encoder,
            &view,
            &mut stale,
            FrameOptions::default()
        )
        .is_err());
    let mut targets = graph.create_targets(&device, &scene, &focus).unwrap();
    assert!(targets.glass.is_some() && targets.reflection.is_none());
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
    finite_rgba(&read_bytes(&device, &queue, &scene, 8), "Glass-only scene");
    // Binding witness: the production atmosphere must read Glass, not Direct.
    let mut colors = Vec::new();
    for rgba in [[0x3c00u16, 0, 0, 0x3c00], [0, 0, 0x3c00, 0x3c00]] {
        let bytes: Vec<u8> = rgba.into_iter().flat_map(u16::to_le_bytes).collect();
        queue.write_texture(
            targets.glass.as_ref().unwrap().output().as_image_copy(),
            &bytes,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(8),
                rows_per_image: Some(1),
            },
            wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
        );
        let mut encoder = device.create_command_encoder(&Default::default());
        graph
            .atmosphere
            .encode(&mut encoder, &view, &targets.base_atmosphere)
            .unwrap();
        queue.submit([encoder.finish()]);
        colors.push(
            finite_rgba(
                &read_bytes(&device, &queue, &targets._fx, 8),
                "Glass binding",
            )[0],
        );
    }
    assert!(colors[0][0] > 0.9 && colors[0][2] < 0.01, "{colors:?}");
    assert!(colors[1][2] > 0.9 && colors[1][0] < 0.01, "{colors:?}");
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("Glass-only WorldDry encode, stale-target rejection and Glass->Atmosphere red/blue controls passed");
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
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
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
        13,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "frame-focus",
        13,
        9,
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
    let frame = FrameState {
        fov: 60.0,
        sphere_count: 2.0,
        box_count: 0.0,
        line_light_count: 0.0,
        gravity_body_radius: 0.0,
        render_width: 13.0,
        render_height: 9.0,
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
        resolution_width: 13.0,
        resolution_height: 9.0,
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
    let poison = 0x7fc00001u32.to_le_bytes().repeat(13 * 9 * 4);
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
            bytes_per_row: Some(13 * 16),
            rows_per_image: Some(9),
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
        OptionalKind::Specular,
        &progress,
    ))
    .expect("Lab reflections compilation failed");
    assert!(matches!(&optional, OptionalPasses::Specular(_)));
    graph.attach(optional);
    assert!(graph.has(OptionalKind::Specular));
    assert!(!graph.has(OptionalKind::Glass));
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
    let center = 4 * 13 + 6;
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
    println!("Lab core/reflections: {changed}/117 changed pixels; center {:?} -> {:?}; foreign-owner and stale-revision admission passed", base[center], reflected[center]);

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
        render_width: 128.,
        render_height: 96.,
        sphere_count: packet.sphere_count as f32,
        box_count: packet.box_count as f32,
        line_light_count: packet.line_light_count as f32,
        aperture: 0.,
        enable_aa: 0.,
        ..Default::default()
    };
    f.apply_lab_scene();
    let actor_uniforms = actor
        .prepare(&queue, 0.4, &eye, &authored, &f, 128, 96, true, None, None)
        .unwrap();
    actor_buffers
        .upload_character(&device, &queue, &actor.shadow.data)
        .unwrap();
    assert!(
        actor_buffers.character_buffer.size() > 262144,
        "Full BVH must grow beyond old 4096-triangle allocation"
    );
    let v = ViewState {
        resolution_width: 128.,
        resolution_height: 96.,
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
        128,
        96,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let actor_focus = pro_resources::image(
        &device,
        "actor-final-focus",
        128,
        96,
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
            &queue, 0.416, &moved_eye, &authored, &f, 128, 96, false, None, None,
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
                    128,
                    96,
                    false,
                    None,
                    None,
                )
                .unwrap();
        }
        println!("Character CPU prepare mean: {:.3}ms (20 posed full-BVH frames, no draw/readback in timer)",start.elapsed().as_secs_f64()*1000./20.);
    }
}
