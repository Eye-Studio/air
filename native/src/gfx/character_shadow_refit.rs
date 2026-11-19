//! Native wgpu owner for the shared character shadow BVH refit compute kernel.
//! Opt-in proof path only: does not replace the CPU consumer in `NativeCharacter::prepare`.
use crate::character::bvh::GpuRefitPlan;
use wgpu::util::DeviceExt;

const UNIFORM_BYTES: u64 = 96;
const WORKGROUP: u32 = 128;
const ENTRIES: [&str; 4] = [
    "shadowRefitReset",
    "shadowRefitTransform",
    "shadowRefitLeaves",
    "shadowRefitReduce",
];

pub struct CharacterShadowRefitPass {
    pipelines: [wgpu::ComputePipeline; 4],
    bind_group_layout: wgpu::BindGroupLayout,
}

pub struct CharacterShadowRefitResult {
    pub output: Vec<f32>,
    pub status: u32,
}

impl CharacterShadowRefitPass {
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shared-character-shadow-refit"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("../../shaders/generated/character-shadow-refit.wgsl").into(),
            ),
        });
        let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("character-shadow-refit-shared"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: std::num::NonZeroU64::new(UNIFORM_BYTES),
                    },
                    count: None,
                },
                storage_entry(1, true),
                storage_entry(2, false),
                storage_entry(3, true),
                storage_entry(4, false),
                storage_entry(5, false),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("character-shadow-refit"),
            bind_group_layouts: &[&bind_group_layout],
            push_constant_ranges: &[],
        });
        let mut pipelines = Vec::with_capacity(4);
        for entry in ENTRIES {
            pipelines.push(device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            }));
        }
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("character shadow refit pipeline: {error}"));
        }
        Ok(Self {
            pipelines: pipelines.try_into().expect("four refit entries"),
            bind_group_layout,
        })
    }

    /// Dispatch shared reset/transform/leaf/reduce entries and read back packet + status.
    /// Fail-closed: callers must reject nonzero status before consuming `output`.
    pub fn execute(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        plan: &GpuRefitPlan,
        positions: &[[f32; 3]],
        uvs: &[f32],
        model: &[f32; 16],
    ) -> Result<CharacterShadowRefitResult, String> {
        validate_inputs(plan, positions, uvs, model)?;
        let pose = pack_pose(positions, uvs, plan.vertex_count as usize);
        let output_floats = plan.triangle_offset as usize + plan.tri_count as usize * 16;
        if plan.topology.len() != plan.node_count as usize * 8 {
            return Err("plan topology shape".into());
        }
        if output_floats != plan.topology.len() + plan.tri_count as usize * 16 {
            return Err("plan output addressing".into());
        }

        let shape = [
            plan.vertex_count,
            plan.tri_count,
            plan.node_count,
            0u32, // output base in floats
        ];
        let body_uniform = pack_uniform(model, shape, [0, 0, 0, 0]);
        let level_uniforms: Vec<_> = plan
            .levels
            .iter()
            .map(|&(offset, count)| pack_uniform(model, shape, [offset, count, 0, 0]))
            .collect();

        let pose_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-shadow-refit-pose"),
            contents: bytemuck::cast_slice(&pose),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        });
        let transformed = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("character-shadow-refit-transformed"),
            size: (plan.vertex_count as u64) * 16,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let metadata = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-shadow-refit-metadata"),
            contents: bytemuck::cast_slice(&plan.metadata),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        });
        // Seed topology once; triangle payload region starts zeroed.
        let mut seeded = vec![0.0f32; output_floats];
        seeded[..plan.topology.len()].copy_from_slice(&plan.topology);
        let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-shadow-refit-output"),
            contents: bytemuck::cast_slice(&seeded),
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_DST
                | wgpu::BufferUsages::COPY_SRC,
        });
        // Poison status before reset so a missing reset fails closed.
        let status = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-shadow-refit-status"),
            contents: bytemuck::bytes_of(&0xFFFF_FFFFu32),
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_DST
                | wgpu::BufferUsages::COPY_SRC,
        });
        let body_uniform_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-shadow-refit-body-uniform"),
            contents: &body_uniform,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let level_uniform_bufs: Vec<_> = level_uniforms
            .iter()
            .enumerate()
            .map(|(i, bytes)| {
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some(&format!("character-shadow-refit-level-uniform-{i}")),
                    contents: bytes,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                })
            })
            .collect();

        let body_group = bind_group(
            device,
            &self.bind_group_layout,
            &body_uniform_buf,
            &pose_buffer,
            &transformed,
            &metadata,
            &output,
            &status,
        );
        let level_groups: Vec<_> = level_uniform_bufs
            .iter()
            .map(|uniform| {
                bind_group(
                    device,
                    &self.bind_group_layout,
                    uniform,
                    &pose_buffer,
                    &transformed,
                    &metadata,
                    &output,
                    &status,
                )
            })
            .collect();

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("character-shadow-refit"),
        });
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("character-shadow-refit"),
                ..Default::default()
            });
            pass.set_pipeline(&self.pipelines[0]);
            pass.set_bind_group(0, &body_group, &[]);
            pass.dispatch_workgroups(1, 1, 1);

            pass.set_pipeline(&self.pipelines[1]);
            pass.set_bind_group(0, &body_group, &[]);
            pass.dispatch_workgroups(groups_for(plan.vertex_count)?, 1, 1);

            pass.set_pipeline(&self.pipelines[2]);
            pass.set_bind_group(0, &body_group, &[]);
            pass.dispatch_workgroups(groups_for(plan.tri_count)?, 1, 1);

            pass.set_pipeline(&self.pipelines[3]);
            for (i, &( _offset, count)) in plan.levels.iter().enumerate() {
                pass.set_bind_group(0, &level_groups[i], &[]);
                pass.dispatch_workgroups(groups_for(count)?, 1, 1);
            }
        }

        let output_bytes = (output_floats * 4) as u64;
        let output_readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("character-shadow-refit-output-readback"),
            size: output_bytes,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let status_readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("character-shadow-refit-status-readback"),
            size: 4,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        encoder.copy_buffer_to_buffer(&output, 0, &output_readback, 0, output_bytes);
        encoder.copy_buffer_to_buffer(&status, 0, &status_readback, 0, 4);
        queue.submit(Some(encoder.finish()));

        let status_value = read_u32(device, &status_readback);
        let output_values = read_f32s(device, &output_readback, output_floats);
        Ok(CharacterShadowRefitResult {
            output: output_values,
            status: status_value,
        })
    }
}

