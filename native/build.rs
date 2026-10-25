use std::collections::BTreeSet;
use std::path::{Component, Path};
use std::process::Command;

fn main() {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    println!("cargo:rerun-if-changed=tools/assemble-shaders.mjs");
    println!("cargo:rerun-if-changed=tools/scene-abi.mjs");
    println!("cargo:rerun-if-changed=../rhi/webgpu-pro-pipelines.js");
    println!("cargo:rerun-if-changed=shaders/native-blit.wgsl");
    println!("cargo:rerun-if-changed=../shaders/webgpu");
    println!("cargo:rerun-if-changed=../engine/water/wave-model.js");

    let status = Command::new("node")
        .arg("tools/assemble-shaders.mjs")
        .current_dir(manifest)
        .status()
        .expect("failed to launch shader assembler (is node installed?)");

    if !status.success() {
        panic!("shader assembly failed");
    }

    validate_staged_wgsl(manifest);
    compile_ray_wgsl_to_spirv(manifest);
}

fn validate_staged_wgsl(manifest: &Path) {
    let generated = manifest.join("shaders/generated");
    let manifest_path = generated.join("ray-staged-manifest.json");
    let catalog: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(&manifest_path).expect("read staged shader manifest"),
    )
    .expect("parse staged shader manifest");
    assert_eq!(catalog["schemaVersion"].as_u64(), Some(1));
    assert_eq!(catalog["subdirectory"].as_str(), Some("ray-staged"));
    let graphs = catalog["graphs"].as_array().expect("staged graphs array");
    assert!(!graphs.is_empty(), "staged graphs must not be empty");
    let mut listed = BTreeSet::new();
    for graph in graphs {
        let stages = graph["stages"].as_array().expect("graph stages array");
        assert!(!stages.is_empty(), "graph stages must not be empty");
        let order = graph["stageOrder"].as_array().expect("stage order array");
        assert_eq!(order.len(), stages.len(), "incomplete stage order");
        let stride = graph["bytesPerPixel"].as_u64().expect("record byte stride");
        assert!(stride > 0 && stride % 16 == 0, "invalid record byte stride");
        assert_eq!(graph["entryPoint"], graph["manifest"]["entryPoint"]);
        assert_eq!(graph["stageOrder"], graph["manifest"]["stageOrder"]);
        assert_eq!(graph["bytesPerPixel"], graph["manifest"]["bytesPerPixel"]);
        for stage in stages {
            stage["readonly"].as_bool().expect("stage storage access");
            let rel = stage["file"].as_str().expect("stage file path");
            let parts = Path::new(rel).components().collect::<Vec<_>>();
            assert!(
                parts.len() == 2 && parts.iter().all(|p| matches!(p, Component::Normal(_))),
                "invalid stage path: {rel}"
            );
            let name = parts[1].as_os_str().to_str().expect("UTF-8 stage filename");
            assert!(
                rel == format!("ray-staged/{name}")
                    && name.ends_with(".wgsl")
                    && name
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c)),
                "invalid stage filename: {rel}"
            );
            assert!(
                listed.insert(name.to_owned()),
                "duplicate stage file: {rel}"
            );
            assert_eq!(stage["entryPoint"], graph["entryPoint"]);
            let entry = stage["entryPoint"].as_str().expect("stage entry point");
            let path = generated.join(rel);
            let source = std::fs::read_to_string(&path).expect("read staged WGSL");
            let module = naga::front::wgsl::parse_str(&source)
                .unwrap_or_else(|err| panic!("parse {rel}: {err}"));
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::default(),
            )
            .validate(&module)
            .unwrap_or_else(|err| panic!("validate {rel}: {err:?}"));
            assert!(
                module
                    .entry_points
                    .iter()
                    .any(|point| point.name == entry && point.stage == naga::ShaderStage::Compute),
                "missing compute entry {entry} in {rel}"
            );
        }
    }
    let disk = std::fs::read_dir(generated.join("ray-staged"))
        .expect("read staged shader directory")
        .map(|entry| {
            let entry = entry.expect("staged shader directory entry");
            assert!(
                entry.file_type().expect("stage file type").is_file(),
                "stage must be a regular file"
            );
            entry
                .file_name()
                .into_string()
                .expect("UTF-8 stage filename")
        })
        .collect::<BTreeSet<_>>();
    assert_eq!(
        disk, listed,
        "staged directory differs from shared manifest"
    );
    println!(
        "cargo:warning=Validated {} shared staged WGSL modules (no GPU execution)",
        listed.len()
    );
}

fn compile_ray_wgsl_to_spirv(manifest: &Path) {
    let wgsl_path = manifest.join("shaders/generated/ray.wgsl");
    let spv_path = manifest.join("shaders/generated/ray.spv");
    let source = std::fs::read_to_string(&wgsl_path).expect("read ray.wgsl");
    let module = naga::front::wgsl::parse_str(&source).expect("parse ray.wgsl");
    validate_scene_abi(manifest, &module);
    let info = naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::default(),
    )
    .validate(&module)
    .expect("validate ray.wgsl");

    let options = naga::back::spv::Options {
        lang_version: (1, 5),
        ..Default::default()
    };
    let words = naga::back::spv::write_vec(&module, &info, &options, None).expect("spv out");
    std::fs::write(&spv_path, bytemuck::cast_slice(&words)).expect("write ray.spv");
    println!(
        "cargo:warning=Compiled ray.wgsl -> ray.spv ({} bytes)",
        words.len() * 4
    );
}

fn validate_scene_abi(manifest: &Path, module: &naga::Module) {
    let abi: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(manifest.join("shaders/generated/ray-scene-abi.json"))
            .expect("read scene ABI"),
    )
    .expect("parse scene ABI");
    for name in ["FrameUniforms", "Sphere", "BoxPrim", "LineLightPrim"] {
        let (_, ty) = module
            .types
            .iter()
            .find(|(_, ty)| ty.name.as_deref() == Some(name))
            .expect("shared scene structure missing in Naga module");
        let naga::TypeInner::Struct { members, span } = &ty.inner else {
            panic!("scene ABI type is not a structure: {name}");
        };
        let expected = &abi["structs"][name];
        assert_eq!(
            expected["sizeBytes"].as_u64(),
            Some(*span as u64),
            "{name} Naga size mismatch"
        );
        assert_eq!(
            expected["strideBytes"].as_u64(),
            Some(*span as u64),
            "{name} Naga stride mismatch"
        );
        let fields = expected["members"].as_array().expect("scene ABI fields");
        assert_eq!(
            fields.len(),
            members.len(),
            "{name} Naga field count mismatch"
        );
        for (field, member) in fields.iter().zip(members) {
            assert_eq!(
                field["name"].as_str(),
                member.name.as_deref(),
                "{name} Naga field name mismatch"
            );
            assert_eq!(
                field["offsetBytes"].as_u64(),
                Some(member.offset as u64),
                "{name} Naga field offset mismatch"
            );
        }
    }
    println!("cargo:warning=Validated scene ABI sizes and member offsets against Naga");
}
