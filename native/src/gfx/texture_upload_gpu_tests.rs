use super::*;

fn fixture() -> DecodedSceneTextures {
    DecodedSceneTextures {
        ground: solid_image([21, 42, 63, 255]),
        night: solid_image([31, 52, 73, 254]),
        lab_floor: solid_image([41, 62, 83, 253]),
        lab_wall: solid_image([51, 72, 93, 252]),
        lab_ceiling: solid_image([61, 82, 103, 251]),
        char_color: solid_image([71, 92, 113, 250]),
        char_normal: solid_image([81, 102, 123, 249]),
        char_metallic: solid_image([91, 112, 133, 248]),
        char_roughness: solid_image([101, 122, 143, 247]),
    }
}

fn patterned_image(width: u32, height: u32, checker: bool) -> DecodedImage {
    let pixels = (0..width * height * 4)
        .map(|i| {
            let (x, y, c) = ((i / 4) % width, (i / 4) / width, i % 4);
            if checker {
                ([28, 65, 102, 139][c as usize] + ((x + y) % 2) * 90) as u8
            } else {
                (17 + (x * 37 + y * 61 + c * 43 + x * y * 11) % 221) as u8
            }
        })
        .collect();
    DecodedImage {
        pixels,
        width,
        height,
    }
}

fn last_level(image: &DecodedImage) -> Vec<u8> {
    let (mut width, mut height) = (image.width, image.height);
    let mut pixels = image.pixels.clone();
    while width > 1 || height > 1 {
        let (dw, dh) = ((width / 2).max(1), (height / 2).max(1));
        let mut next = Vec::with_capacity((dw * dh * 4) as usize);
        for y in 0..dh {
            for x in 0..dw {
                let sx = (x as f64 + 0.5) * width as f64 / dw as f64 - 0.5;
                let sy = (y as f64 + 0.5) * height as f64 / dh as f64 - 0.5;
                let (fx, fy) = (sx - sx.floor(), sy - sy.floor());
                let sample = |dx: i64, dy: i64, c: u32| {
                    let ix = (sx.floor() as i64 + dx).clamp(0, width as i64 - 1) as u32;
                    let iy = (sy.floor() as i64 + dy).clamp(0, height as i64 - 1) as u32;
                    pixels[((iy * width + ix) * 4 + c) as usize] as f64
                };
                for c in 0..4 {
                    let a = sample(0, 0, c) * (1.0 - fx) + sample(1, 0, c) * fx;
                    let b = sample(0, 1, c) * (1.0 - fx) + sample(1, 1, c) * fx;
                    next.push((a * (1.0 - fy) + b * fy).round() as u8);
                }
            }
        }
        pixels = next;
        (width, height) = (dw, dh);
    }
    pixels
}

// Production upload textures intentionally do not require COPY_SRC. Observe
// their actual texels without changing the uploader's resource contract.
fn read_level(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    pipeline: &wgpu::ComputePipeline,
    texture: &wgpu::Texture,
    mip: u32,
) -> Vec<u8> {
    let (width, height) = (
        (texture.width() >> mip).max(1),
        (texture.height() >> mip).max(1),
    );
    let size = (width * height * 4) as u64;
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("upload-observer-output"),
        size,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let read = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("upload-observer-readback"),
        size,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let view = texture.create_view(&wgpu::TextureViewDescriptor {
        base_mip_level: mip,
        mip_level_count: Some(1),
        ..Default::default()
    });
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("upload-observer-group"),
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&view),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: output.as_entire_binding(),
            },
        ],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(width.div_ceil(8), height.div_ceil(8), 1);
    }
    encoder.copy_buffer_to_buffer(&output, 0, &read, 0, size);
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    read.slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = read.slice(..).get_mapped_range();
    let pixels = mapped.to_vec();
    drop(mapped);
    read.unmap();
    pixels
}

fn assert_clean(device: &wgpu::Device, label: &str) {
    device.poll(wgpu::Maintain::Wait);
    let error = pollster::block_on(device.pop_error_scope());
    assert!(error.is_none(), "{label}: {error:?}");
}

