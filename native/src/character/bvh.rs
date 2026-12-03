//! Stackless, refittable full-mesh shadow BVH. All positions are render-relative.
//! Node = lo.xyz, escape index, hi.xyz, triangle index (-1 for internal).
//! Triangles follow nodes, with the existing 16-float position/UV ABI.
pub struct Bvh {
    nodes: Vec<Node>,
    indices: Vec<u32>,
    pub data: Vec<f32>,
}
struct Node {
    escape: usize,
    triangle: Option<usize>,
}

impl Bvh {
    pub fn new(positions: &[f32], indices: &[u32]) -> Self {
        assert!(!indices.is_empty() && indices.len() % 3 == 0);
        let centroids: Vec<[f32; 3]> = indices
            .chunks_exact(3)
            .map(|tri| {
                std::array::from_fn(|k| {
                    tri.iter()
                        .map(|i| positions[*i as usize * 3 + k])
                        .sum::<f32>()
                        / 3.0
                })
            })
            .collect();
        let mut order: Vec<usize> = (0..centroids.len()).collect();
        let mut nodes = Vec::with_capacity(order.len() * 2 - 1);
        fn build(nodes: &mut Vec<Node>, order: &mut [usize], centers: &[[f32; 3]]) {
            let index = nodes.len();
            nodes.push(Node {
                escape: 0,
                triangle: None,
            });
            if order.len() == 1 {
                nodes[index].triangle = Some(order[0]);
            } else {
                let extent: [f32; 3] = std::array::from_fn(|k| {
                    let lo = order
                        .iter()
                        .map(|i| centers[*i][k])
                        .fold(f32::INFINITY, f32::min);
                    let hi = order
                        .iter()
                        .map(|i| centers[*i][k])
                        .fold(f32::NEG_INFINITY, f32::max);
                    hi - lo
                });
                let axis = (0..3)
                    .max_by(|a, b| extent[*a].total_cmp(&extent[*b]))
                    .unwrap();
                let mid = order.len() / 2;
                order.select_nth_unstable_by(mid, |a, b| {
                    centers[*a][axis].total_cmp(&centers[*b][axis])
                });
                let (left, right) = order.split_at_mut(mid);
                build(nodes, left, centers);
                build(nodes, right, centers);
            }
            nodes[index].escape = nodes.len();
        }
        build(&mut nodes, &mut order, &centroids);
        assert!(
            nodes.len() < 1 << 24,
            "BVH integer encoding exceeds f32 precision"
        );
        let data = vec![0.0; nodes.len() * 8 + centroids.len() * 16];
        Self {
            nodes,
            indices: indices.to_vec(),
            data,
        }
    }
    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }
    pub fn triangle_offset(&self) -> usize {
        self.nodes.len() * 8
    }

    pub fn refit(&mut self, positions: &[[f32; 3]], uvs: &[f32], model: &[f32]) {
        let base = self.triangle_offset();
        for (i, tri) in self.indices.chunks_exact(3).enumerate() {
            for (slot, index) in tri.iter().enumerate() {
                let p = positions[*index as usize];
                for k in 0..3 {
                    self.data[base + i * 16 + slot * 3 + k] =
                        model[12 + k] + model[k] * p[0] + model[4 + k] * p[1] + model[8 + k] * p[2];
                }
                self.data[base + i * 16 + 9 + slot * 2..base + i * 16 + 11 + slot * 2]
                    .copy_from_slice(&uvs[*index as usize * 2..*index as usize * 2 + 2]);
            }
        }
        for i in (0..self.nodes.len()).rev() {
            let node = &self.nodes[i];
            self.data[i * 8 + 3] = node.escape as f32;
            self.data[i * 8 + 7] = node.triangle.map_or(-1.0, |t| t as f32);
            for k in 0..3 {
                let (lo, hi) = if let Some(t) = node.triangle {
                    let values = [
                        self.data[base + t * 16 + k],
                        self.data[base + t * 16 + 3 + k],
                        self.data[base + t * 16 + 6 + k],
                    ];
                    (
                        values.into_iter().fold(f32::INFINITY, f32::min) - 0.0001,
                        values.into_iter().fold(f32::NEG_INFINITY, f32::max) + 0.0001,
                    )
                } else {
                    let left = i + 1;
                    let right = self.nodes[left].escape;
                    (
                        self.data[left * 8 + k].min(self.data[right * 8 + k]),
                        self.data[left * 8 + 4 + k].max(self.data[right * 8 + 4 + k]),
                    )
                };
                self.data[i * 8 + k] = lo;
                self.data[i * 8 + 4 + k] = hi;
            }
        }
    }

    fn nodes(&self) -> &[Node] {
        &self.nodes
    }
}

#[path = "../indexed_shadow_bvh_abi.rs"]
mod indexed_shadow_bvh_abi;

pub use indexed_shadow_bvh_abi::INDEXED_SHADOW_BVH_TAG;
pub(crate) use indexed_shadow_bvh_abi::{
    decode_indexed_shadow_bvh_tri_count, encode_indexed_shadow_bvh_tri_count,
};

const INDEXED_BOUNDS_PAD: f32 = 1e-4;

pub fn indexed_dynamic_word_count(node_count: usize, vertex_count: usize) -> usize {
    node_count * 6 + vertex_count * 3
}

#[derive(Clone)]
pub(crate) struct IndexedStatic {
    escapes: Vec<u32>,
    leaf_tri: Vec<i32>,
    indices: Vec<u32>,
    internal_off: Vec<usize>,
    right_off: Vec<usize>,
    triangle_leaf_off: Vec<usize>,
}

#[derive(Clone)]
pub(crate) struct IndexedDynamic {
    render_rel: Vec<f32>,
    node_aabb: Vec<f32>,
    uvs: Vec<f32>,
}

/// Resident indexed shadow BVH state: static topology plus per-frame dynamic AABBs and render-relative vertices.
#[derive(Clone)]
pub struct IndexedShadowBvhCpuOwner {
    pub(crate) node_count: usize,
    pub(crate) tri_count: usize,
    pub(crate) statics: IndexedStatic,
    pub(crate) dynamics: IndexedDynamic,
}

impl IndexedShadowBvhCpuOwner {
    pub fn from_bvh(bvh: &Bvh) -> Self {
        build_indexed_from_bvh(bvh)
    }

    pub fn node_count(&self) -> usize {
        self.node_count
    }

    pub fn tri_count(&self) -> usize {
        self.tri_count
    }

    pub fn vertex_count(&self) -> usize {
        self.dynamics.render_rel.len() / 3
    }

    pub fn refit(&mut self, positions: &[[f32; 3]], uvs: &[f32], model: &[f32]) {
        self.refit_dynamic(positions, model);
        self.dynamics.uvs.resize(uvs.len(), 0.0);
        self.dynamics.uvs.copy_from_slice(uvs);
    }

    pub fn refit_dynamic(&mut self, positions: &[[f32; 3]], model: &[f32]) {
        refit_indexed_dynamic(self, positions, model);
    }

    pub fn fill_dynamic_contiguous(&self, out: &mut [f32]) -> Result<(), &'static str> {
        fill_indexed_dynamic_contiguous(self, out)
    }

    pub fn dynamic_word_count_for(&self, vertex_count: usize) -> usize {
        indexed_dynamic_word_count(self.node_count, vertex_count)
    }

    /// One-buffer `characterTris` pack (header + dynamic + static topology) for seed or QA upload.
    pub fn pack_character_tris_shared(&self) -> Vec<f32> {
        pack_indexed_shared(self)
    }

    /// Topology tail (`escape`…`indices`) after a shared pack; matches resident GPU suffix upload.
    pub fn topology_suffix_from_shared_pack(&self) -> Vec<f32> {
        let packet = self.pack_character_tris_shared();
        let escape_base = packet[6] as usize;
        packet[escape_base..].to_vec()
    }

    #[cfg(test)]
    pub(crate) fn legacy_packet_oracle(&self) -> Vec<f32> {
        legacy_oracle(self)
    }
}

