//! Native wgpu owner for the shared character shadow BVH refit compute kernel.
//! Offscreen `execute` remains the proof/readback probe. Ordinary Forest may use
//! `encode_into` behind `AIR_NATIVE_CHARACTER_GPU_REFIT=1` with CPU default.
//! Nonzero WGSL transform status fail-closes on the GPU by inverting the published
//! root AABB in `output` (topology escape/triangle retained); `encode_into` does
//! not map/readback status.
use crate::character::bvh::GpuRefitPlan;
use wgpu::util::DeviceExt;

const UNIFORM_BYTES: u64 = 96;
const WORKGROUP: u32 = 128;
const MAX_F32: f32 = 3.402_823_466e38;
/// Headroom covers rounded products/additions and the leaf bounds padding.
const SAFE_ABSOLUTE_SUM: f32 = MAX_F32 / 16.0;
const ENTRIES: [&str; 4] = [
    "shadowRefitReset",
    "shadowRefitTransform",
    "shadowRefitLeaves",
    "shadowRefitReduce",
];

pub fn env_enabled() -> bool {
    std::env::var("AIR_NATIVE_CHARACTER_GPU_REFIT").as_deref() == Ok("1")
}

pub struct CharacterShadowRefitPass {
    pipelines: [wgpu::ComputePipeline; 4],
    bind_group_layout: wgpu::BindGroupLayout,
    persistent: Option<PersistentResources>,
}

pub struct CharacterShadowRefitResult {
    pub output: Vec<f32>,
    pub status: u32,
}

/// Host-side encode diagnostics for Forest A/B (no GPU timestamp/readback).
#[derive(Clone, Copy, Debug, Default)]
pub struct CharacterShadowRefitEncodeStats {
    pub pose_upload_bytes: u64,
    pub output_floats: u64,
    pub host_encode_ms: f64,
}

