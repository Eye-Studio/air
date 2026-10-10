//! Numerical execution only; not host integration, physics parity or FPS evidence.
use serde::Deserialize;
use wgpu::util::DeviceExt;

const POISON: u32 = 0x7fc01234;
const GUARD_WORDS: usize = 16;
const MAX_BYTES: usize = 8 * 1024 * 1024;
// Decimal JSON expands packed words; retain the separate GPU buffer size limit.
const MAX_FIXTURE_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize)]
struct Case {
    name: String,
    bindings: Vec<Vec<u32>>,
    expected: Vec<f32>,
    dispatch: [u32; 3],
    #[serde(default)]
    stages: Vec<Stage>,
}

#[derive(Deserialize)]
struct Stage {
    entry_point: String,
    dispatch: [u32; 3],
}

#[derive(Deserialize)]
struct Fixture {
    entry_point: String,
    absolute_tolerance: f64,
    relative_tolerance: f64,
    cases: Vec<Case>,
}

fn main() {
    let args: Vec<_> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: character-skinning-probe <WGSL> <fixture.json>");
        std::process::exit(2);
    }
    if let Err(error) = pollster::block_on(run(&args[1], &args[2])) {
        eprintln!("FAIL: character-skinning-probe: {error}");
        std::process::exit(1);
    }
}

async fn run(shader_path: &str, fixture_path: &str) -> Result<(), String> {
    let shader = std::fs::read_to_string(shader_path).map_err(|e| e.to_string())?;
    let bytes = std::fs::read(fixture_path).map_err(|e| e.to_string())?;
    if shader.is_empty() || shader.len() > MAX_BYTES || bytes.len() > MAX_FIXTURE_BYTES {
        return Err("input size limit".into());
    }
    let fixture: Fixture = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if fixture.entry_point.is_empty()
        || fixture.cases.is_empty()
        || fixture.cases.len() > 64
        || !fixture.absolute_tolerance.is_finite()
        || !fixture.relative_tolerance.is_finite()
        || !(0.0..=0.001).contains(&fixture.absolute_tolerance)
        || !(0.0..=0.001).contains(&fixture.relative_tolerance)
    {
        return Err("invalid fixture metadata/tolerance".into());
    }
    for case in &fixture.cases {
        if case.bindings.len() != 3
            || case
                .bindings
                .iter()
                .any(|b| b.is_empty() || b.len() > MAX_BYTES / 4)
            || case.expected.is_empty()
            || case.expected.len() > MAX_BYTES / 4 - GUARD_WORDS
            || case.expected.iter().any(|x| !x.is_finite())
            || case.dispatch.iter().any(|&n| n == 0 || n > 65535)
            || case.stages.len() > 8
            || case.stages.iter().any(|s| {
                s.entry_point.is_empty()
                    || s.entry_point.len() > 128
                    || s.dispatch.iter().any(|&n| n == 0 || n > 65535)
            })
        {
            return Err(format!("invalid fixture case {}", case.name));
        }
    }
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions::default())
        .await
        .ok_or("no Vulkan adapter")?;
    eprintln!("adapter={:?}", adapter.get_info());
    let (device, queue) = adapter
        .request_device(
            &wgpu::DeviceDescriptor {
                label: Some("character skinning numerical probe"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default(),
                memory_hints: Default::default(),
            },
            None,
        )
        .await
        .map_err(|e| e.to_string())?;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let entries: Vec<_> = (0..4)
        .map(|binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: if binding == 2 {
                    wgpu::BufferBindingType::Uniform
                } else {
                    wgpu::BufferBindingType::Storage {
                        read_only: binding != 3,
                    }
                },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        })
        .collect();
    let group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: None,
        entries: &entries,
    });
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None,
        bind_group_layouts: &[&group_layout],
        push_constant_ranges: &[],
    });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("actual shared skinning WGSL"),
        source: wgpu::ShaderSource::Wgsl(shader.into()),
    });
    let mut entry_points = std::collections::BTreeSet::new();
    for case in &fixture.cases {
        if case.stages.is_empty() {
            entry_points.insert(fixture.entry_point.as_str());
        } else {
            for stage in &case.stages {
                entry_points.insert(stage.entry_point.as_str());
            }
        }
    }
    let pipelines: std::collections::BTreeMap<_, _> = entry_points
        .into_iter()
        .map(|entry| {
            let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            });
            (entry, pipeline)
        })
        .collect();
    if let Some(error) = device.pop_error_scope().await {
        return Err(format!("shader/pipeline validation: {error}"));
    }
    eprintln!("pipeline READY");
    for case in &fixture.cases {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let inputs: Vec<_> = case
            .bindings
            .iter()
            .enumerate()
            .map(|(binding, words)| {
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: None,
                    contents: bytemuck::cast_slice(words),
                    usage: if binding == 2 {
                        wgpu::BufferUsages::UNIFORM
                    } else {
                        wgpu::BufferUsages::STORAGE
                    },
                })
            })
            .collect();
        let poison = vec![POISON; case.expected.len() + GUARD_WORDS];
        let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("poisoned pose plus suffix guard"),
            contents: bytemuck::cast_slice(&poison),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: inputs[0].as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: inputs[1].as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: inputs[2].as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: output.as_entire_binding(),
                },
            ],
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: (poison.len() * 4) as u64,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        let stages: Vec<_> = if case.stages.is_empty() {
            vec![(fixture.entry_point.as_str(), case.dispatch)]
        } else {
            case.stages
                .iter()
                .map(|s| (s.entry_point.as_str(), s.dispatch))
                .collect()
        };
        // Separate passes in one encoder order scratch writes before final reads.
        for (entry, dispatch) in stages {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor::default());
            pass.set_pipeline(&pipelines[entry]);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(dispatch[0], dispatch[1], dispatch[2]);
        }
        encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, (poison.len() * 4) as u64);
        queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv()
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("{} dispatch validation: {error}", case.name));
        }
        let mapped = slice.get_mapped_range();
        let words: &[u32] = bytemuck::cast_slice(&mapped);
        if words[case.expected.len()..].iter().any(|&x| x != POISON) {
            return Err(format!("{} suffix guard overwritten", case.name));
        }
        let mut maximum = 0.0_f64;
        for (index, &expected) in case.expected.iter().enumerate() {
            let actual = f32::from_bits(words[index]);
            let error = (f64::from(actual) - f64::from(expected)).abs();
            let tolerance =
                fixture.absolute_tolerance + fixture.relative_tolerance * f64::from(expected).abs();
            if !actual.is_finite() || error > tolerance {
                return Err(format!("{} word{index}: actual={actual} expected={expected} error={error} tolerance={tolerance}", case.name));
            }
            maximum = maximum.max(error);
        }
        drop(mapped);
        readback.unmap();
        println!(
            "PASS case={} words={} max_absolute_error={maximum}",
            case.name,
            case.expected.len()
        );
    }
    println!(
        "PASS: {} actual shared GPU skinning cases; not full-game/FPS proof",
        fixture.cases.len()
    );
    Ok(())
}
