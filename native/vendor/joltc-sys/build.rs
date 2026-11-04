use std::env;
use std::path::Path;

use anyhow::Context;

fn main() {
    // CMake and C++ edits must invalidate Cargo's build-script cache too.
    println!("cargo:rerun-if-changed=JoltC");
    let flags = build_flags();

    build_joltc();
    link();
    generate_bindings(&flags).unwrap();
}

fn build_joltc() {
    let mut config = cmake::Config::new("JoltC");

    // We always have to build in Release.
    //
    // On Windows, Rust always links against the non-debug CRT. Using the Debug
    // profile (which the cmake crate will sometimes pick by default) causes
    // Jolt/JoltC to be linked against the debug CRT, causing linker issues.
    //
    // Static versus DLL CRT linkage is selected from Cargo target features below.
    //
    // As a nice side effect, this ensures that we build with a known
    // configuration instead of accidentally enabling or disabling extra
    // features just based on opt-level.
    config.profile("Release");

    // Jolt fails to compile via the cmake crate without specifying exception
    // handling behavior under MSVC. I'm not sure that this is the correct
    // exception handling mode.
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap();
    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        config.cxxflag("/EHsc");
        let static_crt = env::var("CARGO_CFG_TARGET_FEATURE")
            .unwrap_or_default().split(',').any(|feature| feature == "crt-static");
        // Match Rust and the shared C++ bridge instead of mixing /MT and /MD.
        config.static_crt(static_crt);
        config.define("USE_STATIC_MSVC_RUNTIME_LIBRARY", if static_crt { "ON" } else { "OFF" });
    }

    if target_os == "android" {
        println!("cargo:rerun-if-env-changed=ANDROID_ABI");
        println!("cargo:rerun-if-env-changed=ANDROID_PLATFORM");
        let abi = env::var("ANDROID_ABI").unwrap_or_else(|_| {
            match env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
                "aarch64" => "arm64-v8a",
                "arm" => "armeabi-v7a",
                "x86_64" => "x86_64",
                "x86" => "x86",
                arch => panic!("Unsupported Android target architecture: {arch}"),
            }
            .to_owned()
        });
        let platform = env::var("ANDROID_PLATFORM").unwrap_or_else(|_| "android-29".to_owned());
        // Config inspects this definition to recognize the environment-supplied NDK toolchain.
        config.define("ANDROID_ABI", abi);
        config.define("ANDROID_PLATFORM", platform);
        config.define("ANDROID_STL", "c++_shared");
        config.define("CMAKE_POSITION_INDEPENDENT_CODE", "ON");
        // Android x86 ABIs do not guarantee these optional instruction sets.
        if matches!(env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str(), "x86" | "x86_64") {
            config.define("USE_AVX", "OFF");
            config.define("USE_AVX2", "OFF");
            config.define("USE_AVX512", "OFF");
            config.define("USE_F16C", "OFF");
            config.define("USE_FMADD", "OFF");
            config.define("USE_LZCNT", "OFF");
            config.define("USE_TZCNT", "OFF");
        }
    }

    // Having IPO/LTO turned on breaks lld on Windows.
    config.configure_arg("-DINTERPROCEDURAL_OPTIMIZATION=OFF");

    // These feature flags go through CMake and affect compilation of both Jolt
    // and JoltC.
    if cfg!(feature = "double-precision") {
        config.configure_arg("-DDOUBLE_PRECISION=ON");
    }
    if cfg!(feature = "object-layer-u32") {
        config.configure_arg("-DOBJECT_LAYER_BITS=32");
    }

    let mut dst = config.build();

    // Jolt and JoltC put libraries in the 'lib' subfolder. This goes against
    // the docs of the cmake crate, but it's possible that it's just mishandling
    // an output path and not account for the install target's configurability.
    dst.push("lib");

    println!("cargo:rustc-link-search=native={}", dst.display());
}

fn link() {
    println!("cargo:rustc-link-lib=Jolt");
    println!("cargo:rustc-link-lib=joltc");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-lib=c++_shared");
    }
}

/// Generate build flags specifically for generating bindings.
///
/// This is redundant with Jolt and JoltC's CMake files, which do this mapping
/// for us, but we're unable to leverage that config when running bindgen.
fn build_flags() -> Vec<(&'static str, &'static str)> {
    let mut flags = Vec::new();

    // Force the debug renderer on. In the future, we might want to tie this to
    // a crate feature.
    flags.push(("JPH_DEBUG_RENDERER", "ON"));

    // It's important that these flags are never out of sync for Jolt and JoltC.
    if cfg!(feature = "double-precision") {
        flags.push(("JPC_DOUBLE_PRECISION", "ON"));
        flags.push(("JPH_DOUBLE_PRECISION", "ON"));
    }

    if cfg!(feature = "object-layer-u32") {
        flags.push(("JPC_OBJECT_LAYER_BITS", "32"));
        flags.push(("JPH_OBJECT_LAYER_BITS", "32"));
    }

    flags
}

fn generate_bindings(flags: &[(&'static str, &'static str)]) -> anyhow::Result<()> {
    let mut builder = bindgen::Builder::default()
        .parse_callbacks(Box::new(bindgen::CargoCallbacks::new()))
        .header("JoltC/JoltC/JoltC.h")
        .clang_arg("-IJoltC")
        .allowlist_item("JPC_.*")
        .default_enum_style(bindgen::EnumVariation::Consts)
        .prepend_enum_name(false);

    for (key, value) in flags {
        builder = builder.clang_arg(format!("-D{key}={value}"));
    }

    let bindings = builder
        .generate()
        .context("failed to generate JoltC bindings")?;

    let out_path = Path::new(&env::var("OUT_DIR").unwrap()).join("bindings.rs");
    bindings
        .write_to_file(out_path)
        .context("Couldn't write bindings!")
}
