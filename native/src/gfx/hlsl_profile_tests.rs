//! Translation acceptance is distinct from WGSL validation and GPU execution.
use super::shader_profile::ShaderProfile;
use std::collections::BTreeSet;
use wgpu::naga;

#[test]
fn storage_query_wrappers_distinguish_format_and_access() {
    let source = r#"
@group(0) @binding(0) var a: texture_storage_2d<rgba16float, read>;
@group(0) @binding(1) var b: texture_storage_2d<rgba32float, read>;
@group(0) @binding(2) var c: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var d: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(1)
fn main() {
  let sizes = textureDimensions(a) + textureDimensions(b) + textureDimensions(c) + textureDimensions(d);
  textureStore(c, vec2i(0), vec4f(vec2f(sizes), 0.0, 1.0));
}
"#;
    let module = naga::front::wgsl::parse_str(source).unwrap();
    let info = naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
        .validate(&module).unwrap();
    let mut hlsl = String::new();
    naga::back::hlsl::Writer::new(&mut hlsl, &Default::default()).write(&module, &info, None).unwrap();
    for format in ["Rgba16Float", "Rgba32Float"] {
        for access in [1, 2] {
            let name = format!("NagaRWDimensions2D_{format}_{access}(");
            assert_eq!(hlsl.matches(&name).count(), 2, "one definition and one call: {name}");
        }
    }
    assert!(!hlsl.contains("NagaRWDimensions2D("));
}

#[test]
fn all_exported_native_profiles_generate_hlsl() {
    let mut checked = BTreeSet::new();
    let mut failures = Vec::new();
    let mut check = |label: String, source: &str| {
        if !checked.insert(label.clone()) {
            return;
        }
        let result = (|| -> Result<(), String> {
            let module =
                naga::front::wgsl::parse_str(source).map_err(|e| e.emit_to_string(source))?;
            let info = naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::default(),
            )
            .validate(&module)
            .map_err(|e| e.to_string())?;
            let mut output = String::new();
            let reflection = naga::back::hlsl::Writer::new(&mut output, &Default::default())
                .write(&module, &info, None)
                .map_err(|e| e.to_string())?;
            if reflection.entry_point_names.len() != module.entry_points.len()
                || module.entry_points.is_empty()
            {
                return Err("HLSL entry point coverage differs from WGSL".into());
            }
            for entry in reflection.entry_point_names {
                entry.map_err(|e| format!("HLSL entry rejected: {e:?}"))?;
            }
            if output.is_empty() {
                return Err("empty HLSL output".into());
            }
            Ok(())
        })();
        if let Err(error) = result {
            failures.push(format!("{label}: {error}"));
        }
    };
    for profile in [
        ShaderProfile::Full,
        ShaderProfile::Lab,
        ShaderProfile::WorldDry,
        ShaderProfile::WorldWater,
    ] {
        check(
            format!("{profile:?}/trace"),
            profile.trace_source().unwrap(),
        );
        for id in ["direct", "glass", "specular", "glossy"] {
            let graph = profile.graph(id).unwrap();
            for stage in graph["stages"].as_array().unwrap() {
                let file = stage["file"].as_str().unwrap();
                check(format!("{profile:?}/{file}"), profile.source(file).unwrap());
            }
        }
        for id in ["resolve", "indirect", "atmosphere", "output", "outputDof",
            "outputRadiance", "outputResolved", "focusMetadata"] {
            let pass = profile.atomic_pass(id).unwrap();
            let file = pass["file"].as_str().unwrap();
            check(format!("{profile:?}/{file}"), profile.source(file).unwrap());
        }
    }
    check("rigid-pro".into(),include_str!("../../shaders/generated/rigid-pro.wgsl"));
    assert!(checked.len() >= 100, "unexpectedly narrow shader coverage");
    assert!(failures.is_empty(), "{}", failures.join("\n"));
    println!(
        "HLSL translation accepted {} exported modules",
        checked.len()
    );
}
