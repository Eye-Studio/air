//! Exact shared browser mip generator; no per-backend filtering formulas.
#[cfg(test)]
#[path = "mipmap_gpu_tests.rs"]
mod gpu_tests;

pub fn mip_level_count(width: u32, height: u32) -> Result<u32, String> {
    if width == 0 || height == 0 {
        return Err("Mipmap dimensions must be nonzero".into());
    }
    Ok(u32::BITS - width.max(height).leading_zeros())
}

pub struct MipmapPass {
    format: wgpu::TextureFormat,
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
}

impl MipmapPass {
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        Self::new_with_format(device, wgpu::TextureFormat::Rgba8Unorm).await
    }
    pub async fn new_with_format(
        device: &wgpu::Device,
        format: wgpu::TextureFormat,
    ) -> Result<Self, String> {
        if !matches!(
            format,
            wgpu::TextureFormat::Rgba8Unorm | wgpu::TextureFormat::Rgba8UnormSrgb
        ) {
            return Err("Unsupported mipmap format".into());
        }
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shared-mipmap"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("../../shaders/generated/mipmap.wgsl").into(),
            ),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("shared-mipmap-layout"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("shared-mipmap"),
            layout: Some(
                &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("shared-mipmap-pipeline-layout"),
                    bind_group_layouts: &[&layout],
                    push_constant_ranges: &[],
                }),
            ),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                buffers: &[],
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: Default::default(),
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("shared-mipmap-sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Nearest,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("Shared mipmap pipeline: {error}"));
        }
        Ok(Self {
            format,
            pipeline,
            layout,
            sampler,
        })
    }

    pub fn encode(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        texture: &wgpu::Texture,
    ) -> Result<(), String> {
        if texture.depth_or_array_layers() != 1 {
            return Err("Mipmap encode requires a single array layer; use encode_layer".into());
        }
        self.encode_layer(device, encoder, texture, 0)
    }

    pub fn encode_layer(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        texture: &wgpu::Texture,
        layer: u32,
    ) -> Result<(), String> {
        let levels = mip_level_count(texture.width(), texture.height())?;
        if texture.dimension() != wgpu::TextureDimension::D2
            || layer >= texture.depth_or_array_layers()
            || texture.sample_count() != 1
            || texture.format() != self.format
            || texture.mip_level_count() != levels
            || !texture.usage().contains(
                wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
            )
        {
            return Err("Mipmap layer texture format/shape/usage/full-chain mismatch".into());
        }
        for level in 1..levels {
            let view = |mip| {
                texture.create_view(&wgpu::TextureViewDescriptor {
                    dimension: Some(wgpu::TextureViewDimension::D2),
                    base_mip_level: mip,
                    mip_level_count: Some(1),
                    base_array_layer: layer,
                    array_layer_count: Some(1),
                    ..Default::default()
                })
            };
            let src = view(level - 1);
            let dst = view(level);
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("shared-mipmap-level"),
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&src),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                ],
            });
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("shared-mipmap-layer-level"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &dst,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.0,
                            g: 0.0,
                            b: 0.0,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.set_viewport(
                0.0,
                0.0,
                (texture.width() >> level).max(1) as f32,
                (texture.height() >> level).max(1) as f32,
                0.0,
                1.0,
            );
            pass.draw(0..3, 0..1);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn full_mip_count_preserves_odd_and_one_dimensional_extents() {
        for (w, h, n) in [(1, 1, 1), (9, 5, 4), (1, 7, 3), (7, 1, 3), (4096, 2048, 13)] {
            assert_eq!(mip_level_count(w, h).unwrap(), n);
        }
        assert!(mip_level_count(0, 1).is_err());
        assert!(mip_level_count(1, 0).is_err());
    }
}
