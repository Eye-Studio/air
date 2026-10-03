//! Reusable surface-energy + kick encode helper for liquid-fluid-probe.
//! Owns scratch buffers/groups so encoded resources stay alive until GPU work finishes.
//! Shader sources are caller-supplied verbatim; no force/energy formula duplication here.

use wgpu::util::DeviceExt;

const ENERGY_UNIFORM_BYTES: u64 = 48;
const KICK_UNIFORM_BYTES: u64 = 16;
const STATUS_BYTES: u64 = 16;
const ENERGY_ENTRIES: [&str; 4] = [
    "clearSurfaceTension",
    "densitySurfaceTension",
    "forceSurfaceTension",
    "publishSurfaceTension",
];

pub struct Pipelines {
    energy_layout: wgpu::BindGroupLayout,
    kick_layout: wgpu::BindGroupLayout,
    energy: [wgpu::ComputePipeline; 4],
    kick: wgpu::ComputePipeline,
}

impl Pipelines {
    /// Compile energy (48B uniform + six storage, RO on 1/6) and kick (16B uniform) pipelines.
    /// Validates creation through a wgpu error scope before returning.
    pub fn new(device: &wgpu::Device, energy_source: &str, kick_source: &str) -> Self {
        device.push_error_scope(wgpu::ErrorFilter::Validation);

        let energy_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("surface energy ABI"),
            entries: &(0..7)
                .map(|binding| wgpu::BindGroupLayoutEntry {
                    binding,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: if binding == 0 {
                            wgpu::BufferBindingType::Uniform
                        } else {
                            wgpu::BufferBindingType::Storage {
                                read_only: binding == 1 || binding == 6,
                            }
                        },
                        has_dynamic_offset: false,
                        min_binding_size: wgpu::BufferSize::new(if binding == 0 {
                            ENERGY_UNIFORM_BYTES
                        } else {
                            16
                        }),
                    },
                    count: None,
                })
                .collect::<Vec<_>>(),
        });
        let kick_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("surface kick ABI"),
            entries: &[
                buffer_entry(0, wgpu::BufferBindingType::Uniform, KICK_UNIFORM_BYTES),
                buffer_entry(1, wgpu::BufferBindingType::Storage { read_only: true }, 16),
                buffer_entry(2, wgpu::BufferBindingType::Storage { read_only: true }, 16),
                buffer_entry(3, wgpu::BufferBindingType::Storage { read_only: false }, 16),
                buffer_entry(4, wgpu::BufferBindingType::Storage { read_only: false }, 16),
                buffer_entry(5, wgpu::BufferBindingType::Storage { read_only: false }, 16),
            ],
        });

        let energy_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("surface energy pipelines"),
            bind_group_layouts: &[&energy_layout],
            push_constant_ranges: &[],
        });
        let kick_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("surface kick pipeline"),
            bind_group_layouts: &[&kick_layout],
            push_constant_ranges: &[],
        });

        let energy_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("verbatim surface energy"),
            source: wgpu::ShaderSource::Wgsl(energy_source.into()),
        });
        let kick_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("verbatim surface kick"),
            source: wgpu::ShaderSource::Wgsl(kick_source.into()),
        });

        let energy = ENERGY_ENTRIES.map(|entry| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&energy_pl),
                module: &energy_module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        });
        let kick = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("kickSurfaceEnergy"),
            layout: Some(&kick_pl),
            module: &kick_module,
            entry_point: Some("kickSurfaceEnergy"),
            compilation_options: Default::default(),
            cache: None,
        });

        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            panic!("surface step pipelines: {error}");
        }

        Self {
            energy_layout,
            kick_layout,
            energy,
            kick,
        }
    }
}

pub struct Step {
    /// Kicked velocities; bind as motion input after encode.
    pub velocity: wgpu::Buffer,
    /// Energy four-word status for optional diagnostics.
    pub status: wgpu::Buffer,
    count: u32,
    // Uniforms and scratch referenced by groups stay owned through GPU completion.
    _owned: Vec<wgpu::Buffer>,
    energy_group: wgpu::BindGroup,
    kick_group: wgpu::BindGroup,
}

