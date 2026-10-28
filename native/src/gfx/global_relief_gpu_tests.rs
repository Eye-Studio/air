use super::{
    global_relief, instance,
    pro_trace::ProTracePass,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    textures::SceneTextures,
    uniforms::{FrameState, ViewState},
};

#[derive(serde::Deserialize)]
struct Site {
    latitude: f64,
    longitude: f64,
    height: f64,
}

fn probe_seam(device: &wgpu::Device, queue: &wgpu::Queue, buffers: &SceneBuffers) {
    use wgpu::util::DeviceExt;
    let source = format!(
        "{}\n{}",
        ShaderProfile::WorldDry.trace_source().unwrap(),
        r#"
@group(0) @binding(19) var<storage,read_write> probeOut:array<f32>;
@compute @workgroup_size(1) fn seamProbe() {
  let width=i32(globalRelief[2]);let height=i32(globalRelief[3]);
  let left=-i32(globalRelief[1]);
  probeOut[0]=f32(globalReliefWrapX(left,width));
  probeOut[1]=globalReliefTexel(left,533,width,height);
  probeOut[2]=globalReliefTexel(0,533,width,height);
  probeOut[3]=globalReliefCoarseHeight(1.0,180.0);
  probeOut[4]=globalReliefCoarseHeight(1.0,-180.0);
}
"#
    );
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("shared-relief-seam-probe"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("relief-seam-probe"),
        layout: None,
        module: &module,
        entry_point: Some("seamProbe"),
        compilation_options: Default::default(),
        cache: None,
    });
    let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("relief-seam-output"),
        contents: &[0; 32],
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
    });
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("relief-seam-readback"),
        size: 32,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 18,
                resource: buffers.global_relief_buffer().as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 19,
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
    encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, 32);
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    readback
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            tx.send(result).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let values = readback.slice(..).get_mapped_range();
    println!(
        "Shared seam probe [wrap,left,right,+180,-180]: {:?}",
        bytemuck::cast_slice::<u8, f32>(&values[..20])
    );
    let observed = bytemuck::cast_slice::<u8, f32>(&values[..20]);
    assert_eq!(
        observed[0], 2159.,
        "Negative longitude seam wraps to final column"
    );
    assert!((observed[3] - observed[4]).abs() < 0.01);
    drop(values);
    readback.unmap();
}

#[test]
#[ignore = "Explicit native production global-relief trace on DX12/Vulkan"]
fn native_global_relief_trace_gpu() {
    let _ = env_logger::try_init();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .unwrap();
    println!("Global relief compiler: {:?}", setup.compiler_note);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("Native planetary GPU adapter");
    println!("Global relief adapter: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
    let pass = pollster::block_on(ProTracePass::new_for_profile(
        &device,
        ShaderProfile::WorldDry,
    ))
    .expect("Production global-relief trace pipeline");
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let textures = SceneTextures::minimal(&device, &queue);
    let mut buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers
        .upload_global_relief(&device, global_relief::overview())
        .unwrap();
    probe_seam(&device, &queue, &buffers);
    buffers.upload(&queue, &crate::scene::pack_scene_gpu(&[], &[], &[]));
    let targets = pass.create_targets(&device, 1, 1).unwrap();
    let frame = FrameState {
        render_width: 1.,
        render_height: 1.,
        fov: 55.,
        aperture: 0.,
        enable_aa: 0.,
        enable_atmosphere: 0.,
        ..Default::default()
    };
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("global-relief-trace-readback"),
        size: 256,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let sites: Vec<Site> = serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/planet-overview-samples.json"
    )))
    .unwrap();
    let mut changed = 0;
    let mut occluded = 0;
    for site in &sites {
        let p = site.latitude.to_radians();
        let l = site.longitude.to_radians();
        let n = [p.cos() * l.sin(), p.sin(), p.cos() * l.cos()];
        let view = ViewState {
            orbital_coordinates: None,
            ray_y_sign: -1.,
            coverage_sample_index: 0,
            resolution_width: 1.,
            resolution_height: 1.,
            eye_offset_x: 0.,
            cam_pos: [0.; 3],
            cam_yaw: 0.,
            cam_pitch: 0.,
            cam_roll: 0.,
            body_center: n.map(|v| (-v * 6571000.) as f32),
            camera_height: 200000.,
            render_origin: [0.; 3],
            cam_forward: Some(n.map(|v| -v as f32)),
            cam_right: Some([l.cos() as f32, 0., -l.sin() as f32]),
            cam_up: Some([
                (-p.sin() * l.sin()) as f32,
                p.cos() as f32,
                (-p.sin() * l.cos()) as f32,
            ]),
        };
        let mut captures = Vec::new();
        for enabled in [false, true] {
            let packet = if enabled {
                global_relief::overview()
            } else {
                &[0.; 16]
            };
            buffers.upload_global_relief(&device, packet).unwrap();
            assert_eq!(buffers.global_relief_enabled(), enabled);
            let snapshot = pass
                .capture_view(&device, &frame, &view, &buffers, &textures)
                .unwrap();
            let mut encoder = device.create_command_encoder(&Default::default());
            pass.encode(&mut encoder, &snapshot, &targets).unwrap();
            encoder.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo {
                    texture: &targets.textures()[0],
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                wgpu::TexelCopyBufferInfo {
                    buffer: &readback,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(256),
                        rows_per_image: Some(1),
                    },
                },
                wgpu::Extent3d {
                    width: 1,
                    height: 1,
                    depth_or_array_layers: 1,
                },
            );
            queue.submit([encoder.finish()]);
            let (tx, rx) = std::sync::mpsc::channel();
            readback
                .slice(..)
                .map_async(wgpu::MapMode::Read, move |value| {
                    tx.send(value).unwrap();
                });
            device.poll(wgpu::Maintain::Wait);
            rx.recv().unwrap().unwrap();
            let mapped = readback.slice(..).get_mapped_range();
            let hit: Vec<f32> = mapped[..16]
                .chunks_exact(4)
                .map(|v| f32::from_le_bytes(v.try_into().unwrap()))
                .collect();
            assert!(hit.iter().all(|v| v.is_finite()));
            captures.push(hit[3] as f64);
            drop(mapped);
            readback.unmap();
        }
        let observed = captures[0] - captures[1];
        if site.latitude == 0. {
            // The ordinary production world includes the equatorial glass tube.
            // At its centerline the first hit is its wall, not the planet below.
            assert!(captures[0] > 100. && captures[0] < 150.);
            assert!(observed.abs() < 0.01);
            occluded += 1;
            continue;
        }
        assert!(
            (observed - site.height).abs() < 2.,
            "lat/lon={}/{}: {:?}, observed={}, expected={}",
            site.latitude,
            site.longitude,
            captures,
            observed,
            site.height
        );
        if observed.abs() > 100. {
            changed += 1;
        }
    }
    assert!(changed >= 8, "Nonvacuous terrain-vs-sphere control");
    assert_eq!(occluded, 4, "Equatorial tube occlusion controls");
    let mut invalid = global_relief::overview().to_vec();
    invalid[0] = 2.;
    let before = buffers.global_relief_buffer();
    let size = before.size();
    assert!(buffers.upload_global_relief(&device, &invalid).is_err());
    assert!(buffers.global_relief_enabled());
    assert_eq!(buffers.global_relief_buffer().size(), size);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("Production slot18 trace: {} sites, {} planetary rays, {} nonflat controls, {} tube-occlusion controls passed",
        sites.len(), sites.len() - occluded, changed, occluded);
}
