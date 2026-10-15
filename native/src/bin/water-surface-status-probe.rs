//! Execute a production-query fixture and compare all GPU words to independent expected data.
fn main() {
    let args: Vec<String> = std::env::args().collect();
    assert_eq!(
        args.len(),
        3,
        "water-surface-status-probe <fixture-prefix> <vulkan|dx12>"
    );
    let backend = match args[2].as_str() {
        "vulkan" => wgpu::Backends::VULKAN,
        "dx12" => wgpu::Backends::DX12,
        _ => panic!("explicit vulkan or dx12 backend required"),
    };
    let source = std::fs::read_to_string(format!("{}.wgsl", args[1])).unwrap();
    let golden = std::fs::read(format!("{}.bin", args[1])).unwrap();
    assert!(!golden.is_empty() && golden.len() % 16 == 0 && golden.len() <= 65536);
    let size = golden.len() as u64;
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter =
        pollster::block_on(instance.request_adapter(&Default::default())).expect("adapter");
    let (device, queue) =
        pollster::block_on(adapter.request_device(&Default::default(), None)).expect("device");
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("production water surface query"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("water surface status"),
        layout: None,
        module: &shader,
        entry_point: Some("probeMain"),
        compilation_options: Default::default(),
        cache: None,
    });
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        panic!("GPU pipeline validation: {error}");
    }
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[wgpu::BindGroupEntry {
            binding: 0,
            resource: output.as_entire_binding(),
        }],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups((size / 16) as u32, 1, 1);
    }
    encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, size);
    queue.submit(Some(encoder.finish()));
    let (sender, receiver) = std::sync::mpsc::channel();
    readback
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            sender.send(result).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    receiver.recv().unwrap().unwrap();
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "GPU dispatch validation"
    );
    let actual = readback.slice(..).get_mapped_range();
    for (index, (a, b)) in actual
        .chunks_exact(4)
        .zip(golden.chunks_exact(4))
        .enumerate()
    {
        let a = f32::from_le_bytes(a.try_into().unwrap());
        let b = f32::from_le_bytes(b.try_into().unwrap());
        let tolerance = if index % 4 == 1 { 0.0005 } else { 0.0 };
        assert!(
            a.is_finite() && b.is_finite() && (a - b).abs() <= tolerance,
            "GPU word{index}: {a} != {b}"
        );
    }
    println!(
        "PASS {} water-query GPU words on {:?}; controlled budget, not scene/FPS",
        size / 4,
        adapter.get_info()
    );
}
