use super::*;
use crate::gfx::{
    pro_trace::ProTracePass,
    scene_buffers::SceneBuffers,
    textures::SceneTextures,
    uniforms::{FrameState, ViewState},
};
use crate::{
    constants::UNIFORM_BUFFER_SIZE,
    scene::{pack_scene_gpu, BoxInstance, LineLightInstance, SphereInstance},
};

fn half(v: u16) -> f32 {
    let sign = if v & 0x8000 != 0 { -1.0 } else { 1.0 };
    let e = (v >> 10) & 31;
    let f = v & 1023;
    match e {
        0 => sign * f as f32 * 2.0f32.powi(-24),
        31 => {
            if f == 0 {
                sign * f32::INFINITY
            } else {
                f32::NAN
            }
        }
        _ => sign * (1.0 + f as f32 / 1024.0) * 2.0f32.powi(e as i32 - 15),
    }
}

fn poison(device: &wgpu::Device, queue: &wgpu::Queue, targets: &ProDirectTargets) {
    queue.write_buffer(
        &targets.scratch,
        0,
        &0x7fc00001u32
            .to_le_bytes()
            .repeat(targets.scratch.size() as usize / 4),
    );
    let bytes = 0x7e01u16
        .to_le_bytes()
        .repeat((targets.width * targets.height * 4) as usize);
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &targets.output,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &bytes,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(targets.width * 8),
            rows_per_image: Some(targets.height),
        },
        targets.output.size(),
    );
    let _ = device;
}

fn read(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    mut encoder: wgpu::CommandEncoder,
    targets: &ProDirectTargets,
) -> Vec<u16> {
    let row = (targets.width * 8).div_ceil(256) * 256;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("direct-readback"),
        size: row as u64 * targets.height as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture: &targets.output,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: Some(targets.height),
            },
        },
        targets.output.size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    buffer.slice(..).map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = buffer.slice(..).get_mapped_range();
    let mut words = Vec::new();
    for y in 0..targets.height {
        for x in 0..targets.width * 4 {
            let b = (y * row + x * 2) as usize;
            words.push(u16::from_le_bytes([mapped[b], mapped[b + 1]]));
        }
    }
    drop(mapped);
    buffer.unmap();
    words
}

fn equal(reference: &[u16], actual: &[u16], width: u32, height: u32) -> Result<f32, String> {
    let mut max_error = 0.0f32;
    for y in 0..height {
        for x in 0..width {
            for c in 0..4 {
                let i = ((y * width + x) * 4 + c) as usize;
                if !(2..15).contains(&x) {
                    if actual[i] != 0x7e01 {
                        return Err("Outside-view Direct write".into());
                    }
                    continue;
                }
                let a = half(actual[i]);
                let b = half(reference[i]);
                if !a.is_finite() || !b.is_finite() {
                    return Err(format!("Nonfinite Direct {x},{y}/{c}"));
                }
                max_error = max_error.max((a - b).abs());
                if (a - b).abs() > 0.002 * b.abs().max(1.0) {
                    return Err(format!("Direct mismatch {x},{y}/{c}: {a} vs {b}"));
                }
            }
        }
    }
    Ok(max_error)
}

fn flag_hits(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    primary: &ProTraceTargets,
    mask: u32,
) -> usize {
    let (width, height) = primary.dimensions();
    let row = (width * 8).div_ceil(256) * 256;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("direct-water-hit-witness"),
        size: row as u64 * height as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture: &primary.textures()[2],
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
        primary.textures()[2].size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    buffer.slice(..).map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = buffer.slice(..).get_mapped_range();
    let mut count = 0;
    let mut histogram = std::collections::BTreeMap::new();
    for y in 0..height {
        for x in 2..15 {
            let i = (y * row + x * 8 + 4) as usize;
            let flags = half(u16::from_le_bytes([mapped[i], mapped[i + 1]]));
            *histogram.entry(flags.to_bits()).or_insert(0usize) += 1;
            if flags as u32 & mask != 0 {
                count += 1;
            }
        }
    }
    if mask == 1 && count == 0 {
        eprintln!("Missing world witness, flags={histogram:?}");
    }
    drop(mapped);
    buffer.unmap();
    count
}

