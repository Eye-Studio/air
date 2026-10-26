use super::surface_packets::{
    contract::{terrain as t, water as w},
    tests::patch,
};
use super::*;

#[test]
#[ignore = "Explicit native surface storage/upload/rebase GPU acceptance"]
fn native_surface_packets_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let mut descriptor = wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    };
    if backend == wgpu::Backends::DX12 {
        if let Ok(dir) = std::env::var("AIR_DXC_DIRECTORY") {
            let dir = std::path::Path::new(&dir);
            descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
                dxc_path: dir.join("dxcompiler.dll").to_string_lossy().into_owned(),
                dxil_path: dir.join("dxil.dll").to_string_lossy().into_owned(),
            };
        }
    }
    let instance = wgpu::Instance::new(&descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .unwrap();
    println!("Surface packet GPU: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let source = format!(
        r#"
@group(0) @binding(0) var<storage,read> terrain:array<f32>;
@group(0) @binding(1) var<storage,read> water:array<f32>;
@group(0) @binding(2) var<storage,read_write> observed:array<f32>;
@compute @workgroup_size(1)
fn main() {{
  for(var i=0u;i<8u;i++) {{observed[i]=0.0;}}
  observed[0]=terrain[{te}]; observed[4]=water[{we}];
  if(terrain[{te}]>0.5) {{
    var base=0u;
    if(terrain[{tv}]=={v2}.0) {{base=u32(terrain[{offset}]);}}
    let cells=u32(terrain[base+{cells}]);
    observed[1]=terrain[base+{to}];
    observed[2]=-999.0;
    if(terrain[{tv}]=={v2}.0) {{observed[2]=terrain[u32(terrain[{offset2}])+{to}];}}
    observed[3]=terrain[base+{header}+(cells+1u)*(cells+1u)-1u];
    observed[6]=f32(cells);
  }}
  if(water[{we}]>0.5) {{observed[5]=water[{wo}];observed[7]=water[{radius}];}}
}}
"#,
        te = t::HDR_ENABLED,
        we = w::HDR_ENABLED,
        tv = t::HDR_VERSION,
        v2 = t::VERSION_2,
        offset = t::DIR_OFFSET_BASE,
        offset2 = t::DIR_OFFSET_BASE + 1,
        cells = t::HDR_CELLS,
        to = t::HDR_ORIGIN_X,
        header = t::HEADER_FLOATS,
        wo = w::HDR_ORIGIN_X,
        radius = w::HDR_RADIUS
    );
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("surface-upload-witness"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("surface-upload-witness"),
        layout: None,
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("surface-observation"),
        size: 32,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let staging = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("surface-observation-readback"),
        size: 32,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let read = |buffers: &SceneBuffers| {
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("fresh-surface-bindings"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: buffers.terrain_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: buffers.water_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: output.as_entire_binding(),
                },
            ],
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(1, 1, 1);
        }
        encoder.copy_buffer_to_buffer(&output, 0, &staging, 0, 32);
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        staging.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        let mapped = staging.slice(..).get_mapped_range();
        let out: Vec<f32> = mapped
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes(c.try_into().unwrap()))
            .collect();
        drop(mapped);
        staging.unmap();
        out
    };
    let mut buffers = SceneBuffers::new_with_water_capability(&device, true);
    assert_eq!(read(&buffers), vec![0.; 8]);
    let mut water = [0.; 32];
    water[w::HDR_VERSION] = w::VERSION as f32;
    water[w::HDR_ENABLED] = 1.;
    water[w::HDR_RADIUS] = 20.;
    water[w::HDR_IOR] = 1.333;
    water[w::HDR_EAST_X] = 1.;
    water[w::HDR_UP_Y] = 1.;
    water[w::HDR_SOUTH_Z] = 1.;
    water[w::HDR_WIND_DIR_X] = 1.;
    water[w::HDR_SURFACE_ITERATIONS] = w::DEFAULT_SURFACE_ITERATIONS as f32;
    water[w::HDR_ORIGIN_X] = 7.;
    buffers
        .upload_terrain(&device, &queue, &patch(1, 3.))
        .unwrap();
    buffers.upload_water(&queue, &water).unwrap();
    assert!(buffers.terrain_enabled() && buffers.water_enabled());
    let rebase = |buffers: &SceneBuffers, shift| {
        let mut encoder = device.create_command_encoder(&Default::default());
        buffers.encode_surface_rebase(&device, &mut encoder, shift)?;
        queue.submit([encoder.finish()]);
        Ok::<(), String>(())
    };
    rebase(&buffers, [1., 0., 0.]).unwrap();
    assert_eq!(read(&buffers), [1., 4., -999., 2., 1., 8., 1., 20.]);
    rebase(&buffers, [2., 0., 0.]).unwrap();
    assert_eq!(read(&buffers), [1., 5., -999., 2., 1., 9., 1., 20.]);
    assert!(rebase(&buffers, [f64::NAN, 0., 0.]).is_err());
    assert_eq!(read(&buffers), [1., 5., -999., 2., 1., 9., 1., 20.]);
    let small = buffers.terrain_buffer.size();
    let mut grown = patch(4, -4.);
    grown[t::HDR_MIN_Y] = 9.;
    grown[t::HDR_MAX_Y] = 9.;
    grown[t::HEADER_FLOATS..].fill(9.);
    buffers.upload_terrain(&device, &queue, &grown).unwrap();
    assert!(buffers.terrain_buffer.size() > small);
    assert_eq!(read(&buffers), [1., -4., -999., 9., 1., 9., 4., 20.]);
    let large = buffers.terrain_buffer.size();
    buffers
        .upload_terrain(&device, &queue, &patch(1, 3.))
        .unwrap();
    assert_eq!(buffers.terrain_buffer.size(), large);
    assert_eq!(read(&buffers), [1., 3., -999., 2., 1., 9., 1., 20.]);
    let a = patch(2, 3.);
    let b = patch(1, -4.);
    let mut collection = vec![0.; t::HEADER_FLOATS];
    collection[t::HDR_VERSION] = t::VERSION_2 as f32;
    collection[t::HDR_ENABLED] = 1.;
    collection[t::DIR_PATCH_COUNT] = 2.;
    collection[t::DIR_OFFSET_BASE] = collection.len() as f32;
    collection.extend(a);
    collection[t::DIR_OFFSET_BASE + 1] = collection.len() as f32;
    collection.extend(b);
    collection[t::DIR_USED_FLOAT_COUNT] = collection.len() as f32;
    buffers
        .upload_terrain(&device, &queue, &collection)
        .unwrap();
    rebase(&buffers, [7., 0., 0.]).unwrap();
    let expected = vec![1., 10., 3., 2., 1., 14., 2., 20.];
    assert_eq!(read(&buffers), expected);
    let previous = buffers.terrain_buffer.clone();
    collection[t::DIR_OFFSET_BASE + 1] = 0.;
    assert!(buffers
        .upload_terrain(&device, &queue, &collection)
        .is_err());
    assert_eq!(buffers.terrain_buffer, previous);
    assert_eq!(read(&buffers), expected);
    let mut invalid_water = water;
    invalid_water[w::HDR_IOR] = 0.;
    assert!(buffers.upload_water(&queue, &invalid_water).is_err());
    assert_eq!(read(&buffers), expected);
    let mut dry = SceneBuffers::new_with_water_capability(&device, false);
    assert!(dry.upload_water(&queue, &water).is_err());
    assert!(!dry.water_enabled());
    let stereo_readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("two-view-surface-readback"),
        size: 64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("two-view-shared-surface-bindings"),
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: buffers.terrain_buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: buffers.water_buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: output.as_entire_binding(),
            },
        ],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    for (view, shift) in [101., 202.].into_iter().enumerate() {
        buffers
            .encode_surface_rebase(&device, &mut encoder, [shift, 0., 0.])
            .unwrap();
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(1, 1, 1);
        }
        encoder.copy_buffer_to_buffer(&output, 0, &stereo_readback, view as u64 * 32, 32);
    }
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    stereo_readback
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| {
            tx.send(r).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = stereo_readback.slice(..).get_mapped_range();
    let both: Vec<f32> = mapped
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes(c.try_into().unwrap()))
        .collect();
    assert_eq!(
        both,
        [1., 104., 97., 2., 1., 108., 2., 20., 1., 205., 198., 2., 1., 209., 2., 20.]
    );
    drop(mapped);
    stereo_readback.unmap();
    buffers.upload_terrain(&device, &queue, &[0.; 32]).unwrap();
    buffers.upload_water(&queue, &[0.; 32]).unwrap();
    assert!(!buffers.terrain_enabled() && !buffers.water_enabled());
    rebase(&buffers, [5., 0., 0.]).unwrap();
    assert_eq!(read(&buffers), vec![0.; 8]);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("surface upload/grow/shrink/V2/rebase/rejection/disable GPU controls PASS");
}