struct PersistentResources {
    plan_key: PlanKey,
    output_key: OutputKey,
    pose: wgpu::Buffer,
    transformed: wgpu::Buffer,
    metadata: wgpu::Buffer,
    status: wgpu::Buffer,
    body_uniform: wgpu::Buffer,
    level_uniforms: Vec<wgpu::Buffer>,
    body_group: wgpu::BindGroup,
    level_groups: Vec<wgpu::BindGroup>,
    topology_seeded: bool,
    uvs_uploaded: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct PlanKey {
    vertex_count: u32,
    tri_count: u32,
    node_count: u32,
    metadata_len: u32,
    level_count: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct OutputKey {
    generation: u64,
    size_bytes: u64,
    base_floats: u32,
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
            persistent: None,
        })
    }

    /// Drop cached GPU topology/UV ownership after a CPU packet publish.
    pub fn invalidate_output(&mut self) {
        if let Some(resources) = self.persistent.as_mut() {
            resources.topology_seeded = false;
            resources.uvs_uploaded = false;
        }
    }

    /// Preflight matching browser finite/affine/capacity admission.
    /// Success guarantees shader status stays zero for this input set.
    pub fn admit(
        &self,
        device: &wgpu::Device,
        plan: &GpuRefitPlan,
        positions: &[[f32; 3]],
        uvs: &[f32],
        model: &[f32; 16],
        output_base_floats: u32,
        output_float_capacity: u64,
    ) -> Result<(), String> {
        validate_plan_shape(plan)?;
        validate_inputs(plan, positions, uvs, model)?;
        admit_finite_transform(positions, uvs, model, plan.vertex_count as usize)?;
        let output_floats = output_packet_floats(plan);
        let end = output_base_floats as u64 + output_floats;
        if end > output_float_capacity || end > u64::from(u32::MAX) {
            return Err("output addressing exceeds u32 or buffer capacity".into());
        }
        let limits = device.limits();
        let need_bytes = end * 4;
        if need_bytes > u64::from(limits.max_storage_buffer_binding_size)
            || need_bytes > limits.max_buffer_size
        {
            return Err("character shadow GPU output exceeds device capacity".into());
        }
        let pose_bytes = plan.vertex_count as u64 * 5 * 4;
        let transformed_bytes = plan.vertex_count as u64 * 16;
        for size in [pose_bytes, transformed_bytes, plan.metadata.len() as u64 * 4] {
            if size == 0
                || size > u64::from(limits.max_storage_buffer_binding_size)
                || size > limits.max_buffer_size
            {
                return Err("character shadow GPU storage exceeds device capacity".into());
            }
        }
        groups_for(plan.vertex_count, limits.max_compute_workgroups_per_dimension)?;
        groups_for(plan.tri_count, limits.max_compute_workgroups_per_dimension)?;
        for &(_, count) in &plan.levels {
            groups_for(count, limits.max_compute_workgroups_per_dimension)?;
        }
        Ok(())
    }

    /// Encode reset→transform→leaf→levels into `output` with no map/readback/wait.
    /// If transform status is nonzero, the kernel revokes publication in `output`
    /// so same-encoder consumers miss without a host status sync.
    pub fn encode_into(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        plan: &GpuRefitPlan,
        positions: &[[f32; 3]],
        uvs: &[f32],
        model: &[f32; 16],
        output: &wgpu::Buffer,
        output_base_floats: u32,
        output_float_capacity: u64,
        output_generation: u64,
    ) -> Result<CharacterShadowRefitEncodeStats, String> {
        let host_start = std::time::Instant::now();
        self.admit(
            device,
            plan,
            positions,
            uvs,
            model,
            output_base_floats,
            output_float_capacity,
        )?;
        if output.size() / 4 < output_float_capacity {
            return Err("outputFloatCapacity exceeds output buffer size".into());
        }
        let output_key = OutputKey {
            generation: output_generation,
            size_bytes: output.size(),
            base_floats: output_base_floats,
        };
        let plan_key = PlanKey {
            vertex_count: plan.vertex_count,
            tri_count: plan.tri_count,
            node_count: plan.node_count,
            metadata_len: plan.metadata.len() as u32,
            level_count: plan.levels.len() as u32,
        };
        let rebuild = match self.persistent.as_ref() {
            None => true,
            Some(p) => p.plan_key != plan_key || p.output_key != output_key,
        };
        if rebuild {
            self.persistent = Some(Self::build_persistent(
                device,
                &self.bind_group_layout,
                plan,
                output,
                output_key,
                plan_key,
            )?);
        }
        let resources = self
            .persistent
            .as_mut()
            .ok_or_else(|| "character shadow refit resources".to_string())?;

        if !resources.topology_seeded {
            queue.write_buffer(
                output,
                u64::from(output_base_floats) * 4,
                bytemuck::cast_slice(&plan.topology),
            );
            resources.topology_seeded = true;
        }

        let vertex_count = plan.vertex_count as usize;
        let mut pose_upload_bytes = 0u64;
        // Positions every frame; invariant UVs stay resident after first upload.
        let pos_bytes: Vec<f32> = positions
            .iter()
            .take(vertex_count)
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        queue.write_buffer(&resources.pose, 0, bytemuck::cast_slice(&pos_bytes));
        pose_upload_bytes += (pos_bytes.len() * 4) as u64;
        if !resources.uvs_uploaded {
            queue.write_buffer(
                &resources.pose,
                (vertex_count * 3 * 4) as u64,
                bytemuck::cast_slice(&uvs[..vertex_count * 2]),
            );
            pose_upload_bytes += (vertex_count * 2 * 4) as u64;
            resources.uvs_uploaded = true;
        }

        let shape = [
            plan.vertex_count,
            plan.tri_count,
            plan.node_count,
            output_base_floats,
        ];
        let body_uniform = pack_uniform(model, shape, [0, 0, 0, 0]);
        queue.write_buffer(&resources.body_uniform, 0, &body_uniform);
        for (i, &(offset, count)) in plan.levels.iter().enumerate() {
            let bytes = pack_uniform(model, shape, [offset, count, 0, 0]);
            queue.write_buffer(&resources.level_uniforms[i], 0, &bytes);
        }

        let max_dim = device.limits().max_compute_workgroups_per_dimension;
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("character-shadow-refit"),
                ..Default::default()
            });
            pass.set_pipeline(&self.pipelines[0]);
            pass.set_bind_group(0, &resources.body_group, &[]);
            pass.dispatch_workgroups(1, 1, 1);

            pass.set_pipeline(&self.pipelines[1]);
            pass.set_bind_group(0, &resources.body_group, &[]);
            pass.dispatch_workgroups(groups_for(plan.vertex_count, max_dim)?, 1, 1);

            pass.set_pipeline(&self.pipelines[2]);
            pass.set_bind_group(0, &resources.body_group, &[]);
            pass.dispatch_workgroups(groups_for(plan.tri_count, max_dim)?, 1, 1);

            pass.set_pipeline(&self.pipelines[3]);
            for (i, &(_, count)) in plan.levels.iter().enumerate() {
                pass.set_bind_group(0, &resources.level_groups[i], &[]);
                pass.dispatch_workgroups(groups_for(count, max_dim)?, 1, 1);
            }
        }

        Ok(CharacterShadowRefitEncodeStats {
            pose_upload_bytes,
            output_floats: output_packet_floats(plan),
            host_encode_ms: host_start.elapsed().as_secs_f64() * 1000.,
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
            pass.dispatch_workgroups(groups_for(plan.vertex_count, u32::MAX)?, 1, 1);

            pass.set_pipeline(&self.pipelines[2]);
            pass.set_bind_group(0, &body_group, &[]);
            pass.dispatch_workgroups(groups_for(plan.tri_count, u32::MAX)?, 1, 1);

            pass.set_pipeline(&self.pipelines[3]);
            for (i, &(_offset, count)) in plan.levels.iter().enumerate() {
                pass.set_bind_group(0, &level_groups[i], &[]);
                pass.dispatch_workgroups(groups_for(count, u32::MAX)?, 1, 1);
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

    fn build_persistent(
        device: &wgpu::Device,
        layout: &wgpu::BindGroupLayout,
        plan: &GpuRefitPlan,
        output: &wgpu::Buffer,
        output_key: OutputKey,
        plan_key: PlanKey,
    ) -> Result<PersistentResources, String> {
        let pose_bytes = plan.vertex_count as u64 * 5 * 4;
        let pose = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("character-shadow-refit-pose"),
            size: pose_bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let transformed = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("character-shadow-refit-transformed"),
            size: plan.vertex_count as u64 * 16,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let metadata = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("character-shadow-refit-metadata"),
            contents: bytemuck::cast_slice(&plan.metadata),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        });
        let status = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("character-shadow-refit-status"),
            size: 4,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let body_uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("character-shadow-refit-body-uniform"),
            size: UNIFORM_BYTES,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let level_uniforms: Vec<_> = plan
            .levels
            .iter()
            .enumerate()
            .map(|(i, _)| {
                device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some(&format!("character-shadow-refit-level-uniform-{i}")),
                    size: UNIFORM_BYTES,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                })
            })
            .collect();
        let body_group = bind_group(
            device,
            layout,
            &body_uniform,
            &pose,
            &transformed,
            &metadata,
            output,
            &status,
        );
        let level_groups: Vec<_> = level_uniforms
            .iter()
            .map(|uniform| {
                bind_group(
                    device,
                    layout,
                    uniform,
                    &pose,
                    &transformed,
                    &metadata,
                    output,
                    &status,
                )
            })
            .collect();
        Ok(PersistentResources {
            plan_key,
            output_key,
            pose,
            transformed,
            metadata,
            status,
            body_uniform,
            level_uniforms,
            body_group,
            level_groups,
            topology_seeded: false,
            uvs_uploaded: false,
        })
    }
}

