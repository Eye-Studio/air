//! Headless GPU check of the production scene layout and disabled medium buffers.
//! Does not execute the full transport shader or establish water feature parity.
#![allow(dead_code)]
#[cfg(all(target_os = "windows", feature = "openxr-frame"))]
use air_native::presentation;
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
#[path = "../scene/mod.rs"]
mod scene;
#[path = "../gfx/scene_buffers.rs"]
pub mod scene_buffers;
#[path = "../settings.rs"]
mod settings;
#[path = "../platform/mod.rs"]
mod platform;
#[path = "../gfx/textures.rs"]
pub mod textures;
mod gfx {
    pub use crate::{scene_buffers, textures};
}
#[path = "../gfx/pipelines.rs"]
mod pipelines;

fn main() {
    let backend = std::env::args().nth(1).unwrap_or_else(|| "vulkan".into());
    assert!(
        matches!(backend.as_str(), "vulkan" | "dx12"),
        "backend must be vulkan or dx12"
    );
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: if backend == "dx12" {
            wgpu::Backends::DX12
        } else {
            wgpu::Backends::VULKAN
        },
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("GPU adapter");
    let info = adapter.get_info();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("native-medium-bindings-probe"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default(),
            memory_hints: wgpu::MemoryHints::MemoryUsage,
        },
        None,
    ))
    .expect("GPU device");
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let buffers = scene_buffers::SceneBuffers::new(&device);
    let textures = textures::SceneTextures::minimal(&device, &queue);
    let uniform = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("probe-uniform"),
        size: 1024,
        usage: wgpu::BufferUsages::UNIFORM,
        mapped_at_creation: false,
    });
    let layout = pipelines::create_ray_bind_group_layout(&device);
    let group = pipelines::create_scene_bind_group(&device, &layout, &uniform, &buffers, &textures);
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("disabled-medium-header-check"),
        source: wgpu::ShaderSource::Wgsl(
            r#"
@group(0) @binding(16) var<storage, read> terrainPatch: array<f32>;
@group(0) @binding(17) var<storage, read> waterSurface: array<f32>;
@vertex fn vsMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var positions = array<vec2f, 3>(vec2f(-1., -1.), vec2f(3., -1.), vec2f(-1., 3.));
  return vec4f(positions[i], 0., 1.);
}
@fragment fn fsMain() -> @location(0) vec4f {
  var terrainDisabled = arrayLength(&terrainPatch) >= 32u;
  var waterDisabled = arrayLength(&waterSurface) >= 32u;
  for (var i = 0u; i < 32u; i++) {
    terrainDisabled = terrainDisabled && terrainPatch[i] == 0.;
    waterDisabled = waterDisabled && waterSurface[i] == 0.;
  }
  return vec4f(select(1., 0., terrainDisabled), select(0., 1., terrainDisabled && waterDisabled), select(1., 0., waterDisabled), 1.);
}
"#
            .into(),
        ),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("production-scene-layout-probe"),
        bind_group_layouts: &[&layout],
        push_constant_ranges: &[],
    });
    let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("medium-bindings-render-probe"),
        layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: &shader,
            entry_point: Some("vsMain"),
            buffers: &[],
            compilation_options: Default::default(),
        },
        fragment: Some(wgpu::FragmentState {
            module: &shader,
            entry_point: Some("fsMain"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format: wgpu::TextureFormat::Rgba8Unorm,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        primitive: Default::default(),
        depth_stencil: None,
        multisample: Default::default(),
        multiview: None,
        cache: None,
    });
    let target = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("medium-bindings-pixel"),
        size: wgpu::Extent3d {
            width: 1,
            height: 1,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = target.create_view(&Default::default());
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("medium-bindings-readback"),
        size: 256,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    // Poison each last header word independently, then restore the same resources.
    for (index, (terrain_poison, water_poison, expected)) in [
        (0.0f32, 0.0f32, [0, 255, 0, 255]),
        (1.0, 0.0, [255, 0, 0, 255]),
        (0.0, 1.0, [0, 0, 255, 255]),
        (1.0, 1.0, [255, 0, 255, 255]),
        (0.0, 0.0, [0, 255, 0, 255]),
    ]
    .into_iter()
    .enumerate()
    {
        queue.write_buffer(
            &buffers.terrain_buffer,
            31 * 4,
            bytemuck::bytes_of(&terrain_poison),
        );
        queue.write_buffer(
            buffers.water_buffer(),
            31 * 4,
            bytemuck::bytes_of(&water_poison),
        );
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("production-bindings-check"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &target,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(256),
                    rows_per_image: Some(1),
                },
            },
            wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
        );
        queue.submit(Some(encoder.finish()));
        let (sender, receiver) = std::sync::mpsc::channel();
        readback
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                sender.send(result).unwrap();
            });
        device.poll(wgpu::Maintain::Wait);
        receiver.recv().unwrap().expect("GPU readback");
        let error = pollster::block_on(device.pop_error_scope());
        assert!(error.is_none(), "GPU validation: {error:?}");
        let mapped = readback.slice(..).get_mapped_range();
        assert_eq!(&mapped[..4], &expected, "header case {index}");
        drop(mapped);
        readback.unmap();
        if index < 4 {
            device.push_error_scope(wgpu::ErrorFilter::Validation);
        }
    }
    println!("PASS production native bindings16/17, 5 GPU cases: disabled, terrain poison red, water poison blue, both magenta, restored; {:?} {}", info.backend, info.name);
}
