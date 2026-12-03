//! Execute the production native compute trace owner and compare its G-buffer.
//! No fake shading, presentation, FPS or complete native game acceptance.
#![allow(dead_code)]
#[path = "../world/mod.rs"]
mod world;
#[path = "../gfx/global_relief.rs"]
mod global_relief;
#[path = "../camera.rs"]
mod camera;
#[path = "../constants.rs"]
mod constants;
#[path = "../input.rs"]
mod input;
#[path = "../touch.rs"]
mod touch;
#[path = "../math.rs"]
mod math;
#[path = "../gfx/pipelines.rs"]
mod pipelines;
#[path = "../gfx/pro_trace.rs"]
mod pro_trace;
#[path = "../scene/mod.rs"]
mod scene;
#[cfg(feature = "native-jolt")]
#[path = "../physics/mod.rs"]
mod physics;
#[path = "../gfx/scene_buffers.rs"]
mod scene_buffers;
#[path = "../gfx/shader_profile.rs"]
mod shader_profile;
#[path = "../settings.rs"]
mod settings;
#[path = "../platform/mod.rs"]
mod platform;
#[path = "../gfx/textures.rs"]
mod textures;
#[path = "../gfx/uniforms.rs"]
mod uniforms;
mod gfx {
    pub(crate) use crate::{scene_buffers, textures};
}

use pro_trace::{ProTracePass, ProTraceTargets, ViewRect};
use std::error::Error;
const WIDTH: u32 = 13;
const HEIGHT: u32 = 9;

fn half(value: u16) -> f32 {
    let sign = if value & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exponent = (value >> 10) & 31;
    let fraction = value & 1023;
    match exponent {
        0 => sign * (fraction as f32) * 2.0f32.powi(-24),
        31 => {
            if fraction == 0 {
                sign * f32::INFINITY
            } else {
                f32::NAN
            }
        }
        _ => sign * (1.0 + fraction as f32 / 1024.0) * 2.0f32.powi(exponent as i32 - 15),
    }
}

fn oracle(
    x: u32,
    y: u32,
    spheres: &[scene::SphereInstance],
    y_sign: f64,
    coverage: [f64; 2],
    coverage_sign: f64,
) -> Option<(usize, f64, [f64; 3])> {
    let scale = (60.0f64.to_radians() * 0.5).tan();
    let mut d = [
        (x as f64 + 0.5 - WIDTH as f64 * 0.5 + coverage[0]) / HEIGHT as f64 * scale,
        ((y as f64 + 0.5 - HEIGHT as f64 * 0.5) * y_sign + coverage[1] * coverage_sign)
            / HEIGHT as f64
            * scale,
        1.0,
    ];
    let length = d.iter().map(|v| v * v).sum::<f64>().sqrt();
    for v in &mut d {
        *v /= length;
    }
    let mut result = None;
    let mut best = f64::INFINITY;
    for (index, s) in spheres.iter().enumerate() {
        let c = s.center.map(f64::from);
        let b = -2.0 * c.iter().zip(d).map(|(c, d)| c * d).sum::<f64>();
        let cc = c.iter().map(|v| v * v).sum::<f64>() - (s.radius as f64).powi(2);
        let discriminant = b * b - 4.0 * cc;
        if discriminant < 0.0 {
            continue;
        }
        let mut distance = (-b - discriminant.sqrt()) * 0.5;
        if distance < 0.0 {
            distance = (-b + discriminant.sqrt()) * 0.5;
        }
        if distance > 0.0 && distance < best {
            best = distance;
            let mut normal = [0.0; 3];
            for a in 0..3 {
                normal[a] = (d[a] * distance - c[a]) / s.radius as f64;
            }
            result = Some((index, distance, normal));
        }
    }
    result
}

fn poison(queue: &wgpu::Queue, targets: &ProTraceTargets) {
    for texture in targets.textures() {
        let pixel = if texture.format() == wgpu::TextureFormat::Rgba32Float {
            0x7fc00001u32.to_le_bytes().to_vec()
        } else {
            0x7e01u16.to_le_bytes().to_vec()
        };
        let bytes = pixel.repeat((texture.width() * texture.height() * 4) as usize);
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &bytes,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(texture.width() * pixel.len() as u32 * 4),
                rows_per_image: Some(texture.height()),
            },
            texture.size(),
        );
    }
}

