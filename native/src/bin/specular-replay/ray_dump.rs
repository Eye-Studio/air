//! Opt-in exact Prepare-buffer export, separate from the checked render graph.
use super::{capture_io::Capture, dump_filename, n, restore, s, Resource, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, io::Write, path::PathBuf};

pub struct Plan {
    paths: Vec<PathBuf>,
    tile: Value,
    bytes: u64,
    metadata: Value,
}

fn member(
    module: &naga::Module,
    ty: naga::Handle<naga::Type>,
    name: &str,
) -> Result<(u32, naga::Handle<naga::Type>)> {
    let naga::TypeInner::Struct { members, .. } = &module.types[ty].inner else {
        return Err("Ray record member requires a struct".into());
    };
    let field = members
        .iter()
        .find(|m| m.name.as_deref() == Some(name))
        .ok_or("Ray record member absent")?;
    Ok((field.offset, field.ty))
}

fn scalar(module: &naga::Module, ty: naga::Handle<naga::Type>, vector: bool) -> Result<()> {
    let float = naga::Scalar {
        kind: naga::ScalarKind::Float,
        width: 4,
    };
    let valid = if vector {
        matches!(module.types[ty].inner, naga::TypeInner::Vector { size: naga::VectorSize::Tri, scalar } if scalar == float)
    } else {
        matches!(module.types[ty].inner, naga::TypeInner::Scalar(scalar) if scalar == float)
    };
    if !valid {
        return Err("Ray field requires f32 or vec3f".into());
    }
    Ok(())
}

fn layout(source: &str, stride: u64) -> Result<Value> {
    let module = naga::front::wgsl::parse_str(source)?;
    let (ty, record) = module
        .types
        .iter()
        .find(|(_, t)| t.name.as_deref() == Some("SpecularCompactPixel"))
        .ok_or("Dry ray record type absent")?;
    let naga::TypeInner::Struct { span, .. } = record.inner else {
        return Err("Ray record must be struct".into());
    };
    if stride != 384 || u64::from(span) != stride {
        return Err("Dry ray record stride mismatch".into());
    }
    let variables: Vec<_> = module
        .global_variables
        .iter()
        .filter(|(_, v)| {
            v.binding
                .as_ref()
                .is_some_and(|b| b.group == 2 && b.binding == 0)
        })
        .collect();
    if variables.len() != 1 {
        return Err("Unique ray storage binding required".into());
    }
    let variable = variables[0].1;
    if !matches!(variable.space, naga::AddressSpace::Storage { .. })
        || !matches!(module.types[variable.ty].inner, naga::TypeInner::Array { base, stride: actual, .. }
            if base == ty && u64::from(actual) == stride)
    {
        return Err("Actual ray binding ABI mismatch".into());
    }
    let (flag, flag_ty) = member(&module, ty, "isSpecular")?;
    scalar(&module, flag_ty, false)?;
    let (base, base_ty) = member(&module, ty, "base")?;
    let mut fields = json!({"recordStride":stride,"isSpecularOffset":flag});
    for (name, key, vector) in [
        ("applyReflection", "applyReflectionOffset", false),
        ("reflOrigin", "originOffset", true),
        ("reflDir", "directionOffset", true),
    ] {
        let (offset, field_ty) = member(&module, base_ty, name)?;
        scalar(&module, field_ty, vector)?;
        let absolute = base
            .checked_add(offset)
            .ok_or("Ray field offset overflow")?;
        if u64::from(absolute) + if vector { 12 } else { 4 } > stride {
            return Err("Ray field outside record".into());
        }
        fields[key] = json!(absolute);
    }
    Ok(fields)
}

