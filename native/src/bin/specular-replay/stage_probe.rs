//! Independently admit the platform-neutral selected-record copy plan.
use serde_json::{json, Value};
use std::collections::HashSet;

type Result<T> = std::result::Result<T, String>;
fn number(v: &Value) -> Result<u64> {
    v.as_u64().filter(|n| *n <= 9_007_199_254_740_991).ok_or_else(|| "Probe integer required".into())
}

pub struct Copy {
    pub tile_index: usize,
    pub stage_index: usize,
    pub point_index: usize,
    pub source_offset: u64,
    pub destination_offset: u64,
}
pub struct Plan {
    pub stride: u64,
    pub total_bytes: u64,
    pub copies: Vec<Copy>,
    points: Vec<(u64, u64)>,
    stages: Vec<String>,
}

pub fn admit(metadata: &Value, request: &Value) -> Result<Plan> {
    if request["schemaVersion"] != 1 || request["kind"] != "specular-stage-probe-plan" {
        return Err("Probe plan version/kind mismatch".into());
    }
    let stride = number(&metadata["manifest"]["recordStride"])?;
    if stride == 0 || stride > 16384 || stride % 4 != 0 || number(&request["recordStride"])? != stride {
        return Err("Probe stride mismatch".into());
    }
    let stages = metadata["manifest"]["stages"].as_array().ok_or("Probe stages missing")?;
    if stages.is_empty() || stages.len() > 16 { return Err("Probe stage budget".into()); }
    let stage_ids = stages.iter().map(|s| s["id"].as_str().filter(|s| !s.is_empty()).map(str::to_owned)
        .ok_or_else(|| "Invalid probe stage id".to_string())).collect::<Result<Vec<_>>>()?;
    if stage_ids.iter().collect::<HashSet<_>>().len() != stage_ids.len()
        || request["stageIds"] != json!(stage_ids) { return Err("Probe stage identity mismatch".into()); }
    let frame = &metadata["frame"];
    let offset = number(&frame["viewOffsetX"])?;
    let width = number(&frame["viewWidth"])?;
    let height = number(&frame["viewHeight"])?;
    let target_width = number(&frame["targetWidth"])?;
    let target_height = number(&frame["targetHeight"])?;
    let view_end = offset.checked_add(width).ok_or("Probe view overflow")?;
    if width == 0 || height == 0 || view_end > target_width || height > target_height {
        return Err("Invalid probe view extent".into());
    }
    let points = request["points"].as_array().ok_or("Probe points missing")?;
    if points.is_empty() || points.len() > 16 { return Err("Probe point budget".into()); }
    let mut coordinates = Vec::new();
    let mut seen = HashSet::new();
    for point in points {
        let x = number(&point["x"])?;
        let y = number(&point["y"])?;
        if x < offset || x >= view_end || y >= height || !seen.insert((x,y)) {
            return Err("Probe point outside view or duplicate".into());
        }
        coordinates.push((x,y));
    }
    let tiles = metadata["transport"]["plan"]["tiles"].as_array().ok_or("Probe tiles missing")?;
    let scratch = metadata["inputs"].as_array().ok_or("Probe inputs missing")?.iter()
        .find(|r| r["id"] == "group2:0").ok_or("Probe scratch missing")?;
    let scratch_bytes = number(&scratch["descriptor"]["size"])?;
    let mut owners = vec![None; coordinates.len()];
    for (tile_index, tile) in tiles.iter().enumerate() {
        let x = number(&tile["x"])?; let y = number(&tile["y"])?;
        let w = number(&tile["width"])?; let h = number(&tile["height"])?;
        let right = x.checked_add(w).ok_or("Probe tile overflow")?;
        let bottom = y.checked_add(h).ok_or("Probe tile overflow")?;
        if w == 0 || h == 0 || right > width || bottom > height { return Err("Invalid probe tile".into()); }
        for (i, (px,py)) in coordinates.iter().copied().enumerate() {
            let local_x = px - offset;
            if local_x < x || local_x >= right || py < y || py >= bottom { continue; }
            if owners[i].is_some() { return Err("Ambiguous probe tile".into()); }
            let source_offset = (py-y).checked_mul(w).and_then(|r| r.checked_add(local_x-x))
                .and_then(|r| r.checked_mul(stride)).ok_or("Probe source overflow")?;
            if source_offset.checked_add(stride).ok_or("Probe source overflow")? > scratch_bytes {
                return Err("Probe source exceeds scratch".into());
            }
            owners[i] = Some((tile_index,source_offset));
        }
    }
    if owners.iter().any(Option::is_none) { return Err("Uncovered probe point".into()); }
    let total_bytes = stride.checked_mul(coordinates.len() as u64).and_then(|n| n.checked_mul(stages.len() as u64))
        .filter(|n| *n <= 1024*1024).ok_or("Probe readback budget")?;
    if number(&request["totalBytes"])? != total_bytes { return Err("Probe extent mismatch".into()); }
    let supplied = request["copies"].as_array().ok_or("Probe copies missing")?;
    let mut copies = Vec::new();
    for tile_index in 0..tiles.len() {
        for stage_index in 0..stages.len() {
            for (point_index, owner) in owners.iter().enumerate() {
                let (owner_tile,source_offset) = owner.unwrap();
                if owner_tile != tile_index { continue; }
                let destination_offset = copies.len() as u64 * stride;
                let expected = json!({"tileIndex":tile_index,"stageIndex":stage_index,"pointIndex":point_index,
                    "sourceOffset":source_offset,"destinationOffset":destination_offset,"byteLength":stride});
                if supplied.get(copies.len()) != Some(&expected) { return Err("Probe copy identity/offset mismatch".into()); }
                copies.push(Copy { tile_index,stage_index,point_index,source_offset,destination_offset });
            }
        }
    }
    if supplied.len() != copies.len() { return Err("Extra probe copies".into()); }
    Ok(Plan {stride,total_bytes,copies,points:coordinates,stages:stage_ids})
}

