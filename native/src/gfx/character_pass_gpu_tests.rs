use super::*;
use crate::character::{pose::Pose, Character};

fn image(device: &wgpu::Device, format: wgpu::TextureFormat) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("character-acceptance-image"),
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

fn read_bytes(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    pixel_bytes: u64,
) -> Vec<u8> {
    let row = 128 * pixel_bytes;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("character-hit-readback"),
        size: row * 192,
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
                bytes_per_row: Some(row as u32),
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
    let data = buffer.slice(..).get_mapped_range();
    data.to_vec()
}

fn read_hit(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> Vec<[f32; 4]> {
    read_bytes(device, queue, texture, 16)
        .chunks_exact(16)
        .map(|b| {
            std::array::from_fn(|k| f32::from_le_bytes(b[k * 4..k * 4 + 4].try_into().unwrap()))
        })
        .collect()
}

fn half(word: u16) -> f32 {
    let sign = if word & 0x8000 == 0 { 1. } else { -1. };
    let exponent = (word >> 10) & 31;
    let fraction = word & 1023;
    match exponent {
        0 => sign * f32::from(fraction) * 2f32.powi(-24),
        31 => {
            if fraction == 0 {
                sign * f32::INFINITY
            } else {
                f32::NAN
            }
        }
        _ => sign * (1. + f32::from(fraction) / 1024.) * 2f32.powi(i32::from(exponent) - 15),
    }
}

#[test]
#[ignore = "Real native character MRT acceptance; set AIR_GPU_BACKEND=vulkan or dx12"]
fn native_character_surface_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Select GPU backend"),
    };
    let mut descriptor = wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    };
    if let Ok(directory) = std::env::var("AIR_DXC_DIRECTORY") {
        assert_eq!(backend, wgpu::Backends::DX12);
        let directory = std::path::Path::new(&directory);
        descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
            dxc_path: directory
                .join("dxcompiler.dll")
                .to_string_lossy()
                .into_owned(),
            dxil_path: directory.join("dxil.dll").to_string_lossy().into_owned(),
        };
    }
    let instance = wgpu::Instance::new(&descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!("Character surface adapter: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
            .unwrap();
    let directory =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5");
    let character = Character::load(&directory).unwrap();
    let mut pose = Pose::new(&character);
    pose.sample(&character, "idle", 0.4, true).unwrap();
    let (mut positions, mut normals) = (Vec::new(), Vec::new());
    pose.positions(&character, &mut positions);
    pose.normals(&character, &mut normals);
    let pass = pollster::block_on(CharacterPass::new(&device, &character)).unwrap();
    pass.upload_pose(&queue, &positions, &normals, &positions)
        .unwrap();
    assert!(pass
        .upload_pose(&queue, &positions[..1], &normals, &positions)
        .is_err());
    let mut bad = positions.clone();
    bad[0][0] = f32::NAN;
    assert!(pass
        .upload_pose(&queue, &bad, &normals, &positions)
        .is_err());
    let decoded = crate::gfx::textures::DecodedSceneTextures::load_for_scene(
        &directory.join("../../.."),
        4096,
        crate::gfx::textures::SceneTextureRequirements::CHARACTER_ONLY,
    )
    .unwrap();
    let uploaded = decoded.upload(&device, &queue, None).unwrap();
    let views = [
        &uploaded.character_color_view,
        &uploaded.character_normal_view,
        &uploaded.character_metallic_view,
        &uploaded.character_roughness_view,
    ];
    let color = image(&device, wgpu::TextureFormat::Rgba16Float);
    let hit = image(&device, wgpu::TextureFormat::Rgba32Float);
    let material = image(&device, wgpu::TextureFormat::Rgba16Float);
    let background = image(&device, wgpu::TextureFormat::Rgba16Float);
    let focus = image(&device, wgpu::TextureFormat::Rgba16Float);
    let depth = image(&device, wgpu::TextureFormat::Depth32Float);
    let cv = color.create_view(&Default::default());
    let hv = hit.create_view(&Default::default());
    let mv = material.create_view(&Default::default());
    let bv = background.create_view(&Default::default());
    let fv = focus.create_view(&Default::default());
    let dv = depth.create_view(&Default::default());
    let lo: [f32; 3] =
        std::array::from_fn(|k| positions.iter().map(|p| p[k]).fold(f32::INFINITY, f32::min));
    let hi: [f32; 3] = std::array::from_fn(|k| {
        positions
            .iter()
            .map(|p| p[k])
            .fold(f32::NEG_INFINITY, f32::max)
    });
    let scale = 1.7 / (hi[1] - lo[1]);
    let mut u = [0f32; 128];
    // +Z camera: positive X/Y projection, metric positive Z; CW matches web.
    u[0] = scale * 1.5;
    u[5] = scale;
    u[10] = 0.01;
    u[15] = 1.;
    u[16] = 1.;
    u[21] = 1.;
    u[26] = 1.;
    u[31] = 1.;
    u[28] = -(lo[0] + hi[0]) * 0.5;
    u[29] = -(lo[1] + hi[1]) * 0.5;
    u[30] = 5.;
    u[32..40].copy_from_slice(&[0.2, 0.8, -0.5, 10., 1., 0.4, 1., 0.]);
    u[112] = 128.;
    u[113] = 192.;
    u[115] = 5.;
    let frame = pass
        .bind_frame(
            &device,
            &u,
            [&views[0], &views[1], &views[2], &views[3]],
            &bv,
            &fv,
        )
        .unwrap();
    let render = |occluded: bool| {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut encoder = device.create_command_encoder(&Default::default());
        for (view, value) in [
            (
                &bv,
                wgpu::Color {
                    r: 0.1,
                    g: 0.2,
                    b: 0.4,
                    a: 1.,
                },
            ),
            (
                &fv,
                wgpu::Color {
                    r: 0.,
                    g: if occluded { 1. } else { 0. },
                    b: 0.,
                    a: 0.,
                },
            ),
        ] {
            let _clear = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("immutable-character-input"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(value),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
        }
        {
            let targets = [&cv, &hv, &mv].map(|view| {
                Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })
            });
            let mut raster = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("shared-character-pro-acceptance"),
                color_attachments: &targets,
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &dv,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            pass.draw(&mut raster, &frame);
        }
        queue.submit([encoder.finish()]);
        device.poll(wgpu::Maintain::Wait);
        assert!(pollster::block_on(device.pop_error_scope()).is_none());
        read_hit(&device, &queue, &hit)
    };
    let visible = render(false);
    let radiance: Vec<[f32; 4]> = read_bytes(&device, &queue, &color, 8)
        .chunks_exact(8)
        .map(|p| std::array::from_fn(|k| half(u16::from_le_bytes([p[k * 2], p[k * 2 + 1]]))))
        .collect();
    assert!(radiance.iter().flatten().all(|v| v.is_finite()));
    assert!(
        radiance
            .iter()
            .filter(|p| p[..3].iter().any(|&v| v > 0.01))
            .count()
            > 1000,
        "Authored surface must produce nonzero radiance; dark visor texels may remain dark"
    );
    let material_values = read_bytes(&device, &queue, &material, 8);
    for (i, pixel) in visible.iter().enumerate().filter(|(_, p)| p[3] > 0.) {
        assert!(
            (radiance[i][3] - (1. + pixel[3]).log2()).abs() < 0.005,
            "Pro logarithmic depth mismatch"
        );
        let p = &material_values[i * 8..i * 8 + 8];
        assert_eq!(half(u16::from_le_bytes([p[4], p[5]])), 18.);
        assert_eq!(half(u16::from_le_bytes([p[6], p[7]])), -1.);
        assert_eq!(
            &p[..4],
            &[0, 0, 0, 0],
            "No previous correspondence must give zero motion"
        );
    }
    if let Ok(path) = std::env::var("AIR_CHARACTER_CAPTURE") {
        let rgba: Vec<u8> = radiance
            .iter()
            .flat_map(|p| {
                let rgb: [u8; 3] = std::array::from_fn(|k| {
                    ((p[k].max(0.) / (1. + p[k].max(0.))).powf(1. / 2.2) * 255.).round() as u8
                });
                [rgb[0], rgb[1], rgb[2], 255]
            })
            .collect();
        image::save_buffer(path, &rgba, 128, 192, image::ColorType::Rgba8).unwrap();
    }
    let pixels: Vec<_> = visible.iter().filter(|p| p[3] > 0.).collect();
    assert!(
        pixels.len() > 1000,
        "No authored actor silhouette: {} pixels",
        pixels.len()
    );
    assert!(pixels
        .iter()
        .all(|p| p.iter().all(|v| v.is_finite()) && (p[3] - 5.).abs() < 2.));
    assert!(pixels
        .iter()
        .all(|p| ((p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt() - 1.).abs() < 0.01));
    let hidden = render(true);
    assert!(
        hidden.iter().all(|p| p[3] == 0.),
        "Logarithmic foreground depth must occlude whole actor"
    );
    // Capture both views before encoding: a reused uniform buffer would make A
    // inherit B. Distinct previous vertices also witness stream 3, not just UBOs.
    let previous: Vec<_> = positions.iter().map(|p| [p[0] - 0.1, p[1], p[2]]).collect();
    pass.upload_pose(&queue, &positions, &normals, &previous)
        .unwrap();
    let mut a = u;
    a[80..96].copy_from_slice(&u[..16]);
    a[96..112].copy_from_slice(&u[16..32]);
    a[114] = 1.;
    let mut b = a;
    b[28] += 0.4;
    let frames = [a, b].map(|uniforms| {
        pass.bind_frame(
            &device,
            &uniforms,
            [views[0], views[1], views[2], views[3]],
            &bv,
            &fv,
        )
        .unwrap()
    });
    let snapshots = [
        image(&device, wgpu::TextureFormat::Rgba16Float),
        image(&device, wgpu::TextureFormat::Rgba16Float),
    ];
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let _clear = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &fv,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })],
            ..Default::default()
        });
    }
    for (i, frame) in frames.iter().enumerate() {
        {
            let targets = [&cv, &hv, &mv].map(|view| {
                Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })
            });
            let mut raster = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                color_attachments: &targets,
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &dv,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            pass.draw(&mut raster, frame);
        }
        encoder.copy_texture_to_texture(
            material.as_image_copy(),
            snapshots[i].as_image_copy(),
            material.size(),
        );
    }
    queue.submit([encoder.finish()]);
    device.poll(wgpu::Maintain::Wait);
    for (i, snapshot) in snapshots.iter().enumerate() {
        let bytes = read_bytes(&device, &queue, snapshot, 8);
        let mut witnesses = 0;
        let expected = if i == 0 { 0.1 } else { 0.5 } * scale * 96.;
        for p in bytes.chunks_exact(8) {
            if half(u16::from_le_bytes([p[4], p[5]])) != 18. {
                continue;
            }
            witnesses += 1;
            let motion = half(u16::from_le_bytes([p[0], p[1]]));
            assert!(
                (motion - expected).abs() < 0.05,
                "View {i} motion {motion} != {expected}"
            );
            assert_eq!(half(u16::from_le_bytes([p[2], p[3]])), 0.);
        }
        assert!(witnesses > 1000, "Missing motion witnesses for view {i}");
    }
    println!("Full authored mesh: {} vertices / {} triangles, {} rendered pixels, logarithmic-depth control passed",
        positions.len(),character.indices.len()/3,pixels.len());
}
