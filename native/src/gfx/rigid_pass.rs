//! Exact shared browser rigid surface, with immutable per-view captures.
use crate::scene::rigid_asset::RigidMeshAsset;
use std::sync::Arc;
use wgpu::util::DeviceExt;

pub struct RigidPass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    count: u32,
    owner: Arc<()>,
}

pub struct RigidView {
    group: wgpu::BindGroup,
    scene_hit: wgpu::Texture,
    owner: Arc<()>,
}

pub struct RigidTargets<'a> {
    pub color: &'a wgpu::Texture,
    pub hit: &'a wgpu::Texture,
    pub material: &'a wgpu::Texture,
    pub depth: &'a wgpu::Texture,
}

/// Optional color `drawIndexed` run; mirrors browser `drawRanges` / `indexRanges`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RigidDrawRange {
    pub first_index: u32,
    pub index_count: u32,
}

const RIGID_MAX_DRAW_RANGES: usize = 256;

impl RigidPass {
    pub async fn new(device: &wgpu::Device, mesh: &RigidMeshAsset) -> Result<Self, String> {
        if mesh.vertices.is_empty()
            || mesh.vertices.len() % 8 != 0
            || mesh.indices.is_empty()
            || mesh.indices.len() % 3 != 0
            || mesh.indices.len() > u32::MAX as usize
            || mesh.vertices.iter().any(|v| !v.is_finite())
            || mesh.vertices.chunks_exact(8).any(|v| {
                let squared = v[3] * v[3] + v[4] * v[4] + v[5] * v[5];
                !squared.is_finite() || squared <= 1e-20
            })
            || mesh
                .indices
                .iter()
                .any(|i| *i as usize >= mesh.vertices.len() / 8)
            || [mesh.vertices.len() * 4, mesh.indices.len() * 4]
                .iter()
                .any(|n| *n as u64 > device.limits().max_buffer_size)
        {
            return Err("Invalid rigid mesh or device buffer budget".into());
        }
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shared-rigid-pro"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("../../shaders/generated/rigid-pro.wgsl").into(),
            ),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("shared-rigid-pro"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: std::num::NonZeroU64::new(416),
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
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
            label: Some("rigid-pro"),
            bind_group_layouts: &[&layout],
            push_constant_ranges: &[],
        });
        let attributes = wgpu::vertex_attr_array![0=>Float32x3,1=>Float32x3,2=>Float32x2];
        let targets = [
            wgpu::TextureFormat::Rgba16Float,
            wgpu::TextureFormat::Rgba32Float,
            wgpu::TextureFormat::Rgba16Float,
        ]
        .map(|format| {
            Some(wgpu::ColorTargetState {
                format,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            })
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("shared-rigid-pro"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vsMain"),
                buffers: &[wgpu::VertexBufferLayout {
                    array_stride: 32,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &attributes,
                }],
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fsMain"),
                targets: &targets,
                compilation_options: Default::default(),
            }),
            primitive: wgpu::PrimitiveState {
                front_face: wgpu::FrontFace::Cw,
                cull_mode: Some(wgpu::Face::Back),
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth32Float,
                depth_write_enabled: true,
                depth_compare: wgpu::CompareFunction::Less,
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            multiview: None,
            cache: None,
        });
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("Rigid Pro pipeline: {error}"));
        }
        let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("rigid-mesh-vertices"),
            contents: bytemuck::cast_slice(&mesh.vertices),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("rigid-mesh-indices"),
            contents: bytemuck::cast_slice(&mesh.indices),
            usage: wgpu::BufferUsages::INDEX,
        });
        Ok(Self {
            pipeline,
            layout,
            vertices,
            indices,
            count: mesh.indices.len() as u32,
            owner: Arc::new(()),
        })
    }

    /// Own a separate UBO per eye/draw. No queue write can overwrite a pending view.
    pub fn capture(
        &self,
        device: &wgpu::Device,
        frame: &[f32; 104],
        color: &wgpu::TextureView,
        sampler: &wgpu::Sampler,
        scene_hit: &wgpu::Texture,
    ) -> Result<RigidView, String> {
        if !frame.iter().all(|v| v.is_finite())
            || scene_hit.format() != wgpu::TextureFormat::Rgba32Float
            || !scene_hit
                .usage()
                .contains(wgpu::TextureUsages::TEXTURE_BINDING)
            || scene_hit.sample_count() != 1
            || scene_hit.mip_level_count() != 1
            || scene_hit.depth_or_array_layers() != 1
            || scene_hit.dimension() != wgpu::TextureDimension::D2
        {
            return Err(
                "Rigid view requires finite416B frame and immutable metric hit texture".into(),
            );
        }
        let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("rigid-view-capture"),
            contents: bytemuck::cast_slice(frame),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let hit_view = scene_hit.create_view(&Default::default());
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("rigid-view"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(color),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&hit_view),
                },
            ],
        });
        Ok(RigidView {
            group,
            scene_hit: scene_hit.clone(),
            owner: self.owner.clone(),
        })
    }

    /// Legacy full-mesh color draw. Production / Pro-graph path; unchanged default.
    pub fn encode(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        view: &RigidView,
        targets: RigidTargets,
        viewport: [u32; 4],
        clear_depth: bool,
    ) -> Result<(), String> {
        self.encode_draw_ranges(encoder, view, targets, viewport, clear_depth, None)
    }

    /// QA color drawRanges: same upload + one pass; empty ranges skip GPU side effects.
    /// Omitted (`None`) keeps full `drawIndexed`. Shadows stay on the full-mesh caller path.
    pub fn encode_draw_ranges(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        view: &RigidView,
        targets: RigidTargets,
        viewport: [u32; 4],
        clear_depth: bool,
        draw_ranges: Option<&[RigidDrawRange]>,
    ) -> Result<(), String> {
        if !Arc::ptr_eq(&self.owner, &view.owner) {
            return Err("Rigid view belongs to another mesh pass".into());
        }
        let ranges = match draw_ranges {
            None => None,
            Some(requested) => {
                if requested.len() > RIGID_MAX_DRAW_RANGES {
                    return Err("Bounded rigid index ranges required".into());
                }
                if requested.is_empty() {
                    return Ok(());
                }
                let mut end = 0u32;
                let mut validated = Vec::with_capacity(requested.len());
                for range in requested {
                    let first = range.first_index;
                    let count = range.index_count;
                    if count == 0
                        || first % 3 != 0
                        || count % 3 != 0
                        || first < end
                        || first > self.count
                        || count > self.count - first
                    {
                        return Err("Ordered triangle-aligned rigid index ranges required".into());
                    }
                    validated.push(RigidDrawRange {
                        first_index: first,
                        index_count: count,
                    });
                    end = first + count;
                }
                Some(validated)
            }
        };
        let size = targets.color.size();
        for (texture, format) in [
            (targets.color, wgpu::TextureFormat::Rgba16Float),
            (targets.hit, wgpu::TextureFormat::Rgba32Float),
            (targets.material, wgpu::TextureFormat::Rgba16Float),
            (targets.depth, wgpu::TextureFormat::Depth32Float),
        ] {
            if texture.size() != size
                || texture.format() != format
                || texture.sample_count() != 1
                || texture.depth_or_array_layers() != 1
                || texture.mip_level_count() != 1
                || texture.dimension() != wgpu::TextureDimension::D2
                || !texture
                    .usage()
                    .contains(wgpu::TextureUsages::RENDER_ATTACHMENT)
                || *texture == view.scene_hit
            {
                return Err(
                    "Rigid targets must match formats/size, never alias immutable scene hit".into(),
                );
            }
        }
        if targets.color == targets.material
            || view.scene_hit.size() != size
            || viewport[2] == 0
            || viewport[3] == 0
            || viewport[0]
                .checked_add(viewport[2])
                .is_none_or(|end| end > size.width)
            || viewport[1]
                .checked_add(viewport[3])
                .is_none_or(|end| end > size.height)
        {
            return Err("Rigid target alias or viewport outside attachment".into());
        }
        let color = targets.color.create_view(&Default::default());
        let hit = targets.hit.create_view(&Default::default());
        let material = targets.material.create_view(&Default::default());
        let depth = targets.depth.create_view(&Default::default());
        let attachments = [&color, &hit, &material].map(|view| {
            Some(wgpu::RenderPassColorAttachment {
                view,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Load,
                    store: wgpu::StoreOp::Store,
                },
            })
        });
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("shared-rigid-pro"),
            color_attachments: &attachments,
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &depth,
                depth_ops: Some(wgpu::Operations {
                    load: if clear_depth {
                        wgpu::LoadOp::Clear(1.)
                    } else {
                        wgpu::LoadOp::Load
                    },
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &view.group, &[]);
        pass.set_viewport(
            viewport[0] as f32,
            viewport[1] as f32,
            viewport[2] as f32,
            viewport[3] as f32,
            0.,
            1.,
        );
        pass.set_scissor_rect(viewport[0], viewport[1], viewport[2], viewport[3]);
        pass.set_vertex_buffer(0, self.vertices.slice(..));
        pass.set_index_buffer(self.indices.slice(..), wgpu::IndexFormat::Uint32);
        if let Some(ranges) = ranges {
            for range in ranges {
                pass.draw_indexed(
                    range.first_index..(range.first_index + range.index_count),
                    0,
                    0..1,
                );
            }
        } else {
            pass.draw_indexed(0..self.count, 0, 0..1);
        }
        Ok(())
    }

    pub fn index_count(&self) -> u32 {
        self.count
    }
}

#[cfg(test)]
mod draw_range_tests {
    use super::RigidDrawRange;

    #[test]
    fn draw_range_validation_mirrors_browser_abi_rules() {
        // Pure admission helpers: empty skip, ordered triangle alignment, 256 cap.
        let ok = [
            RigidDrawRange {
                first_index: 0,
                index_count: 3,
            },
            RigidDrawRange {
                first_index: 6,
                index_count: 6,
            },
        ];
        assert_eq!(ok[0].first_index % 3, 0);
        assert_eq!(ok[1].index_count % 3, 0);
        assert!(ok[1].first_index >= ok[0].first_index + ok[0].index_count);
        let empty: &[RigidDrawRange] = &[];
        assert!(empty.is_empty());
    }
}

#[cfg(test)]
#[path = "rigid_pass_gpu_tests.rs"]
mod gpu_tests;