fn build_indexed_from_bvh(bvh: &Bvh) -> IndexedShadowBvhCpuOwner {
    let node_count = bvh.node_count();
    let tri_count = bvh.indices.len() / 3;
    let mut escapes = Vec::with_capacity(node_count);
    let mut leaf_tri = Vec::with_capacity(node_count);
    let mut internal_off = Vec::new();
    let mut right_off = vec![0; node_count];
    let mut triangle_leaf_off = vec![0; tri_count];
    for (i, node) in bvh.nodes().iter().enumerate() {
        escapes.push(node.escape as u32);
        let tri = node.triangle.map(|t| t as i32).unwrap_or(-1);
        leaf_tri.push(tri);
        let slot = i * 8;
        if tri >= 0 {
            triangle_leaf_off[tri as usize] = slot;
        } else {
            internal_off.push(slot);
            let left = i + 1;
            right_off[i] = bvh.nodes()[left].escape;
        }
    }
    IndexedShadowBvhCpuOwner {
        node_count,
        tri_count,
        statics: IndexedStatic {
            escapes,
            leaf_tri,
            indices: bvh.indices.clone(),
            internal_off,
            right_off,
            triangle_leaf_off,
        },
        dynamics: IndexedDynamic {
            render_rel: Vec::new(),
            node_aabb: vec![0.0; node_count * 6],
            uvs: Vec::new(),
        },
    }
}

pub(crate) fn transform_vertices_render_relative(
    positions: &[[f32; 3]],
    model: &[f32],
    out: &mut [f32],
) {
    debug_assert_eq!(out.len(), positions.len() * 3);
    let (m0, m1, m2) = (model[0], model[1], model[2]);
    let (m4, m5, m6) = (model[4], model[5], model[6]);
    let (m8, m9, m10) = (model[8], model[9], model[10]);
    let (m12, m13, m14) = (model[12], model[13], model[14]);
    for (i, p) in positions.iter().enumerate() {
        let o = i * 3;
        out[o] = m12 + m0 * p[0] + m4 * p[1] + m8 * p[2];
        out[o + 1] = m13 + m1 * p[0] + m5 * p[1] + m9 * p[2];
        out[o + 2] = m14 + m2 * p[0] + m6 * p[1] + m10 * p[2];
    }
}

fn refit_indexed_dynamic(
    owner: &mut IndexedShadowBvhCpuOwner,
    positions: &[[f32; 3]],
    model: &[f32],
) {
    let vert = positions.len();
    owner.dynamics.render_rel.resize(vert * 3, 0.0);
    transform_vertices_render_relative(positions, model, &mut owner.dynamics.render_rel);

    let t = owner.tri_count;
    let s = &owner.statics;
    let rel = &owner.dynamics.render_rel;
    let aabb = &mut owner.dynamics.node_aabb;

    for tri in 0..t {
        let i0 = s.indices[tri * 3] as usize;
        let i1 = s.indices[tri * 3 + 1] as usize;
        let i2 = s.indices[tri * 3 + 2] as usize;
        let (x0, y0, z0) = (rel[i0 * 3], rel[i0 * 3 + 1], rel[i0 * 3 + 2]);
        let (x1, y1, z1) = (rel[i1 * 3], rel[i1 * 3 + 1], rel[i1 * 3 + 2]);
        let (x2, y2, z2) = (rel[i2 * 3], rel[i2 * 3 + 1], rel[i2 * 3 + 2]);
        let minx = x0.min(x1).min(x2);
        let maxx = x0.max(x1).max(x2);
        let miny = y0.min(y1).min(y2);
        let maxy = y0.max(y1).max(y2);
        let minz = z0.min(z1).min(z2);
        let maxz = z0.max(z1).max(z2);
        let node = s.triangle_leaf_off[tri] / 8;
        let o = node * 6;
        aabb[o] = minx - INDEXED_BOUNDS_PAD;
        aabb[o + 1] = miny - INDEXED_BOUNDS_PAD;
        aabb[o + 2] = minz - INDEXED_BOUNDS_PAD;
        aabb[o + 3] = maxx + INDEXED_BOUNDS_PAD;
        aabb[o + 4] = maxy + INDEXED_BOUNDS_PAD;
        aabb[o + 5] = maxz + INDEXED_BOUNDS_PAD;
    }

    for &b in s.internal_off.iter().rev() {
        let node = b / 8;
        let left = (node + 1) * 6;
        let right = s.right_off[node] * 6;
        let lo = node * 6;
        aabb[lo] = aabb[left].min(aabb[right]);
        aabb[lo + 1] = aabb[left + 1].min(aabb[right + 1]);
        aabb[lo + 2] = aabb[left + 2].min(aabb[right + 2]);
        aabb[lo + 3] = aabb[left + 3].max(aabb[right + 3]);
        aabb[lo + 4] = aabb[left + 4].max(aabb[right + 4]);
        aabb[lo + 5] = aabb[left + 5].max(aabb[right + 5]);
    }
}

fn fill_indexed_dynamic_contiguous(
    owner: &IndexedShadowBvhCpuOwner,
    out: &mut [f32],
) -> Result<(), &'static str> {
    let words = indexed_dynamic_word_count(owner.node_count, owner.dynamics.render_rel.len() / 3);
    if out.len() != words {
        return Err("indexed dynamic contiguous length mismatch");
    }
    let aabb_words = owner.node_count * 6;
    if owner.dynamics.node_aabb.len() != aabb_words {
        return Err("indexed node_aabb length mismatch");
    }
    out[..aabb_words].copy_from_slice(&owner.dynamics.node_aabb);
    out[aabb_words..].copy_from_slice(&owner.dynamics.render_rel);
    Ok(())
}

fn legacy_oracle(owner: &IndexedShadowBvhCpuOwner) -> Vec<f32> {
    let n = owner.node_count;
    let t = owner.tri_count;
    let mut data = vec![0.0; n * 8 + t * 16];
    let s = &owner.statics;
    let d = &owner.dynamics;
    for i in 0..n {
        let base = i * 8;
        let a = i * 6;
        data[base] = d.node_aabb[a];
        data[base + 1] = d.node_aabb[a + 1];
        data[base + 2] = d.node_aabb[a + 2];
        data[base + 3] = s.escapes[i] as f32;
        data[base + 4] = d.node_aabb[a + 3];
        data[base + 5] = d.node_aabb[a + 4];
        data[base + 6] = d.node_aabb[a + 5];
        data[base + 7] = s.leaf_tri[i] as f32;
    }
    let tri_base = n * 8;
    for tri in 0..t {
        let o = tri_base + tri * 16;
        let i0 = s.indices[tri * 3] as usize;
        let i1 = s.indices[tri * 3 + 1] as usize;
        let i2 = s.indices[tri * 3 + 2] as usize;
        let u0 = i0 * 2;
        let u1 = i1 * 2;
        let u2 = i2 * 2;
        data[o..o + 3].copy_from_slice(&d.render_rel[i0 * 3..i0 * 3 + 3]);
        data[o + 3..o + 6].copy_from_slice(&d.render_rel[i1 * 3..i1 * 3 + 3]);
        data[o + 6..o + 9].copy_from_slice(&d.render_rel[i2 * 3..i2 * 3 + 3]);
        data[o + 9] = d.uvs[u0];
        data[o + 10] = d.uvs[u0 + 1];
        data[o + 11] = d.uvs[u1];
        data[o + 12] = d.uvs[u1 + 1];
        data[o + 13] = d.uvs[u2];
        data[o + 14] = d.uvs[u2 + 1];
    }
    data
}

