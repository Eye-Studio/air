use crate::constants::{
    post_abi, scene_abi, FOCUS_FORMAT, MAX_SPHERES, SCENE_FORMAT, UNIFORM_BUFFER_SIZE,
};
use crate::gfx::scene_buffers::{SceneBuffers, TERRAIN_HEADER_BYTES, WATER_SURFACE_HEADER_BYTES};
use crate::gfx::textures::SceneTextures;

pub struct RayPipeline {
    pub pipeline: wgpu::RenderPipeline,
    pub bind_group_layout: wgpu::BindGroupLayout,
}

pub struct PostPipelines {
    pub post_pipeline: wgpu::ComputePipeline,
    pub post_bind_group_layout: wgpu::BindGroupLayout,
    pub tile_bind_group_layout: wgpu::BindGroupLayout,
    pub tile_max_pipeline: wgpu::ComputePipeline,
    pub tile_neighbor_pipeline: wgpu::ComputePipeline,
    pub blit_pipeline: wgpu::RenderPipeline,
    pub upscale_pipeline: wgpu::RenderPipeline,
    pub blit_bind_group_layout: wgpu::BindGroupLayout,
    pub blit_sampler: wgpu::Sampler,
}

pub fn create_ray_bind_group_layout(device: &wgpu::Device) -> wgpu::BindGroupLayout {
    create_scene_bind_group_layout(device, wgpu::ShaderStages::FRAGMENT)
}

pub fn create_scene_bind_group_layout(
    device: &wgpu::Device,
    visibility: wgpu::ShaderStages,
) -> wgpu::BindGroupLayout {
    create_scene_bind_group_layout_with_relief(device, visibility, false)
}

pub fn create_scene_bind_group_layout_with_relief(
    device: &wgpu::Device,
    visibility: wgpu::ShaderStages,
    global_relief: bool,
) -> wgpu::BindGroupLayout {
    let mut entries = vec![
        uniform_binding_min(0, visibility, UNIFORM_BUFFER_SIZE as u64),
        storage_binding_min(
            1,
            visibility,
            (MAX_SPHERES * scene_abi::sphere::STRIDE_BYTES) as u64,
        ),
        sampler_binding(2, visibility),
        texture_binding(3, visibility),
        texture_binding(4, visibility),
        terrain_imagery_binding(5, visibility),
        storage_binding_min(6, visibility, scene_abi::box_prim::STRIDE_BYTES as u64),
        storage_binding(7, visibility),
        texture_binding(8, visibility),
        texture_binding(9, visibility),
        texture_binding(10, visibility),
        texture_binding(11, visibility),
        storage_binding_min(
            12,
            visibility,
            scene_abi::line_light_prim::STRIDE_BYTES as u64,
        ),
        texture_binding(13, visibility),
        texture_binding(14, visibility),
        texture_binding(15, visibility),
        storage_binding_min(16, visibility, TERRAIN_HEADER_BYTES),
        storage_binding_min(17, visibility, WATER_SURFACE_HEADER_BYTES),
    ];
    if global_relief {
        entries.push(storage_binding_min(
            18,
            visibility,
            (crate::world::relief_packet::BASE_HEADER_FLOATS * 4) as u64,
        ));
    }
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("ray-bind-group-layout"),
        entries: &entries,
    })
}

pub fn create_ray_render_pipeline(
    device: &wgpu::Device,
    bind_group_layout: &wgpu::BindGroupLayout,
) -> wgpu::RenderPipeline {
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("ray-shader"),
        source: wgpu::ShaderSource::Wgsl(include_str!(concat!(env!("OUT_DIR"), "/air-shaders/ray.wgsl")).into()),
    });

    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("ray-pipeline-layout"),
        bind_group_layouts: &[bind_group_layout],
        push_constant_ranges: &[],
    });

    let blend = Some(wgpu::BlendState::ALPHA_BLENDING);
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("ray-pipeline"),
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
            targets: &[
                Some(wgpu::ColorTargetState {
                    format: SCENE_FORMAT,
                    blend,
                    write_mask: wgpu::ColorWrites::ALL,
                }),
                Some(wgpu::ColorTargetState {
                    format: FOCUS_FORMAT,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                }),
            ],
            compilation_options: Default::default(),
        }),
        primitive: wgpu::PrimitiveState::default(),
        depth_stencil: None,
        multisample: wgpu::MultisampleState::default(),
        multiview: None,
        cache: None,
    })
}

