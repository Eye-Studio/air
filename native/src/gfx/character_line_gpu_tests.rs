//! Full posed mesh: production continuous-line prototype versus independent point rays.
use crate::character::{
    bvh::{
        indexed_bvh_query_harness::{
            harness_baked_v5_fixture_line_events, harness_baked_v5_fixture_rays,
            harness_baked_v5_gpu_fixture_windows, harness_build_indexed, harness_cpu_expectations,
            harness_layered_mesh, harness_legacy_data, harness_load_baked_v5_fixture,
            harness_fill_indexed_dynamic_contiguous, harness_pack_indexed,
            harness_pack_indexed_shared, harness_posed_bounds, harness_ray_probes,
            harness_refit_indexed, harness_refit_indexed_dynamic, BAKED_V5_DYNAMIC_BYTES,
            IndexedGpuBuffers, IndexedLineEventProbe, IndexedRayProbe,
        },
        Bvh,
    },
    pose::Pose,
    Character,
};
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

fn run_node_ray_character_loaders() -> (String, String) {
    let script_full = "import fs from 'node:fs';import vm from 'node:vm';const c=vm.createContext({window:{}});vm.runInContext(fs.readFileSync('shaders/webgpu/ray-character.js','utf8'),c);process.stdout.write(c.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL());";
    let script_indexed = "import fs from 'node:fs';import vm from 'node:vm';const c=vm.createContext({window:{}});vm.runInContext(fs.readFileSync('shaders/webgpu/ray-character.js','utf8'),c);process.stdout.write(c.window.EngineShaderChunks.webgpuRay.createRayCharacterIndexedShadowBvhQueryWGSL());";
    let full = std::process::Command::new("node")
        .args(["--input-type=module", "-e", script_full])
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .output()
        .expect("ray-character WGSL export");
  let indexed = std::process::Command::new("node")
        .args(["--input-type=module", "-e", script_indexed])
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .output()
        .expect("indexed shadow BVH query export");
    assert!(
        full.status.success(),
        "{}",
        String::from_utf8_lossy(&full.stderr)
    );
    assert!(
        indexed.status.success(),
        "{}",
        String::from_utf8_lossy(&indexed.stderr)
    );
    (
        String::from_utf8(full.stdout).unwrap(),
        String::from_utf8(indexed.stdout).unwrap(),
    )
}

fn load_character_bvh_query_wgsl() -> (String, String, String, String, String) {
    let (source, indexed_chunk) = run_node_ray_character_loaders();
    let query = source[source
        .find("fn characterBvhQuery(")
        .expect("characterBvhQuery")..source
        .find("fn characterBvhHit(")
        .expect("characterBvhHit")]
    .to_string();
    let hit = source[source
        .find("fn characterBvhHit(")
        .expect("characterBvhHit")..source
        .find("fn characterShadowHitDistance(")
        .expect("characterShadowHitDistance")]
    .to_string();
    let triangle = source[source
        .find("fn intersectTriangle(")
        .expect("intersectTriangle")..source
        .find("fn applyCharacterNormal(")
        .expect("applyCharacterNormal")]
    .to_string();
    let line_helpers = source[source
        .find("fn characterClipEmitter(")
        .expect("characterClipEmitter")..source
        .find("fn characterBvhQuery(")
        .expect("characterBvhQuery")]
    .to_string();
    (query, hit, triangle, line_helpers, indexed_chunk)
}

