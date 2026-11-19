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

/// Opt-in QA companion from shared JS `buildForestVisibleHierarchy` bake only.
/// Decode/validate admission; does not rebuild trees/BVH or activate culling.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct VisibilityUnitPacket {
    kind: String,
    first_index: u32,
    index_count: u32,
    bounds_min: [f64; 3],
    bounds_max: [f64; 3],
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct VisibilityHierarchyPacket {
    root: i32,
    node_count: usize,
    leaf_count: usize,
    order: Vec<u32>,
    min_x: Vec<f64>,
    min_y: Vec<f64>,
    min_z: Vec<f64>,
    max_x: Vec<f64>,
    max_y: Vec<f64>,
    max_z: Vec<f64>,
    left: Vec<i32>,
    right: Vec<i32>,
    first: Vec<i32>,
    count: Vec<i32>,
    bake_ms: f64,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct VisibilityCompanionPacket {
    schema_version: u32,
    source: String,
    bounds_mode: String,
    culling_active: bool,
    index_count: u32,
    unit_count: usize,
    max_leaf_units: u32,
    units: Vec<VisibilityUnitPacket>,
    hierarchy: VisibilityHierarchyPacket,
}
#[derive(Debug, Clone)]
pub(crate) struct ForestVisibilityUnit {
    pub kind: String,
    pub first_index: u32,
    pub index_count: u32,
    pub bounds_min: [f32; 3],
    pub bounds_max: [f32; 3],
}
#[derive(Debug, Clone)]
pub(crate) struct ForestVisibilityHierarchy {
    pub root: i32,
    pub node_count: usize,
    pub leaf_count: usize,
    pub order: Vec<u32>,
    pub min_x: Vec<f32>,
    pub min_y: Vec<f32>,
    pub min_z: Vec<f32>,
    pub max_x: Vec<f32>,
    pub max_y: Vec<f32>,
    pub max_z: Vec<f32>,
    pub left: Vec<i32>,
    pub right: Vec<i32>,
    pub first: Vec<i32>,
    pub count: Vec<i32>,
    pub bake_ms: f64,
}
#[derive(Debug, Clone)]
pub(crate) struct ForestVisibilityCompanion {
    pub bounds_mode: String,
    pub index_count: u32,
    pub max_leaf_units: u32,
    pub units: Vec<ForestVisibilityUnit>,
    pub hierarchy: ForestVisibilityHierarchy,
}

/// Packed color index run; matches browser `{firstIndex,indexCount}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ForestDrawRange {
    pub first_index: u32,
    pub index_count: u32,
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ForestHierarchySelectStats {
    pub visited_nodes: u32,
    pub tested_units: u32,
}

#[derive(Debug, Clone)]
pub(crate) struct ForestVisibilitySelection {
    pub ranges: Vec<ForestDrawRange>,
    pub selected_unit_count: usize,
    pub packed_range_count: usize,
    pub fallback: bool,
    pub max_ranges: usize,
    pub hierarchy_stats: Option<ForestHierarchySelectStats>,
}

/// Allocation-light marks+stack for hierarchical select (reuse across views).
#[derive(Debug, Clone)]
pub(crate) struct ForestVisibilityScratch {
    marks: Vec<u8>,
    stack: Vec<i32>,
}

const VISIBILITY_MAX_LOCAL_METERS: f64 = 1e6;
const VISIBILITY_MAX_NODES: usize = 4096;
const VISIBILITY_MAX_UNITS: usize = 2049;
pub(crate) const FOREST_VISIBLE_MAX_RANGES: usize = 256;
const VISIBILITY_F32_MAX: f32 = 3.402_823_5e38;

/// Explicit QA-only native Pro forest color hierarchy ranges. Default off.
/// Enable with `AIR_FOREST_HIERARCHY_RANGES_QA=1` only; never host-default.
pub(crate) fn forest_hierarchy_ranges_qa_enabled() -> bool {
    forest_hierarchy_ranges_qa_enabled_from(
        std::env::var("AIR_FOREST_HIERARCHY_RANGES_QA")
            .ok()
            .as_deref(),
    )
}

pub(crate) fn forest_hierarchy_ranges_qa_enabled_from(raw: Option<&str>) -> bool {
    raw == Some("1")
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

impl ForestVisibilityCompanion {
    /// Build-baked shared JS hierarchy companion (OUT_DIR). Not host-default.
    pub fn shared() -> Result<Self, String> {
        Self::parse(include_str!(concat!(
            env!("OUT_DIR"),
            "/forest-visibility-companion.json"
        )))
    }

    /// Admit a JS-baked visibility companion. Never builds a scene tree or BVH.
    /// `culling_active` must remain false until color/shadow evidence exists.
    pub fn parse(source: &str) -> Result<Self, String> {
        require(source.len() <= 4 * 1024 * 1024, "Forest visibility companion budget")?;
        let p: VisibilityCompanionPacket =
            serde_json::from_str(source).map_err(|e| e.to_string())?;
        require(
            p.schema_version == 1
                && p.source == "engine/render/forest-visible-ranges.mjs"
                && (p.bounds_mode == "authored" || p.bounds_mode == "conservative")
                && !p.culling_active
                && p.unit_count >= 1
                && p.unit_count <= VISIBILITY_MAX_UNITS
                && p.units.len() == p.unit_count
                && p.max_leaf_units >= 1
                && p.max_leaf_units <= 64
                && p.index_count > 0
                && p.index_count % 3 == 0
                && (p.index_count as usize) <= 600_000,
            "Forest visibility companion schema",
        )?;
        let h = &p.hierarchy;
        require(
            h.node_count >= 1
                && h.node_count <= VISIBILITY_MAX_NODES
                && h.leaf_count >= 1
                && h.leaf_count <= h.node_count
                && h.root >= 0
                && (h.root as usize) < h.node_count
                && h.order.len() == p.unit_count
                && h.min_x.len() == h.node_count
                && h.min_y.len() == h.node_count
                && h.min_z.len() == h.node_count
                && h.max_x.len() == h.node_count
                && h.max_y.len() == h.node_count
                && h.max_z.len() == h.node_count
                && h.left.len() == h.node_count
                && h.right.len() == h.node_count
                && h.first.len() == h.node_count
                && h.count.len() == h.node_count
                && h.bake_ms.is_finite()
                && h.bake_ms >= 0.,
            "Forest visibility hierarchy shape",
        )?;

        let mut covered: u32 = 0;
        let mut units = Vec::with_capacity(p.unit_count);
        for (i, u) in p.units.iter().enumerate() {
            require(
                (u.kind == "tree" || u.kind == "grass")
                    && u.first_index == covered
                    && u.first_index % 3 == 0
                    && u.index_count > 0
                    && u.index_count % 3 == 0
                    && u.first_index.checked_add(u.index_count).is_some()
                    && u.first_index + u.index_count <= p.index_count
                    && finite(u.bounds_min, VISIBILITY_MAX_LOCAL_METERS)
                    && finite(u.bounds_max, VISIBILITY_MAX_LOCAL_METERS)
                    && (0..3).all(|k| u.bounds_min[k] <= u.bounds_max[k])
                    && (u.kind != "grass" || i + 1 == p.unit_count),
                "Forest visibility unit order/bounds",
            )?;
            covered = u.first_index + u.index_count;
            units.push(ForestVisibilityUnit {
                kind: u.kind.clone(),
                first_index: u.first_index,
                index_count: u.index_count,
                bounds_min: u.bounds_min.map(|v| v as f32),
                bounds_max: u.bounds_max.map(|v| v as f32),
            });
        }
        require(covered == p.index_count, "Forest visibility index coverage")?;

        let mut seen = vec![false; p.unit_count];
        for &id in &h.order {
            require(
                (id as usize) < p.unit_count && !seen[id as usize],
                "Forest visibility hierarchy order",
            )?;
            seen[id as usize] = true;
        }
        require(seen.iter().all(|&v| v), "Forest visibility hierarchy order")?;

        let mut leaf_count = 0usize;
        for i in 0..h.node_count {
            let min = [h.min_x[i], h.min_y[i], h.min_z[i]];
            let max = [h.max_x[i], h.max_y[i], h.max_z[i]];
            require(
                finite(min, VISIBILITY_MAX_LOCAL_METERS)
                    && finite(max, VISIBILITY_MAX_LOCAL_METERS)
                    && (0..3).all(|k| min[k] <= max[k]),
                "Forest visibility node bounds",
            )?;
            let left = h.left[i];
            let right = h.right[i];
            let first = h.first[i];
            let count = h.count[i];
            require(
                first >= 0
                    && count > 0
                    && (first as usize) < p.unit_count
                    && (count as usize) <= p.unit_count
                    && (first as usize) + (count as usize) <= p.unit_count,
                "Forest visibility node span",
            )?;
            if left < 0 {
                require(right < 0, "Forest visibility leaf children")?;
                leaf_count += 1;
            } else {
                require(
                    right >= 0
                        && (left as usize) < h.node_count
                        && (right as usize) < h.node_count
                        && left as usize != i
                        && right as usize != i,
                    "Forest visibility inner children",
                )?;
            }
        }
        require(leaf_count == h.leaf_count, "Forest visibility leaf count")?;

        // Parent bounds must be conservative unions of immediate children / units.
        for i in 0..h.node_count {
            let left = h.left[i];
            let (exp_min, exp_max) = if left < 0 {
                let begin = h.first[i] as usize;
                let end = begin + h.count[i] as usize;
                let mut mn = [f64::INFINITY; 3];
                let mut mx = [f64::NEG_INFINITY; 3];
                for ord in begin..end {
                    let unit = &units[h.order[ord] as usize];
                    for k in 0..3 {
                        mn[k] = mn[k].min(unit.bounds_min[k] as f64);
                        mx[k] = mx[k].max(unit.bounds_max[k] as f64);
                    }
                }
                (mn, mx)
            } else {
                let l = left as usize;
                let r = h.right[i] as usize;
                (
                    [
                        h.min_x[l].min(h.min_x[r]),
                        h.min_y[l].min(h.min_y[r]),
                        h.min_z[l].min(h.min_z[r]),
                    ],
                    [
                        h.max_x[l].max(h.max_x[r]),
                        h.max_y[l].max(h.max_y[r]),
                        h.max_z[l].max(h.max_z[r]),
                    ],
                )
            };
            let got_min = [h.min_x[i], h.min_y[i], h.min_z[i]];
            let got_max = [h.max_x[i], h.max_y[i], h.max_z[i]];
            require(
                (0..3).all(|k| {
                    (got_min[k] - exp_min[k]).abs() < 1e-4
                        && (got_max[k] - exp_max[k]).abs() < 1e-4
                }),
                "Forest visibility conservative parent unions",
            )?;
        }

        Ok(Self {
            bounds_mode: p.bounds_mode,
            index_count: p.index_count,
            max_leaf_units: p.max_leaf_units,
            units,
            hierarchy: ForestVisibilityHierarchy {
                root: h.root,
                node_count: h.node_count,
                leaf_count: h.leaf_count,
                order: h.order.clone(),
                min_x: h.min_x.iter().map(|v| *v as f32).collect(),
                min_y: h.min_y.iter().map(|v| *v as f32).collect(),
                min_z: h.min_z.iter().map(|v| *v as f32).collect(),
                max_x: h.max_x.iter().map(|v| *v as f32).collect(),
                max_y: h.max_y.iter().map(|v| *v as f32).collect(),
                max_z: h.max_z.iter().map(|v| *v as f32).collect(),
                left: h.left.clone(),
                right: h.right.clone(),
                first: h.first.clone(),
                count: h.count.clone(),
                bake_ms: h.bake_ms,
            },
        })
    }

    /// Flat frustum oracle over baked unit AABBs. Runtime query only; no BVH rebuild.
    pub fn select_flat(
        &self,
        view_projection: &[f32; 16],
        model: &[f32; 16],
        max_ranges: usize,
    ) -> Result<ForestVisibilitySelection, String> {
        require_select_inputs(view_projection, model, max_ranges)?;
        let mut selected = Vec::new();
        for unit in &self.units {
            if bounds_visible(unit.bounds_min, unit.bounds_max, view_projection, model) {
                selected.push(ForestDrawRange {
                    first_index: unit.first_index,
                    index_count: unit.index_count,
                });
            }
        }
        Ok(finalize_selection(selected, max_ranges, None))
    }

    pub fn create_scratch(&self) -> ForestVisibilityScratch {
        ForestVisibilityScratch {
            marks: vec![0; self.units.len()],
            stack: vec![0; self.hierarchy.node_count.max(64)],
        }
    }

    /// Hierarchical select over the JS-baked SoA. Parent culls never drop a flat-visible unit.
    pub fn select_hierarchical(
        &self,
        view_projection: &[f32; 16],
        model: &[f32; 16],
        max_ranges: usize,
        scratch: Option<&mut ForestVisibilityScratch>,
    ) -> Result<ForestVisibilitySelection, String> {
        require_select_inputs(view_projection, model, max_ranges)?;
        let h = &self.hierarchy;
        require(
            h.root >= 0 && (h.root as usize) < h.node_count && h.order.len() == self.units.len(),
            "Forest visibility hierarchy root",
        )?;
        match scratch {
            Some(work) => {
                require(
                    work.marks.len() == self.units.len() && work.stack.len() >= h.node_count,
                    "Forest visibility scratch shape",
                )?;
                self.select_hierarchical_with_scratch(view_projection, model, max_ranges, work)
            }
            None => {
                let mut owned = self.create_scratch();
                self.select_hierarchical_with_scratch(
                    view_projection,
                    model,
                    max_ranges,
                    &mut owned,
                )
            }
        }
    }

    fn select_hierarchical_with_scratch(
        &self,
        view_projection: &[f32; 16],
        model: &[f32; 16],
        max_ranges: usize,
        work: &mut ForestVisibilityScratch,
    ) -> Result<ForestVisibilitySelection, String> {
        let h = &self.hierarchy;
        work.marks.fill(0);
        let mut top = 0usize;
        work.stack[top] = h.root;
        top += 1;
        let mut visited_nodes = 0u32;
        let mut tested_units = 0u32;
        while top > 0 {
            top -= 1;
            let node = work.stack[top] as usize;
            visited_nodes += 1;
            let min = [h.min_x[node], h.min_y[node], h.min_z[node]];
            let max = [h.max_x[node], h.max_y[node], h.max_z[node]];
            if !bounds_visible(min, max, view_projection, model) {
                continue;
            }
            let child_l = h.left[node];
            if child_l < 0 {
                let begin = h.first[node] as usize;
                let end = begin + h.count[node] as usize;
                for ord in begin..end {
                    let unit_index = h.order[ord] as usize;
                    let unit = &self.units[unit_index];
                    tested_units += 1;
                    if bounds_visible(unit.bounds_min, unit.bounds_max, view_projection, model) {
                        work.marks[unit_index] = 1;
                    }
                }
            } else {
                work.stack[top] = h.right[node];
                top += 1;
                work.stack[top] = child_l;
                top += 1;
            }
        }
        let mut selected = Vec::new();
        for (i, unit) in self.units.iter().enumerate() {
            if work.marks[i] != 0 {
                selected.push(ForestDrawRange {
                    first_index: unit.first_index,
                    index_count: unit.index_count,
                });
            }
        }
        Ok(finalize_selection(
            selected,
            max_ranges,
            Some(ForestHierarchySelectStats {
                visited_nodes,
                tested_units,
            }),
        ))
    }

    /// Full mesh index span (shadow / default color helper). Never a cull list.
    pub fn full_index_range(&self) -> ForestDrawRange {
        ForestDrawRange {
            first_index: 0,
            index_count: self.index_count,
        }
    }
}

fn require_select_inputs(
    view_projection: &[f32; 16],
    model: &[f32; 16],
    max_ranges: usize,
) -> Result<(), String> {
    require(
        view_projection.iter().all(|v| v.is_finite()) && model.iter().all(|v| v.is_finite()),
        "Finite F32 viewProjection/model required",
    )?;
    require(
        max_ranges >= 1 && max_ranges <= FOREST_VISIBLE_MAX_RANGES,
        "Explicit maxRanges 1..256 required",
    )
}

fn pack_ranges(selected: &[ForestDrawRange]) -> Vec<ForestDrawRange> {
    let mut ranges: Vec<ForestDrawRange> = Vec::new();
    for unit in selected {
        if let Some(previous) = ranges.last_mut() {
            if previous.first_index + previous.index_count == unit.first_index {
                previous.index_count += unit.index_count;
                continue;
            }
        }
        ranges.push(*unit);
    }
    ranges
}

fn finalize_selection(
    selected: Vec<ForestDrawRange>,
    max_ranges: usize,
    hierarchy_stats: Option<ForestHierarchySelectStats>,
) -> ForestVisibilitySelection {
    let packed = pack_ranges(&selected);
    if packed.len() <= max_ranges {
        return ForestVisibilitySelection {
            selected_unit_count: selected.len(),
            packed_range_count: packed.len(),
            ranges: packed,
            fallback: false,
            max_ranges,
            hierarchy_stats,
        };
    }
    let ranges = if selected.is_empty() {
        Vec::new()
    } else {
        let first = selected[0].first_index;
        let last = selected[selected.len() - 1];
        vec![ForestDrawRange {
            first_index: first,
            index_count: last.first_index + last.index_count - first,
        }]
    };
    ForestVisibilitySelection {
        selected_unit_count: selected.len(),
        packed_range_count: packed.len(),
        ranges,
        fallback: true,
        max_ranges,
        hierarchy_stats,
    }
}

/// True when hierarchical ranges cover every flat-selected unit (exact or conservative).
pub(crate) fn forest_visible_ranges_cover(
    flat: &ForestVisibilitySelection,
    hierarchical: &ForestVisibilitySelection,
) -> bool {
    if hierarchical.selected_unit_count < flat.selected_unit_count {
        return false;
    }
    if flat.ranges.len() == hierarchical.ranges.len()
        && flat
            .ranges
            .iter()
            .zip(&hierarchical.ranges)
            .all(|(a, b)| a.first_index == b.first_index && a.index_count == b.index_count)
    {
        return true;
    }
    flat.ranges.iter().all(|need| {
        hierarchical.ranges.iter().any(|have| {
            have.first_index <= need.first_index
                && have.first_index + have.index_count >= need.first_index + need.index_count
        })
    })
}

/// Conservative WebGPU clip AABB test (same inequalities as JS / mesh-clusters).
fn bounds_visible(min: [f32; 3], max: [f32; 3], vp: &[f32; 16], m: &[f32; 16]) -> bool {
    let mut outside = [true; 6];
    let mut uncertain = false;
    for corner in 0..8 {
        let p = [
            if corner & 1 != 0 { max[0] } else { min[0] },
            if corner & 2 != 0 { max[1] } else { min[1] },
            if corner & 4 != 0 { max[2] } else { min[2] },
            1.0f32,
        ];
        let mut world = [0f32; 4];
        let mut scale = [0f32; 4];
        for row in 0..4 {
            let mut w = 0f32;
            let mut s = 0f32;
            for col in 0..4 {
                let term = m[col * 4 + row] * p[col];
                w += term;
                s += term.abs();
            }
            world[row] = w;
            scale[row] = s;
        }
        let mut clip = [0f32; 4];
        let mut magnitude = [0f32; 4];
        for row in 0..4 {
            let mut c = 0f32;
            let mut g = 0f32;
            for col in 0..4 {
                let a = vp[col * 4 + row];
                c += a * world[col];
                g += a.abs() * scale[col];
            }
            clip[row] = c;
            magnitude[row] = g;
        }
        for i in 0..4 {
            let vals = [world[i], scale[i], clip[i], magnitude[i]];
            if vals.iter().any(|v| !v.is_finite() || v.abs() > VISIBILITY_F32_MAX) {
                uncertain = true;
                break;
            }
        }
        if uncertain {
            break;
        }
        let planes = [
            clip[3] + clip[0],
            clip[3] - clip[0],
            clip[3] + clip[1],
            clip[3] - clip[1],
            clip[2],
            clip[3] - clip[2],
        ];
        let sizes = [
            magnitude[3] + magnitude[0],
            magnitude[3] + magnitude[0],
            magnitude[3] + magnitude[1],
            magnitude[3] + magnitude[1],
            magnitude[2],
            magnitude[3] + magnitude[2],
        ];
        for i in 0..6 {
            let slack = 128.0 * 2f32.powi(-23) * sizes[i] + 128.0 * 2f32.powi(-126);
            if !planes[i].is_finite() || !slack.is_finite() || !(planes[i] < -slack) {
                outside[i] = false;
            }
        }
    }
    uncertain || !outside.iter().any(|&v| v)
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

    fn toy_visibility_companion() -> serde_json::Value {
        serde_json::json!({
            "schema_version": 1,
            "source": "engine/render/forest-visible-ranges.mjs",
            "bounds_mode": "authored",
            "culling_active": false,
            "index_count": 18,
            "unit_count": 2,
            "max_leaf_units": 1,
            "units": [
                {
                    "kind": "tree",
                    "first_index": 0,
                    "index_count": 9,
                    "bounds_min": [0.0, 0.0, 0.0],
                    "bounds_max": [1.0, 2.0, 1.0]
                },
                {
                    "kind": "grass",
                    "first_index": 9,
                    "index_count": 9,
                    "bounds_min": [1.0, 0.0, 0.0],
                    "bounds_max": [2.0, 1.0, 1.0]
                }
            ],
            "hierarchy": {
                "root": 0,
                "node_count": 3,
                "leaf_count": 2,
                "order": [0, 1],
                "min_x": [0.0, 0.0, 1.0],
                "min_y": [0.0, 0.0, 0.0],
                "min_z": [0.0, 0.0, 0.0],
                "max_x": [2.0, 1.0, 2.0],
                "max_y": [2.0, 2.0, 1.0],
                "max_z": [1.0, 1.0, 1.0],
                "left": [1, -1, -1],
                "right": [2, -1, -1],
                "first": [0, 0, 1],
                "count": [2, 1, 1],
                "bake_ms": 0.01
            }
        })
    }

    #[test]
    fn hierarchy_ranges_qa_gate_is_default_off_and_requires_explicit_one() {
        assert!(!super::forest_hierarchy_ranges_qa_enabled_from(None));
        assert!(!super::forest_hierarchy_ranges_qa_enabled_from(Some("")));
        assert!(!super::forest_hierarchy_ranges_qa_enabled_from(Some("0")));
        assert!(!super::forest_hierarchy_ranges_qa_enabled_from(Some("true")));
        assert!(super::forest_hierarchy_ranges_qa_enabled_from(Some("1")));
    }

    #[test]
    fn visibility_companion_admits_exact_coverage_and_rejects_culling_or_gaps() {
        let ok = ForestVisibilityCompanion::parse(&toy_visibility_companion().to_string()).unwrap();
        assert_eq!(ok.units.len(), 2);
        assert_eq!(ok.index_count, 18);
        assert_eq!(ok.hierarchy.order, vec![0, 1]);
        assert!(!ok.bounds_mode.is_empty());
        // Shared build bake is available for QA Pro-frame admission; unused unless gated.
        let shared = ForestVisibilityCompanion::shared().unwrap();
        assert!(shared.index_count > 0 && shared.index_count % 3 == 0);
        assert!(!shared.units.is_empty());
        assert_eq!(shared.full_index_range().index_count, shared.index_count);
        // Shared forest authoring packet must stay free of companion fields.
        assert!(ForestAsset::parse(
            &changed(|p| p["visibility_companion"] = true.into()),
            MESH
        )
        .is_err());
        let mut active = toy_visibility_companion();
        active["culling_active"] = true.into();
        assert!(ForestVisibilityCompanion::parse(&active.to_string()).is_err());
        let mut gap = toy_visibility_companion();
        gap["units"][1]["first_index"] = 12.into();
        assert!(ForestVisibilityCompanion::parse(&gap.to_string()).is_err());
        let mut inverted = toy_visibility_companion();
        inverted["units"][0]["bounds_min"][0] = 5.into();
        inverted["units"][0]["bounds_max"][0] = 1.into();
        assert!(ForestVisibilityCompanion::parse(&inverted.to_string()).is_err());
        let mut oversized = toy_visibility_companion();
        oversized["units"][0]["bounds_max"][0] = 1e7.into();
        assert!(ForestVisibilityCompanion::parse(&oversized.to_string()).is_err());
        let mut loose = toy_visibility_companion();
        loose["hierarchy"]["max_x"][0] = 1.5.into();
        assert_eq!(
            ForestVisibilityCompanion::parse(&loose.to_string()).unwrap_err(),
            "Forest visibility conservative parent unions"
        );
    }

    fn identity16() -> [f32; 16] {
        let mut m = [0f32; 16];
        m[0] = 1.;
        m[5] = 1.;
        m[10] = 1.;
        m[15] = 1.;
        m
    }

    /// Orthographic-ish clip that keeps x in [-1,1] around the origin (toy units).
    fn looking_at_origin_vp() -> [f32; 16] {
        let mut vp = identity16();
        // Map world z+ forward into clip with near plane; keep both toy boxes visible.
        vp[10] = 0.1;
        vp[14] = 0.5;
        vp
    }

    #[test]
    fn visibility_runtime_query_matches_flat_oracle_and_overflow_fallback() {
        let companion =
            ForestVisibilityCompanion::parse(&toy_visibility_companion().to_string()).unwrap();
        let model = identity16();
        let vp = looking_at_origin_vp();
        let flat = companion.select_flat(&vp, &model, 256).unwrap();
        let mut scratch = companion.create_scratch();
        let hier = companion
            .select_hierarchical(&vp, &model, 256, Some(&mut scratch))
            .unwrap();
        assert_eq!(flat.ranges, hier.ranges);
        assert!(forest_visible_ranges_cover(&flat, &hier));
        assert_eq!(flat.fallback, false);
        assert!(hier.hierarchy_stats.unwrap().visited_nodes >= 1);
        assert_eq!(companion.full_index_range().index_count, 18);

        // Far translation culls both units; empty ranges are valid QA skip signal.
        let mut far = identity16();
        far[12] = 1e5;
        let empty = companion.select_flat(&vp, &far, 256).unwrap();
        let empty_h = companion.select_hierarchical(&vp, &far, 256, None).unwrap();
        assert!(empty.ranges.is_empty() && empty_h.ranges.is_empty());
        assert!(forest_visible_ranges_cover(&empty, &empty_h));

        // Three units with a culled middle → two packed ranges; maxRanges=1 falls back.
        // order=[0,2,1]: left cluster units 0+2, right leaf unit 1.
        let mut gapped = toy_visibility_companion();
        gapped["index_count"] = 27.into();
        gapped["unit_count"] = 3.into();
        gapped["units"] = serde_json::json!([
            {"kind":"tree","first_index":0,"index_count":9,"bounds_min":[0.0,0.0,0.0],"bounds_max":[1.0,2.0,1.0]},
            {"kind":"tree","first_index":9,"index_count":9,"bounds_min":[50.0,0.0,0.0],"bounds_max":[51.0,1.0,1.0]},
            {"kind":"grass","first_index":18,"index_count":9,"bounds_min":[1.0,0.0,0.0],"bounds_max":[2.0,1.0,1.0]}
        ]);
        gapped["hierarchy"] = serde_json::json!({
            "root":0,"node_count":5,"leaf_count":3,"order":[0,2,1],
            "min_x":[0.0, 0.0, 50.0, 0.0, 1.0],
            "min_y":[0.0, 0.0, 0.0, 0.0, 0.0],
            "min_z":[0.0, 0.0, 0.0, 0.0, 0.0],
            "max_x":[51.0, 2.0, 51.0, 1.0, 2.0],
            "max_y":[2.0, 2.0, 1.0, 2.0, 1.0],
            "max_z":[1.0, 1.0, 1.0, 1.0, 1.0],
            "left":[1, 3, -1, -1, -1],
            "right":[2, 4, -1, -1, -1],
            "first":[0, 0, 2, 0, 1],
            "count":[3, 2, 1, 1, 1],
            "bake_ms":0.01
        });
        let gapped = ForestVisibilityCompanion::parse(&gapped.to_string()).unwrap();
        let packed = gapped.select_flat(&vp, &model, 256).unwrap();
        assert_eq!(
            packed.ranges,
            vec![
                ForestDrawRange { first_index: 0, index_count: 9 },
                ForestDrawRange { first_index: 18, index_count: 9 },
            ]
        );
        let overflow = gapped.select_flat(&vp, &model, 1).unwrap();
        assert!(overflow.fallback);
        assert_eq!(overflow.ranges, vec![ForestDrawRange { first_index: 0, index_count: 27 }]);
        let overflow_h = gapped.select_hierarchical(&vp, &model, 1, None).unwrap();
        assert!(forest_visible_ranges_cover(&overflow, &overflow_h));
        assert_eq!(overflow_h.ranges, overflow.ranges);
    }
}
