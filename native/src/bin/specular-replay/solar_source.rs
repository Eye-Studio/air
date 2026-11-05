//! Explicit tools-only whole-Solar source replacement, admitted before GPU work.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

fn type_contract(
    module: &naga::Module,
    ty: naga::Handle<naga::Type>,
    depth: usize,
) -> Result<Value, String> {
    if depth > 64 {
        return Err("Solar resource type nesting exceeds budget".into());
    }
    let inner = &module.types[ty].inner;
    let child = |ty| type_contract(module, ty, depth + 1);
    Ok(match inner {
        naga::TypeInner::Array { base, size, stride } => {
            if matches!(size, naga::ArraySize::Pending(_)) {
                return Err("Override-sized resource unsupported".into());
            }
            json!({"array":child(*base)?,"size":format!("{size:?}"),"stride":stride})
        }
        naga::TypeInner::BindingArray { base, size } => {
            if matches!(size, naga::ArraySize::Pending(_)) {
                return Err("Override-sized resource unsupported".into());
            }
            json!({"bindingArray":child(*base)?,"size":format!("{size:?}")})
        }
        naga::TypeInner::Pointer { base, space } => {
            json!({"pointer":child(*base)?,"space":format!("{space:?}")})
        }
        naga::TypeInner::Struct { members, span } => {
            let fields = members
                .iter()
                .map(|m| {
                    Ok(json!({"name":m.name,"offset":m.offset,
                "binding":format!("{:?}",m.binding),"type":child(m.ty)?}))
                })
                .collect::<Result<Vec<Value>, String>>()?;
            json!({"struct":fields,"span":span})
        }
        // These variants contain no arena-local type handles.
        naga::TypeInner::Scalar(_)
        | naga::TypeInner::Vector { .. }
        | naga::TypeInner::Matrix { .. }
        | naga::TypeInner::Atomic(_)
        | naga::TypeInner::ValuePointer { .. }
        | naga::TypeInner::Image { .. }
        | naga::TypeInner::Sampler { .. }
        | naga::TypeInner::AccelerationStructure
        | naga::TypeInner::RayQuery => json!(format!("{inner:?}")),
    })
}

fn contract(module: &naga::Module) -> Result<Value, String> {
    let entries = module
        .entry_points
        .iter()
        .map(|e| {
            if e.workgroup_size_overrides.is_some() {
                return Err("Override-sized workgroup unsupported".into());
            }
            let arguments = e
                .function
                .arguments
                .iter()
                .map(|a| {
                    Ok(json!({"binding":format!("{:?}",a.binding),
            "type":type_contract(module,a.ty,0)?}))
                })
                .collect::<Result<Vec<Value>, String>>()?;
            let result = e
                .function
                .result
                .as_ref()
                .map(|r| {
                    Ok::<Value, String>(json!({"binding":format!("{:?}",r.binding),
            "type":type_contract(module,r.ty,0)?}))
                })
                .transpose()?;
            Ok(
                json!({"name":e.name,"stage":format!("{:?}",e.stage),"workgroup":e.workgroup_size,
            "arguments":arguments,"result":result}),
            )
        })
        .collect::<Result<Vec<Value>, String>>()?;
    let resources = module
        .global_variables
        .iter()
        .filter(|(_, v)| v.binding.is_some())
        .map(|(_, v)| {
            let b = v.binding.as_ref().unwrap();
            Ok(
                json!({"group":b.group,"binding":b.binding,"space":format!("{:?}",v.space),
            "type":type_contract(module,v.ty,0)?}),
            )
        })
        .collect::<Result<Vec<Value>, String>>()?;
    Ok(json!({"entries":entries,"resources":resources}))
}

