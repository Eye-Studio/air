use super::*;

const COPY_USAGE: wgpu::TextureUsages =
    wgpu::TextureUsages::COPY_SRC.union(wgpu::TextureUsages::COPY_DST);
const MIP_USAGE: wgpu::TextureUsages = COPY_USAGE
    .union(wgpu::TextureUsages::TEXTURE_BINDING)
    .union(wgpu::TextureUsages::RENDER_ATTACHMENT);
const POISON: u8 = 251;

fn pattern(width: u32, height: u32) -> Vec<u8> {
    (0..width * height * 4)
        .map(|i| {
            let (x, y, c) = ((i / 4) % width, (i / 4) / width, i % 4);
            (17 + (x * 37 + y * 61 + c * 43 + x * y * 11) % 221) as u8
        })
        .collect()
}

fn bilinear_level(source: &[u8], sw: u32, sh: u32) -> Vec<u8> {
    let (dw, dh) = ((sw / 2).max(1), (sh / 2).max(1));
    let mut result = Vec::with_capacity((dw * dh * 4) as usize);
    for y in 0..dh {
        for x in 0..dw {
            // Normalized destination centers, linear sampling, clamp-to-edge.
            let sx = (x as f64 + 0.5) * sw as f64 / dw as f64 - 0.5;
            let sy = (y as f64 + 0.5) * sh as f64 / dh as f64 - 0.5;
            let (fx, fy) = (sx - sx.floor(), sy - sy.floor());
            let texel = |dx: i64, dy: i64, c: u32| {
                let ix = (sx.floor() as i64 + dx).clamp(0, sw as i64 - 1) as u32;
                let iy = (sy.floor() as i64 + dy).clamp(0, sh as i64 - 1) as u32;
                source[((iy * sw + ix) * 4 + c) as usize] as f64
            };
            for c in 0..4 {
                let top = texel(0, 0, c) * (1.0 - fx) + texel(1, 0, c) * fx;
                let bottom = texel(0, 1, c) * (1.0 - fx) + texel(1, 1, c) * fx;
                result.push((top * (1.0 - fy) + bottom * fy).round() as u8);
            }
        }
    }
    result
}

fn upload_level(queue: &wgpu::Queue, texture: &wgpu::Texture, mip: u32, layer: u32, data: &[u8]) {
    let (width, height) = (
        (texture.width() >> mip).max(1),
        (texture.height() >> mip).max(1),
    );
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: mip,
            origin: wgpu::Origin3d {
                x: 0,
                y: 0,
                z: layer,
            },
            aspect: wgpu::TextureAspect::All,
        },
        data,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(width * 4),
            rows_per_image: Some(height),
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
}