fn pack_indexed_shared(owner: &IndexedShadowBvhCpuOwner) -> Vec<f32> {
    let n = owner.node_count;
    let v = owner.dynamics.render_rel.len() / 3;
    let t = owner.tri_count;
    assert_eq!(owner.dynamics.node_aabb.len(), n * 6);
    assert_eq!(owner.statics.escapes.len(), n);
    assert_eq!(owner.statics.leaf_tri.len(), n);
    assert_eq!(owner.statics.indices.len(), t * 3);
    let header_words = 9_usize;
    let aabb_base = header_words;
    let render_base = aabb_base + n * 6;
    let escape_base = render_base + v * 3;
    let leaf_base = escape_base + n;
    let indices_base = leaf_base + n;
    let mut data = vec![0.0_f32; indices_base + t * 3];
    data[0] = INDEXED_SHADOW_BVH_TAG;
    data[1] = n as f32;
    data[2] = v as f32;
    data[3] = encode_indexed_shadow_bvh_tri_count(t);
    data[4] = aabb_base as f32;
    data[5] = render_base as f32;
    data[6] = escape_base as f32;
    data[7] = leaf_base as f32;
    data[8] = indices_base as f32;
    data[aabb_base..render_base].copy_from_slice(&owner.dynamics.node_aabb);
    data[render_base..escape_base].copy_from_slice(&owner.dynamics.render_rel);
    for (i, &e) in owner.statics.escapes.iter().enumerate() {
        data[escape_base + i] = e as f32;
    }
    for (i, &tri) in owner.statics.leaf_tri.iter().enumerate() {
        data[leaf_base + i] = tri as f32;
    }
    for (i, &idx) in owner.statics.indices.iter().enumerate() {
        data[indices_base + i] = f32::from_bits(idx);
    }
    data
}

/// Test-only indexed payload: static topology + dynamic 6-float/node AABBs and
/// per-vertex render-relative transforms. No production ABI change.
#[cfg(test)]
mod indexed_bvh_cpu_oracle {
    use super::{transform_vertices_render_relative, Bvh, IndexedShadowBvhCpuOwner};
    pub(crate) use super::{indexed_dynamic_word_count, INDEXED_SHADOW_BVH_TAG};
    use crate::character::{frame, Character};
    use crate::character::pose::{ClipSample, Pose};
    use crate::math::Vec3;
    use std::{
        hint::black_box,
        path::{Path, PathBuf},
        time::Instant,
    };

    const BOUNDS_PAD: f32 = 1e-4;
    /// Explicit directory holding cooked `assets/character/baked-v5` payloads.
    const FIXTURE_ENV: &str = "AIR_CHARACTER_BVH_FIXTURE";
    /// Authoring dimensions for assets/character/baked-v5 (byte sizing only).
    const BAKED_V5_VERTICES: usize = 65_691;
    const BAKED_V5_TRIS: usize = 94_800;
    const BAKED_V5_NODES: usize = BAKED_V5_TRIS * 2 - 1; // 189_599
    /// Contiguous ABI dynamic slab (node AABBs then transformed vertices).
    pub(crate) const BAKED_V5_DYNAMIC_BYTES: usize = 5_338_668;

    pub(crate) type IndexedPacket = IndexedShadowBvhCpuOwner;

