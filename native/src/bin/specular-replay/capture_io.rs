//! CPU-only AIRSPC01 framing and resource admission; no GPU validation.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    error::Error,
    fs::File,
    io::{self, Read},
    path::Path,
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
pub struct Capture {
    pub sha256: String,
    pub metadata: Value,
    pub payload: Vec<u8>,
}
fn check(ok: bool, message: &str) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(io::Error::new(io::ErrorKind::InvalidData, message).into())
    }
}
fn num(v: &Value) -> Result<u64> {
    v.as_u64()
        .filter(|n| *n <= 9_007_199_254_740_991)
        .ok_or_else(|| "invalid unsigned integer".into())
}
fn uint(v: &Value) -> Result<u64> {
    let n = num(v)?;
    check(n <= u32::MAX as u64, "u32 overflow")?;
    Ok(n)
}
fn list(v: &Value) -> Result<&Vec<Value>> {
    v.as_array().ok_or_else(|| "missing array".into())
}
fn nonempty(v: &Value) -> Result<&Vec<Value>> {
    let a = list(v)?;
    check(!a.is_empty(), "empty array")?;
    Ok(a)
}
fn string(v: &Value) -> Result<&str> {
    v.as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "missing string".into())
}
fn keys(v: &Value, allowed: &[&str]) -> Result<()> {
    check(
        v.as_object()
            .is_some_and(|o| o.keys().all(|k| allowed.contains(&k.as_str()))),
        "unknown descriptor field",
    )
}
fn allocate(n: usize) -> Result<Vec<u8>> {
    let mut v = Vec::new();
    v.try_reserve_exact(n)?;
    v.resize(n, 0);
    Ok(v)
}
fn enum_field(v: &Value, key: &str, allowed: &[&str]) -> Result<()> {
    if let Some(value) = v.get(key) {
        check(
            value.as_str().is_some_and(|s| allowed.contains(&s)),
            "invalid enum field",
        )?;
    }
    Ok(())
}
fn sampler_descriptor(d: &Value) -> Result<()> {
    keys(
        d,
        &[
            "label",
            "addressModeU",
            "addressModeV",
            "addressModeW",
            "magFilter",
            "minFilter",
            "mipmapFilter",
            "lodMinClamp",
            "lodMaxClamp",
            "maxAnisotropy",
        ],
    )?;
    for key in ["addressModeU", "addressModeV", "addressModeW"] {
        enum_field(d, key, &["repeat", "clamp-to-edge", "mirror-repeat"])?;
    }
    for key in ["magFilter", "minFilter", "mipmapFilter"] {
        enum_field(d, key, &["linear", "nearest"])?;
    }
    let mut clamps = [0.0, 32.0];
    for (i, key) in ["lodMinClamp", "lodMaxClamp"].iter().enumerate() {
        if let Some(value) = d.get(*key) {
            clamps[i] = value.as_f64().ok_or("invalid sampler clamp")?;
        }
    }
    check(
        clamps
            .iter()
            .all(|v| v.is_finite() && *v >= 0.0 && *v <= f32::MAX as f64)
            && clamps[0] <= clamps[1],
        "sampler clamps",
    )?;
    let aniso = match d.get("maxAnisotropy") {
        Some(v) => uint(v)?,
        None => 1,
    };
    check(
        (1..=16).contains(&aniso)
            && (aniso == 1
                || ["magFilter", "minFilter", "mipmapFilter"]
                    .iter()
                    .all(|k| d[*k] == "linear")),
        "sampler anisotropy",
    )
}

