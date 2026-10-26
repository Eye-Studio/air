//! Browser follow-camera OBB policy; all queries stay in scene-local f64 space.
use crate::{math::Vec3, scene::BoxInstance};

pub(super) const RADIUS: f64 = 0.18;
fn vector(v: [f32; 3]) -> Vec3 {
    Vec3::new(v[0] as f64, v[1] as f64, v[2] as f64)
}
fn axes(b: &BoxInstance) -> [Vec3; 3] {
    [vector(b.axis_x), vector(b.axis_y), vector(b.axis_z)]
}
fn blocks(b: &BoxInstance) -> bool {
    b.material_type >= 1.
        || (b.half.into_iter().fold(0_f32, f32::max) >= 2.5
            && (b.half[1] >= 1. || b.half[0].min(b.half[2]) >= 1.))
}
fn ray_box(origin: Vec3, direction: Vec3, b: &BoxInstance) -> Option<f64> {
    let offset = origin.sub(vector(b.center));
    let mut near = f64::NEG_INFINITY;
    let mut far = f64::INFINITY;
    for (i, axis) in axes(b).into_iter().enumerate() {
        let o = offset.dot(axis);
        let d = direction.dot(axis);
        let half = b.half[i] as f64 + RADIUS;
        if d.abs() < 1e-6 {
            if o.abs() > half {
                return None;
            }
            continue;
        }
        let a = (-half - o) / d;
        let z = (half - o) / d;
        near = near.max(a.min(z));
        far = far.min(a.max(z));
        if near > far {
            return None;
        }
    }
    let hit = if near > 0.001 { near } else { far };
    (hit > 0.001).then_some(hit)
}

pub(super) fn pull_back(anchor: Vec3, desired: Vec3, boxes: &[BoxInstance]) -> Vec3 {
    let delta = desired.sub(anchor);
    let distance = delta.length();
    if distance <= 1e-5 {
        return desired;
    }
    let direction = delta.scale(1. / distance);
    let hit = boxes
        .iter()
        .filter(|b| blocks(b))
        .filter_map(|b| ray_box(anchor, direction, b))
        .filter(|t| *t > 0.05)
        .fold(distance, f64::min);
    let safe = if hit < distance - 1e-4 {
        (hit - RADIUS * 1.35).min(distance).max(0.02)
    } else {
        distance
    };
    anchor.add(direction.scale(safe))
}