fn indexed_bvh_query_shader(
    query: &str,
    hit: &str,
    triangle: &str,
    line_helpers: &str,
    indexed_chunk: &str,
    nodes: i32,
    tri_base: i32,
) -> String {
    format!(
        r#"
struct RayCase {{ ro: vec4f, rd: vec4f, pad0: vec4f, pad1: vec4f, }}
struct LineCase {{ ro: vec4f, light_a: vec4f, light_b: vec4f, }}
@group(0) @binding(0) var<storage, read> cases: array<RayCase>;
@group(0) @binding(1) var<storage, read> line_cases: array<LineCase>;
@group(0) @binding(2) var<storage, read_write> outputs: array<vec4f>;
@group(0) @binding(3) var<storage, read> characterTris: array<f32>;
@group(0) @binding(4) var<storage, read_write> line_outputs: array<vec4f>;
{triangle}
{line_helpers}
{query}
{hit}
{indexed}
fn centerHitLegacy(ro: vec3f, a: vec3f, b: vec3f, nodes: i32, triBase: i32) -> f32 {{
  let c = (a + b) * 0.5;
  let toLight = c - ro;
  let d = length(toLight);
  if (d <= 0.001) {{ return 1.0; }}
  return select(0.0, 1.0, characterBvhHit(ro, toLight / d, d, nodes, triBase) < 0.0);
}}
fn centerHitIndexed(ro: vec3f, a: vec3f, b: vec3f, nodes: i32) -> f32 {{
  let c = (a + b) * 0.5;
  let toLight = c - ro;
  let d = length(toLight);
  if (d <= 0.001) {{ return 1.0; }}
  return select(0.0, 1.0, indexedCharacterBvhHit(ro, toLight / d, d, nodes) < 0.0);
}}
@compute @workgroup_size(64)
fn legacy(@builtin(global_invocation_id) id: vec3u) {{
  if (id.x >= arrayLength(&cases)) {{ return; }}
  let c = cases[id.x];
  let nearest = characterBvhQuery(c.ro.xyz, c.rd.xyz, c.ro.w, {nodes}, {tri_base}, false);
  let anyHit = characterBvhQuery(c.ro.xyz, c.rd.xyz, c.ro.w, {nodes}, {tri_base}, true);
  outputs[id.x] = vec4f(select(0.0, 1.0, nearest > 0.0), nearest, select(0.0, 1.0, anyHit > 0.0), anyHit);
}}
@compute @workgroup_size(64)
fn indexed(@builtin(global_invocation_id) id: vec3u) {{
  if (id.x >= arrayLength(&cases)) {{ return; }}
  let c = cases[id.x];
  let nodes = i32(characterTris[1]);
  let nearest = indexedCharacterBvhQuery(c.ro.xyz, c.rd.xyz, c.ro.w, nodes, false);
  let anyHit = indexedCharacterBvhQuery(c.ro.xyz, c.rd.xyz, c.ro.w, nodes, true);
  outputs[id.x] = vec4f(select(0.0, 1.0, nearest > 0.0), nearest, select(0.0, 1.0, anyHit > 0.0), anyHit);
}}
@compute @workgroup_size(64)
fn line_legacy(@builtin(global_invocation_id) id: vec3u) {{
  if (id.x >= arrayLength(&line_cases)) {{ return; }}
  let c = line_cases[id.x];
  let nodes = {nodes};
  let analytic = characterBvhLineVisibility(c.ro.xyz, c.light_a.xyz, c.light_b.xyz, nodes, {tri_base}, c.ro.w);
  let hitVis = centerHitLegacy(c.ro.xyz, c.light_a.xyz, c.light_b.xyz, nodes, {tri_base});
  line_outputs[id.x] = vec4f(analytic, hitVis, 0.0, 0.0);
}}
@compute @workgroup_size(64)
fn line_indexed(@builtin(global_invocation_id) id: vec3u) {{
  if (id.x >= arrayLength(&line_cases)) {{ return; }}
  let c = line_cases[id.x];
  let nodes = i32(characterTris[1]);
  let analytic = indexedCharacterBvhLineVisibility(c.ro.xyz, c.light_a.xyz, c.light_b.xyz, nodes, c.ro.w);
  let hitVis = centerHitIndexed(c.ro.xyz, c.light_a.xyz, c.light_b.xyz, nodes);
  line_outputs[id.x] = vec4f(analytic, hitVis, 0.0, 0.0);
}}
"#,
        triangle = triangle,
        line_helpers = line_helpers,
        query = query,
        hit = hit,
        indexed = indexed_chunk,
        nodes = nodes,
        tri_base = tri_base,
    )
}

fn f32_line_cases(events: &[IndexedLineEventProbe]) -> Vec<f32> {
    let mut flat = Vec::with_capacity(events.len() * 12);
    for e in events {
        flat.extend([e.ro[0], e.ro[1], e.ro[2], e.physical_radius]);
        flat.extend([e.light_a[0], e.light_a[1], e.light_a[2], 0.0]);
        flat.extend([e.light_b[0], e.light_b[1], e.light_b[2], 0.0]);
    }
    flat
}

fn f32_cases(probes: &[IndexedRayProbe]) -> Vec<f32> {
    let mut flat = Vec::with_capacity(probes.len() * 16);
    for p in probes {
        flat.extend(p.ro);
        flat.extend(p.rd);
        flat.extend([0.; 8]);
    }
    flat
}

struct IndexedBvhQueryGpuHarness {
    legacy_pipe: wgpu::ComputePipeline,
    indexed_pipe: wgpu::ComputePipeline,
    line_legacy_pipe: wgpu::ComputePipeline,
    line_indexed_pipe: wgpu::ComputePipeline,
    case_buf: wgpu::Buffer,
    line_case_buf: wgpu::Buffer,
    output: wgpu::Buffer,
    line_output: wgpu::Buffer,
    legacy_geom: wgpu::Buffer,
    indexed_shared: wgpu::Buffer,
    legacy_group: wgpu::BindGroup,
    indexed_group: wgpu::BindGroup,
    line_legacy_group: wgpu::BindGroup,
    line_indexed_group: wgpu::BindGroup,
    readback: wgpu::Buffer,
    line_readback: wgpu::Buffer,
    query: Option<wgpu::QuerySet>,
    resolved: Option<wgpu::Buffer>,
    probe_count: u32,
    line_event_count: u32,
    timestamp: bool,
}