fn read_level(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    mip: u32,
    layer: u32,
) -> Vec<u8> {
    let (width, height) = (
        (texture.width() >> mip).max(1),
        (texture.height() >> mip).max(1),
    );
    let row = (width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
        * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let read = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("mipmap-readback"),
        size: row as u64 * height as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: mip,
            origin: wgpu::Origin3d {
                x: 0,
                y: 0,
                z: layer,
            },
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &read,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    read.slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = read.slice(..).get_mapped_range();
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for y in 0..height {
        pixels.extend_from_slice(&mapped[(y * row) as usize..(y * row + width * 4) as usize]);
    }
    drop(mapped);
    read.unmap();
    pixels
}

fn assert_clean(device: &wgpu::Device, label: &str) {
    device.poll(wgpu::Maintain::Wait);
    let error = pollster::block_on(device.pop_error_scope());
    assert!(error.is_none(), "{label}: GPU validation error: {error:?}");
}

#[test]
#[ignore = "Explicit mipmap GPU readback on AIR_GPU_BACKEND=vulkan or dx12"]
fn native_mipmap_gpu() {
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
    let uncaptured = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let errors = uncaptured.clone();
    device.on_uncaptured_error(Box::new(move |error| {
        errors.lock().unwrap().push(error.to_string())
    }));
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let pass = pollster::block_on(MipmapPass::new(&device)).expect("production mipmap pipeline");
    assert_clean(&device, "MipmapPass::new");
    for (width, height) in [(0, 1), (1, 0), (0, 0)] {
        assert!(
            mip_level_count(width, height).is_err(),
            "zero extent must fail"
        );
    }
    let odd = pattern(9, 5);
    let odd_linear = bilinear_level(&odd, 9, 5);
    assert!(
        (0..4).any(|c| {
            let box_value =
                (odd[c] as u32 + odd[4 + c] as u32 + odd[36 + c] as u32 + odd[40 + c] as u32 + 2)
                    / 4;
            (odd_linear[c] as i32 - box_value as i32).abs() > 1
        }),
        "odd-size pattern must distinguish bilinear sampling from a 2x2 box"
    );
    let mut channels = 0usize;
    let mut witnesses = 0usize;
    for (width, height, levels) in [(8, 8, 4), (9, 5, 4), (1, 7, 3), (7, 1, 3), (1, 1, 1)] {
        assert_eq!(mip_level_count(width, height).unwrap(), levels);
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("mipmap-pattern-chain"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: levels,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: MIP_USAGE,
            view_formats: &[],
        });
        let mut expected = pattern(width, height);
        upload_level(&queue, &texture, 0, 0, &expected);
        for mip in 1..levels {
            let size = ((width >> mip).max(1) * (height >> mip).max(1) * 4) as usize;
            upload_level(&queue, &texture, mip, 0, &vec![POISON; size]);
        }
        let mut encoder = device.create_command_encoder(&Default::default());
        pass.encode(&device, &mut encoder, &texture).unwrap();
        queue.submit([encoder.finish()]);
        let (mut sw, mut sh) = (width, height);
        for mip in 0..levels {
            let actual = read_level(&device, &queue, &texture, mip, 0);
            assert_eq!(actual.len(), expected.len());
            if mip == 0 {
                assert_eq!(actual, expected, "{width}x{height}: mip0 changed");
            } else {
                assert!(
                    actual.iter().all(|&v| v != POISON),
                    "mip {mip}: poison survived"
                );
                assert!(
                    actual.iter().any(|&v| v > 1),
                    "mip {mip}: missing nonzero witness"
                );
                witnesses += 1;
            }
            for (i, (&a, &e)) in actual.iter().zip(&expected).enumerate() {
                assert!(
                    a.abs_diff(e) <= 1,
                    "{width}x{height} mip {mip}, pixel {}, channel {}: {a} != {e}",
                    i / 4,
                    i % 4
                );
                channels += 1;
            }
            expected = bilinear_level(&expected, sw, sh);
            sw = (sw / 2).max(1);
            sh = (sh / 2).max(1);
        }
        assert_clean(&device, "positive mip chain");
    }

    let cases = [
        (
            "wrong format",
            wgpu::TextureFormat::Bgra8Unorm,
            4,
            MIP_USAGE,
            1,
            1,
            wgpu::TextureDimension::D2,
            8,
        ),
        (
            "short chain",
            wgpu::TextureFormat::Rgba8Unorm,
            1,
            MIP_USAGE,
            1,
            1,
            wgpu::TextureDimension::D2,
            8,
        ),
        (
            "missing binding",
            wgpu::TextureFormat::Rgba8Unorm,
            4,
            MIP_USAGE - wgpu::TextureUsages::TEXTURE_BINDING,
            1,
            1,
            wgpu::TextureDimension::D2,
            8,
        ),
        (
            "missing attachment",
            wgpu::TextureFormat::Rgba8Unorm,
            4,
            MIP_USAGE - wgpu::TextureUsages::RENDER_ATTACHMENT,
            1,
            1,
            wgpu::TextureDimension::D2,
            8,
        ),
        (
            "array layers",
            wgpu::TextureFormat::Rgba8Unorm,
            4,
            MIP_USAGE,
            2,
            1,
            wgpu::TextureDimension::D2,
            8,
        ),
        (
            "multisample",
            wgpu::TextureFormat::Rgba8Unorm,
            1,
            wgpu::TextureUsages::RENDER_ATTACHMENT,
            1,
            4,
            wgpu::TextureDimension::D2,
            8,
        ),
        (
            "D1",
            wgpu::TextureFormat::Rgba8Unorm,
            1,
            COPY_USAGE | wgpu::TextureUsages::TEXTURE_BINDING,
            1,
            1,
            wgpu::TextureDimension::D1,
            1,
        ),
        (
            "D3",
            wgpu::TextureFormat::Rgba8Unorm,
            1,
            COPY_USAGE | wgpu::TextureUsages::TEXTURE_BINDING,
            1,
            1,
            wgpu::TextureDimension::D3,
            1,
        ),
    ];
    for (label, format, levels, usage, layers, samples, dimension, edge) in cases {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width: edge,
                height: edge,
                depth_or_array_layers: layers,
            },
            mip_level_count: levels,
            sample_count: samples,
            dimension,
            format,
            usage,
            view_formats: &[],
        });
        if samples == 1 {
            for mip in 0..levels {
                for layer in 0..layers {
                    upload_level(
                        &queue,
                        &texture,
                        mip,
                        layer,
                        &vec![
                            POISON - mip as u8 * 13 - layer as u8 * 7;
                            ((edge >> mip).max(1).pow(2) * 4) as usize
                        ],
                    );
                }
            }
        }
        assert_clean(&device, label);
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut encoder = device.create_command_encoder(&Default::default());
        assert!(
            pass.encode(&device, &mut encoder, &texture).is_err(),
            "{label}: admitted"
        );
        // Submitting the rejected encoder also detects a poisoned/invalid encoder.
        queue.submit([encoder.finish()]);
        if samples == 1 {
            for mip in 0..levels {
                for layer in 0..layers {
                    assert!(
                        read_level(&device, &queue, &texture, mip, layer)
                            .iter()
                            .all(|&v| v == POISON - mip as u8 * 13 - layer as u8 * 7),
                        "{label}: rejected texture modified"
                    );
                }
            }
        }
        assert_clean(&device, label);
    }
    assert!(witnesses > 0);
    device.poll(wgpu::Maintain::Wait);
    let errors = uncaptured.lock().unwrap();
    assert!(errors.is_empty(), "uncaptured GPU errors: {errors:?}");
    println!("PASS native mipmap {:?}: {channels} RGBA channels, {witnesses} nonzero/poison witnesses, exact mip0, 8 rejected descriptors; numeric offscreen evidence only, not visual/performance acceptance", adapter.get_info());
}
