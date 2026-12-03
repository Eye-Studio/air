use std::collections::BTreeSet;
use std::env;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-env-changed=CARGO_MANIFEST_DIR");
    println!("cargo:rerun-if-env-changed=AIR_GLASS_SKY_STAGE");
    println!("cargo:rerun-if-env-changed=AIR_NATIVE_RECONSTRUCTED_GLASS_QA");
    println!("cargo:rerun-if-env-changed=AIR_NATIVE_DIRECTIONAL_SHADOW_QA");
    println!("cargo:rerun-if-env-changed=AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE");
    println!("cargo:rerun-if-env-changed=AIR_NATIVE_CHARACTER_INDEXED_SHADOW_BVH");
    println!("cargo:rerun-if-env-changed=AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME");
    println!("cargo:rerun-if-env-changed=AIR_NATIVE_INDEXED_SHADOW_BVH_ANDROID_QA_ARM");
    let manifest_dir =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("Current Cargo package"));
    let manifest = manifest_dir.as_path();
    for path in [
        "tools/export-default-relief.mjs",
        "tools/earth-terrain-assets.mjs",
        "../tools/global-relief-transfer.mjs",
        "../engine/terrain/global-relief.mjs",
        "../engine/terrain/global-relief-contract.mjs",
        "../engine/world.js",
        "../engine/bodies.js",
        "../assets/world/terrain/global/relief-10min.json",
        "../assets/world/terrain/global/relief-10min.airdem",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    assert!(
        Command::new("node")
            .arg("tools/export-default-relief.mjs")
            .arg(env::var_os("OUT_DIR").expect("Cargo output directory"))
            .current_dir(manifest)
            .status()
            .expect("Node default global relief exporter")
            .success(),
        "Default global relief export failed"
    );
    for path in ["tools/export-global-relief-contract.mjs", "../engine/terrain/global-relief-contract.mjs"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let relief_contract = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("global-relief-contract.rs");
    assert!(Command::new("node").arg("tools/export-global-relief-contract.mjs").arg(relief_contract)
        .current_dir(manifest).status().expect("Node global relief contract exporter").success(),
        "Shared global relief contract export failed");
    for path in ["tools/export-reflection-demand.mjs", "../engine/render/reflection-demand.js"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let reflection_demand = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("reflection-demand.rs");
    assert!(Command::new("node").arg("tools/export-reflection-demand.mjs").arg(reflection_demand)
        .current_dir(manifest).status().expect("Node reflection demand exporter").success(),
        "Shared reflection demand export failed");
    for path in ["tools/export-player-camera.mjs", "../engine/player.js", "../engine/world.js"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let player_camera = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("player-camera-contract.rs");
    assert!(Command::new("node").arg("tools/export-player-camera.mjs").arg(player_camera)
        .current_dir(manifest).status().expect("Node player camera exporter").success(),
        "Shared player camera export failed");
    for path in ["tools/export-earth-scene.mjs","tools/earth-terrain-assets.mjs",
        "../engine/terrain/asset-loader.js","../engine/terrain/runtime-patch.js",
        "../engine/terrain/height-grid.js","../engine/terrain/gpu-packet.js",
        "../assets/world/terrain/patches/earth-spawn-z14.json",
        "../assets/world/terrain/patches/earth-spawn-z14.mesh.bin"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let earth_scene=PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory")).join("earth-scene.json");
    assert!(Command::new("node").arg("tools/export-earth-scene.mjs").arg(earth_scene)
        .current_dir(manifest).status().expect("Node DEM Earth exporter").success(),
        "DEM Earth export failed (no silent sphere fallback)");
    for path in [
        "tools/export-rocket-mission.mjs",
        "../engine/game/rocket-mission-spec.mjs",
        "../engine/game/rocket-flight-controls.mjs",
        "../engine/physics/rocket-contact-world.mjs",
        "../engine/bodies.js",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let rocket_mission = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("rocket-mission.json");
    assert!(
        Command::new("node")
            .arg("tools/export-rocket-mission.mjs")
            .arg(rocket_mission)
            .current_dir(manifest)
            .status()
            .expect("Node Rocket mission exporter")
            .success(),
        "Rocket mission export failed"
    );
    for path in [
        "tools/export-surface-contract.mjs",
        "../engine/terrain/gpu-packet.js",
        "../engine/water/gpu-packet.js",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let surface_contract = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("surface-contract.rs");
    assert!(
        Command::new("node")
            .arg("tools/export-surface-contract.mjs")
            .arg(surface_contract)
            .current_dir(manifest)
            .status()
            .expect("Node surface contract exporter")
            .success(),
        "Surface contract export failed"
    );
    for path in [
        "tools/export-planet-scene.mjs",
        "../engine/scene.js",
        "../engine/world.js",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let planet_scene = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("planet-scene.json");
    assert!(
        Command::new("node")
            .arg("tools/export-planet-scene.mjs")
            .arg(planet_scene)
            .current_dir(manifest)
            .status()
            .expect("Node planet authoring exporter")
            .success(),
        "Planet authoring export failed"
    );
    println!("cargo:rerun-if-changed=tools/assemble-shaders.mjs");
    println!("cargo:rerun-if-changed=../tools/helpers/specular-cooperative-qa.mjs");
    for path in [
        "tools/export-lab-scene.mjs",
        "../engine/scene-lab-room.js",
        "../engine/player.js",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let lab_scene = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("lab-scene.json");
    assert!(
        Command::new("node")
            .arg("tools/export-lab-scene.mjs")
            .arg(lab_scene)
            .current_dir(manifest)
            .status()
            .expect("Node Lab authoring exporter")
            .success(),
        "Lab authoring export failed"
    );
    for path in [
        "tools/export-lake-scene.mjs",
        "../engine/game/lake-scene.js",
        "../engine/terrain/height-grid.js",
        "../engine/terrain/runtime-patch.js",
        "../engine/water/basin.js",
        "../engine/water/planet-basin.js",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let lake_scene = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("lake-scene.json");
    assert!(
        Command::new("node")
            .arg("tools/export-lake-scene.mjs")
            .arg(lake_scene)
            .current_dir(manifest)
            .status()
            .expect("Node Lake authoring exporter")
            .success(),
        "Lake authoring export failed"
    );
    for path in [
        "tools/export-forest-scene.mjs",
        "../engine/game/forest-scene.mjs",
        "../engine/game/forest-ground.mjs",
        "../engine/world/local-fog-volume.mjs",
        "../engine/scene.js",
        "../engine/world.js",
        "../engine/player.js",
        "../rhi/rigid-surface-pass.mjs",
        "../assets/forest/palette.svg",
        "../assets/forest/ground.svg",
        "../assets/forest/bark.png",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    assert!(
        Command::new("node")
            .arg("tools/export-forest-scene.mjs")
            .arg(out.join("forest-scene.json"))
            .arg(out.join("forest-mesh.bin"))
            .current_dir(manifest)
            .status()
            .expect("Node forest authoring exporter")
            .success(),
        "Forest authoring export failed"
    );
    println!("cargo:rerun-if-changed=tools/scene-abi.mjs");
    for path in [
        "tools/export-orbit-contract.mjs",
        "../engine/ring.js",
        "../engine/physics/ring-shell.js",
        "../tools/orbital-render-dimensions.mjs",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let orbit_contract = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("orbit-contract.rs");
    assert!(
        Command::new("node")
            .arg("tools/export-orbit-contract.mjs")
            .arg(orbit_contract)
            .current_dir(manifest)
            .status()
            .expect("Node orbital contract exporter")
            .success(),
        "Orbital contract export failed"
    );
    for path in [
        "tools/export-indexed-bmng-contract.mjs",
        "../tools/helpers/indexed-bmng-imagery-contract.mjs",
        "../engine/world/bmng-pyramid-source.mjs",
        "../engine/world/bmng-source.mjs",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let indexed_bmng_contract = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("indexed-bmng-contract.rs");
    assert!(
        Command::new("node")
            .arg("tools/export-indexed-bmng-contract.mjs")
            .arg(&indexed_bmng_contract)
            .current_dir(manifest)
            .status()
            .expect("Node indexed BMNG contract exporter")
            .success(),
        "Indexed BMNG contract export failed"
    );
    println!("cargo:rerun-if-changed=../rhi/webgpu-pro-pipelines.js");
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
    validate_profile_wgsl(manifest);
    emit_indexed_shadow_bvh_runtime_build_contract(manifest);
    emit_android_indexed_shadow_bvh_qa_arm();
    validate_atomic_wgsl(manifest);
    validate_mipmap_wgsl(manifest);
    validate_exposure_meter_wgsl(manifest);
    validate_character_wgsl(manifest);
    validate_rigid_wgsl(manifest);
    validate_plume_wgsl(manifest);
    validate_local_fog_wgsl(manifest);
    validate_global_relief_wgsl(manifest);
    validate_positive_field_interval_qa_wgsl(manifest);
    validate_cooperative_atmosphere_wgsl(manifest);
    emit_post_abi(manifest);
    compile_ray_wgsl_to_spirv(manifest);
    if env::var_os("CARGO_FEATURE_NATIVE_JOLT").is_some() {
        build_jolt_player_settings(manifest);
    }
}

fn build_jolt_player_settings(manifest: &Path) {
    println!("cargo:rerun-if-changed=src/physics/player-settings.cpp");
    println!("cargo:rerun-if-changed=src/physics/rocket-contacts.cpp");
    let jolt_headers = manifest.join("vendor/joltc-sys/JoltC/JoltPhysics");
    assert!(
        jolt_headers.join("Jolt/Physics/PhysicsSystem.h").is_file(),
        "Pinned vendored Jolt header source is missing"
    );
    println!("cargo:rerun-if-changed={}", jolt_headers.join("Jolt").display());
    println!("cargo:rerun-if-changed=vendor/joltc-sys/build.rs");
    let target = env::var("TARGET").expect("Cargo target");
    let mut build = cc::Build::new();
    build
        .cpp(true)
        .std("c++17")
        .file(manifest.join("src/physics/player-settings.cpp"))
        .file(manifest.join("src/physics/rocket-contacts.cpp"))
        .include(&jolt_headers)
        .define("NDEBUG", None)
        .define("JPH_DEBUG_RENDERER", None)
        .define("JPH_PROFILE_ENABLED", None)
        .define("JPH_FLOATING_POINT_EXCEPTIONS_ENABLED", None);
    if target.ends_with("windows-msvc") {
        build.flag("/EHsc");
    }
    if env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64") {
        if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
            // Match vendored Jolt's Android baseline; optional AVX/BMI features stay off.
            build
                .define("JPH_USE_SSE4_1", None)
                .define("JPH_USE_SSE4_2", None)
                .flag("-msse4.1")
                .flag("-msse4.2");
        } else {
            for flag in [
                "AVX2", "AVX", "SSE4_1", "SSE4_2", "LZCNT", "TZCNT", "F16C", "FMADD",
            ] {
                build.define(&format!("JPH_USE_{flag}"), None);
            }
            if target.ends_with("windows-msvc") {
                build.flag("/arch:AVX2");
            } else {
                build
                    .flag("-mavx2")
                    .flag("-mfma")
                    .flag("-mf16c")
                    .flag("-mlzcnt")
                    .flag("-mbmi");
            }
        }
    }
    build.compile("air_jolt_player_settings");
}

fn struct_location_count(module: &naga::Module, name: &str) -> (u32, Vec<u32>) {
    let (_, ty) = module
        .types
        .iter()
        .find(|(_, t)| t.name.as_deref() == Some(name))
        .unwrap_or_else(|| panic!("missing shared character type {name}"));
    let naga::TypeInner::Struct { members, span } = &ty.inner else {
        panic!("{name} is not a struct");
    };
    let locations = members
        .iter()
        .filter_map(|member| match member.binding.as_ref()? {
            naga::Binding::Location { location, .. } => Some(*location),
            _ => None,
        })
        .collect::<Vec<_>>();
    (*span, locations)
}

fn validate_cooperative_atmosphere_wgsl(manifest: &Path) {
    for (file, entry) in [("atmosphere-segment-cooperative.wgsl", "atmosphereCooperativeMain"),
        ("atmosphere-composite-cooperative.wgsl", "atmosphereMain")] {
        let source = std::fs::read_to_string(manifest.join("shaders/generated").join(file))
            .expect("read cooperative atmosphere module");
        let module = naga::front::wgsl::parse_str(&source).expect("parse cooperative atmosphere segment");
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
            .validate(&module).expect("validate cooperative atmosphere segment");
        assert!(module.entry_points.iter().any(|e| e.name == entry && e.workgroup_size == [16, 4, 1]));
        assert!(module.global_variables.iter().any(|(_, v)| v.name.as_deref() == Some("globalRelief")
            && v.binding.as_ref().is_some_and(|b| b.group == 0 && b.binding == 18)));
        println!("cargo:warning=Validated shared cooperative atmosphere segment (not native frame integration)");
    }
}

fn validate_global_relief_wgsl(manifest: &Path) {
    let source = std::fs::read_to_string(manifest.join("shaders/generated/global-relief-trace.wgsl"))
        .expect("read shared global relief trace");
    let module = naga::front::wgsl::parse_str(&source).expect("parse shared global relief trace");
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
        .validate(&module).expect("validate shared global relief trace");
    assert!(module.global_variables.iter().any(|(_, v)| v.name.as_deref() == Some("globalRelief")
        && v.binding.as_ref().is_some_and(|b| b.group == 0 && b.binding == 18)));
    println!("cargo:warning=Validated shared opt-in global relief trace (not native runtime parity)");
}

fn validate_positive_field_interval_qa_wgsl(manifest: &Path) {
    let generated = manifest.join("shaders/generated/qa");
    let baseline = std::fs::read_to_string(
        generated.join("global-positive-field-interval-baseline.wgsl"),
    )
    .expect("read global positive field interval QA baseline");
    let candidate = std::fs::read_to_string(
        generated.join("global-positive-field-interval-candidate.wgsl"),
    )
    .expect("read global positive field interval QA candidate");
    assert_ne!(baseline, candidate, "QA candidate must rewrite distance roots");
    assert!(
        !baseline.contains("var globalSupportReach"),
        "baseline must remain unfused dry relief distance"
    );
    assert!(
        candidate.contains("var globalSupportReach"),
        "QA candidate must include shared positive-exterior support step"
    );
    let overview_cell = std::fs::read_to_string(generated.join("overview-relief-cell-trace.wgsl"))
        .expect("read overview-v1 cell QA trace");
    assert_ne!(baseline, overview_cell);
    let runtime_cell = std::fs::read_to_string(generated.join("overview-relief-cell-runtime-trace.wgsl"))
        .expect("read overview-v1 cell runtime opt-in trace");
    for (label, source) in [("baseline", &baseline), ("candidate", &candidate), ("overview cell", &overview_cell), ("runtime cell", &runtime_cell)] {
        let module = naga::front::wgsl::parse_str(source)
            .unwrap_or_else(|_| panic!("parse global positive field interval QA {label}"));
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::default(),
        )
        .validate(&module)
        .unwrap_or_else(|_| panic!("validate global positive field interval QA {label}"));
        assert!(
            module.entry_points.iter().any(|e| e.name == "traceMain"),
            "QA {label} must keep shared traceMain entry"
        );
    }
    println!(
        "cargo:warning=Validated opt-in global positive field interval QA trace pair (not runtime)"
    );
    for (label, entry) in [
        ("direct-prepare", "directMain"),
        ("direct-solar-visibility", "directMain"),
        ("atmosphere", "atmosphereMain"),
    ] {
        let baseline = std::fs::read_to_string(
            generated.join(format!("global-positive-field-interval-{label}-baseline.wgsl")),
        )
        .unwrap_or_else(|_| panic!("read global positive field interval QA {label} baseline"));
        let candidate = std::fs::read_to_string(
            generated.join(format!("global-positive-field-interval-{label}-candidate.wgsl")),
        )
        .unwrap_or_else(|_| panic!("read global positive field interval QA {label} candidate"));
        assert_ne!(baseline, candidate, "QA {label} candidate must rewrite distance roots");
        assert!(
            !baseline.contains("var globalSupportReach"),
            "{label} baseline must remain unfused dry relief distance"
        );
        assert!(
            candidate.contains("var globalSupportReach"),
            "{label} QA candidate must include shared positive-exterior support step"
        );
        for (arm, source) in [("baseline", &baseline), ("candidate", &candidate)] {
            let module = naga::front::wgsl::parse_str(source)
                .unwrap_or_else(|_| panic!("parse global positive field interval QA {label} {arm}"));
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::default(),
            )
            .validate(&module)
            .unwrap_or_else(|_| panic!("validate global positive field interval QA {label} {arm}"));
            assert!(
                module.entry_points.iter().any(|e| e.name == entry),
                "QA {label} {arm} must keep shared {entry} entry"
            );
        }
        if label == "direct-solar-visibility" {
            for (arm, source) in [("baseline", &baseline), ("candidate", &candidate)] {
                assert!(
                    source.contains("fn shadeSolarVisibility("),
                    "QA direct-solar-visibility {arm} must retain shadeSolarVisibility"
                );
                assert!(
                    source.contains("fn intersectGlobalReliefDistance("),
                    "QA direct-solar-visibility {arm} must retain relief distance root"
                );
            }
        }
        println!(
            "cargo:warning=Validated opt-in global positive field interval QA {label} pair (not runtime)"
        );
    }
}

fn validate_local_fog_wgsl(manifest: &Path) {
    for path in ["../shaders/webgpu/local-fog-compose.mjs", "../shaders/webgpu/local-fog-volume.mjs", "../shaders/webgpu/local-fog-lighting.mjs", "../shaders/webgpu/local-fog-ray.mjs"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let source=std::fs::read_to_string(manifest.join("shaders/generated/local-fog-compose.wgsl")).expect("shared local fog source");
    let module=naga::front::wgsl::parse_str(&source).expect("parse shared local fog");
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(),naga::valid::Capabilities::default())
        .validate(&module).expect("validate shared local fog");
    assert_eq!(struct_location_count(&module,"FogFrame").0,128);
    assert!(module.entry_points.iter().any(|e|e.name=="localFogComposeMain" && e.workgroup_size==[8,8,1]));
    let bindings=module.global_variables.iter().filter_map(|(_,v)|v.binding.as_ref()).map(|b|(b.group,b.binding)).collect::<BTreeSet<_>>();
    assert_eq!(bindings,[(0,0),(0,1),(0,2),(0,3)].into_iter().collect());
    println!("cargo:warning=Validated shared local fog WGSL/128B ABI (not native render integration)");
}

fn validate_plume_wgsl(manifest: &Path) {
    println!("cargo:rerun-if-changed=../shaders/webgpu/rocket-plume.mjs");
    let source=std::fs::read_to_string(manifest.join("shaders/generated/rocket-plume.wgsl")).expect("shared rocket plume");
    let module=naga::front::wgsl::parse_str(&source).expect("parse shared rocket plume");
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(),naga::valid::Capabilities::default())
        .validate(&module).expect("validate shared rocket plume");
    assert_eq!(struct_location_count(&module,"Camera").0,96,"shared plume uniform ABI");
    for (name,stage) in [("plumeVertex",naga::ShaderStage::Vertex),("plumeFragment",naga::ShaderStage::Fragment)] {
        assert!(module.entry_points.iter().any(|e|e.name==name&&e.stage==stage));
    }
}
fn validate_rigid_wgsl(manifest: &Path) {
    for path in ["../shaders/webgpu/rigid-pro-surface.mjs", "../shaders/webgpu/rigid-surface.mjs"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let source = std::fs::read_to_string(manifest.join("shaders/generated/rigid-pro.wgsl"))
        .expect("shared rigid Pro source");
    let module = naga::front::wgsl::parse_str(&source).expect("parse shared rigid Pro");
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
        .validate(&module).expect("validate shared rigid Pro");
    for (name, stage) in [("vsMain",naga::ShaderStage::Vertex),("fsMain",naga::ShaderStage::Fragment)] {
        assert!(module.entry_points.iter().any(|e|e.name==name&&e.stage==stage));
    }
    assert_eq!(struct_location_count(&module,"Frame").0,416,"shared rigid uniform ABI");
    assert_eq!(struct_location_count(&module,"Vertex").1,vec![0,1,2]);
    assert_eq!(struct_location_count(&module,"ProOutput").1,vec![0,1,2]);
    println!("cargo:warning=Validated shared rigid Pro WGSL/416B uniform/three MRTs (no GPU execution)");
}

fn validate_character_wgsl(manifest: &Path) {
    let source = std::fs::read_to_string(manifest.join("shaders/generated/character.wgsl"))
        .expect("shared character surface source");
    let module = naga::front::wgsl::parse_str(&source).expect("parse shared character");
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::default(),
    )
    .validate(&module)
    .expect("validate shared character");
    for (name, stage) in [
        ("vsMain", naga::ShaderStage::Vertex),
        ("fsMain", naga::ShaderStage::Fragment),
        ("fsPro", naga::ShaderStage::Fragment),
    ] {
        assert!(
            module
                .entry_points
                .iter()
                .any(|entry| entry.name == name && entry.stage == stage),
            "missing character entry {name}"
        );
    }
    let (uniform_span, _) = struct_location_count(&module, "Uniforms");
    // Host character-pass allocates a 512B uniform buffer; WGSL Uniforms must fit.
    assert!(
        uniform_span > 0 && uniform_span <= 512 && uniform_span % 16 == 0,
        "character Uniforms span {uniform_span} must fit the 512B host contract"
    );
    let (_, vs_locations) = struct_location_count(&module, "VSIn");
    assert_eq!(
        vs_locations,
        vec![0, 1, 2, 3],
        "character surface expects four vertex streams at locations 0-3"
    );
    let (_, fs_main_mrt) = struct_location_count(&module, "FragmentOutput");
    assert_eq!(fs_main_mrt, vec![0, 1], "fsMain dual-target MRT contract");
    let (_, fs_pro_mrt) = struct_location_count(&module, "ProCharacterOut");
    assert_eq!(fs_pro_mrt, vec![0, 1, 2], "fsPro three-target MRT contract");
    println!(
        "cargo:warning=Validated shared character WGSL entries/512B uniform/4 streams/MRT (no GPU execution)"
    );
}

fn validate_mipmap_wgsl(manifest: &Path) {
    let source = std::fs::read_to_string(manifest.join("shaders/generated/mipmap.wgsl"))
        .expect("shared mipmap source");
    let module = naga::front::wgsl::parse_str(&source).expect("parse shared mipmap");
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::default(),
    )
    .validate(&module)
    .expect("validate shared mipmap");
    for (name, stage) in [
        ("vs_main", naga::ShaderStage::Vertex),
        ("fs_main", naga::ShaderStage::Fragment),
    ] {
        assert!(module
            .entry_points
            .iter()
            .any(|e| e.name == name && e.stage == stage));
    }
    println!("cargo:warning=Validated shared mipmap WGSL (no GPU execution)");
}

fn validate_exposure_meter_wgsl(manifest: &Path) {
    let source = std::fs::read_to_string(manifest.join("shaders/generated/exposure-meter.wgsl"))
        .expect("shared exposure meter source");
    let module = naga::front::wgsl::parse_str(&source).expect("parse shared exposure meter");
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::default(),
    ).validate(&module).expect("validate shared exposure meter");
    assert!(module.entry_points.iter().any(|e|
        e.name == "meter" && e.stage == naga::ShaderStage::Compute));
    println!("cargo:warning=Validated shared exposure meter WGSL (no GPU execution)");
}

fn validate_atomic_wgsl(manifest: &Path) {
    let generated = manifest.join("shaders/generated");
    let catalog: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(generated.join("ray-atomic-manifest.json"))
            .expect("atomic catalog"),
    )
    .expect("parse atomic catalog");
    let passes = catalog["passes"].as_array().expect("atomic pass list");
    assert_eq!(passes.len(), 5);
    for pass in passes {
        let file = pass["file"].as_str().expect("atomic path");
        assert!(Path::new(file)
            .components()
            .all(|p| matches!(p, Component::Normal(_))));
        let source = std::fs::read_to_string(generated.join(file)).expect("atomic WGSL");
        let module =
            naga::front::wgsl::parse_str(&source).unwrap_or_else(|e| panic!("parse {file}: {e}"));
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::default(),
        )
        .validate(&module)
        .unwrap_or_else(|e| panic!("validate {file}: {e:?}"));
        assert!(module
            .entry_points
            .iter()
            .any(|p| p.name == pass["entryPoint"].as_str().expect("entry")
                && p.stage == naga::ShaderStage::Compute));
    }
    println!(
        "cargo:warning=Validated {} shared atomic WGSL modules (no GPU execution)",
        passes.len()
    );
}

fn emit_post_abi(manifest: &Path) {
    let generated = manifest.join("shaders/generated");
    let mut expected = None;
    for file in ["post.wgsl", "post-tiles.wgsl"] {
        let source = std::fs::read_to_string(generated.join(file)).expect("read shared post WGSL");
        let module = naga::front::wgsl::parse_str(&source).expect("parse shared post WGSL");
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::default(),
        )
        .validate(&module)
        .expect("validate shared post WGSL");
        let (_, ty) = module
            .types
            .iter()
            .find(|(_, t)| t.name.as_deref() == Some("PostUniforms"))
            .expect("PostUniforms missing");
        let naga::TypeInner::Struct { members, span } = &ty.inner else {
            panic!("PostUniforms is not a struct")
        };
        let shape = (
            *span,
            members
                .iter()
                .map(|m| (m.name.clone().expect("named post member"), m.offset))
                .collect::<Vec<_>>(),
        );
        if let Some(expected) = &expected {
            assert_eq!(&shape, expected, "Post/tile uniform layouts disagree");
            continue;
        }
        let mut rust=format!("// Generated by Naga from shared PostUniforms.\npub const SIZE_BYTES:usize={span};\npub const FLOATS:usize={};\n",span/4);
        for (name, offset) in &shape.1 {
            assert_eq!(offset % 4, 0);
            let mut constant = String::new();
            for (i, c) in name.chars().enumerate() {
                if i > 0 && c.is_ascii_uppercase() {
                    constant.push('_');
                }
                constant.push(c.to_ascii_uppercase());
            }
            rust.push_str(&format!("pub const {constant}:usize={};\n", offset / 4));
        }
        let (_, tile_size) = module
            .constants
            .iter()
            .find(|(_, c)| c.name.as_deref() == Some("TILE_SIZE"))
            .expect("post tile size");
        let naga::Expression::Literal(naga::Literal::I32(tile_size)) =
            module.global_expressions[tile_size.init]
        else {
            panic!("post tile size must be a constant integer")
        };
        assert!(tile_size > 0);
        rust.push_str(&format!("pub const TILE_SIZE:u32={tile_size};\n"));
        std::fs::write(generated.join("post-abi.rs"), rust).expect("write native post ABI");
        expected = Some(shape);
    }
    println!("cargo:warning=Derived native post ABI from shared WGSL and validated tile layout");
}

const INDEXED_SHADOW_BVH_RUNTIME_ENV: &str = "AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME";
const INDEXED_SHADOW_BVH_ANDROID_QA_ARM_ENV: &str = "AIR_NATIVE_INDEXED_SHADOW_BVH_ANDROID_QA_ARM";
const INDEXED_SHADOW_BVH_CHARACTER_QA_ENV: &str = "AIR_NATIVE_CHARACTER_INDEXED_SHADOW_BVH";
const INDEXED_SHADOW_BVH_RUNTIME_PROFILE: &str = "world-dry-relief";
const INDEXED_SHADOW_BVH_HEADER_TAG: f32 = 1.0;

fn strict_shader_qa_flag(name: &str) -> bool {
    match env::var(name) {
        Ok(value) if value.is_empty() || value == "0" => false,
        Ok(value) if value == "1" => true,
        Ok(value) => panic!("Invalid {name}={value:?}; expected unset, 0, or 1"),
        Err(_) => false,
    }
}

fn assert_disjoint_native_shader_qa_flags() {
    let runtime = strict_shader_qa_flag(INDEXED_SHADOW_BVH_RUNTIME_ENV);
    let sidecar = strict_shader_qa_flag(INDEXED_SHADOW_BVH_CHARACTER_QA_ENV);
    assert!(
        !(runtime && sidecar),
        "{INDEXED_SHADOW_BVH_RUNTIME_ENV} cannot be combined with {INDEXED_SHADOW_BVH_CHARACTER_QA_ENV}"
    );
    if runtime {
        for (name, label) in [
            ("AIR_GLASS_SKY_STAGE", "Glass Sky stage export"),
            ("AIR_NATIVE_RECONSTRUCTED_GLASS_QA", "reconstructed Glass QA"),
            ("AIR_NATIVE_DIRECTIONAL_SHADOW_QA", "directional shadow QA"),
            ("AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE", "Glass transmission miss reuse"),
        ] {
            assert!(
                !strict_shader_qa_flag(name),
                "{INDEXED_SHADOW_BVH_RUNTIME_ENV} cannot be combined with {label}"
            );
        }
    }
}

fn emit_indexed_shadow_bvh_runtime_build_contract(manifest: &Path) {
    assert_disjoint_native_shader_qa_flags();
    let runtime = strict_shader_qa_flag(INDEXED_SHADOW_BVH_RUNTIME_ENV);
    let generated = manifest.join("shaders/generated");
    let contract_path = generated.join("indexed-shadow-bvh-runtime-contract.json");
    println!("cargo:rerun-if-changed={}", contract_path.display());
    let contract: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(&contract_path)
            .expect("read indexed shadow BVH runtime contract"),
    )
    .expect("parse indexed shadow BVH runtime contract");
    assert_eq!(contract["schemaVersion"], 1);
    assert_eq!(
        contract["optIn"].as_str(),
        Some(INDEXED_SHADOW_BVH_RUNTIME_ENV),
    );
    assert_eq!(contract["enabled"].as_bool(), Some(runtime));
    assert_eq!(
        contract["profileId"].as_str(),
        Some(INDEXED_SHADOW_BVH_RUNTIME_PROFILE),
    );
    let out_dir = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    let mut rust = String::from(
        "// Generated by native/build.rs from indexed-shadow-bvh-runtime-contract.json.\n",
    );
    rust.push_str(&format!(
        "pub const ENABLED: bool = {runtime};\n\
pub const OPT_IN_ENV: &str = {INDEXED_SHADOW_BVH_RUNTIME_ENV:?};\n\
pub const PROFILE_ID: &str = {INDEXED_SHADOW_BVH_RUNTIME_PROFILE:?};\n\
pub const HEADER_TAG: f32 = {INDEXED_SHADOW_BVH_HEADER_TAG};\n\
pub const HEADER_TAG_BITS: u32 = {header_bits};\n",
        header_bits = INDEXED_SHADOW_BVH_HEADER_TAG.to_bits(),
    ));
    if runtime {
        println!("cargo:rustc-cfg=air_native_indexed_shadow_bvh_runtime");
        let digests = contract["characterChunkDigest"].as_object().expect("digest map");
        for (key, const_name) in [
            ("default", "DEFAULT"),
            ("indexedRouted", "INDEXED_ROUTED"),
            ("queryOnly", "QUERY_ONLY"),
        ] {
            let digest = digests[key].as_str().unwrap_or_else(|| panic!("missing digest {key}"));
            assert_eq!(digest.len(), 64, "{key} digest must be sha256 hex");
            assert!(
                digest.bytes().all(|b| b.is_ascii_hexdigit()),
                "{key} digest must be hexadecimal"
            );
            rust.push_str(&format!(
                "pub const CHARACTER_CHUNK_DIGEST_{const_name}: &str = {digest:?};\n"
            ));
        }
        assert_eq!(
            contract["headerTag"]["value"].as_f64(),
            Some(f64::from(INDEXED_SHADOW_BVH_HEADER_TAG)),
        );
        validate_indexed_shadow_bvh_runtime_profile_wgsl(manifest, &contract);
    } else {
        assert_indexed_shadow_bvh_runtime_baseline_profile(manifest);
    }
    std::fs::write(out_dir.join("indexed-shadow-bvh-runtime.rs"), rust)
        .expect("write indexed shadow BVH runtime marker");
    println!(
        "cargo:warning=Exported indexed shadow BVH runtime build contract (enabled={runtime}; not native renderer selection)"
    );
}

fn emit_android_indexed_shadow_bvh_qa_arm() {
    match env::var(INDEXED_SHADOW_BVH_ANDROID_QA_ARM_ENV) {
        Err(_) => {}
        Ok(value) if value.is_empty() => {}
        Ok(value) => {
            assert!(
                matches!(value.as_str(), "legacy" | "indexed"),
                "Invalid {INDEXED_SHADOW_BVH_ANDROID_QA_ARM_ENV}={value:?}; expected legacy or indexed"
            );
            assert_eq!(
                env::var("CARGO_CFG_TARGET_OS").as_deref(),
                Ok("android"),
                "{INDEXED_SHADOW_BVH_ANDROID_QA_ARM_ENV} requires an Android cargo target"
            );
            assert!(
                env::var_os("CARGO_FEATURE_ANDROID_FRAME_PROFILE").is_some(),
                "{INDEXED_SHADOW_BVH_ANDROID_QA_ARM_ENV} requires Cargo feature android-frame-profile"
            );
            assert!(
                strict_shader_qa_flag(INDEXED_SHADOW_BVH_RUNTIME_ENV),
                "{INDEXED_SHADOW_BVH_ANDROID_QA_ARM_ENV} requires {INDEXED_SHADOW_BVH_RUNTIME_ENV}=1"
            );
            println!(
                "cargo:rustc-env={INDEXED_SHADOW_BVH_ANDROID_QA_ARM_ENV}={value}"
            );
            println!(
                "cargo:warning=Exported Android indexed shadow BVH live QA arm={value:?} (compile-time rustc-env; not process env)"
            );
        }
    }
}

fn assert_indexed_shadow_bvh_runtime_baseline_profile(manifest: &Path) {
    let relief_dir = manifest
        .join("shaders/generated/ray-profiles")
        .join(INDEXED_SHADOW_BVH_RUNTIME_PROFILE);
    for entry in std::fs::read_dir(&relief_dir)
        .unwrap_or_else(|_| panic!("read relief profile dir {}", relief_dir.display()))
    {
        let entry = entry.expect("relief profile entry");
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("wgsl") {
            continue;
        }
        let source = std::fs::read_to_string(&path).expect("read relief profile WGSL");
        assert!(
            !source.contains("charIndexedShadowBvhActive"),
            "baseline relief profile must not include indexed shadow BVH routing ({})",
            path.file_name().and_then(|n| n.to_str()).unwrap_or("?")
        );
    }
}

fn validate_indexed_shadow_bvh_runtime_profile_wgsl(
    manifest: &Path,
    contract: &serde_json::Value,
) {
    let relief_dir = manifest
        .join("shaders/generated/ray-profiles")
        .join(INDEXED_SHADOW_BVH_RUNTIME_PROFILE);
    let routed = contract["routedStages"]
        .as_array()
        .expect("runtime routedStages");
    assert!(
        !routed.is_empty(),
        "runtime contract must list routed relief stages"
    );
    let route_marker = "if (charIndexedShadowBvhActive())";
    let legacy_query = "fn characterBvhQuery(";
    let header_guard = "fn charIndexedShadowBvhActive()";
    let tag = "const CHARACTER_INDEXED_SHADOW_BVH_TAG: f32 = 1.0;";
    for stage in routed {
        let name = stage.as_str().expect("routed stage name");
        let path = relief_dir.join(format!("{name}.wgsl"));
        let source = std::fs::read_to_string(&path).unwrap_or_else(|_| {
            panic!("read runtime relief stage {name}")
        });
        assert!(source.contains(route_marker), "{name} must gate indexed routing on header tag");
        assert!(source.contains(legacy_query), "{name} must keep legacy characterBvhQuery path");
        assert!(source.contains(header_guard), "{name} must retain header guard helper");
        assert!(
            source.contains("charIndexedShadowBvhHeader(0u) == CHARACTER_INDEXED_SHADOW_BVH_TAG")
                && source.contains("&& charIndexedShadowBvhHeader(3u) < 0.0"),
            "{name} must distinguish indexed headers from legacy root bounds"
        );
        assert!(source.contains(tag), "{name} must retain indexed header tag constant");
    }
    let trace = std::fs::read_to_string(relief_dir.join("ray-trace.wgsl"))
        .expect("read runtime relief trace");
    assert!(
        trace.contains("fn traceCharacter("),
        "runtime relief trace must preserve raster traceCharacter"
    );
    let catalog: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(manifest.join("shaders/generated/ray-native-profiles.json"))
            .expect("read native shader profiles"),
    )
    .expect("parse native shader profiles");
    let profile = catalog["profiles"]
        .as_array()
        .expect("profile list")
        .iter()
        .find(|p| p["id"].as_str() == Some(INDEXED_SHADOW_BVH_RUNTIME_PROFILE))
        .expect("world-dry-relief profile missing");
    for stage_name in routed {
        let name = stage_name.as_str().expect("routed stage name");
        let file_name = format!("{name}.wgsl");
        let rel = format!("ray-profiles/{INDEXED_SHADOW_BVH_RUNTIME_PROFILE}/{file_name}");
        let entry = profile_stage_entry_point(profile, &file_name);
        let source = std::fs::read_to_string(manifest.join("shaders/generated").join(&rel))
            .unwrap_or_else(|_| panic!("read profile WGSL {rel}"));
        let module = naga::front::wgsl::parse_str(&source)
            .unwrap_or_else(|e| panic!("parse runtime relief {rel}: {e}"));
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::default(),
        )
        .validate(&module)
        .unwrap_or_else(|e| panic!("validate runtime relief {rel}: {e:?}"));
        assert!(module.entry_points.iter().any(|p| p.name == entry
            && p.stage == naga::ShaderStage::Compute));
    }
    let trace_rel = profile["traceFile"]
        .as_str()
        .expect("profile trace file");
    let trace_source = std::fs::read_to_string(manifest.join("shaders/generated").join(trace_rel))
        .expect("read runtime relief trace from catalog");
    let trace_module = naga::front::wgsl::parse_str(&trace_source).expect("parse runtime relief trace");
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::default(),
    )
    .validate(&trace_module)
    .expect("validate runtime relief trace");
    assert!(trace_module
        .entry_points
        .iter()
        .any(|p| p.name == "traceMain" && p.stage == naga::ShaderStage::Compute));
    println!(
        "cargo:warning=Validated indexed shadow BVH runtime world-dry-relief WGSL ({count} routed stages; legacy header packets remain valid when tag inactive)",
        count = routed.len()
    );
}