fn build_indexed_bvh_query_gpu_harness(
    device: &wgpu::Device,
    legacy_data: &[f32],
    indexed_shared: &[f32],
    probes: &[IndexedRayProbe],
    line_events: &[IndexedLineEventProbe],
    nodes: i32,
    tri_base: i32,
    timestamp: bool,
) -> IndexedBvhQueryGpuHarness {
    let (query_wgsl, hit_wgsl, triangle_wgsl, line_helpers, indexed_chunk) =
        load_character_bvh_query_wgsl();
    let source = indexed_bvh_query_shader(
        &query_wgsl,
        &hit_wgsl,
        &triangle_wgsl,
        &line_helpers,
        &indexed_chunk,
        nodes,
        tri_base,
    );
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("indexed-bvh-query"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("indexed-bvh-query"),
        entries: &[
            storage_entry(0, true),
            storage_entry(1, true),
            storage_entry(2, false),
            storage_entry(3, true),
            storage_entry(4, false),
        ],
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None,
        bind_group_layouts: &[&layout],
        push_constant_ranges: &[],
    });
    let make_pipeline = |entry: &str| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        })
    };
    let legacy_pipe = make_pipeline("legacy");
    let indexed_pipe = make_pipeline("indexed");
    let line_legacy_pipe = make_pipeline("line_legacy");
    let line_indexed_pipe = make_pipeline("line_indexed");
    let case_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("indexed-bvh-rays"),
        contents: bytemuck::cast_slice(&f32_cases(probes)),
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
    });
    let line_case_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("indexed-bvh-line-events"),
        contents: bytemuck::cast_slice(&f32_line_cases(line_events)),
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
    });
    let output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("indexed-bvh-output"),
        contents: bytemuck::cast_slice(&vec![f32::NAN; probes.len() * 4]),
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
    });
    let line_output = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("indexed-bvh-line-output"),
        contents: bytemuck::cast_slice(&vec![f32::NAN; line_events.len() * 4]),
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
    });
    let legacy_geom = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("legacy-bvh-packet"),
        contents: bytemuck::cast_slice(legacy_data),
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
    });
    let indexed_shared_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("indexed-shared-character-tris"),
        contents: bytemuck::cast_slice(indexed_shared),
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
    });
    let bind_geom = |geom: &wgpu::Buffer| {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &legacy_pipe.get_bind_group_layout(0),
            entries: &[
                buf_entry(0, &case_buf),
                buf_entry(1, &line_case_buf),
                buf_entry(2, &output),
                buf_entry(3, geom),
                buf_entry(4, &line_output),
            ],
        })
    };
    let probe_count = probes.len() as u32;
    let line_event_count = line_events.len() as u32;
    let rb_size = probe_count as u64 * 16 + if timestamp { 16 } else { 0 };
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("indexed-bvh-readback"),
        size: rb_size,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let line_readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("indexed-bvh-line-readback"),
        size: line_event_count as u64 * 16,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let (query, resolved) = if timestamp {
        let query = device.create_query_set(&wgpu::QuerySetDescriptor {
            label: Some("indexed-bvh-time"),
            ty: wgpu::QueryType::Timestamp,
            count: 2,
        });
        let resolved = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: 16,
            usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        (Some(query), Some(resolved))
    } else {
        (None, None)
    };
    let legacy_group = bind_geom(&legacy_geom);
    let indexed_group = bind_geom(&indexed_shared_buf);
    let line_legacy_group = bind_geom(&legacy_geom);
    let line_indexed_group = bind_geom(&indexed_shared_buf);
    IndexedBvhQueryGpuHarness {
        legacy_pipe,
        indexed_pipe,
        line_legacy_pipe,
        line_indexed_pipe,
        case_buf,
        line_case_buf,
        output,
        line_output,
        legacy_geom,
        indexed_shared: indexed_shared_buf,
        legacy_group,
        indexed_group,
        line_legacy_group,
        line_indexed_group,
        readback,
        line_readback,
        query,
        resolved,
        probe_count,
        line_event_count,
        timestamp,
    }
}

fn update_indexed_bvh_query_pose(
    queue: &wgpu::Queue,
    harness: &IndexedBvhQueryGpuHarness,
    legacy_data: &[f32],
    indexed_shared: &[f32],
    probes: &[IndexedRayProbe],
    line_events: &[IndexedLineEventProbe],
) {
    assert_eq!(probes.len() as u32, harness.probe_count);
    assert_eq!(line_events.len() as u32, harness.line_event_count);
    queue.write_buffer(
        &harness.case_buf,
        0,
        bytemuck::cast_slice(&f32_cases(probes)),
    );
    queue.write_buffer(
        &harness.line_case_buf,
        0,
        bytemuck::cast_slice(&f32_line_cases(line_events)),
    );
    queue.write_buffer(
        &harness.legacy_geom,
        0,
        bytemuck::cast_slice(legacy_data),
    );
    queue.write_buffer(
        &harness.indexed_shared,
        0,
        bytemuck::cast_slice(indexed_shared),
    );
}

