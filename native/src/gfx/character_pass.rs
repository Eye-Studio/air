//! Shared browser character surface, composed into linear Pro MRTs before optics.
use wgpu::util::DeviceExt;

pub struct CharacterPass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    streams: [wgpu::Buffer; 4],
    indices: wgpu::Buffer,
    index_count: u32,
    vertex_count: usize,
    material_sampler: wgpu::Sampler,
    scene_sampler: wgpu::Sampler,
}

impl CharacterPass {
    pub async fn new(
        device: &wgpu::Device,
        mesh: &crate::character::Character,
    ) -> Result<Self, String> {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shared-character"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!(concat!(env!("OUT_DIR"), "/air-shaders/character.wgsl")).into(),
            ),
        });
        let mut entries = vec![wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: std::num::NonZeroU64::new(512),
            },
            count: None,
        }];
        for binding in 1..=8 {
            entries.push(wgpu::BindGroupLayoutEntry {
                binding,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: if binding == 1 || binding == 7 {
                    wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)
                } else {
                    wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    }
                },
                count: None,
            });
        }
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("shared-character-layout"),
            entries: &entries,
        });
        let attrs = [
            wgpu::vertex_attr_array![0 => Float32x3],
            wgpu::vertex_attr_array![1 => Float32x3],
            wgpu::vertex_attr_array![2 => Float32x2],
            wgpu::vertex_attr_array![3 => Float32x3],
        ];
        let buffers: Vec<_> = attrs
            .iter()
            .enumerate()
            .map(|(i, a)| wgpu::VertexBufferLayout {
                array_stride: if i == 2 { 8 } else { 12 },
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: a,
            })
            .collect();
        let targets: Vec<_> = [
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
        })
        .into();
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("shared-character-pro"),
            layout: Some(
                &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("shared-character-pro-layout"),
                    bind_group_layouts: &[&layout],
                    push_constant_ranges: &[],
                }),
            ),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vsMain"),
                buffers: &buffers,
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fsPro"),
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
            return Err(error.to_string());
        }
        let streams = [&mesh.positions, &mesh.normals, &mesh.uvs, &mesh.positions].map(|v| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("character-vertex-stream"),
                contents: bytemuck::cast_slice(v),
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            })
        });
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-indices"),
            contents: bytemuck::cast_slice(&mesh.indices),
            usage: wgpu::BufferUsages::INDEX,
        });
        let material_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("character-material-sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let scene_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("character-scene-sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Ok(Self {
            pipeline,
            layout,
            streams,
            indices,
            index_count: mesh.indices.len() as u32,
            vertex_count: mesh.positions.len() / 3,
            material_sampler,
            scene_sampler,
        })
    }

    pub fn upload_pose(
        &self,
        queue: &wgpu::Queue,
        positions: &[[f32; 3]],
        normals: &[[f32; 3]],
        previous: &[[f32; 3]],
    ) -> Result<(), String> {
        if [positions, normals, previous]
            .iter()
            .any(|v| v.len() != self.vertex_count || v.iter().flatten().any(|x| !x.is_finite()))
        {
            return Err("Character vertex streams must be finite and match the owned mesh".into());
        }
        for (index, values) in [(0, positions), (1, normals), (3, previous)] {
            queue.write_buffer(&self.streams[index], 0, bytemuck::cast_slice(values));
        }
        Ok(())
    }

    /// scene_color and logarithmic focus are immutable snapshots, never MRT outputs.
    /// Uniforms are owned per capture: multiple views cannot overwrite one another.
    pub fn bind_frame(
        &self,
        device: &wgpu::Device,
        uniforms: &[f32; 128],
        materials: [&wgpu::TextureView; 4],
        scene_color: &wgpu::TextureView,
        focus: &wgpu::TextureView,
    ) -> Result<wgpu::BindGroup, String> {
        if !uniforms.iter().all(|v| v.is_finite()) {
            return Err("Nonfinite character uniforms".into());
        }
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-view-capture"),
            contents: bytemuck::cast_slice(uniforms),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let mut entries = vec![
            wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::Sampler(&self.material_sampler),
            },
        ];
        for (i, view) in materials.into_iter().enumerate() {
            entries.push(wgpu::BindGroupEntry {
                binding: i as u32 + 2,
                resource: wgpu::BindingResource::TextureView(view),
            });
        }
        entries.extend([
            wgpu::BindGroupEntry {
                binding: 6,
                resource: wgpu::BindingResource::TextureView(scene_color),
            },
            wgpu::BindGroupEntry {
                binding: 7,
                resource: wgpu::BindingResource::Sampler(&self.scene_sampler),
            },
            wgpu::BindGroupEntry {
                binding: 8,
                resource: wgpu::BindingResource::TextureView(focus),
            },
        ]);
        Ok(device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("character-view"),
            layout: &self.layout,
            entries: &entries,
        }))
    }

    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, frame: &'a wgpu::BindGroup) {
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, frame, &[]);
        for (i, buffer) in self.streams.iter().enumerate() {
            pass.set_vertex_buffer(i as u32, buffer.slice(..));
        }
        pass.set_index_buffer(self.indices.slice(..), wgpu::IndexFormat::Uint32);
        pass.draw_indexed(0..self.index_count, 0, 0..1);
    }
}

#[cfg(test)]
#[path = "character_pass_gpu_tests.rs"]
mod gpu_tests;
