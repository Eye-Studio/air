//! Animation and skinning in model space; planet placement belongs to the host.
use super::Character;

type Matrix = [f64; 16];

#[derive(Clone, Debug)]
pub struct ClipSample {
    pub name: String,
    pub seconds: f64,
    pub weight: f64,
    pub looping: bool,
}

fn multiply(a: &Matrix, b: &Matrix) -> Matrix {
    let mut result = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            result[c * 4 + r] = (0..4).map(|k| a[k * 4 + r] * b[c * 4 + k]).sum();
        }
    }
    result
}

fn compose(p: [f64; 3], q: [f64; 4], s: [f64; 3]) -> Matrix {
    let [x, y, z, w] = q;
    [
        (1.0 - 2.0 * (y * y + z * z)) * s[0],
        2.0 * (x * y + z * w) * s[0],
        2.0 * (x * z - y * w) * s[0],
        0.0,
        2.0 * (x * y - z * w) * s[1],
        (1.0 - 2.0 * (x * x + z * z)) * s[1],
        2.0 * (y * z + x * w) * s[1],
        0.0,
        2.0 * (x * z + y * w) * s[2],
        2.0 * (y * z - x * w) * s[2],
        (1.0 - 2.0 * (x * x + y * y)) * s[2],
        0.0,
        p[0],
        p[1],
        p[2],
        1.0,
    ]
}

fn slerp(a: [f64; 4], mut b: [f64; 4], t: f64) -> [f64; 4] {
    let mut dot: f64 = (0..4).map(|i| a[i] * b[i]).sum();
    if dot < 0.0 {
        b = b.map(|v| -v);
        dot = -dot;
    }
    let (u, v) = if dot > 0.999999 {
        (1.0 - t, t)
    } else {
        let angle = dot.clamp(-1.0, 1.0).acos();
        (
            ((1.0 - t) * angle).sin() / angle.sin(),
            (t * angle).sin() / angle.sin(),
        )
    };
    let mut q = std::array::from_fn::<_, 4, _>(|i| a[i] * u + b[i] * v);
    let length = q.iter().map(|v| v * v).sum::<f64>().sqrt();
    for v in &mut q {
        *v /= length;
    }
    q
}

pub struct Pose {
    world: Vec<Matrix>,
    skin: Vec<Matrix>,
}

impl Pose {
    pub fn new(character: &Character) -> Self {
        Self {
            world: vec![[0.0; 16]; character.asset.nodes.len()],
            skin: vec![[0.0; 16]; character.asset.skeleton.len()],
        }
    }

    /// Samples a clip without accumulating error. Looping is explicit for jump clips.
    pub fn sample(
        &mut self,
        character: &Character,
        name: &str,
        seconds: f64,
        looping: bool,
    ) -> Result<(), String> {
        self.sample_blended(
            character,
            &[ClipSample {
                name: name.into(),
                seconds,
                weight: 1.0,
                looping,
            }],
        )
    }

