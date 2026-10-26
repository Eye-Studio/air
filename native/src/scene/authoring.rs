//! Build-time snapshot of the game's actual JS scene factory, not a second layout.
use super::{BoxInstance, SphereInstance};
use crate::constants::{BODY_RADIUS, MAX_BOXES, MAX_SPHERES};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sphere {
    center: [f64; 3],
    radius: f64,
    color: [f64; 3],
    reflectivity: f64,
    roughness: f64,
    emission: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BoxShape {
    center: [f64; 3],
    axis_x: [f64; 3],
    axis_y: [f64; 3],
    axis_z: [f64; 3],
    half: [f64; 3],
    color: [f64; 3],
    reflectivity: f64,
    roughness: f64,
    material_type: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    schema_version: u32,
    body_radius: f64,
    latitude: f64,
    longitude: f64,
    eye_height: f64,
    spheres: Vec<Sphere>,
    boxes: Vec<BoxShape>,
}
pub(super) struct PlanetGeometry {
    pub latitude: f64,
    pub longitude: f64,
    pub eye_height: f64,
    pub spheres: Vec<SphereInstance>,
    pub boxes: Vec<BoxInstance>,
}
fn narrow(value: f64) -> Result<f32, String> {
    let out = value as f32;
    if !value.is_finite() || !out.is_finite() {
        return Err("Authored scene value exceeds finite f32 range".into());
    }
    Ok(out)
}
fn vector(value: [f64; 3]) -> Result<[f32; 3], String> {
    Ok([narrow(value[0])?, narrow(value[1])?, narrow(value[2])?])
}
fn unit_interval(value: f64) -> Result<f32, String> {
    if !(0.0..=1.0).contains(&value) {
        return Err("Authored material outside [0,1]".into());
    }
    narrow(value)
}
fn positive(value: f64) -> Result<f32, String> {
    let value = narrow(value)?;
    if value <= 0.0 {
        return Err("Authored dimension must remain positive after f32 conversion".into());
    }
    Ok(value)
}
pub(super) fn parse(source: &str) -> Result<PlanetGeometry, String> {
    let packet: Packet = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if packet.schema_version != 1
        || packet.body_radius != BODY_RADIUS
        || !packet.latitude.is_finite()
        || packet.latitude.abs() > 90.
        || !packet.longitude.is_finite()
        || packet.longitude.abs() > 180.
        || !packet.eye_height.is_finite()
        || packet.eye_height <= 0.
        || packet.spheres.len() > MAX_SPHERES
        || packet.boxes.len() > MAX_BOXES
    {
        return Err("Authored planet schema/body/capacity differs from native contract".into());
    }
    let spheres = packet
        .spheres
        .into_iter()
        .map(|s| {
            if s.radius <= 0. || s.emission < 0. {
                return Err("Invalid authored sphere dimensions/emission".into());
            }
            Ok(SphereInstance {
                center: vector(s.center)?,
                radius: positive(s.radius)?,
                color: vector(s.color)?,
                reflectivity: unit_interval(s.reflectivity)?,
                roughness: unit_interval(s.roughness)?,
                emission: narrow(s.emission)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let boxes = packet
        .boxes
        .into_iter()
        .map(|b| {
            let axes = [b.axis_x, b.axis_y, b.axis_z];
            let dot =
                |a: [f64; 3], b: [f64; 3]| a.into_iter().zip(b).map(|(a, b)| a * b).sum::<f64>();
            let cross = [
                b.axis_x[1] * b.axis_y[2] - b.axis_x[2] * b.axis_y[1],
                b.axis_x[2] * b.axis_y[0] - b.axis_x[0] * b.axis_y[2],
                b.axis_x[0] * b.axis_y[1] - b.axis_x[1] * b.axis_y[0],
            ];
            if b.half.iter().any(|x| !x.is_finite() || *x <= 0.)
                || axes.iter().any(|a| (dot(*a, *a) - 1.).abs() > 1e-6)
                || dot(axes[0], axes[1]).abs() > 1e-6
                || dot(axes[0], axes[2]).abs() > 1e-6
                || dot(axes[1], axes[2]).abs() > 1e-6
                || (dot(cross, b.axis_z) - 1.).abs() > 1e-6
            {
                return Err(
                    "Authored box requires positive extents/right-handed orthonormal axes".into(),
                );
            }
            Ok(BoxInstance {
                center: vector(b.center)?,
                axis_x: vector(b.axis_x)?,
                axis_y: vector(b.axis_y)?,
                axis_z: vector(b.axis_z)?,
                half: [
                    positive(b.half[0])?,
                    positive(b.half[1])?,
                    positive(b.half[2])?,
                ],
                color: vector(b.color)?,
                reflectivity: unit_interval(b.reflectivity)?,
                roughness: unit_interval(b.roughness)?,
                material_type: narrow(b.material_type)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(PlanetGeometry {
        latitude: packet.latitude,
        longitude: packet.longitude,
        eye_height: packet.eye_height,
        spheres,
        boxes,
    })
}
pub(super) fn planet_geometry() -> PlanetGeometry {
    parse(include_str!(concat!(env!("OUT_DIR"), "/planet-scene.json")))
        .expect("build-exported game scene contract")
}

#[cfg(test)]
mod tests {
    use super::*;
    const SOURCE: &str = include_str!(concat!(env!("OUT_DIR"), "/planet-scene.json"));
    #[test]
    fn authored_planet_is_real_house_and_nonplayer_props() {
        let geometry = planet_geometry();
        assert_eq!(geometry.spheres.len(), MAX_SPHERES - 1);
        assert!(geometry.boxes.len() > 10);
        assert!(geometry.boxes.iter().any(|b| b.half[1] < 0.2));
    }
    #[test]
    fn malformed_authoring_is_rejected_without_truncation() {
        let mut value: serde_json::Value = serde_json::from_str(SOURCE).unwrap();
        value["schema_version"] = 2.into();
        assert!(parse(&value.to_string()).is_err());
        value = serde_json::from_str(SOURCE).unwrap();
        value["spheres"][0]["radius"] = serde_json::json!(1e-200);
        assert!(parse(&value.to_string()).is_err());
        value = serde_json::from_str(SOURCE).unwrap();
        value["body_radius"] = 1.into();
        assert!(parse(&value.to_string()).is_err());
        value = serde_json::from_str(SOURCE).unwrap();
        value["boxes"][0]["axis_z"] = serde_json::json!([0., 0., 0.]);
        assert!(parse(&value.to_string()).is_err());
        value = serde_json::from_str(SOURCE).unwrap();
        let sphere = value["spheres"][0].clone();
        value["spheres"] = serde_json::Value::Array(vec![sphere; MAX_SPHERES + 1]);
        assert!(parse(&value.to_string()).is_err());
    }
}
