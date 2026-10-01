//! Vulkan numerical fixture for the shared ray-footprint WGSL module.
//! Builds source via Node from shaders/webgpu/ray-footprint.js (exact module text).
//! Not transport integration or visual acceptance.
use std::path::PathBuf;
use std::process::Command;

#[derive(Debug, serde::Deserialize)]
struct GoldenCase {
    id: u32,
    name: String,
    expected: [f32; 4],
}

#[derive(Debug, serde::Deserialize)]
struct GoldenBundle {
    #[serde(rename = "fovYRadians")]
    fov_y_radians: f64,
    #[serde(rename = "resolutionY")]
    resolution_y: f64,
    spread: f64,
    cases: Vec<GoldenCase>,
}

#[derive(Debug, serde::Deserialize)]
struct ProbeBundle {
    wgsl: String,
    gold: GoldenBundle,
}

fn load_bundle() -> ProbeBundle {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = manifest.parent().expect("native parent");
    let module = root.join("shaders/webgpu/ray-footprint.js");
    let script = r#"
const fs = require('fs');
const vm = require('vm');
const modulePath = process.argv[1];
const ctx = { window: { EngineShaderChunks: {} }, module: { exports: {} }, exports: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(modulePath, 'utf8'), ctx, { filename: modulePath });
const api = ctx.window.EngineRayFootprint;
if (!api || typeof api.createRayFootprintWGSL !== 'function') {
  throw new Error('EngineRayFootprint.createRayFootprintWGSL missing');
}
process.stdout.write(JSON.stringify({
  wgsl: api.createRayFootprintWGSL(),
  gold: api.rayFootprintGoldenCases(),
}));
"#;
    let output = Command::new("node")
        .arg("-e")
        .arg(script)
        .arg(module)
        .output()
        .expect("spawn node");
    if !output.status.success() {
        panic!(
            "node failed: {}\n{}",
            String::from_utf8_lossy(&output.stderr),
            String::from_utf8_lossy(&output.stdout)
        );
    }
    serde_json::from_slice(&output.stdout).expect("parse probe bundle JSON")
}

fn probe_entry_wgsl() -> &'static str {
    r#"
@group(0) @binding(0) var<storage, read_write> probeResult: array<vec4f>;

@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  let fovY = 1.5707963267948966;
  let resY = 1080.0;
  let spread = rayPrimaryAngularSpread(fovY, resY);
  let primary = rayPrimaryCone(spread);

  let d1 = 4.0;
  let d2 = 6.0;
  let total = d1 + d2;
  let straight = rayAdvanceCone(primary, total);
  let afterFirst = rayAdvanceCone(primary, d1);
  let reflected = rayPlanarReflectCone(afterFirst);
  let afterSecond = rayAdvanceCone(reflected, d2);

  let nearCone = rayAdvanceCone(primary, 1.0);
  let farCone = rayAdvanceCone(primary, 64.0);
  let nearLod = raySurfaceLodFromCone(nearCone, 1.0, vec2f(1.0, 1.0), vec2f(1024.0, 1024.0));
  let farLod = raySurfaceLodFromCone(farCone, 1.0, vec2f(1.0, 1.0), vec2f(1024.0, 1024.0));
  let grazeLod = raySurfaceLodFromCone(farCone, 0.05, vec2f(1.0, 1.0), vec2f(1024.0, 1024.0));
  let farFoot = rayProjectedFootprint(farCone.width, 1.0);

  let anisoCone = rayAdvanceCone(primary, 8.0);
  let anisoUv = rayFootprintUv(rayProjectedFootprint(anisoCone.width, 1.0), vec2f(2.0, 0.25));
  let anisoTex = rayFootprintTexels(anisoUv, vec2f(2048.0, 512.0));
  let anisoLod = rayLodFromTexels(anisoTex);

  let narrowCone = rayAdvanceCone(primary, 8.0);
  let narrowUv = rayFootprintUv(rayProjectedFootprint(narrowCone.width, 1.0), vec2f(0.05, 1.0));
  let narrowTex = rayFootprintTexels(narrowUv, vec2f(64.0, 4096.0));
  let narrowLod = rayLodFromTexels(narrowTex);

  let originLod = raySurfaceLodFromCone(primary, 1.0, vec2f(1.0, 1.0), vec2f(1024.0, 1024.0));
  let originFoot = rayProjectedFootprint(primary.width, 1.0);

  probeResult[0] = vec4f(primary.width, primary.spread, originLod, originFoot);
  probeResult[1] = vec4f(straight.width, straight.spread, total * spread, 0.0);
  probeResult[2] = vec4f(afterSecond.width, afterSecond.spread, straight.width, afterFirst.width);
  probeResult[3] = vec4f(nearLod, farLod, grazeLod, farFoot);
  probeResult[4] = vec4f(anisoTex.x, anisoTex.y, anisoLod, anisoUv.x);
  probeResult[5] = vec4f(narrowTex.x, narrowTex.y, narrowLod, narrowUv.y);

  // Keep the unsupported marker referenced so the exact module symbol is compiled.
  let _curvedOpen = select(0.0, 1.0, rayCurvedRefractionUnsupported());
  probeResult[1].w = _curvedOpen;
}
"#
}

