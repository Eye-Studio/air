use wgpu::util::DeviceExt;

#[test]
#[ignore = "Actual GPU dry/full five-stage equivalence and omitted-stage controls"]
fn glass_compact_matches_full_gpu() {
    run_glass_compact_fixture(7, 3, false, false);
}

#[test]
#[ignore = "Actual GPU 128/256 tile boundaries and partial tails against full-frame oracle"]
fn glass_compact_tile_edges_gpu() {
    run_glass_compact_fixture(259, 9, true, false);
}

#[test]
#[ignore = "Actual candidate sky/solar six-stage equivalence against canonical five-stage oracle"]
fn glass_sky_stage_matches_full_gpu() {
    run_glass_compact_fixture(259, 9, true, true);
}

#[test]
#[ignore = "Actual production WGSL pipeline validation; timings are warm-cache observations only"]
fn glass_sky_production_pipelines_gpu() {
    let script = r#"import {loadRayTransport} from './tests/helpers/ray-transport.mjs';
const {ray,manifest,lightingBuilder,builder}=await loadRayTransport('glass');
const graph=manifest.buildGlassTransportWGSL(ray,{primaryWater:false,worldGeometry:true,lineLighting:false,pruneStageFunctions:false,maxSpheres:32});
const split=lightingBuilder.splitGlassSkyStage(graph);
process.stdout.write(JSON.stringify([
  ['original',graph.files['glass-solar-lighting.wgsl']],
  ['sky',split.files['glass-sky-lighting.wgsl']],
  ['solar',split.files['glass-solar-lighting.wgsl']]
].map(([name,source])=>({name,source:builder.selectStageModuleSource(source,'glassMain')}))));"#;
    let result = std::process::Command::new("node")
        .args(["--input-type=module", "-e", script])
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let stages: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!("Sky production compile: {:?}", adapter.get_info());
    let (device, _) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: super::pro_transport::ProTransportPass::required_features(),
            required_limits: adapter.limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    for stage in stages.as_array().unwrap() {
        let name = stage["name"].as_str().unwrap();
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let start = std::time::Instant::now();
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(name),
            source: wgpu::ShaderSource::Wgsl(stage["source"].as_str().unwrap().into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(name),
            layout: None,
            module: &module,
            entry_point: Some("glassMain"),
            compilation_options: Default::default(),
            cache: None,
        });
        let elapsed = start.elapsed();
        let error = pollster::block_on(device.pop_error_scope());
        assert!(
            error.is_none(),
            "{name} production pipeline failed: {error:?}"
        );
        println!(
            "PASS {name}: real production module+pipeline {:.3}ms (cache uncontrolled)",
            elapsed.as_secs_f64() * 1000.0
        );
        drop(pipeline);
    }
}

