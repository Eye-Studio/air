use super::*;

fn image(device: &wgpu::Device, format: wgpu::TextureFormat) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("rigid-acceptance"),
        size: wgpu::Extent3d {
            width: 128,
            height: 192,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC
            | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    })
}

fn read(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture, bpp: u32) -> Vec<u8> {
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: u64::from(128 * 192 * bpp),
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
                bytes_per_row: Some(128 * bpp),
                rows_per_image: Some(192),
            },
        },
        texture.size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| tx.send(r).unwrap());
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let bytes = buffer.slice(..).get_mapped_range().to_vec();
    buffer.unmap();
    bytes
}

fn half(word: u16) -> f32 {
    let sign = if word & 0x8000 == 0 { 1. } else { -1. };
    let exponent = (word >> 10) & 31;
    let fraction = word & 1023;
    match exponent {
        0 => sign * f32::from(fraction) * 2f32.powi(-24),
        31 => f32::NAN,
        _ => sign * (1. + f32::from(fraction) / 1024.) * 2f32.powi(i32::from(exponent) - 15),
    }
}
fn rgba(bytes: &[u8]) -> Vec<[f32; 4]> {
    bytes
        .chunks_exact(8)
        .map(|b| std::array::from_fn(|i| half(u16::from_le_bytes([b[i * 2], b[i * 2 + 1]]))))
        .collect()
}
fn clear(encoder: &mut wgpu::CommandEncoder, texture: &wgpu::Texture, depth: f64) {
    let view = texture.create_view(&Default::default());
    let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some("rigid-clear"),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: &view,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Clear(wgpu::Color {
                    r: 0.,
                    g: 0.,
                    b: 0.,
                    a: depth,
                }),
                store: wgpu::StoreOp::Store,
            },
        })],
        ..Default::default()
    });
}