fn readback(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    mut encoder: wgpu::CommandEncoder,
    targets: &ProTraceTargets,
) -> Result<Vec<Vec<u8>>, Box<dyn Error>> {
    let mut spans = Vec::new();
    let mut size = 0;
    for t in targets.textures() {
        let pixel_bytes = if t.format() == wgpu::TextureFormat::Rgba32Float {
            16
        } else {
            8
        };
        let row = (t.width() * pixel_bytes).div_ceil(256) * 256;
        spans.push((size, row, pixel_bytes));
        size += row as u64 * t.height() as u64;
    }
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("pro-trace-readback"),
        size,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    for (t, (offset, row, _)) in targets.textures().iter().zip(&spans) {
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: t,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: *offset,
                    bytes_per_row: Some(*row),
                    rows_per_image: Some(t.height()),
                },
            },
            t.size(),
        );
    }
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    buffer.slice(..).map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    device.poll(wgpu::Maintain::Wait);
    rx.recv()??;
    let mapped = buffer.slice(..).get_mapped_range();
    let (w, h) = targets.dimensions();
    let mut result = Vec::new();
    for (offset, row, pixel_bytes) in spans {
        let mut bytes = Vec::new();
        for y in 0..h {
            let start = offset as usize + (row * y) as usize;
            bytes.extend_from_slice(&mapped[start..start + (w * pixel_bytes) as usize]);
        }
        result.push(bytes);
    }
    drop(mapped);
    buffer.unmap();
    Ok(result)
}

fn pixel(bytes: &[u8], index: usize, full: bool) -> [f32; 4] {
    let width = if full { 4 } else { 2 };
    std::array::from_fn(|a| {
        let start = (index * 4 + a) * width;
        if full {
            f32::from_le_bytes(bytes[start..start + 4].try_into().unwrap())
        } else {
            half(u16::from_le_bytes(
                bytes[start..start + 2].try_into().unwrap(),
            ))
        }
    })
}

fn validate(
    data: &[Vec<u8>],
    targets: &ProTraceTargets,
    rect: ViewRect,
    spheres: &[scene::SphereInstance],
    y_sign: f64,
    coverage_index: usize,
    coverage_sign: f64,
) -> Result<usize, String> {
    let coverage = [
        [0.0, 0.0],
        [-0.25, -0.25],
        [0.25, -0.25],
        [-0.25, 0.25],
        [0.25, 0.25],
    ][coverage_index];
    let (width, height) = targets.dimensions();
    let mut hits = 0;
    for y in 0..height {
        for x in 0..width {
            let index = (y * width + x) as usize;
            if x < rect.offset_x || x >= rect.offset_x + rect.width || y >= rect.height {
                for (binding, bytes) in data.iter().enumerate() {
                    let step = if binding == 0 { 4 } else { 2 };
                    let expected = if binding == 0 {
                        0x7fc00001u32.to_le_bytes().to_vec()
                    } else {
                        0x7e01u16.to_le_bytes().to_vec()
                    };
                    for a in 0..4 {
                        let start = (index * 4 + a) * step;
                        if bytes[start..start + step] != expected {
                            return Err(format!(
                                "outside-view write binding{binding} pixel{x},{y}"
                            ));
                        }
                    }
                }
                continue;
            }
            let h0 = pixel(&data[0], index, true);
            let h1 = pixel(&data[1], index, false);
            let h2 = pixel(&data[2], index, false);
            let h3 = pixel(&data[3], index, false);
            if !h0
                .iter()
                .chain(&h1)
                .chain(&h2)
                .chain(&h3)
                .all(|v| v.is_finite())
            {
                return Err(format!("unwritten/nonfinite G-buffer {x},{y}"));
            }
            if h3 != [0.0; 4] {
                return Err(format!("UV/padding mismatch {x},{y}: {h3:?}"));
            }
            if let Some((sphere, t, normal)) = oracle(
                x - rect.offset_x,
                y,
                spheres,
                y_sign,
                coverage,
                coverage_sign,
            ) {
                hits += 1;
                if (h0[3] as f64 - t).abs() > 0.0002 || h2[3] != sphere as f32 {
                    return Err(format!(
                        "hit mismatch {x},{y}: GPU {h0:?}/id{} oracle {t}/id{sphere}",
                        h2[3]
                    ));
                }
                for a in 0..3 {
                    if (h0[a] as f64 - normal[a]).abs() > 0.0002
                        || (h1[a] - spheres[sphere].color[a]).abs() > 0.001
                    {
                        return Err(format!("normal/material mismatch {x},{y}"));
                    }
                }
                if h1[3] != spheres[sphere].reflectivity
                    || h2[0] != spheres[sphere].roughness
                    || h2[1] != spheres[sphere].emission
                    || h2[2] != 0.0
                {
                    return Err(format!("packed material mismatch {x},{y}"));
                }
            } else if h0[3] >= 0.0 || h2[3] != -1.0 {
                return Err(format!("sky mismatch {x},{y}: {h0:?}/{h2:?}"));
            }
        }
    }
    Ok(hits)
}