pub fn create_ray_pipeline(
    device: &wgpu::Device,
    scene_buffers: &SceneBuffers,
    scene_textures: &SceneTextures,
) -> RayPipeline {
    let bind_group_layout = create_ray_bind_group_layout(device);
    let pipeline = create_ray_render_pipeline(device, &bind_group_layout);
    let _ = (scene_buffers, scene_textures);
    RayPipeline {
        pipeline,
        bind_group_layout,
    }
}

pub fn create_scene_bind_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    uniform_buffer: &wgpu::Buffer,
    scene_buffers: &SceneBuffers,
    scene_textures: &SceneTextures,
) -> wgpu::BindGroup {
    create_scene_bind_group_with_relief(
        device,
        layout,
        uniform_buffer,
        scene_buffers,
        scene_textures,
        None,
    )
}

pub fn create_scene_bind_group_with_relief(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    uniform_buffer: &wgpu::Buffer,
    scene_buffers: &SceneBuffers,
    scene_textures: &SceneTextures,
    relief_buffer: Option<&wgpu::Buffer>,
) -> wgpu::BindGroup {
    let mut entries = vec![
        wgpu::BindGroupEntry {
            binding: 0,
            resource: uniform_buffer.as_entire_binding(),
        },
        wgpu::BindGroupEntry {
            binding: 1,
            resource: scene_buffers.sphere_buffer.as_entire_binding(),
        },
        wgpu::BindGroupEntry {
            binding: 2,
            resource: wgpu::BindingResource::Sampler(&scene_textures.sampler),
        },
        wgpu::BindGroupEntry {
            binding: 3,
            resource: wgpu::BindingResource::TextureView(&scene_textures.ground_view),
        },
        wgpu::BindGroupEntry {
            binding: 4,
            resource: wgpu::BindingResource::TextureView(&scene_textures.night_view),
        },
        wgpu::BindGroupEntry {
            binding: 5,
            resource: wgpu::BindingResource::TextureView(&scene_textures.terrain_view),
        },
        wgpu::BindGroupEntry {
            binding: 6,
            resource: scene_buffers.box_buffer.as_entire_binding(),
        },
        wgpu::BindGroupEntry {
            binding: 7,
            resource: scene_buffers.character_buffer.as_entire_binding(),
        },
        wgpu::BindGroupEntry {
            binding: 8,
            resource: wgpu::BindingResource::TextureView(&scene_textures.character_color_view),
        },
        wgpu::BindGroupEntry {
            binding: 9,
            resource: wgpu::BindingResource::TextureView(&scene_textures.character_normal_view),
        },
        wgpu::BindGroupEntry {
            binding: 10,
            resource: wgpu::BindingResource::TextureView(&scene_textures.character_metallic_view),
        },
        wgpu::BindGroupEntry {
            binding: 11,
            resource: wgpu::BindingResource::TextureView(&scene_textures.character_roughness_view),
        },
        wgpu::BindGroupEntry {
            binding: 12,
            resource: scene_buffers.line_light_buffer.as_entire_binding(),
        },
        wgpu::BindGroupEntry {
            binding: 13,
            resource: wgpu::BindingResource::TextureView(&scene_textures.lab_floor_view),
        },
        wgpu::BindGroupEntry {
            binding: 14,
            resource: wgpu::BindingResource::TextureView(&scene_textures.lab_wall_view),
        },
        wgpu::BindGroupEntry {
            binding: 15,
            resource: wgpu::BindingResource::TextureView(&scene_textures.lab_ceiling_view),
        },
        wgpu::BindGroupEntry {
            binding: 16,
            resource: scene_buffers.terrain_buffer.as_entire_binding(),
        },
        wgpu::BindGroupEntry {
            binding: 17,
            resource: scene_buffers.water_buffer().as_entire_binding(),
        },
    ];
    if let Some(buffer) = relief_buffer {
        entries.push(wgpu::BindGroupEntry {
            binding: 18,
            resource: buffer.as_entire_binding(),
        });
    }
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("scene-bind-group"),
        layout,
        entries: &entries,
    })
}