#[test]
#[ignore = "Explicit native GPU acceptance; run with AIR_GPU_BACKEND=vulkan or dx12"]
fn native_direct_gpu() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info"))
        .try_init();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let profile = match std::env::var("AIR_SHADER_PROFILE").as_deref() {
        Ok("lab") => ShaderProfile::Lab,
        Ok("world-dry") => ShaderProfile::WorldDry,
        Ok("world-water") => ShaderProfile::WorldWater,
        Ok("full") | Err(_) => ShaderProfile::Full,
        _ => panic!("Invalid AIR_SHADER_PROFILE"),
    };
    let caps = profile.capabilities();
    let world = matches!(profile, ShaderProfile::WorldDry | ShaderProfile::WorldWater);
    let mut instance_descriptor = wgpu::InstanceDescriptor {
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
        instance_descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
            dxc_path: dxc.to_string_lossy().into_owned(),
            dxil_path: dxil.to_string_lossy().into_owned(),
        };
        println!("Explicit SDK DXC selected: {}", directory.display());
    }
    let instance = wgpu::Instance::new(&instance_descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!(
        "Direct GPU {:?} {}",
        adapter.get_info().backend,
        adapter.get_info().name
    );
    let limits = ProDirectPass::required_limits();
    assert!(limits.check_limits(&adapter.limits()));
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: ProDirectPass::required_features(),
            required_limits: limits,
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let trace = pollster::block_on(ProTracePass::new_for_profile(&device, profile)).unwrap();
    let oracle_trace = pollster::block_on(ProTracePass::new(&device)).unwrap();
    let mut direct = pollster::block_on(ProDirectPass::new_for_profile(&device, profile)).unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("canonical-unsplit-direct-oracle"),
        source: wgpu::ShaderSource::Wgsl(
            include_str!(concat!(env!("OUT_DIR"), "/air-shaders/ray-direct.wgsl")).into(),
        ),
    });
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("direct-oracle"),
        bind_group_layouts: &[&direct.scene_layout, &direct.target_layout],
        push_constant_ranges: &[],
    });
    let reference = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("direct-oracle"),
        layout: Some(&layout),
        module: &module,
        entry_point: Some("directMain"),
        compilation_options: Default::default(),
        cache: None,
    });
    let primary = trace.create_targets(&device, 17, 9).unwrap();
    let oracle_primary = oracle_trace.create_targets(&device, 17, 9).unwrap();
    let mut buffers = SceneBuffers::new_with_water_capability(&device, caps.primary_water);
    if !caps.primary_water {
        let mut forbidden = [0.0f32; 32];
        forbidden[0] = 1.0;
        forbidden[1] = 1.0;
        assert!(buffers.upload_water(&queue, &forbidden).is_err());
        assert!(!buffers.water_enabled());
    }
    let textures = SceneTextures::minimal(&device, &queue);
    let spheres = [
        SphereInstance {
            center: [0.0, 0.0, 6.0],
            radius: 1.0,
            color: [0.25, 0.5, 0.75],
            reflectivity: 0.5,
            roughness: 0.25,
            emission: 0.0,
        },
        SphereInstance {
            center: [-1.125, 0.875, 4.5],
            radius: 0.45,
            color: [0.75, 0.25, 0.5],
            reflectivity: 0.5,
            roughness: 0.25,
            emission: 0.0,
        },
    ];
    let boxes = [BoxInstance {
        center: [0.0, -1.3, 6.0],
        axis_x: [1.0, 0.0, 0.0],
        axis_y: [0.0, 1.0, 0.0],
        axis_z: [0.0, 0.0, 1.0],
        half: [10.0, 0.1, 10.0],
        color: [0.5, 0.375, 0.25],
        reflectivity: 0.1,
        roughness: 0.25,
        material_type: 0.0,
    }];
    let lights = [LineLightInstance {
        p0: [-2.0, 2.0, 2.0],
        p1: [2.0, 2.0, 2.0],
        radius: 0.03,
        emission: 32.0,
        color: [1.0, 0.75, 0.5],
    }];
    let mut detected = [false; 5];
    let mut max_error = 0.0f32;
    let mut pixels = 0;
    let mut changed = false;
    let mut prior = None;
    let mut water_witnesses = [0; 2];
    let mut world_witnesses = 0;
    for tile_extent in [4, 8] {
        let mut candidate = direct
            .create_targets(&device, &primary, tile_extent)
            .unwrap();
        let expected = direct
            .create_targets(&device, &oracle_primary, tile_extent)
            .unwrap();
        for frame_index in 0..if caps.primary_water { 6 } else { 4 } {
            let mut water = [0.0f32; 32];
            if frame_index >= 4 {
                water[0] = 1.0;
                water[1] = 1.0;
                water[3] = -0.3;
                water[4] = 20.0;
                water[5] = 0.04;
                water[6] = 1.333;
                water[12] = 1.0;
                water[17] = 1.0;
                water[22] = 1.0;
                water[24] = 0.1;
                water[25] = 0.05;
                water[26] = 0.02;
                water[28] = 1.0;
                water[31] = 128.0;
            }
            buffers.upload_water(&queue, &water).unwrap();
            let packet = pack_scene_gpu(
                &spheres,
                if world && frame_index == 3 {
                    &[]
                } else {
                    &boxes
                },
                if frame_index == 3 || !caps.line_lighting {
                    &[]
                } else {
                    &lights
                },
            );
            buffers.upload(&queue, &packet);
            let frame = FrameState {
                orbital_geometry: false,
                fov: 60.0,
                sphere_count: 2.0,
                box_count: if world && frame_index == 3 { 0.0 } else { 1.0 },
                line_light_count: if frame_index == 3 || !caps.line_lighting {
                    0.0
                } else {
                    1.0
                },
                gravity_body_radius: if world { 1000.0 } else { 0.0 },
                ambient_method: 1.0,
                enable_atmosphere: 0.0,
                enable_sun: if frame_index == 2 { 0.0 } else { 1.0 },
                sun_dir: [-0.2, 0.5, -1.0],
                player_light_intensity: if frame_index == 3 { 0.0 } else { 1.0 },
                player_light_cos_outer: 0.8,
                enable_reflections: 0.0,
                cloud_layer: [0.0; 4],
                time: 12.5 + frame_index as f32,
                ..Default::default()
            };
            let view = ViewState {
                orbital_coordinates: None,
                ray_y_sign: -1.0,
                coverage_sample_index: 0,
                resolution_width: 13.0,
                resolution_height: 9.0,
                eye_offset_x: 2.0,
                cam_pos: if frame_index == 5 {
                    [0.0, -0.6, 0.0]
                } else {
                    [0.0; 3]
                },
                cam_yaw: 0.0,
                cam_pitch: 0.0,
                cam_roll: 0.0,
                body_center: if world { [0.0, -1002.0, 0.0] } else { [0.0; 3] },
                camera_height: if world { 2.0 } else { 0.0 },
                render_origin: [0.0; 3],
                cam_forward: Some([0.0, 0.0, 1.0]),
                cam_right: Some([1.0, 0.0, 0.0]),
                cam_up: Some([0.0, 1.0, 0.0]),
            };
            let snapshot = trace
                .capture_view(&device, &frame, &view, &buffers, &textures)
                .unwrap();
            let oracle_snapshot = oracle_trace
                .capture_view(&device, &frame, &view, &buffers, &textures)
                .unwrap();
            // A structurally similar target from another pass must not reuse its tile cache.
            let owner = std::mem::replace(&mut candidate.owner, std::sync::Arc::new(()));
            let plans_before = candidate.plans.len();
            let mut rejected = device.create_command_encoder(&Default::default());
            assert!(direct
                .encode(&device, &mut rejected, &snapshot, &mut candidate)
                .is_err());
            assert_eq!(candidate.plans.len(), plans_before);
            queue.submit([rejected.finish()]);
            candidate.owner = owner;
            if !caps.world_geometry {
                let forbidden = FrameState {
                    gravity_body_radius: 1000.0,
                    ..Default::default()
                };
                assert!(trace
                    .capture_view(&device, &forbidden, &view, &buffers, &textures)
                    .is_err());
                let incompatible = oracle_trace
                    .capture_view(&device, &forbidden, &view, &buffers, &textures)
                    .unwrap();
                let mut rejected = device.create_command_encoder(&Default::default());
                assert!(direct
                    .encode(&device, &mut rejected, &incompatible, &mut candidate)
                    .is_err());
                queue.submit([rejected.finish()]);
            }
            if !caps.line_lighting {
                let forbidden = FrameState {
                    line_light_count: 1.0,
                    ..Default::default()
                };
                assert!(trace
                    .capture_view(&device, &forbidden, &view, &buffers, &textures)
                    .is_err());
                let incompatible = oracle_trace
                    .capture_view(&device, &forbidden, &view, &buffers, &textures)
                    .unwrap();
                let mut rejected = device.create_command_encoder(&Default::default());
                assert!(direct
                    .encode(&device, &mut rejected, &incompatible, &mut candidate)
                    .is_err());
                queue.submit([rejected.finish()]);
            }
            poison(&device, &queue, &expected);
            poison(&device, &queue, &candidate);
            let mut encoder = device.create_command_encoder(&Default::default());
            trace.encode(&mut encoder, &snapshot, &primary).unwrap();
            oracle_trace
                .encode(&mut encoder, &oracle_snapshot, &oracle_primary)
                .unwrap();
            {
                let mut pass = encoder.begin_compute_pass(&Default::default());
                pass.set_pipeline(&reference);
                pass.set_bind_group(0, oracle_snapshot.scene_bind_group(), &[]);
                pass.set_bind_group(1, &expected.group, &[]);
                pass.dispatch_workgroups(2, 2, 1);
            }
            let baseline = read(&device, &queue, encoder, &expected);
            if frame_index >= 4 {
                let count = flag_hits(&device, &queue, &primary, 8);
                assert!(count > 0, "Water scenario must trace actual water hits");
                water_witnesses[frame_index - 4] += count;
            }
            if world && frame_index == 3 {
                let count = flag_hits(&device, &queue, &primary, 1);
                assert!(count > 0, "World profile must trace actual planetary hits");
                world_witnesses += count;
            }
            if let Some(previous) = prior.as_ref() {
                changed |= previous != &baseline;
            }
            prior = Some(baseline.clone());
            let mut encoder = device.create_command_encoder(&Default::default());
            direct
                .encode(&device, &mut encoder, &snapshot, &mut candidate)
                .unwrap();
            let actual = read(&device, &queue, encoder, &candidate);
            max_error = max_error.max(equal(&baseline, &actual, 17, 9).unwrap());
            pixels += 13 * 9;
            for omit in 0..5 {
                poison(&device, &queue, &candidate);
                let removed = direct.stages.remove(omit);
                let mut encoder = device.create_command_encoder(&Default::default());
                direct
                    .encode(&device, &mut encoder, &snapshot, &mut candidate)
                    .unwrap();
                let actual = read(&device, &queue, encoder, &candidate);
                direct.stages.insert(omit, removed);
                detected[omit] |= equal(&baseline, &actual, 17, 9).is_err();
            }
            assert_eq!(
                candidate.plans.len(),
                1,
                "Stable view must reuse immutable tile parameters"
            );
        }
    }
    assert!(changed, "No actual lighting variation");
    assert!(
        detected.into_iter().all(|v| v),
        "Undetected omitted Direct phase: {detected:?}"
    );
    device.poll(wgpu::Maintain::Wait);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("PASS Direct profile={}: {pixels} compared pixels, max HDR half-float error {max_error}, water hit witnesses {water_witnesses:?}, world hits {world_witnesses}, all five stage omissions detected; real trace, lighting, offset/partial tiles, two scratch extents/reuse; not presented game/FPS/lake quality acceptance",profile.id());
    let _ = UNIFORM_BUFFER_SIZE;
}
