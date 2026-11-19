//! Admission of the shared JS forest export. No tree layout or fog formula is
//! reimplemented here. Native Forest route owns spawn, Jolt trunks and fog.
use super::rigid_asset::RigidMeshAsset;
use serde::Deserialize;
use sha2::{Digest, Sha256};

const BARK_PNG: &[u8] = include_bytes!("../../../assets/forest/bark.png");

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ForestCollider {
    pub center: [f64; 3],
    pub axes: [[f64; 3]; 3],
    pub half: [f64; 3],
    pub friction: f64,
    pub restitution: f64,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ForestFog {
    pub center: [f64; 3],
    pub axes: [[f64; 3]; 3],
    pub radii: [f64; 3],
    pub core_radius: f64,
    pub extinction: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MeshPacket {
    vertex_count: usize,
    index_count: usize,
    byte_length: usize,
    sha256: String,
    bounds_min: [f64; 3],
    bounds_max: [f64; 3],
    front_face: String,
    vertex_stride: usize,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Palette {
    width: usize,
    height: usize,
    #[serde(default)]
    rgba: Option<Vec<u8>>,
    #[serde(default)]
    texture_url: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    schema_version: u32,
    body_radius: f64,
    anchor_body_relative: [f64; 3],
    axes: [[f64; 3]; 3],
    player_center: [f64; 3],
    player_radius: f64,
    colliders: Vec<ForestCollider>,
    mesh: MeshPacket,
    fog: ForestFog,
    palette: Palette,
    ground_rgba: [u8; 4],
    #[serde(default)]
    terrain: Option<Vec<f32>>,
}
#[derive(Debug)]
pub(crate) struct ForestAsset {
    pub body_radius: f64,
    pub anchor_body_relative: [f64; 3],
    pub axes: [[f64; 3]; 3],
    pub player_center: [f64; 3],
    pub player_radius: f64,
    pub colliders: Vec<ForestCollider>,
    pub mesh: RigidMeshAsset,
    pub fog: ForestFog,
    pub palette_rgba: Vec<u8>,
    pub palette_width: u32,
    pub palette_height: u32,
    pub ground_rgba: [u8; 4],
    pub terrain: Option<Vec<f32>>,
}

fn require(value: bool, reason: &str) -> Result<(), String> {
    if value {
        Ok(())
    } else {
        Err(reason.to_owned())
    }
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a.into_iter().zip(b).map(|(a, b)| a * b).sum()
}
fn finite(v: [f64; 3], bound: f64) -> bool {
    v.into_iter().all(|x| x.is_finite() && x.abs() <= bound)
}
fn positive_f32(x: f64, bound: f64) -> bool {
    x.is_finite()
        && x <= bound
        && (x as f32).is_normal()
        && (x as f32) > 0.
        && (1.0f32 / x as f32).is_finite()
}
fn basis(axes: [[f64; 3]; 3]) -> bool {
    let [a, b, c] = axes;
    let cross = [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
    axes.into_iter()
        .all(|a| finite(a, 1.000001) && (dot(a, a) - 1.).abs() < 1e-6)
        && dot(a, b).abs() < 1e-6
        && dot(a, c).abs() < 1e-6
        && dot(b, c).abs() < 1e-6
        && (dot(cross, c) - 1.).abs() < 1e-6
}

impl ForestAsset {
    pub fn parse(source: &str, bytes: &[u8]) -> Result<Self, String> {
        require(
            source.len() <= 2 * 1024 * 1024 && bytes.len() <= 16 * 1024 * 1024,
            "Forest input budget",
        )?;
        let p: Packet = serde_json::from_str(source).map_err(|e| e.to_string())?;
        require(
            (p.schema_version == 1 || p.schema_version == 2)
                && p.body_radius.is_finite()
                && (1000. ..=1e12).contains(&p.body_radius),
            "Forest schema/body",
        )?;
        require((p.schema_version==2)==p.terrain.is_some(), "Forest terrain schema").and_then(|_|{
            if let Some(terrain)=&p.terrain {
                let origins=super::surface_packets::terrain_origins(terrain)?;
                require(origins.len()==1,"Forest requires one authored heightfield")?;
            }
            Ok(())
        })?;
        require(
            finite(p.anchor_body_relative, 1e12)
                && basis(p.axes)
                && finite(p.player_center, 1e4)
                && positive_f32(p.player_radius, 2.),
            "Forest frame/player",
        )?;
        require(
            !p.colliders.is_empty() && p.colliders.len() <= 4096,
            "Forest collider budget",
        )?;
        for c in &p.colliders {
            require(
                finite(c.center, 1e6)
                    && basis(c.axes)
                    && c.half.into_iter().all(|x| positive_f32(x, 1e4))
                    && c.friction.is_finite()
                    && (0. ..=1.).contains(&c.friction)
                    && c.restitution.is_finite()
                    && (0. ..=1.).contains(&c.restitution),
                "Forest collider",
            )?;
        }
        let fog = &p.fog;
        require(
            finite(fog.center, 1e6)
                && basis(fog.axes)
                && fog.radii.into_iter().all(|x| positive_f32(x, 1e6))
                && fog.core_radius.is_finite()
                && fog.core_radius >= 0.
                && (fog.core_radius as f32) < 1.
                && fog.extinction.is_finite()
                && (0. ..=1e6).contains(&fog.extinction),
            "Forest fog",
        )?;
        require(
            (((p.schema_version == 1 || p.schema_version == 2) && p.palette.width == 8
                && p.palette.height == 1 && p.palette.rgba.as_ref().is_some_and(|rgba| rgba.len() == 32)
                && p.palette.texture_url.is_none())
                || (p.schema_version == 2 && p.palette.width == 1024
                    && p.palette.height == 512 && p.palette.rgba.is_none()
                    && p.palette.texture_url.as_deref() == Some("assets/forest/bark.png")))
                && p.ground_rgba[3] == 255,
            "Forest palette",
        )?;
        // Only the exact authored identifier above can select embedded bytes;
        // never resolve arbitrary packet paths or embed decoded pixels in JSON.
        let palette_rgba = if p.palette.texture_url.is_some() {
            let image = image::load_from_memory_with_format(BARK_PNG, image::ImageFormat::Png)
                .map_err(|e| format!("Forest bark PNG: {e}"))?;
            require(image.width() == 1024 && image.height() == 512, "Forest bark dimensions")?;
            image.to_rgba8().into_raw()
        } else {
            p.palette.rgba.unwrap()
        };
        require(palette_rgba.chunks_exact(4).all(|x| x[3] == 255), "Forest palette alpha")?;
        let m = p.mesh;
        require(
            m.vertex_count >= 3
                && m.vertex_count <= 200000
                && m.index_count >= 3
                && m.index_count <= 600000
                && m.index_count % 3 == 0
                && m.vertex_stride == 32
                && m.front_face == "ccw",
            "Forest mesh ABI",
        )?;
        let size = 16usize
            .checked_add(
                m.vertex_count
                    .checked_mul(32)
                    .ok_or("Forest vertex overflow")?,
            )
            .and_then(|x| x.checked_add(m.index_count.checked_mul(4)?))
            .ok_or("Forest index overflow")?;
        require(
            bytes.len() == size && m.byte_length == size,
            "Forest binary length",
        )?;
        require(
            format!("{:x}", Sha256::digest(bytes)) == m.sha256,
            "Forest binary integrity",
        )?;
        let word =
            |offset: usize| u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap());
        require(
            word(0) == 0x31524641
                && word(4) == 1
                && word(8) as usize == m.vertex_count
                && word(12) as usize == m.index_count,
            "Forest binary header",
        )?;
        require(
            finite(m.bounds_min, 1e6)
                && finite(m.bounds_max, 1e6)
                && (0..3).all(|i| m.bounds_min[i] < m.bounds_max[i]),
            "Forest bounds",
        )?;
        let mut vertices = Vec::with_capacity(m.vertex_count * 8);
        let mut min = [f32::INFINITY; 3];
        let mut max = [f32::NEG_INFINITY; 3];
        for i in 0..m.vertex_count {
            let v: [f32; 8] = std::array::from_fn(|k| f32::from_bits(word(16 + i * 32 + k * 4)));
            require(
                v.iter().all(|x| x.is_finite())
                    && v[6] >= 0.
                    && v[6] <= 1.
                    && v[7] >= 0.
                    && v[7] <= if p.schema_version == 1 { 1. } else { 16. }
                    && ((v[3] * v[3] + v[4] * v[4] + v[5] * v[5]) - 1.).abs() < 0.001,
                "Forest vertex",
            )?;
            for k in 0..3 {
                min[k] = min[k].min(v[k]);
                max[k] = max[k].max(v[k]);
            }
            vertices.extend(v);
        }
        require(
            (0..3).all(|i| {
                (min[i] as f64 - m.bounds_min[i]).abs() < 1e-5
                    && (max[i] as f64 - m.bounds_max[i]).abs() < 1e-5
            }),
            "Forest measured bounds",
        )?;
        let offset = 16 + m.vertex_count * 32;
        let indices = (0..m.index_count)
            .map(|i| word(offset + i * 4))
            .collect::<Vec<_>>();
        require(
            indices.iter().all(|i| (*i as usize) < m.vertex_count),
            "Forest index range",
        )?;
        Ok(Self {
            body_radius: p.body_radius,
            anchor_body_relative: p.anchor_body_relative,
            axes: p.axes,
            player_center: p.player_center,
            player_radius: p.player_radius,
            colliders: p.colliders,
            mesh: RigidMeshAsset {
                vertices,
                indices,
                bounds_min: min,
                bounds_max: max,
                source_triangle_count: m.index_count / 3,
            },
            fog: p.fog,
            palette_width: p.palette.width as u32,
            palette_height: p.palette.height as u32,
            palette_rgba,
            ground_rgba: p.ground_rgba,
            terrain: p.terrain,
        })
    }

    pub fn shared() -> Result<Self, String> {
        Self::parse(
            include_str!(concat!(env!("OUT_DIR"), "/forest-scene.json")),
            include_bytes!(concat!(env!("OUT_DIR"), "/forest-mesh.bin")),
        )
    }
}

impl super::PlanetScene {
    pub fn forest_spawn() -> Self {
        use super::{BoxInstance, BoxPhysics, PhysicsColliderRole};
        use crate::math::Vec3;
        let forest = ForestAsset::shared().expect("build-exported forest contract");
        let body_radius = forest.body_radius;
        let body_center = Vec3::new(0., -body_radius, 0.);
        let render_origin = body_center.add(Vec3::new(forest.anchor_body_relative[0], forest.anchor_body_relative[1], forest.anchor_body_relative[2]));
        let boxes = forest.colliders.iter().map(|c| BoxInstance {
            center: c.center.map(|x|x as f32),
            axis_x:c.axes[0].map(|x|x as f32), axis_y:c.axes[1].map(|x|x as f32), axis_z:c.axes[2].map(|x|x as f32),
            half:c.half.map(|x|x as f32), color:[0.;3], reflectivity:0., roughness:1., material_type:0.,
        }).collect::<Vec<_>>();
        let box_physics=forest.colliders.iter().map(|c|BoxPhysics{friction:c.friction as f32,restitution:c.restitution as f32}).collect();
        Self { rocket:false, forest:Some(forest), lake:None, terrain:None, ring:None,
            collider_roles:vec![PhysicsColliderRole::StaticWall;boxes.len()],
            render_origin,body_center,body_radius,spheres:Vec::new(),boxes,
            sphere_physics:Vec::new(),box_physics,line_lights:Vec::new() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SOURCE: &str = include_str!(concat!(env!("OUT_DIR"), "/forest-scene.json"));
    const MESH: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/forest-mesh.bin"));
    fn changed(edit: impl FnOnce(&mut serde_json::Value)) -> String {
        let mut p = serde_json::from_str(SOURCE).unwrap();
        edit(&mut p);
        serde_json::to_string(&p).unwrap()
    }
    #[test]
    fn native_scene_keeps_all_trunks_for_physics_but_none_as_ray_boxes() {
        let scene=super::super::ActiveScene::new(super::super::GameSceneKind::Forest);
        assert_eq!(scene.kind(), super::super::GameSceneKind::Forest);
        let super::super::ActiveScene::Planet(p)=&scene else {panic!("forest planet")};
        assert_eq!(p.boxes.len(),3264);
        assert_eq!(p.box_physics.len(),3264);
        assert_eq!(p.collider_roles.len(),3264);
        assert!(p.terrain.is_none()&&p.lake.is_none()&&p.ring.is_none());
        assert!(p.terrain_packet().is_some(),"Shared authored ground must reach rendering and Jolt");
        assert_eq!(scene.to_gpu().box_count,0);
        let center=p.render_origin.add(p.surface_player_center().unwrap());
        assert!((center.sub(p.body_center).length()-p.body_radius-p.forest.as_ref().unwrap().player_radius).abs()<1e-6);
    }
    #[test]
    fn shared_factory_asset_has_all_collision_and_render_data() {
        let f = ForestAsset::shared().unwrap();
        assert_eq!(f.colliders.len(), 3264);
        assert_eq!(f.mesh.source_triangle_count, 79632);
        assert_eq!(f.mesh.vertices.len(), 88752 * 8);
        assert_eq!(MESH.len(), 3795664);
        assert!(MESH.len() < 7 * 1024 * 1024);
        assert!(f.terrain.is_some());
        assert_eq!(f.player_radius, 0.36);
        assert_eq!((f.palette_width, f.palette_height), (1024, 512));
        let image = image::load_from_memory_with_format(
            BARK_PNG, image::ImageFormat::Png,
        ).unwrap().to_rgba8();
        assert_eq!(f.palette_rgba, image.into_raw());
        assert!(f.mesh.vertices.chunks_exact(8).any(|v| v[7] > 1.));
        assert_eq!(f.fog.radii, [250., 160., 250.]);
    }
    #[test]
    fn strict_frame_material_bounds_and_unknown_fields_reject() {
        for s in [
            changed(|p| p["extra"] = true.into()),
            changed(|p| p["schema_version"] = 3.into()),
            changed(|p| p["terrain"] = serde_json::Value::Null),
            changed(|p| p["terrain"][1] = 0.into()),
            changed(|p| p["axes"][0][0] = 2.into()),
            changed(|p| p["mesh"]["bounds_min"][0] = 999.into()),
            changed(|p| p["colliders"][0]["half"][0] = (-1).into()),
            changed(|p| p["fog"]["core_radius"] = 1.into()),
            changed(|p| p["palette"]["rgba"] = serde_json::json!([98,68,46,255])),
            changed(|p| p["palette"]["width"] = 8.into()),
            changed(|p| p["palette"]["height"] = 1.into()),
            changed(|p| p["palette"]["texture_url"] = "assets/forest/palette.svg".into()),
            changed(|p| p["palette"]["texture_url"] = "../assets/forest/bark.png".into()),
            changed(|p| { p["palette"].as_object_mut().unwrap().remove("texture_url"); }),
        ] {
            assert!(ForestAsset::parse(&s, MESH).is_err());
        }
    }
    #[test]
    fn physical_sizes_survive_f32_conversion_and_reciprocal() {
        for value in [1e-300, 1e-45, 1e-39, 0., -1.] {
            for source in [
                changed(|p| p["player_radius"] = value.into()),
                changed(|p| p["colliders"][0]["half"][0] = value.into()),
                changed(|p| p["fog"]["radii"][0] = value.into()),
            ] {
                assert!(ForestAsset::parse(&source, MESH).is_err());
            }
        }
        assert!(positive_f32(0.001, 1e6));
        assert!(positive_f32(250., 1e6));
    }
    #[test]
    fn corrupt_trailing_and_truncated_binary_never_publish() {
        let mut bad = MESH.to_vec();
        bad[16] ^= 1;
        assert!(ForestAsset::parse(SOURCE, &bad).is_err());
        bad = MESH.to_vec();
        bad.push(0);
        assert!(ForestAsset::parse(SOURCE, &bad).is_err());
        assert!(ForestAsset::parse(SOURCE, &MESH[..MESH.len() - 1]).is_err());
        assert!(SOURCE.len() < 2 * 1024 * 1024);
        let oversized = format!("{SOURCE}{}", " ".repeat(2 * 1024 * 1024));
        assert_eq!(ForestAsset::parse(&oversized, MESH).unwrap_err(), "Forest input budget");
        assert_eq!(ForestAsset::parse(SOURCE, &vec![0; 16 * 1024 * 1024 + 1]).unwrap_err(), "Forest input budget");
    }
    #[test]
    fn legacy_schema_one_palette_and_unit_uv_admission_stays_supported() {
        let mut p: serde_json::Value = serde_json::from_str(SOURCE).unwrap();
        p["schema_version"] = 1.into();
        p.as_object_mut().unwrap().remove("terrain");
        p["palette"] = serde_json::json!({"width":8,"height":1,"rgba":([98,68,46,255].repeat(8))});
        let mut bytes = MESH.to_vec();
        let count = p["mesh"]["vertex_count"].as_u64().unwrap() as usize;
        for i in 0..count {
            let offset = 16 + i * 32 + 28;
            bytes[offset..offset + 4].copy_from_slice(&0.5f32.to_le_bytes());
        }
        p["mesh"]["sha256"] = format!("{:x}", Sha256::digest(&bytes)).into();
        let source = serde_json::to_string(&p).unwrap();
        let legacy = ForestAsset::parse(&source, &bytes).unwrap();
        assert_eq!((legacy.palette_width, legacy.palette_height), (8, 1));
        assert_eq!(legacy.palette_rgba.len(), 32);
        assert!(legacy.terrain.is_none());
        // A validly hashed legacy packet still rejects tiled coordinates.
        bytes[44..48].copy_from_slice(&2f32.to_le_bytes());
        p["mesh"]["sha256"] = format!("{:x}", Sha256::digest(&bytes)).into();
        assert!(ForestAsset::parse(&serde_json::to_string(&p).unwrap(), &bytes).is_err());
    }
}