fn run_indexed_bvh_line_pass(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    pipeline: &wgpu::ComputePipeline,
    bind_group: &wgpu::BindGroup,
    event_count: u32,
    readback: &wgpu::Buffer,
    output: &wgpu::Buffer,
) -> Vec<f32> {
    let bytes = event_count as u64 * 16;
    queue.write_buffer(
        output,
        0,
        bytemuck::cast_slice(&vec![f32::NAN; event_count as usize * 4]),
    );
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("indexed-bvh-line"),
            timestamp_writes: None,
        });
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, bind_group, &[]);
        pass.dispatch_workgroups(event_count.div_ceil(64), 1, 1);
    }
    encoder.copy_buffer_to_buffer(output, 0, readback, 0, bytes);
    queue.submit([encoder.finish()]);
    let raw = read(device, readback);
    bytemuck::cast_slice::<u8, f32>(&raw[..bytes as usize]).to_vec()
}

fn prove_indexed_bvh_line_gpu(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    harness: &IndexedBvhQueryGpuHarness,
) -> (f32, f32) {
    let legacy = run_indexed_bvh_line_pass(
        device,
        queue,
        &harness.line_legacy_pipe,
        &harness.line_legacy_group,
        harness.line_event_count,
        &harness.line_readback,
        &harness.line_output,
    );
    let indexed = run_indexed_bvh_line_pass(
        device,
        queue,
        &harness.line_indexed_pipe,
        &harness.line_indexed_group,
        harness.line_event_count,
        &harness.line_readback,
        &harness.line_output,
    );
    let mut max_analytic = 0.0_f32;
    let mut max_hit = 0.0_f32;
    for (i, (leg, idx)) in legacy.chunks_exact(4).zip(indexed.chunks_exact(4)).enumerate() {
        assert!(
            leg[0].is_finite() && leg[1].is_finite() && idx[0].is_finite() && idx[1].is_finite(),
            "line event {i} non-finite"
        );
        assert_eq!(leg[0].to_bits(), idx[0].to_bits(), "line analytic {i}");
        assert_eq!(leg[1].to_bits(), idx[1].to_bits(), "line center-hit {i}");
        max_analytic = max_analytic.max((leg[0] - idx[0]).abs());
        max_hit = max_hit.max((leg[1] - idx[1]).abs());
    }
    (max_analytic, max_hit)
}

fn run_indexed_bvh_query_pass(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    pipeline: &wgpu::ComputePipeline,
    bind_group: &wgpu::BindGroup,
    probe_count: u32,
    readback: &wgpu::Buffer,
    output: &wgpu::Buffer,
    query: Option<&wgpu::QuerySet>,
    resolved: Option<&wgpu::Buffer>,
) -> Vec<f32> {
    let bytes = probe_count as u64 * 16;
    queue.write_buffer(output, 0, bytemuck::cast_slice(&vec![f32::NAN; probe_count as usize * 4]));
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("indexed-bvh-query"),
            timestamp_writes: query.map(|q| wgpu::ComputePassTimestampWrites {
                query_set: q,
                beginning_of_pass_write_index: Some(0),
                end_of_pass_write_index: Some(1),
            }),
        });
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, bind_group, &[]);
        pass.dispatch_workgroups(probe_count.div_ceil(64), 1, 1);
    }
    if let (Some(q), Some(r)) = (query, resolved) {
        encoder.resolve_query_set(q, 0..2, r, 0);
        encoder.copy_buffer_to_buffer(output, 0, readback, 0, bytes);
        encoder.copy_buffer_to_buffer(r, 0, readback, bytes, 16);
    } else {
        encoder.copy_buffer_to_buffer(output, 0, readback, 0, bytes);
    }
    queue.submit([encoder.finish()]);
    let raw = read(device, readback);
    bytemuck::cast_slice::<u8, f32>(&raw[..bytes as usize]).to_vec()
}