fn main() {
    pollster::block_on(run());
}

async fn run() {
    let bundle = load_bundle();
    assert!(
        bundle.wgsl.contains("fn rayPrimaryAngularSpread"),
        "module WGSL missing primary spread"
    );
    assert!(
        !bundle.wgsl.contains("uFov("),
        "foundation must not bind camera uniforms"
    );
    assert_eq!(bundle.gold.cases.len(), 6);

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions::default())
        .await
        .expect("Vulkan adapter");
    let info = adapter.get_info();
    println!("Adapter: {:?}", info);
    assert_eq!(info.backend, wgpu::Backend::Vulkan, "probe requires Vulkan");

    let (device, queue) = adapter
        .request_device(
            &wgpu::DeviceDescriptor {
                label: Some("ray-footprint-probe"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default(),
                memory_hints: Default::default(),
            },
            None,
        )
        .await
        .expect("device");

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let source = format!("{}\n{}", bundle.wgsl, probe_entry_wgsl());
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("ray-footprint-module"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    if let Some(err) = device.pop_error_scope().await {
        panic!("shader module validation: {err}");
    }
    println!("Validation scope after module: clear");

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("ray-footprint-probe"),
        layout: None,
        module: &module,
        entry_point: Some("probeMain"),
        compilation_options: Default::default(),
        cache: None,
    });
    if let Some(err) = device.pop_error_scope().await {
        panic!("pipeline validation: {err}");
    }
    println!("Validation scope after pipeline: clear");

    let count = bundle.gold.cases.len();
    let bytes = (count * 16) as u64;
    let output = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("probe-out"),
        size: bytes,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("probe-read"),
        size: bytes,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[wgpu::BindGroupEntry {
            binding: 0,
            resource: output.as_entire_binding(),
        }],
    });

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bind, &[]);
        pass.dispatch_workgroups(1, 1, 1);
    }
    encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, bytes);
    queue.submit(Some(encoder.finish()));
    if let Some(err) = device.pop_error_scope().await {
        panic!("dispatch validation: {err}");
    }
    println!("Validation scope after dispatch: clear");

    let (tx, rx) = std::sync::mpsc::channel();
    readback
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| tx.send(r).unwrap());
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let data = readback.slice(..).get_mapped_range();
    let values: &[f32] = bytemuck::cast_slice(&data);

    println!(
        "JS gold spread={:.9} fovY={} resY={}",
        bundle.gold.spread, bundle.gold.fov_y_radians, bundle.gold.resolution_y
    );

    let mut max_abs = 0.0_f64;
    for case in &bundle.gold.cases {
        let base = (case.id as usize) * 4;
        let gpu = [values[base], values[base + 1], values[base + 2], values[base + 3]];
        println!(
            "case {} {}: gpu={:?} js={:?}",
            case.id, case.name, gpu, case.expected
        );
        for i in 0..4 {
            // Slot 1.w is the unsupported-curved marker on GPU; JS gold stores 0 there.
            if case.id == 1 && i == 3 {
                assert!(
                    (gpu[i] - 1.0).abs() < 1e-5,
                    "curved/refraction must remain explicitly unsupported"
                );
                continue;
            }
            let err = (gpu[i] as f64 - case.expected[i] as f64).abs();
            max_abs = max_abs.max(err);
            assert!(
                err < 1.5e-5,
                "mismatch case {} {} channel {}: gpu={} js={} err={}",
                case.id,
                case.name,
                i,
                gpu[i],
                case.expected[i],
                err
            );
        }
    }

    // Explicit zero-width vs nonzero spread and narrow-dimension checks.
    assert_eq!(values[0], 0.0, "origin width must be zero");
    assert!(values[1] > 0.0, "origin spread must be positive");
    assert!(
        (values[8] - values[4]).abs() < 1.5e-5,
        "segmented reflection width must match straight primary"
    );
    assert!(
        values[16] > values[17],
        "anisotropic face: u texels must exceed v"
    );
    assert!(
        values[20] < values[21],
        "narrow dimension: u texels must be smaller than v"
    );

    drop(data);
    readback.unmap();

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    assert!(
        device.pop_error_scope().await.is_none(),
        "trailing validation errors"
    );

    println!(
        "PASS: ray-footprint exact module WGSL on {:?}/Vulkan, maxAbsErr={:.3e}, cases={}",
        info.name, max_abs, count
    );
}
