use std::path::Path;
use std::process::Command;

fn main() {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    println!("cargo:rerun-if-changed=tools/assemble-shaders.mjs");
    println!("cargo:rerun-if-changed=../shaders/webgpu");
    println!("cargo:rerun-if-changed=../engine/water/wave-model.js");
    println!("cargo:rerun-if-changed=../engine/ring.js");

    let status = Command::new("node")
        .arg("tools/assemble-shaders.mjs")
        .current_dir(manifest)
        .status()
        .expect("failed to launch shader assembler (is node installed?)");

    if !status.success() {
        panic!("shader assembly failed");
    }

    compile_ray_wgsl_to_spirv(manifest);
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
