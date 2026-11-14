use std::collections::BTreeSet;
use std::env;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-env-changed=CARGO_MANIFEST_DIR");
    println!("cargo:rerun-if-env-changed=AIR_GLASS_SKY_STAGE");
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
    println!("cargo:rerun-if-changed=tools/compact-dry-specular.mjs");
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
    for path in ["tools/export-forest-scene.mjs", "../engine/game/forest-scene.mjs", "../engine/game/forest-ground.mjs", "../engine/world/local-fog-volume.mjs",
        "../engine/scene.js", "../engine/world.js", "../engine/player.js", "../rhi/rigid-surface-pass.mjs",
        "../assets/forest/palette.svg", "../assets/forest/ground.svg"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    assert!(Command::new("node").arg("tools/export-forest-scene.mjs")
        .arg(out.join("forest-scene.json")).arg(out.join("forest-mesh.bin"))
        .current_dir(manifest).status().expect("Node forest authoring exporter").success(), "Forest authoring export failed");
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
    validate_atomic_wgsl(manifest);
    validate_mipmap_wgsl(manifest);
    validate_exposure_meter_wgsl(manifest);
    validate_dof_wgsl(manifest);
    validate_character_wgsl(manifest);
    validate_rigid_wgsl(manifest);
    validate_plume_wgsl(manifest);
    validate_local_fog_wgsl(manifest);
    validate_global_relief_wgsl(manifest);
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

fn validate_dof_wgsl(manifest: &Path) {
    for (file, entry, bindings, uniform) in [
        ("dof_prefilter.wgsl", "dofPrefilterMain", 7, Some(("Frame", 48))),
        ("dof_reduce.wgsl", "dofReduceMain", 8, None),
        ("dof_gather.wgsl", "dofGatherMain", 7, Some(("GatherFrame", 16))),
        ("dof_disc_gather.wgsl", "dofGatherMain", 7, Some(("GatherFrame", 16))),
        ("dof_area_gather.wgsl", "dofGatherMain", 7, Some(("GatherFrame", 16))),
        ("dof_coherent_prefilter.wgsl", "dofPrefilterMain", 7, Some(("Frame", 48))),
        ("dof_coherent_reduce.wgsl", "dofReduceMain", 8, None),
        ("dof_coherent_gather.wgsl", "dofGatherMain", 5, Some(("Frame", 48))),
        ("dof_split_gather.wgsl", "dofGatherMain", 7, Some(("Frame", 48))),
        ("dof_split_coarse_gather.wgsl", "dofCoarseGatherMain", 7, Some(("Frame", 48))),
        ("dof_split_reconstruct.wgsl", "dofReconstructMain", 8, Some(("Frame", 48))),
        ("dof_composite.wgsl", "dofCompositeMain", 8, Some(("Frame", 48))),
    ] {
        let source = std::fs::read_to_string(manifest.join("shaders/generated").join(file))
            .unwrap_or_else(|e| panic!("read standalone {file}: {e}"));
        let module = naga::front::wgsl::parse_str(&source)
            .unwrap_or_else(|e| panic!("parse standalone {file}: {e}"));
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default(),
        ).validate(&module).unwrap_or_else(|e| panic!("validate standalone {file}: {e}"));
        assert_eq!(module.entry_points.len(), 1, "{file} standalone entry count");
        let ep = &module.entry_points[0];
        assert_eq!(ep.name, entry, "{file} entry");
        assert_eq!(ep.stage, naga::ShaderStage::Compute, "{file} stage");
        assert_eq!(ep.workgroup_size, [8, 8, 1], "{file} workgroup");
        let actual: BTreeSet<_> = module.global_variables.iter()
            .filter_map(|(_, v)| v.binding.as_ref().map(|b| (b.group, b.binding))).collect();
        let expected: BTreeSet<_> = (0..bindings).map(|b| (0, b)).collect();
        assert_eq!(actual, expected, "{file} standalone bindings");
        if let Some((name, bytes)) = uniform {
            assert_eq!(struct_location_count(&module, name).0, bytes, "{file} uniform ABI");
        }
    }
    println!("cargo:warning=Validated standalone shared DOF WGSL (no native dispatch or GPU execution)");
    for (file, entry, bindings, workgroup) in [
        ("dof_reactive_seed.wgsl", "dofReactiveSeedMain", 4, [8, 8, 1]),
        ("dof_reactive_horizontal.wgsl", "dofReactiveHorizontalMain", 3, [128, 1, 1]),
        ("dof_reactive_vertical.wgsl", "dofReactiveVerticalMain", 3, [128, 1, 1]),
    ] {
        let source = std::fs::read_to_string(manifest.join("shaders/generated").join(file))
            .unwrap_or_else(|e| panic!("read reactive {file}: {e}"));
        let module = naga::front::wgsl::parse_str(&source)
            .unwrap_or_else(|e| panic!("parse reactive {file}: {e}"));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module).unwrap_or_else(|e| panic!("validate reactive {file}: {e}"));
        assert_eq!(module.entry_points.len(), 1, "{file} entry count");
        let ep = &module.entry_points[0];
        assert_eq!(ep.name, entry, "{file} entry");
        assert_eq!(ep.workgroup_size, workgroup, "{file} workgroup");
        assert_eq!(ep.stage, naga::ShaderStage::Compute, "{file} stage");
        let actual: BTreeSet<_> = module.global_variables.iter()
            .filter_map(|(_, v)| v.binding.as_ref().map(|b| (b.group, b.binding))).collect();
        assert_eq!(actual, (0..bindings).map(|b| (0, b)).collect(), "{file} bindings");
        assert_eq!(struct_location_count(&module, "Frame").0, 32, "{file} uniform ABI");
    }
    for (file, entry) in [
        ("dof_source_radiance.wgsl", "outputRadianceMain"),
        ("dof_resolved_output.wgsl", "outputMain"),
        ("dof_reactive_output.wgsl", "outputMain"),
        ("dof_focus_metadata.wgsl", "focusMetadataMain"),
    ] {
        let source = std::fs::read_to_string(manifest.join("shaders/generated").join(file))
            .unwrap_or_else(|e| panic!("read DOF radiance {file}: {e}"));
        let module = naga::front::wgsl::parse_str(&source)
            .unwrap_or_else(|e| panic!("parse DOF radiance {file}: {e}"));
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default(),
        ).validate(&module).unwrap_or_else(|e| panic!("validate DOF radiance {file}: {e}"));
        assert_eq!(module.entry_points.len(), 1, "{file} entry count");
        let ep = &module.entry_points[0];
        assert_eq!(ep.name, entry, "{file} entry");
        assert_eq!(ep.stage, naga::ShaderStage::Compute, "{file} stage");
        assert_eq!(ep.workgroup_size, [8, 8, 1], "{file} workgroup");
    }
    println!("cargo:warning=Validated shared DOF source radiance and resolved optics (no native dispatch)");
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
    assert_eq!(passes.len(), 8);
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