    /// Blend local TRS before hierarchy evaluation, never skinned vertices/matrices.
    pub fn sample_blended(
        &mut self,
        character: &Character,
        samples: &[ClipSample],
    ) -> Result<(), String> {
        let asset = &character.asset;
        if self.world.len() != asset.nodes.len() || self.skin.len() != asset.skeleton.len() {
            return Err("Pose belongs to a different skeleton".into());
        }
        let mut transforms: Vec<_> = asset
            .nodes
            .iter()
            .map(|n| {
                (
                    n.position.map(f64::from),
                    n.quaternion.map(f64::from),
                    n.scale.map(f64::from),
                )
            })
            .collect();
        let rest = transforms.clone();
        // Weights belong to properties: a clip without a track must not dilute it.
        let mut weights = vec![[0.0_f64; 3]; asset.nodes.len()];
        for sample in samples {
            if !sample.seconds.is_finite() || !sample.weight.is_finite() || sample.weight < 0.0 {
                return Err("Invalid animation sample".into());
            }
            let clip = asset
                .animations
                .get(&sample.name)
                .ok_or_else(|| format!("Unknown animation: {}", sample.name))?;
            if sample.weight == 0.0 {
                continue;
            }
            let time = if sample.looping {
                sample.seconds.rem_euclid(clip.duration as f64)
            } else {
                sample.seconds.clamp(0.0, clip.duration as f64)
            };
            for track in &clip.tracks {
                let last = track.times.len() - 1;
                let right = track
                    .times
                    .partition_point(|&v| (v as f64) <= time)
                    .min(last);
                let left = right.saturating_sub(1);
                let start = track.times[left] as f64;
                let end = track.times[right] as f64;
                let t = if end > start {
                    ((time - start) / (end - start)).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let transform = &mut transforms[track.node];
                let property = match track.property.as_str() {
                    "position" => 0,
                    "quaternion" => 1,
                    _ => 2,
                };
                let total = &mut weights[track.node][property];
                let first = *total == 0.0;
                *total += sample.weight;
                let mix = sample.weight / *total;
                if track.property == "quaternion" {
                    let a = std::array::from_fn(|i| track.values[left * 4 + i] as f64);
                    let b = std::array::from_fn(|i| track.values[right * 4 + i] as f64);
                    let value = slerp(a, b, t);
                    transform.1 = if first {
                        value
                    } else {
                        slerp(transform.1, value, mix)
                    };
                } else {
                    let value = std::array::from_fn(|i| {
                        let a = track.values[left * 3 + i] as f64;
                        a + (track.values[right * 3 + i] as f64 - a) * t
                    });
                    if track.property == "position" {
                        transform.0 = if first {
                            value
                        } else {
                            std::array::from_fn(|i| {
                                transform.0[i] + (value[i] - transform.0[i]) * mix
                            })
                        };
                    } else {
                        transform.2 = if first {
                            value
                        } else {
                            std::array::from_fn(|i| {
                                transform.2[i] + (value[i] - transform.2[i]) * mix
                            })
                        };
                    }
                }
            }
        }
        // Three's normal blending fills unclaimed weight with the original pose.
        for (i, (p, q, s)) in transforms.iter_mut().enumerate() {
            let [wp, wq, ws] = weights[i].map(|w| w.min(1.0));
            *p = std::array::from_fn(|k| rest[i].0[k] + (p[k] - rest[i].0[k]) * wp);
            *q = slerp(rest[i].1, *q, wq);
            *s = std::array::from_fn(|k| rest[i].2[k] + (s[k] - rest[i].2[k]) * ws);
        }
        for (i, &(p, q, s)) in transforms.iter().enumerate() {
            let local = compose(p, q, s);
            self.world[i] = if asset.nodes[i].parent < 0 {
                local
            } else {
                multiply(&self.world[asset.nodes[i].parent as usize], &local)
            };
        }
        // Attached bind mode cancels meshWorld * inverse(meshWorld). Retaining
        // the root hierarchy here gives model-space meters, not FBX centimeters.
        let bind = asset.mesh.bind_matrix.map(f64::from);
        for (i, bone) in asset.skeleton.iter().enumerate() {
            self.skin[i] = multiply(
                &multiply(
                    &self.world[bone.node],
                    &bone.inverse_bind_matrix.map(f64::from),
                ),
                &bind,
            );
        }
        Ok(())
    }

    /// Share influence reads without changing either stream's arithmetic order.
    pub fn positions_and_normals(
        &self,
        character: &Character,
        positions: &mut Vec<[f32; 3]>,
        normals: &mut Vec<[f32; 3]>,
    ) {
        assert_eq!(character.positions.len(), character.normals.len());
        let count = character.positions.len() / 3;
        positions.resize(count, [0.0; 3]);
        normals.resize(count, [0.0; 3]);
        for i in 0..count {
            let p = &character.positions[i * 3..i * 3 + 3];
            let n = &character.normals[i * 3..i * 3 + 3];
            let mut point = [0.0; 3];
            let mut normal = [0.0; 3];
            for j in 0..4 {
                let weight = character.skin_weights[i * 4 + j] as f64;
                if weight == 0.0 {
                    continue;
                }
                let m = &self.skin[character.skin_indices[i * 4 + j] as usize];
                for r in 0..3 {
                    point[r] += weight
                        * (m[r] * p[0] as f64
                            + m[4 + r] * p[1] as f64
                            + m[8 + r] * p[2] as f64
                            + m[12 + r]);
                    normal[r] += weight
                        * (m[r] * n[0] as f64 + m[4 + r] * n[1] as f64 + m[8 + r] * n[2] as f64);
                }
            }
            positions[i] = point.map(|v| v as f32);
            let length = normal.iter().map(|v| v * v).sum::<f64>().sqrt();
            normals[i] = if length > 1e-20 {
                normal.map(|v| (v / length) as f32)
            } else {
                [0.0; 3]
            };
        }
    }

    pub fn positions(&self, character: &Character, output: &mut Vec<[f32; 3]>) {
        output.resize(character.positions.len() / 3, [0.0; 3]);
        for (i, out) in output.iter_mut().enumerate() {
            let p = &character.positions[i * 3..i * 3 + 3];
            let mut result = [0.0; 3];
            for j in 0..4 {
                let weight = character.skin_weights[i * 4 + j] as f64;
                if weight == 0.0 {
                    continue;
                }
                let m = &self.skin[character.skin_indices[i * 4 + j] as usize];
                for r in 0..3 {
                    result[r] += weight
                        * (m[r] * p[0] as f64
                            + m[4 + r] * p[1] as f64
                            + m[8 + r] * p[2] as f64
                            + m[12 + r]);
                }
            }
            *out = result.map(|v| v as f32);
        }
    }

    /// Same linear-blend direction transform as the browser's CPU skinning.
    pub fn normals(&self, character: &Character, output: &mut Vec<[f32; 3]>) {
        output.resize(character.normals.len() / 3, [0.0; 3]);
        for (i, out) in output.iter_mut().enumerate() {
            let n = &character.normals[i * 3..i * 3 + 3];
            let mut result = [0.0; 3];
            for j in 0..4 {
                let weight = character.skin_weights[i * 4 + j] as f64;
                if weight == 0.0 {
                    continue;
                }
                let m = &self.skin[character.skin_indices[i * 4 + j] as usize];
                for r in 0..3 {
                    result[r] += weight
                        * (m[r] * n[0] as f64 + m[4 + r] * n[1] as f64 + m[8 + r] * n[2] as f64);
                }
            }
            let length = result.iter().map(|v| v * v).sum::<f64>().sqrt();
            *out = if length > 1e-20 {
                result.map(|v| (v / length) as f32)
            } else {
                [0.0; 3]
            };
        }
    }
}

#[cfg(test)]
#[path = "pose_fusion_tests.rs"]
mod fusion_tests;

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(serde::Deserialize)]
    struct Reference {
        name: String,
        seconds: f64,
        vertices: Vec<Vertex>,
    }
    #[derive(serde::Deserialize)]
    struct Vertex {
        index: usize,
        position: [f64; 3],
        normal: [f64; 3],
    }

    #[test]
    fn all_clips_match_three_reference_positions() {
        let directory =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5");
        let character = Character::load(&directory).unwrap();
        let references: Vec<Reference> =
            serde_json::from_slice(&std::fs::read(directory.join("reference-poses.json")).unwrap())
                .unwrap();
        assert_eq!(references.len(), 18);
        let mut pose = Pose::new(&character);
        let mut output = Vec::new();
        let mut normals = Vec::new();
        for reference in references {
            pose.sample(&character, &reference.name, reference.seconds, true)
                .unwrap();
            pose.positions(&character, &mut output);
            pose.normals(&character, &mut normals);
            for vertex in reference.vertices {
                let normal_error = (0..3)
                    .map(|i| (normals[vertex.index][i] as f64 - vertex.normal[i]).powi(2))
                    .sum::<f64>()
                    .sqrt();
                assert!(
                    normal_error < 0.00002,
                    "{} vertex {} normal error {}",
                    reference.name,
                    vertex.index,
                    normal_error
                );
                let error = (0..3)
                    .map(|i| (output[vertex.index][i] as f64 - vertex.position[i]).powi(2))
                    .sum::<f64>()
                    .sqrt();
                assert!(
                    error < 0.00002,
                    "{} @ {} vertex {}: {} meters",
                    reference.name,
                    reference.seconds,
                    vertex.index,
                    error
                );
            }
        }
    }
    #[test]
    fn shortest_quaternion_arc_and_translation() {
        let q = slerp([0.0, 0.0, 0.0, 1.0], [0.0, 0.0, 0.0, -1.0], 0.5);
        assert_eq!(q, [0.0, 0.0, 0.0, 1.0]);
        let a = compose([1.0, 2.0, 3.0], q, [2.0; 3]);
        let b = compose([4.0, 5.0, 6.0], q, [1.0; 3]);
        let c = multiply(&a, &b);
        assert_eq!(&c[12..15], &[9.0, 12.0, 15.0]);
    }
}