fn run_glass_compact_fixture(width: u32, height: u32, compare_tiles: bool, sky_stage: bool) {
    let script = format!("import {{buildGlassCompactFixture}} from './tools/glass-compact-fixture.mjs';process.stdout.write(JSON.stringify(await buildGlassCompactFixture({{width:{width},height:{height},skyStage:{sky_stage}}})));" );
    let result = std::process::Command::new("node")
        .args(["--input-type=module", "-e", &script])
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let fixture: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!("Compact Glass adapter: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let width = fixture["width"].as_u64().unwrap() as u32;
    let height = fixture["height"].as_u64().unwrap() as u32;
    let words = |value: &serde_json::Value| -> Vec<u32> {
        value
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_u64().unwrap() as u32)
            .collect()
    };
    let size = fixture["frames"][0]["primary"].as_array().unwrap().len() as u64 * 4;
    let storage = |label, size| {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label),
            size,
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_DST
                | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        })
    };
    let primary = storage("primary-hits", size);
    let secondary = storage("secondary-hits", size);
    let output = storage("fixture-output", width as u64 * height as u64 * 16);
    let tile = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("fixture-tile"),
        contents: bytemuck::cast_slice(&[0u32, 0, width, height]),
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
    });
    let dimensions = device
        .create_texture(&wgpu::TextureDescriptor {
            label: Some("fixture-dimensions"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        })
        .create_view(&Default::default());
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("fixture-readback"),
        size: output.size(),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut variants = Vec::new();
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("complete-fixture-layout"),
        entries: &(0..6)
            .map(|binding| wgpu::BindGroupLayoutEntry {
                binding,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: if binding == 1 {
                    wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    }
                } else {
                    wgpu::BindingType::Buffer {
                        ty: if binding == 4 {
                            wgpu::BufferBindingType::Uniform
                        } else {
                            wgpu::BufferBindingType::Storage {
                                read_only: binding == 2 || binding == 5,
                            }
                        },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    }
                },
                count: None,
            })
            .collect::<Vec<_>>(),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("fixture-pipeline-layout"),
        bind_group_layouts: &[&layout],
        push_constant_ranges: &[],
    });
    for variant in 0..if compare_tiles { 4 } else { 2 } {
        let source_variant = usize::from(variant > 0);
        let tile_edge = match variant {
            2 => 128,
            3 => 256,
            _ => width.max(height),
        };
        let stride = fixture["strides"][source_variant].as_u64().unwrap();
        let scratch = storage(
            "fixture-scratch",
            stride * width.min(tile_edge) as u64 * height.min(tile_edge) as u64,
        );
        let mut stages = Vec::new();
        for stage in 0..fixture["shaders"][source_variant].as_array().unwrap().len() {
            let source = fixture["shaders"][source_variant][stage].as_str().unwrap();
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("actual-glass-stage-fixture"),
                source: wgpu::ShaderSource::Wgsl(source.into()),
            });
            let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("glass-stage-comparison"),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some("glassMain"),
                compilation_options: Default::default(),
                cache: None,
            });
            let resources = [
                scratch.as_entire_binding(),
                wgpu::BindingResource::TextureView(&dimensions),
                primary.as_entire_binding(),
                output.as_entire_binding(),
                tile.as_entire_binding(),
                secondary.as_entire_binding(),
            ];
            let entries: Vec<_> = resources
                .into_iter()
                .enumerate()
                .map(|(i, resource)| wgpu::BindGroupEntry {
                    binding: i as u32,
                    resource,
                })
                .collect();
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("fixture-stage-bindings"),
                layout: &pipeline.get_bind_group_layout(0),
                entries: &entries,
            });
            stages.push((pipeline, group));
        }
        queue.write_buffer(
            &scratch,
            0,
            &0x7fc01234u32
                .to_ne_bytes()
                .repeat(scratch.size() as usize / 4),
        );
        variants.push((scratch, stages, tile_edge));
    }
    let validation = pollster::block_on(device.pop_error_scope());
    assert!(
        validation.is_none(),
        "Fixture pipeline validation failed: {validation:?}"
    );
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut comparisons = 0;
    for frame in fixture["frames"].as_array().unwrap() {
        queue.write_buffer(&primary, 0, bytemuck::cast_slice(&words(&frame["primary"])));
        queue.write_buffer(
            &secondary,
            0,
            bytemuck::cast_slice(&words(&frame["secondary"])),
        );
        let mut reference: Option<Vec<u32>> = None;
        for (variant, (scratch, stages, tile_edge)) in variants.iter().enumerate() {
            let mut sequences = vec![(0..stages.len()).collect::<Vec<_>>()];
            if variant == 1 {
                sequences.extend(fixture["omissions"].as_array().unwrap().iter().map(|v| {
                    v.as_array()
                        .unwrap()
                        .iter()
                        .map(|i| i.as_u64().unwrap() as usize)
                        .collect()
                }));
            }
            for (control, sequence) in sequences.iter().enumerate() {
                if control > 0 {
                    queue.write_buffer(
                        scratch,
                        0,
                        &0x7fc01234u32
                            .to_ne_bytes()
                            .repeat(scratch.size() as usize / 4),
                    );
                }
                queue.write_buffer(
                    &output,
                    0,
                    &0x7fc01234u32
                        .to_ne_bytes()
                        .repeat(output.size() as usize / 4),
                );
                for y in (0..height).step_by(*tile_edge as usize) {
                    for x in (0..width).step_by(*tile_edge as usize) {
                        let tile_width = (*tile_edge).min(width - x);
                        let tile_height = (*tile_edge).min(height - y);
                        queue.write_buffer(
                            &tile,
                            0,
                            bytemuck::cast_slice(&[x, y, tile_width, tile_height]),
                        );
                        let mut encoder = device.create_command_encoder(&Default::default());
                        for &stage in sequence {
                            let mut pass = encoder.begin_compute_pass(&Default::default());
                            pass.set_pipeline(&stages[stage].0);
                            pass.set_bind_group(0, &stages[stage].1, &[]);
                            pass.dispatch_workgroups(
                                tile_width.div_ceil(8),
                                tile_height.div_ceil(8),
                                fixture["dispatchZ"][usize::from(variant > 0)][stage]
                                    .as_u64()
                                    .unwrap() as u32,
                            );
                        }
                        queue.submit([encoder.finish()]);
                    }
                }
                let mut encoder = device.create_command_encoder(&Default::default());
                encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, output.size());
                queue.submit([encoder.finish()]);
                let (tx, rx) = std::sync::mpsc::channel();
                readback.slice(..).map_async(wgpu::MapMode::Read, move |r| {
                    let _ = tx.send(r);
                });
                device.poll(wgpu::Maintain::Wait);
                rx.recv().unwrap().unwrap();
                let actual: Vec<u32> = readback
                    .slice(..)
                    .get_mapped_range()
                    .chunks_exact(4)
                    .map(|b| u32::from_le_bytes(b.try_into().unwrap()))
                    .collect();
                readback.unmap();
                if variant == 0 {
                    assert!(
                        actual.iter().all(|v| f32::from_bits(*v).is_finite()),
                        "Full fixture leaked poison"
                    );
                    reference = Some(actual);
                } else if control == 0 {
                    assert_eq!(
                        reference.as_ref().unwrap(),
                        &actual,
                        "Compact/full mismatch"
                    );
                    comparisons += actual.len();
                } else {
                    assert_ne!(
                        reference.as_ref().unwrap(),
                        &actual,
                        "Omitted stage control{control} did not fail"
                    );
                }
            }
        }
    }
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("PASS {comparisons} exact channels, two reused frames, omitted-stage controls; tile comparison={compare_tiles}, sky candidate={sky_stage}");
}
