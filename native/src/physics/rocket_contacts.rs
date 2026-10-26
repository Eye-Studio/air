//! Owned, pad-local source-hull contacts. The flight kernel owns gravity/thrust.
use super::JoltWorld;
use std::ffi::c_void;

unsafe extern "C" {
    fn air_rocket_contacts_create(
        physics: *mut c_void,
        points: *const f32,
        counts: *const u32,
        count: u32,
        mass: f32,
        half_extent: f32,
    ) -> *mut c_void;
    fn air_rocket_contacts_prepare(
        owner: *mut c_void,
        position: *const f32,
        rotation: *const f32,
        velocity: *const f32,
        mass: f32,
    );
    fn air_rocket_contacts_read(owner: *mut c_void, position: *mut f32, velocity: *mut f32) -> i32;
    fn air_rocket_contacts_destroy(owner: *mut c_void);
}

pub struct RocketContactWorld {
    world: JoltWorld,
    owner: *mut c_void,
    poisoned: bool,
}
#[derive(Debug)]
pub struct RocketContactState {
    pub position: [f64; 3],
    pub velocity: [f32; 3],
    /// A contact occurred during the step, not necessarily at its final pose.
    pub touching: bool,
}
fn valid_mass(mass: f32) -> bool {
    mass.is_finite() && mass > 0.0 && mass < 1e12
}
impl RocketContactWorld {
    pub fn new(parts: &[Vec<[f32; 3]>], mass: f32, half_extent: f32) -> Result<Self, String> {
        let total: usize = parts.iter().map(Vec::len).sum();
        if parts.is_empty()
            || parts.len() > 64
            || total > 16384
            || !valid_mass(mass)
            || !half_extent.is_finite()
            || !(0.05..=4096.).contains(&half_extent)
            || parts.iter().any(|part| {
                part.len() < 4
                    || part.len() > 8192
                    || part
                        .iter()
                        .flatten()
                        .any(|p| !p.is_finite() || p.abs() > 4096.)
            })
        {
            return Err("invalid Rocket contact source/mass/pad".into());
        }
        let world = JoltWorld::create()?;
        let points: Vec<f32> = parts.iter().flatten().flatten().copied().collect();
        let counts: Vec<u32> = parts.iter().map(|p| p.len() as u32).collect();
        let owner = unsafe {
            air_rocket_contacts_create(
                world.physics.cast(),
                points.as_ptr(),
                counts.as_ptr(),
                counts.len() as u32,
                mass,
                half_extent,
            )
        };
        if owner.is_null() {
            return Err("Jolt Rocket hull/body creation failed".into());
        }
        Ok(Self {
            world,
            owner,
            poisoned: false,
        })
    }
    pub fn step(
        &mut self,
        dt: f32,
        position: [f64; 3],
        rotation: [f32; 4],
        velocity: [f32; 3],
        mass: f32,
    ) -> Result<RocketContactState, String> {
        if self.poisoned {
            return Err("Rocket contact owner poisoned".into());
        }
        let norm: f32 = rotation.iter().map(|v| v * v).sum();
        if !dt.is_finite()
            || !(0.0..=1.0 / 30.0).contains(&dt)
            || !valid_mass(mass)
            || position.iter().any(|p| !p.is_finite() || p.abs() > 4096.)
            || rotation.iter().any(|q| !q.is_finite())
            || (norm.sqrt() - 1.).abs() > 1e-5
            || velocity.iter().any(|v| !v.is_finite() || v.abs() > 100000.)
        {
            return Err("invalid Rocket contact command".into());
        }
        let local = position.map(|v| v as f32);
        unsafe {
            air_rocket_contacts_prepare(
                self.owner,
                local.as_ptr(),
                rotation.as_ptr(),
                velocity.as_ptr(),
                mass,
            );
        }
        if dt > 0. {
            if let Err(error) = self.world.step(dt, 1) {
                self.poisoned = true;
                return Err(error);
            }
        }
        let mut p = [0.; 3];
        let mut v = [0.; 3];
        let touching =
            unsafe { air_rocket_contacts_read(self.owner, p.as_mut_ptr(), v.as_mut_ptr()) != 0 };
        if p.iter().any(|p| !p.is_finite() || p.abs() > 4096.) || v.iter().any(|v| !v.is_finite()) {
            self.poisoned = true;
            return Err("Rocket contact output outside finite local volume".into());
        }
        Ok(RocketContactState {
            position: p.map(f64::from),
            velocity: v,
            touching,
        })
    }
}
impl Drop for RocketContactWorld {
    fn drop(&mut self) {
        unsafe {
            air_rocket_contacts_destroy(self.owner);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tetrahedron() -> Vec<Vec<[f32; 3]>> {
        vec![vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]]
    }
    #[test]
    fn rocket_contacts_admission_and_owner_cleanup() {
        let parts = tetrahedron();
        for mass in [0., -1., f32::NAN, f32::INFINITY, 1e12] {
            assert!(RocketContactWorld::new(&parts, mass, 512.).is_err());
        }
        for extent in [0., -1., f32::NAN, f32::INFINITY, 4097.] {
            assert!(RocketContactWorld::new(&parts, 100., extent).is_err());
        }
        assert!(RocketContactWorld::new(&[], 100., 512.).is_err());
        assert!(RocketContactWorld::new(&vec![vec![[0.; 3]; 8193]], 100., 512.).is_err());
        assert!(RocketContactWorld::new(&vec![parts[0].clone(); 65], 100., 512.).is_err());
        let mut bad = parts.clone();
        bad[0][0][0] = f32::NAN;
        assert!(RocketContactWorld::new(&bad, 100., 512.).is_err());
        // A cook failure tears down the partial C++ owner before its parent world.
        assert!(RocketContactWorld::new(&[vec![[0.; 3]; 4]], 100., 512.).is_err());
        for _ in 0..3 {
            let mut world = RocketContactWorld::new(&parts, 100., 512.).unwrap();
            for (dt, p, q, v, mass) in [
                (-1., [0.; 3], [0., 0., 0., 1.], [0.; 3], 100.),
                (1., [0.; 3], [0., 0., 0., 1.], [0.; 3], 100.),
                (0., [4097., 0., 0.], [0., 0., 0., 1.], [0.; 3], 100.),
                (0., [0.; 3], [0.; 4], [0.; 3], 100.),
                (0., [0.; 3], [0., 0., 0., 1.], [f32::NAN, 0., 0.], 100.),
                (0., [0.; 3], [0., 0., 0., 1.], [100001., 0., 0.], 100.),
                (0., [0.; 3], [0., 0., 0., 1.], [0.; 3], 0.),
            ] {
                assert!(world.step(dt, p, q, v, mass).is_err());
            }
            let state = world
                .step(0., [10., 100., 20.], [0., 0., 0., 1.], [1., 2., 3.], 100.)
                .unwrap();
            assert_eq!(state.position, [10., 100., 20.]);
            assert_eq!(state.velocity, [1., 2., 3.]);
            assert!(!state.touching);
        }
    }
    #[test]
    fn rocket_contacts_match_actual_browser_source() {
        let output = std::process::Command::new("node")
            .arg("tools/rocket-contact-fixture.mjs")
            .current_dir(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .parent()
                    .unwrap(),
            )
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let fixture: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        let parts: Vec<Vec<[f32; 3]>> = serde_json::from_value(fixture["parts"].clone()).unwrap();
        assert_eq!(parts[0].len(), 5382);
        for case in fixture["cases"].as_array().unwrap() {
            let mut world = RocketContactWorld::new(&parts, 233000., 512.).unwrap();
            let actual = world
                .step(
                    case["dt"].as_f64().unwrap() as f32,
                    serde_json::from_value(case["position"].clone()).unwrap(),
                    serde_json::from_value(case["rotation"].clone()).unwrap(),
                    serde_json::from_value(case["velocity"].clone()).unwrap(),
                    case["mass_kg"].as_f64().unwrap() as f32,
                )
                .unwrap();
            let expected = &case["expected"];
            eprintln!("{}: {:?}", case["name"], actual);
            assert_eq!(
                actual.touching,
                expected["touching"].as_bool().unwrap(),
                "{}",
                case["name"]
            );
            for i in 0..3 {
                assert!(
                    (actual.position[i] - expected["position"][i].as_f64().unwrap()).abs() < 0.003,
                    "position {}",
                    case["name"]
                );
                assert!(
                    (actual.velocity[i] as f64 - expected["velocity"][i].as_f64().unwrap()).abs()
                        < 0.03,
                    "velocity {}",
                    case["name"]
                );
            }
            assert!(world
                .step(f32::NAN, [0.; 3], [0., 0., 0., 1.], [0.; 3], 1.)
                .is_err());
            assert!(world
                .step(0., [0., 100., 0.], [0., 0., 0., 1.], [0.; 3], 100000.)
                .is_ok());
        }
    }
}
