//! Lab geometry, emitters, collision roles and prop physics come from the shared JS factory.
use crate::math::Vec3;
use crate::scene::{
    BoxInstance, BoxPhysics, LineLightInstance, PhysicsColliderRole, SphereInstance, SpherePhysics,
};
use serde::Deserialize;

pub struct LabRoomScene {
    pub collider_roles: Vec<PhysicsColliderRole>,
    pub render_origin: Vec3,
    pub player_center: Vec3,
    pub spheres: Vec<SphereInstance>,
    pub boxes: Vec<BoxInstance>,
    pub sphere_physics: Vec<SpherePhysics>,
    pub box_physics: Vec<BoxPhysics>,
    pub line_lights: Vec<LineLightInstance>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LineLight {
    p0: [f64; 3],
    p1: [f64; 3],
    radius: f64,
    color: [f64; 3],
    emission: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    schema_version: u32,
    geometry: serde_json::Value,
    player_center: [f64; 3],
    player_radius: f64,
    box_roles: Vec<u64>,
    line_lights: Vec<LineLight>,
}

fn parse(source: &str) -> Result<LabRoomScene, String> {
    let packet: Packet = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if packet.schema_version != 1
        || packet.player_radius != super::player_shape::RADIUS
        || packet.player_center.iter().any(|v| !v.is_finite())
        || packet.line_lights.len() > crate::constants::MAX_LINE_LIGHTS
    {
        return Err("Authored Lab schema/player/light capacity mismatch".into());
    }
    let authored = super::authoring::parse_for_body(&packet.geometry.to_string(), 0.)?;
    if packet.box_roles.len() != authored.boxes.len() {
        return Err("Authored Lab collider role count mismatch".into());
    }
    let collider_roles = packet
        .box_roles
        .into_iter()
        .map(|role| match role {
            3 => Ok(PhysicsColliderRole::Ground),
            4 => Ok(PhysicsColliderRole::StaticWall),
            _ => Err("Unsupported authored Lab collider role".to_string()),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let line_lights = packet
        .line_lights
        .into_iter()
        .map(|light| {
            if light.emission < 0. || light.color.iter().any(|v| *v < 0.) {
                return Err("Negative authored light radiance/color".into());
            }
            let p0 = super::authoring::vector(light.p0)?;
            let p1 = super::authoring::vector(light.p1)?;
            if p0 == p1 {
                return Err("Authored line light collapses after f32 conversion".into());
            }
            Ok(LineLightInstance {
                p0,
                p1,
                radius: super::authoring::positive(light.radius)?,
                color: super::authoring::vector(light.color)?,
                emission: super::authoring::narrow(light.emission)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(LabRoomScene {
        collider_roles,
        render_origin: Vec3::ZERO,
        player_center: Vec3::new(
            packet.player_center[0],
            packet.player_center[1],
            packet.player_center[2],
        ),
        spheres: authored.spheres,
        boxes: authored.boxes,
        sphere_physics: authored.sphere_physics,
        box_physics: authored.box_physics,
        line_lights,
    })
}

impl LabRoomScene {
    pub fn default_spawn() -> Self {
        parse(include_str!(concat!(env!("OUT_DIR"), "/lab-scene.json")))
            .expect("build-exported shared Lab contract")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SOURCE: &str = include_str!(concat!(env!("OUT_DIR"), "/lab-scene.json"));
    #[test]
    fn lab_imports_full_shared_factory_not_six_hand_authored_props() {
        let scene = LabRoomScene::default_spawn();
        assert_eq!(scene.spheres.len(), crate::constants::MAX_SPHERES - 1);
        assert_eq!(
            scene.spheres.iter().filter(|s| s.center[1] > -100.).count(),
            14
        );
        assert_eq!(scene.boxes.len(), 8);
        assert_eq!(scene.line_lights.len(), 2);
        assert_eq!(scene.collider_roles[0], PhysicsColliderRole::Ground);
        assert!(scene.collider_roles[1..]
            .iter()
            .all(|v| *v == PhysicsColliderRole::StaticWall));
        assert_eq!(scene.player_center.x, 0.);
        assert_eq!(scene.player_center.y, super::super::player_shape::RADIUS);
        assert_eq!(scene.player_center.z, -20.);
        for (light, body) in scene.line_lights.iter().zip(scene.boxes[6..].iter()) {
            assert_eq!(-body.reflectivity, light.emission);
            assert!((light.emission - 289.02652).abs() < 0.0001);
            assert!(light.radius > 0.);
        }
    }
    #[test]
    fn malformed_lab_authoring_fails_without_defaulting_or_truncation() {
        for kind in 0..10 {
            let mut value: serde_json::Value = serde_json::from_str(SOURCE).unwrap();
            match kind {
                0 => value["player_radius"] = 1.into(),
                1 => {
                    value["box_roles"].as_array_mut().unwrap().pop();
                }
                2 => value["box_roles"][0] = 999.into(),
                3 => value["line_lights"][0]["radius"] = 0.into(),
                4 => value["line_lights"][0]["emission"] = (-1).into(),
                5 => value["line_lights"][0]["p1"] = value["line_lights"][0]["p0"].clone(),
                6 => {
                    value["geometry"]["body_radius"] =
                        serde_json::json!(crate::constants::BODY_RADIUS)
                }
                7 => value["line_lights"][0]["radius"] = serde_json::json!(1e-200),
                8 => value["line_lights"][0]["p0"][0] = serde_json::json!(1e100),
                _ => {
                    value["geometry"]["sphere_physics"]
                        .as_array_mut()
                        .unwrap()
                        .pop();
                }
            }
            assert!(parse(&value.to_string()).is_err(), "mutation {kind}");
        }
    }
}
