use super::*;

#[test]
#[ignore = "Explicit native DOF auxiliary pipeline validation; no image execution"]
fn native_dof_auxiliary_pipelines_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let output = std::env::var_os("AIR_GPU_TEST_OUTPUT").map(std::path::PathBuf::from);
    if let Some(root) = &output {
        assert!(root.is_absolute()); std::fs::create_dir(root).expect("New output directory required");
    }
    let save = |name: &str, bytes: &[u8]| {
        if let Some(root) = &output {
            use std::io::Write;
            std::fs::OpenOptions::new().write(true).create_new(true).open(root.join(name))
                .unwrap().write_all(bytes).unwrap();
        }
    };
    let setup = crate::gfx::instance::configure_descriptor(wgpu::InstanceDescriptor { backends: backend, ..Default::default() }).unwrap();
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        force_fallback_adapter: false, power_preference: wgpu::PowerPreference::HighPerformance, ..Default::default()
    })).expect("Native GPU adapter required");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    let limits = wgpu::Limits { max_storage_textures_per_shader_stage: 7, ..Default::default() };
    assert!(adapter.features().contains(features)); assert!(limits.check_limits(&adapter.limits()));
    let (device, _queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        required_features: features, required_limits: limits, ..Default::default()
    }, None)).unwrap();
    let progress = ShaderProgress::default();
    let mut records = Vec::new();
    for profile in [ShaderProfile::Full, ShaderProfile::Lab, ShaderProfile::WorldDry,
        ShaderProfile::WorldDryRelief, ShaderProfile::WorldWater] {
        for kind in [ImagePassKind::SourceRadiance, ImagePassKind::ResolvedOutput, ImagePassKind::FocusMetadata] {
            let meta = profile.atomic_pass(kind.id()).unwrap();
            let source = profile.source(meta["file"].as_str().unwrap()).unwrap();
            let specs = pro_resources::image_bindings(kind.id()).unwrap();
            assert_eq!(specs.iter().map(|s| s.binding).collect::<Vec<_>>(), [0, 1, 2, 3, 5, 6, 7]);
            let filename = format!("{}-{}.wgsl", profile.id(), kind.id());
            save(&filename, source.as_bytes());
            let _pass = pollster::block_on(ProImagePass::new_reporting(&device, profile, kind, &progress))
                .unwrap_or_else(|error| panic!("{}/{}: {error}", profile.id(), kind.id()));
            let row = progress.rows().into_iter().find(|r| r.id == kind.id()).unwrap();
            assert_eq!(row.state, "ready"); assert!(row.milliseconds.unwrap() >= 0.);
            records.push(serde_json::json!({ "profile": profile.id(), "pass": kind.id(),
                "source": filename, "entry": meta["entryPoint"], "milliseconds": row.milliseconds }));
        }
    }
    device.poll(wgpu::Maintain::Wait);
    let report = serde_json::json!({ "passed": true, "backend": format!("{:?}", adapter.get_info().backend),
        "compiler": setup.compiler_note, "legacy_fallback": setup.legacy_fallback,
        "pipeline_count": records.len(), "records": records, "validation_errors": [],
        "images_executed": false, "ordinary_accepted": false,
        "scope": "Actual native pipeline/layout validation only; no dispatch, image quality or FPS acceptance" });
    assert_eq!(report["pipeline_count"], 15);
    save("report.json", &serde_json::to_vec_pretty(&report).unwrap());
    println!("PASS native DOF auxiliary {:?}: 15 profile-specific pipelines/layouts; no image dispatch", adapter.get_info().backend);
}
