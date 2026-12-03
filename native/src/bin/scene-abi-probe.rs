//! Executes native packet uploads through the canonical WGSL structure layouts.
//! No game window, scene rendering, frame-time or platform-parity claim.
#![allow(dead_code)]
#[path = "../world/mod.rs"]
mod world;
#[path = "../gfx/global_relief.rs"]
mod global_relief;

#[path = "../camera.rs"]
mod camera;
#[path = "../constants.rs"]
mod constants;
#[path = "../input.rs"]
mod input;
#[path = "../touch.rs"]
mod touch;
#[path = "../math.rs"]
mod math;
#[path = "../scene/mod.rs"]
mod scene;
#[cfg(feature = "native-jolt")]
#[path = "../physics/mod.rs"]
mod physics;
#[path = "../gfx/scene_buffers.rs"]
mod scene_buffers;
#[path = "../settings.rs"]
mod settings;
#[path = "../gfx/uniforms.rs"]
mod uniforms;

use std::error::Error;
use wgpu::util::DeviceExt;

fn shader() -> Result<String, Box<dyn Error>> {
    let source = include_str!(concat!(env!("OUT_DIR"), "/air-shaders/ray.wgsl"));
    let abi: serde_json::Value =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/air-shaders/ray-scene-abi.json")))?;
    let mut result = String::new();
    for name in ["FrameUniforms", "Sphere", "BoxPrim", "LineLightPrim"] {
        let marker = format!("struct {name} {{");
        let start = source.find(&marker).ok_or("Missing shared structure")?;
        let end = start
            + source[start..]
                .find('}')
                .ok_or("Unclosed shared structure")?
            + 1;
        result.push_str(&source[start..end]);
        result.push('\n');
    }
    result.push_str(&format!(
        "
@group(0) @binding(0) var<uniform> u:FrameUniforms;
@group(0) @binding(1) var<storage,read> spheres:array<Sphere,{}>;
@group(0) @binding(6) var<storage,read> boxes:array<BoxPrim>;
@group(0) @binding(12) var<storage,read> lights:array<LineLightPrim>;
@group(1) @binding(0) var<storage,read_write> result:array<vec4f>;
@compute @workgroup_size(1) fn checkSceneAbi() {{\n",
        constants::MAX_SPHERES
    ));
    let mut slot = 0;
    for (name, owner, count) in [
        ("FrameUniforms", "u", 1),
        ("Sphere", "spheres", constants::MAX_SPHERES),
        ("BoxPrim", "boxes", constants::MAX_BOXES),
        ("LineLightPrim", "lights", constants::MAX_LINE_LIGHTS),
    ] {
        for i in 0..count {
            for member in abi["structs"][name]["members"]
                .as_array()
                .ok_or("Missing ABI members")?
            {
                let field = member["name"].as_str().ok_or("Missing ABI field")?;
                let target = if name == "FrameUniforms" {
                    owner.to_string()
                } else {
                    format!("{owner}[{i}]")
                };
                result.push_str(&format!("result[{slot}]={target}.{field};\n"));
                slot += 1;
            }
        }
    }
    result.push('}');
    Ok(result)
}

fn main() -> Result<(), Box<dyn Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let backend = match args.as_slice() {
        [] => wgpu::Backends::VULKAN,
        [name] if name == "vulkan" => wgpu::Backends::VULKAN,
        [name] if name == "dx12" => wgpu::Backends::DX12,
        _ => return Err("Usage: scene-abi-probe [vulkan|dx12]".into()),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("No GPU adapter")?;
    println!(
        "backend={:?} adapter={}",
        adapter.get_info().backend,
        adapter.get_info().name
    );
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))?;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("canonical-scene-abi"),
        source: wgpu::ShaderSource::Wgsl(shader()?.into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("scene-abi-check"),
        layout: None,
        module: &module,
        entry_point: Some("checkSceneAbi"),
        compilation_options: Default::default(),
        cache: None,
    });
    let spheres = [
        scene::SphereInstance {
            center: [1.0, 2.0, 3.0],
            radius: 4.0,
            color: [0.25, 0.5, 0.75],
            reflectivity: 0.5,
            roughness: 0.25,
            emission: 2.0,
        },
        scene::SphereInstance {
            center: [11.0, 12.0, 13.0],
            radius: 14.0,
            color: [0.75, 0.5, 0.25],
            reflectivity: 0.25,
            roughness: 0.5,
            emission: 3.0,
        },
    ];
    let boxes = [scene::BoxInstance {
        center: [5.0, 6.0, 7.0],
        axis_x: [1.0, 0.0, 0.0],
        axis_y: [0.0, 1.0, 0.0],
        axis_z: [0.0, 0.0, 1.0],
        half: [2.0, 3.0, 4.0],
        color: [0.1, 0.2, 0.3],
        reflectivity: 0.2,
        roughness: 0.4,
        material_type: 2.0,
    }];
    let lights = [scene::LineLightInstance {
        p0: [-2.0, 8.0, -9.0],
        p1: [2.0, 8.0, -9.0],
        radius: 0.025,
        emission: 12.0,
        color: [1.0, 0.75, 0.5],
    }];
    let packet =
        scene::pack_scene_gpu(&spheres, &boxes, &lights).shifted_by([101.0, -202.0, 303.0]);
    let buffers = scene_buffers::SceneBuffers::new(&device);
    buffers.upload(&queue, &packet);
    let frame = uniforms::FrameState {
        sphere_count: 2.0,
        box_count: 1.0,
        line_light_count: 1.0,
        time: 12.5,
        ..Default::default()
    };
    let view = uniforms::ViewState {
        orbital_coordinates:None,
        ray_y_sign: 1.0,
        coverage_sample_index: 0,
        resolution_width: 320.0,
        resolution_height: 180.0,
        eye_offset_x: 0.0,
        cam_pos: [1.0, 2.0, 3.0],
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0, -6_371_000.0, 0.0],
        camera_height: 2.0,
        render_origin: [-101.0, 202.0, -303.0],
        cam_forward: Some([0.0, 0.0, -1.0]),
        cam_right: Some([1.0, 0.0, 0.0]),
        cam_up: Some([0.0, 1.0, 0.0]),
    };
    let mut words = vec![f32::NAN; constants::UNIFORM_BUFFER_SIZE / 4];
    uniforms::write_uniforms(&mut words, &frame, &view);
    let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("native-packed-frame"),
        contents: bytemuck::cast_slice(&words),
        usage: wgpu::BufferUsages::UNIFORM,
    });
    let expected = [
        words,
        packet.sphere_data,
        packet.box_data,
        packet.line_light_data,
    ]
    .concat();
    let size = (expected.len() * 4) as u64;
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("abi-result"),
        size,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let read = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("abi-readback"),
        size,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let layout = pipeline.get_bind_group_layout(0);
    let bind = |u: &wgpu::Buffer, s: &wgpu::Buffer| {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("native-packed-scene"),
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: u.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: s.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 6,
                    resource: buffers.box_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 12,
                    resource: buffers.line_light_buffer.as_entire_binding(),
                },
            ],
        })
    };
    let scene_group = bind(&uniform, &buffers.sphere_buffer);
    let output_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("abi-output"),
        layout: &pipeline.get_bind_group_layout(1),
        entries: &[wgpu::BindGroupEntry {
            binding: 0,
            resource: output.as_entire_binding(),
        }],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &scene_group, &[]);
        pass.set_bind_group(1, &output_group, &[]);
        pass.dispatch_workgroups(1, 1, 1);
    }
    encoder.copy_buffer_to_buffer(&output, 0, &read, 0, size);
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    read.slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv()??;
    let bytes = read.slice(..).get_mapped_range();
    let actual: &[f32] = bytemuck::cast_slice(&bytes);
    for (i, (a, b)) in actual.iter().zip(&expected).enumerate() {
        if !a.is_finite() || a.to_bits() != b.to_bits() {
            return Err(format!("ABI word{i}: {a} != {b}").into());
        }
    }
    // Explicit independent witness for the second record; the old48-byte host
    // stride would read its material/history as the following sphere center.
    let second =
        constants::scene_abi::frame_uniforms::FLOATS + constants::scene_abi::sphere::FLOATS;
    if actual[second..second + 4] != [112.0, -190.0, 316.0, 14.0] {
        return Err("Second sphere stride witness failed".into());
    }
    drop(bytes);
    read.unmap();
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.to_string().into());
    }
    for (name, bytes, usage) in [
        ("old400B-frame", 400, wgpu::BufferUsages::UNIFORM),
        (
            "old48B-spheres",
            (constants::MAX_SPHERES * 48) as u64,
            wgpu::BufferUsages::STORAGE,
        ),
    ] {
        let short = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(name),
            size: bytes,
            usage,
            mapped_at_creation: false,
        });
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let _invalid = if usage == wgpu::BufferUsages::UNIFORM {
            bind(&short, &buffers.sphere_buffer)
        } else {
            bind(&uniform, &short)
        };
        device.poll(wgpu::Maintain::Wait);
        if pollster::block_on(device.pop_error_scope()).is_none() {
            return Err(format!("Missing undersized-buffer rejection: {name}").into());
        }
        println!("PASS rejected {name}");
    }
    println!("PASS {} exact finite words read by shared WGSL types; two undersized-buffer controls; no rendered-frame claim",expected.len());
    Ok(())
}
