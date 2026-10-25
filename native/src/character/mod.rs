//! Portable cooked character data. No window, browser or graphics API dependency.
use serde::Deserialize;
pub const FOOT_GROUND_SINK: f32 = 0.02;
pub mod bvh;
pub mod frame;
pub mod mixer;
pub mod pose;
use std::{
    collections::HashMap,
    fs,
    path::{Component, Path},
};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub version: u32,
    pub byte_order: String,
    pub matrix_order: String,
    pub mesh: Mesh,
    pub nodes: Vec<Node>,
    pub skeleton: Vec<Bone>,
    pub animations: HashMap<String, Clip>,
    pub textures: Textures,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mesh {
    pub node: usize,
    pub attributes: HashMap<String, Attribute>,
    pub indices: Indices,
    pub bind_matrix: [f32; 16],
    pub bind_matrix_inverse: [f32; 16],
    pub bind_mode: String,
}
#[derive(Debug, Deserialize)]
pub struct Attribute {
    pub file: String,
    pub components: usize,
    pub count: usize,
    pub bytes: usize,
}
#[derive(Debug, Deserialize)]
pub struct Indices {
    pub file: String,
    pub count: usize,
    pub r#type: String,
}
#[derive(Debug, Deserialize)]
pub struct Node {
    pub name: String,
    pub parent: i32,
    pub position: [f32; 3],
    pub quaternion: [f32; 4],
    pub scale: [f32; 3],
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bone {
    pub node: usize,
    pub inverse_bind_matrix: [f32; 16],
}
#[derive(Debug, Deserialize)]
pub struct Clip {
    pub duration: f32,
    pub tracks: Vec<Track>,
}
#[derive(Debug, Deserialize)]
pub struct Track {
    pub node: usize,
    pub property: String,
    pub interpolation: u32,
    pub times: Vec<f32>,
    pub values: Vec<f32>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Textures {
    pub color: String,
    pub normal: String,
    pub metallic: String,
    pub roughness: String,
    pub flip_y: bool,
}

pub struct Character {
    pub asset: Asset,
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub skin_indices: Vec<f32>,
    pub skin_weights: Vec<f32>,
    pub indices: Vec<u32>,
}

fn read_blob(directory: &Path, name: &str, length: usize) -> Result<Vec<u8>, String> {
    if Path::new(name)
        .components()
        .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("Invalid character blob path: {name}"));
    }
    let path = directory.join(name);
    let size = fs::metadata(&path)
        .map_err(|e| format!("{}: {e}", path.display()))?
        .len();
    if size != length as u64 {
        return Err(format!(
            "Character blob {name}: {size} bytes, expected {length}"
        ));
    }
    fs::read(&path).map_err(|e| e.to_string())
}

impl Character {
    pub fn load(directory: &Path) -> Result<Self, String> {
        let json = fs::read(directory.join("manifest.json")).map_err(|e| e.to_string())?;
        let asset: Asset = serde_json::from_slice(&json).map_err(|e| e.to_string())?;
        if asset.version != 5
            || asset.byte_order != "little-endian"
            || asset.matrix_order != "column-major"
        {
            return Err(
                "Unsupported character format; cook v5 little-endian/column-major data".into(),
            );
        }
        if asset.nodes.is_empty()
            || asset.mesh.node >= asset.nodes.len()
            || asset.mesh.bind_mode != "attached"
        {
            return Err("Invalid character hierarchy or unsupported bind mode".into());
        }
        for (i, node) in asset.nodes.iter().enumerate() {
            if node.parent < -1 || node.parent >= i as i32 || (i > 0 && node.parent < 0) {
                return Err(format!("Invalid parent of character node {}", node.name));
            }
            if !node
                .position
                .iter()
                .chain(node.quaternion.iter())
                .chain(node.scale.iter())
                .all(|x| x.is_finite())
            {
                return Err("Nonfinite node transform".into());
            }
        }
        if asset.skeleton.is_empty()
            || asset.skeleton.iter().any(|b| {
                b.node >= asset.nodes.len() || !b.inverse_bind_matrix.iter().all(|x| x.is_finite())
            })
        {
            return Err("Invalid skeleton".into());
        }
        let count = asset
            .mesh
            .attributes
            .get("position")
            .ok_or("Missing positions")?
            .count;
        if count == 0 || count > 2_000_000 {
            return Err("Invalid character vertex count".into());
        }
        let read_attribute = |name: &str, components: usize| -> Result<Vec<f32>, String> {
            let a = asset
                .mesh
                .attributes
                .get(name)
                .ok_or_else(|| format!("Missing {name}"))?;
            let expected = count * components * 4;
            if a.count != count || a.components != components || a.bytes != expected {
                return Err(format!("Invalid attribute {name}"));
            }
            let bytes = read_blob(directory, &a.file, expected)?;
            let values: Vec<_> = bytes
                .chunks_exact(4)
                .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
                .collect();
            if !values.iter().all(|x| x.is_finite()) {
                return Err(format!("Nonfinite {name}"));
            }
            Ok(values)
        };
        let positions = read_attribute("position", 3)?;
        let normals = read_attribute("normal", 3)?;
        let uvs = read_attribute("uv", 2)?;
        let skin_indices = read_attribute("skinIndex", 4)?;
        let skin_weights = read_attribute("skinWeight", 4)?;
        if skin_indices
            .iter()
            .any(|&x| x < 0.0 || x.fract() != 0.0 || x as usize >= asset.skeleton.len())
        {
            return Err("Skin index outside skeleton".into());
        }
        if skin_weights
            .chunks_exact(4)
            .any(|w| w.iter().any(|&x| x < 0.0) || (w.iter().sum::<f32>() - 1.0).abs() > 0.001)
        {
            return Err("Invalid skin weights".into());
        }
        let idx = &asset.mesh.indices;
        if idx.r#type != "u32" || idx.count % 3 != 0 || idx.count > 12_000_000 {
            return Err("Invalid triangle index layout".into());
        }
        let bytes = read_blob(directory, &idx.file, idx.count * 4)?;
        let indices: Vec<_> = bytes
            .chunks_exact(4)
            .map(|x| u32::from_le_bytes(x.try_into().unwrap()))
            .collect();
        if indices.iter().any(|&x| x as usize >= count) {
            return Err("Triangle index outside mesh".into());
        }
        for (name, clip) in &asset.animations {
            if !clip.duration.is_finite() || clip.duration <= 0.0 {
                return Err(format!("Invalid clip {name}"));
            }
            for track in &clip.tracks {
                let width = match track.property.as_str() {
                    "position" | "scale" => 3,
                    "quaternion" => 4,
                    _ => return Err("Unsupported animation property".into()),
                };
                if track.node >= asset.nodes.len()
                    || track.interpolation != 2301
                    || track.times.is_empty()
                    || track.values.len() != track.times.len() * width
                    || !track
                        .times
                        .iter()
                        .chain(track.values.iter())
                        .all(|x| x.is_finite())
                    || track.times.windows(2).any(|t| t[1] <= t[0])
                {
                    return Err(format!("Invalid/unsupported animation track in {name}"));
                }
            }
        }
        Ok(Self {
            asset,
            positions,
            normals,
            uvs,
            skin_indices,
            skin_weights,
            indices,
        })
    }
}
