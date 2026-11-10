//! Owned bridge; the shared visual state never borrows JS/GPU buffers.
use crate::{
    launch_vehicle::Vec3,
    rocket_controls::RocketAttitude,
    rocket_plume::{PlumeConfig, RocketPlume, PlumeParticle, PlumeLight, SmokeAtmosphere, shade_smoke_particles_in_air},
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
    pub fn enable_persistent_smoke(&mut self) -> Result<(),String> {self.inner.enable_persistent_smoke()}
    pub fn shade_particles(&self, particles:&[f64], lights:&[f64], origin:&[f64], body_radius:f64,
        sun:&[f64], sun_intensity:f64) -> Result<Vec<f64>,String> {
        self.shade_particles_in_air(particles,lights,origin,body_radius,sun,sun_intensity,&[])
    }
    pub fn shade_particles_in_air(&self, particles:&[f64], lights:&[f64], origin:&[f64], body_radius:f64,
        sun:&[f64], sun_intensity:f64, air:&[f64]) -> Result<Vec<f64>,String> {
        let atmosphere = match air {
            [] => None,
            [thickness_scale,density] => Some(SmokeAtmosphere {thickness_scale:*thickness_scale,density:*density}),
            _ => return Err("Invalid smoke atmosphere ABI".into()),
        };
        if particles.len()%9!=0||particles.len()>512*9||lights.len()%12!=0||lights.len()>8*12
            ||origin.len()!=3||sun.len()!=3 {return Err("Invalid smoke lighting ABI".into());}
        let mut input=Vec::new();
        for p in particles.chunks_exact(9) {
            if p[8]!=0.&&p[8]!=1. {return Err("Invalid smoke kind".into());}
            input.push(PlumeParticle{position:[p[0],p[1],p[2]],radius:p[3],color:[p[4],p[5],p[6]],opacity:p[7],smoke:p[8]==1.});
        }
        let mut sources=Vec::new();
        for l in lights.chunks_exact(12){
            if l[11]!=0. {return Err("Invalid smoke light padding".into());}
            sources.push(PlumeLight{p0:[l[0],l[1],l[2]],radius:l[3],p1:[l[4],l[5],l[6]],emission:l[7],color:[l[8],l[9],l[10]]});
        }
        let shaded=shade_smoke_particles_in_air(&input,&sources,origin.try_into().unwrap(),body_radius,sun.try_into().unwrap(),sun_intensity,atmosphere)?;
        let mut out=Vec::new();
        for p in shaded{out.extend(p.position);out.push(p.radius);out.extend(p.color);out.push(p.opacity);out.push(if p.smoke {1.}else{0.});}
        Ok(out)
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
    /// Packed p0/radius/p1/emission/color/pad, matching finite lamp storage.
    pub fn lights(&self, origin: &[f64], body_radius: f64) -> Result<Vec<f64>, String> {
        let origin = origin.try_into().map_err(|_| "Plume light origin requires vector3")?;
        let mut out = Vec::new();
        for light in self.inner.lights(origin, body_radius)? {
            out.extend(light.p0);out.push(light.radius);
            out.extend(light.p1);out.push(light.emission);
            out.extend(light.color);out.push(0.);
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