pub fn create_post_pipelines(
    device: &wgpu::Device,
    canvas_format: wgpu::TextureFormat,
) -> PostPipelines {
    let post_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("post-shader"),
        source: wgpu::ShaderSource::Wgsl(include_str!(concat!(env!("OUT_DIR"), "/air-shaders/post.wgsl")).into()),
    });
    let tile_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("post-tiles-shader"),
        source: wgpu::ShaderSource::Wgsl(
            include_str!(concat!(env!("OUT_DIR"), "/air-shaders/post-tiles.wgsl")).into(),
        ),
    });
    let blit_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("blit-shader"),
        source: wgpu::ShaderSource::Wgsl(include_str!(concat!(env!("OUT_DIR"), "/air-shaders/blit.wgsl")).into()),
    });
    let upscale_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("shared-upscale"),
        source: wgpu::ShaderSource::Wgsl(
            include_str!(concat!(env!("OUT_DIR"), "/air-shaders/blit-upscale.wgsl")).into(),
        ),
    });

    let post_bind_group_layout =
        device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("post-bind-group-layout"),
            entries: &[
                texture_binding(0, wgpu::ShaderStages::COMPUTE),
                storage_texture_binding(1, wgpu::ShaderStages::COMPUTE, SCENE_FORMAT),
                uniform_binding_min(2, wgpu::ShaderStages::COMPUTE, post_abi::SIZE_BYTES as u64),
                texture_binding(3, wgpu::ShaderStages::COMPUTE),
                texture_binding(4, wgpu::ShaderStages::COMPUTE),
                texture_binding(5, wgpu::ShaderStages::COMPUTE),
                texture_binding(6, wgpu::ShaderStages::COMPUTE),
                texture_binding(7, wgpu::ShaderStages::COMPUTE),
            ],
        });

    let post_pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("post-pipeline"),
        layout: Some(
            &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("post-pipeline-layout"),
                bind_group_layouts: &[&post_bind_group_layout],
                push_constant_ranges: &[],
            }),
        ),
        module: &post_shader,
        entry_point: Some("postMain"),
        compilation_options: Default::default(),
        cache: None,
    });

    let tile_bind_group_layout =
        device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("post-tile-bind-group-layout"),
            entries: &[
                texture_binding(0, wgpu::ShaderStages::COMPUTE),
                storage_texture_binding(
                    1,
                    wgpu::ShaderStages::COMPUTE,
                    wgpu::TextureFormat::Rgba16Float,
                ),
                uniform_binding_min(2, wgpu::ShaderStages::COMPUTE, post_abi::SIZE_BYTES as u64),
                texture_binding(3, wgpu::ShaderStages::COMPUTE),
                storage_texture_binding(
                    4,
                    wgpu::ShaderStages::COMPUTE,
                    wgpu::TextureFormat::Rgba16Float,
                ),
            ],
        });

    let tile_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("post-tile-pipeline-layout"),
        bind_group_layouts: &[&tile_bind_group_layout],
        push_constant_ranges: &[],
    });

    let tile_max_pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("post-tile-max-pipeline"),
        layout: Some(&tile_pipeline_layout),
        module: &tile_shader,
        entry_point: Some("tileMaxMain"),
        compilation_options: Default::default(),
        cache: None,
    });

    let tile_neighbor_pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("post-tile-neighbor-pipeline"),
        layout: Some(&tile_pipeline_layout),
        module: &tile_shader,
        entry_point: Some("tileNeighborMaxMain"),
        compilation_options: Default::default(),
        cache: None,
    });

    let blit_bind_group_layout =
        device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("blit-bind-group-layout"),
            entries: &[
                sampler_binding(0, wgpu::ShaderStages::FRAGMENT),
                texture_binding(1, wgpu::ShaderStages::FRAGMENT),
                uniform_binding_min(2, wgpu::ShaderStages::FRAGMENT, 32),
            ],
        });

    let constants = std::collections::HashMap::from([(
        "TARGET_IS_SRGB".into(),
        if canvas_format.is_srgb() { 1.0 } else { 0.0 },
    )]);
    let mut blit_descriptor = wgpu::RenderPipelineDescriptor {
        label: Some("blit-pipeline"),
        layout: Some(
            &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("blit-pipeline-layout"),
                bind_group_layouts: &[&blit_bind_group_layout],
                push_constant_ranges: &[],
            }),
        ),
        vertex: wgpu::VertexState {
            module: &blit_shader,
            entry_point: Some("vsMain"),
            buffers: &[],
            compilation_options: Default::default(),
        },
        fragment: Some(wgpu::FragmentState {
            module: &blit_shader,
            entry_point: Some("fsMain"),
            targets: &[Some(wgpu::ColorTargetState {
                format: canvas_format,
                blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            })],
            compilation_options: wgpu::PipelineCompilationOptions {
                constants: &constants,
                ..Default::default()
            },
        }),
        primitive: wgpu::PrimitiveState::default(),
        depth_stencil: None,
        multisample: wgpu::MultisampleState::default(),
        multiview: None,
        cache: None,
    };
    let blit_pipeline = device.create_render_pipeline(&blit_descriptor);
    blit_descriptor.fragment.as_mut().unwrap().module = &upscale_shader;
    let upscale_pipeline = device.create_render_pipeline(&blit_descriptor);

    let blit_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
        label: Some("blit-sampler"),
        mag_filter: wgpu::FilterMode::Linear,
        min_filter: wgpu::FilterMode::Linear,
        ..Default::default()
    });

    PostPipelines {
        post_pipeline,
        post_bind_group_layout,
        tile_bind_group_layout,
        tile_max_pipeline,
        tile_neighbor_pipeline,
        blit_pipeline,
        upscale_pipeline,
        blit_bind_group_layout,
        blit_sampler,
    }
}

#[allow(dead_code)]
fn uniform_binding(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    uniform_binding_min(binding, visibility, 0)
}

fn uniform_binding_min(
    binding: u32,
    visibility: wgpu::ShaderStages,
    min_bytes: u64,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: std::num::NonZeroU64::new(min_bytes),
        },
        count: None,
    }
}

fn storage_binding(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    storage_binding_min(binding, visibility, 0)
}

fn storage_binding_min(
    binding: u32,
    visibility: wgpu::ShaderStages,
    min_bytes: u64,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only: true },
            has_dynamic_offset: false,
            min_binding_size: std::num::NonZeroU64::new(min_bytes),
        },
        count: None,
    }
}

fn sampler_binding(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
        count: None,
    }
}

fn texture_binding(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn terrain_imagery_binding(
    binding: u32,
    visibility: wgpu::ShaderStages,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2Array,
            multisampled: false,
        },
        count: None,
    }
}

fn storage_texture_binding(
    binding: u32,
    visibility: wgpu::ShaderStages,
    format: wgpu::TextureFormat,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::StorageTexture {
            access: wgpu::StorageTextureAccess::WriteOnly,
            format,
            view_dimension: wgpu::TextureViewDimension::D2,
        },
        count: None,
    }
}
