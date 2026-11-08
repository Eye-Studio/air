//! Stackless, refittable full-mesh shadow BVH. All positions are render-relative.
//! Node = lo.xyz, escape index, hi.xyz, triangle index (-1 for internal).
//! Triangles follow nodes, with the existing 16-float position/UV ABI.
pub struct Bvh {
    nodes: Vec<Node>,
    indices: Vec<u32>,
    transformed: Vec<[f32; 3]>,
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
            transformed: vec![[0.0; 3]; positions.len() / 3],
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
        self.transformed.resize(positions.len(), [0.0; 3]);
        // Preserve the exact old F32 expression, but evaluate it once per posed
        // vertex rather than once per indexed triangle corner. No pose caching.
        for (out, p) in self.transformed.iter_mut().zip(positions) {
            for k in 0..3 {
                out[k] = model[12 + k] + model[k] * p[0] + model[4 + k] * p[1] + model[8 + k] * p[2];
            }
        }
        for (i, tri) in self.indices.chunks_exact(3).enumerate() {
            for (slot, index) in tri.iter().enumerate() {
                self.data[base + i * 16 + slot * 3..base + i * 16 + slot * 3 + 3]
                    .copy_from_slice(&self.transformed[*index as usize]);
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
    use crate::character::{Character, pose::Pose, frame};
    use crate::math::Vec3;

    // Frozen pre-optimization refit. Keep the repeated transforms and complete
    // UV/metadata/bounds writes independent of the optimized implementation.
    fn old_refit(bvh: &mut Bvh, positions: &[[f32; 3]], uvs: &[f32], model: &[f32]) {
        let base = bvh.triangle_offset();
        for (i, tri) in bvh.indices.chunks_exact(3).enumerate() {
            for (slot, index) in tri.iter().enumerate() {
                let p = positions[*index as usize];
                for k in 0..3 {
                    bvh.data[base + i * 16 + slot * 3 + k] =
                        model[12 + k] + model[k] * p[0] + model[4 + k] * p[1] + model[8 + k] * p[2];
                }
                bvh.data[base + i * 16 + 9 + slot * 2..base + i * 16 + 11 + slot * 2]
                    .copy_from_slice(&uvs[*index as usize * 2..*index as usize * 2 + 2]);
            }
        }
        for i in (0..bvh.nodes.len()).rev() {
            let node = &bvh.nodes[i];
            bvh.data[i * 8 + 3] = node.escape as f32;
            bvh.data[i * 8 + 7] = node.triangle.map_or(-1.0, |t| t as f32);
            for k in 0..3 {
                let (lo, hi) = if let Some(t) = node.triangle {
                    let values = [
                        bvh.data[base + t * 16 + k],
                        bvh.data[base + t * 16 + 3 + k],
                        bvh.data[base + t * 16 + 6 + k],
                    ];
                    (
                        values.into_iter().fold(f32::INFINITY, f32::min) - 0.0001,
                        values.into_iter().fold(f32::NEG_INFINITY, f32::max) + 0.0001,
                    )
                } else {
                    let left = i + 1;
                    let right = bvh.nodes[left].escape;
                    (
                        bvh.data[left * 8 + k].min(bvh.data[right * 8 + k]),
                        bvh.data[left * 8 + 4 + k].max(bvh.data[right * 8 + 4 + k]),
                    )
                };
                bvh.data[i * 8 + k] = lo;
                bvh.data[i * 8 + 4 + k] = hi;
            }
        }
    }
    fn bits_equal(a: &[f32], b: &[f32], label: &str) {
        assert_eq!(a.len(),b.len());
        for (i,(a,b)) in a.iter().zip(b).enumerate() {
            assert_eq!(a.to_bits(),b.to_bits(),"{label}: packet word {i}");
        }
    }
    fn identity() -> [f32;16] {
        [1.,0.,0.,0.,0.,1.,0.,0.,0.,0.,1.,0.,0.,0.,0.,1.]
    }

    #[test]
    fn full_cooked_idle_running_packets_match_old_refit_bits_for_root_and_camera_changes() {
        let directory=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5");
        let character=Character::load(&directory).expect("Actual cooked character required");
        let mut optimized=Bvh::new(&character.positions,&character.indices);
        let mut reference=Bvh::new(&character.positions,&character.indices);
        let scratch_pointer=optimized.transformed.as_ptr();let scratch_capacity=optimized.transformed.capacity();
        let mut pose=Pose::new(&character);let mut positions=Vec::new();
        let up=Vec3::new(0.2,0.97,-0.1).normalize();
        let feet=Vec3::new(1e9+0.125,-1e9+4.,1e9-0.25);
        let models=[identity(),
            frame::model(feet,feet.add(Vec3::new(0.5,2.,-4.)),up,Vec3::new(0.8,0.,-0.6)).unwrap(),
            frame::model(feet,feet.add(Vec3::new(-7.125,2.25,3.5)),up,Vec3::new(-0.3,0.2,0.9)).unwrap()];
        for (clip,time) in [("idle",0.),("idle",0.371),("running",0.125),("running",0.733)] {
            pose.sample(&character,clip,time,true).unwrap();pose.positions(&character,&mut positions);
            let before=positions.clone();
            for (m,model) in models.iter().enumerate() {
                optimized.refit(&positions,&character.uvs,model);
                old_refit(&mut reference,&positions,&character.uvs,model);
                bits_equal(&reference.data,&optimized.data,&format!("{clip}/{time}/model{m}"));
                assert_eq!(optimized.node_count(),reference.node_count());
                assert_eq!(optimized.triangle_offset(),reference.triangle_offset());
                assert_eq!(optimized.transformed.as_ptr(),scratch_pointer);
                assert_eq!(optimized.transformed.capacity(),scratch_capacity);
            }
            assert_eq!(positions,before,"Refit must not mutate or retain caller pose storage");
        }
    }

    #[test]
    fn shared_vertices_changed_poses_unused_vertices_and_signed_zero_have_no_stale_aliases() {
        let original=[-0.,0.,0., 1.,0.,0., 0.,1.,0., 0.,0.,1., 99.,99.,99.];
        let indices=[0,1,2, 0,2,3, 0,3,1];
        let mut optimized=Bvh::new(&original,&indices);let mut reference=Bvh::new(&original,&indices);
        let mut positions=original.chunks_exact(3).map(|p|[p[0],p[1],p[2]]).collect::<Vec<_>>();
        let mut uvs=vec![0.,-0., 1.,0., 0.,1., 1.,1., 0.5,0.5];let mut model=identity();
        let pointer=optimized.transformed.as_ptr();let capacity=optimized.transformed.capacity();
        for case in 0..5 {
            match case {
                1=>{positions[0]=[0.125,-0.,-0.25];uvs[0]=0.75;},
                2=>{positions[2]=[-2.,1.5,0.25];model[12]=1000.125;},
                3=>{positions[4]=[f32::NAN,f32::INFINITY,-1e30];},
                4=>{positions[0]=[-0.,0.,0.];model=identity();},_=>{},
            }
            // Public packet mutation must still be repaired exactly as before;
            // triangle padding is intentionally preserved, not newly rewritten.
            optimized.data.fill(0.03125);reference.data.fill(0.03125);
            let before=positions.iter().flatten().map(|v|v.to_bits()).collect::<Vec<_>>();
            optimized.refit(&positions,&uvs,&model);old_refit(&mut reference,&positions,&uvs,&model);
            bits_equal(&reference.data,&optimized.data,&format!("repeat{case}"));
            assert_eq!(positions.iter().flatten().map(|v|v.to_bits()).collect::<Vec<_>>(),before);
            assert!(optimized.data.iter().all(|v|v.is_finite()),"Unused vertex must not contaminate the packet");
            assert_eq!(optimized.transformed.as_ptr(),pointer);assert_eq!(optimized.transformed.capacity(),capacity);
            let snapshot=optimized.data.clone();positions[1][0]+=0.125;
            bits_equal(&snapshot,&optimized.data,"Caller mutation must not alias packet");
        }
        // A larger caller stream is accepted just as before; one resize may grow
        // scratch, then subsequent refits reuse that allocation.
        positions.push([3.,4.,5.]);optimized.refit(&positions,&uvs,&model);
        old_refit(&mut reference,&positions,&uvs,&model);bits_equal(&reference.data,&optimized.data,"grown unused stream");
        let pointer=optimized.transformed.as_ptr();positions.pop();
        optimized.refit(&positions,&uvs,&model);old_refit(&mut reference,&positions,&uvs,&model);
        bits_equal(&reference.data,&optimized.data,"shrunk stream");assert_eq!(optimized.transformed.as_ptr(),pointer);
    }
}