pub fn load(path: &Path) -> Result<Capture> {
    let mut file = File::open(path)?;
    let mut h = [0u8; 16];
    file.read_exact(&mut h)?;
    check(&h[..8] == b"AIRSPC01", "invalid magic")?;
    let j = u32::from_le_bytes(h[8..12].try_into()?) as usize;
    let p = u32::from_le_bytes(h[12..16].try_into()?) as usize;
    check(
        j > 0 && j <= 16 * 1024 * 1024 && p <= 1024 * 1024 * 1024,
        "capture budget",
    )?;
    check(
        file.metadata()?.len() == 16 + j as u64 + p as u64,
        "file extent",
    )?;
    let mut json = allocate(j)?;
    file.read_exact(&mut json)?;
    let metadata = serde_json::from_slice(&json)?;
    let mut payload = allocate(p)?;
    file.read_exact(&mut payload)?;
    check(file.read(&mut [0u8; 1])? == 0, "trailing bytes")?;
    let mut digest = Sha256::new();
    digest.update(h);
    digest.update(&json);
    digest.update(&payload);
    let capture = Capture {
        metadata,
        payload,
        sha256: format!("{:x}", digest.finalize()),
    };
    capture.validate()?;
    Ok(capture)
}

fn common_workgroup(stages: &[Value]) -> Result<[u64; 2]> {
    let mut shape = None;
    for stage in stages {
        let module = naga::front::wgsl::parse_str(string(&stage["code"])?)
            .map_err(|e| format!("Captured WGSL workgroup parsing: {e}"))?;
        let name = string(&stage["entryPoint"])?;
        let entry = module
            .entry_points
            .iter()
            .find(|e| e.name == name)
            .ok_or("Captured compute entry point missing")?;
        let [x, y, z] = entry.workgroup_size;
        check(
            entry.stage == naga::ShaderStage::Compute
                && entry.workgroup_size_overrides.is_none()
                && x > 0
                && y > 0
                && z == 1
                && x <= 256
                && y <= 256
                && u64::from(x) * u64::from(y) <= 256,
            "Captured workgroup must be a static portable 2D shape",
        )?;
        let current = [u64::from(x), u64::from(y)];
        if let Some(previous) = shape {
            check(
                previous == current,
                "Captured stages need a common tile workgroup",
            )?;
        }
        shape = Some(current);
    }
    shape.ok_or_else(|| "No captured workgroup".into())
}

