//! Opt-in exact ray-buffer exports, separate from the checked render graph.
use super::{capture_io::Capture, dump_filename, n, restore, s, Resource, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, ffi::OsStr, io::Write, path::PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Prepare,
    SolarInput,
}

fn phase(value: Option<&OsStr>, has_directory: bool) -> Result<Phase> {
    if value.is_some() && !has_directory {
        return Err("Ray phase requires AIR_REPLAY_RAY_DUMP_DIR".into());
    }
    match value {
        None => Ok(Phase::Prepare),
        Some(value) => match value.to_str() {
            Some("prepare") => Ok(Phase::Prepare),
            Some("solar-input") => Ok(Phase::SolarInput),
            _ => Err("AIR_REPLAY_RAY_PHASE must be prepare or solar-input Unicode".into()),
        },
    }
}

pub struct Plan {
    phase: Phase,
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

fn solar_layout(source: &str, stride: u64) -> Result<Value> {
    let mut fields = layout(source, stride)?;
    let module = naga::front::wgsl::parse_str(source)?;
    let (ty, _) = module
        .types
        .iter()
        .find(|(_, t)| t.name.as_deref() == Some("SpecularCompactPixel"))
        .ok_or("Dry ray record type absent")?;
    let (leaf, leaf_ty) = member(&module, ty, "leaf")?;
    let (rd, rd_ty) = member(&module, leaf_ty, "rd")?;
    scalar(&module, rd_ty, true)?;
    let (hit, hit_ty) = member(&module, leaf_ty, "hit")?;
    let (t, t_ty) = member(&module, hit_ty, "t")?;
    scalar(&module, t_ty, false)?;
    for (key, offset, size) in [
        ("leafDirectionOffset", leaf.checked_add(rd), 12),
        (
            "leafHitDistanceOffset",
            leaf.checked_add(hit).and_then(|v| v.checked_add(t)),
            4,
        ),
    ] {
        let offset = offset.ok_or("Leaf field offset overflow")?;
        if u64::from(offset) + size > stride {
            return Err("Leaf field outside record".into());
        }
        fields[key] = json!(offset);
    }
    Ok(fields)
}

fn calls(module: &naga::Module, block: &naga::Block, name: &str) -> bool {
    block.iter().any(|statement| match statement {
        naga::Statement::Call { function, .. } => {
            module.functions[*function].name.as_deref() == Some(name)
        }
        naga::Statement::Block(block) => calls(module, block, name),
        naga::Statement::If { accept, reject, .. } => {
            calls(module, accept, name) || calls(module, reject, name)
        }
        naga::Statement::Switch { cases, .. } => {
            cases.iter().any(|case| calls(module, &case.body, name))
        }
        naga::Statement::Loop {
            body, continuing, ..
        } => calls(module, body, name) || calls(module, continuing, name),
        _ => false,
    })
}

fn solar_sources(metadata: &Value, stride: u64) -> Result<Value> {
    let stages = metadata["manifest"]["stages"]
        .as_array()
        .ok_or("Ray export stages")?;
    let ids = [
        "specularPrepare",
        "specularExpand",
        "specularLighting",
        "specularSolarLighting",
        "specularCompose",
    ];
    if metadata.get("qaDiagnostic").is_some() || stages.len() != ids.len() {
        return Err("Canonical dry five-stage capture required for solar input".into());
    }
    let mut fields = None;
    for (index, (stage, id)) in stages.iter().zip(ids).enumerate() {
        if stage["id"] != id || stage["entryPoint"] != "specularMain" || stage["workgroupsZ"] != 1 {
            return Err(
                "Canonical stage order, entry point and Z1 required for solar input".into(),
            );
        }
        let source = s(&stage["code"])?;
        let current = solar_layout(source, stride)?;
        if fields.as_ref().is_some_and(|fields| fields != &current) {
            return Err("Solar input stage layouts differ".into());
        }
        fields = Some(current);
        let module = naga::front::wgsl::parse_str(source)?;
        let entry = module
            .entry_points
            .iter()
            .find(|e| e.name == "specularMain")
            .ok_or("Solar input compute entry point absent")?;
        if entry.stage != naga::ShaderStage::Compute || entry.workgroup_size[2] != 1 {
            return Err("Solar input source requires compute Z1".into());
        }
        let required = match index {
            0 => Some("specularStagePrepare"),
            1 => Some("traceScene"),
            _ => None,
        };
        if required.is_some_and(|name| !calls(&module, &entry.function.body, name)) {
            return Err("Original Prepare/Expand source calls required for solar input".into());
        }
    }
    fields.ok_or_else(|| "Solar input layout absent".into())
}

pub fn from_environment(
    c: &Capture,
    backend: &str,
    repeats: u32,
    control: Option<&str>,
    reheat: u32,
) -> Result<Option<Plan>> {
    let directory = std::env::var_os("AIR_REPLAY_RAY_DUMP_DIR");
    let phase = phase(
        std::env::var_os("AIR_REPLAY_RAY_PHASE").as_deref(),
        directory.is_some(),
    )?;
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
    let fields = match phase {
        Phase::Prepare => layout(source, stride)?,
        Phase::SolarInput => solar_sources(&c.metadata, stride)?,
    };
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
        let suffix = match phase {
            Phase::Prepare => "",
            Phase::SolarInput => "-solar-input",
        };
        let path = directory.join(format!("{stem}{suffix}-tile-{index:04}.airrays"));
        match std::fs::symlink_metadata(&path) {
            Ok(_) => return Err("Refusing existing ray dump".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        paths.push(path);
    }
    let mut metadata = json!({"schemaVersion":1,"kind":"exact-specular-prepare-records",
        "captureSha256":c.sha256,"stageSha256":format!("{:x}",Sha256::digest(source.as_bytes())),
        "backend":backend,"tileIndex":index,"tile":tile,"layout":fields,
        "payloadBytes":bytes,"phase":"separate restored-input Prepare submission after checked output",
        "performanceAccepted":false});
    if phase == Phase::SolarInput {
        let expand = s(&c.metadata["manifest"]["stages"][1]["code"])?;
        metadata["kind"] = json!("exact-specular-solar-input-records");
        metadata["expandStageSha256"] = json!(format!("{:x}", Sha256::digest(expand.as_bytes())));
        metadata["phase"] = json!("solar-input");
        metadata["dispatchStages"] = json!(2);
    }
    Ok(Some(Plan {
        phase,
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
        pipelines: &[wgpu::ComputePipeline],
        transport_groups: &[wgpu::BindGroup],
        scene: &wgpu::BindGroup,
        effects: &wgpu::BindGroup,
        resources: &HashMap<String, Resource>,
        repeat: u32,
        checked_output: &Value,
    ) -> Result<()> {
        let dispatch_stages = match self.phase {
            Phase::Prepare => 1,
            Phase::SolarInput => 2,
        };
        if pipelines.len() < dispatch_stages || transport_groups.len() < dispatch_stages {
            return Err("Ray export stage resources absent".into());
        }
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
            label: Some(match self.phase {
                Phase::Prepare => "exact-prepare-ray-records",
                Phase::SolarInput => "exact-solar-input-ray-records",
            }),
            size: self.bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            // These are the original captured pipelines, outside the checked graph.
            // Solar queries consume Expand's rd/hit; neither lighting stage changes them.
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor::default());
            pass.set_bind_group(0, scene, &[]);
            pass.set_bind_group(1, effects, &[]);
            for index in 0..dispatch_stages {
                pass.set_pipeline(&pipelines[index]);
                pass.set_bind_group(
                    2,
                    &transport_groups[index],
                    &[n(&self.tile["dynamicOffset"])?],
                );
                pass.dispatch_workgroups(
                    n(&self.tile["workgroupsX"])?,
                    n(&self.tile["workgroupsY"])?,
                    1,
                );
            }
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
    const SOLAR_SOURCE: &str = "struct B { applyReflection:f32, reflOrigin:vec3f, reflDir:vec3f, } struct H { padding:vec3f, t:f32, } struct L { rd:vec3f, hit:H, } struct SpecularCompactPixel { isSpecular:f32, base:B, leaf:L, rest:array<vec4f,18>, } @group(2) @binding(0) var<storage,read_write> records:array<SpecularCompactPixel>; fn specularStagePrepare() {} fn traceScene() {} @compute @workgroup_size(8,8,1) fn specularMain() { specularStagePrepare(); traceScene(); }";

    #[test]
    fn strict_phase_parser_preserves_default_and_requires_directory() {
        assert_eq!(phase(None, false).unwrap(), Phase::Prepare);
        assert_eq!(phase(None, true).unwrap(), Phase::Prepare);
        for (value, expected) in [
            ("prepare", Phase::Prepare),
            ("solar-input", Phase::SolarInput),
        ] {
            assert_eq!(phase(Some(OsStr::new(value)), true).unwrap(), expected);
            assert!(phase(Some(OsStr::new(value)), false).is_err());
        }
        for value in [
            "",
            "solar",
            "Solar-input",
            " solar-input",
            "solar-input ",
            "0",
            "default",
        ] {
            assert!(phase(Some(OsStr::new(value)), true).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn non_unicode_phase_is_rejected() {
        use std::os::windows::ffi::OsStringExt;
        let value = std::ffi::OsString::from_wide(&[0xd800]);
        assert!(phase(Some(&value), true).is_err());
        assert!(phase(Some(&value), false).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn non_unicode_phase_is_rejected() {
        use std::os::unix::ffi::OsStrExt;
        assert!(phase(Some(OsStr::from_bytes(&[0xff])), true).is_err());
    }

    #[test]
    fn solar_offsets_follow_actual_nested_leaf_types() {
        let fields = solar_layout(SOLAR_SOURCE, 384).unwrap();
        assert_eq!(fields["leafDirectionOffset"], 64);
        assert_eq!(fields["leafHitDistanceOffset"], 92);
        let shifted = SOLAR_SOURCE.replace("padding:vec3f, t:f32", "t:f32, padding:vec3f");
        // Keep the full record at 384 bytes despite the changed nested Hit layout.
        let shifted = shifted.replace("rest:array<vec4f,18>", "rest:array<vec4f,17>");
        assert_eq!(
            solar_layout(&shifted, 384).unwrap()["leafHitDistanceOffset"],
            80
        );
        // An unrelated canonical-looking type must not substitute for the actual member type.
        let decoy = "struct SpecularContinuationLeaf { rd:vec3f, hit:H, }";
        for source in [
            SOLAR_SOURCE.replace("rd:vec3f", "rd:vec4f"),
            SOLAR_SOURCE.replace("t:f32", "t:u32"),
            SOLAR_SOURCE.replace("leaf:L", "leaf:vec4f"),
            SOLAR_SOURCE.replace("hit:H", "hit:vec4f"),
            SOLAR_SOURCE.replace("leaf:L", "other:L"),
            SOLAR_SOURCE.replace("rd:vec3f", "other:vec3f"),
            SOLAR_SOURCE.replace("rest:array<vec4f,18>", "rest:array<vec4f,17>"),
        ] {
            assert!(solar_layout(&format!("{decoy}{source}"), 384).is_err());
        }
        assert!(solar_layout(SOURCE, 384).is_err());
        assert!(layout(SOLAR_SOURCE, 384)
            .unwrap()
            .get("leafDirectionOffset")
            .is_none());
    }

    fn solar_metadata() -> Value {
        let stages: Vec<_> = [
            "specularPrepare",
            "specularExpand",
            "specularLighting",
            "specularSolarLighting",
            "specularCompose",
        ]
        .into_iter()
        .map(|id| json!({"id":id,"entryPoint":"specularMain","workgroupsZ":1,"code":SOLAR_SOURCE}))
        .collect();
        json!({"manifest":{"stages":stages}})
    }

    #[test]
    fn solar_mode_requires_canonical_order_source_z1_and_layout() {
        let metadata = solar_metadata();
        assert!(solar_sources(&metadata, 384).is_ok());
        for (pointer, value) in [
            ("/manifest/stages/0/id", json!("specularExpand")),
            ("/manifest/stages/1/id", json!("specularPrepare")),
            ("/manifest/stages/4/id", json!("other")),
            ("/manifest/stages/0/entryPoint", json!("other")),
            ("/manifest/stages/1/workgroupsZ", json!(2)),
            ("/manifest/stages/3/workgroupsZ", json!(4)),
            ("/manifest/stages/1/code", json!("")),
            ("/manifest/stages/2/code", json!("not WGSL")),
            (
                "/manifest/stages/1/code",
                json!(SOLAR_SOURCE.replace("traceScene();", "")),
            ),
            (
                "/manifest/stages/0/code",
                json!(SOLAR_SOURCE.replace("specularStagePrepare();", "")),
            ),
            (
                "/manifest/stages/1/code",
                json!(SOLAR_SOURCE.replace("8,8,1", "8,8,2")),
            ),
            ("/manifest/stages/3/code", json!(SOURCE)),
            (
                "/manifest/stages/1/code",
                json!(SOLAR_SOURCE
                    .replace("padding:vec3f, t:f32", "t:f32, padding:vec3f")
                    .replace("rest:array<vec4f,18>", "rest:array<vec4f,17>")),
            ),
        ] {
            let mut changed = metadata.clone();
            *changed.pointer_mut(pointer).unwrap() = value;
            assert!(solar_sources(&changed, 384).is_err(), "{pointer}");
        }
        let mut changed = metadata.clone();
        changed["qaDiagnostic"] = json!(false);
        assert!(solar_sources(&changed, 384).is_err());
        changed = metadata;
        changed["manifest"]["stages"].as_array_mut().unwrap().pop();
        assert!(solar_sources(&changed, 384).is_err());
    }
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
