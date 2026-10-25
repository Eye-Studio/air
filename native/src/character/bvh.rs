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
}