fn prove_indexed_bvh_query_gpu(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    harness: &IndexedBvhQueryGpuHarness,
    expected: &[[f32; 4]],
    match_cpu_distance_bits: bool,
) -> (usize, usize, f32) {
    let probe_count = harness.probe_count;
    let legacy_gpu = run_indexed_bvh_query_pass(
        device,
        queue,
        &harness.legacy_pipe,
        &harness.legacy_group,
        probe_count,
        &harness.readback,
        &harness.output,
        None,
        None,
    );
    let indexed_gpu = run_indexed_bvh_query_pass(
        device,
        queue,
        &harness.indexed_pipe,
        &harness.indexed_group,
        probe_count,
        &harness.readback,
        &harness.output,
        None,
        None,
    );
    let hits = expected.iter().filter(|e| e[0] > 0.5).count();
    let misses = expected.len() - hits;
    let mut max_delta = 0.0_f32;
    for (i, ((leg, idx), exp)) in legacy_gpu
        .chunks_exact(4)
        .zip(indexed_gpu.chunks_exact(4))
        .zip(expected.iter())
        .enumerate()
    {
        assert_eq!(
            leg[0].to_bits(),
            idx[0].to_bits(),
            "legacy vs indexed GPU hit flag ray {i}"
        );
        assert_eq!(
            leg[1].to_bits(),
            idx[1].to_bits(),
            "legacy vs indexed GPU nearest ray {i}"
        );
        assert_eq!(
            leg[2].to_bits(),
            idx[2].to_bits(),
            "legacy vs indexed GPU any-hit flag ray {i}"
        );
        assert_eq!(
            leg[3].to_bits(),
            idx[3].to_bits(),
            "legacy vs indexed GPU any-hit ray {i}"
        );
        assert_eq!(leg[0].to_bits(), exp[0].to_bits(), "CPU vs GPU hit flag {i}");
        assert_eq!(leg[2].to_bits(), exp[2].to_bits(), "CPU vs GPU any-hit flag {i}");
        if match_cpu_distance_bits {
            for ch in 0..4 {
                assert_eq!(
                    leg[ch].to_bits(),
                    exp[ch].to_bits(),
                    "cpu legacy channel {ch} ray {i}"
                );
                assert_eq!(
                    idx[ch].to_bits(),
                    exp[ch].to_bits(),
                    "cpu indexed channel {ch} ray {i}"
                );
            }
        }
        max_delta = max_delta.max((leg[1] - idx[1]).abs());
    }
    (hits, misses, max_delta)
}

fn warmed_abba_indexed_bvh_query_ms(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    harness: &IndexedBvhQueryGpuHarness,
) {
    let (Some(q), Some(r)) = (harness.query.as_ref(), harness.resolved.as_ref()) else {
        return;
    };
    let probe_count = harness.probe_count;
    let mut legacy_ms = Vec::new();
    let mut indexed_ms = Vec::new();
    const WARMUP: u32 = 4;
    const MEASURED: u32 = 8;
    for pair in 0..WARMUP + MEASURED {
        let legacy_first = pair % 2 == 0;
        let order: &[(&wgpu::ComputePipeline, &wgpu::BindGroup)] = if legacy_first {
            &[(&harness.legacy_pipe, &harness.legacy_group), (&harness.indexed_pipe, &harness.indexed_group)]
        } else {
            &[(&harness.indexed_pipe, &harness.indexed_group), (&harness.legacy_pipe, &harness.legacy_group)]
        };
        for (lane, (pipe, group)) in order.iter().enumerate() {
            run_indexed_bvh_query_pass(
                device,
                queue,
                pipe,
                group,
                probe_count,
                &harness.readback,
                &harness.output,
                Some(q),
                Some(r),
            );
            if pair >= WARMUP {
                let raw = read(device, &harness.readback);
                let offset = probe_count as usize * 16;
                let stamps: &[u64] = bytemuck::cast_slice(&raw[offset..offset + 16]);
                let ms = (stamps[1] - stamps[0]) as f64
                    * f64::from(queue.get_timestamp_period())
                    / 1e6;
                if lane == 0 {
                    if legacy_first {
                        legacy_ms.push(ms);
                    } else {
                        indexed_ms.push(ms);
                    }
                } else if legacy_first {
                    indexed_ms.push(ms);
                } else {
                    legacy_ms.push(ms);
                }
            }
        }
    }
    for (label, times) in [("legacy", &legacy_ms), ("indexed", &indexed_ms)] {
        if times.is_empty() {
            continue;
        }
        let mut sorted = times.clone();
        sorted.sort_by(f64::total_cmp);
        println!(
            "indexed-bvh-query {label} ABBA: median {:.4}ms p95 {:.4}ms",
            sorted[sorted.len() / 2],
            sorted[(sorted.len() * 95).div_ceil(100) - 1],
        );
    }
}

