//! Full posed mesh: production continuous-line prototype versus independent point rays.
use crate::character::{bvh::Bvh, pose::Pose, Character};
use wgpu::util::DeviceExt;

fn read(device: &wgpu::Device, buffer: &wgpu::Buffer) -> Vec<u8> {
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| tx.send(r).unwrap());
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let data = buffer.slice(..).get_mapped_range().to_vec();
    buffer.unmap();
    data
}

#[test]
#[ignore = "Explicit full-mesh continuous line integral GPU gate; AIR_GPU_BACKEND required"]
fn character_line_integral_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..wgpu::InstanceDescriptor::from_env_or_default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&Default::default())).unwrap();
    println!("Line traversal: {:?}", adapter.get_info());
    assert!(adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY));
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: wgpu::Features::TIMESTAMP_QUERY,
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    check_line_controls(&device, &queue);
    let script = "import fs from 'node:fs';import vm from 'node:vm';const c=vm.createContext({window:{}});vm.runInContext(fs.readFileSync('shaders/webgpu/ray-character.js','utf8'),c);process.stdout.write(c.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL());";
    let source = std::process::Command::new("node")
        .args(["--input-type=module", "-e", script])
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .output()
        .unwrap();
    assert!(
        source.status.success(),
        "{}",
        String::from_utf8_lossy(&source.stderr)
    );
    let source = String::from_utf8(source.stdout).unwrap();
    let helpers = &source[source.find("fn characterClipEmitter(").unwrap()
        ..source.find("fn characterShadowHitDistance(").unwrap()];
    let triangle = &source[source.find("fn intersectTriangle(").unwrap()
        ..source.find("fn applyCharacterNormal(").unwrap()];
    let mesh = Character::load(&super::textures::project_root().join("assets/character/baked-v5"))
        .unwrap();
    let mut pose = Pose::new(&mesh);
    let mut bvh = Bvh::new(&mesh.positions, &mesh.indices);
    let mut positions = Vec::new();
    let shader = format!(
        r#"
@group(0) @binding(0) var<storage,read> characterTris: array<f32>;
@group(0) @binding(1) var<storage,read_write> results: array<f32>;
{helpers}
{triangle}
fn receiver(id: u32) -> vec3f {{
  return vec3f((f32(id%64u)+0.5)/64.0*4.0-2.0,0.002,(f32(id/64u)+0.5)/64.0*4.0-2.0);
}}
@compute @workgroup_size(64)
fn analytic(@builtin(global_invocation_id) id: vec3u) {{
  if (id.x>=4096u) {{ return; }}
  results[id.x]=characterBvhLineVisibility(receiver(id.x),vec3f(-3,4,1),vec3f(3,4,1),{nodes},{base},0.02);
}}
@compute @workgroup_size(64)
fn reference(@builtin(global_invocation_id) id: vec3u) {{
  if (id.x>=4096u) {{ return; }}
  let ro=receiver(id.x); var visible=0.0; var total=0.0;
  for(var i=0; i<1024; i++) {{
    let toLight=vec3f(-3.0+6.0*(f32(i)+0.5)/1024.0,4.0,1.0)-ro;
    let d=length(toLight); let w=1.0/(d*d); total+=w;
    if(characterBvhHit(ro,toLight/d,d,{nodes},{base})<0.0) {{ visible+=w; }}
  }}
  results[id.x]=visible/total;
}}
"#,
        nodes = bvh.node_count(),
        base = bvh.triangle_offset()
    );
    let pipelines: Vec<_> = [(&shader, "analytic"), (&shader, "reference")]
        .into_iter()
        .map(|(source, entry)| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(entry),
                source: wgpu::ShaderSource::Wgsl(source.clone().into()),
            });
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: None,
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        })
        .collect();
    let geometry = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("posed-line-mesh"),
        size: (bvh.data.len() * 4) as u64,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("poisoned-line-output"),
        contents: bytemuck::cast_slice(&vec![f32::NAN; 4096]),
        usage: wgpu::BufferUsages::STORAGE
            | wgpu::BufferUsages::COPY_SRC
            | wgpu::BufferUsages::COPY_DST,
    });
    let query = device.create_query_set(&wgpu::QuerySetDescriptor {
        label: Some("line-traversal-time"),
        ty: wgpu::QueryType::Timestamp,
        count: 2,
    });
    let resolved = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 16,
        usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 4096 * 4 + 16,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let groups: Vec<_> = pipelines
        .iter()
        .map(|p| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &p.get_bind_group_layout(0),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: geometry.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: output.as_entire_binding(),
                    },
                ],
            })
        })
        .collect();
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    for (clip, time) in [("idle", 0.37), ("running", 0.2), ("jumping", 0.4)] {
        pose.sample(&mesh, clip, time, true).unwrap();
        pose.positions(&mesh, &mut positions);
        let lo: [f32; 3] =
            std::array::from_fn(|k| positions.iter().map(|p| p[k]).fold(f32::INFINITY, f32::min));
        let hi: [f32; 3] = std::array::from_fn(|k| {
            positions
                .iter()
                .map(|p| p[k])
                .fold(f32::NEG_INFINITY, f32::max)
        });
        let mut model = [0.; 16];
        for k in [0, 5, 10, 15] {
            model[k] = 1.;
        }
        model[12] = -(lo[0] + hi[0]) * 0.5;
        model[13] = -lo[1];
        model[14] = -(lo[2] + hi[2]) * 0.5;
        bvh.refit(&positions, &mesh.uvs, &model);
        queue.write_buffer(&geometry, 0, bytemuck::cast_slice(&bvh.data));
        let mut masks = Vec::new();
        // Repeat the integral after the independent reference to bound clock drift.
        for variant in [0, 1, 0] {
            let repetitions = if variant == 1 { 1 } else { 7 };
            let mut times = Vec::new();
            let mut mask = Vec::new();
            for repetition in 0..repetitions {
                queue.write_buffer(&output, 0, bytemuck::cast_slice(&vec![f32::NAN; 4096]));
                let mut encoder = device.create_command_encoder(&Default::default());
                {
                    let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                        label: Some("line-traversal"),
                        timestamp_writes: Some(wgpu::ComputePassTimestampWrites {
                            query_set: &query,
                            beginning_of_pass_write_index: Some(0),
                            end_of_pass_write_index: Some(1),
                        }),
                    });
                    pass.set_pipeline(&pipelines[variant]);
                    pass.set_bind_group(0, &groups[variant], &[]);
                    pass.dispatch_workgroups(64, 1, 1);
                }
                encoder.resolve_query_set(&query, 0..2, &resolved, 0);
                encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, 4096 * 4);
                encoder.copy_buffer_to_buffer(&resolved, 0, &readback, 4096 * 4, 16);
                queue.submit([encoder.finish()]);
                let bytes = read(&device, &readback);
                mask = bytemuck::cast_slice::<u8, f32>(&bytes[..4096 * 4]).to_vec();
                let stamps: &[u64] = bytemuck::cast_slice(&bytes[4096 * 4..]);
                if repetition >= 2 {
                    times.push(
                        (stamps[1] - stamps[0]) as f64 * f64::from(queue.get_timestamp_period())
                            / 1e6,
                    );
                }
            }
            times.sort_by(f64::total_cmp);
            if !times.is_empty() {
                println!(
                    "{clip} variant{variant}: GPU median {:.4}ms max {:.4}ms",
                    times[times.len() / 2],
                    times.last().unwrap()
                );
            }
            assert!(mask
                .iter()
                .all(|v| v.is_finite() && *v >= 0. && *v <= 1.000002));
            masks.push(mask);
        }
        let mut reference_error = 0.0f32;
        for i in 0..4096 {
            reference_error = reference_error.max((masks[0][i] - masks[1][i]).abs());
            assert_eq!(
                masks[0][i].to_bits(),
                masks[2][i].to_bits(),
                "reverse integral changed"
            );
        }
        println!("{clip}: reference max delta{reference_error}");
        assert!(reference_error < 0.006, "{clip} reference mismatch");
        assert!(masks[0].iter().filter(|v| **v < 0.99).count() > 50);
    }
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
}