pub fn from_environment(
    c: &Capture,
    backend: &str,
    repeats: u32,
    control: Option<&str>,
    reheat: u32,
) -> Result<Option<Plan>> {
    let directory = std::env::var_os("AIR_REPLAY_RAY_DUMP_DIR");
    let tile = std::env::var("AIR_REPLAY_RAY_TILE");
    let Some(directory) = directory else {
        if !matches!(tile, Err(std::env::VarError::NotPresent)) {
            return Err("Ray tile requires AIR_REPLAY_RAY_DUMP_DIR".into());
        }
        return Ok(None);
    };
    if control.is_some() || reheat != 0 {
        return Err("Ray export requires unmodified, unprofiled zero-reheat replay".into());
    }
    let index: usize = tile
        .map_err(|_| "Ray export requires explicit AIR_REPLAY_RAY_TILE")?
        .parse()?;
    let tiles = c.metadata["transport"]["plan"]["tiles"]
        .as_array()
        .ok_or("Ray export tiles")?;
    let tile = tiles.get(index).ok_or("Ray export tile index")?.clone();
    let stride = c.metadata["transport"]["plan"]["recordStride"]
        .as_u64()
        .ok_or("Ray stride")?;
    let stage = &c.metadata["manifest"]["stages"][0];
    if stage["id"] != "specularPrepare"
        || stage["workgroupsZ"] != 1
        || c.metadata.get("qaDiagnostic").is_some()
    {
        return Err("Canonical Prepare required for ray export".into());
    }
    let source = s(&stage["code"])?;
    let fields = layout(source, stride)?;
    let bytes = u64::from(n(&tile["width"])?) * u64::from(n(&tile["height"])?) * stride;
    if bytes == 0 || bytes > 64 * 1024 * 1024 {
        return Err("Ray export byte budget".into());
    }
    let directory = PathBuf::from(directory);
    if directory.as_os_str().is_empty() || !directory.is_dir() {
        return Err("Ray dump directory must exist".into());
    }
    let directory = directory.canonicalize()?;
    let mut paths = Vec::new();
    for repeat in 0..repeats {
        let name = dump_filename(&c.sha256, backend, repeat)?;
        let stem = name
            .strip_suffix(".rgba16float")
            .ok_or("Ray filename stem")?;
        let path = directory.join(format!("{stem}-tile-{index:04}.airrays"));
        match std::fs::symlink_metadata(&path) {
            Ok(_) => return Err("Refusing existing ray dump".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        paths.push(path);
    }
    let metadata = json!({"schemaVersion":1,"kind":"exact-specular-prepare-records",
        "captureSha256":c.sha256,"stageSha256":format!("{:x}",Sha256::digest(source.as_bytes())),
        "backend":backend,"tileIndex":index,"tile":tile,"layout":fields,
        "payloadBytes":bytes,"phase":"separate restored-input Prepare submission after checked output",
        "performanceAccepted":false});
    Ok(Some(Plan {
        paths,
        tile,
        bytes,
        metadata,
    }))
}

impl Plan {
    pub fn execute(
        &self,
        c: &Capture,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        pipeline: &wgpu::ComputePipeline,
        groups: [&wgpu::BindGroup; 3],
        resources: &HashMap<String, Resource>,
        repeat: u32,
        checked_output: &Value,
    ) -> Result<()> {
        restore(c, queue, resources)?;
        let Resource::Buffer(records) = resources.get("group2:0").ok_or("Ray records absent")?
        else {
            return Err("Ray records must be buffer".into());
        };
        if self.bytes > records.size() {
            return Err("Ray records export exceeds allocation".into());
        }
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("exact-prepare-ray-records"),
            size: self.bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor::default());
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, groups[0], &[]);
            pass.set_bind_group(1, groups[1], &[]);
            pass.set_bind_group(2, groups[2], &[n(&self.tile["dynamicOffset"])?]);
            pass.dispatch_workgroups(
                n(&self.tile["workgroupsX"])?,
                n(&self.tile["workgroupsY"])?,
                1,
            );
        }
        encoder.copy_buffer_to_buffer(records, 0, &readback, 0, self.bytes);
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        readback.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv()??;
        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            return Err(error.into());
        }
        let mapped = readback.slice(..).get_mapped_range();
        let mut metadata = self.metadata.clone();
        metadata["repeat"] = json!(repeat);
        metadata["qualityAccepted"] = json!(false);
        metadata["checkedOutput"] = checked_output.clone();
        metadata["payloadSha256"] = json!(format!("{:x}", Sha256::digest(&mapped)));
        let json = serde_json::to_vec(&metadata)?;
        let path = &self.paths[repeat as usize];
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)?;
        file.write_all(b"AIRRAY01")?;
        file.write_all(&u32::try_from(json.len())?.to_le_bytes())?;
        file.write_all(&u32::try_from(self.bytes)?.to_le_bytes())?;
        file.write_all(&json)?;
        file.write_all(&mapped)?;
        drop(mapped);
        readback.unmap();
        println!(
            "{}",
            json!({"rayDump":path,"tile":self.tile,"repeat":repeat,"bytes":self.bytes,"performanceAccepted":false})
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SOURCE: &str = "struct B { applyReflection:f32, reflOrigin:vec3f, reflDir:vec3f, } struct SpecularCompactPixel { isSpecular:f32, base:B, rest:array<vec4f,20>, } @group(2) @binding(0) var<storage,read_write> records:array<SpecularCompactPixel>;";
    #[test]
    fn layout_comes_from_naga_not_fixed_offsets() {
        assert_eq!(
            layout(SOURCE, 384).unwrap(),
            json!({"recordStride":384,"isSpecularOffset":0,"applyReflectionOffset":16,"originOffset":32,"directionOffset":48})
        );
    }
    #[test]
    fn wrong_abi_fields_and_types_fail_closed() {
        for source in [
            SOURCE.replace("20>", "19>"),
            SOURCE.replace("reflDir:vec3f", "reflDir:vec4f"),
            SOURCE.replace("isSpecular:f32", "isSpecular:u32"),
            SOURCE.replace("reflOrigin", "other"),
            SOURCE.replace("array<SpecularCompactPixel>", "array<vec4f>"),
            SOURCE.replace("@binding(0)", "@binding(1)"),
        ] {
            assert!(layout(&source, 384).is_err());
        }
        assert!(layout(SOURCE, 192).is_err());
    }
}
