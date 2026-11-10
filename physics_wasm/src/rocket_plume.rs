//! Shared pure-Rust rocket plume particle state (f64 world positions).
//! Faithful to `engine/effects/rocket-plume-state.mjs`: visual kernels only,
//! not combustion/fluid physics. Smoke birth needs atmosphere; flame does not.

use crate::launch_vehicle::Vec3;
use crate::rocket_controls::RocketAttitude;

const MAX_NOZZLES: usize = 8;
const MAX_SMOKE_BUDGET: usize = 384;
const MAX_SMOKE_RATE: f64 = 240.0;
const MAX_LIFETIME: f64 = 30.0;
const MAX_DT: f64 = 0.25 + 1e-12;
const FLAME_PER_NOZZLE: usize = 16;
const DEFAULT_MAX_SMOKE: usize = 192;
const DEFAULT_SMOKE_PER_SECOND: f64 = 30.0;
const DEFAULT_LIFETIME: f64 = 6.0;

#[derive(Clone, Debug, PartialEq)]
pub struct PlumeConfig {
    pub nozzles: Vec<[f64; 3]>,
    pub max_smoke: usize,
    pub smoke_per_second: f64,
    pub lifetime: f64,
    pub nominal_thrust_n: f64,
}

impl PlumeConfig {
    /// Defaults: max_smoke=192, smoke_per_second=30, lifetime=6.
    pub fn new(nozzles: Vec<[f64; 3]>, nominal_thrust_n: f64) -> Self {
        Self {
            nozzles,
            max_smoke: DEFAULT_MAX_SMOKE,
            smoke_per_second: DEFAULT_SMOKE_PER_SECOND,
            lifetime: DEFAULT_LIFETIME,
            nominal_thrust_n,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlumeParticle {
    pub position: [f64; 3],
    pub radius: f64,
    pub color: [f64; 3],
    pub opacity: f64,
    /// `true` = smoke kernel; `false` = flame kernel.
    pub smoke: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlumeLight {
    pub p0: [f64; 3],
    pub p1: [f64; 3],
    pub radius: f64,
    pub emission: f64,
    pub color: [f64; 3],
}

#[derive(Clone, Debug)]
struct SmokeParticle {
    position: Vec3,
    velocity: Vec3,
    age: f64,
    radius: f64,
    opacity: f64,
}

#[derive(Clone, Debug)]
struct LastFrame {
    snapshot: [f64; 20],
    attitude: RocketAttitude,
    active: bool,
}

/// Bounded visual plume state. Budget: maxSmoke<=384 + up to 8*16 flame <= 512.
pub struct RocketPlume {
    nozzles: Vec<[f64; 3]>,
    max_smoke: usize,
    smoke_per_second: f64,
    lifetime: f64,
    nominal_thrust_n: f64,
    smoke: Vec<SmokeParticle>,
    carry: f64,
    time: f64,
    serial: u64,
    last: Option<LastFrame>,
    persistent_smoke: bool,
}

impl RocketPlume {
    pub fn new(config: PlumeConfig) -> Result<Self, String> {
        validate_config(&config)?;
        Ok(Self {
            nozzles: config.nozzles,
            max_smoke: config.max_smoke,
            smoke_per_second: config.smoke_per_second,
            lifetime: config.lifetime,
            nominal_thrust_n: config.nominal_thrust_n,
            smoke: Vec::new(),
            carry: 0.0,
            time: 0.0,
            serial: 0,
            last: None,
            persistent_smoke: false,
        })
    }

    pub fn enable_persistent_smoke(&mut self) -> Result<(), String> {
        if self.last.is_some() || !self.smoke.is_empty() { return Err("Smoke policy requires a fresh plume".into()); }
        self.lifetime = 90.;self.smoke_per_second = 16.;self.max_smoke = 192;
        self.persistent_smoke = true;
        Ok(())
    }

    pub fn advance(
        &mut self,
        dt: f64,
        snapshot: &[f64; 20],
        attitude: RocketAttitude,
        wind: [f64; 3],
        ground_radius: Option<f64>,
    ) -> Result<(), String> {
        validate_frame(dt, snapshot, &attitude, wind, ground_radius)?;

        let mut candidate = Candidate {
            smoke: self.smoke.clone(),
            carry: self.carry,
            time: self.time,
            serial: self.serial,
            last: None,
        };

        candidate.time += dt;
        let position = Vec3::new(snapshot[1], snapshot[2], snapshot[3]);
        let direction = Vec3::new(snapshot[7], snapshot[8], snapshot[9]);
        let velocity = Vec3::new(snapshot[4], snapshot[5], snapshot[6]);
        let norm = position.norm();
        let radial = position.scale(1.0 / norm.max(1.0));
        let wind_v = Vec3::new(wind[0], wind[1], wind[2]);

        for p in &mut candidate.smoke {
            p.age += dt;
        }
        candidate
            .smoke
            .retain(|p| p.age < self.lifetime);

        for p in &mut candidate.smoke {
            p.position = p.position.add(p.velocity.scale(dt));
            p.radius += dt * if self.persistent_smoke { 0.35 } else { 0.8 };
            if let Some(ground) = ground_radius {
                let distance = p.position.norm();
                if distance < ground + p.radius {
                    let normal = p.position.scale(1.0 / distance.max(1.0));
                    p.position = normal.scale(ground + p.radius);
                    let inward = p.velocity.dot(normal).min(0.0);
                    p.velocity = p.velocity.add(normal.scale(3.0 - inward));
                }
            }
        }

        let active = snapshot[13] == 1.0 && snapshot[11] > 0.0;
        if active && snapshot[14] > 0.0 {
            candidate.carry += dt * self.smoke_per_second;
            let count = candidate.carry.floor() as usize;
            candidate.carry -= count as f64;
            for _ in 0..count {
                if candidate.smoke.len() >= self.max_smoke {
                    if !self.persistent_smoke || candidate.smoke.len() < 2 { break; }
                    // Coarsen the oldest cloud instead of stopping new smoke birth.
                    let old = candidate.smoke.remove(0);
                    let next = &mut candidate.smoke[0];
                    let a = old.radius.powi(3);let b = next.radius.powi(3);let total = a+b;
                    next.position = old.position.scale(a/total).add(next.position.scale(b/total));
                    next.velocity = old.velocity.scale(a/total).add(next.velocity.scale(b/total));
                    next.age = (old.age*a+next.age*b)/total;
                    next.opacity = (old.opacity*a+next.opacity*b)/total;
                    next.radius = total.cbrt();
                    if let Some(ground)=ground_radius {
                        let norm=next.position.norm();
                        if norm<ground+next.radius {next.position=next.position.scale((ground+next.radius)/norm.max(1.));}
                    }
                }
                let index = (candidate.serial as usize) % self.nozzles.len();
                candidate.serial = candidate.serial.wrapping_add(1);
                let nozzle = self.nozzles[index];
                candidate.smoke.push(SmokeParticle {
                    position: nozzle_position(snapshot, &attitude, nozzle),
                    velocity: velocity
                        .add(direction.scale(-12.0))
                        .add(wind_v)
                        .add(radial.scale(3.0)),
                    age: 0.0,
                    radius: if self.persistent_smoke { 1.8 } else { 0.7 },
                    opacity: (if self.persistent_smoke { 0.88 } else { 0.22 }) * snapshot[14].min(1.0),
                });
            }
        } else {
            candidate.carry = 0.0;
        }

        candidate.last = Some(LastFrame {
            snapshot: *snapshot,
            attitude,
            active,
        });

        ensure_candidate_finite(&candidate)?;

        self.smoke = candidate.smoke;
        self.carry = candidate.carry;
        self.time = candidate.time;
        self.serial = candidate.serial;
        self.last = candidate.last;
        Ok(())
    }

    pub fn particles(&self, render_origin: [f64; 3]) -> Result<Vec<PlumeParticle>, String> {
        if !render_origin.iter().all(|v| v.is_finite()) {
            return Err("Invalid plume render origin".into());
        }
        let origin = Vec3::new(render_origin[0], render_origin[1], render_origin[2]);
        let rebase = |p: Vec3| -> [f64; 3] {
            let r = p.sub(origin);
            [r.x, r.y, r.z]
        };

        let mut particles: Vec<PlumeParticle> = self
            .smoke
            .iter()
            .map(|p| PlumeParticle {
                position: rebase(p.position),
                radius: p.radius,
                color: [0.55, 0.58, 0.62],
                opacity: p.opacity * (1.0 - p.age / self.lifetime).powi(2),
                smoke: true,
            })
            .collect();

        if let Some(last) = self.last.as_ref().filter(|l| l.active) {
            let direction = Vec3::new(last.snapshot[7], last.snapshot[8], last.snapshot[9]);
            let power = (last.snapshot[11] / self.nominal_thrust_n).min(1.0);
            let extent = power.sqrt();
            for &nozzle in &self.nozzles {
                for i in 0..FLAME_PER_NOZZLE {
                    let fraction = (i as f64 + 0.5) / FLAME_PER_NOZZLE as f64;
                    let flicker = 0.96 + 0.04 * (self.time * 70.0 + i as f64 * 2.1).sin();
                    let p = nozzle_position(&last.snapshot, &last.attitude, nozzle)
                        .add(direction.scale(-fraction * 14.0 * extent * flicker));
                    particles.push(PlumeParticle {
                        position: rebase(p),
                        radius: (0.85 + fraction * 1.2) * (0.5 + 0.5 * extent) * flicker,
                        color: [
                            5.0 * (1.0 - fraction * 0.6),
                            2.0 * (1.0 - fraction * 0.9),
                            0.15 * (1.0 - fraction),
                        ],
                        opacity: (1.0 - fraction) * 0.85 * power,
                        smoke: false,
                    });
                }
            }
        }

        if particles.iter().any(|p| !particle_finite(p)) {
            return Err("Invalid plume intermediate".into());
        }
        Ok(particles)
    }

    /// `(smoke_count, flame_count)`.
    /// One finite emitter per nozzle, from the same accepted state as particles.
    pub fn lights(&self, origin: [f64; 3], body_radius: f64) -> Result<Vec<PlumeLight>, String> {
        if !origin.iter().all(|v| v.is_finite()) || !body_radius.is_finite() || body_radius <= 0. {
            return Err("Invalid plume light origin or body radius".into());
        }
        let Some(last) = self.last.as_ref().filter(|last| last.active) else { return Ok(Vec::new()); };
        let direction = Vec3::new(-last.snapshot[7], -last.snapshot[8], -last.snapshot[9]);
        if (direction.norm() - 1.).abs() > 1e-5 {
            return Err("Invalid exhaust direction".into());
        }
        let power = (last.snapshot[11] / self.nominal_thrust_n).clamp(0., 1.);
        let extent = power.sqrt();
        let surface = body_radius + 0.05;
        let offset = Vec3::new(origin[0], origin[1], origin[2]);
        let mut lights = Vec::with_capacity(self.nozzles.len());
        for nozzle in &self.nozzles {
            let start = nozzle_position(&last.snapshot, &last.attitude, *nozzle);
            let r = start.norm();
            let c = (r - surface) * (r + surface);
            let b = start.dot(direction);
            let discriminant = b * b - c;
            if ![r,c,b,discriminant].iter().all(|v| v.is_finite()) {
                return Err("Nonfinite plume light intersection".into());
            }
            if c <= 0. { continue; }
            let mut distance = 14. * extent;
            if b < 0. && discriminant >= 0. {
                distance = distance.min(c / (-b + discriminant.sqrt()));
            }
            if distance < 0.001 { continue; }
            let p0 = start.sub(offset);
            let p1 = start.add(direction.scale(distance)).sub(offset);
            if !p0.is_finite() || !p1.is_finite() { return Err("Nonfinite plume light rebase".into()); }
            lights.push(PlumeLight {
                p0: [p0.x,p0.y,p0.z], p1: [p1.x,p1.y,p1.z],
                radius: 0.85 * (0.5 + 0.5 * extent), emission: 3.5 * power,
                color: [1.,0.32,0.03],
            });
        }
        Ok(lights)
    }

    pub fn counts(&self) -> (usize, usize) {
        let flame = if self.last.as_ref().map(|l| l.active).unwrap_or(false) {
            self.nozzles.len() * FLAME_PER_NOZZLE
        } else {
            0
        };
        (self.smoke.len(), flame)
    }

    pub fn clear(&mut self) {
        self.smoke.clear();
        self.last = None;
        self.carry = 0.0;
        self.time = 0.0;
        self.serial = 0;
    }
}

/// Bounded single-scatter approximation for billboard kernels, not a fluid solver.
pub fn shade_smoke_particles(particles: &[PlumeParticle], lights: &[PlumeLight],
    eye: [f64;3], body_radius: f64, sun: [f64;3], sun_intensity: f64) -> Result<Vec<PlumeParticle>,String> {
    shade_smoke_particles_in_air(particles, lights, eye, body_radius, sun, sun_intensity, None)
}

#[derive(Clone, Copy, Debug)]
pub struct SmokeAtmosphere {
    pub thickness_scale: f64,
    pub density: f64,
}

// Bounded spherical exponential column, matching the engine's metre-based
// Rayleigh/Mie coefficients. A Sun visible above a cloud's geometric horizon
// can still be strongly extinguished by a long, low atmospheric path.
fn smoke_solar_transmission(position: Vec3, sun: Vec3, radius: f64, air: SmokeAtmosphere) -> [f64;3] {
    if air.density == 0. { return [1.;3]; }
    let outer = radius + 100000. * air.thickness_scale;
    let r = position.norm();
    let b = position.dot(sun);
    let discriminant = b*b + (outer-r)*(outer+r);
    if discriminant <= 0. { return [1.;3]; }
    let root = discriminant.sqrt();
    let start = (-b-root).max(0.);
    let end = -b+root;
    if end <= start { return [1.;3]; }
    let step = (end-start)/8.;
    let mut column = 0.;
    for i in 0..8 {
        let sample = position.add(sun.scale(start+(i as f64+0.5)*step));
        let height = (sample.norm()-radius).max(0.);
        column += (-height/8500.).exp()*step;
    }
    [5.802e-6,13.558e-6,33.100e-6].map(|beta| (-(beta+5.0e-6)*air.density*column).exp())
}

pub fn shade_smoke_particles_in_air(particles: &[PlumeParticle], lights: &[PlumeLight],
    eye: [f64;3], body_radius: f64, sun: [f64;3], sun_intensity: f64,
    atmosphere: Option<SmokeAtmosphere>) -> Result<Vec<PlumeParticle>,String> {
    if let Some(air) = atmosphere {
        if !air.thickness_scale.is_finite() || air.thickness_scale <= 0. || air.thickness_scale > 100.
            || !air.density.is_finite() || air.density < 0. || air.density > 100. {
            return Err("Invalid smoke atmosphere".into());
        }
    }
    if particles.len()>512 || lights.len()>MAX_NOZZLES || !eye.iter().all(|v|v.is_finite())
        || !body_radius.is_finite() || body_radius<=0. || !sun.iter().all(|v|v.is_finite())
        || !sun_intensity.is_finite() || sun_intensity<0. {
        return Err("Invalid smoke lighting frame".into());
    }
    let sun=Vec3::new(sun[0],sun[1],sun[2]);let sun_length=sun.norm();
    if sun_length<1e-8 || !sun_length.is_finite() { return Err("Invalid smoke Sun direction".into()); }
    let sun=sun.scale(1./sun_length);let eye=Vec3::new(eye[0],eye[1],eye[2]);
    let phase=|cos:f64| { let g=0.25; (1.-g*g)/(4.*std::f64::consts::PI*(1.+g*g-2.*g*cos.clamp(-1.,1.)).powf(1.5)) };
    for light in lights {
        if !light.p0.iter().chain(light.p1.iter()).chain(light.color.iter()).all(|v|v.is_finite())
            || !light.radius.is_finite() || light.radius<=0. || !light.emission.is_finite() || light.emission<0.
            || light.color.iter().any(|v|*v<0.) { return Err("Invalid smoke emitter".into()); }
    }
    let mut output=Vec::with_capacity(particles.len());
    for particle in particles {
        if !particle_finite(particle)||particle.radius<=0.||!(0. ..=1.).contains(&particle.opacity)
            ||particle.color.iter().any(|v|*v<0.||*v>65504.) { return Err("Invalid smoke particle".into()); }
        let mut p=particle.clone();let position=Vec3::new(p.position[0],p.position[1],p.position[2]);
        if p.smoke {
            let ray=position.sub(eye);let ray_length=ray.norm();
            let view=ray.scale(1./ray_length.max(1e-8));
            let height=position.norm()-body_radius;let b=position.dot(sun);
            let eclipsed=b<0.&&b*b>=height*(2.*body_radius+height);
            let solar=if eclipsed {0.} else {sun_intensity*0.06*phase(view.dot(sun))};
            let transmission = if solar > 0. {
                atmosphere.map_or([1.;3], |air| smoke_solar_transmission(position,sun,body_radius,air))
            } else { [0.;3] };
            let mut incident=[solar*transmission[0],solar*0.98*transmission[1],solar*0.94*transmission[2]];
            for light in lights {
                let a=Vec3::new(light.p0[0],light.p0[1],light.p0[2]);
                let b=Vec3::new(light.p1[0],light.p1[1],light.p1[2]);
                let segment=b.sub(a);let length=segment.norm();if length<1e-4 {continue;}
                let axis=segment.scale(1./length);let ap=a.sub(position);let x0=ap.dot(axis);
                let d=ap.sub(axis.scale(x0)).norm().max(light.radius);
                let integral=(((x0+length)/d).atan()-(x0/d).atan())/d;
                let omega=(2.*light.radius*integral).clamp(0.,4.*std::f64::consts::PI);
                let to_source=a.add(segment.scale(0.5)).sub(position);let distance=to_source.norm();
                let weight=omega*phase(view.dot(to_source.scale(1./distance.max(1e-8))))*light.emission;
                for i in 0..3 {incident[i]+=light.color[i]*weight;}
            }
            for i in 0..3 {p.color[i]*=incident[i];}
        }
        let relative=position.sub(eye);p.position=[relative.x,relative.y,relative.z];
        if !particle_finite(&p)||p.color.iter().any(|v|*v<0.||*v>65504.) {return Err("Smoke radiance exceeds HDR range".into());}
        output.push(p);
    }
    Ok(output)
}

struct Candidate {
    smoke: Vec<SmokeParticle>,
    carry: f64,
    time: f64,
    serial: u64,
    last: Option<LastFrame>,
}

fn nozzle_position(snapshot: &[f64; 20], attitude: &RocketAttitude, nozzle: [f64; 3]) -> Vec3 {
    let base = Vec3::new(snapshot[1], snapshot[2], snapshot[3]);
    // Exact JS sign: local nozzle z is applied against attitude.up.
    base.add(attitude.right.scale(nozzle[0]))
        .add(attitude.forward.scale(nozzle[1]))
        .add(attitude.up.scale(-nozzle[2]))
}

fn validate_config(config: &PlumeConfig) -> Result<(), String> {
    let n = config.nozzles.len();
    if n == 0 || n > MAX_NOZZLES {
        return Err("Invalid plume budget".into());
    }
    for nozzle in &config.nozzles {
        if !nozzle.iter().all(|v| v.is_finite()) {
            return Err("Invalid plume budget".into());
        }
    }
    if config.max_smoke > MAX_SMOKE_BUDGET {
        return Err("Invalid plume budget".into());
    }
    if !config.smoke_per_second.is_finite()
        || config.smoke_per_second < 0.0
        || config.smoke_per_second > MAX_SMOKE_RATE
    {
        return Err("Invalid plume budget".into());
    }
    if !config.lifetime.is_finite() || config.lifetime <= 0.0 || config.lifetime > MAX_LIFETIME {
        return Err("Invalid plume budget".into());
    }
    if !config.nominal_thrust_n.is_finite() || config.nominal_thrust_n <= 0.0 {
        return Err("Invalid plume budget".into());
    }
    Ok(())
}

fn validate_frame(
    dt: f64,
    snapshot: &[f64; 20],
    attitude: &RocketAttitude,
    wind: [f64; 3],
    ground_radius: Option<f64>,
) -> Result<(), String> {
    if !dt.is_finite() || dt < 0.0 || dt > MAX_DT {
        return Err("Invalid plume frame".into());
    }
    if snapshot[0] != 1.0 {
        return Err("Invalid plume frame".into());
    }
    // Strict ABI1: indices 1..=16 must be finite (apoapsis may be +inf).
    for i in 1..17 {
        if !snapshot[i].is_finite() {
            return Err("Invalid plume frame".into());
        }
    }
    if !attitude.forward.is_finite() || !attitude.right.is_finite() || !attitude.up.is_finite() {
        return Err("Invalid plume frame".into());
    }
    if !wind.iter().all(|v| v.is_finite()) {
        return Err("Invalid plume frame".into());
    }
    if let Some(r) = ground_radius {
        if !r.is_finite() || r <= 0.0 {
            return Err("Invalid plume frame".into());
        }
    }
    Ok(())
}

fn ensure_candidate_finite(candidate: &Candidate) -> Result<(), String> {
    if !candidate.carry.is_finite() || !candidate.time.is_finite() {
        return Err("Invalid plume intermediate".into());
    }
    for p in &candidate.smoke {
        if !p.position.is_finite()
            || !p.velocity.is_finite()
            || !p.age.is_finite()
            || !p.radius.is_finite()
            || !p.opacity.is_finite()
        {
            return Err("Invalid plume intermediate".into());
        }
    }
    Ok(())
}

fn particle_finite(p: &PlumeParticle) -> bool {
    p.position.iter().all(|v| v.is_finite())
        && p.radius.is_finite()
        && p.color.iter().all(|v| v.is_finite())
        && p.opacity.is_finite()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attitude() -> RocketAttitude {
        RocketAttitude {
            forward: Vec3::new(0.0, 1.0, 0.0),
            right: Vec3::new(1.0, 0.0, 0.0),
            up: Vec3::new(0.0, 0.0, -1.0),
        }
    }

    fn snapshot(air: f64) -> [f64; 20] {
        let mut s = [0.0; 20];
        s[0] = 1.0;
        s[2] = 6_371_025.0;
        s[8] = 1.0;
        s[11] = 100.0;
        s[13] = 1.0;
        s[14] = air;
        s[17] = f64::INFINITY;
        s
    }

    const ORIGIN: [f64; 3] = [0.0, 6_371_025.0, 0.0];

    #[test]
    fn flame_in_vacuum_smoke_only_with_atmosphere() {
        let mut plume = RocketPlume::new(PlumeConfig::new(vec![[0.0, -22.5, 0.0]], 1.0)).unwrap();
        plume
            .advance(0.25, &snapshot(0.0), attitude(), [0.0; 3], None)
            .unwrap();
        let particles = plume.particles(ORIGIN).unwrap();
        assert_eq!(particles.len(), 16);
        assert!(particles.iter().all(|p| !p.smoke && p.position[1] < -22.5));
        assert_eq!(plume.counts(), (0, 16));

        plume
            .advance(0.25, &snapshot(1.0), attitude(), [0.0; 3], None)
            .unwrap();
        assert!(plume.particles(ORIGIN).unwrap().iter().any(|p| p.smoke));

        let mut off = snapshot(1.0);
        off[13] = 0.0;
        off[11] = 0.0;
        plume
            .advance(0.25, &off, attitude(), [0.0; 3], None)
            .unwrap();
        assert!(plume.particles(ORIGIN).unwrap().iter().all(|p| p.smoke));
        assert_eq!(plume.counts().1, 0);
    }

    #[test]
    fn budget_expiry_ownership_and_clear() {
        let mut plume = RocketPlume::new(PlumeConfig {
            nozzles: vec![[0.0, 0.0, 0.0]],
            max_smoke: 10,
            smoke_per_second: 30.0,
            lifetime: 1.0,
            nominal_thrust_n: 1.0,
        })
        .unwrap();
        for _ in 0..100 {
            plume
                .advance(0.25, &snapshot(1.0), attitude(), [0.0; 3], None)
                .unwrap();
        }
        let mut particles = plume.particles(ORIGIN).unwrap();
        assert!(particles.len() <= 26);
        assert!(plume.counts().0 <= 10);
        particles[0].position[0] = 999.0;
        assert_ne!(plume.particles(ORIGIN).unwrap()[0].position[0], 999.0);

        let mut off = snapshot(1.0);
        off[13] = 0.0;
        off[11] = 0.0;
        for _ in 0..5 {
            plume
                .advance(0.25, &off, attitude(), [0.0; 3], None)
                .unwrap();
        }
        assert!(plume.particles(ORIGIN).unwrap().is_empty());
        plume.clear();
        assert!(plume.particles(ORIGIN).unwrap().is_empty());
        assert_eq!(plume.counts(), (0, 0));
    }

    #[test]
    fn throttle_extent_and_overlapping_kernels() {
        let mut plume = RocketPlume::new(PlumeConfig::new(vec![[0.0, 0.0, 0.0]], 100.0)).unwrap();
        plume
            .advance(0.0, &snapshot(0.0), attitude(), [0.0; 3], None)
            .unwrap();
        let full = plume.particles(ORIGIN).unwrap();
        for i in 1..full.len() {
            assert!(
                (full[i].position[1] - full[i - 1].position[1]).abs()
                    < full[i].radius + full[i - 1].radius
            );
        }
        let mut low = snapshot(0.0);
        low[11] = 25.0;
        plume
            .advance(0.0, &low, attitude(), [0.0; 3], None)
            .unwrap();
        let partial = plume.particles(ORIGIN).unwrap();
        assert!(partial.last().unwrap().position[1].abs() < full.last().unwrap().position[1].abs());
        assert!(partial[0].opacity < full[0].opacity);
    }

    #[test]
    fn rebase_and_invalid_admission() {
        let mut plume = RocketPlume::new(PlumeConfig::new(vec![[0.125, 0.0, 0.0]], 1.0)).unwrap();
        let mut s = snapshot(0.0);
        s[1] = 1.5e11;
        plume
            .advance(0.01, &s, attitude(), [0.0; 3], None)
            .unwrap();
        assert_eq!(
            plume.particles([1.5e11, 6_371_025.0, 0.0]).unwrap()[0].position[0],
            0.125
        );
        assert!(plume
            .advance(1.0, &s, attitude(), [0.0; 3], None)
            .is_err());
        assert!(RocketPlume::new(PlumeConfig {
            nozzles: vec![[0.0, 0.0, 0.0]],
            max_smoke: 10_000,
            smoke_per_second: 30.0,
            lifetime: 6.0,
            nominal_thrust_n: 1.0,
        })
        .is_err());
        assert!(RocketPlume::new(PlumeConfig::new(vec![], 1.0)).is_err());
        assert!(RocketPlume::new(PlumeConfig::new(vec![[0.0; 3]; 9], 1.0)).is_err());
        assert!(RocketPlume::new(PlumeConfig {
            nozzles: vec![[0.0, 0.0, 0.0]],
            max_smoke: 0,
            smoke_per_second: -1.0,
            lifetime: 6.0,
            nominal_thrust_n: 1.0,
        })
        .is_err());
        let mut bad_att = attitude();
        bad_att.forward.x = f64::NAN;
        assert!(plume
            .advance(0.01, &s, bad_att, [0.0; 3], None)
            .is_err());
        assert!(plume
            .advance(0.01, &s, attitude(), [f64::NAN, 0.0, 0.0], None)
            .is_err());
        assert!(plume
            .advance(0.01, &s, attitude(), [0.0; 3], Some(0.0))
            .is_err());
        // Rejected frames must not mutate serial/time/smoke.
        let before = plume.counts();
        let _ = plume.advance(1.0, &s, attitude(), [0.0; 3], None);
        assert_eq!(plume.counts(), before);
    }

    #[test]
    fn ground_projection_keeps_smoke_above_surface() {
        let mut plume = RocketPlume::new(PlumeConfig {
            nozzles: vec![[0.0, -24.9, 0.0]],
            max_smoke: 192,
            smoke_per_second: 30.0,
            lifetime: 6.0,
            nominal_thrust_n: 1.0,
        })
        .unwrap();
        plume
            .advance(
                0.25,
                &snapshot(1.0),
                attitude(),
                [0.0; 3],
                Some(6_371_000.0),
            )
            .unwrap();
        let mut off = snapshot(1.0);
        off[13] = 0.0;
        off[11] = 0.0;
        plume
            .advance(0.25, &off, attitude(), [0.0; 3], Some(6_371_000.0))
            .unwrap();
        let particles = plume.particles([0.0, 0.0, 0.0]).unwrap();
        assert!(!particles.is_empty());
        for p in particles {
            let dist = (p.position[0].hypot(p.position[1])).hypot(p.position[2]);
            assert!(dist >= 6_371_000.0 + p.radius - 1e-8);
        }
    }

    #[test]
    fn config_defaults_and_nozzle_z_sign() {
        let cfg = PlumeConfig::new(vec![[0.0, 0.0, 2.0]], 5.0);
        assert_eq!(cfg.max_smoke, 192);
        assert_eq!(cfg.smoke_per_second, 30.0);
        assert_eq!(cfg.lifetime, 6.0);
        let mut plume = RocketPlume::new(cfg).unwrap();
        // up = (0,0,-1); nozzle z=2 applies as up * -2 => (0,0,2) world offset.
        plume
            .advance(0.0, &snapshot(0.0), attitude(), [0.0; 3], None)
            .unwrap();
        let p = plume.particles(ORIGIN).unwrap();
        assert!((p[0].position[2] - 2.0).abs() < 1e-12);
    }
}