pub fn admit(original: &str, request: &Value, stride: u64) -> Result<String, String> {
    if request["solarOriginalSource"].as_str() != Some(original) {
        return Err("Solar candidate original source differs from capture".into());
    }
    let candidate = request["solarSourceCandidate"]
        .as_str()
        .filter(|source| !source.is_empty() && source.len() <= 1024 * 1024)
        .ok_or("Bounded Solar source candidate required")?;
    if super::stage_probe::word_layout(original, stride)?
        != super::stage_probe::word_layout(candidate, stride)?
    {
        return Err("Solar candidate record ABI changed".into());
    }
    let parse = |source: &str| -> Result<naga::Module, String> {
        let module = naga::front::wgsl::parse_str(source).map_err(|e| e.emit_to_string(source))?;
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::all(),
        )
        .validate(&module)
        .map_err(|e| e.to_string())?;
        Ok(module)
    };
    let before = parse(original)?;
    let after = parse(candidate)?;
    if contract(&before)? != contract(&after)? {
        return Err("Solar candidate entry or resource contract changed".into());
    }
    Ok(candidate.to_owned())
}

pub fn identity(original: &str, candidate: &str) -> Value {
    json!({"modifiedStage":"specularSolarLighting", "productionShaderChanged":false,
        "originalSha256":format!("{:x}", Sha256::digest(original.as_bytes())),
        "candidateSha256":format!("{:x}", Sha256::digest(candidate.as_bytes())),
        "note":"Tools-only source candidate; equality and performance require separate evidence"})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recursive_contract_rejects_valid_nested_resource_and_entry_changes() {
        let source="struct Inner { value: vec4f, } struct Outer { inner: Inner, } @group(0) @binding(0) var<uniform> u: Outer; @compute @workgroup_size(8) fn main(@builtin(global_invocation_id) gid: vec3u) {}";
        let parse = |s: &str| {
            let module = naga::front::wgsl::parse_str(s).unwrap();
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::all(),
            )
            .validate(&module)
            .unwrap();
            module
        };
        let baseline = contract(&parse(source)).unwrap();
        for changed in [
            source.replace("value: vec4f", "value: vec4u"),
            source.replace("value: vec4f", "value: array<vec4f, 2>"),
            source.replace("global_invocation_id", "local_invocation_id"),
        ] {
            assert_ne!(baseline, contract(&parse(&changed)).unwrap());
        }
        let dynamic = source.replace(
            "@compute @workgroup_size(8)",
            "override z: u32 = 4u; @compute @workgroup_size(8, 1, z)",
        );
        assert!(contract(&parse(&dynamic)).is_err());
    }
    #[test]
    fn captured_source_and_contract_mutants_are_admitted_before_gpu() {
        let archive: Value = serde_json::from_str(include_str!(
            "../../../../docs/evidence/star-hash-20261105-records.json"
        ))
        .unwrap();
        let original = archive["plan"]["skyOriginalSource"].as_str().unwrap();
        let request =
            |source: &str| json!({"solarOriginalSource":original,"solarSourceCandidate":source});
        assert_eq!(admit(original, &request(original), 384).unwrap(), original);
        let candidate: Value = serde_json::from_str(include_str!(
            "../../../../docs/evidence/solar-terminal-inline-20261105-plan.json"
        ))
        .unwrap();
        assert_eq!(
            admit(original, &candidate["plan"], 384).unwrap(),
            candidate["plan"]["solarSourceCandidate"].as_str().unwrap()
        );
        for source in [
            original.replace("@workgroup_size(8, 8)", "@workgroup_size(4, 8)"),
            original.replace("@binding(0)", "@binding(31)"),
            original.replace(
                "@builtin(global_invocation_id)",
                "@builtin(local_invocation_id)",
            ),
            original.replace("resolutionEyeTime: vec4f", "resolutionEyeTime: vec4u"),
            String::new(),
            "invalid WGSL".into(),
        ] {
            assert!(source != original, "Mutation must change source");
            assert!(admit(original, &request(&source), 384).is_err());
        }
        assert!(admit(
            original,
            &json!({"solarOriginalSource":"wrong","solarSourceCandidate":original}),
            384
        )
        .is_err());
        assert!(admit(original, &request(original), 380).is_err());
    }
}