fn validate_fixed_split_color(module: &naga::Module, manifest: &serde_json::Value, file: &str) {
    assert_eq!(manifest["layoutKind"], "split-color-v1", "Unknown fixed layout: {file}");
    assert_eq!(manifest["specularStorage"], "split-color-v1");
    assert_eq!(manifest["capacity"], 16384);
    assert_eq!(manifest["fixedBindingBytes"], 4194304);
    assert!(manifest.get("bytesPerPixel").is_none() && manifest.get("recordType").is_none());
    let scratch = module.global_variables.iter().map(|(_, global)| global)
        .find(|global| global.binding.as_ref().is_some_and(|binding| binding.group == 2 && binding.binding == 0))
        .unwrap_or_else(|| panic!("Missing split-color binding: {file}"));
    assert_eq!(module.types[scratch.ty].name.as_deref(), Some("SpecularSplitScratch"));
    let naga::TypeInner::Struct { members, span } = &module.types[scratch.ty].inner else {
        panic!("Split-color binding must be fixed struct: {file}");
    };
    assert_eq!(*span, 4194304, "Actual split-color binding span: {file}");
    assert_eq!(members.len(), 3);
    let banks = manifest["banks"].as_array().expect("Split-color bank metadata");
    assert_eq!(banks.len(), 3);
    for (index, (name, offset, stride, element)) in [
        ("headers", 0u32, 80u32, "SpecularHeader"),
        ("inputs", 1310720, 160, "SpecularLeafInput"),
        ("colors", 3932160, 16, "vec4f"),
    ].into_iter().enumerate() {
        let member = &members[index];
        assert_eq!(member.name.as_deref(), Some(name));
        assert_eq!(member.offset, offset, "Actual bank offset: {file}/{name}");
        let naga::TypeInner::Array { base, size, stride: actual_stride } = &module.types[member.ty].inner else {
            panic!("Split-color bank must be fixed typed array: {file}/{name}");
        };
        assert!(matches!(size, naga::ArraySize::Constant(count) if count.get() == 16384), "Fixed bank capacity: {file}/{name}");
        assert_eq!(*actual_stride, stride, "Actual bank element stride: {file}/{name}");
        if element == "vec4f" {
            assert!(matches!(&module.types[*base].inner, naga::TypeInner::Vector { size: naga::VectorSize::Quad, scalar }
                if scalar.kind == naga::ScalarKind::Float && scalar.width == 4));
        } else {
            assert_eq!(module.types[*base].name.as_deref(), Some(element));
        }
        let meta = &banks[index];
        assert_eq!(meta["name"], name);
        assert_eq!(meta["offset"], offset);
        assert_eq!(meta["stride"], stride);
        assert_eq!(meta["count"], 16384);
        assert_eq!(meta["bytes"], stride * 16384);
        assert_eq!(meta["elementType"], element);
    }
    for (name, expected_size) in [("Hit", 96u32), ("SpecularStageBase", 64),
        ("SpecularHeader", 80), ("SpecularLeafInput", 160), ("SpecularSplitScratch", 4194304)] {
        let (_, ty) = module.types.iter().find(|(_, ty)| ty.name.as_deref() == Some(name))
            .unwrap_or_else(|| panic!("Missing split-color type: {file}/{name}"));
        let naga::TypeInner::Struct { members, span } = &ty.inner else { panic!("Non-struct {name}"); };
        assert_eq!(*span, expected_size, "Actual typed span: {file}/{name}");
        let meta = &manifest["layouts"][name];
        assert_eq!(meta["size"], expected_size);
        assert_eq!(meta["stride"], expected_size);
        let fields = meta["members"].as_array().expect("Typed field metadata");
        assert_eq!(members.len(), fields.len());
        for (member, field) in members.iter().zip(fields) {
            assert_eq!(member.name.as_deref(), field["name"].as_str());
            assert_eq!(u64::from(member.offset), field["offset"].as_u64().expect("Typed field offset"));
            let field_type = field["type"].as_str().expect("Typed field type");
            match field_type {
                "f32" => assert!(matches!(&module.types[member.ty].inner, naga::TypeInner::Scalar(scalar)
                    if scalar.kind == naga::ScalarKind::Float && scalar.width == 4)),
                "vec2f" | "vec3f" | "vec4f" => {
                    let expected = match field_type { "vec2f" => naga::VectorSize::Bi, "vec3f" => naga::VectorSize::Tri, _ => naga::VectorSize::Quad };
                    assert!(matches!(&module.types[member.ty].inner, naga::TypeInner::Vector { size, scalar }
                        if *size == expected && scalar.kind == naga::ScalarKind::Float && scalar.width == 4));
                }
                array if array.starts_with("array<") => assert_eq!(name, "SpecularSplitScratch"),
                named => assert_eq!(module.types[member.ty].name.as_deref(), Some(named)),
            }
        }
    }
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
    assert_eq!(profiles.len(), 6);
    let mut count = 0;
    for profile in profiles {
        let id = profile["id"].as_str().expect("native profile id");
        assert!(matches!(id, "lab" | "world-dry" | "world-dry-lit" | "world-dry-relief" | "world-water" | "forest"));
        let orbital_geometry = match profile["params"].get("orbitalGeometry") {
            None => true,
            Some(value) => value.as_bool().expect("strict orbitalGeometry capability"),
        };
        assert_eq!(orbital_geometry, id != "forest" && id != "world-dry-lit");
        if id == "forest" {
            assert_eq!(profile["params"]["worldGeometry"], true);
            assert_eq!(profile["params"]["primaryWater"], false);
            assert_eq!(profile["params"]["lineLighting"], false);
        }
        let mut sources = vec![(
            profile["traceFile"].as_str().expect("profile trace"),
            "traceMain",
        )];
        let mut transport_strides = std::collections::HashMap::new();
        let mut fixed_bank_manifests = std::collections::HashMap::new();
        for graph in profile["graphs"].as_array().expect("profile graphs") {
            let fixed = graph["layoutKind"].as_str() == Some("split-color-v1");
            if fixed {
                assert_eq!(id, "lab");
                assert_eq!(graph["id"], "specular-split-color");
                assert!(graph.get("bytesPerPixel").is_none() && graph.get("recordType").is_none());
                assert_eq!(graph["params"]["worldGeometry"], false);
                assert_eq!(graph["params"]["primaryWater"], false);
                assert_eq!(graph["params"]["dryWaterSource"], true);
                assert_eq!(graph["params"]["specularStorage"], "split-color-v1");
                for key in ["layoutKind", "specularStorage", "fixedBindingBytes", "capacity", "banks", "stageOwnership"] {
                    assert_eq!(graph[key], graph["manifest"][key], "Fixed metadata mirror {key}");
                }
                assert_eq!(graph["stages"].as_array().unwrap().len(), 5);
            } else {
                assert!(graph.get("layoutKind").is_none(), "Unsupported native transport layout");
                assert_eq!(graph["bytesPerPixel"], graph["manifest"]["bytesPerPixel"]);
            }
            assert_eq!(graph["stageOrder"], graph["manifest"]["stageOrder"]);
            for stage in graph["stages"].as_array().expect("profile stages") {
                let file = stage["file"].as_str().expect("profile stage file");
                if fixed {
                    assert!(file.starts_with("ray-profiles/lab/split-color/"));
                    assert_eq!(stage["entryPoint"], "specularMain");
                    assert_eq!(stage.get("workgroupsZ").and_then(|v| v.as_u64()).unwrap_or(1), 1);
                    assert!(fixed_bank_manifests.insert(file, &graph["manifest"]).is_none());
                } else {
                    let stride = graph["bytesPerPixel"].as_u64().expect("transport record stride");
                    if let Some(previous) = transport_strides.insert(file, stride) {
                        assert_eq!(previous, stride, "Conflicting transport source ABI: {file}");
                    }
                }
                sources.push((
                    file,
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
            if let Some(manifest) = fixed_bank_manifests.get(file) {
                validate_fixed_split_color(&module, manifest, file);
            }
            if let Some(expected) = transport_strides.get(file) {
                let scratch = module.global_variables.iter().map(|(_, global)| global)
                    .find(|global| global.binding.as_ref().is_some_and(|binding| binding.group == 2 && binding.binding == 0))
                    .unwrap_or_else(|| panic!("Missing transport scratch binding: {file}"));
                match module.types[scratch.ty].inner {
                    naga::TypeInner::Array { stride, .. } => assert_eq!(u64::from(stride), *expected,
                        "WGSL/host transport record stride mismatch: {file}"),
                    _ => panic!("Transport scratch must be a typed array: {file}"),
                }
            }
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
