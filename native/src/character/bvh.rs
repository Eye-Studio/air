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

/// Immutable GPU refit metadata matching `engine/character/shadow-gpu-plan.mjs`.
/// Built from the live native BVH; not a production consumer by itself.
#[derive(Clone, Debug)]
pub struct GpuRefitPlan {
    pub vertex_count: u32,
    pub tri_count: u32,
    pub node_count: u32,
    pub triangle_offset: u32,
    /// Packed indices (tri*3), leaf node ids (tri), then deepest-first reduce nodes.
    pub metadata: Vec<u32>,
    /// Reduction dispatches: (metadata offset, count), deepest first.
    pub levels: Vec<(u32, u32)>,
    /// Initial topology seed: escape @ +3, triangle @ +7; bounds left zero.
    pub topology: Vec<f32>,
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
    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
    }
    pub fn triangle_offset(&self) -> usize {
        self.nodes.len() * 8
    }
    pub fn indices(&self) -> &[u32] {
        &self.indices
    }

    /// Static metadata/topology for the shared GPU refit kernel. Depth capped at 32.
    pub fn gpu_refit_plan(&self, vertex_count: usize) -> Result<GpuRefitPlan, String> {
        let tri_count = self.triangle_count();
        let node_count = self.node_count();
        if tri_count == 0 {
            return Err("GPU refit plan requires triangles".into());
        }
        if tri_count > 131_072 {
            return Err(format!("triangle count {tri_count} exceeds max 131072"));
        }
        if vertex_count == 0 || vertex_count > (u32::MAX as usize / 5) {
            return Err("GPU refit plan vertex count invalid".into());
        }
        if node_count != tri_count * 2 - 1 {
            return Err(format!(
                "nodeCount {node_count} does not match 2*triCount-1 for triCount {tri_count}"
            ));
        }
        if self.indices.len() != tri_count * 3 {
            return Err("indices length must equal triCount*3".into());
        }
        for &idx in &self.indices {
            if idx as usize >= vertex_count {
                return Err(format!("index {idx} out of range for {vertex_count} vertices"));
            }
        }

        let mut depth_of = vec![-1i32; node_count];
        let mut tri_to_leaf = vec![-1i32; tri_count];
        let mut is_leaf = vec![false; node_count];
        let mut visited = 0usize;
        let mut pending = vec![(0usize, node_count, 0i32)];
        while let Some((node, end, depth)) = pending.pop() {
            if depth > 32 {
                return Err("GPU refit depth exceeds 32".into());
            }
            if node >= node_count || depth_of[node] >= 0 {
                return Err("node outside packet or duplicate visit".into());
            }
            depth_of[node] = depth;
            visited += 1;
            let escape = self.nodes[node].escape;
            if escape != end {
                return Err("node escape does not partition parent interval".into());
            }
            match self.nodes[node].triangle {
                Some(triangle) => {
                    if escape != node + 1 {
                        return Err("leaf escape must be node+1".into());
                    }
                    if triangle >= tri_count || tri_to_leaf[triangle] >= 0 {
                        return Err("out of range or duplicate leaf triangle".into());
                    }
                    tri_to_leaf[triangle] = node as i32;
                    is_leaf[node] = true;
                }
                None => {
                    if node + 1 >= end {
                        return Err("invalid internal node or missing left child".into());
                    }
                    let left = node + 1;
                    let right = self.nodes[left].escape;
                    if right <= left || right >= end {
                        return Err("invalid right child interval".into());
                    }
                    pending.push((right, end, depth + 1));
                    pending.push((left, right, depth + 1));
                }
            }
        }
        if visited != node_count {
            return Err("DFS did not cover every node exactly once".into());
        }
        for (t, leaf) in tri_to_leaf.iter().enumerate() {
            if *leaf < 0 {
                return Err(format!("triangle {t} has no leaf"));
            }
        }

        let max_depth = depth_of.iter().copied().max().unwrap_or(0);
        let mut by_depth: Vec<Vec<usize>> = vec![Vec::new(); (max_depth + 1) as usize];
        for (i, &depth) in depth_of.iter().enumerate() {
            if !is_leaf[i] {
                by_depth[depth as usize].push(i);
            }
        }
        let internal_count: usize = by_depth.iter().map(Vec::len).sum();
        if internal_count != node_count - tri_count {
            return Err("internal node count mismatch".into());
        }

        let meta_len = tri_count * 3 + tri_count + internal_count;
        let mut metadata = vec![0u32; meta_len];
        metadata[..self.indices.len()].copy_from_slice(&self.indices);
        for (t, leaf) in tri_to_leaf.iter().enumerate() {
            metadata[tri_count * 3 + t] = *leaf as u32;
        }

        let mut levels = Vec::new();
        let mut cursor = tri_count * 4;
        let mut pass_of = vec![-1i32; node_count];
        let mut pass = 0i32;
        for d in (0..=max_depth as usize).rev() {
            let nodes = &by_depth[d];
            if nodes.is_empty() {
                continue;
            }
            let offset = cursor;
            for &node in nodes {
                let left = node + 1;
                let right = self.nodes[left].escape;
                if !is_leaf[left] && pass_of[left] < 0 {
                    return Err(format!("left child {left} of {node} is not yet reduced"));
                }
                if !is_leaf[right] && pass_of[right] < 0 {
                    return Err(format!("right child {right} of {node} is not yet reduced"));
                }
                if !is_leaf[left] && pass_of[left] >= pass {
                    return Err(format!("left child {left} depends on same or later pass"));
                }
                if !is_leaf[right] && pass_of[right] >= pass {
                    return Err(format!("right child {right} depends on same or later pass"));
                }
                metadata[cursor] = node as u32;
                cursor += 1;
                pass_of[node] = pass;
            }
            levels.push((offset as u32, nodes.len() as u32));
            pass += 1;
        }

        let mut topology = vec![0.0f32; node_count * 8];
        for (i, node) in self.nodes.iter().enumerate() {
            topology[i * 8 + 3] = node.escape as f32;
            topology[i * 8 + 7] = node.triangle.map_or(-1.0, |t| t as f32);
        }

        Ok(GpuRefitPlan {
            vertex_count: vertex_count as u32,
            tri_count: tri_count as u32,
            node_count: node_count as u32,
            triangle_offset: (node_count * 8) as u32,
            metadata,
            levels,
            topology,
        })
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gpu_refit_plan_matches_binary_tree_shape() {
        let positions = [
            0., 0., 0., 1., 0., 0., 0., 1., 0., 2., 0., 0., 3., 0., 0., 2., 1., 0.,
        ];
        let indices = [0, 1, 2, 3, 4, 5];
        let bvh = Bvh::new(&positions, &indices);
        let plan = bvh.gpu_refit_plan(6).unwrap();
        assert_eq!(plan.tri_count, 2);
        assert_eq!(plan.node_count, 3);
        assert_eq!(plan.triangle_offset, 24);
        assert_eq!(plan.metadata[..6], indices);
        assert_eq!(plan.topology[7], -1.0);
        assert_eq!(plan.topology[3], 3.0);
        assert_eq!(plan.levels, vec![(8, 1)]);
        assert_eq!(plan.metadata[8], 0);
        let leaves = [plan.metadata[6], plan.metadata[7]];
        assert!(leaves.contains(&1) && leaves.contains(&2));
    }
}
