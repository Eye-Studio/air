//! Execute shared liquid-interface code against an independently authored field/ray oracle.
use serde::Deserialize;
use wgpu::util::DeviceExt;

#[derive(Deserialize)]
struct Case { name: String, field: Vec<f32>, rays: Vec<f32> }

fn main() { pollster::block_on(run()); }
async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 4, "liquid-ray-probe <WGSL helpers> <fixtures> <results>");
    let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(&args[2]).unwrap()).unwrap();
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: wgpu::Backends::VULKAN, ..Default::default() });
    let adapter = instance.request_adapter(&Default::default()).await.expect("Vulkan adapter");
    println!("liquid-ray-probe adapter={:?}", adapter.get_info());
    let (device, queue) = adapter.request_device(&Default::default(), None).await.unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("liquid interface probe"), entries: &(0..3).map(|binding| wgpu::BindGroupLayoutEntry {
            binding, visibility: wgpu::ShaderStages::COMPUTE, ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: binding < 2 }, has_dynamic_offset: false, min_binding_size: None,
            }, count: None,
        }).collect::<Vec<_>>(),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[&layout], push_constant_ranges: &[] });
    let source = format!("{}\n{}", std::fs::read_to_string(&args[1]).unwrap(), r#"
@group(0) @binding(0) var<storage, read> liquidField: array<vec4f>;
@group(0) @binding(1) var<storage, read> liquidRays: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> liquidResults: array<vec4f>;
@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&liquidRays) / 3u) { return; }
  let ray = liquidRays[i * 3u];
  let direction = liquidRays[i * 3u + 1u];
  let hit = liquidFieldIntersect(ray.xyz, direction.xyz, ray.w, direction.w, u32(liquidRays[i * 3u + 2u].x));
  liquidResults[i * 2u] = vec4f(hit.t, hit.normal);
  liquidResults[i * 2u + 1u] = vec4f(f32(hit.valid), f32(hit.exhausted), f32(hit.entering), 0.0);
}
"#);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("shared liquid interface"), source: wgpu::ShaderSource::Wgsl(source.into()) });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: None, layout: Some(&pipeline_layout), module: &module, entry_point: Some("probe"), compilation_options: Default::default(), cache: None });
    if let Some(error) = device.pop_error_scope().await { panic!("liquid interface pipeline: {error}"); }
    let mut results = Vec::new();
    for case in cases {
        assert!(!case.rays.is_empty() && case.rays.len() % 12 == 0);
        assert!(case.field.len() >= 32 && case.field.len() % 4 == 0);
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let init = |label, data: &[f32]| device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: bytemuck::cast_slice(data), usage: wgpu::BufferUsages::STORAGE });
        let field = init("liquid density field", &case.field);
        let rays = init("liquid rays", &case.rays);
        let count = case.rays.len() / 12;
        let bytes = count as u64 * 32;
        let output = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: bytes, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
        let readback = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: bytes, usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false });
        let buffers = [&field, &rays, &output];
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &layout, entries: &buffers.iter().enumerate().map(|(i, b)| wgpu::BindGroupEntry { binding: i as u32, resource: b.as_entire_binding() }).collect::<Vec<_>>() });
        let mut encoder = device.create_command_encoder(&Default::default());
        { let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None }); pass.set_pipeline(&pipeline); pass.set_bind_group(0, &group, &[]); pass.dispatch_workgroups((count as u32).div_ceil(64), 1, 1); }
        encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, bytes); queue.submit([encoder.finish()]);
        let slice = readback.slice(..); let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| { tx.send(r).unwrap(); }); device.poll(wgpu::Maintain::Wait); rx.recv().unwrap().unwrap();
        if let Some(error) = device.pop_error_scope().await { panic!("liquid rays {}: {error}", case.name); }
        let mapped = slice.get_mapped_range();
        let actual = bytemuck::cast_slice::<u8, f32>(&mapped);
        results.push(serde_json::json!({ "name": case.name, "actual": actual }));
        println!("EXECUTED {} rays={count}", case.name);
        drop(mapped); readback.unmap();
    }
    std::fs::write(&args[3], serde_json::to_vec(&results).unwrap()).unwrap();
}
