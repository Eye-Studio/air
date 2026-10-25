use wgpu::util::DeviceExt;

#[test]
#[ignore = "Actual Vulkan/DX12 periodic rib-filter reference and integrated energy"]
fn orbital_rib_filter_matches_reference_gpu() {
    let script = "import {buildOrbitalRibFilterFixture} from './tools/orbital-rib-filter-fixture.mjs';process.stdout.write(JSON.stringify(await buildOrbitalRibFilterFixture()));";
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
    let fixture: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
    let count = fixture["count"].as_u64().unwrap() as u32;
    let input: Vec<u32> = fixture["input"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_u64().unwrap() as u32)
        .collect();
    let expected: Vec<f64> = fixture["expected"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap())
        .collect();
    assert_eq!(input.len(), count as usize * 16);
    assert_eq!(expected.len(), count as usize * 4);
    for backend in [wgpu::Backends::VULKAN, wgpu::Backends::DX12] {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: backend,
            ..Default::default()
        });
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        }))
        .expect("Requested GPU backend unavailable");
        println!("Orbital rib filter: {:?}", adapter.get_info());
        let (device, queue) =
            pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("actual-orbital-rib-filter"),
            source: wgpu::ShaderSource::Wgsl(fixture["source"].as_str().unwrap().into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("rib-filter-reference"),
            layout: None,
            module: &module,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });
        let inputs = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("rib-filter-cases"),
            contents: bytemuck::cast_slice(&input),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let bytes = count as u64 * 16;
        let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("poisoned-rib-filter-output"),
            contents: bytemuck::cast_slice(&vec![0x7fc01234u32; count as usize * 4]),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("rib-filter-readback"),
            size: bytes,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("rib-filter-bindings"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: inputs.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: output.as_entire_binding(),
                },
            ],
        });
        let validation = pollster::block_on(device.pop_error_scope());
        assert!(
            validation.is_none(),
            "Pipeline validation failed: {validation:?}"
        );
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(count.div_ceil(64), 1, 1);
        }
        encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, bytes);
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        readback
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                let _ = tx.send(result);
            });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        let validation = pollster::block_on(device.pop_error_scope());
        assert!(
            validation.is_none(),
            "Dispatch validation failed: {validation:?}"
        );
        let actual: Vec<f64> = readback
            .slice(..)
            .get_mapped_range()
            .chunks_exact(4)
            .map(|v| f32::from_le_bytes(v.try_into().unwrap()) as f64)
            .collect();
        readback.unmap();
        for (index, (&a, &e)) in actual.iter().zip(&expected).enumerate() {
            let tolerance = match index % 4 {
                1 => 2e-3 * e.abs().max(1.0),
                2 => 5e-6 + 2e-3 * e.abs(),
                _ => 2e-6 + 2e-5 * e.abs(),
            };
            assert!(
                a.is_finite() && (a - e).abs() <= tolerance,
                "{backend:?} case{} channel{} actual{a} expected{e} tolerance{tolerance}",
                index / 4,
                index % 4
            );
        }
        let ranges = fixture["energyRanges"]
            .as_array()
            .expect("Dense energy ranges required");
        for range in ranges {
            let start = range["start"].as_u64().unwrap() as usize;
            let length = range["count"].as_u64().unwrap() as usize;
            let mean = range["meanExpected"].as_f64().unwrap();
            let measured =
                (start..start + length).map(|i| actual[i * 4]).sum::<f64>() / length as f64;
            assert!(
                (measured - mean).abs() <= mean * 2e-5,
                "GPU energy changed: {measured} vs{mean}"
            );
        }
        println!(
            "PASS {backend:?}: {} channels, {} GPU period-energy ranges",
            actual.len(),
            ranges.len()
        );
    }
}
