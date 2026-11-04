//! Bounded stdin Naga validation for shared shader capability tests; no GPU.
use std::io::{self, Read};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let reflect = match args.as_slice() {
        [] => false,
        [flag] if flag == "--reflect" => true,
        _ => return Err("usage: wgsl-validate [--reflect] < shader.wgsl".into()),
    };
    const MAX_BYTES: u64 = 4 * 1024 * 1024;
    let mut source = String::new();
    io::stdin()
        .take(MAX_BYTES + 1)
        .read_to_string(&mut source)?;
    if source.is_empty() || source.len() as u64 > MAX_BYTES {
        return Err("WGSL input must contain 1..4194304 UTF-8 bytes".into());
    }
    let module =
        naga::front::wgsl::parse_str(&source).map_err(|error| error.emit_to_string(&source))?;
    let info = naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&module)
    .map_err(|error| error.emit_to_string(&source))?;
    if reflect {
        let entries: Vec<_> = module
            .entry_points
            .iter()
            .enumerate()
            .map(|(index, entry)| {
                let function = info.get_entry_point(index);
                // Naga includes transitive callee usage, unlike declared-binding scans.
                let mut resources: Vec<_> = module
                    .global_variables
                    .iter()
                    .filter_map(|(handle, global)| {
                        let binding = global.binding.as_ref()?;
                        let usage = function[handle];
                        if usage.is_empty() {
                            return None;
                        }
                        Some(serde_json::json!({
                            "name": global.name,
                            "group": binding.group,
                            "binding": binding.binding,
                            "addressSpace": format!("{:?}", global.space),
                            "type": format!("{:?}", module.types[global.ty].inner),
                            "usage": {
                                "read": usage.contains(naga::valid::GlobalUse::READ),
                                "write": usage.contains(naga::valid::GlobalUse::WRITE),
                                "query": usage.contains(naga::valid::GlobalUse::QUERY),
                                "atomic": usage.contains(naga::valid::GlobalUse::ATOMIC),
                            },
                        }))
                    })
                    .collect();
                resources.sort_by_key(|resource| {
                    (
                        resource["group"].as_u64().unwrap(),
                        resource["binding"].as_u64().unwrap(),
                    )
                });
                serde_json::json!({
                    "name": entry.name,
                    "stage": match entry.stage {
                        naga::ShaderStage::Vertex => "vertex",
                        naga::ShaderStage::Fragment => "fragment",
                        naga::ShaderStage::Compute => "compute",
                    },
                    "workgroupSize": entry.workgroup_size,
                    "resources": resources,
                })
            })
            .collect();
        println!(
            "{}",
            serde_json::to_string_pretty(&serde_json::json!({
                "schemaVersion": 1,
                "entryPoints": entries,
            }))?
        );
    } else {
        println!("PASS Naga; no GPU pipeline or dispatch executed");
    }
    Ok(())
}