fn main() -> Result<(), Box<dyn Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let backend = match args.as_slice() {
        [] => wgpu::Backends::VULKAN,
        [v] if v == "vulkan" => wgpu::Backends::VULKAN,
        [v] if v == "dx12" => wgpu::Backends::DX12,
        _ => return Err("Usage: pro-trace-probe [vulkan|dx12]".into()),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("No GPU adapter")?;
    println!(
        "backend={:?} adapter={}",
        adapter.get_info().backend,
        adapter.get_info().name
    );
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))?;
    let pass = pollster::block_on(ProTracePass::new(&device))?;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let buffers = scene_buffers::SceneBuffers::new(&device);
    let textures = textures::SceneTextures::minimal(&device, &queue);
    let make_sphere = |center, radius, color| scene::SphereInstance {
        center,
        radius,
        color,
        reflectivity: 0.5,
        roughness: 0.25,
        emission: 0.0,
    };
    let spheres = vec![
        make_sphere([0.0, 0.0, 6.0], 1.0, [0.25, 0.5, 0.75]),
        make_sphere([-1.125, 0.875, 4.5], 0.45, [0.75, 0.25, 0.5]),
        make_sphere([1.125, -0.875, 4.5], 0.5, [0.5, 0.75, 0.25]),
    ];
    let mut pixels = 0;
    let mut hit_count = 0;
    let mut controls = 0;
    for (width, offset_x) in [(WIDTH, 0), (26, 5)] {
        let targets = pass.create_targets(&device, width, HEIGHT)?;
        poison(&queue, &targets);
        let rect = ViewRect {
            width: WIDTH,
            height: HEIGHT,
            offset_x,
        };
        for coverage_index in 0..5 {
            for frame_index in 0..3 {
                let current = if frame_index == 2 {
                    &spheres[1..]
                } else {
                    &spheres[..]
                };
                let shift = if frame_index == 1 {
                    [101.0, -202.0, 303.0]
                } else {
                    [0.0; 3]
                };
                let packet = scene::pack_scene_gpu(current, &[], &[]).shifted_by(shift);
                buffers.upload(&queue, &packet);
                let frame = uniforms::FrameState {
                    fov: 60.0,
                    sphere_count: current.len() as f32,
                    gravity_body_radius: 0.0,
                    ..Default::default()
                };
                let mut view = uniforms::ViewState {
                    orbital_coordinates:None,
                    ray_y_sign: -1.0,
                    coverage_sample_index: coverage_index as u32,
                    resolution_width: WIDTH as f32,
                    resolution_height: HEIGHT as f32,
                    eye_offset_x: offset_x as f32,
                    cam_pos: shift,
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
                let captured = pass.capture_view(&device, &frame, &view, &buffers, &textures)?;
                // Caller-side mutation cannot redirect an already captured view.
                view.eye_offset_x = if offset_x == 0 { 5.0 } else { 0.0 };
                if captured.rectangle() != rect {
                    return Err("Captured rectangle diverged".into());
                }
                if captured.rectangle().offset_x as f32 == view.eye_offset_x {
                    return Err("Caller mutation affected captured uniform".into());
                }
                let mut encoder = device.create_command_encoder(&Default::default());
                pass.encode(&mut encoder, &captured, &targets)?;
                let data = readback(&device, &queue, encoder, &targets)?;
                hit_count += validate(&data, &targets, rect, current, -1.0, coverage_index, -1.0)?;
                pixels += WIDTH * HEIGHT;
                if validate(&data, &targets, rect, current, 1.0, coverage_index, -1.0).is_ok() {
                    return Err("Wrong-Y oracle control was not detected".into());
                }
                controls += 1;
                if coverage_index > 0 {
                    if validate(&data, &targets, rect, current, -1.0, coverage_index, 1.0).is_ok() {
                        return Err("Wrong coverage-Y sign control not detected".into());
                    }
                    controls += 1;
                }
                for binding in [1, 3] {
                    let mut corrupt = data.clone();
                    corrupt[binding]
                        [(rect.offset_x * 8) as usize..(rect.offset_x * 8 + 2) as usize]
                        .copy_from_slice(&0x7e01u16.to_le_bytes());
                    if validate(
                        &corrupt,
                        &targets,
                        rect,
                        current,
                        -1.0,
                        coverage_index,
                        -1.0,
                    )
                    .is_ok()
                    {
                        return Err("NaN material/UV corruption control not detected".into());
                    }
                    controls += 1;
                }
            }
        }
        poison(&queue, &targets);
        let omitted = readback(
            &device,
            &queue,
            device.create_command_encoder(&Default::default()),
            &targets,
        )?;
        if validate(&omitted, &targets, rect, &spheres, -1.0, 0, -1.0).is_ok() {
            return Err("Missing-trace control was not detected".into());
        }
        controls += 1;
    }
    if hit_count == 0 {
        return Err("No geometric witnesses".into());
    }
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.to_string().into());
    }
    println!("PASS {pixels} pixels/{hit_count} geometric hits; metric depth, normals, materials, IDs; mono/offset views, partial groups, translated/reused frames and {controls} negative controls; no shading/image/FPS claim");
    Ok(())
}