#[test]
#[ignore = "Isolated indexed BVH query GPU component oracle; AIR_GPU_BACKEND=vulkan|dx12"]
fn indexed_character_bvh_query_gpu_component() {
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
    println!("Indexed BVH query: {:?}", adapter.get_info());
    let timestamp = adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    let mut features = wgpu::Features::empty();
    if timestamp {
        features |= wgpu::Features::TIMESTAMP_QUERY;
    }
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    let (flat, positions, uvs, indices) = harness_layered_mesh();
    let mut legacy = Bvh::new(&flat, &indices);
    let mut indexed = harness_build_indexed(&legacy);
    let model = [
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
    ];
    legacy.refit(&positions, &uvs, &model);
    harness_refit_indexed(&mut indexed, &positions, &uvs, &model);
    let legacy_data = harness_legacy_data(&indexed);
    assert_eq!(legacy_data.len(), legacy.data.len());
    for (a, b) in legacy_data.iter().zip(&legacy.data) {
        assert_eq!(a.to_bits(), b.to_bits(), "indexed decode vs legacy refit");
    }
    let gpu_indexed = harness_pack_indexed(&indexed);
    let indexed_shared = harness_pack_indexed_shared(&indexed);
    let probes = harness_ray_probes();
    let line_events = vec![IndexedLineEventProbe {
        ro: [0.0, 0.25, 0.0],
        light_a: [-1.0, 2.0, 0.0],
        light_b: [1.0, 2.0, 0.0],
        physical_radius: 0.02,
    }];
    let expected = harness_cpu_expectations(
        &legacy_data,
        &gpu_indexed,
        legacy.node_count(),
        legacy.triangle_offset(),
        &probes,
    );
    let nodes = legacy.node_count() as i32;
    let harness = build_indexed_bvh_query_gpu_harness(
        &device,
        &legacy_data,
        &indexed_shared,
        &probes,
        &line_events,
        nodes,
        legacy.triangle_offset() as i32,
        timestamp,
    );
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        panic!("Indexed BVH pipeline validation: {error}");
    }
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let (hits, misses, max_delta) = prove_indexed_bvh_query_gpu(
        &device,
        &queue,
        &harness,
        &expected,
        true,
    );
    let (line_analytic, line_hit) = prove_indexed_bvh_line_gpu(&device, &queue, &harness);
    warmed_abba_indexed_bvh_query_ms(&device, &queue, &harness);
    assert!(hits > 10 && misses > 10, "hits={hits} misses={misses}");
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!(
        "{{\"oracle\":\"indexed_character_bvh_query_gpu_component\",\"rays\":{},\"hits\":{},\"misses\":{},\"max_nearest_delta\":{},\"line_events\":{},\"line_analytic_delta\":{},\"line_hit_delta\":{},\"legacy_nodes\":{},\"note\":\"createRayCharacterIndexedShadowBvhQueryWGSL + one-buffer characterTris; no scatter refit\"}}",
        probes.len(),
        hits,
        misses,
        max_delta,
        line_events.len(),
        line_analytic,
        line_hit,
        nodes,
    );
}

