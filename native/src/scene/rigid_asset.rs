//! Strict admission of the portable rigid-FBX cooker packet, not an FBX importer.
use serde::Deserialize;
use serde_json::{Map, Value};
use std::path::Path;

#[derive(Debug)]
pub struct RigidMeshAsset {
    /// Source order, pos3/normal3/uv2. No welding, UV flip, or basis conversion.
    pub vertices: Vec<f32>,
    pub indices: Vec<u32>,
    pub bounds_min: [f32; 3],
    pub bounds_max: [f32; 3],
    pub source_triangle_count: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Packet {
    schema: String,
    version: u32,
    units: String,
    up: String,
    source_conversion: Conversion,
    geometry_space: String,
    triangle_count: usize,
    materials: Vec<Material>,
    meshes: Vec<Mesh>,
    limitations: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Conversion {
    meters_per_unit: f64,
    source_up: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Material {
    id: String,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    properties: Map<String, Value>,
    textures: std::collections::BTreeMap<String, Texture>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Texture {
    name: String,
    source_id: Option<u64>,
    source: TextureSource,
    wrap_s: u32,
    wrap_t: u32,
    flip_y: bool,
    color_space: String,
    offset: [f64; 2],
    repeat: [f64; 2],
    rotation: f64,
    channel: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TextureSource {
    uri: String,
    loader_path: String,
    decoded: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Mesh {
    id: String,
    name: String,
    visible: bool,
    materials: Vec<String>,
    positions: Vec<f64>,
    normals: Vec<f64>,
    uvs: Vec<f64>,
    indices: Vec<u32>,
    groups: Vec<Group>,
    bounds: Bounds,
    components: Vec<Component>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Group {
    start: usize,
    count: usize,
    material_index: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Bounds {
    min: [f64; 3],
    max: [f64; 3],
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Component {
    id: String,
    triangle_indices: Vec<usize>,
}

fn require(ok: bool, message: &str) -> Result<(), String> {
    if ok {
        Ok(())
    } else {
        Err(message.to_owned())
    }
}

fn checked_f32(value: f64) -> Result<f32, String> {
    let packed = value as f32;
    require(
        value.is_finite() && packed.is_finite(),
        "Nonfinite or overflowing rigid f32",
    )?;
    Ok(packed)
}

fn validate_material(material: &Material) -> Result<(), String> {
    require(
        !material.id.is_empty() && !material.name.is_empty(),
        "Missing rigid material identity",
    )?;
    require(
        material.kind == "MeshPhongMaterial",
        "Unsupported rigid material type",
    )?;
    let p = &material.properties;
    // Explicitly admit the opaque source behavior; never silently drop alpha/deformation.
    for (key, expected) in [
        ("visible", true),
        ("depthTest", true),
        ("depthWrite", true),
        ("colorWrite", true),
        ("transparent", false),
        ("alphaHash", false),
        ("alphaToCoverage", false),
        ("vertexColors", false),
        ("wireframe", false),
        ("stencilWrite", false),
        ("polygonOffset", false),
    ] {
        require(
            p.get(key).and_then(Value::as_bool) == Some(expected),
            &format!("Unsupported rigid material property {key}"),
        )?;
    }
    for (key, expected) in [
        ("opacity", 1.0),
        ("_alphaTest", 0.0),
        ("side", 0.0),
        ("blending", 1.0),
    ] {
        require(
            p.get(key).and_then(Value::as_f64) == Some(expected),
            &format!("Unsupported rigid material property {key}"),
        )?;
    }
    // Remaining Phong metadata is retained in the packet, not interpreted as geometry.
    const PROPERTIES: &str = "isMaterial blending side vertexColors opacity transparent alphaHash blendSrc blendDst blendEquation blendColor blendAlpha depthFunc depthTest depthWrite stencilWriteMask stencilFunc stencilRef stencilFuncMask stencilFail stencilZFail stencilZPass stencilWrite clipIntersection clipShadows colorWrite polygonOffset polygonOffsetFactor polygonOffsetUnits dithering alphaToCoverage premultipliedAlpha forceSinglePass visible toneMapped _alphaTest isMeshPhongMaterial color specular shininess lightMapIntensity aoMapIntensity emissive emissiveIntensity bumpScale normalMapType displacementScale displacementBias combine reflectivity refractionRatio wireframe wireframeLinewidth wireframeLinecap wireframeLinejoin flatShading fog";
    for key in p.keys() {
        require(
            PROPERTIES.split_whitespace().any(|known| known == key),
            &format!("Unknown rigid material property {key}"),
        )?;
        const BOOLS: &str = "isMaterial vertexColors transparent alphaHash depthTest depthWrite stencilWrite clipIntersection clipShadows colorWrite polygonOffset dithering alphaToCoverage premultipliedAlpha forceSinglePass visible toneMapped isMeshPhongMaterial wireframe flatShading fog";
        let value = &p[key];
        let valid = if BOOLS.split_whitespace().any(|name| name == key) {
            value.is_boolean()
        } else if matches!(
            key.as_str(),
            "blendColor" | "color" | "specular" | "emissive"
        ) {
            value.as_array().is_some_and(|array| {
                array.len() == 3 && array.iter().all(|v| v.as_f64().is_some_and(f64::is_finite))
            })
        } else if matches!(key.as_str(), "wireframeLinecap" | "wireframeLinejoin") {
            value.is_string()
        } else {
            value.as_f64().is_some_and(f64::is_finite)
        };
        require(valid, &format!("Malformed rigid material property {key}"))?;
    }
    require(
        material.textures.len() == 1 && material.textures.contains_key("map"),
        "Only the source diffuse map is supported; no displacement/alpha maps",
    )?;
    let texture = &material.textures["map"];
    require(
        !texture.name.is_empty()
            && !texture.source.uri.is_empty()
            && texture.source.loader_path.is_empty()
            && !texture.source.decoded
            && texture.wrap_s == 1000
            && texture.wrap_t == 1000
            && texture.flip_y
            && texture.color_space == "srgb"
            && texture.offset == [0.0; 2]
            && texture.repeat == [1.0; 2]
            && texture.rotation == 0.0
            && texture.channel == 0,
        "Unsupported rigid diffuse texture metadata",
    )?;
    let _ = texture.source_id;
    Ok(())
}

impl RigidMeshAsset {
    pub fn load(path: &Path) -> Result<Self, String> {
        let source = std::fs::read_to_string(path)
            .map_err(|error| format!("Read rigid asset {}: {error}", path.display()))?;
        Self::parse(&source).map_err(|error| format!("Rigid asset {}: {error}", path.display()))
    }

    pub fn parse(source: &str) -> Result<Self, String> {
        let packet: Packet = serde_json::from_str(source)
            .map_err(|error| format!("Invalid rigid packet JSON: {error}"))?;
        require(
            packet.schema == "air-rigid-mesh" && packet.version == 1,
            "Unsupported rigid packet schema/version",
        )?;
        require(
            packet.units == "meters"
                && packet.up == "Y"
                && packet.geometry_space == "baked-source-world",
            "Unsupported rigid coordinate space",
        )?;
        require(
            packet.source_conversion.meters_per_unit.is_finite()
                && packet.source_conversion.meters_per_unit > 0.0
                && matches!(packet.source_conversion.source_up.as_str(), "Y" | "Z"),
            "Invalid explicit rigid source conversion",
        )?;
        require(
            packet.meshes.len() == 1 && packet.materials.len() == 1,
            "Rigid asset requires exactly one mesh and one material",
        )?;
        validate_material(&packet.materials[0])?;
        let mesh = &packet.meshes[0];
        require(
            mesh.visible && !mesh.id.is_empty() && !mesh.name.is_empty(),
            "Hidden or unnamed rigid mesh",
        )?;
        require(
            mesh.materials.len() == 1 && mesh.materials[0] == packet.materials[0].id,
            "Unsupported rigid material references",
        )?;
        let count = mesh.positions.len() / 3;
        require(
            count >= 3
                && mesh.positions.len() % 3 == 0
                && mesh.normals.len() == mesh.positions.len()
                && mesh.uvs.len() == count.checked_mul(2).ok_or("Rigid vertex count overflow")?
                && !mesh.indices.is_empty()
                && mesh.indices.len() % 3 == 0,
            "Incomplete rigid vertex/index streams",
        )?;
        require(
            mesh.indices.iter().all(|&index| (index as usize) < count),
            "Rigid index out of range",
        )?;
        let triangles = mesh.indices.len() / 3;
        require(
            packet.triangle_count == triangles,
            "Rigid source triangle count mismatch",
        )?;
        let mut end = 0usize;
        require(!mesh.groups.is_empty(), "Missing rigid material groups")?;
        for group in &mesh.groups {
            require(
                group.start == end && group.count % 3 == 0 && group.material_index == 0,
                "Invalid rigid material group coverage",
            )?;
            end = end
                .checked_add(group.count)
                .ok_or("Rigid group count overflow")?;
            require(
                end <= mesh.indices.len(),
                "Rigid group exceeds index stream",
            )?;
        }
        require(
            end == mesh.indices.len(),
            "Incomplete rigid material group coverage",
        )?;
        // Components only validate source triangle ownership, never select or infer stages.
        let mut seen = vec![false; triangles];
        let mut ids = std::collections::HashSet::new();
        for component in &mesh.components {
            require(
                !component.id.is_empty()
                    && ids.insert(&component.id)
                    && !component.triangle_indices.is_empty(),
                "Invalid rigid component identity",
            )?;
            for &triangle in &component.triangle_indices {
                require(
                    triangle < triangles,
                    "Rigid component triangle out of range",
                )?;
                require(!seen[triangle], "Repeated rigid component triangle")?;
                seen[triangle] = true;
            }
        }
        require(
            seen.iter().all(|&present| present),
            "Incomplete rigid component coverage",
        )?;
        let capacity = count
            .checked_mul(8)
            .ok_or("Rigid packed vertex count overflow")?;
        let mut vertices = Vec::with_capacity(capacity);
        let mut bounds_min = [f32::INFINITY; 3];
        let mut bounds_max = [f32::NEG_INFINITY; 3];
        for i in 0..count {
            for axis in 0..3 {
                let value = checked_f32(mesh.positions[i * 3 + axis])?;
                bounds_min[axis] = bounds_min[axis].min(value);
                bounds_max[axis] = bounds_max[axis].max(value);
                vertices.push(value);
            }
            let normal = [
                checked_f32(mesh.normals[i * 3])?,
                checked_f32(mesh.normals[i * 3 + 1])?,
                checked_f32(mesh.normals[i * 3 + 2])?,
            ];
            let normal_length2: f32 = normal.iter().map(|v| v * v).sum();
            require(
                normal_length2.is_finite() && normal_length2 > 1e-20,
                "Degenerate rigid normal after f32 conversion",
            )?;
            vertices.extend_from_slice(&normal);
            vertices.push(checked_f32(mesh.uvs[i * 2])?);
            vertices.push(checked_f32(mesh.uvs[i * 2 + 1])?);
        }
        for axis in 0..3 {
            let lo = checked_f32(mesh.bounds.min[axis])?;
            let hi = checked_f32(mesh.bounds.max[axis])?;
            require(
                lo <= hi && lo == bounds_min[axis] && hi == bounds_max[axis],
                "Rigid bounds disagree with source positions",
            )?;
        }
        let _ = packet.limitations;
        Ok(Self {
            vertices,
            indices: mesh.indices.clone(),
            bounds_min,
            bounds_max,
            source_triangle_count: triangles,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn actual_path() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/models/rocket/flight-mesh.json")
    }

    // Small independent fixture: failures do not depend on mutating the production asset.
    fn fixture() -> Value {
        json!({"schema":"air-rigid-mesh","version":1,"units":"meters","up":"Y",
            "sourceConversion":{"metersPerUnit":0.5,"sourceUp":"Z"},
            "geometrySpace":"baked-source-world","triangleCount":1,"limitations":[],
            "materials":[{"id":"m","name":"opaque","type":"MeshPhongMaterial",
                "properties":{"visible":true,"depthTest":true,"depthWrite":true,"colorWrite":true,
                    "transparent":false,"alphaHash":false,"alphaToCoverage":false,"vertexColors":false,
                    "wireframe":false,"stencilWrite":false,"polygonOffset":false,"opacity":1,
                    "_alphaTest":0,"side":0,"blending":1},"textures":{"map":{
                        "name":"diffuse","sourceId":null,
                        "source":{"uri":"atlas.png","loaderPath":"","decoded":false},
                        "wrapS":1000,"wrapT":1000,"flipY":true,"colorSpace":"srgb",
                        "offset":[0,0],"repeat":[1,1],"rotation":0,"channel":0}}}],
            "meshes":[{"id":"mesh","name":"triangle","visible":true,"materials":["m"],
                "positions":[0,0,0,1,0,0,0,1,0],"normals":[0,0,1,0,0,1,0,0,1],
                "uvs":[0.2,0.3,1,0,0,1],"indices":[2,0,1],
                "groups":[{"start":0,"count":3,"materialIndex":0}],
                "bounds":{"min":[0,0,0],"max":[1,1,0]},
                "components":[{"id":"part","triangleIndices":[0]}]}]})
    }

    fn reject(pointer: &str, replacement: Value) {
        let mut value = fixture();
        *value.pointer_mut(pointer).expect("fixture pointer") = replacement;
        assert!(
            RigidMeshAsset::parse(&value.to_string()).is_err(),
            "accepted {pointer}: {value}"
        );
    }

    #[test]
    fn preserves_source_order_and_uvs() {
        let asset = RigidMeshAsset::parse(&fixture().to_string()).unwrap();
        assert_eq!(asset.indices, [2, 0, 1]);
        assert_eq!(&asset.vertices[..8], &[0., 0., 0., 0., 0., 1., 0.2, 0.3]);
    }

    #[test]
    fn rejects_schema_types_and_deformation() {
        reject("/version", json!(2));
        reject("/version", json!(1.5));
        reject("/schema", json!("other"));
        reject("/units", json!("centimeters"));
        reject("/up", json!("Z"));
        reject("/geometrySpace", json!("local"));
        reject("/sourceConversion/metersPerUnit", json!(0));
        reject("/sourceConversion/sourceUp", json!("X"));
        reject("/meshes/0/visible", json!(false));
        reject("/meshes/0/visible", json!(1));
        for key in [
            "skin",
            "isSkinnedMesh",
            "morphAttributes",
            "attributes",
            "transform",
        ] {
            let mut value = fixture();
            value["meshes"][0][key] = json!(true);
            assert!(
                RigidMeshAsset::parse(&value.to_string()).is_err(),
                "accepted {key}"
            );
        }
    }

    #[test]
    fn rejects_malformed_streams_and_indices() {
        for (pointer, value) in [
            ("/meshes/0/positions", json!([0, 0])),
            ("/meshes/0/normals", json!([0, 0, 1])),
            ("/meshes/0/uvs", json!([0, 0])),
            ("/meshes/0/indices", json!([])),
            ("/meshes/0/indices", json!([0, 1])),
            ("/meshes/0/indices/0", json!(-1)),
            ("/meshes/0/indices/0", json!(0.5)),
            ("/meshes/0/indices/0", json!(3)),
            ("/meshes/0/indices/0", json!(4294967296u64)),
            ("/meshes/0/positions/0", Value::Null),
            ("/triangleCount", json!(2)),
        ] {
            reject(pointer, value);
        }
    }

    #[test]
    fn rejects_nonfinite_overflow_and_zero_normals() {
        for pointer in [
            "/meshes/0/positions/0",
            "/meshes/0/normals/0",
            "/meshes/0/uvs/0",
            "/meshes/0/bounds/min/0",
        ] {
            reject(pointer, json!(1e100));
        }
        reject("/meshes/0/normals", json!([0, 0, 0, 0, 0, 1, 0, 0, 1]));
        reject("/meshes/0/normals", json!([1e-100, 0, 0, 0, 0, 1, 0, 0, 1]));
        for bad in ["NaN", "Infinity", "1e999"] {
            let source = fixture().to_string().replacen("0.2", bad, 1);
            assert!(RigidMeshAsset::parse(&source).is_err());
        }
    }

    #[test]
    fn rejects_material_and_mesh_content_loss() {
        reject("/meshes/0/normals", json!([1e-25,0,0,0,0,1,0,0,1]));
        reject("/meshes/0/normals", json!([1e30,0,0,0,0,1,0,0,1]));
        reject("/materials/0/type", json!("ShaderMaterial"));
        reject("/materials/0/properties/transparent", json!(true));
        reject("/materials/0/properties/visible", json!(false));
        reject("/materials/0/properties/opacity", json!(0.5));
        reject("/materials/0/properties/_alphaTest", json!(0.1));
        reject("/materials/0/properties/side", json!(2));
        reject("/materials/0/properties/depthWrite", json!(false));
        reject("/materials/0/textures/map/flipY", json!("true"));
        reject("/materials/0/textures/map/channel", json!(1));
        reject("/materials/0/textures/map/offset", json!([0]));
        reject("/materials/0/textures/map/source/uri", Value::Null);
        reject("/meshes/0/materials", json!(["m", "other"]));
        reject("/meshes/0/materials/0", json!("missing"));
        reject("/meshes/0/groups/0/materialIndex", json!(1));
        reject(
            "/materials/0/textures",
            json!({"map":{},"displacementMap":{}}),
        );
        let mut value = fixture();
        let mesh = value["meshes"][0].clone();
        value["meshes"].as_array_mut().unwrap().push(mesh);
        assert!(RigidMeshAsset::parse(&value.to_string()).is_err());
        let mut value = fixture();
        value["materials"][0]["properties"]["skinning"] = json!(true);
        assert!(RigidMeshAsset::parse(&value.to_string()).is_err());
        let mut value = fixture();
        value["materials"][0]["properties"]["shininess"] = json!("zero");
        assert!(RigidMeshAsset::parse(&value.to_string()).is_err());
        let mut value = fixture();
        let material = value["materials"][0].clone();
        value["materials"].as_array_mut().unwrap().push(material);
        assert!(RigidMeshAsset::parse(&value.to_string()).is_err());
    }

    #[test]
    fn rejects_bad_groups_components_and_bounds() {
        reject("/meshes/0/groups", json!([]));
        reject("/meshes/0/groups/0/start", json!(3));
        reject("/meshes/0/groups/0/count", json!(6));
        reject("/meshes/0/groups/0/count", json!(2));
        reject("/meshes/0/components", json!([]));
        reject("/meshes/0/components/0/triangleIndices", json!([0, 0]));
        reject("/meshes/0/components/0/triangleIndices", json!([1]));
        reject("/meshes/0/bounds/max", json!([2, 1, 0]));
        reject("/meshes/0/bounds/min", json!([1, 1, 1]));
    }

    #[test]
    fn actual_rocket_has_all_9040_triangles_and_source_streams() {
        let path = actual_path();
        let asset = RigidMeshAsset::load(&path).unwrap();
        let packet: Packet = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let mesh = &packet.meshes[0];
        assert_eq!(asset.source_triangle_count, 9040);
        assert_eq!(asset.indices.len(), 27120);
        assert_eq!(asset.vertices.len(), 27120 * 8);
        assert_eq!(asset.indices, mesh.indices);
        for (i, vertex) in asset.vertices.chunks_exact(8).enumerate() {
            for axis in 0..3 {
                assert_eq!(vertex[axis], mesh.positions[i * 3 + axis] as f32);
                assert_eq!(vertex[axis + 3], mesh.normals[i * 3 + axis] as f32);
            }
            assert_eq!(vertex[6], mesh.uvs[i * 2] as f32);
            assert_eq!(vertex[7], mesh.uvs[i * 2 + 1] as f32);
        }
        assert_eq!(
            asset.bounds_max,
            [6.45751953125, 49.9755859375, 6.45751953125]
        );
    }
}
