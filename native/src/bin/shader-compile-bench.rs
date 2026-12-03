//! cargo run --release --bin shader-compile-bench -- [spirv|wgsl|dx12]

use std::time::Instant;

fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn")).init();
    let mode = std::env::args().nth(1).unwrap_or_else(|| "spirv".into());

    let backends = if mode == "dx12" {
        wgpu::Backends::DX12
    } else {
        wgpu::Backends::VULKAN
    };

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends,
        ..Default::default()
    });

    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("no adapter");
    let info = adapter.get_info();
    eprintln!("mode={mode} backend={:?} gpu={}", info.backend, info.name);

    let (device, _queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: None,
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default(),
            memory_hints: wgpu::MemoryHints::Performance,
        },
        None,
    ))
    .expect("device");

    let shader = if mode == "wgsl" {
        eprintln!("step=create_shader_module source=WGSL");
        let t = Instant::now();
        let s = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("ray-wgsl"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!(concat!(env!("OUT_DIR"), "/air-shaders/ray.wgsl")).into(),
            ),
        });
        eprintln!("step=create_shader_module done in {:.2}s", t.elapsed().as_secs_f64());
        s
    } else {
        eprintln!("step=create_shader_module source=SPIRV");
        let t = Instant::now();
        let s = device.create_shader_module(wgpu::include_spirv!(
            concat!(env!("OUT_DIR"), "/air-shaders/ray.spv")
        ));
        eprintln!("step=create_shader_module done in {:.2}s", t.elapsed().as_secs_f64());
        s
    };

    let bind_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: None,
        entries: &[
            uniform_binding(0),
            storage_binding(1),
            sampler_binding(2),
            texture_binding(3),
            texture_binding(4),
            texture_binding(5),
            storage_binding(6),
            storage_binding(7),
            texture_binding(8),
            texture_binding(9),
            texture_binding(10),
            texture_binding(11),
            storage_binding(12),
            texture_binding(13),
            texture_binding(14),
            texture_binding(15),
        ],
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None,
        bind_group_layouts: &[&bind_layout],
        push_constant_ranges: &[],
    });

    eprintln!("step=create_render_pipeline START");
    let t = Instant::now();
    let _ = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("bench"),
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
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                }),
                Some(wgpu::ColorTargetState {
                    format: wgpu::TextureFormat::Rgba16Float,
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
    });
    eprintln!(
        "step=create_render_pipeline DONE in {:.2}s — SUCCESS",
        t.elapsed().as_secs_f64()
    );
}

fn uniform_binding(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

fn storage_binding(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only: true },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

fn sampler_binding(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
        count: None,
    }
}

fn texture_binding(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}