#[test]
#[ignore = "Actual imported Rocket shared Pro render, depth/motion/two-view gates; AIR_GPU_BACKEND required"]
fn native_rigid_rocket_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Select AIR_GPU_BACKEND"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..wgpu::InstanceDescriptor::from_env_or_default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&Default::default())).unwrap();
    println!("Rigid Rocket GPU: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let root = super::super::textures::project_root();
    let mesh = RigidMeshAsset::load(&root.join("assets/models/rocket/flight-mesh.json")).unwrap();
    assert_eq!(mesh.source_triangle_count, 9040);
    let pass = pollster::block_on(RigidPass::new(&device, &mesh)).unwrap();
    let path=root.join("assets/models/rocket/tripo_convert_c9d6735d-f4d1-4d25-98e6-b77bcef4dc24.fbm/tripo_rgb_d6b63b7f-db68-45e3-a299-1317a5c57829.png");
    let mut atlas = image::open(path)
        .unwrap()
        .resize(1024, 1024, image::imageops::FilterType::Triangle)
        .into_rgba8();
    image::imageops::flip_vertical_in_place(&mut atlas);
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("actual-rocket-atlas"),
        size: wgpu::Extent3d {
            width: atlas.width(),
            height: atlas.height(),
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &atlas,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(atlas.width() * 4),
            rows_per_image: Some(atlas.height()),
        },
        texture.size(),
    );
    let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
        label: Some("rigid-atlas"),
        mag_filter: wgpu::FilterMode::Linear,
        min_filter: wgpu::FilterMode::Linear,
        address_mode_u: wgpu::AddressMode::Repeat,
        address_mode_v: wgpu::AddressMode::Repeat,
        ..Default::default()
    });
    let atlas_view = texture.create_view(&Default::default());
    let scene_hit = image(&device, wgpu::TextureFormat::Rgba32Float);
    let occluder = image(&device, wgpu::TextureFormat::Rgba32Float);
    let surfaces: Vec<_> = (0..3)
        .map(|_| {
            [
                image(&device, wgpu::TextureFormat::Rgba16Float),
                image(&device, wgpu::TextureFormat::Rgba32Float),
                image(&device, wgpu::TextureFormat::Rgba16Float),
                image(&device, wgpu::TextureFormat::Depth32Float),
            ]
        })
        .collect();
    let make_frame = |x| {
        let mut frame = [0f32; 104];
        // Same +Z/CW convention as the native character acceptance fixture.
        frame[0] = 0.08;
        frame[5] = 0.035;
        frame[10] = 0.002;
        frame[15] = 1.;
        for offset in [16, 32, 80] {
            for k in [0, 5, 10, 15] {
                frame[offset + k] = 1.;
            }
        }
        frame[28] = x;
        frame[29] = -25.;
        frame[30] = 160.;
        frame[93] = -25.;
        frame[94] = 160.;
        let view_projection: [f32; 16] = frame[..16].try_into().unwrap();
        frame[64..80].copy_from_slice(&view_projection);
        frame[52..56].copy_from_slice(&[0.2, 0.6, -1., 0.65]);
        frame[56..60].copy_from_slice(&[3., 2.9, 2.8, 0.]);
        frame[60..64].copy_from_slice(&[0.12, 0.15, 0.2, 0.]);
        frame[96..100].copy_from_slice(&[128., 192., 1., 0.]);
        frame[100..104].copy_from_slice(&[0., 0., 128., 192.]);
        frame
    };
    let frames = [make_frame(-3.), make_frame(3.), make_frame(0.)];
    let views: Vec<_> = frames
        .iter()
        .enumerate()
        .map(|(i, frame)| {
            pass.capture(
                &device,
                frame,
                &atlas_view,
                &sampler,
                if i == 2 { &occluder } else { &scene_hit },
            )
            .unwrap()
        })
        .collect();
    let target = |i: usize| RigidTargets {
        color: &surfaces[i][0],
        hit: &surfaces[i][1],
        material: &surfaces[i][2],
        depth: &surfaces[i][3],
    };
    let mut encoder = device.create_command_encoder(&Default::default());
    clear(&mut encoder, &scene_hit, 0.);
    clear(&mut encoder, &occluder, 1.);
    for targets in &surfaces {
        for texture in &targets[..3] {
            clear(&mut encoder, texture, 0.);
        }
    }
    let mut bad = frames[0];
    bad[7] = f32::NAN;
    assert!(pass
        .capture(&device, &bad, &atlas_view, &sampler, &scene_hit)
        .is_err());
    assert!(pass
        .capture(&device, &frames[0], &atlas_view, &sampler, &surfaces[0][0])
        .is_err());
    let aliased = pass
        .capture(
            &device,
            &frames[0],
            &atlas_view,
            &sampler,
            &surfaces[0][1].clone(),
        )
        .unwrap();
    assert!(pass
        .encode(&mut encoder, &aliased, target(0), [0, 0, 128, 192], true)
        .is_err());
    assert!(pass
        .encode(&mut encoder, &views[0], target(0), [127, 0, 2, 192], true)
        .is_err());
    let wrong_owner = RigidView {
        group: views[0].group.clone(),
        scene_hit: scene_hit.clone(),
        owner: Arc::new(()),
    };
    assert!(pass
        .encode(
            &mut encoder,
            &wrong_owner,
            target(0),
            [0, 0, 128, 192],
            true
        )
        .is_err());
    queue.submit([encoder.finish()]);
    assert!(
        read(&device, &queue, &surfaces[0][0], 8)
            .iter()
            .all(|v| *v == 0),
        "rejected encode changed radiance"
    );
    assert!(
        read(&device, &queue, &surfaces[0][1], 16)
            .iter()
            .all(|v| *v == 0),
        "rejected encode changed hit"
    );
    let mut encoder = device.create_command_encoder(&Default::default());
    // All three draws use pre-captured immutable views in ONE submission.
    for (i, view) in views.iter().enumerate() {
        pass.encode(&mut encoder, view, target(i), [0, 0, 128, 192], true)
            .unwrap();
    }
    queue.submit([encoder.finish()]);
    let mut centroids = Vec::new();
    for i in 0..3 {
        let hit = read(&device, &queue, &surfaces[i][1], 16);
        let hit: Vec<[f32; 4]> = hit
            .chunks_exact(16)
            .map(|b| {
                std::array::from_fn(|k| f32::from_le_bytes(b[k * 4..k * 4 + 4].try_into().unwrap()))
            })
            .collect();
        let color = rgba(&read(&device, &queue, &surfaces[i][0], 8));
        let material = rgba(&read(&device, &queue, &surfaces[i][2], 8));
        assert!(hit
            .iter()
            .flatten()
            .chain(color.iter().flatten())
            .chain(material.iter().flatten())
            .all(|v| v.is_finite()));
        let visible: Vec<_> = hit
            .iter()
            .enumerate()
            .filter(|(_, p)| p[3] > 100.)
            .map(|(p, _)| p)
            .collect();
        if i == 2 {
            assert!(visible.is_empty(), "metric depth occluder failed");
            assert!(color.iter().all(|v| *v == [0.; 4]));
            continue;
        }
        assert!(
            visible.len() > 500,
            "full source Rocket not visible: {}",
            visible.len()
        );
        let mean = visible.iter().map(|p| (*p % 128) as f64).sum::<f64>() / visible.len() as f64;
        centroids.push(mean);
        for p in &visible {
            let expected = (1. + hit[*p][3]).log2();
            assert!((color[*p][3] - expected).abs() < 0.01, "log focus mismatch");
            assert_eq!(material[*p][2], 80.);
            assert!((material[*p][3] + 2.65).abs() < 0.004);
            let expected_motion = if i == 0 { -15.36 } else { 15.36 };
            assert!(
                (material[*p][0] - expected_motion).abs() < 0.03,
                "wrong immutable eye/model history"
            );
        }
        assert!(visible.iter().any(|p| color[*p][0] > 0.01));
        if let Ok(directory) = std::env::var("AIR_CAPTURE_DIRECTORY") {
            let path = std::path::Path::new(&directory);
            std::fs::create_dir_all(path).unwrap();
            let pixels: Vec<u8> = color
                .iter()
                .flat_map(|p| {
                    p[..3]
                        .iter()
                        .map(|v| ((v.max(0.) / (1. + v.max(0.))).powf(1. / 2.2) * 255.) as u8)
                })
                .collect();
            image::save_buffer(
                path.join(format!("rocket-{backend:?}-view{i}.png")),
                &pixels,
                128,
                192,
                image::ColorType::Rgb8,
            )
            .unwrap();
        }
        println!(
            "Rocket view{i}:{} surface pixels, centroid{mean:.3}",
            visible.len()
        );
    }
    assert!(
        centroids[1] - centroids[0] > 25.,
        "per-view uniform overwritten"
    );
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
}
