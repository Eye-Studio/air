use crate::math::Vec3;

pub mod contract {
    include!(concat!(env!("OUT_DIR"), "/orbit-contract.rs"));
}

#[derive(Clone, Copy, Debug)]
pub struct OrbitalRing {
    pub center: Vec3,
    pub major_radius: f64,
    pub tube_radius: f64,
}

impl OrbitalRing {
    pub fn new(center: Vec3, body_radius: f64) -> Self {
        Self {
            center,
            major_radius: body_radius + contract::ALTITUDE,
            tube_radius: contract::TUBE_RADIUS,
        }
    }

    pub fn spawn_inside(self, player_radius: f64) -> Vec3 {
        let theta = contract::SPAWN_ARC / self.major_radius;
        let inset = (self.tube_radius - player_radius - contract::SPAWN_PAD).max(player_radius);
        // Match the browser's operation order, including global-coordinate rounding.
        let centerline = self.center.add(Vec3::new(
            theta.cos() * self.major_radius,
            0.,
            theta.sin() * self.major_radius,
        ));
        let inward = self.center.sub(centerline);
        let length = inward.x.hypot(inward.z);
        centerline.add(Vec3::new(
            (inward.x / length) * inset,
            0.,
            (inward.z / length) * inset,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn spawn_matches_actual_browser_factory_in_translated_worlds() {
        let output = std::process::Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tools/orbit-spawn-reference.mjs"
            ))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let cases: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        for case in cases.as_array().unwrap() {
            let vector = |value: &serde_json::Value| {
                Vec3::new(
                    value["x"].as_f64().unwrap(),
                    value["y"].as_f64().unwrap(),
                    value["z"].as_f64().unwrap(),
                )
            };
            let ring = OrbitalRing::new(vector(&case["center"]), crate::constants::BODY_RADIUS);
            let position = ring.spawn_inside(case["radius"].as_f64().unwrap());
            assert!(
                position.sub(vector(&case["position"])).length() <= 0.0002,
                "Native/browser orbital spawn diverged: {position:?}"
            );
        }
    }
    #[test]
    fn generated_orbit_spawn_is_inside_shared_250m_tube() {
        let ring = OrbitalRing::new(
            Vec3::new(0., -crate::constants::BODY_RADIUS, 0.),
            crate::constants::BODY_RADIUS,
        );
        assert_eq!(ring.tube_radius, 125.);
        for player_radius in [0.2, 0.36, 1.4] {
            let pos = ring.spawn_inside(player_radius).sub(ring.center);
            let clearance =
                ring.tube_radius - (pos.x.hypot(pos.z) - ring.major_radius).hypot(pos.y);
            assert!((clearance - player_radius - 0.08).abs() < 1e-7);
            assert!((pos.z.atan2(pos.x) * ring.major_radius - 50.).abs() < 1e-7);
        }
    }
}
