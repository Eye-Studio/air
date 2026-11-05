//! CPU visibility for host-side lights; geometry stays in scene-local f64 space.
use super::{ActiveScene, BoxInstance};
use crate::math::Vec3;

fn vector(v: [f32; 3]) -> Vec3 {
    Vec3::new(v[0] as f64, v[1] as f64, v[2] as f64)
}

pub(crate) fn ray_box(origin: Vec3, direction: Vec3, b: &BoxInstance, inflate: f64) -> Option<f64> {
    let offset = origin.sub(vector(b.center));
    let mut near = f64::NEG_INFINITY;
    let mut far = f64::INFINITY;
    for (i, axis) in [b.axis_x, b.axis_y, b.axis_z]
        .map(vector)
        .into_iter()
        .enumerate()
    {
        let o = offset.dot(axis);
        let d = direction.dot(axis);
        let half = b.half[i] as f64 + inflate;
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

fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = ((x - a) / (b - a)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

pub(crate) fn sun_visibility_with_positions(
    scene: &ActiveScene,
    position: Vec3,
    direction: Vec3,
    angular_radius: f64,
    sphere_positions: Option<&[Vec3]>,
) -> Result<f64, String> {
    let (boxes, spheres) = match scene {
        ActiveScene::Planet(p) => (&p.boxes, &p.spheres),
        ActiveScene::LabRoom(p) => (&p.boxes, &p.spheres),
    };
    let local = position.sub(scene.render_origin());
    if let Some(positions) = sphere_positions {
        if positions.len() != spheres.len()
            || positions
                .iter()
                .any(|p| !p.x.is_finite() || !p.y.is_finite() || !p.z.is_finite())
        {
            return Err(
                "Character visibility requires the complete finite physics sphere snapshot".into(),
            );
        }
    }
    if boxes
        .iter()
        .any(|b| ray_box(local, direction, b, 0.).is_some())
    {
        return Ok(0.);
    }
    let sun_radius = angular_radius.max(0.0005);
    let mut visible = 1.;
    for (i, sphere) in spheres.iter().enumerate() {
        let center = sphere_positions.map_or_else(
            || vector(sphere.center),
            |p| p[i].sub(scene.render_origin()),
        );
        let delta = center.sub(local);
        let distance = delta.length().max(1e-6);
        let radius = sphere.radius as f64;
        if distance <= radius * 1.02 {
            continue;
        }
        let facing = delta.scale(1. / distance).dot(direction);
        if facing <= 0. {
            continue;
        }
        let sphere_angle = (radius / distance).clamp(0., 0.999).asin();
        let separation = facing.clamp(-1., 1.).acos();
        visible *= smoothstep(
            sphere_angle - sun_radius,
            sphere_angle + sun_radius,
            separation,
        );
    }
    if let ActiveScene::Planet(p) = scene {
        let delta = p.body_center.sub(position);
        let distance = delta.length().max(1e-6);
        if distance > p.body_radius * 0.25 {
            let body_angle = (p.body_radius / distance).clamp(0., 1.).asin();
            let separation = delta
                .scale(1. / distance)
                .dot(direction)
                .clamp(-1., 1.)
                .acos();
            let soft = (angular_radius * 1.35).max(0.001);
            visible *= smoothstep(body_angle - soft, body_angle + soft, separation);
        }
    }
    Ok(visible)
}

#[cfg(test)]
fn sun_visibility(
    scene: &ActiveScene,
    position: Vec3,
    direction: Vec3,
    angular_radius: f64,
) -> f64 {
    sun_visibility_with_positions(scene, position, direction, angular_radius, None).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::GameSceneKind;

    #[test]
    fn current_physics_spheres_replace_authored_positions_and_reject_partial_snapshots() {
        let mut scene = ActiveScene::new(GameSceneKind::Planet);
        let ActiveScene::Planet(p) = &mut scene else {
            unreachable!()
        };
        p.boxes.clear();
        p.spheres.truncate(1);
        p.spheres[0].center = [0., 5., 0.];
        p.spheres[0].radius = 0.5;
        p.render_origin = Vec3::ZERO;
        p.body_center = Vec3::new(0., -100., 0.);
        p.body_radius = 100.;
        let position = Vec3::new(0., 1., 0.);
        let sun = Vec3::new(0., 1., 0.);
        assert_eq!(sun_visibility(&scene, position, sun, 0.00465), 0.);
        assert!(
            sun_visibility_with_positions(
                &scene,
                position,
                sun,
                0.00465,
                Some(&[Vec3::new(5., 5., 0.)])
            )
            .unwrap()
                > 0.999
        );
        assert!(sun_visibility_with_positions(&scene, position, sun, 0.00465, Some(&[])).is_err());
        assert!(sun_visibility_with_positions(
            &scene,
            position,
            sun,
            0.00465,
            Some(&[Vec3::new(f64::NAN, 0., 0.)])
        )
        .is_err());
    }

    #[test]
    fn actual_house_blocks_sun_but_clear_sky_and_night_stay_distinct() {
        let scene = ActiveScene::new(GameSceneKind::Planet);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        // The DEM spawn is not guaranteed to lie below the authored roof.
        let house = &p.boxes[0];
        let center = p.render_origin.add(vector(house.center));
        let up = vector(house.axis_y);
        let floor = center.sub(up.scale(house.half[1] as f64));
        let point = floor.add(up.scale(crate::scene::player_shape::HEIGHT * 0.55));
        assert_eq!(
            sun_visibility(&scene, point, up, 0.00465),
            0.,
            "authored roof must occlude the actor"
        );
        let outside = center.add(up.scale(house.half[1] as f64 + 10.));
        assert!(sun_visibility(&scene, outside, up, 0.00465) > 0.999);
        assert_eq!(sun_visibility(&scene, outside, up.scale(-1.), 0.00465), 0.);
    }

    #[test]
    fn visibility_is_invariant_under_large_world_translation() {
        let mut scene = ActiveScene::new(GameSceneKind::Planet);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        let point = p.render_origin.add(p.surface_player_center().unwrap());
        let up = Vec3::body_up(point, p.body_center);
        let before = sun_visibility(&scene, point, up, 0.00465);
        let shift = Vec3::new(1e12, -1e12, 1e12);
        let ActiveScene::Planet(p) = &mut scene else {
            unreachable!()
        };
        p.render_origin = p.render_origin.add(shift);
        p.body_center = p.body_center.add(shift);
        assert_eq!(
            sun_visibility(&scene, point.add(shift), up, 0.00465),
            before
        );
    }

    #[test]
    fn actual_browser_visibility_matches_native_horizon_boxes_and_spheres() {
        use std::{
            io::Write,
            process::{Command, Stdio},
        };
        let mut scene = ActiveScene::new(GameSceneKind::Planet);
        let mut cases = Vec::new();
        let mut expected = Vec::new();
        let xyz = |v: Vec3| serde_json::json!({"x":v.x,"y":v.y,"z":v.z});
        let ActiveScene::Planet(p) = &mut scene else {
            unreachable!()
        };
        p.body_center = Vec3::new(0., -100., 0.);
        p.body_radius = 100.;
        p.render_origin = Vec3::ZERO;
        p.boxes.clear();
        p.spheres.clear();
        p.spheres.push(super::super::SphereInstance {
            center: [0., 5., 0.],
            radius: 0.5,
            color: [1.; 3],
            reflectivity: 0.,
            roughness: 1.,
            emission: 0.,
        });
        let position = Vec3::new(0., 1., 0.);
        for i in 0..192 {
            let angle = if i < 32 {
                (0.5_f64 / 4.).asin() + (i as f64 / 31. - 0.5) * 0.015
            } else if i < 64 {
                std::f64::consts::PI - (100_f64 / 101.).asin()
                    + ((i - 32) as f64 / 31. - 0.5) * 0.02
            } else {
                (i - 64) as f64 / 127. * std::f64::consts::TAU
            };
            let direction = Vec3::new(angle.sin(), angle.cos(), 0.);
            let angular_radius = 0.00465;
            let ActiveScene::Planet(p) = &scene else {
                unreachable!()
            };
            let boxes: Vec<_> = p.boxes.iter().map(|b| serde_json::json!({
                "type":"box","center":xyz(vector(b.center)),"axisX":xyz(vector(b.axis_x)),
                "axisY":xyz(vector(b.axis_y)),"axisZ":xyz(vector(b.axis_z)),"half":xyz(vector(b.half))
            })).collect();
            let spheres: Vec<_> = p
                .spheres
                .iter()
                .map(|s| {
                    serde_json::json!({
                        "pos":xyz(vector(s.center)),"radius":s.radius
                    })
                })
                .collect();
            cases.push(
                serde_json::json!({"body":{"center":xyz(p.body_center),"radius":p.body_radius},
                "position":xyz(position),"direction":xyz(direction),"angularRadius":angular_radius,
                "boxes":boxes,"spheres":spheres}),
            );
            expected.push(sun_visibility(&scene, position, direction, angular_radius));
            if i == 95 {
                let ActiveScene::Planet(p) = &mut scene else {
                    unreachable!()
                };
                p.boxes.push(BoxInstance {
                    center: [-2., 1., 0.],
                    axis_x: [1., 0., 0.],
                    axis_y: [0., 1., 0.],
                    axis_z: [0., 0., 1.],
                    half: [0.1, 2., 3.],
                    color: [1.; 3],
                    reflectivity: 0.,
                    roughness: 1.,
                    material_type: 0.,
                });
            }
        }
        let mut command = Command::new("node");
        command
            .arg("native/tools/sun-visibility-oracle.mjs")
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
        let actual: Vec<f64> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(actual.len(), expected.len());
        assert!(actual.iter().any(|v| *v == 0.));
        assert!(actual.iter().any(|v| *v > 0.999));
        assert!(
            actual.iter().any(|v| *v > 0.01 && *v < 0.99),
            "finite source penumbra must be exercised"
        );
        for (i, (a, e)) in actual.iter().zip(expected).enumerate() {
            assert!(
                (a - e).abs() < 1e-10,
                "browser visibility case {i}: {a} != {e}"
            );
        }
    }
}