pub(super) fn push_out(mut position: Vec3, boxes: &[BoxInstance]) -> Vec3 {
    for _ in 0..3 {
        let mut moved = false;
        for b in boxes.iter().filter(|b| blocks(b)) {
            let axes = axes(b);
            let offset = position.sub(vector(b.center));
            let local = axes.map(|axis| offset.dot(axis));
            let half = b.half.map(|h| h as f64 + RADIUS + 0.02);
            if (0..3).any(|i| local[i].abs() > half[i]) {
                continue;
            }
            let depth: [f64; 3] = std::array::from_fn(|i| half[i] - local[i].abs());
            let axis = if depth[0] <= depth[1] && depth[0] <= depth[2] {
                0
            } else if depth[1] <= depth[2] {
                1
            } else {
                2
            };
            let sign = if local[axis] >= 0. { 1. } else { -1. };
            position = position.add(axes[axis].scale(sign * half[axis] - local[axis]));
            moved = true;
        }
        if !moved {
            break;
        }
    }
    position
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wall() -> BoxInstance {
        BoxInstance {
            center: [2., 0., 0.],
            axis_x: [1., 0., 0.],
            axis_y: [0., 1., 0.],
            axis_z: [0., 0., 1.],
            half: [0.1, 1.5, 2.5],
            color: [1.; 3],
            reflectivity: 0.,
            roughness: 1.,
            material_type: 0.,
        }
    }
    #[test]
    fn wall_pulls_back_but_doorway_and_small_props_do_not() {
        let desired = Vec3::new(4., 0., 0.);
        let b = wall();
        let expected = 2. - b.half[0] as f64 - RADIUS - RADIUS * 1.35;
        assert!((pull_back(Vec3::ZERO, desired, &[b]).x - expected).abs() < 1e-12);
        let mut b = wall();
        b.half = [0.1, 0.5, 0.5];
        assert_eq!(pull_back(Vec3::ZERO, desired, &[b]).x, desired.x);
        assert_eq!(
            pull_back(Vec3::new(0., 0., 4.), Vec3::new(4., 0., 4.), &[wall()]).x,
            4.
        );
    }
    #[test]
    fn inside_and_rotated_obb_push_along_nearest_face() {
        let mut b = wall();
        b.axis_x = [0., 0., 1.];
        b.axis_z = [-1., 0., 0.];
        let position = vector(b.center);
        let out = push_out(position, &[b]);
        assert!((out.z - (0.1_f32 as f64 + RADIUS + 0.02)).abs() < 1e-12);
        assert_eq!(out.x, position.x);
    }
    #[test]
    fn coincident_anchor_is_finite_and_unmodified() {
        let p = Vec3::new(2., 0., 0.);
        assert_eq!(pull_back(p, p, &[wall()]).x, p.x);
    }

    #[test]
    fn actual_browser_obb_policy_matches_rotated_native_queries() {
        use std::{
            io::Write,
            process::{Command, Stdio},
        };
        let mut cases = Vec::new();
        let mut expected = Vec::new();
        for i in 0..128 {
            let mut b = wall();
            let angle = i as f64 * 0.137;
            b.axis_x = [angle.cos() as f32, 0., angle.sin() as f32];
            b.axis_z = [-angle.sin() as f32, 0., angle.cos() as f32];
            if i % 7 == 0 {
                b.half = [0.1, 0.5, 0.5];
            }
            if i % 11 == 0 {
                b.material_type = 1.;
            }
            let center = vector(b.center);
            let axis = vector(b.axis_x);
            let anchor = center.sub(axis.scale(if i % 3 == 0 { 0.05 } else { 2. }));
            let desired = center.add(axis.scale(if i % 5 == 0 { 0.02 } else { 3. }));
            let xyz = |v: Vec3| serde_json::json!({"x":v.x,"y":v.y,"z":v.z});
            cases.push(
                serde_json::json!({"anchor":xyz(anchor),"desired":xyz(desired),
                "box":{"type":"box","center":xyz(center),"axisX":xyz(vector(b.axis_x)),
                "axisY":xyz(vector(b.axis_y)),"axisZ":xyz(vector(b.axis_z)),
                "half":xyz(vector(b.half)),"materialType":b.material_type}}),
            );
            let pulled = pull_back(anchor, desired, std::slice::from_ref(&b));
            expected.push(push_out(pulled, &[b]));
        }
        let script = r#"
import fs from 'node:fs'; import vm from 'node:vm';
const app=fs.readFileSync('env/browser/app.js','utf8');
const source=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to));
const c=vm.createContext({window:{},Math});
vm.runInContext(fs.readFileSync('engine/collisions.js','utf8'),c);
vm.runInContext(`const intersectBoxJS=window.EngineCollisions.intersectBoxJS;
const PLAYER_INDEX=0,MAX_SPHERES=0,spheres=[],gravityBody={center:{},radius:1};
const intersectSphereJS=()=>-1,terrainPatch=null;let sceneObjects=[];
function keepCameraAboveTerrain(){};`+
source('function raySceneOcclusionDistance(', 'function enforceMinDistanceFromPoint(')+
source('function isFollowCameraBlocker(', 'function keepCameraAboveTerrain('),c);
const cases=JSON.parse(fs.readFileSync(0,'utf8'));
const output=cases.map(v=>{c.fixture=v;return vm.runInContext(
'sceneObjects=[fixture.box];resolveFollowCameraPosition(fixture.anchor,fixture.desired)',c)});
process.stdout.write(JSON.stringify(output));
"#;
        let mut command = Command::new("node");
        command
            .args(["--input-type=module", "-e", script])
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command.spawn().unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(serde_json::to_string(&cases).unwrap().as_bytes())
            .unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let actual: Vec<serde_json::Value> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(actual.len(), expected.len());
        for (i, (a, e)) in actual.iter().zip(expected).enumerate() {
            let a = Vec3::new(
                a["x"].as_f64().unwrap(),
                a["y"].as_f64().unwrap(),
                a["z"].as_f64().unwrap(),
            );
            assert!(
                a.sub(e).length() < 1e-10,
                "browser OBB case {i}: {a:?} != {e:?}"
            );
        }
    }
}