#[test]
#[ignore = "Explicit production texture upload readback on AIR_GPU_BACKEND=vulkan or dx12"]
fn native_texture_upload_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        force_fallback_adapter: false,
        ..Default::default()
    }))
    .unwrap();
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
            .unwrap();
    let errors = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let captured = errors.clone();
    device.on_uncaptured_error(Box::new(move |error| {
        captured.lock().unwrap().push(error.to_string())
    }));
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mipmaps = pollster::block_on(mipmap::MipmapPass::new(&device)).unwrap();
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("upload-texel-observer"),
        source: wgpu::ShaderSource::Wgsl(
            r#"
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> result: array<u32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let size = textureDimensions(source);
    if (id.x >= size.x || id.y >= size.y) { return; }
    result[id.y * size.x + id.x] = pack4x8unorm(textureLoad(source, vec2<i32>(id.xy), 0));
}
"#
            .into(),
        ),
    });
    let observer = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("upload-texel-observer"),
        layout: None,
        module: &shader,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    assert_clean(&device, "pipeline creation");

    let mut decoded = fixture();
    assert!(
        !decoded.needs_lab_mipmaps(),
        "all 1x1 must bypass mip initialization"
    );
    for lab in 0..3 {
        let mut only_one = fixture();
        let image = patterned_image(1, 7, false);
        match lab {
            0 => only_one.lab_floor = image,
            1 => only_one.lab_wall = image,
            _ => only_one.lab_ceiling = image,
        }
        assert!(
            only_one.needs_lab_mipmaps(),
            "lab slot {lab} must request mipmaps"
        );
    }
    decoded.lab_floor = patterned_image(8, 8, true);
    decoded.lab_wall = patterned_image(9, 5, false);
    decoded.lab_ceiling = patterned_image(1, 7, false);
    assert!(decoded.needs_lab_mipmaps());
    let images = [
        &decoded.ground,
        &decoded.night,
        &decoded.lab_floor,
        &decoded.lab_wall,
        &decoded.lab_ceiling,
        &decoded.char_color,
        &decoded.char_normal,
        &decoded.char_metallic,
        &decoded.char_roughness,
    ];
    let mut channels = 0usize;
    let mut witnesses = 0usize;
    for enabled in [true, false] {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let uploaded = decoded
            .upload(&device, &queue, enabled.then_some(&mipmaps))
            .unwrap();
        assert_eq!(
            uploaded._owned.len(),
            9,
            "production ownership order changed"
        );
        for (slot, image) in images.iter().enumerate() {
            let texture = &uploaded._owned[slot];
            let levels = if enabled {
                [1, 1, 4, 4, 3, 1, 1, 1, 1][slot]
            } else {
                1
            };
            assert_eq!(
                (texture.width(), texture.height()),
                (image.width, image.height),
                "slot {slot}"
            );
            assert_eq!(
                texture.format(),
                if matches!(slot, 0 | 5) {
                    wgpu::TextureFormat::Rgba8UnormSrgb
                } else {
                    wgpu::TextureFormat::Rgba8Unorm
                },
                "slot {slot}"
            );
            assert_eq!(
                texture.mip_level_count(),
                levels,
                "slot {slot}, enabled={enabled}"
            );
            let base = read_level(&device, &queue, &observer, texture, 0);
            if matches!(slot, 0 | 5) {
                // textureLoad from sRGB performs the same linearization as sampling.
                for (channel, (&actual, &encoded)) in base.iter().zip(&image.pixels).enumerate() {
                    let x = f32::from(encoded) / 255.;
                    let expected = if channel % 4 == 3 {
                        encoded
                    } else {
                        ((if x <= 0.04045 {
                            x / 12.92
                        } else {
                            ((x + 0.055) / 1.055).powf(2.4)
                        }) * 255.)
                            .round() as u8
                    };
                    assert!(
                        actual.abs_diff(expected) <= 1,
                        "sRGB channel {channel}: {actual}!={expected}"
                    );
                }
            } else {
                assert_eq!(
                    base, image.pixels,
                    "slot {slot}, enabled={enabled}: mip0 changed"
                );
            }
            channels += base.len();
            if levels > 1 {
                let actual = read_level(&device, &queue, &observer, texture, levels - 1);
                let expected = last_level(image);
                assert_eq!(actual.len(), expected.len());
                assert!(
                    actual.iter().all(|&v| v > 1),
                    "slot {slot}: missing nonzero witness"
                );
                for (channel, (&a, &e)) in actual.iter().zip(&expected).enumerate() {
                    assert!(
                        a.abs_diff(e) <= 1,
                        "slot {slot} last mip channel {channel}: {a} != {e}"
                    );
                }
                witnesses += 1;
                channels += actual.len();
            }
        }
        let terrain = &uploaded.terrain;
        assert_eq!(
            (terrain.width(), terrain.height(), terrain.mip_level_count()),
            (
                crate::world::earth_spawn_imagery::SPAWN_ATLAS_SIZE,
                crate::world::earth_spawn_imagery::SPAWN_ATLAS_SIZE,
                crate::world::earth_spawn_imagery::TERRAIN_IMAGERY_MIP_LEVELS
            )
        );
        let terrain_pixels = read_level(&device, &queue, &observer, terrain, 0);
        let s = 128_f32 / 255.;
        let linear = if s <= 0.04045 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        };
        let linear_b = (linear * 255.).round() as u8;
        assert!(
            terrain_pixels[0].abs_diff(linear_b) <= 2
                && terrain_pixels[1].abs_diff(linear_b) <= 2
                && terrain_pixels[2].abs_diff(255) <= 2
                && terrain_pixels[3] == 255,
            "terrain mip0 is linear-premul bmng placeholder: {:?}",
            &terrain_pixels[0..4]
        );
        let terrain_last = read_level(
            &device,
            &queue,
            &observer,
            terrain,
            crate::world::earth_spawn_imagery::TERRAIN_IMAGERY_MIP_LEVELS - 1,
        );
        assert_eq!(terrain_last.len(), 4);
        assert!(terrain_last[3] > 0);
        channels += terrain_pixels.len();
        assert_clean(
            &device,
            if enabled {
                "upload(Some)"
            } else {
                "upload(None)"
            },
        );
    }
    assert_eq!(witnesses, 3);
    device.poll(wgpu::Maintain::Wait);
    let errors = errors.lock().unwrap();
    assert!(errors.is_empty(), "uncaptured GPU errors: {errors:?}");
    println!("PASS native texture upload {:?}: {channels} channels, {witnesses} lab last-mip witnesses, exact mip0, Some/None level admission and needs_lab_mipmaps; offscreen numeric evidence only, not visual/performance acceptance", adapter.get_info());
}