impl Capture {
    pub fn part_bytes(&self, part: &Value) -> Result<&[u8]> {
        let start = usize::try_from(num(&part["offset"])?)?;
        let len = usize::try_from(num(&part["byteLength"])?)?;
        check(len > 0, "empty part")?;
        let end = start.checked_add(len).ok_or("part overflow")?;
        self.payload
            .get(start..end)
            .ok_or_else(|| "part outside payload".into())
    }
    fn validate(&self) -> Result<()> {
        let m = &self.metadata;
        let f = &m["frame"];
        let t = &m["transport"];
        let plan = &t["plan"];
        check(
            m["schemaVersion"] == 1 && m["kind"] == "single-frame-specular-capture",
            "schema",
        )?;
        check(
            num(&f["serial"])? > 0
                && uint(&f["viewWidth"])? > 0
                && uint(&f["viewHeight"])? > 0
                && f["viewOffsetX"] == 0
                && f["targetWidth"] == f["viewWidth"]
                && f["targetHeight"] == f["viewHeight"],
            "full mono frame",
        )?;
        num(&f["viewSlot"])?;
        num(&m["targetGeneration"])?;
        check(
            list(&m["validationErrors"])?.is_empty(),
            "capture validation errors",
        )?;
        let inputs = nonempty(&m["inputs"])?;
        let output = nonempty(&m["output"])?;
        check(
            output.len() == 1 && output[0]["id"] == "group1:9",
            "output identity",
        )?;
        let mut resources = HashMap::new();
        let mut offset = 0u64;
        for r in inputs.iter().chain(output) {
            let id = string(&r["id"])?;
            let (g, b) = id.split_once(':').ok_or("binding ID")?;
            check(
                matches!(g, "group0" | "group1" | "group2")
                    && b.parse::<u32>().is_ok()
                    && b.parse::<u32>()?.to_string() == b
                    && resources.insert(id, r).is_none(),
                "duplicate/invalid resource ID",
            )?;
            let d = &r["descriptor"];
            let parts = nonempty(&r["parts"])?;
            for part in parts {
                check(num(&part["offset"])? == offset, "noncontiguous part")?;
                offset = offset
                    .checked_add(self.part_bytes(part)?.len() as u64)
                    .ok_or("payload overflow")?;
            }
            match d["kind"].as_str() {
                Some("buffer") => {
                    keys(d, &["kind", "offset", "size"])?;
                    let start = num(&d["offset"])?;
                    let size = num(&d["size"])?;
                    check(
                        start % 4 == 0
                            && size > 0
                            && size % 4 == 0
                            && start
                                .checked_add(size)
                                .is_some_and(|n| n <= 9_007_199_254_740_991)
                            && parts.len() == 1
                            && num(&parts[0]["byteLength"])? == size,
                        "buffer extent",
                    )?;
                }
                Some("texture") => {
                    keys(
                        d,
                        &[
                            "kind",
                            "width",
                            "height",
                            "layers",
                            "mipLevelCount",
                            "format",
                        ],
                    )?;
                    let w = uint(&d["width"])?;
                    let h = uint(&d["height"])?;
                    let layers = uint(&d["layers"])?;
                    let mips = uint(&d["mipLevelCount"])?;
                    check(
                        w > 0
                            && h > 0
                            && layers > 0
                            && mips > 0
                            && mips <= 64 - w.max(h).leading_zeros() as u64
                            && parts.len() as u64 == layers * mips,
                        "texture coverage",
                    )?;
                    let bpp = match string(&d["format"])? {
                        "r32float" | "rgba8unorm" | "rgba8unorm-srgb" => 4,
                        "rgba16float" => 8,
                        "rgba32float" => 16,
                        _ => return Err("unknown format".into()),
                    };
                    let mut seen = HashSet::new();
                    for part in parts {
                        let mip = uint(&part["mip"])?;
                        let layer = uint(&part["layer"])?;
                        check(
                            mip < mips && layer < layers && seen.insert((mip, layer)),
                            "mip/layer coverage",
                        )?;
                        let pw = (w >> mip).max(1);
                        let ph = (h >> mip).max(1);
                        let bytes = pw
                            .checked_mul(ph)
                            .and_then(|n| n.checked_mul(bpp))
                            .ok_or("texel overflow")?;
                        check(
                            num(&part["width"])? == pw
                                && num(&part["height"])? == ph
                                && num(&part["byteLength"])? == bytes,
                            "texture extent",
                        )?;
                    }
                }
                _ => return Err("unknown resource kind".into()),
            }
        }
        check(offset == self.payload.len() as u64, "unreferenced payload")?;
        let sampler = &m["sampler"];
        check(
            sampler["id"] == "group0:2"
                && sampler["descriptor"].is_object()
                && resources.insert("group0:2", sampler).is_none(),
            "missing/duplicate sampler",
        )?;
        sampler_descriptor(&sampler["descriptor"])?;
        let out = &output[0]["descriptor"];
        check(
            out["kind"] == "texture"
                && out["width"] == f["targetWidth"]
                && out["height"] == f["targetHeight"]
                && out["layers"] == 1
                && out["mipLevelCount"] == 1,
            "output extent",
        )?;
        check(
            plan["width"] == f["viewWidth"]
                && plan["height"] == f["viewHeight"]
                && plan["offsetX"] == 0
                && plan["targetWidth"] == f["targetWidth"]
                && plan["targetHeight"] == f["targetHeight"],
            "plan extent",
        )?;
        let stride = uint(&plan["recordStride"])?;
        let capacity = uint(&plan["capacity"])?;
        let parameter_stride = uint(&plan["parameterStride"])?;
        let workgroup = common_workgroup(nonempty(&m["manifest"]["stages"])?)?;
        let tiles = nonempty(&plan["tiles"])?;
        check(
            stride > 0
                && stride % 16 == 0
                && capacity > 0
                && num(&plan["scratchBytes"])? == stride * capacity
                && parameter_stride >= 16
                && parameter_stride.is_power_of_two()
                && num(&plan["parameterBytes"])? == tiles.len() as u64 * parameter_stride,
            "plan capacity",
        )?;
        for (id, required) in [("group2:0", "scratchBytes"), ("group2:1", "parameterBytes")] {
            let d = &resources.get(id).ok_or("missing transport resource")?["descriptor"];
            check(
                d["kind"] == "buffer"
                    && d["offset"] == 0
                    && num(&d["size"])? >= num(&plan[required])?,
                "transport capacity",
            )?;
        }
        let parameters = self.part_bytes(&resources["group2:1"]["parts"][0])?;
        let mut events = Vec::new();
        events.try_reserve(tiles.len().checked_mul(2).ok_or("tile count overflow")?)?;
        let mut area = 0u64;
        for (i, tile) in tiles.iter().enumerate() {
            let x = uint(&tile["x"])?;
            let y = uint(&tile["y"])?;
            let w = uint(&tile["width"])?;
            let h = uint(&tile["height"])?;
            let offset = num(&tile["dynamicOffset"])?;
            check(
                w > 0
                    && h > 0
                    && x + w <= uint(&plan["width"])?
                    && y + h <= uint(&plan["height"])?
                    && w * h <= capacity
                    && num(&tile["workgroupsX"])? == w.div_ceil(workgroup[0])
                    && num(&tile["workgroupsY"])? == h.div_ceil(workgroup[1])
                    && offset == i as u64 * parameter_stride,
                "tile extent/offset",
            )?;
            let start = usize::try_from(offset)?;
            let bytes = parameters
                .get(start..start.checked_add(16).ok_or("parameter overflow")?)
                .ok_or("parameter range")?;
            for (word, expected) in bytes.chunks_exact(4).zip([x, y, w, h]) {
                check(
                    u32::from_le_bytes(word.try_into()?) as u64 == expected,
                    "packed parameters",
                )?;
            }
            area = area.checked_add(w * h).ok_or("tile area overflow")?;
            events.push((x, true, y, y + h));
            events.push((x + w, false, y, y + h));
        }
        // End edges precede starts; ordered y intervals avoid a per-pixel coverage allocation.
        events.sort_unstable();
        let mut active = BTreeMap::new();
        for (_, start, y, end) in events {
            if !start {
                check(active.remove(&y) == Some(end), "tile edge")?;
                continue;
            }
            check(
                active
                    .range(..=y)
                    .next_back()
                    .is_none_or(|(_, old_end)| *old_end <= y)
                    && active
                        .range(y..)
                        .next()
                        .is_none_or(|(old_y, _)| *old_y >= end),
                "overlapping tiles",
            )?;
            active.insert(y, end);
        }
        check(
            area == uint(&plan["width"])? * uint(&plan["height"])?,
            "tile coverage",
        )?;
        let manifest = &m["manifest"];
        let stages = nonempty(&manifest["stages"])?;
        let schedule = list(&t["schedule"])?;
        check(
            manifest["schemaVersion"] == 1
                && manifest["recordStride"] == plan["recordStride"]
                && stages.len() == schedule.len()
                && matches!(
                    t["passGrouping"].as_str(),
                    Some("grouped" | "stage-per-dispatch")
                ),
            "schedule schema",
        )?;
        let mut stage_ids = HashSet::new();
        let mut declared = HashSet::new();
        for (s, scheduled) in stages.iter().zip(schedule) {
            check(
                stage_ids.insert(string(&s["id"])?)
                    && s["readonly"].is_boolean()
                    && uint(&s["workgroupsZ"])? > 0
                    && scheduled["id"] == s["id"]
                    && scheduled["readonly"] == s["readonly"]
                    && scheduled["depth"] == s["workgroupsZ"],
                "stage schedule",
            )?;
            string(&s["code"])?;
            string(&s["entryPoint"])?;
            let groups = list(&s["bindGroups"])?;
            check(groups.len() == 3, "layout groups")?;
            for (group, layout) in groups.iter().enumerate() {
                let mut bindings = HashSet::new();
                for entry in list(&layout["entries"])? {
                    let binding = uint(&entry["binding"])?;
                    let visibility = uint(&entry["visibility"])?;
                    check(
                        bindings.insert(binding) && visibility <= 7 && visibility & 4 != 0,
                        "layout binding",
                    )?;
                    let id = format!("group{group}:{binding}");
                    let r = resources.get(id.as_str()).ok_or("missing resource ID")?;
                    let kinds: Vec<_> = ["buffer", "texture", "storageTexture", "sampler"]
                        .into_iter()
                        .filter(|k| entry.get(*k).is_some())
                        .collect();
                    check(
                        kinds.len() == 1 && entry[kinds[0]].is_object(),
                        "ambiguous layout",
                    )?;
                    let kind = kinds[0];
                    check(
                        if kind == "sampler" {
                            id == "group0:2"
                        } else {
                            r["descriptor"]["kind"]
                                == if kind == "storageTexture" {
                                    "texture"
                                } else {
                                    kind
                                }
                        },
                        "layout kind",
                    )?;
                    let d = &entry[kind];
                    match kind {
                        "buffer" => {
                            keys(d, &["type", "hasDynamicOffset", "minBindingSize"])?;
                            enum_field(d, "type", &["uniform", "storage", "read-only-storage"])?;
                            if let Some(dynamic) = d.get("hasDynamicOffset") {
                                check(dynamic.is_boolean(), "dynamic offset type")?;
                            }
                            let dynamic = d["hasDynamicOffset"].as_bool().unwrap_or(false);
                            let minimum = match d.get("minBindingSize") {
                                Some(v) => num(v)?,
                                None => 0,
                            };
                            check(
                                minimum <= num(&r["descriptor"]["size"])?,
                                "minimum buffer binding size",
                            )?;
                            check(!dynamic || id == "group2:1", "unsupported dynamic binding")?;
                            if id == "group2:0" {
                                check(
                                    d["type"]
                                        == if s["readonly"] == true {
                                            "read-only-storage"
                                        } else {
                                            "storage"
                                        }
                                        && !dynamic,
                                    "scratch readonly layout",
                                )?;
                            }
                            if id == "group2:1" {
                                check(
                                    d["type"] == "uniform" && dynamic && minimum <= 16,
                                    "parameter binding layout",
                                )?;
                            }
                        }
                        "storageTexture" => {
                            keys(d, &["format", "viewDimension", "access"])?;
                            check(d["format"] == r["descriptor"]["format"], "storage format")?;
                            enum_field(d, "access", &["write-only", "read-only", "read-write"])?;
                            enum_field(d, "viewDimension", &["2d"])?;
                        }
                        "texture" => {
                            keys(d, &["sampleType", "viewDimension", "multisampled"])?;
                            enum_field(d, "sampleType", &["float", "unfilterable-float"])?;
                            enum_field(d, "viewDimension", &["2d"])?;
                            if let Some(v) = d.get("multisampled") {
                                check(v == false, "multisampled capture unsupported")?;
                            }
                        }
                        "sampler" => {
                            keys(d, &["type"])?;
                            enum_field(d, "type", &["filtering", "non-filtering"])?;
                        }
                        _ => unreachable!(),
                    }
                    declared.insert(id);
                }
                if group == 2 {
                    check(
                        bindings.len() == 2 && bindings.contains(&0) && bindings.contains(&1),
                        "transport layout",
                    )?;
                }
            }
        }
        check(
            resources.keys().all(|id| declared.contains(*id)),
            "undeclared resource",
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn captured_workgroups_come_from_static_compute_entries() {
        let stage = |shape: &str| json!({"code":format!("@compute @workgroup_size({shape}) fn main() {{}}"),"entryPoint":"main"});
        assert_eq!(common_workgroup(&[stage("8, 8")]).unwrap(), [8, 8]);
        assert_eq!(
            common_workgroup(&[stage("32, 1"), stage("32, 1")]).unwrap(),
            [32, 1]
        );
        assert!(common_workgroup(&[]).is_err());
        assert!(common_workgroup(&[stage("8, 8"), stage("32, 1")]).is_err());
        for shape in ["0, 1", "257, 1", "32, 32", "8, 8, 2"] {
            assert!(common_workgroup(&[stage(shape)]).is_err(), "{shape}");
        }
        for invalid in [
            json!({"code":"code","entryPoint":"main"}),
            json!({"code":"@compute @workgroup_size(8) fn other() {}","entryPoint":"main"}),
            json!({"code":"override n: u32 = 8u; @compute @workgroup_size(n) fn main() {}","entryPoint":"main"}),
            json!({"code":"@vertex fn main() -> @builtin(position) vec4f { return vec4f(0.0); }","entryPoint":"main"}),
        ] {
            assert!(common_workgroup(&[invalid]).is_err());
        }
    }
    use serde_json::json;
    use std::sync::atomic::{AtomicU64, Ordering};
    fn fixture() -> Capture {
        let buffer = |id, offset, size| json!({"id":id,"descriptor":{"kind":"buffer","offset":0,"size":size},"parts":[{"offset":offset,"byteLength":size}]});
        let mut payload = vec![0; 36];
        payload[24] = 1;
        payload[28] = 1;
        Capture {
            sha256: String::new(),
            payload,
            metadata: json!({"schemaVersion":1,"kind":"single-frame-specular-capture","targetGeneration":0,"validationErrors":[],
            "frame":{"serial":1,"viewSlot":0,"viewWidth":1,"viewHeight":1,"viewOffsetX":0,"targetWidth":1,"targetHeight":1},
            "inputs":[buffer("group2:0",0,16),buffer("group2:1",16,16)],
            "output":[{"id":"group1:9","descriptor":{"kind":"texture","width":1,"height":1,"layers":1,"mipLevelCount":1,"format":"rgba8unorm"},"parts":[{"offset":32,"byteLength":4,"mip":0,"layer":0,"width":1,"height":1}]}],
            "sampler":{"id":"group0:2","descriptor":{}},"transport":{"passGrouping":"grouped","plan":{"width":1,"height":1,"offsetX":0,"targetWidth":1,"targetHeight":1,"recordStride":16,"capacity":1,"scratchBytes":16,"parameterStride":16,"parameterBytes":16,"tiles":[{"x":0,"y":0,"width":1,"height":1,"workgroupsX":1,"workgroupsY":1,"dynamicOffset":0}]},"schedule":[{"id":"s","readonly":false,"depth":1}]},
            "manifest":{"schemaVersion":1,"recordStride":16,"stages":[{"id":"s","code":"@compute @workgroup_size(8, 8) fn main() {}","entryPoint":"main","readonly":false,"workgroupsZ":1,"bindGroups":[{"entries":[{"binding":2,"visibility":4,"sampler":{}}]},{"entries":[{"binding":9,"visibility":4,"storageTexture":{"format":"rgba8unorm"}}]},{"entries":[{"binding":0,"visibility":4,"buffer":{"type":"storage"}},{"binding":1,"visibility":4,"buffer":{"type":"uniform","hasDynamicOffset":true}}]}]}]}}),
        }
    }
    fn encoded(c: &Capture) -> Vec<u8> {
        let json = serde_json::to_vec(&c.metadata).unwrap();
        let mut b = b"AIRSPC01".to_vec();
        b.extend((json.len() as u32).to_le_bytes());
        b.extend((c.payload.len() as u32).to_le_bytes());
        b.extend(json);
        b.extend(&c.payload);
        b
    }
    fn read(bytes: &[u8]) -> Result<Capture> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "airspc-{}-{}-{}.bin",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::write(&path, bytes)?;
        let result = load(&path);
        std::fs::remove_file(path)?;
        result
    }
    #[test]
    fn valid_and_safe_access() {
        let bytes = encoded(&fixture());
        let c = read(&bytes).unwrap();
        assert_eq!(c.sha256, format!("{:x}", Sha256::digest(&bytes)));
        let mut changed = fixture();
        changed.payload[32] = 1;
        assert_ne!(read(&encoded(&changed)).unwrap().sha256, c.sha256);
        assert_eq!(
            c.part_bytes(&c.metadata["output"][0]["parts"][0])
                .unwrap()
                .len(),
            4
        );
        for p in [
            json!({}),
            json!({"offset":u64::MAX,"byteLength":1}),
            json!({"offset":0,"byteLength":0}),
            json!({"offset":35,"byteLength":2}),
        ] {
            assert!(c.part_bytes(&p).is_err());
        }
    }
    #[test]
    fn malformed_files() {
        let b = encoded(&fixture());
        for end in [0, 7, 15, 16, b.len() - 1] {
            assert!(read(&b[..end]).is_err());
        }
        let mut bad = b.clone();
        bad.push(0);
        assert!(read(&bad).is_err());
        for (at, value) in [(0, 0), (16, 0xff)] {
            let mut bad = b.clone();
            bad[at] = value;
            assert!(read(&bad).is_err());
        }
        for at in [8, 12] {
            let mut bad = b.clone();
            bad[at..at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
            assert!(read(&bad).is_err());
        }
    }
    #[test]
    fn mip_layer_coverage() {
        let mut c = fixture();
        c.payload.resize(60, 0);
        c.metadata["output"][0]["parts"][0]["offset"] = json!(56);
        c.metadata["inputs"].as_array_mut().unwrap().push(json!({"id":"group0:3",
            "descriptor":{"kind":"texture","width":2,"height":1,"layers":2,"mipLevelCount":2,"format":"rgba8unorm"},
            "parts":[{"offset":32,"byteLength":8,"mip":0,"layer":0,"width":2,"height":1},
                {"offset":40,"byteLength":8,"mip":0,"layer":1,"width":2,"height":1},
                {"offset":48,"byteLength":4,"mip":1,"layer":0,"width":1,"height":1},
                {"offset":52,"byteLength":4,"mip":1,"layer":1,"width":1,"height":1}]}));
        c.metadata["manifest"]["stages"][0]["bindGroups"][0]["entries"]
            .as_array_mut()
            .unwrap()
            .push(json!({"binding":3,"visibility":4,"texture":{}}));
        assert!(read(&encoded(&c)).is_ok());
        c.metadata["inputs"][2]["parts"][3]["layer"] = json!(0);
        assert!(read(&encoded(&c)).is_err());
    }
    #[test]
    fn malformed_metadata() {
        for (pointer, value) in [
            ("/schemaVersion", json!(2)),
            ("/inputs/1/id", json!("group2:0")),
            ("/sampler/id", json!("group2:0")),
            ("/inputs/0/id", json!("group0:2")),
            ("/inputs/0/parts/0/offset", json!(1)),
            ("/inputs/1/parts/0/offset", json!(0)),
            ("/inputs/0/parts/0/byteLength", json!(0)),
            ("/inputs/0/descriptor/size", json!(12)),
            ("/output/0/descriptor/format", json!("unknown")),
            ("/output/0/descriptor/layers", json!(2)),
            ("/output/0/parts/0/width", json!(2)),
            ("/output/0/parts/0/mip", json!(32)),
            ("/frame/viewOffsetX", json!(1)),
            ("/transport/schedule/0/depth", json!(2)),
            (
                "/manifest/stages/0/bindGroups/0/entries/0/binding",
                json!(99),
            ),
        ] {
            let mut c = fixture();
            *c.metadata.pointer_mut(pointer).unwrap() = value;
            assert!(read(&encoded(&c)).is_err(), "{pointer}");
        }
    }
    #[test]
    fn rejects_silent_sampler_defaults_and_binding_mismatch() {
        for (pointer, value) in [
            ("/sampler/descriptor/maxAnisotropy", json!("8")),
            ("/sampler/descriptor/addressModeU", json!(5)),
            ("/sampler/descriptor/lodMaxClamp", json!(null)),
            (
                "/manifest/stages/0/bindGroups/2/entries/1/buffer/hasDynamicOffset",
                json!(false),
            ),
            (
                "/manifest/stages/0/bindGroups/2/entries/0/buffer/type",
                json!("read-only-storage"),
            ),
            (
                "/manifest/stages/0/bindGroups/1/entries/0/storageTexture/format",
                json!("rgba16float"),
            ),
        ] {
            let mut c = fixture();
            let parent = pointer.rsplit_once('/').unwrap();
            c.metadata
                .pointer_mut(parent.0)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .insert(parent.1.into(), value);
            assert!(read(&encoded(&c)).is_err(), "{pointer}");
        }
    }
}