fn output_packet_floats(plan: &GpuRefitPlan) -> u64 {
    u64::from(plan.triangle_offset) + u64::from(plan.tri_count) * 16
}

fn validate_plan_shape(plan: &GpuRefitPlan) -> Result<(), String> {
    if plan.tri_count == 0 || plan.vertex_count == 0 {
        return Err("GPU refit plan requires vertices and triangles".into());
    }
    if plan.node_count != plan.tri_count * 2 - 1 {
        return Err("nodeCount must equal 2*triCount-1".into());
    }
    if plan.triangle_offset != plan.node_count * 8 {
        return Err("triangleOffset must equal nodeCount*8".into());
    }
    if plan.topology.len() != plan.node_count as usize * 8 {
        return Err("plan topology shape".into());
    }
    if plan.levels.is_empty() && plan.node_count != plan.tri_count {
        return Err("GPU refit plan levels incomplete".into());
    }
    Ok(())
}

fn admit_finite_transform(
    positions: &[[f32; 3]],
    uvs: &[f32],
    model: &[f32; 16],
    vertex_count: usize,
) -> Result<(), String> {
    if model[3] != 0.0 || model[7] != 0.0 || model[11] != 0.0 || model[15] != 1.0 {
        return Err("character GPU transform must be affine".into());
    }
    let mut x = 0.0f32;
    let mut y = 0.0f32;
    let mut z = 0.0f32;
    for p in positions.iter().take(vertex_count) {
        if !p.iter().all(|v| v.is_finite()) {
            return Err("character GPU position nonfinite".into());
        }
        x = x.max(p[0].abs());
        y = y.max(p[1].abs());
        z = z.max(p[2].abs());
    }
    for v in uvs.iter().take(vertex_count * 2) {
        if !v.is_finite() {
            return Err("character GPU UV nonfinite".into());
        }
    }
    for row in 0..3 {
        let sum = model[row].abs() * x
            + model[4 + row].abs() * y
            + model[8 + row].abs() * z
            + model[12 + row].abs();
        if !(sum <= SAFE_ABSOLUTE_SUM) {
            return Err("character GPU transform exceeds finite arithmetic budget".into());
        }
    }
    Ok(())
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

fn groups_for(count: u32, max_dim: u32) -> Result<u32, String> {
    if count == 0 {
        return Err("dispatch count".into());
    }
    let groups = count.div_ceil(WORKGROUP);
    if groups > max_dim {
        return Err("dispatch exceeds adapter workgroup limit".into());
    }
    Ok(groups)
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

#[cfg(test)]
mod admit_tests {
    use super::*;

    #[test]
    fn affine_identity_admits_unit_pose() {
        let positions = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
        let uvs = [0., 0., 1., 0., 0., 1.];
        let model = [
            1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
        ];
        admit_finite_transform(&positions, &uvs, &model, 3).unwrap();
    }

    #[test]
    fn non_affine_model_rejects() {
        let positions = [[0., 0., 0.]];
        let uvs = [0., 0.];
        let mut model = [
            1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
        ];
        model[15] = 2.;
        assert!(admit_finite_transform(&positions, &uvs, &model, 1).is_err());
    }
}