    pub(crate) fn harness_fill_indexed_dynamic_contiguous(
        packet: &IndexedPacket,
        out: &mut [f32],
    ) -> Result<(), &'static str> {
        packet.fill_dynamic_contiguous(out)
    }

    fn build_indexed(bvh: &Bvh) -> IndexedPacket {
        IndexedShadowBvhCpuOwner::from_bvh(bvh)
    }

    fn refit_indexed(
        packet: &mut IndexedPacket,
        positions: &[[f32; 3]],
        uvs: &[f32],
        model: &[f32],
    ) {
        packet.refit(positions, uvs, model);
    }

    fn refit_indexed_dynamic(packet: &mut IndexedPacket, positions: &[[f32; 3]], model: &[f32]) {
        packet.refit_dynamic(positions, model);
    }

    fn legacy_oracle(packet: &IndexedPacket) -> Vec<f32> {
        packet.legacy_packet_oracle()
    }

    fn assert_words_equal(a: &[f32], b: &[f32], label: &str) {
        assert_eq!(a.len(), b.len(), "{label}: length");
        for (i, (x, y)) in a.iter().zip(b.iter()).enumerate() {
            assert_eq!(
                x.to_bits(),
                y.to_bits(),
                "{label}: word {i} ({x} vs {y})"
            );
        }
    }

    fn identity_model() -> [f32; 16] {
        [
            1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
        ]
    }

    fn synthetic_mesh(triangles: usize) -> (Vec<f32>, Vec<[f32; 3]>, Vec<f32>, Vec<u32>) {
        let verts = triangles + 2;
        let mut flat = vec![0.0_f32; verts * 3];
        flat[0] = 0.0;
        flat[1] = -0.0;
        flat[2] = 0.0;
        flat[3] = 0.0;
        flat[4] = 0.0;
        flat[5] = -0.0;
        let mut seed = 87_u32;
        for i in 6..flat.len() {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            flat[i] = (seed as f32 / 2_f32.powi(32) - 0.5) * 3.0;
        }
        let positions: Vec<[f32; 3]> = flat
            .chunks_exact(3)
            .map(|c| [c[0], c[1], c[2]])
            .collect();
        let mut uvs = vec![0.0_f32; verts * 2];
        for i in 0..uvs.len() {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            uvs[i] = (seed as f32 / 2_f32.powi(32) - 0.5) * 4.0;
        }
        uvs[0] = -0.0;
        let mut indices = Vec::with_capacity(triangles * 3);
        for t in 0..triangles {
            indices.extend([t as u32, t as u32 + 1, t as u32 + 2]);
        }
        (flat, positions, uvs, indices)
    }

    #[test]
    fn baked_v5_indexed_byte_layout_matches_authoring_dimensions() {
        let static_bytes = BAKED_V5_NODES * 4 * 2
            + BAKED_V5_TRIS * 3 * 4
            + BAKED_V5_VERTICES * 2 * 4
            + (BAKED_V5_TRIS - 1) * (size_of::<usize>() + size_of::<usize>());
        let dynamic_bytes = BAKED_V5_VERTICES * 3 * 4 + BAKED_V5_NODES * 6 * 4;
        let legacy_bytes = BAKED_V5_NODES * 8 * 4 + BAKED_V5_TRIS * 16 * 4;
        assert_eq!(BAKED_V5_NODES, 189_599);
        assert!(static_bytes < legacy_bytes);
        assert!(dynamic_bytes < legacy_bytes);
        assert_eq!(legacy_bytes, 12_134_368);
        assert_eq!(dynamic_bytes, BAKED_V5_DYNAMIC_BYTES);
        assert_eq!(
            indexed_dynamic_word_count(BAKED_V5_NODES, BAKED_V5_VERTICES),
            BAKED_V5_DYNAMIC_BYTES / 4
        );
    }

    #[test]
    fn indexed_oracle_matches_legacy_across_poses_and_deformation() {
        for tri_count in [1_usize, 2, 3, 17] {
            let (_flat, mut positions, mut uvs, indices) = synthetic_mesh(tri_count);
            let mut legacy = Bvh::new(&_flat, &indices);
            let mut indexed = build_indexed(&legacy);
            let mut model = identity_model();
            for frame in 0..8 {
                if frame == 1 {
                    model = [
                        0.8, 0., 0.6, 0., 0., 1., 0., 0., -0.6, 0., 0.8, 0., 512.25, 0., 0., 1.,
                    ];
                }
                if frame == 2 {
                    model[5] = -1.5;
                }
                if frame == 3 {
                    model = [0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 1.];
                }
                if frame == 4 {
                    model = identity_model();
                }
                if frame >= 5 {
                    positions.last_mut().unwrap()[1] += 0.03125;
                    uvs[0] = if frame == 6 { -0.0 } else { frame as f32 * -0.25 };
                }
                legacy.refit(&positions, &uvs, &model);
                refit_indexed(&mut indexed, &positions, &uvs, &model);
                let oracle = legacy_oracle(&indexed);
                assert_words_equal(&oracle, &legacy.data, &format!("tri={tri_count} frame={frame}"));
            }
        }
    }

    fn indexed_byte_sections(packet: &IndexedPacket) -> (usize, usize) {
        let s = &packet.statics;
        let d = &packet.dynamics;
        let static_bytes = s.escapes.len() * 4
            + s.leaf_tri.len() * 4
            + s.indices.len() * 4
            + d.uvs.len() * 4;
        let dynamic_bytes = d.render_rel.len() * 4 + d.node_aabb.len() * 4;
        (static_bytes, dynamic_bytes)
    }

    fn one_time_topology_bytes(packet: &IndexedPacket) -> usize {
        let s = &packet.statics;
        (s.escapes.len() + s.leaf_tri.len() + s.indices.len()) * 4
    }

    fn one_time_uv_bytes(packet: &IndexedPacket) -> usize {
        packet.dynamics.uvs.len() * 4
    }

    fn legacy_refit_transfer_bytes(legacy: &Bvh) -> usize {
        legacy.data.len() * 4
    }

    fn indexed_refit_transfer_bytes(packet: &IndexedPacket) -> usize {
        let d = &packet.dynamics;
        d.render_rel.len() * 4 + d.node_aabb.len() * 4
    }

    fn fixture_directory() -> PathBuf {
        PathBuf::from(
            std::env::var_os(FIXTURE_ENV)
                .unwrap_or_else(|| panic!("Set {FIXTURE_ENV} to baked-v5 directory")),
        )
    }

    fn load_baked_v5() -> Character {
        Character::load(&fixture_directory()).expect("load baked-v5 from fixture env")
    }

    #[derive(serde::Deserialize)]
    struct ReferencePose {
        name: String,
        seconds: f64,
    }

    fn clip_sample(name: &str, seconds: f64, weight: f64, looping: bool) -> ClipSample {
        ClipSample {
            name: name.into(),
            seconds,
            weight,
            looping,
        }
    }

    fn baked_v5_pose_cases(character: &Character, dir: &Path) -> Vec<Vec<ClipSample>> {
        let references: Vec<ReferencePose> =
            serde_json::from_slice(&std::fs::read(dir.join("reference-poses.json")).unwrap())
                .unwrap();
        assert_eq!(references.len(), 18, "actual reference pose coverage");
        let mut cases: Vec<_> = references
            .into_iter()
            .map(|r| vec![clip_sample(&r.name, r.seconds, 1.0, true)])
            .collect();
        let mut names: Vec<_> = character.asset.animations.keys().collect();
        names.sort();
        assert!(names.len() >= 2);
        let a = names[0];
        let b = names[names.len() / 2];
        let da = f64::from(character.asset.animations[a].duration);
        let db = f64::from(character.asset.animations[b].duration);
        for (wa, wb) in [(1.0, 0.0), (0.35, 0.65), (0.2, 0.3)] {
            cases.push(vec![
                clip_sample(a, da * 0.371, wa, true),
                clip_sample(b, db * 0.613, wb, false),
            ]);
        }
        cases
    }

    /// Orbit-scale render-relative models: translated feet/eye with distinct forward yaw.
    fn orbit_render_relative_models() -> Vec<[f32; 16]> {
        let origin = Vec3::new(4e9, -2e9, 7e9);
        let up = Vec3::new(0.0, 1.0, 0.0);
        let mut out = Vec::new();
        for (feet_offset, eye_offset, forward) in [
            (
                Vec3::new(12.0, -8.0, 16.0),
                Vec3::new(0.25, 1.625, 2.0),
                Vec3::new(0.05, 0.0, 1.0),
            ),
            (
                Vec3::new(-31.0, 4.0, 9.5),
                Vec3::new(-0.12, 1.58, 2.25),
                Vec3::new(0.85, 0.08, 0.52),
            ),
            (
                Vec3::new(6_371_000.0, 400_000.0, -12.0),
                Vec3::new(6_371_000.25, 400_001.625, 10.0),
                Vec3::new(-0.2, 0.12, 0.97),
            ),
        ] {
            let feet = feet_offset.add(origin);
            let eye = eye_offset.add(origin);
            out.push(
                frame::model(feet, eye, up, forward.normalize())
                    .expect("orbit-scale render-relative model"),
            );
        }
        out
    }

    fn median(values: &[f64]) -> f64 {
        let mut sorted = values.to_vec();
        sorted.sort_by(f64::total_cmp);
        let middle = sorted.len() / 2;
        if sorted.len() % 2 == 0 {
            (sorted[middle - 1] + sorted[middle]) * 0.5
        } else {
            sorted[middle]
        }
    }

    fn p95(values: &[f64]) -> f64 {
        let mut sorted = values.to_vec();
        sorted.sort_by(f64::total_cmp);
        sorted[(sorted.len() * 95).div_ceil(100) - 1]
    }

    fn refit_window(
        legacy: &mut Bvh,
        indexed: &mut IndexedPacket,
        positions: &[[f32; 3]],
        uvs: &[f32],
        model: &[f32; 16],
        indexed_path: bool,
        invocations: usize,
    ) -> f64 {
        let clock = Instant::now();
        for _ in 0..invocations {
            if indexed_path {
                refit_indexed(indexed, positions, uvs, model);
                black_box(&indexed.dynamics.node_aabb);
            } else {
                legacy.refit(positions, uvs, model);
                black_box(&legacy.data);
            }
        }
        clock.elapsed().as_secs_f64() * 1e9
    }

    #[test]
    fn indexed_shared_header_negative_tri_count_disjoint_from_legacy_escape() {
        use super::{decode_indexed_shadow_bvh_tri_count, encode_indexed_shadow_bvh_tri_count};
        let (_flat, positions, uvs, indices) = synthetic_mesh(5);
        let mut legacy = Bvh::new(&_flat, &indices);
        legacy.refit(&positions, &uvs, &identity_model());
        let mut indexed = build_indexed(&legacy);
        refit_indexed(&mut indexed, &positions, &uvs, &identity_model());
        let packet = indexed.pack_character_tris_shared();
        assert_eq!(packet[3], encode_indexed_shadow_bvh_tri_count(indexed.tri_count()));
        assert!(packet[3] < 0.0);
        assert_eq!(
            decode_indexed_shadow_bvh_tri_count(packet[3]).unwrap(),
            indexed.tri_count()
        );
        assert!(legacy.data[3] > 0.0);
    }

    #[test]
    fn indexed_dynamic_and_static_bytes_divide_legacy_packet() {
        let (_flat, positions, uvs, indices) = synthetic_mesh(17);
        let legacy = Bvh::new(&_flat, &indices);
        let mut indexed = build_indexed(&legacy);
        refit_indexed(&mut indexed, &positions, &uvs, &identity_model());
        let (static_bytes, dynamic_bytes) = indexed_byte_sections(&indexed);
        let legacy_bytes = legacy.data.len() * 4;
        assert!(static_bytes + dynamic_bytes < legacy_bytes);
        assert_eq!(legacy_bytes, indexed.node_count * 8 * 4 + indexed.tri_count * 16 * 4);
    }

    #[test]
    fn static_topology_unchanged_across_refit() {
        let (_flat, positions, uvs, indices) = synthetic_mesh(9);
        let legacy = Bvh::new(&_flat, &indices);
        let mut indexed = build_indexed(&legacy);
        let snap = indexed.statics.clone();
        let mut model = identity_model();
        model[12] = 4.0;
        refit_indexed(&mut indexed, &positions, &uvs, &model);
        assert_eq!(indexed.statics.escapes, snap.escapes);
        assert_eq!(indexed.statics.leaf_tri, snap.leaf_tri);
        assert_eq!(indexed.statics.indices, snap.indices);
    }

    // From repository root (fixture = absolute path to assets/character/baked-v5):
    // set AIR_CHARACTER_BVH_FIXTURE=<dir>
    // cargo test --release --offline --manifest-path native/Cargo.toml
    //   baked_v5_indexed_oracle_full_mesh_bit_proof -- --ignored --nocapture --test-threads=1
    #[test]
    #[ignore = "opt-in full baked-v5 indexed oracle; requires AIR_CHARACTER_BVH_FIXTURE"]
    fn baked_v5_indexed_oracle_full_mesh_bit_proof() {
        let dir = fixture_directory();
        let character = load_baked_v5();
        let vert_count = character.positions.len() / 3;
        let tri_count = character.indices.len() / 3;
        assert_eq!(vert_count, BAKED_V5_VERTICES);
        assert_eq!(tri_count, BAKED_V5_TRIS);
        let cases = baked_v5_pose_cases(&character, &dir);
        let models = orbit_render_relative_models();
        let mut legacy = Bvh::new(&character.positions, &character.indices);
        let mut indexed = build_indexed(&legacy);
        assert_eq!(legacy.node_count(), BAKED_V5_NODES);
        let mut pose = Pose::new(&character);
        let mut positions = Vec::with_capacity(vert_count);
        let ptr = positions.as_ptr();
        let cap = positions.capacity();
        for (case, samples) in cases.iter().enumerate() {
            pose.sample_blended(&character, samples).unwrap();
            pose.positions(&character, &mut positions);
            assert_eq!(positions.len(), vert_count);
            assert_eq!(positions.as_ptr(), ptr);
            assert_eq!(positions.capacity(), cap);
            let model = &models[case % models.len()];
            legacy.refit(&positions, &character.uvs, model);
            refit_indexed(&mut indexed, &positions, &character.uvs, model);
            let oracle = legacy_oracle(&indexed);
            assert_words_equal(
                &oracle,
                &legacy.data,
                &format!("baked-v5 case={case} samples={samples:?}"),
            );
        }
        let (static_b, dynamic_b) = indexed_byte_sections(&indexed);
        let legacy_bytes = legacy.data.len() * 4;
        assert!(one_time_topology_bytes(&indexed) + dynamic_b < legacy_bytes);
        assert!(static_b + dynamic_b < legacy_bytes);
        assert_eq!(legacy_refit_transfer_bytes(&legacy), legacy_bytes);
        assert_eq!(
            indexed_refit_transfer_bytes(&indexed),
            BAKED_V5_VERTICES * 3 * 4 + BAKED_V5_NODES * 6 * 4
        );
        println!(
            "{}",
            serde_json::json!({
                "proof": "baked_v5_indexed_oracle_full_mesh_bit_proof",
                "fixture_env": FIXTURE_ENV,
                "vertices": vert_count,
                "triangles": tri_count,
                "nodes": legacy.node_count(),
                "pose_cases": cases.len(),
                "orbit_models": models.len(),
                "one_time_topology_bytes": one_time_topology_bytes(&indexed),
                "one_time_uv_bytes": one_time_uv_bytes(&indexed),
                "legacy_refit_transfer_bytes": legacy_refit_transfer_bytes(&legacy),
                "indexed_refit_transfer_bytes": indexed_refit_transfer_bytes(&indexed),
            })
        );
    }

    // cargo test --release --offline --manifest-path native/Cargo.toml
    //   benchmark_baked_v5_legacy_vs_indexed_refit_cpu -- --ignored --nocapture --test-threads=1
    #[test]
    #[ignore = "opt-in release CPU A/B for legacy vs indexed BVH refit; AIR_CHARACTER_BVH_FIXTURE"]
    fn benchmark_baked_v5_legacy_vs_indexed_refit_cpu() {
        const WINDOWS: usize = 12;
        const INVOCATIONS: usize = 3;
        const WARMUP_PAIRS: usize = 4;
        let character = load_baked_v5();
        let vert_count = character.positions.len() / 3;
        let dir = fixture_directory();
        let cases = baked_v5_pose_cases(&character, &dir);
        let models = orbit_render_relative_models();
        let mut legacy = Bvh::new(&character.positions, &character.indices);
        let mut indexed = build_indexed(&legacy);
        let mut pose = Pose::new(&character);
        let mut positions = Vec::new();
        let poses: Vec<_> = cases
            .iter()
            .take(WINDOWS)
            .enumerate()
            .map(|(i, samples)| {
                pose.sample_blended(&character, samples).unwrap();
                pose.positions(&character, &mut positions);
                (positions.clone(), models[i % models.len()])
            })
            .collect();
        let legacy_ptr = legacy.data.as_ptr();
        let legacy_cap = legacy.data.capacity();
        let indexed_ptr = indexed.dynamics.node_aabb.as_ptr();
        let indexed_cap = indexed.dynamics.node_aabb.capacity();
        for pair in 0..WARMUP_PAIRS {
            let (positions, model) = &poses[pair % poses.len()];
            for indexed_path in [pair % 2 == 0, pair % 2 != 0] {
                black_box(refit_window(
                    &mut legacy,
                    &mut indexed,
                    positions,
                    &character.uvs,
                    model,
                    indexed_path,
                    INVOCATIONS,
                ));
            }
        }
        let mut legacy_ns = Vec::with_capacity(WINDOWS);
        let mut indexed_ns = Vec::with_capacity(WINDOWS);
        for pair in 0..WINDOWS {
            let (positions, model) = &poses[pair];
            for indexed_path in [pair % 2 == 0, pair % 2 != 0] {
                let elapsed = refit_window(
                    &mut legacy,
                    &mut indexed,
                    positions,
                    &character.uvs,
                    model,
                    indexed_path,
                    INVOCATIONS,
                );
                if indexed_path {
                    indexed_ns.push(elapsed);
                } else {
                    legacy_ns.push(elapsed);
                }
            }
        }
        assert_eq!(legacy.data.as_ptr(), legacy_ptr);
        assert_eq!(legacy.data.capacity(), legacy_cap);
        assert_eq!(indexed.dynamics.node_aabb.as_ptr(), indexed_ptr);
        assert_eq!(indexed.dynamics.node_aabb.capacity(), indexed_cap);
        let ratios: Vec<_> = indexed_ns
            .iter()
            .zip(&legacy_ns)
            .map(|(n, o)| n / o)
            .collect();
        println!(
            "{}",
            serde_json::json!({
                "benchmark": "baked_v5_legacy_vs_indexed_bvh_refit_cpu",
                "fixture_env": FIXTURE_ENV,
                "arch": std::env::consts::ARCH,
                "os": std::env::consts::OS,
                "debug_assertions": cfg!(debug_assertions),
                "vertices": vert_count,
                "nodes": legacy.node_count(),
                "paired_windows": WINDOWS,
                "invocations_per_window": INVOCATIONS,
                "warmup_pairs": WARMUP_PAIRS,
                "timing_unit": "ns_per_invocation_window",
                "order": "even_legacy_first_odd_indexed_first",
                "one_time_topology_bytes": one_time_topology_bytes(&indexed),
                "one_time_uv_bytes": one_time_uv_bytes(&indexed),
                "legacy_refit_transfer_bytes": legacy_refit_transfer_bytes(&legacy),
                "indexed_refit_transfer_bytes": indexed_refit_transfer_bytes(&indexed),
                "legacy_ns": legacy_ns,
                "indexed_ns": indexed_ns,
                "legacy_median_ns": median(&legacy_ns),
                "legacy_p95_ns": p95(&legacy_ns),
                "indexed_median_ns": median(&indexed_ns),
                "indexed_p95_ns": p95(&indexed_ns),
                "indexed_over_legacy": ratios,
                "paired_ratio_median": median(&ratios),
                "paired_ratio_p95": p95(&ratios),
                "note": "CPU refit only; excludes decode/oracle and GPU upload; no performance assertion"
            })
        );
    }

    fn enqueue_window(
        legacy: &Bvh,
        indexed: &IndexedPacket,
        dynamic_contiguous: &mut [f32],
        legacy_path: bool,
        invocations: usize,
    ) -> f64 {
        let clock = Instant::now();
        for _ in 0..invocations {
            if legacy_path {
                black_box(legacy.data.as_slice());
            } else {
                harness_fill_indexed_dynamic_contiguous(indexed, dynamic_contiguous).unwrap();
                black_box(&*dynamic_contiguous);
            }
        }
        clock.elapsed().as_secs_f64() * 1e9
    }

    // cargo test --release --offline --manifest-path native/Cargo.toml
    //   benchmark_baked_v5_legacy_vs_indexed_enqueue_cpu -- --ignored --nocapture --test-threads=1
    #[test]
    #[ignore = "opt-in release CPU enqueue A/B; prep vs transfer bytes; AIR_CHARACTER_BVH_FIXTURE"]
    fn benchmark_baked_v5_legacy_vs_indexed_enqueue_cpu() {
        const WINDOWS: usize = 12;
        const INVOCATIONS: usize = 8;
        const WARMUP_PAIRS: usize = 4;
        let character = load_baked_v5();
        let dir = fixture_directory();
        let cases = baked_v5_pose_cases(&character, &dir);
        let models = orbit_render_relative_models();
        let mut legacy = Bvh::new(&character.positions, &character.indices);
        let mut indexed = build_indexed(&legacy);
        let dynamic_words =
            indexed_dynamic_word_count(legacy.node_count(), character.positions.len() / 3);
        assert_eq!(dynamic_words * 4, BAKED_V5_DYNAMIC_BYTES);
        let mut dynamic_contiguous = vec![0.0_f32; dynamic_words];
        let dyn_ptr = dynamic_contiguous.as_ptr();
        let dyn_cap = dynamic_contiguous.capacity();
        let mut pose = Pose::new(&character);
        let mut positions = Vec::new();
        let poses: Vec<_> = cases
            .iter()
            .take(WINDOWS)
            .enumerate()
            .map(|(i, samples)| {
                pose.sample_blended(&character, samples).unwrap();
                pose.positions(&character, &mut positions);
                (positions.clone(), models[i % models.len()])
            })
            .collect();
        for pair in 0..WARMUP_PAIRS {
            let (positions, model) = &poses[pair % poses.len()];
            legacy.refit(positions, &character.uvs, model);
            refit_indexed_dynamic(&mut indexed, positions, model);
            harness_fill_indexed_dynamic_contiguous(&indexed, &mut dynamic_contiguous).unwrap();
            for legacy_path in [pair % 2 == 0, pair % 2 != 0] {
                black_box(enqueue_window(
                    &legacy,
                    &indexed,
                    &mut dynamic_contiguous,
                    legacy_path,
                    INVOCATIONS,
                ));
            }
        }
        let mut legacy_prep_ns = Vec::with_capacity(WINDOWS);
        let mut indexed_prep_ns = Vec::with_capacity(WINDOWS);
        let mut legacy_enqueue_ns = Vec::with_capacity(WINDOWS);
        let mut indexed_enqueue_ns = Vec::with_capacity(WINDOWS);
        for pair in 0..WINDOWS {
            let (positions, model) = &poses[pair];
            let prep_clock = Instant::now();
            legacy.refit(positions, &character.uvs, model);
            legacy_prep_ns.push(prep_clock.elapsed().as_secs_f64() * 1e9);
            let prep_clock = Instant::now();
            refit_indexed_dynamic(&mut indexed, positions, model);
            indexed_prep_ns.push(prep_clock.elapsed().as_secs_f64() * 1e9);
            for legacy_path in [pair % 2 == 0, pair % 2 != 0] {
                let elapsed = enqueue_window(
                    &legacy,
                    &indexed,
                    &mut dynamic_contiguous,
                    legacy_path,
                    INVOCATIONS,
                );
                if legacy_path {
                    legacy_enqueue_ns.push(elapsed / INVOCATIONS as f64);
                } else {
                    indexed_enqueue_ns.push(elapsed / INVOCATIONS as f64);
                }
            }
        }
        assert_eq!(dynamic_contiguous.as_ptr(), dyn_ptr);
        assert_eq!(dynamic_contiguous.capacity(), dyn_cap);
        println!(
            "{}",
            serde_json::json!({
                "benchmark": "baked_v5_legacy_vs_indexed_bvh_enqueue_cpu",
                "fixture_env": FIXTURE_ENV,
                "vertices": character.positions.len() / 3,
                "nodes": legacy.node_count(),
                "dynamic_bytes": BAKED_V5_DYNAMIC_BYTES,
                "legacy_refit_transfer_bytes": legacy_refit_transfer_bytes(&legacy),
                "indexed_refit_transfer_bytes": indexed_refit_transfer_bytes(&indexed),
                "paired_windows": WINDOWS,
                "invocations_per_enqueue_window": INVOCATIONS,
                "warmup_pairs": WARMUP_PAIRS,
                "legacy_prep_ns": legacy_prep_ns,
                "indexed_prep_ns": indexed_prep_ns,
                "legacy_enqueue_ns_per_invocation": legacy_enqueue_ns,
                "indexed_enqueue_ns_per_invocation": indexed_enqueue_ns,
                "legacy_prep_median_ns": median(&legacy_prep_ns),
                "indexed_prep_median_ns": median(&indexed_prep_ns),
                "legacy_enqueue_median_ns": median(&legacy_enqueue_ns),
                "indexed_enqueue_median_ns": median(&indexed_enqueue_ns),
                "note": "prep is refit only; enqueue is contiguous borrow/black_box transfer bytes only"
            })
        );
    }

    /// Fixed rays for the indexed GPU component oracle (synthetic mesh; matches anyhit breadth).
    #[derive(Clone, Copy)]
    pub(crate) struct IndexedRayProbe {
        pub ro: [f32; 4],
        pub rd: [f32; 4],
    }

    #[derive(Clone)]
    pub(crate) struct IndexedGpuBuffers {
        pub escapes: Vec<f32>,
        pub leaf_tri: Vec<f32>,
        pub indices: Vec<u32>,
        pub node_aabb: Vec<f32>,
        pub render_rel: Vec<f32>,
        pub node_count: u32,
    }

    pub(crate) fn harness_pack_indexed_shared(packet: &IndexedPacket) -> Vec<f32> {
        packet.pack_character_tris_shared()
    }

    #[derive(Clone, Copy)]
    pub(crate) struct IndexedLineEventProbe {
        pub ro: [f32; 3],
        pub light_a: [f32; 3],
        pub light_b: [f32; 3],
        pub physical_radius: f32,
    }

    /// Line-light events aligned with a decimated subset of the 4096-ray fixture grid.
    pub(crate) fn harness_baked_v5_fixture_line_events(
        probes: &[IndexedRayProbe],
        lo: [f32; 3],
        hi: [f32; 3],
    ) -> Vec<IndexedLineEventProbe> {
        const EVENTS: usize = 256;
        let center = [
            (lo[0] + hi[0]) * 0.5,
            (lo[1] + hi[1]) * 0.5,
            (lo[2] + hi[2]) * 0.5,
        ];
        let span = [
            (hi[0] - lo[0]).max(0.5),
            (hi[1] - lo[1]).max(0.75),
            (hi[2] - lo[2]).max(0.5),
        ];
        let light_a = [
            center[0] - span[0] * 1.75,
            center[1] + span[1] * 1.35,
            center[2] - span[2] * 0.85,
        ];
        let light_b = [
            center[0] + span[0] * 1.75,
            center[1] + span[1] * 1.35,
            center[2] + span[2] * 0.85,
        ];
        let mut events = Vec::with_capacity(EVENTS);
        for (i, probe) in probes.iter().enumerate().step_by(16) {
            if events.len() >= EVENTS {
                break;
            }
            events.push(IndexedLineEventProbe {
                ro: [probe.ro[0], probe.ro[1], probe.ro[2]],
                light_a,
                light_b,
                physical_radius: 0.02,
            });
            let _ = i;
        }
        assert_eq!(events.len(), EVENTS);
        events
    }

    pub(crate) fn harness_pack_indexed(packet: &IndexedPacket) -> IndexedGpuBuffers {
        IndexedGpuBuffers {
            escapes: packet
                .statics
                .escapes
                .iter()
                .map(|&e| e as f32)
                .collect(),
            leaf_tri: packet
                .statics
                .leaf_tri
                .iter()
                .map(|&t| t as f32)
                .collect(),
            indices: packet.statics.indices.clone(),
            node_aabb: packet.dynamics.node_aabb.clone(),
            render_rel: packet.dynamics.render_rel.clone(),
            node_count: packet.node_count as u32,
        }
    }

    pub(crate) fn harness_build_indexed(bvh: &Bvh) -> IndexedPacket {
        build_indexed(bvh)
    }

    pub(crate) fn harness_refit_indexed(
        packet: &mut IndexedPacket,
        positions: &[[f32; 3]],
        uvs: &[f32],
        model: &[f32],
    ) {
        refit_indexed(packet, positions, uvs, model);
    }

    pub(crate) fn harness_refit_indexed_dynamic(
        packet: &mut IndexedPacket,
        positions: &[[f32; 3]],
        model: &[f32],
    ) {
        refit_indexed_dynamic(packet, positions, model);
    }

    pub(crate) fn harness_legacy_data(packet: &IndexedPacket) -> Vec<f32> {
        packet.legacy_packet_oracle()
    }

    /// Eighteen-triangle layered mesh shared with `tools/character-anyhit-fixture.mjs`.
    pub(crate) fn harness_layered_mesh() -> (Vec<f32>, Vec<[f32; 3]>, Vec<f32>, Vec<u32>) {
        let mut flat = Vec::new();
        let mut indices = Vec::new();
        let mut vert = 0_u32;
        for z in [1.0_f32, 2.0, 4.0] {
            for x in [-2.0_f32, 0.0, 2.0] {
                for p in [
                    [x, 0.0, z],
                    [x + 1.0, 0.0, z],
                    [x, 1.0, z],
                    [x + 1.0, 0.0, z],
                    [x + 1.0, 1.0, z],
                    [x, 1.0, z],
                ] {
                    flat.extend(p);
                }
                indices.extend([vert, vert + 1, vert + 2, vert + 3, vert + 4, vert + 5]);
                vert += 6;
            }
        }
        let positions: Vec<[f32; 3]> = flat
            .chunks_exact(3)
            .map(|c| [c[0], c[1], c[2]])
            .collect();
        let uvs = vec![0.0_f32; positions.len() * 2];
        (flat, positions, uvs, indices)
    }

    /// Two windows from the shared 21-case baked-v5 matrix (reference + blended animation).
    pub(crate) const BAKED_V5_GPU_FIXTURE_CASES: [usize; 2] = [0, 20];

    pub(crate) fn harness_baked_v5_gpu_fixture_windows(
        character: &Character,
        dir: &Path,
    ) -> Vec<(Vec<ClipSample>, [f32; 16], usize)> {
        let cases = baked_v5_pose_cases(character, dir);
        assert_eq!(cases.len(), 21, "baked-v5 fixture pose coverage");
        let models = orbit_render_relative_models();
        BAKED_V5_GPU_FIXTURE_CASES
            .into_iter()
            .map(|case_idx| {
                (
                    cases[case_idx].clone(),
                    models[case_idx % models.len()],
                    case_idx,
                )
            })
            .collect()
    }

    pub(crate) fn harness_try_fixture_directory() -> Option<PathBuf> {
        std::env::var_os(FIXTURE_ENV).map(PathBuf::from)
    }

    pub(crate) fn harness_load_baked_v5_fixture() -> (Character, PathBuf) {
        let dir = fixture_directory();
        (load_baked_v5(), dir)
    }

    pub(crate) fn harness_posed_bounds(
        positions: &[[f32; 3]],
        model: &[f32; 16],
    ) -> ([f32; 3], [f32; 3]) {
        let mut rel = vec![0.0_f32; positions.len() * 3];
        transform_vertices_render_relative(positions, model, &mut rel);
        let mut lo = [f32::INFINITY; 3];
        let mut hi = [f32::NEG_INFINITY; 3];
        for chunk in rel.chunks_exact(3) {
            for k in 0..3 {
                lo[k] = lo[k].min(chunk[k]);
                hi[k] = hi[k].max(chunk[k]);
            }
        }
        for k in 0..3 {
            lo[k] -= BOUNDS_PAD;
            hi[k] += BOUNDS_PAD;
        }
        (lo, hi)
    }

    /// Deterministic 4096-ray grid: mixed maxT, inward/outward directions, axis parallels.
    pub(crate) fn harness_baked_v5_fixture_rays(lo: [f32; 3], hi: [f32; 3]) -> Vec<IndexedRayProbe> {
        const RAYS: usize = 4096;
        let center = [
            (lo[0] + hi[0]) * 0.5,
            (lo[1] + hi[1]) * 0.5,
            (lo[2] + hi[2]) * 0.5,
        ];
        let extent = [
            (hi[0] - lo[0]).max(0.35),
            (hi[1] - lo[1]).max(0.75),
            (hi[2] - lo[2]).max(0.35),
        ];
        let mut probes = Vec::with_capacity(RAYS);
        for i in 0..RAYS {
            let u = (i % 64) as f32 / 64.0;
            let v = (i / 64) as f32 / 64.0;
            let theta = u * std::f32::consts::TAU;
            let phi = v * std::f32::consts::FRAC_PI_2 * 0.92 + 0.04;
            let shell = extent[0].max(extent[2]) * (1.65 + 0.35 * (i % 5) as f32 * 0.25);
            let ro = [
                center[0] + shell * phi.cos() * theta.cos(),
                center[1] + extent[1] * 0.55 + shell * phi.sin(),
                center[2] + shell * phi.cos() * theta.sin(),
            ];
            let mut rd = [
                center[0] - ro[0],
                center[1] - ro[1],
                center[2] - ro[2],
            ];
            if i % 173 == 0 {
                rd = [-rd[0], -rd[1], -rd[2]];
            } else if i % 251 == 0 {
                rd = [
                    if i % 2 == 0 { 1e-21 } else { 0.0 },
                    if i % 3 == 0 { 1e-21 } else { 0.0 },
                    1.0,
                ];
            } else {
                let len = (rd[0] * rd[0] + rd[1] * rd[1] + rd[2] * rd[2]).sqrt().max(1e-6);
                rd = [rd[0] / len, rd[1] / len, rd[2] / len];
            }
            let span = (ro[0] - center[0]).hypot(ro[2] - center[2]).max(0.05)
                + (ro[1] - center[1]).abs();
            let max_t = match i % 9 {
                0 => 0.02,
                1 => 0.05,
                2 => 0.08,
                3 => 0.12,
                4 => 0.25,
                5 => 0.5,
                6 => 1.0,
                7 => span * 0.35,
                _ => span * 1.15,
            };
            probes.push(IndexedRayProbe {
                ro: [ro[0], ro[1], ro[2], max_t],
                rd: [rd[0], rd[1], rd[2], 0.0],
            });
        }
        assert_eq!(probes.len(), RAYS);
        probes
    }

    pub(crate) fn harness_ray_probes() -> Vec<IndexedRayProbe> {
        let mut probes = Vec::new();
        for x in [-3.0_f32, -2.0, -1.75, -1.0, 0.0, 0.25, 1.0, 2.0, 2.25, 3.0] {
            for y in [0.0_f32, 0.25, 0.5, 1.0, 1.5] {
                for max in [0.001_f32, 1.0, 1.0001, 2.0, 8.0] {
                    probes.push(IndexedRayProbe {
                        ro: [x, y, 0.0, max],
                        rd: [0.0, 0.0, 1.0, 0.0],
                    });
                }
            }
        }
        for (ro, rd) in [
            ([0.0, 0.25, 1.0], [0.0, 0.0, -1.0]),
            ([0.0, 0.25, 2.0], [1.0, 0.0, 0.0]),
            ([0.0, 0.25, 5.0], [0.0, 1.0, 0.0]),
            ([0.25, 0.25, 0.0], [1e-21_f32, 0.0, 1.0]),
        ] {
            probes.push(IndexedRayProbe {
                ro: [ro[0], ro[1], ro[2], 10.0],
                rd: [rd[0], rd[1], rd[2], 0.0],
            });
        }
        for (ro, rd) in [
            ([-0.5, -0.25, 0.0], [0.5, 0.5, 1.0]),
            ([1.5, 1.25, 5.0], [-0.25, -0.25, -1.0]),
            ([-3.0, 1.5, 0.0], [0.125, 0.25, 1.0]),
            ([0.25, 0.25, 5.0], [0.0, 0.0, -1.0]),
        ] {
            for max in [-10.0_f32, -0.001, 0.0, 0.0005, 0.001, 0.5, 1.0, 3.0, 8.0] {
                probes.push(IndexedRayProbe {
                    ro: [ro[0], ro[1], ro[2], max],
                    rd: [rd[0], rd[1], rd[2], 0.0],
                });
            }
        }
        for axis in 0..2 {
            let rd = [
                if axis == 0 { 1e-20_f32 } else { 0.0 },
                if axis == 1 { 1e-20_f32 } else { 0.0 },
                1.0,
            ];
            for ro in [[0.25, 0.25, 0.0], [-3.0, 1.5, 0.0]] {
                probes.push(IndexedRayProbe {
                    ro: [ro[0], ro[1], ro[2], 8.0],
                    rd: [rd[0], rd[1], rd[2], 0.0],
                });
            }
        }
        probes
    }

    fn intersect_triangle_cpu(
        ro: [f32; 3],
        rd: [f32; 3],
        v0: [f32; 3],
        v1: [f32; 3],
        v2: [f32; 3],
    ) -> f32 {
        let e1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
        let e2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
        let p = [
            rd[1] * e2[2] - rd[2] * e2[1],
            rd[2] * e2[0] - rd[0] * e2[2],
            rd[0] * e2[1] - rd[1] * e2[0],
        ];
        let det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
        if det.abs() < 1e-7 {
            return -1.0;
        }
        let inv_det = 1.0 / det;
        let tvec = [ro[0] - v0[0], ro[1] - v0[1], ro[2] - v0[2]];
        let u = (tvec[0] * p[0] + tvec[1] * p[1] + tvec[2] * p[2]) * inv_det;
        if !(0.0..=1.0).contains(&u) {
            return -1.0;
        }
        let q = [
            tvec[1] * e1[2] - tvec[2] * e1[1],
            tvec[2] * e1[0] - tvec[0] * e1[2],
            tvec[0] * e1[1] - tvec[1] * e1[0],
        ];
        let v = (rd[0] * q[0] + rd[1] * q[1] + rd[2] * q[2]) * inv_det;
        if v < 0.0 || u + v > 1.0 {
            return -1.0;
        }
        let t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv_det;
        if t <= 0.001 {
            return -1.0;
        }
        t
    }

    fn slab_enter(ro: [f32; 3], rd: [f32; 3], lo: [f32; 3], hi: [f32; 3], best: f32) -> bool {
        let parallel = rd.map(|d| d.abs() < 1e-20);
        let denom: [f32; 3] = std::array::from_fn(|k| if parallel[k] { 1.0 } else { rd[k] });
        let t0: [f32; 3] = std::array::from_fn(|k| (lo[k] - ro[k]) / denom[k]);
        let t1: [f32; 3] = std::array::from_fn(|k| (hi[k] - ro[k]) / denom[k]);
        let lower: [f32; 3] = std::array::from_fn(|k| {
            if parallel[k] {
                0.001
            } else {
                t0[k].min(t1[k])
            }
        });
        let upper: [f32; 3] = std::array::from_fn(|k| {
            if parallel[k] {
                best
            } else {
                t0[k].max(t1[k])
            }
        });
        let near = 0.001_f32.max(lower[0].max(lower[1].max(lower[2])));
        let far = best.min(upper[0].min(upper[1].min(upper[2])));
        let overlap = !parallel
            .iter()
            .enumerate()
            .any(|(k, &p)| p && (ro[k] < lo[k] || ro[k] > hi[k]));
        overlap && near <= far
    }

    pub(crate) fn harness_cpu_legacy_query(
        data: &[f32],
        nodes: usize,
        tri_base: usize,
        ro: [f32; 3],
        rd: [f32; 3],
        max_dist: f32,
        stop_on_hit: bool,
    ) -> f32 {
        let mut node = 0_usize;
        let mut best = max_dist;
        let mut found = false;
        while node < nodes {
            let b = tri_base - nodes * 8 + node * 8;
            let lo = [data[b], data[b + 1], data[b + 2]];
            let hi = [data[b + 4], data[b + 5], data[b + 6]];
            if !slab_enter(ro, rd, lo, hi, best) {
                node = data[b + 3] as usize;
                continue;
            }
            let tri = data[b + 7] as i32;
            if tri >= 0 {
                let t = tri_base + tri as usize * 16;
                let a = [data[t], data[t + 1], data[t + 2]];
                let c = [data[t + 3], data[t + 4], data[t + 5]];
                let d = [data[t + 6], data[t + 7], data[t + 8]];
                let hit = intersect_triangle_cpu(ro, rd, a, c, d);
                if hit > 0.0 && hit < best {
                    if stop_on_hit {
                        return hit;
                    }
                    best = hit;
                    found = true;
                }
            }
            node += 1;
        }
        if found {
            best
        } else {
            -1.0
        }
    }

    pub(crate) fn harness_cpu_indexed_query(
        buf: &IndexedGpuBuffers,
        ro: [f32; 3],
        rd: [f32; 3],
        max_dist: f32,
        stop_on_hit: bool,
    ) -> f32 {
        let nodes = buf.node_count as usize;
        let mut node = 0_usize;
        let mut best = max_dist;
        let mut found = false;
        while node < nodes {
            let a = node * 6;
            let lo = [buf.node_aabb[a], buf.node_aabb[a + 1], buf.node_aabb[a + 2]];
            let hi = [
                buf.node_aabb[a + 3],
                buf.node_aabb[a + 4],
                buf.node_aabb[a + 5],
            ];
            if !slab_enter(ro, rd, lo, hi, best) {
                node = buf.escapes[node] as usize;
                continue;
            }
            let tri = buf.leaf_tri[node] as i32;
            if tri >= 0 {
                let i0 = buf.indices[tri as usize * 3] as usize;
                let i1 = buf.indices[tri as usize * 3 + 1] as usize;
                let i2 = buf.indices[tri as usize * 3 + 2] as usize;
                let v0 = [
                    buf.render_rel[i0 * 3],
                    buf.render_rel[i0 * 3 + 1],
                    buf.render_rel[i0 * 3 + 2],
                ];
                let v1 = [
                    buf.render_rel[i1 * 3],
                    buf.render_rel[i1 * 3 + 1],
                    buf.render_rel[i1 * 3 + 2],
                ];
                let v2 = [
                    buf.render_rel[i2 * 3],
                    buf.render_rel[i2 * 3 + 1],
                    buf.render_rel[i2 * 3 + 2],
                ];
                let hit = intersect_triangle_cpu(ro, rd, v0, v1, v2);
                if hit > 0.0 && hit < best {
                    if stop_on_hit {
                        return hit;
                    }
                    best = hit;
                    found = true;
                }
            }
            node += 1;
        }
        if found {
            best
        } else {
            -1.0
        }
    }

    pub(crate) fn harness_cpu_expectations(
        legacy: &[f32],
        indexed: &IndexedGpuBuffers,
        nodes: usize,
        tri_base: usize,
        probes: &[IndexedRayProbe],
    ) -> Vec<[f32; 4]> {
        probes
            .iter()
            .map(|p| {
                let ro = [p.ro[0], p.ro[1], p.ro[2]];
                let rd = [p.rd[0], p.rd[1], p.rd[2]];
                let max = p.ro[3];
                let leg_nearest = harness_cpu_legacy_query(legacy, nodes, tri_base, ro, rd, max, false);
                let leg_any = harness_cpu_legacy_query(legacy, nodes, tri_base, ro, rd, max, true);
                let idx_nearest =
                    harness_cpu_indexed_query(indexed, ro, rd, max, false);
                let idx_any = harness_cpu_indexed_query(indexed, ro, rd, max, true);
                assert_eq!(leg_nearest.to_bits(), idx_nearest.to_bits());
                assert_eq!(leg_any.to_bits(), idx_any.to_bits());
                [
                    if leg_nearest > 0.0 { 1.0 } else { 0.0 },
                    leg_nearest,
                    if leg_any > 0.0 { 1.0 } else { 0.0 },
                    leg_any,
                ]
            })
            .collect()
    }
}

#[cfg(test)]
pub(crate) mod indexed_bvh_query_harness {
    pub(crate) use super::indexed_bvh_cpu_oracle::{
        harness_baked_v5_fixture_line_events, harness_baked_v5_fixture_rays,
        harness_baked_v5_gpu_fixture_windows, harness_build_indexed, harness_cpu_expectations,
        harness_cpu_indexed_query, harness_cpu_legacy_query, harness_fill_indexed_dynamic_contiguous,
        harness_layered_mesh, harness_legacy_data, harness_load_baked_v5_fixture,
        harness_pack_indexed, harness_pack_indexed_shared, harness_posed_bounds, harness_ray_probes,
        harness_refit_indexed, harness_refit_indexed_dynamic, harness_try_fixture_directory,
        indexed_dynamic_word_count, BAKED_V5_DYNAMIC_BYTES, BAKED_V5_GPU_FIXTURE_CASES,
        IndexedGpuBuffers, IndexedLineEventProbe, IndexedRayProbe, INDEXED_SHADOW_BVH_TAG,
    };
}