impl Plan {
    pub fn decode(&self, bytes: &[u8]) -> Result<Value> {
        if bytes.len() as u64 != self.total_bytes { return Err("Probe readback extent mismatch".into()); }
        let mut records = Vec::new();
        for copy in &self.copies {
            let start = copy.destination_offset as usize;
            let words = bytes[start..start+self.stride as usize].chunks_exact(4)
                .map(|b| u32::from_le_bytes(b.try_into().unwrap())).collect::<Vec<_>>();
            if words.iter().all(|w| *w == 0xdeadbeef) { return Err("Unwritten probe record".into()); }
            let (x,y) = self.points[copy.point_index];
            records.push(json!({"pointIndex":copy.point_index,"x":x,"y":y,
                "stageId":self.stages[copy.stage_index],"stageIndex":copy.stage_index,"tileIndex":copy.tile_index,"words":words}));
        }
        Ok(json!(records))
    }
}

/// Derive semantic word names from the captured shader, never a copied native ABI.
pub fn word_layout(code: &str, expected_stride: u64) -> Result<Value> {
    let module = naga::front::wgsl::parse_str(code).map_err(|e| e.emit_to_string(code))?;
    let variable = module.global_variables.iter().find(|(_,v)| v.binding.as_ref()
        .is_some_and(|b| b.group == 2 && b.binding == 0)).ok_or("Probe storage binding missing")?.1;
    let naga::TypeInner::Array {base,stride,..} = module.types[variable.ty].inner else { return Err("Probe storage must be array".into()); };
    if u64::from(stride) != expected_stride { return Err("Captured WGSL probe stride mismatch".into()); }
    let mut names = vec![Value::Null; stride as usize / 4];
    fn visit(module: &naga::Module, ty: naga::Handle<naga::Type>, offset: u32, path: String, names: &mut [Value]) -> Result<()> {
        match &module.types[ty].inner {
            naga::TypeInner::Struct {members,..} => for member in members {
                let name = member.name.as_deref().ok_or("Unnamed probe member")?;
                visit(module, member.ty, offset+member.offset, if path.is_empty() {name.into()} else {format!("{path}.{name}")}, names)?;
            },
            naga::TypeInner::Scalar(scalar) if scalar.width == 4 => {
                *names.get_mut(offset as usize/4).ok_or("Probe member outside record")? = json!({"path":path,"kind":format!("{:?}",scalar.kind)});
            },
            naga::TypeInner::Vector {size,scalar} if scalar.width == 4 => for i in 0..*size as usize {
                *names.get_mut(offset as usize/4+i).ok_or("Probe vector outside record")? = json!({"path":format!("{path}.{}",["x","y","z","w"][i]),"kind":format!("{:?}",scalar.kind)});
            },
            _ => return Err("Unsupported probe record member type".into()),
        }
        Ok(())
    }
    visit(&module,base,0,String::new(),&mut names)?;
    Ok(json!(names))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Value,Value) {
        let metadata = json!({"manifest":{"recordStride":16,"stages":[{"id":"prepare"},{"id":"expand"}]},
            "frame":{"viewOffsetX":4,"viewWidth":3,"viewHeight":2,"targetWidth":7,"targetHeight":2},
            "transport":{"plan":{"tiles":[{"x":0,"y":0,"width":2,"height":2},{"x":2,"y":0,"width":1,"height":2}]}},
            "inputs":[{"id":"group2:0","descriptor":{"size":64}}]});
        let request = json!({"schemaVersion":1,"kind":"specular-stage-probe-plan","recordStride":16,
            "stageIds":["prepare","expand"],"points":[{"x":6,"y":1}],"totalBytes":32,
            "copies":[{"tileIndex":1,"stageIndex":0,"pointIndex":0,"sourceOffset":16,"destinationOffset":0,"byteLength":16},
                {"tileIndex":1,"stageIndex":1,"pointIndex":0,"sourceOffset":16,"destinationOffset":16,"byteLength":16}]});
        (metadata,request)
    }
    #[test]
    fn stereo_edge_offsets_and_little_endian_decode() {
        let (m,r) = fixture(); let p = admit(&m,&r).unwrap();
        assert_eq!(p.copies[0].source_offset,16);
        let bytes = (1u32..=8).flat_map(u32::to_le_bytes).collect::<Vec<_>>();
        let records = p.decode(&bytes).unwrap();
        assert_eq!(records[1]["words"],json!([5,6,7,8]));
        assert_eq!(records[0]["x"],6);
        assert!(p.decode(&[0;31]).is_err());
        assert!(p.decode(&0xdeadbeefu32.to_le_bytes().repeat(8)).is_err());
    }
    #[test]
    fn forged_copies_coverage_and_identity_reject() {
        let (m,r) = fixture();
        for key in ["sourceOffset","destinationOffset","tileIndex","stageIndex","pointIndex","byteLength"] {
            let mut bad = r.clone(); bad["copies"][0][key] = json!(999); assert!(admit(&m,&bad).is_err());
        }
        let mut bad = r.clone(); bad["points"][0]["x"] = json!(3); assert!(admit(&m,&bad).is_err());
        let mut bad = m.clone(); bad["transport"]["plan"]["tiles"][1]["x"] = json!(0); assert!(admit(&bad,&r).is_err());
        let mut bad = m.clone(); bad["inputs"][0]["descriptor"]["size"] = json!(16); assert!(admit(&bad,&r).is_err());
        let mut bad = r.clone(); bad["totalBytes"] = json!(1024); assert!(admit(&m,&bad).is_err());
        let mut bad = r.clone(); bad["stageIds"][0] = json!("other"); assert!(admit(&m,&bad).is_err());
    }
    #[test]
    fn semantic_layout_comes_from_captured_nested_struct_and_retains_padding() {
        let code = "struct Inner {v:vec3f,x:f32,} struct Pixel {inner:Inner,y:vec2f,} @group(2) @binding(0) var<storage,read_write> records:array<Pixel>;";
        let layout = word_layout(code,32).unwrap();
        assert_eq!(layout[0]["path"],"inner.v.x"); assert_eq!(layout[3]["path"],"inner.x");
        assert_eq!(layout[4]["path"],"y.x"); assert!(layout[6].is_null());
        assert!(word_layout(code,16).is_err()); assert!(word_layout("invalid",32).is_err());
    }
}
