//! CPU admission for the fixed split-color binding. Validate before GPU writes.
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct SplitColorLayout {
    pub bytes: u64,
    pub capacity: u32,
}

fn typed(fields: &[(&str, &str, u64, u64, u64)], size: u64) -> Value {
    json!({"members": fields.iter().map(|(name, ty, offset, bytes, alignment)|
        json!({"name":name,"type":ty,"offset":offset,"size":bytes,"alignment":alignment})).collect::<Vec<_>>(),
        "alignment":16,"size":size,"stride":size})
}
fn layouts() -> Value {
    json!({
        "Hit":typed(&[
            ("t","f32",0,4,4),("normal","vec3f",16,12,16),("color","vec3f",32,12,16),
            ("reflectivity","f32",44,4,4),("roughness","f32",48,4,4),("emission","f32",52,4,4),
            ("isGravityBody","f32",56,4,4),("isCharacter","f32",60,4,4),("isRing","f32",64,4,4),
            ("isWater","f32",68,4,4),("uv","vec2f",72,8,8),("sphereId","f32",80,4,4)],96),
        "SpecularStageBase":typed(&[
            ("applyReflection","f32",0,4,4),("reflectionFade","f32",4,4,4),("mixFactor","f32",8,4,4),
            ("useShaded","f32",12,4,4),("reflOrigin","vec3f",16,12,16),
            ("reflDir","vec3f",32,12,16),("baseColor","vec3f",48,12,16)],64),
        "SpecularHeader":typed(&[
            ("isSpecular","f32",0,4,4),("usePassThrough","f32",4,4,4),
            ("atmosphereDist","f32",8,4,4),("pad","f32",12,4,4),("base","SpecularStageBase",16,64,16)],80),
        "SpecularLeafInput":typed(&[
            ("ro","vec3f",0,12,16),("rd","vec3f",16,12,16),("hit","Hit",32,96,16),
            ("useShaded","f32",128,4,4),("useApprox","f32",132,4,4),("inWater","f32",136,4,4),
            ("waterPath","f32",140,4,4),("status","f32",144,4,4),("weight","f32",148,4,4)],160),
        "SpecularSplitScratch":typed(&[
            ("headers","array<SpecularHeader, 16384>",0,1_310_720,16),
            ("inputs","array<SpecularLeafInput, 16384>",1_310_720,2_621_440,16),
            ("colors","array<vec4f, 16384>",3_932_160,262_144,16)],4_194_304)
    })
}
fn banks() -> Value {
    json!([
        {"name":"headers","elementType":"SpecularHeader","offset":0,"stride":80,"count":16384,"bytes":1310720},
        {"name":"inputs","elementType":"SpecularLeafInput","offset":1310720,"stride":160,"count":16384,"bytes":2621440},
        {"name":"colors","elementType":"vec4f","offset":3932160,"stride":16,"count":16384,"bytes":262144}
    ])
}
fn ownership() -> Value {
    json!({"prepare":{"reads":[],"writes":["headers"]},
        "expand":{"reads":["headers"],"writes":["inputs","colors"]},
        "lighting":{"reads":["headers","inputs"],"writes":["colors"]},
        "solarLighting":{"reads":["headers","inputs","colors"],"writes":["colors"]},
        "compose":{"reads":["headers","colors"],"writes":[]}})
}
fn stage_files() -> Value {
    json!(["specular-prepare.wgsl","specular-expand.wgsl","specular-lighting.wgsl",
        "specular-solar-lighting.wgsl","specular-compose.wgsl"])
}
fn stages() -> Value {
    let files=stage_files();
    Value::Array(["specularPrepare","specularExpand","specularLighting","specularSolarLighting","specularCompose"]
        .iter().enumerate().map(|(i,id)| {
            let mut stage=json!({"id":id,"file":format!("ray-profiles/lab/split-color/{}",files[i].as_str().unwrap()),
                "entryPoint":"specularMain","readonly":i==4});
            if i==2 || i==3 {stage["workgroupsZ"]=json!(1);}
            stage
        }).collect())
}
fn has_unsupported(value: &Value) -> bool {
    match value {
        Value::Object(map) => map.iter().any(|(key, v)| {
            let key = key.to_ascii_lowercase();
            key.contains("aperture") || key.contains("shadowquer") || key.contains("cooperative")
                || has_unsupported(v)
        }),
        Value::Array(values) => values.iter().any(has_unsupported),
        _ => false,
    }
}
impl SplitColorLayout {
    pub(super) fn parse(graph: &Value) -> Result<Self, String> {
        let fail = || "Unsupported or inconsistent split-color binding contract".to_string();
        if graph["id"] != "specular-split-color" || has_unsupported(graph) { return Err(fail()); }
        let params = graph["params"].as_object().ok_or_else(fail)?;
        let allowed = ["maxSpheres","worldGeometry","primaryWater","dryWaterSource","lineLighting","globalSupportStep","specularStorage"];
        if params.keys().any(|key| !allowed.contains(&key.as_str()))
            || graph["params"]["worldGeometry"] != false || graph["params"]["primaryWater"] != false
            || graph["params"]["dryWaterSource"] != true || graph["params"]["maxSpheres"] != 32
            || graph["params"]["specularStorage"] != "split-color-v1"
            || params.get("lineLighting").is_some_and(|v| !v.is_boolean())
            || params.get("globalSupportStep").is_some_and(|v| *v != false)
        { return Err(fail()); }
        let m = &graph["manifest"];
        for (key, expected) in [
            ("layoutKind",json!("split-color-v1")),("specularStorage",json!("split-color-v1")),
            ("fixedBindingBytes",json!(4_194_304)),("capacity",json!(16_384)),
            ("banks",banks()),("stageOwnership",ownership()),
        ] {
            if m.get(key) != Some(&expected) || graph.get(key) != Some(&expected) { return Err(fail()); }
        }
        for value in [graph,m] {
            if value.get("bytesPerPixel").is_some() || value.get("recordType").is_some() { return Err(fail()); }
        }
        if graph["stages"] != stages() || m["stages"] != stage_files()
            || m["layouts"] != layouts() || m["entryPoint"] != "specularMain"
            || graph["entryPoint"] != "specularMain"
            || m["stageOrder"] != json!(["prepare","expand","lighting","solarLighting","compose"])
            || graph["stageOrder"] != m["stageOrder"]
            || m["workgroupSize"] != json!([8,8,1])
            || m["binding"]["group"] != 2 || m["binding"]["binding"] != 0
            || m["tileABI"]["group"] != 2 || m["tileABI"]["binding"] != 1
            || m["tileABI"]["bytes"] != 16 || m["tileABI"]["dynamicOffset"] != true
            || m["tileABI"]["fields"] != json!(["localOriginX","localOriginY","width","height"])
        { return Err(fail()); }
        let extent = m["tileABI"]["defaultExtent"].as_array().ok_or_else(fail)?;
        if extent.len() != 2 { return Err(fail()); }
        let w = extent[0].as_u64().ok_or_else(fail)?;
        let h = extent[1].as_u64().ok_or_else(fail)?;
        if w == 0 || h == 0 || w.checked_mul(h).is_none_or(|n| n > 16_384) { return Err(fail()); }
        Ok(Self { bytes: 4_194_304, capacity: 16_384 })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Value {
        let mut m=json!({"layoutKind":"split-color-v1","specularStorage":"split-color-v1",
            "fixedBindingBytes":4194304,"capacity":16384,"banks":banks(),"stageOwnership":ownership(),
            "layouts":layouts(),"entryPoint":"specularMain","stageOrder":["prepare","expand","lighting","solarLighting","compose"],
            "workgroupSize":[8,8,1],"binding":{"group":2,"binding":0},
            "tileABI":{"group":2,"binding":1,"bytes":16,"dynamicOffset":true,
                "fields":["localOriginX","localOriginY","width","height"],"defaultExtent":[128,128]}});
        let mut graph=json!({"id":"specular-split-color","entryPoint":"specularMain",
            "params":{"maxSpheres":32,"worldGeometry":false,"primaryWater":false,"dryWaterSource":true,
                "specularStorage":"split-color-v1","lineLighting":true,"globalSupportStep":false}});
        for key in ["layoutKind","specularStorage","fixedBindingBytes","capacity","banks","stageOwnership","stageOrder"] {
            graph[key]=m[key].clone();
        }
        m["stages"]=stage_files();graph["stages"]=stages();
        graph["manifest"]=m.take();graph
    }
    #[test]
    fn actual_exported_sidebank_passes_before_device_allocation() {
        let catalog: Value=serde_json::from_str(include_str!("../../shaders/generated/ray-native-profiles.json")).unwrap();
        let lab=catalog["profiles"].as_array().unwrap().iter().find(|p| p["id"]=="lab").unwrap();
        let graph=lab["graphs"].as_array().unwrap().iter().find(|g| g["id"]=="specular-split-color")
            .expect("Build exporter must provide actual split-color sidebank");
        assert_eq!(SplitColorLayout::parse(graph).unwrap(),SplitColorLayout{bytes:4194304,capacity:16384});
    }

    #[test]
    fn exact_fixed_contract_and_nonvacuous_malformed_admission() {
        let expected=SplitColorLayout{bytes:4194304,capacity:16384};
        assert_eq!(SplitColorLayout::parse(&fixture()).unwrap(),expected);
        for (path,value) in [
            ("/capacity",json!(1)),("/manifest/fixedBindingBytes",json!(4)),
            ("/manifest/layouts/Hit/members/1/offset",json!(20)),
            ("/manifest/layouts/SpecularLeafInput/members/8/offset",json!(152)),
            ("/manifest/layouts/SpecularSplitScratch/stride",json!(256)),
            ("/manifest/banks/2/offset",json!(3932144)),
            ("/stageOwnership/compose/reads",json!(["headers","inputs","colors"])),
            ("/params/worldGeometry",json!(true)),("/params/dryWaterSource",json!(false)),
            ("/manifest/tileABI/defaultExtent",json!([256,128])),
            ("/stages/2/workgroupsZ",json!(4)),("/stages/3/readonly",json!(true)),
        ] {
            let mut graph=fixture();assert_eq!(SplitColorLayout::parse(&graph).unwrap(),expected);
            *graph.pointer_mut(path).unwrap()=value;
            assert!(SplitColorLayout::parse(&graph).is_err(),"admitted mutation {path}");
        }
        for key in ["bytesPerPixel","recordType","shadowQueries","apertureSampleABI","cooperativeSky"] {
            let mut graph=fixture();assert!(SplitColorLayout::parse(&graph).is_ok());
            graph["manifest"][key]=json!(false);
            assert!(SplitColorLayout::parse(&graph).is_err(),"admitted field {key}");
        }
    }
}
