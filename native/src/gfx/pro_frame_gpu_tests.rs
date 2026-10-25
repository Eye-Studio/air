use super::*;
use crate::gfx::{scene_buffers::SceneBuffers, textures::SceneTextures, uniforms::ViewState};
use crate::scene::{pack_scene_gpu, SphereInstance};

fn read_bytes(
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

fn finite_rgba(bytes: &[u8], label: &str) -> Vec<[f32; 4]> {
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
}