// set AIR_CHARACTER_BVH_FIXTURE=<baked-v5 dir> AIR_GPU_BACKEND=vulkan|dx12
// cargo test --manifest-path native/Cargo.toml baked_v5_indexed_character_bvh_query_gpu_fixture -- --ignored --nocapture --test-threads=1
#[test]
#[ignore = "opt-in baked-v5 indexed BVH query GPU fixture; AIR_CHARACTER_BVH_FIXTURE + AIR_GPU_BACKEND"]
fn baked_v5_indexed_character_bvh_query_gpu_fixture() {
    std::env::var("AIR_CHARACTER_BVH_FIXTURE").expect("Set AIR_CHARACTER_BVH_FIXTURE");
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
    println!("Baked-v5 indexed BVH query: {:?}", adapter.get_info());
    let timestamp = adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    let mut features = wgpu::Features::empty();
    if timestamp {
        features |= wgpu::Features::TIMESTAMP_QUERY;
    }
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    let (character, dir) = harness_load_baked_v5_fixture();
    let windows = harness_baked_v5_gpu_fixture_windows(&character, &dir);
    assert_eq!(windows.len(), 2, "two baked-v5 GPU fixture pose windows");
    let mut legacy = Bvh::new(&character.positions, &character.indices);
    let mut indexed = harness_build_indexed(&legacy);
    let mut pose = Pose::new(&character);
    let mut positions = Vec::new();
    let nodes = legacy.node_count() as i32;
    let tri_base = legacy.triangle_offset() as i32;

    let (samples0, model0, _) = &windows[0];
    pose.sample_blended(&character, samples0).unwrap();
    pose.positions(&character, &mut positions);
    legacy.refit(&positions, &character.uvs, model0);
    harness_refit_indexed(&mut indexed, &positions, &character.uvs, model0);
    let (lo, hi) = harness_posed_bounds(&positions, model0);
    let seed_probes = harness_baked_v5_fixture_rays(lo, hi);
    assert!(seed_probes.len() >= 4096);

    let line_seed = harness_baked_v5_fixture_line_events(&seed_probes, lo, hi);
    let harness = build_indexed_bvh_query_gpu_harness(
        &device,
        &legacy.data,
        &harness_pack_indexed_shared(&indexed),
        &seed_probes,
        &line_seed,
        nodes,
        tri_base,
        timestamp,
    );
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        panic!("Baked-v5 indexed BVH pipeline validation: {error}");
    }
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    for (samples, model, case_idx) in windows {
        pose.sample_blended(&character, &samples).unwrap();
        pose.positions(&character, &mut positions);
        legacy.refit(&positions, &character.uvs, &model);
        harness_refit_indexed(&mut indexed, &positions, &character.uvs, &model);
        let legacy_data = harness_legacy_data(&indexed);
        for (a, b) in legacy_data.iter().zip(&legacy.data) {
            assert_eq!(a.to_bits(), b.to_bits(), "indexed decode case={case_idx}");
        }
        let gpu_indexed = harness_pack_indexed(&indexed);
        let indexed_shared = harness_pack_indexed_shared(&indexed);
        let (lo, hi) = harness_posed_bounds(&positions, &model);
        let probes = harness_baked_v5_fixture_rays(lo, hi);
        let line_events = harness_baked_v5_fixture_line_events(&probes, lo, hi);
        assert_eq!(probes.len(), 4096);
        assert_eq!(line_events.len(), 256);
        let expected = harness_cpu_expectations(
            &legacy_data,
            &gpu_indexed,
            legacy.node_count(),
            legacy.triangle_offset(),
            &probes,
        );
        update_indexed_bvh_query_pose(
            &queue,
            &harness,
            &legacy_data,
            &indexed_shared,
            &probes,
            &line_events,
        );
        let (hits, misses, max_delta) = prove_indexed_bvh_query_gpu(
            &device,
            &queue,
            &harness,
            &expected,
            false,
        );
        let (line_analytic, line_hit) = prove_indexed_bvh_line_gpu(&device, &queue, &harness);
        assert!(
            hits > 100 && misses > 100,
            "case={case_idx} hits={hits} misses={misses}"
        );
        warmed_abba_indexed_bvh_query_ms(&device, &queue, &harness);
        println!(
            "{{\"oracle\":\"baked_v5_indexed_character_bvh_query_gpu_fixture\",\"pose_case\":{case_idx},\"rays\":{},\"line_events\":{},\"hits\":{},\"misses\":{},\"max_nearest_delta\":{},\"line_analytic_delta\":{},\"line_hit_delta\":{},\"legacy_nodes\":{},\"cpu_distance_bits\":false,\"note\":\"shared indexed WGSL + header/dynamic/static characterTris; matrix windows {:?}\"}}",
            probes.len(),
            line_events.len(),
            hits,
            misses,
            max_delta,
            line_analytic,
            line_hit,
            nodes,
            [0, 20],
        );
    }
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
}

fn read_storage_f32(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    buffer: &wgpu::Buffer,
    words: usize,
) -> Vec<f32> {
    let bytes = (words * 4) as u64;
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("resident-indexed-bvh-readback"),
        size: bytes,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
        label: Some("resident-indexed-bvh-readback"),
    });
    encoder.copy_buffer_to_buffer(buffer, 0, &readback, 0, bytes);
    queue.submit(Some(encoder.finish()));
    let mapped = read(device, &readback);
    let words: &[f32] = bytemuck::cast_slice(&mapped[..bytes as usize]);
    words.to_vec()
}

