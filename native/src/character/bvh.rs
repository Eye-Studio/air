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
    #[test]
    #[ignore = "full-mesh CPU topology diagnostic; no GPU/performance acceptance"]
    fn posed_topology_lab_emitter_traversal_diagnostic() {
        fn sub(a: [f32;3], b: [f32;3]) -> [f32;3] { std::array::from_fn(|k| a[k]-b[k]) }
        fn dot(a: [f32;3], b: [f32;3]) -> f32 { a[0]*b[0]+a[1]*b[1]+a[2]*b[2] }
        fn cross(a: [f32;3], b: [f32;3]) -> [f32;3] {
            [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
        }
        // Scalar F32 reference of ray-character.js characterBvhQuery / intersectTriangle.
        // Count every visited node, including rejected slabs; any-hit exits immediately.
        fn query(bvh: &Bvh, ro: [f32;3], rd: [f32;3], limit: f32, any: bool) -> (f32,u64) {
            assert!(ro.iter().chain(rd.iter()).all(|v| v.is_finite()) && limit.is_finite());
            let (mut node,mut best,mut found,mut visits)=(0,limit,false,0);
            while node < bvh.node_count() {
                visits+=1;
                let b=node*8; let (mut near,mut far,mut overlap)=(0.001f32,best,true);
                for k in 0..3 {
                    let (lo,hi)=(bvh.data[b+k],bvh.data[b+4+k]);
                    let parallel=rd[k].abs()<1e-20;
                    let denominator=if parallel {1.} else {rd[k]};
                    let (t0,t1)=((lo-ro[k])/denominator,(hi-ro[k])/denominator);
                    near=near.max(if parallel {0.001} else {t0.min(t1)});
                    far=far.min(if parallel {best} else {t0.max(t1)});
                    overlap &= !parallel || (ro[k]>=lo && ro[k]<=hi);
                }
                if !overlap || near>far { node=bvh.data[b+3] as usize; continue; }
                if let Some(tri)=bvh.nodes[node].triangle {
                    let base=bvh.triangle_offset()+tri*16;
                    let a: [f32;3]=bvh.data[base..base+3].try_into().unwrap();
                    let c: [f32;3]=bvh.data[base+3..base+6].try_into().unwrap();
                    let d: [f32;3]=bvh.data[base+6..base+9].try_into().unwrap();
                    let (e1,e2)=(sub(c,a),sub(d,a)); let p=cross(rd,e2); let det=dot(e1,p);
                    if det.abs()>=1e-7 {
                        let inv=1./det; let tv=sub(ro,a); let u=dot(tv,p)*inv;
                        if u>=0. && u<=1. {
                            let q=cross(tv,e1); let v=dot(rd,q)*inv;
                            if v>=0. && u+v<=1. {
                                let t=dot(e2,q)*inv;
                                if t>0.001 && t<best {
                                    if any { return (t,visits); }
                                    best=t;found=true;
                                }
                            }
                        }
                    }
                }
                node+=1;
            }
            (if found {best} else {-1.},visits)
        }
        fn conservative(b: &Bvh) {
            for (i,n) in b.nodes.iter().enumerate() {
                assert!(b.data[i*8..i*8+8].iter().all(|v| v.is_finite()));
                assert!(n.escape>i && n.escape<=b.node_count());
                for k in 0..3 {
                    let (lo,hi)=(b.data[i*8+k],b.data[i*8+4+k]); assert!(lo<=hi);
                    if let Some(tri)=n.triangle {
                        for corner in 0..3 {
                            let p=b.data[b.triangle_offset()+tri*16+corner*3+k];
                            assert!(p>=lo && p<=hi);
                        }
                    } else {
                        for child in [i+1,b.nodes[i+1].escape] {
                            assert!(lo<=b.data[child*8+k] && hi>=b.data[child*8+4+k]);
                        }
                    }
                }
            }
        }
        let directory=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5");
        let character=Character::load(&directory).unwrap();
        assert_eq!(character.indices.len()/3,94800,"full authored triangle inventory");
        let scene=crate::scene::ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        let crate::scene::ActiveScene::LabRoom(lab)=scene else {unreachable!()};
        let feet=lab.render_origin.add(lab.player_center).sub(Vec3::new(0.,crate::player::RADIUS,0.));
        let model=frame::model(feet,lab.render_origin,Vec3::new(0.,1.,0.),Vec3::new(0.,0.,-1.)).unwrap();
        let mut pose=Pose::new(&character);let mut positions=Vec::new();
        pose.sample(&character,"idle",0.,true).unwrap();pose.positions(&character,&mut positions);
        let flat: Vec<f32>=positions.iter().flatten().copied().collect();
        let mut bind=Bvh::new(&character.positions,&character.indices);
        let mut posed=Bvh::new(&flat,&character.indices);
        assert!(bind.nodes.iter().zip(&posed.nodes).any(|(a,b)| a.triangle!=b.triangle),"distinct tested topology");
        for (clip,time,looping) in [("idle",0.371,true),("running",0.125,true),("jumping",0.2,false)] {
            pose.sample(&character,clip,time,looping).unwrap();pose.positions(&character,&mut positions);
            bind.refit(&positions,&character.uvs,&model);posed.refit(&positions,&character.uvs,&model);
            bits_equal(&bind.data[bind.triangle_offset()..],&posed.data[posed.triangle_offset()..],"identical full position/UV/pad tail");
            conservative(&bind);conservative(&posed);
            let (mut rays,mut positives,mut any_visits,mut nearest_visits)=(0,0,[0u64;2],[0u64;2]);
            // Actual authored Lab floor points around spawn -> five samples on each real line emitter.
            for z in -4..=4 { for x in -4..=4 { for light in &lab.line_lights { for sample in 0..5 {
                let ro=[lab.player_center.x as f32+x as f32*0.25,0.001,lab.player_center.z as f32+z as f32*0.25];
                let target=std::array::from_fn(|k| light.p0[k]+(light.p1[k]-light.p0[k])*(sample as f32+0.5)/5.);
                let delta=sub(target,ro);let distance=dot(delta,delta).sqrt();
                let rd=delta.map(|v|v/distance);
                let qa=query(&bind,ro,rd,distance,true);let qb=query(&posed,ro,rd,distance,true);
                let na=query(&bind,ro,rd,distance,false);let nb=query(&posed,ro,rd,distance,false);
                assert_eq!(qa.0>0.,qb.0>0.,"{clip} any-hit ray {rays}");
                assert_eq!(qa.0>0.,na.0>0.);assert_eq!(qb.0>0.,nb.0>0.);
                assert_eq!(na.0.to_bits(),nb.0.to_bits(),"{clip} nearest ray {rays}");
                rays+=1;positives+=usize::from(qa.0>0.);
                any_visits[0]+=qa.1;any_visits[1]+=qb.1;nearest_visits[0]+=na.1;nearest_visits[1]+=nb.1;
            }}}}
            assert!(positives>0 && positives<rays,"nonvacuous occluded/unoccluded rays");
            println!("CPU topology diagnostic clip={clip} time={time} triangles={} nodes={} rays={rays} hits={positives} anyVisits_bind_posed={any_visits:?} nearestVisits_bind_posed={nearest_visits:?}; no GPU gain claim",character.indices.len()/3,bind.node_count());
        }
    }

}