impl Step {
    /// Allocate bounded 1..=512 particle scratch and bind groups.
    /// `uniform_words` must be exactly 12 words with `words[0] == count`.
    pub fn new(
        device: &wgpu::Device,
        pipelines: &Pipelines,
        uniform_words: &[u32],
        dt: f32,
        count: u32,
        positions: &wgpu::Buffer,
        velocities: &wgpu::Buffer,
        frame_status: &wgpu::Buffer,
    ) -> Self {
        assert!((1..=512).contains(&count), "surface step count must be 1..=512");
        assert_eq!(uniform_words.len(), 12, "surface energy uniform is 48 bytes / 12 words");
        assert_eq!(
            uniform_words[0], count,
            "uniform control.count must match Step count"
        );

        let storage = wgpu::BufferUsages::STORAGE
            | wgpu::BufferUsages::COPY_SRC
            | wgpu::BufferUsages::COPY_DST;
        let particle_bytes = u64::from(count) * 16;
        let zeros = vec![0u8; particle_bytes as usize];

        let energy_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("surface energy parameters"),
            contents: bytemuck::cast_slice(uniform_words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let kick_words = [dt.to_bits(), count, 0u32, 0u32];
        let kick_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("surface kick parameters"),
            contents: bytemuck::cast_slice(&kick_words),
            usage: wgpu::BufferUsages::UNIFORM,
        });

        let zero_buffer = |label| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(label), contents: &zeros, usage: storage,
        });
        let contrib = zero_buffer("surface energy contrib");
        let candidate = zero_buffer("surface energy candidate");
        let published = zero_buffer("surface energy published");
        let frozen = zero_buffer("surface energy frozen");
        let status = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("surface energy status"),
            size: STATUS_BYTES,
            usage: storage,
            mapped_at_creation: false,
        });
        let velocity = zero_buffer("surface kicked velocity");

        let energy_buffers = [
            &energy_uniform,
            positions,
            &contrib,
            &candidate,
            &status,
            &published,
            &frozen,
        ];
        let energy_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("surface energy resources"),
            layout: &pipelines.energy_layout,
            entries: &energy_buffers
                .iter()
                .enumerate()
                .map(|(i, buffer)| wgpu::BindGroupEntry {
                    binding: i as u32,
                    resource: buffer.as_entire_binding(),
                })
                .collect::<Vec<_>>(),
        });

        let kick_buffers = [
            &kick_uniform,
            velocities,
            &published,
            &status,
            &velocity,
            frame_status,
        ];
        let kick_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("surface kick resources"),
            layout: &pipelines.kick_layout,
            entries: &kick_buffers
                .iter()
                .enumerate()
                .map(|(i, buffer)| wgpu::BindGroupEntry {
                    binding: i as u32,
                    resource: buffer.as_entire_binding(),
                })
                .collect::<Vec<_>>(),
        });

        Self {
            velocity,
            status,
            count,
            _owned: vec![energy_uniform, kick_uniform, contrib, candidate, published, frozen],
            energy_group,
            kick_group,
        }
    }

    /// Four host-separated energy phases, then kick. Separate passes order storage deps.
    pub fn encode(&self, encoder: &mut wgpu::CommandEncoder, pipelines: &Pipelines) {
        let counts = [1u32, self.count, self.count, self.count];
        for (i, pipeline) in pipelines.energy.iter().enumerate() {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("surface energy phase"),
                timestamp_writes: None,
            });
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &self.energy_group, &[]);
            pass.dispatch_workgroups(counts[i].div_ceil(64), 1, 1);
        }
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("surface kick phase"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&pipelines.kick);
            pass.set_bind_group(0, &self.kick_group, &[]);
            pass.dispatch_workgroups(self.count.div_ceil(64), 1, 1);
        }
    }
}

fn buffer_entry(
    binding: u32,
    ty: wgpu::BufferBindingType,
    min_bytes: u64,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty,
            has_dynamic_offset: false,
            min_binding_size: wgpu::BufferSize::new(min_bytes),
        },
        count: None,
    }
}
