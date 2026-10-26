//! Owned bridge; the shared visual state never borrows JS/GPU buffers.
use crate::{
    launch_vehicle::Vec3,
    rocket_controls::RocketAttitude,
    rocket_plume::{PlumeConfig, RocketPlume},
};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct RocketPlumeState {
    inner: RocketPlume,
}
fn vector(a: &[f64]) -> Vec3 {
    Vec3::new(a[0], a[1], a[2])
}
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl RocketPlumeState {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(nozzles: &[f64], nominal_thrust: f64) -> Result<Self, String> {
        if nozzles.len() % 3 != 0 {
            return Err("Plume nozzles require vector3 rows".into());
        }
        let nozzles = nozzles
            .chunks_exact(3)
            .map(|a| [a[0], a[1], a[2]])
            .collect();
        Ok(Self {
            inner: RocketPlume::new(PlumeConfig::new(nozzles, nominal_thrust))?,
        })
    }
    pub fn advance(
        &mut self,
        dt: f64,
        snapshot: &[f64],
        basis: &[f64],
        wind: &[f64],
        ground_radius: f64,
    ) -> Result<(), String> {
        if snapshot.len() != 20
            || basis.len() != 9
            || wind.len() != 3
            || !ground_radius.is_finite()
            || ground_radius < 0.
        {
            return Err("Plume requires snapshot20/basis9/wind3/ground>=0".into());
        }
        self.inner.advance(
            dt,
            snapshot.try_into().unwrap(),
            RocketAttitude {
                forward: vector(&basis[..3]),
                right: vector(&basis[3..6]),
                up: vector(&basis[6..]),
            },
            wind.try_into().unwrap(),
            if ground_radius == 0. {
                None
            } else {
                Some(ground_radius)
            },
        )
    }
    /// Packed position3/radius/color3/opacity/kind rows. kind: flame0, smoke1.
    pub fn particles(&self, origin: &[f64]) -> Result<Vec<f64>, String> {
        let origin = origin
            .try_into()
            .map_err(|_| "Plume origin requires vector3")?;
        let mut out = Vec::new();
        for p in self.inner.particles(origin)? {
            out.extend(p.position);
            out.push(p.radius);
            out.extend(p.color);
            out.push(p.opacity);
            out.push(if p.smoke { 1. } else { 0. });
        }
        Ok(out)
    }
    pub fn counts(&self) -> Vec<u32> {
        let (smoke, flame) = self.inner.counts();
        vec![smoke as u32, flame as u32]
    }
    pub fn clear(&mut self) {
        self.inner.clear();
    }
}
