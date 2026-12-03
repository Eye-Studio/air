//! Shared browser billboard shader, linear premultiplied HDR before optics.
use wgpu::util::DeviceExt;
#[cfg(test)]
#[path="rocket_plume_gpu_tests.rs"]
mod tests;

pub struct PlumeFrame {
    pub camera: [f32; 24],
    pub particles: Vec<[f32; 12]>,
}
pub struct PlumePass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
}
impl PlumePass {
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shared-rocket-plume"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!(concat!(env!("OUT_DIR"), "/air-shaders/rocket-plume.wgsl")).into(),
            ),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("rocket-plume"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: std::num::NonZeroU64::new(96),
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("rocket-plume"),
            bind_group_layouts: &[&layout],
            push_constant_ranges: &[],
        });
        let blend = wgpu::BlendComponent {
            src_factor: wgpu::BlendFactor::One,
            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
            operation: wgpu::BlendOperation::Add,
        };
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("rocket-plume"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("plumeVertex"),
                compilation_options: Default::default(),
                buffers: &[wgpu::VertexBufferLayout {
                    array_stride: 48,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![0=>Float32x4,1=>Float32x4,2=>Float32],
                }],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("plumeFragment"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: wgpu::TextureFormat::Rgba16Float,
                    blend: Some(wgpu::BlendState {
                        color: blend,
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::Zero,
                            dst_factor: wgpu::BlendFactor::One,
                            operation: wgpu::BlendOperation::Add,
                        },
                    }),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview: None,
            cache: None,
        });
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("Rocket plume pipeline: {error}"));
        }
        Ok(Self { pipeline, layout })
    }
    pub fn encode(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        frame: &PlumeFrame,
        color: &wgpu::Texture,
        hit: &wgpu::Texture,
        rect: [u32; 4],
    ) -> Result<(), String> {
        validate_frame(frame)?;
        let size = color.size();
        if color == hit
            || color.format() != wgpu::TextureFormat::Rgba16Float
            || hit.format() != wgpu::TextureFormat::Rgba32Float
            || size != hit.size()
            || color.sample_count() != 1
            || hit.sample_count() != 1
            || size.depth_or_array_layers != 1
            || !color
                .usage()
                .contains(wgpu::TextureUsages::RENDER_ATTACHMENT)
            || !hit.usage().contains(wgpu::TextureUsages::TEXTURE_BINDING)
            || rect[2] == 0
            || rect[3] == 0
            || rect[0].checked_add(rect[2]).is_none_or(|n| n > size.width)
            || rect[1].checked_add(rect[3]).is_none_or(|n| n > size.height)
        {
            return Err("Rocket plume targets/viewport".into());
        }
        if frame.particles.is_empty() {
            return Ok(());
        }
        // Immutable per-view captures cannot overwrite another pending eye/draw.
        let camera = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("plume-camera"),
            contents: bytemuck::cast_slice(&frame.camera),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let particles = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("plume-particles"),
            contents: bytemuck::cast_slice(&frame.particles),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let hit_view = hit.create_view(&Default::default());
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("plume-view"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: camera.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&hit_view),
                },
            ],
        });
        let color_view = color.create_view(&Default::default());
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("rocket-plume"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &color_view,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Load,
                    store: wgpu::StoreOp::Store,
                },
            })],
            ..Default::default()
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.set_vertex_buffer(0, particles.slice(..));
        pass.set_viewport(
            rect[0] as f32,
            rect[1] as f32,
            rect[2] as f32,
            rect[3] as f32,
            0.,
            1.,
        );
        pass.set_scissor_rect(rect[0], rect[1], rect[2], rect[3]);
        pass.draw(0..6, 0..frame.particles.len() as u32);
        Ok(())
    }
}
fn validate_frame(frame: &PlumeFrame) -> Result<(), String> {
    if frame.particles.len() > 512
        || frame
            .camera
            .iter()
            .any(|v| !v.is_finite() || v.abs() > 1e10)
    {
        return Err("Invalid plume camera/budget".into());
    }
    let dot = |a: usize, b: usize| {
        (0..3)
            .map(|i| frame.camera[a + i] * frame.camera[b + i])
            .sum::<f32>()
    };
    if (dot(16, 16) - 1.).abs() > 0.001
        || (dot(20, 20) - 1.).abs() > 0.001
        || dot(16, 20).abs() > 0.001
    {
        return Err("Invalid plume camera basis".into());
    }
    for p in &frame.particles {
        let max_color = if p[8] == 0. { 65504. } else { 1. };
        if p.iter().any(|v| !v.is_finite())
            || p[..3].iter().any(|v| v.abs() > 1e7)
            || p[3] <= 0.
            || p[3] > 1e5
            || p[4..7].iter().any(|v| *v < 0. || *v > max_color)
            || p[7] < 0.
            || p[7] > 1.
            || !(p[8] == 0. || p[8] == 1.)
        {
            return Err("Invalid plume particle".into());
        }
    }
    Ok(())
}