fn check_line_controls(device: &wgpu::Device, queue: &wgpu::Queue) {
    let script="import fs from 'node:fs';import vm from 'node:vm';const c=vm.createContext({window:{}});vm.runInContext(fs.readFileSync('shaders/webgpu/ray-line-lights.js','utf8'),c);const s=c.window.EngineShaderChunks.webgpuRay.createRayLineLightShadingWGSL();process.stdout.write(s.slice(s.indexOf('fn lineLightIrradiance('),s.indexOf('fn shadeLineLights(')));";
    let result = std::process::Command::new("node")
        .args(["--input-type=module", "-e", script])
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .output()
        .unwrap();
    assert!(result.status.success());
    let function = String::from_utf8(result.stdout).unwrap();
    let cases: Vec<[f32; 4]> = vec![
        [0., 3., 1., 0.],
        [0., 0., 0., 0.], // disabled global shadows, opaque blockers
        [1., 3., 0., 0.],
        [0., 0., 0., 0.], // pass-local shadows disabled
        [1., 3., 1., 0.],
        [1., 1., 0., 0.], // sphere fully blocks, skip box and mesh
        [1., 3., 1., 1.],
        [0., 1., 0., 0.], // box fully blocks, skip mesh
        [1., 3., 1., 0.25],
        [0.5, 0.75, 0., 0.], // partial factors retain order/energy
        [1., 3., 1., 1.],
        [1., 1., 0., 0.], // fully visible
        [1., 2., 1., 1.],
        [1., 1., 0.4, 0.], // existing three-sample mode
        [1., 0., 1., 1.],
        [1., 1., 0.6, 0.], // existing one-sample mode
        [0., 2., 1., 0.],
        [0., 0., 0., 0.],
        [0.5, 3., 1., 1.],
        [1., 0.5, 0., 0.], // enable boundary
        [0.499, 3., 1., 0.],
        [0., 0., 0., 0.],
        [1., 3., 0.5, 0.],
        [0., 0., 0., 0.], // local permission boundary
        [1., 2.5, 1., 1.],
        [1., 1., 0.4, 0.], // method boundary
    ];
    let mut outputs = Vec::new();
    for variant in 0..3 {
        let selected = match variant {
            1 => function.replace(
                "allowShadows > 0.5 && u.flags0.y >= 0.5",
                "allowShadows > 0.5",
            ),
            2 => function.replace("if (visibility > 0.0)", "if (true)"),
            _ => function.clone(),
        };
        let shader = format!(
            r#"
struct Uniforms {{ flags0: vec4f }}
var<private> u: Uniforms;
var<private> values: vec4f;
var<private> calls: vec4u;
@group(0) @binding(0) var<storage,read> cases: array<vec4f>;
@group(0) @binding(1) var<storage,read_write> results: array<vec4f>;
fn closestPointOnLineSegment(p:vec3f,a:vec3f,b:vec3f)->vec3f {{ return a+(b-a)*clamp(dot(p-a,b-a)/dot(b-a,b-a),0.0,1.0); }}
fn sphereLineLightVisibilityAnalytic(p:vec3f,a:vec3f,b:vec3f)->f32 {{ calls.x++;return values.x; }}
fn boxLineLightVisibilityAnalytic(p:vec3f,n:vec3f,a:vec3f,b:vec3f,r:f32)->f32 {{ calls.y++;return values.y; }}
fn characterLineLightVisibilityAnalytic(p:vec3f,n:vec3f,a:vec3f,b:vec3f)->f32 {{ calls.z++;return values.z; }}
fn lineLightSampleVisibility(p:vec3f,n:vec3f,l:vec3f)->f32 {{ calls.w++;return values.w; }}
{selected}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {{
 if(id.x>=arrayLength(&cases)/2u) {{return;}}
 let c=cases[id.x*2u];let v=cases[id.x*2u+1u];
 u.flags0=vec4f(0,c.x,c.y,0);values=vec4f(c.w,v.x,v.y,v.z);calls=vec4u(0);
 results[id.x*2u]=vec4f(lineLightIrradiance(vec3f(0),vec3f(0,1,0),vec3f(-1,2,0),vec3f(1,2,0),vec3f(1,0.5,0.25),0.05,c.z),1);
 results[id.x*2u+1u]=vec4f(calls);
}}
"#
        );
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("line-controls"),
            source: wgpu::ShaderSource::Wgsl(shader.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: None,
            layout: None,
            module: &module,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });
        let input = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: None,
            contents: bytemuck::cast_slice(&cases),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let bytes = (cases.len() * 16) as u64;
        let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: None,
            contents: bytemuck::cast_slice(&vec![f32::NAN; cases.len() * 4]),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        });
        let rb = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: bytes,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: input.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: output.as_entire_binding(),
                },
            ],
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut p = encoder.begin_compute_pass(&Default::default());
            p.set_pipeline(&pipeline);
            p.set_bind_group(0, &group, &[]);
            p.dispatch_workgroups(1, 1, 1);
        }
        encoder.copy_buffer_to_buffer(&output, 0, &rb, 0, bytes);
        queue.submit([encoder.finish()]);
        outputs.push(bytemuck::cast_slice::<u8, [f32; 4]>(&read(device, &rb)).to_vec());
    }
    for i in 0..cases.len() / 2 {
        let c = cases[i * 2];
        let v = cases[i * 2 + 1];
        let mut calls = [0.; 4];
        let visibility = if c[0] < 0.5 || c[2] <= 0.5 {
            1.
        } else if c[1] > 2.5 {
            calls[0] = 1.;
            let mut value = c[3];
            if value > 0. {
                calls[1] = 1.;
                value *= v[0];
            }
            if value > 0. {
                calls[2] = 1.;
                value *= v[1];
            }
            value
        } else {
            calls[3] = if c[1] > 1.5 { 3. } else { 1. };
            v[2]
        };
        let factor = 0.1 / std::f64::consts::PI * 0.5_f64.atan() * f64::from(visibility);
        for channel in 0..3 {
            let got = outputs[0][i * 2][channel];
            let expected = factor * [1., 0.5, 0.25][channel];
            assert!(
                got.is_finite() && (f64::from(got) - expected).abs() < 1e-6,
                "control{i} RGB{channel}"
            );
        }
        assert_eq!(outputs[0][i * 2 + 1], calls, "control{i} calls");
    }
    assert_ne!(
        outputs[0][0], outputs[1][0],
        "missing global gate mutant escaped"
    );
    assert_ne!(
        outputs[0][5], outputs[2][5],
        "redundant occlusion query mutant escaped"
    );
    println!("PASS13 actual line-irradiance controls, RGB/call counts + two negative mutations");
}
