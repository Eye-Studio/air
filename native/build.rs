use std::path::Path;
use std::process::Command;

fn main() {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    println!("cargo:rerun-if-changed=tools/assemble-shaders.mjs");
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

    validate_generated_modules(manifest);
    compile_ray_wgsl_to_spirv(manifest);
}

fn validate_generated_modules(manifest: &Path) {
    let generated = manifest.join("shaders/generated");
    let list_path = generated.join("validation-modules.txt");
    let list = std::fs::read_to_string(&list_path).expect("read shader validation module list");
    assert!(!list.trim().is_empty(), "empty shader validation module list");
    for name in list.lines() {
        assert!(
            !name.contains('/') && !name.contains('\\') && name.ends_with(".wgsl"),
            "invalid shader module name: {name}"
        );
        let path = generated.join(name);
        println!("cargo:rerun-if-changed={}", path.display());
        let source = std::fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("read {name}: {error}"));
        let module = naga::front::wgsl::parse_str(&source)
            .unwrap_or_else(|error| panic!("parse {name}: {}", error.emit_to_string(&source)));
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::default(),
        )
        .validate(&module)
        .unwrap_or_else(|error| panic!("validate {name}: {error:?}"));
    }
}

fn compile_ray_wgsl_to_spirv(manifest: &Path) {
    let wgsl_path = manifest.join("shaders/generated/ray.wgsl");
    let spv_path = manifest.join("shaders/generated/ray.spv");
    println!("cargo:rerun-if-changed={}", wgsl_path.display());

    let source = std::fs::read_to_string(&wgsl_path).expect("read ray.wgsl");
    let module = naga::front::wgsl::parse_str(&source).expect("parse ray.wgsl");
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
    println!("cargo:warning=Compiled ray.wgsl -> ray.spv ({} bytes)", words.len() * 4);
}