// set AIR_CHARACTER_BVH_FIXTURE=<baked-v5 dir> AIR_GPU_BACKEND=vulkan|dx12
// cargo test --manifest-path native/Cargo.toml baked_v5_resident_indexed_shadow_bvh_suffix_owner_gpu -- --ignored --nocapture --test-threads=1
#[test]
#[ignore = "opt-in baked-v5 resident indexed shadow BVH owner; AIR_CHARACTER_BVH_FIXTURE + AIR_GPU_BACKEND"]
fn baked_v5_resident_indexed_shadow_bvh_suffix_owner_gpu() {
    use super::scene_buffers::ResidentIndexedShadowBvhOwner;
    use std::time::Instant;

    std::env::var("AIR_CHARACTER_BVH_FIXTURE").expect("Set AIR_CHARACTER_BVH_FIXTURE");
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
    println!("Resident indexed shadow BVH owner: {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor::default(),
        None,
    ))
    .unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    let (character, dir) = harness_load_baked_v5_fixture();
    let windows = harness_baked_v5_gpu_fixture_windows(&character, &dir);
    assert_eq!(windows.len(), 2, "two baked-v5 resident-owner pose windows");
    let mut legacy = Bvh::new(&character.positions, &character.indices);
    let mut indexed = harness_build_indexed(&legacy);
    let mut pose = Pose::new(&character);
    let mut positions = Vec::new();
    let mut owner = ResidentIndexedShadowBvhOwner::new(device.clone());
    let mut token = owner.owner_token().clone();
    let wrong_token = std::sync::Arc::new(());
    let mut rejection_ok = true;
    rejection_ok &= owner.upload_dynamic_direct(&queue, &token).is_err();
    rejection_ok &= owner.upload_dynamic(&queue, &wrong_token, &[1.0; 16]).is_err();
    owner.invalidate();
    rejection_ok &= owner.upload_dynamic_direct(&queue, &token).is_err();
    assert!(rejection_ok, "fail-closed before seed/invalidate/stale token");

    let mut dynamic_ms = Vec::new();
    let mut packet_bytes = 0_u64;
    let mut dynamic_bytes = 0_u64;
    let mut suffix_words = 0_usize;
    let mut staging_ptr = std::ptr::null::<f32>();
    let mut staging_cap = 0_usize;

    for (case_idx, (samples, model, _)) in windows.into_iter().enumerate() {
        pose.sample_blended(&character, &samples).unwrap();
        pose.positions(&character, &mut positions);
        legacy.refit(&positions, &character.uvs, &model);
        harness_refit_indexed_dynamic(&mut indexed, &positions, &model);
        let expected = harness_pack_indexed_shared(&indexed);

        if case_idx == 0 {
            owner.seed(&queue, &expected).expect("resident seed");
            assert!(owner.upload_dynamic_direct(&queue, &token).is_err());
            token = owner.owner_token().clone();
            packet_bytes = owner.packet_bytes();
            dynamic_bytes = owner.dynamic_upload_bytes();
            suffix_words = owner.topology_suffix_words();
            assert_eq!(dynamic_bytes as usize, BAKED_V5_DYNAMIC_BYTES);
            let layout = owner.layout().unwrap();
            assert_eq!(layout.words, expected.len());
            staging_ptr = owner.dynamic_staging_mut().as_ptr();
            staging_cap = owner.dynamic_staging_mut().len();
            assert!(
                owner.buffer().is_some() && owner.seeded(),
                "dedicated resident buffer seeded"
            );
        } else {
            assert_eq!(owner.dynamic_staging_mut().as_ptr(), staging_ptr);
            assert_eq!(owner.dynamic_staging_mut().len(), staging_cap);
        }

        harness_fill_indexed_dynamic_contiguous(&indexed, owner.dynamic_staging_mut())
            .expect("contiguous dynamic");

        if case_idx == 0 {
            owner
                .upload_dynamic_direct(&queue, &token)
                .expect("resident direct seed pose upload");
        } else {
            let t0 = Instant::now();
            owner
                .upload_dynamic_direct(&queue, &token)
                .expect("resident direct dynamic upload");
            dynamic_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
        }

        let gpu = read_storage_f32(
            &device,
            &queue,
            owner.buffer().unwrap(),
            expected.len(),
        );
        for (i, (a, b)) in gpu.iter().zip(expected.iter()).enumerate() {
            assert_eq!(
                a.to_bits(),
                b.to_bits(),
                "resident readback word {i} case={case_idx}"
            );
        }

        assert!(
            owner
                .upload_dynamic(&queue, &token, &expected)
                .is_ok(),
            "full-packet control path case={case_idx}"
        );

        owner.dynamic_staging_mut()[0] = f32::NAN;
        assert!(
            owner
                .upload_dynamic_direct(&queue, &token)
                .is_err(),
            "nonfinite direct dynamic rejected case={case_idx}"
        );
        harness_fill_indexed_dynamic_contiguous(&indexed, owner.dynamic_staging_mut()).unwrap();
    }

    owner.invalidate();
    assert!(!owner.seeded());
    let replacement = ResidentIndexedShadowBvhOwner::new(device.clone());
    assert!(
        replacement
            .upload_dynamic_direct(&queue, &token)
            .is_err(),
        "invalidated owner token rejected"
    );

    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!(
        "{{\"oracle\":\"baked_v5_resident_indexed_shadow_bvh_suffix_owner_gpu\",\"packet_bytes\":{},\"dynamic_upload_bytes\":{},\"topology_suffix_words\":{},\"pose_cases\":2,\"dynamic_upload_ms\":{:?},\"rejection_invalidated\":true,\"note\":\"direct dynamic contiguous staging; full packet upload_dynamic retained as control\"}}",
        packet_bytes,
        dynamic_bytes,
        suffix_words,
        dynamic_ms,
    );
}

fn storage_entry(binding: u32, read_only: bool) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

fn buf_entry(binding: u32, buffer: &wgpu::Buffer) -> wgpu::BindGroupEntry<'_> {
    wgpu::BindGroupEntry {
        binding,
        resource: buffer.as_entire_binding(),
    }
}
