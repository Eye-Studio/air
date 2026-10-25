#[test]
#[ignore = "Executes actual GPU composition against the by-value reference"]
fn glass_stored_composition_matches_reference() {
    let fixture = std::process::Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../tools/glass-compose-storage-fixture.mjs"
        ))
        .output()
        .unwrap();
    assert!(
        fixture.status.success(),
        "{}",
        String::from_utf8_lossy(&fixture.stderr)
    );
    let fixture: serde_json::Value = serde_json::from_slice(&fixture.stdout).unwrap();
    let count = fixture["count"].as_u64().unwrap() as u32;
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
    println!("Glass stored fixture adapter: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
            .unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("actual-glass-storage-composition"),
        source: wgpu::ShaderSource::Wgsl(fixture["shader"].as_str().unwrap().into()),
    });
    let records = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("poisoned-glass-records"),
        size: count as u64 * 3024,
        usage: wgpu::BufferUsages::STORAGE,
        mapped_at_creation: false,
    });
    let bytes = count as u64 * 3 * 16;
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("composition-comparison"),
        size: bytes,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("composition-readback"),
        size: bytes,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    for entry in ["initialize", "compare"] {
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry),
            layout: None,
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        });
        let mut entries = vec![wgpu::BindGroupEntry {
            binding: 0,
            resource: records.as_entire_binding(),
        }];
        if entry == "compare" {
            entries.push(wgpu::BindGroupEntry {
                binding: 1,
                resource: output.as_entire_binding(),
            });
        }
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some(entry),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &entries,
        });
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(count.div_ceil(8), 1, 1);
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
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    let data = readback.slice(..).get_mapped_range();
    let words: Vec<u32> = data
        .chunks_exact(4)
        .map(|b| u32::from_le_bytes(b.try_into().unwrap()))
        .collect();
    let mut negative_witnesses = 0;
    for (i, row) in words.chunks_exact(12).enumerate() {
        assert!(
            row.iter().all(|word| f32::from_bits(*word).is_finite()),
            "Poison leaked in case{i}"
        );
        assert_eq!(&row[..4], &row[4..8], "Stored composition mismatch case{i}");
        if row[..3] != row[8..11] {
            negative_witnesses += 1;
        }
    }
    assert_eq!(negative_witnesses, count);
    println!("PASS {count} actual WGSL cases, exact1024channels; {negative_witnesses} omitted-leg controls rejected");
}