fn storage_entry(binding: u32, read_only: bool) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

fn bind_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    uniform: &wgpu::Buffer,
    pose: &wgpu::Buffer,
    transformed: &wgpu::Buffer,
    metadata: &wgpu::Buffer,
    output: &wgpu::Buffer,
    status: &wgpu::Buffer,
) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("character-shadow-refit"),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: pose.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: transformed.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 3,
                resource: metadata.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 4,
                resource: output.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 5,
                resource: status.as_entire_binding(),
            },
        ],
    })
}

fn pack_uniform(model: &[f32; 16], shape: [u32; 4], phase: [u32; 4]) -> [u8; UNIFORM_BYTES as usize] {
    let mut bytes = [0u8; UNIFORM_BYTES as usize];
    bytes[..64].copy_from_slice(bytemuck::cast_slice(model));
    bytes[64..80].copy_from_slice(bytemuck::cast_slice(&shape));
    bytes[80..96].copy_from_slice(bytemuck::cast_slice(&phase));
    bytes
}

fn pack_pose(positions: &[[f32; 3]], uvs: &[f32], vertex_count: usize) -> Vec<f32> {
    let mut pose = vec![0.0f32; vertex_count * 5];
    for (i, p) in positions.iter().take(vertex_count).enumerate() {
        pose[i * 3] = p[0];
        pose[i * 3 + 1] = p[1];
        pose[i * 3 + 2] = p[2];
    }
    pose[vertex_count * 3..vertex_count * 5]
        .copy_from_slice(&uvs[..vertex_count * 2]);
    pose
}

fn validate_inputs(
    plan: &GpuRefitPlan,
    positions: &[[f32; 3]],
    uvs: &[f32],
    model: &[f32; 16],
) -> Result<(), String> {
    if positions.len() < plan.vertex_count as usize {
        return Err("positions shorter than plan vertexCount".into());
    }
    if uvs.len() < plan.vertex_count as usize * 2 {
        return Err("uvs shorter than plan vertexCount*2".into());
    }
    if !model.iter().all(|v| v.is_finite()) {
        return Err("model contains non-finite values".into());
    }
    for p in positions.iter().take(plan.vertex_count as usize) {
        if !p.iter().all(|v| v.is_finite()) {
            return Err("pose contains non-finite values".into());
        }
    }
    for v in uvs.iter().take(plan.vertex_count as usize * 2) {
        if !v.is_finite() {
            return Err("uvs contain non-finite values".into());
        }
    }
    Ok(())
}

fn groups_for(count: u32) -> Result<u32, String> {
    if count == 0 {
        return Err("dispatch count".into());
    }
    Ok(count.div_ceil(WORKGROUP))
}

fn read_u32(device: &wgpu::Device, buffer: &wgpu::Buffer) -> u32 {
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| tx.send(r).unwrap());
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let data = buffer.slice(..).get_mapped_range();
    let value = u32::from_le_bytes(data[..4].try_into().unwrap());
    drop(data);
    buffer.unmap();
    value
}

fn read_f32s(device: &wgpu::Device, buffer: &wgpu::Buffer, floats: usize) -> Vec<f32> {
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| tx.send(r).unwrap());
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let data = buffer.slice(..).get_mapped_range();
    let values: Vec<f32> = bytemuck::cast_slice(&data[..floats * 4]).to_vec();
    drop(data);
    buffer.unmap();
    values
}

#[cfg(test)]
#[path = "character_shadow_refit_gpu_tests.rs"]
mod gpu_tests;