fn profile_stage_entry_point(profile: &serde_json::Value, file_name: &str) -> String {
    if let Some(pass_id) = file_name
        .strip_prefix("ray-")
        .and_then(|stem| stem.strip_suffix(".wgsl"))
    {
        if let Some(pass) = profile["passes"]
            .as_array()
            .expect("profile passes")
            .iter()
            .find(|p| p["id"].as_str() == Some(pass_id))
        {
            return pass["entryPoint"]
                .as_str()
                .expect("pass entry")
                .to_owned();
        }
    }
    for graph in profile["graphs"].as_array().expect("profile graphs") {
        for stage in graph["stages"].as_array().expect("profile stages") {
            let rel = stage["file"].as_str().expect("profile stage file");
            if rel.ends_with(file_name) {
                return stage["entryPoint"]
                    .as_str()
                    .expect("profile stage entry")
                    .to_owned();
            }
        }
    }
    panic!("missing profile catalog entry for {file_name}");
}

fn validate_profile_wgsl(manifest: &Path) {
    let generated = manifest.join("shaders/generated");
    let catalog: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(generated.join("ray-native-profiles.json"))
            .expect("read native shader profiles"),
    )
    .expect("parse native shader profiles");
    assert_eq!(catalog["schemaVersion"], 1);
    let profiles = catalog["profiles"].as_array().expect("native profile list");
    assert_eq!(profiles.len(), 5);
    let mut count = 0;
    for profile in profiles {
        let id = profile["id"].as_str().expect("native profile id");
        assert!(matches!(id, "lab" | "world-dry" | "world-dry-relief" | "world-water" | "forest"));
        let orbital_geometry = match profile["params"].get("orbitalGeometry") {
            None => true,
            Some(value) => value.as_bool().expect("strict orbitalGeometry capability"),
        };
        assert_eq!(orbital_geometry, id != "forest");
        if id == "forest" {
            assert_eq!(profile["params"]["worldGeometry"], true);
            assert_eq!(profile["params"]["primaryWater"], false);
            assert_eq!(profile["params"]["lineLighting"], false);
        }
        let mut sources = vec![(
            profile["traceFile"].as_str().expect("profile trace"),
            "traceMain",
        )];
        for graph in profile["graphs"].as_array().expect("profile graphs") {
            assert_eq!(graph["bytesPerPixel"], graph["manifest"]["bytesPerPixel"]);
            assert_eq!(graph["stageOrder"], graph["manifest"]["stageOrder"]);
            for stage in graph["stages"].as_array().expect("profile stages") {
                sources.push((
                    stage["file"].as_str().expect("profile stage file"),
                    stage["entryPoint"].as_str().expect("profile entry"),
                ));
            }
        }
        for pass in profile["passes"].as_array().expect("profile atomic passes") {
            sources.push((
                pass["file"].as_str().expect("atomic file"),
                pass["entryPoint"].as_str().expect("atomic entry"),
            ));
        }
        for (file, entry) in sources {
            assert!(file.starts_with(&format!("ray-profiles/{id}/")) && file.ends_with(".wgsl"));
            assert!(Path::new(file)
                .components()
                .all(|p| matches!(p, Component::Normal(_))));
            let source = std::fs::read_to_string(generated.join(file)).expect("read profile WGSL");
            let module = naga::front::wgsl::parse_str(&source)
                .unwrap_or_else(|e| panic!("parse {file}: {e}"));
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::default(),
            )
            .validate(&module)
            .unwrap_or_else(|e| panic!("validate {file}: {e:?}"));
            assert!(module
                .entry_points
                .iter()
                .any(|p| p.name == entry && p.stage == naga::ShaderStage::Compute));
            count += 1;
        }
    }
    println!("cargo:warning=Validated {count} native profile WGSL modules (no GPU execution)");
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
