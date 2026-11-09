//! Game-authored launch data exported from the same specification as the web host.
use serde::Deserialize;

#[derive(Clone)]
pub struct RocketFrame {
    pub state: [f64; 20],
    pub columns: [[f64; 3]; 3],
    pub seconds: f64,
    pub fuel_kg: f64,
    pub plume_particles: Vec<air_physics::rocket_plume::PlumeParticle>,
    pub plume_lights: Vec<air_physics::rocket_plume::PlumeLight>,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RocketAuthoring {
    pub schema_version: u32,
    pub body: [f64; 5],
    pub state: [f64; 11],
    pub components: Vec<f64>,
    pub aerodynamics: [f64; 3],
    pub right: [f64; 3],
    pub forward: [f64; 3],
    pub up: [f64; 3],
    pub step: f64,
    pub max_angular_speed: f64,
    pub contact: Contact,
    pub render: Render,
    pub camera: Camera,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub mass_kg: f64,
    pub origin: [f64; 3],
    pub pivot: [f64; 3],
    pub half_size: f64,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Render {
    pub mesh: String,
    pub texture: String,
    pub flip_y: bool,
    pub pivot: [f64; 3],
    pub nozzles: Vec<[f64; 3]>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Camera {
    pub distance: f64,
    pub min_distance: f64,
    pub max_distance: f64,
    pub fov: f64,
    pub position: [f64; 3],
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a.into_iter().zip(b).map(|(x, y)| x * y).sum()
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn relative_asset(path: &str) -> bool {
    path.starts_with("assets/")
        && path
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && !path.contains([':', '\\'])
}
impl RocketAuthoring {
    pub fn shared() -> Self {
        super::earth::rocket()
    }
    pub fn flight(&self) -> Result<air_physics::launch_vehicle_api::RocketFlight, String> {
        air_physics::launch_vehicle_api::RocketFlight::new(
            &self.body,
            &self.state,
            &self.components,
            &self.aerodynamics,
        )
    }
    pub fn parse(source: &str) -> Result<Self, String> {
        let data: Self = serde_json::from_str(source).map_err(|e| e.to_string())?;
        // Kernel owns physical admission; scene admission adds asset/frame contracts.
        let flight = data.flight()?;
        let snapshot = flight.snapshot()?;
        let finite = data
            .body
            .iter()
            .chain(&data.state)
            .chain(&data.components)
            .chain(&data.aerodynamics)
            .chain(&data.right)
            .chain(&data.forward)
            .chain(&data.up)
            .chain(&data.contact.origin)
            .chain(&data.contact.pivot)
            .chain(&data.render.pivot)
            .chain(&data.camera.position)
            .chain(data.render.nozzles.iter().flatten())
            .all(|v| v.is_finite());
        let axes = [data.right, data.forward, data.up];
        let orientation = axes.iter().all(|v| (dot(*v, *v) - 1.).abs() < 1e-8)
            && dot(data.right, data.forward).abs() < 1e-8
            && dot(data.right, data.up).abs() < 1e-8
            && dot(data.forward, data.up).abs() < 1e-8
            && dot(cross(data.forward, data.right), data.up) > 1. - 1e-8
            && (0..3).all(|i| (data.state[6 + i] - data.forward[i]).abs() < 1e-8);
        let camera = &data.camera;
        if data.schema_version != 1
            || !finite
            || !orientation
            || data.body[0] != crate::constants::BODY_RADIUS
            || !data.step.is_finite()
            || data.step <= 0.
            || data.step > 0.05
            || !data.max_angular_speed.is_finite()
            || data.max_angular_speed <= 0.
            || data.max_angular_speed > 10.
            || !data.contact.mass_kg.is_finite()
            || (snapshot[10] - data.contact.mass_kg).abs() > 1e-6
            || data.contact.pivot != data.render.pivot
            || !data.contact.half_size.is_finite()
            || data.contact.half_size <= 0.
            || data.contact.half_size > 1024.
            || !relative_asset(&data.render.mesh)
            || !relative_asset(&data.render.texture)
            || !data.render.flip_y
            || data.render.nozzles.is_empty()
            || data.render.nozzles.len() > 64
            || ![
                camera.min_distance,
                camera.max_distance,
                camera.distance,
                camera.fov,
            ]
            .iter()
            .all(|v| v.is_finite())
            || camera.min_distance <= 0.
            || camera.distance < camera.min_distance
            || camera.distance > camera.max_distance
            || camera.max_distance > 10000.
            || camera.fov <= 1.
            || camera.fov >= 179.
        {
            return Err("Rocket authoring schema/frame/asset/units mismatch".into());
        }
        Ok(data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_mission_constructs_actual_native_kernel_without_duplicate_defaults() {
        let data = RocketAuthoring::shared();
        let mut flight = data.flight().unwrap();
        let before = flight.snapshot().unwrap();
        assert!((before[10] - 233000.).abs() < 1e-8);
        let expected_height =
            data.state[..3].iter().map(|v| v * v).sum::<f64>().sqrt() - data.body[0];
        assert!((before[15] - expected_height).abs() < 1e-7);
        assert!(
            before[15] > 300.,
            "must use real DEM rather than bare sphere"
        );
        assert_eq!(data.step, 1. / 120.);
        flight.set_throttle(1.).unwrap();
        for _ in 0..120 {
            flight.advance(data.step).unwrap();
        }
        let after = flight.snapshot().unwrap();
        assert!(after[15] > before[15] + 5.);
        assert!(after[10] < before[10]);
        assert_eq!(after[13], 1.); // Shared kernel's combustion state, not a visual toggle.
        assert_eq!(data.contact.pivot, data.render.pivot);
    }
    #[test]
    fn malformed_authoring_is_not_silently_repaired() {
        let source = include_str!(concat!(env!("OUT_DIR"), "/rocket-mission.json"));
        for index in 0..11 {
            let mut data: serde_json::Value = serde_json::from_str(source).unwrap();
            match index {
                0 => data["schema_version"] = 2.into(),
                1 => data["step"] = 0.into(),
                2 => data["contact"]["mass_kg"] = 1.into(),
                3 => data["render"]["pivot"][1] = 1.into(),
                4 => data["render"]["mesh"] = "assets/../outside.json".into(),
                5 => data["render"]["texture"] = "C:\\outside.png".into(),
                6 => data["right"][0] = 0.into(),
                7 => data["camera"]["distance"] = 1.into(),
                8 => data["components"][2] = (-1).into(),
                9 => data["camera"]["fov"] = 180.into(),
                _ => data["render"]["nozzles"] = serde_json::json!([]),
            }
            assert!(
                RocketAuthoring::parse(&data.to_string()).is_err(),
                "mutation{index}"
            );
        }
    }
}
