//! Shared pure-Rust launch/coast kernel (f64 body-centered inertial).
//! No Soyuz mass/performance defaults. Hosts wire this module.

pub const G0: f64 = 9.80665;
const MAX_SUBSTEPS: u32 = 64;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Vec3 {
    pub const fn new(x: f64, y: f64, z: f64) -> Self {
        Self { x, y, z }
    }
    pub fn dot(self, o: Self) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }
    pub fn cross(self, o: Self) -> Self {
        Self::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }
    pub fn norm(self) -> f64 {
        self.x.hypot(self.y).hypot(self.z)
    }
    pub fn normalized(self) -> Option<Self> {
        let n = self.norm();
        (n.is_finite() && n > 0.0).then(|| Self::new(self.x / n, self.y / n, self.z / n))
    }
    pub fn scale(self, s: f64) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }
    pub fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }
    pub fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }
    pub fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.z.is_finite()
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CentralBody {
    pub radius: f64,
    pub mu: f64,
    pub density0: f64,
    pub scale_height: f64,
    pub atmosphere_height: f64,
}

/// Parallel `ignited` units burn together in each substep.
#[derive(Clone, Debug, PartialEq)]
pub struct Component {
    pub id: u32,
    pub dry_kg: f64,
    pub fuel_kg: f64,
    pub thrust_n: f64,
    pub isp_sec: f64,
    pub ignited: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Vehicle {
    pub pos: Vec3,
    pub vel: Vec3,
    pub components: Vec<Component>,
    pub payload_dry_kg: f64,
    pub throttle: f64,
    pub thrust_dir: Vec3,
}

/// Quadratic drag. Limits: isotropic Cd·A, no lift/Mach/Re, no wind.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AeroModel {
    pub enabled: bool,
    pub area_m2: f64,
    pub cd: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Debris {
    pub pos: Vec3,
    pub vel: Vec3,
    pub component: Component,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OrbitDiagnostic {
    pub bound: bool,
    pub periapsis_m: f64,
    pub apoapsis_m: f64,
    /// Bound + peri > radius+atm + nonzero |h|. Altitude alone never sets this.
    pub safe_orbit: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AtmosphereSample {
    pub altitude_m: f64,
    pub density: f64,
    pub smoke_ok: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EngineEffects {
    pub thrust_n: f64,
    pub propellant_kg_s: f64,
    pub flame_active: bool,
    pub smoke_density: f64,
}

fn ok_pos(v: f64) -> bool {
    v.is_finite() && v > 0.0
}

fn validate_body(b: &CentralBody) -> Result<(), &'static str> {
    if !ok_pos(b.radius) || !ok_pos(b.mu) {
        return Err("invalid central body radius/mu");
    }
    if !b.density0.is_finite()
        || b.density0 < 0.0
        || !ok_pos(b.scale_height)
        || !b.atmosphere_height.is_finite()
        || b.atmosphere_height < 0.0
    {
        return Err("invalid atmosphere parameters");
    }
    Ok(())
}

fn validate_component(c: &Component) -> Result<(), &'static str> {
    if ![c.dry_kg, c.fuel_kg, c.thrust_n, c.isp_sec]
        .iter()
        .all(|x| x.is_finite() && *x >= 0.0)
    {
        return Err("invalid component mass/thrust/isp");
    }
    if c.ignited && (c.thrust_n <= 0.0 || c.isp_sec <= 0.0) {
        return Err("ignited component needs positive thrust and isp");
    }
    Ok(())
}

fn validate_vehicle(v: &Vehicle) -> Result<(), &'static str> {
    let mass = vehicle_mass_kg(v);
    if !(mass > 0.0 && mass.is_finite()) {
        return Err("invalid total vehicle mass");
    }
    if !v.pos.is_finite() || !v.vel.is_finite() || !v.thrust_dir.is_finite() {
        return Err("non-finite vehicle state");
    }
    if !v.payload_dry_kg.is_finite() || v.payload_dry_kg < 0.0 {
        return Err("invalid payload mass");
    }
    if !v.throttle.is_finite() || !(0.0..=1.0).contains(&v.throttle) {
        return Err("throttle must be in [0,1]");
    }
    if v.components.len() > 64 {
        return Err("too many vehicle components");
    }
    for (i, c) in v.components.iter().enumerate() {
        if c.id == 0 || v.components[..i].iter().any(|previous| previous.id == c.id) {
            return Err("component ids must be unique and nonzero");
        }
        validate_component(c)?;
    }
    Ok(())
}

fn validate_aero(a: &AeroModel) -> Result<(), &'static str> {
    if !a.area_m2.is_finite() || a.area_m2 < 0.0 || !a.cd.is_finite() || a.cd < 0.0 {
        return Err("invalid aero model");
    }
    Ok(())
}

pub fn vehicle_mass_kg(v: &Vehicle) -> f64 {
    v.payload_dry_kg
        + v.components
            .iter()
            .map(|c| c.dry_kg + c.fuel_kg)
            .sum::<f64>()
}

pub fn atmosphere_density(body: &CentralBody, pos: Vec3) -> Result<f64, &'static str> {
    validate_body(body)?;
    if !pos.is_finite() {
        return Err("non-finite position");
    }
    let h = pos.norm() - body.radius;
    if !h.is_finite() {
        return Err("non-finite radius");
    }
    Ok(if h >= body.atmosphere_height {
        0.0
    } else if h <= 0.0 {
        body.density0
    } else {
        body.density0 * (-h / body.scale_height).exp()
    })
}

/// Rocket combustion does not require atmospheric oxygen. Actual flame still
/// requires an attached, ignited engine with fuel and positive throttle.
pub fn atmosphere_sample(body: &CentralBody, pos: Vec3) -> Result<AtmosphereSample, &'static str> {
    let density = atmosphere_density(body, pos)?;
    let in_air = density > 0.0;
    Ok(AtmosphereSample {
        altitude_m: pos.norm() - body.radius,
        density,
        smoke_ok: in_air,
    })
}

/// Rendering/audio consume actual propulsion, not the throttle button alone.
pub fn engine_effects(
    body: &CentralBody,
    vehicle: &Vehicle,
) -> Result<EngineEffects, &'static str> {
    validate_vehicle(vehicle)?;
    let mut thrust_n = 0.0;
    let mut propellant_kg_s = 0.0;
    for c in &vehicle.components {
        if c.ignited && c.fuel_kg > 0.0 && c.thrust_n > 0.0 && vehicle.throttle > 0.0 {
            let thrust = vehicle.throttle * c.thrust_n;
            thrust_n += thrust;
            propellant_kg_s += thrust / (c.isp_sec * G0);
        }
    }
    if !thrust_n.is_finite() || !propellant_kg_s.is_finite() {
        return Err("propulsion outside finite range");
    }
    let flame_active = thrust_n > 0.0;
    let density = atmosphere_density(body, vehicle.pos)?;
    Ok(EngineEffects {
        thrust_n,
        propellant_kg_s,
        flame_active,
        smoke_density: if flame_active { density } else { 0.0 },
    })
}

pub fn orbit_diagnostic(
    body: &CentralBody,
    pos: Vec3,
    vel: Vec3,
) -> Result<OrbitDiagnostic, &'static str> {
    validate_body(body)?;
    if !pos.is_finite() || !vel.is_finite() {
        return Err("non-finite r/v");
    }
    let r = pos.norm();
    if !(r > 0.0 && r.is_finite()) {
        return Err("position at origin");
    }
    let v2 = vel.dot(vel);
    let energy = 0.5 * v2 - body.mu / r;
    let bound = energy < 0.0;
    let h = pos.cross(vel);
    let h2 = h.dot(h);
    let e = pos
        .scale(v2 - body.mu / r)
        .sub(vel.scale(pos.dot(vel)))
        .scale(1.0 / body.mu)
        .norm();
    if !energy.is_finite() || !h2.is_finite() || !e.is_finite() {
        return Err("orbital diagnostics outside finite range");
    }
    let (peri, apo) = if bound {
        let a = -body.mu / (2.0 * energy);
        ((a * (1.0 - e)).max(0.0), a * (1.0 + e))
    } else {
        (h2 / body.mu / (1.0 + e).max(1e-15), f64::INFINITY)
    };
    Ok(OrbitDiagnostic {
        bound,
        periapsis_m: peri,
        apoapsis_m: apo,
        safe_orbit: bound
            && peri.is_finite()
            && peri > body.radius + body.atmosphere_height
            && h2 > 0.0,
    })
}

fn acceleration(
    body: &CentralBody,
    pos: Vec3,
    mass: f64,
    thrust: Vec3,
) -> Result<Vec3, &'static str> {
    let r = pos.norm();
    if !(r > 0.0 && r.is_finite()) {
        return Err("singular gravity");
    }
    let a = pos
        .scale(-(body.mu / r) / r / r)
        .add(thrust.scale(1.0 / mass));
    if !a.is_finite() {
        return Err("non-finite acceleration");
    }
    Ok(a)
}

// Exact constant-density quadratic drag subflow; cannot reverse velocity.
// Atmosphere is stationary in this first model (no wind/planet rotation yet).
fn drag(
    body: &CentralBody,
    aero: &AeroModel,
    pos: Vec3,
    vel: Vec3,
    mass: f64,
    dt: f64,
) -> Result<Vec3, &'static str> {
    if !aero.enabled {
        return Ok(vel);
    }
    let rate = 0.5 * atmosphere_density(body, pos)? * aero.cd * aero.area_m2 / mass;
    let denominator = 1.0 + rate * vel.norm() * dt;
    if !denominator.is_finite() {
        return Err("drag outside finite range");
    }
    Ok(vel.scale(1.0 / denominator))
}

/// Bounded second-order gravity/thrust kick-drift-kick, with split quadratic drag.
/// Work is transactional; invalid input or any arithmetic failure leaves state intact.
pub fn step(
    body: &CentralBody,
    vehicle: &mut Vehicle,
    aero: &AeroModel,
    dt: f64,
    substeps: u32,
) -> Result<(), &'static str> {
    validate_body(body)?;
    validate_vehicle(vehicle)?;
    validate_aero(aero)?;
    if !dt.is_finite() || !(0.0..=1.0).contains(&dt) {
        return Err("dt must be 0..1 seconds");
    }
    if substeps == 0 || substeps > MAX_SUBSTEPS || dt / substeps as f64 > 0.05 {
        return Err("substeps must be 1..64 with at most 50ms per substep");
    }
    if dt == 0.0 {
        return Ok(());
    }
    let mut next = vehicle.clone();
    let h = dt / substeps as f64;
    let thrusting = next.throttle > 0.0
        && next
            .components
            .iter()
            .any(|c| c.ignited && c.fuel_kg > 0.0 && c.thrust_n > 0.0);
    let dir = match next.thrust_dir.normalized() {
        Some(d) => d,
        None if thrusting => return Err("thrust direction must be nonzero when thrusting"),
        None => Vec3::default(),
    };
    for _ in 0..substeps {
        let before = vehicle_mass_kg(&next);
        let mut force = Vec3::default();
        for c in &mut next.components {
            if !(c.ignited && c.fuel_kg > 0.0 && c.thrust_n > 0.0 && next.throttle > 0.0) {
                continue;
            }
            let commanded = next.throttle * c.thrust_n;
            let mdot = commanded / (c.isp_sec * G0);
            if !(mdot > 0.0 && mdot.is_finite()) {
                return Err("mass flow outside finite range");
            }
            let burn = (mdot * h).min(c.fuel_kg);
            let effective_thrust = (burn / h) * c.isp_sec * G0;
            c.fuel_kg -= burn;
            force = force.add(dir.scale(effective_thrust));
        }
        let mass = before * 0.5 + vehicle_mass_kg(&next) * 0.5;
        if !(mass > 0.0 && mass.is_finite()) {
            return Err("invalid vehicle mass");
        }
        let velocity = drag(body, aero, next.pos, next.vel, mass, h * 0.5)?;
        let half = velocity.add(acceleration(body, next.pos, mass, force)?.scale(h * 0.5));
        let position = next.pos.add(half.scale(h));
        let velocity = half.add(acceleration(body, position, mass, force)?.scale(h * 0.5));
        next.vel = drag(body, aero, position, velocity, mass, h * 0.5)?;
        next.pos = position;
        if !next.pos.is_finite() || !next.vel.is_finite() {
            return Err("non-finite integrated state");
        }
    }
    *vehicle = next;
    Ok(())
}

/// Detach by stable authored ID. Relative debris/remainder velocity is exactly
/// sep_rel_vel; their centre-of-mass velocity is unchanged.
pub fn jettison(
    vehicle: &mut Vehicle,
    component_id: u32,
    sep_rel_vel: Vec3,
) -> Result<Debris, &'static str> {
    validate_vehicle(vehicle)?;
    if !sep_rel_vel.is_finite() {
        return Err("non-finite separation velocity");
    }
    let index = vehicle
        .components
        .iter()
        .position(|c| c.id == component_id)
        .ok_or("component already detached or unknown")?;
    let component = vehicle.components[index].clone();
    let detached_mass = component.dry_kg + component.fuel_kg;
    let remaining_mass = vehicle.payload_dry_kg
        + vehicle
            .components
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != index)
            .map(|(_, c)| c.dry_kg + c.fuel_kg)
            .sum::<f64>();
    let total = detached_mass + remaining_mass;
    if !(detached_mass > 0.0 && remaining_mass > 0.0 && total.is_finite()) {
        return Err("invalid separation masses");
    }
    let debris_velocity = vehicle.vel.add(sep_rel_vel.scale(remaining_mass / total));
    let remaining_velocity = vehicle.vel.sub(sep_rel_vel.scale(detached_mass / total));
    if !debris_velocity.is_finite() || !remaining_velocity.is_finite() {
        return Err("non-finite separation velocity");
    }
    vehicle.components.remove(index);
    vehicle.vel = remaining_velocity;
    Ok(Debris {
        pos: vehicle.pos,
        vel: debris_velocity,
        component,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body() -> CentralBody {
        CentralBody {
            radius: 6.371e6,
            mu: 3.986004418e14,
            density0: 1.225,
            scale_height: 8500.0,
            atmosphere_height: 120_000.0,
        }
    }

    fn coast(pos: Vec3, vel: Vec3) -> Vehicle {
        Vehicle {
            pos,
            vel,
            components: vec![Component {
                id: 1,
                dry_kg: 1000.0,
                fuel_kg: 0.0,
                thrust_n: 0.0,
                isp_sec: 300.0,
                ignited: false,
            }],
            payload_dry_kg: 100.0,
            throttle: 0.0,
            thrust_dir: Vec3::new(0.0, 1.0, 0.0),
        }
    }

    fn inert(id: u32, dry: f64, fuel: f64) -> Component {
        Component {
            id,
            dry_kg: dry,
            fuel_kg: fuel,
            thrust_n: 0.0,
            isp_sec: 300.0,
            ignited: false,
        }
    }

    #[test]
    fn circular_coast_stays_near_radius() {
        let b = body();
        let r = b.radius + 400_000.0;
        let mut veh = coast(
            Vec3::new(r, 0.0, 0.0),
            Vec3::new(0.0, (b.mu / r).sqrt(), 0.0),
        );
        let period = 2.0 * std::f64::consts::PI * (r * r * r / b.mu).sqrt();
        let n = (period / 0.25).ceil() as u32;
        let initial = veh.clone();
        let mut max_radius_error: f64 = 0.0;
        for _ in 0..n {
            step(&b, &mut veh, &AeroModel::default(), period / n as f64, 8).unwrap();
            max_radius_error = max_radius_error.max((veh.pos.norm() - r).abs());
        }
        assert!(max_radius_error < 0.1, "radial error {max_radius_error}");
        assert!(veh.pos.sub(initial.pos).norm() < 0.1);
        let d = orbit_diagnostic(&b, veh.pos, veh.vel).unwrap();
        assert!(d.bound && d.safe_orbit);
    }

    #[test]
    fn radial_rise_not_safe_orbit() {
        let b = body();
        let mut veh = coast(
            Vec3::new(b.radius + 1_000.0, 0.0, 0.0),
            Vec3::new(2_000.0, 0.0, 0.0),
        );
        for _ in 0..40 {
            step(&b, &mut veh, &AeroModel::default(), 1.0, 32).unwrap();
        }
        assert!(!orbit_diagnostic(&b, veh.pos, veh.vel).unwrap().safe_orbit);
        let _ = atmosphere_sample(&b, veh.pos).unwrap();
    }

    #[test]
    fn escape_unbound() {
        let b = body();
        let r = b.radius + 400_000.0;
        let d = orbit_diagnostic(
            &b,
            Vec3::new(r, 0.0, 0.0),
            Vec3::new(0.0, (2.0 * b.mu / r).sqrt() * 1.05, 0.0),
        )
        .unwrap();
        assert!(!d.bound && !d.safe_orbit && d.apoapsis_m.is_infinite());
    }

    #[test]
    fn fuel_limit_stops_thrust() {
        let b = body();
        let mut veh = Vehicle {
            pos: Vec3::new(b.radius + 200_000.0, 0.0, 0.0),
            vel: Vec3::default(),
            components: vec![Component {
                id: 1,
                dry_kg: 500.0,
                fuel_kg: 5.0,
                thrust_n: 50_000.0,
                isp_sec: 300.0,
                ignited: true,
            }],
            payload_dry_kg: 50.0,
            throttle: 1.0,
            thrust_dir: Vec3::new(0.0, 1.0, 0.0),
        };
        for _ in 0..500 {
            step(&b, &mut veh, &AeroModel::default(), 0.05, 2).unwrap();
        }
        assert!(veh.components[0].fuel_kg < 1e-9);
        let fuel = veh.components[0].fuel_kg;
        step(&b, &mut veh, &AeroModel::default(), 1.0, 32).unwrap();
        assert_eq!(veh.components[0].fuel_kg, fuel);
    }

    #[test]
    fn parallel_engines_burn() {
        let b = body();
        let mk = |id, fuel| Component {
            id,
            dry_kg: 100.0,
            fuel_kg: fuel,
            thrust_n: 10_000.0,
            isp_sec: 250.0,
            ignited: true,
        };
        let mut veh = Vehicle {
            pos: Vec3::new(b.radius + 50_000.0, 0.0, 0.0),
            vel: Vec3::new(0.0, 1000.0, 0.0),
            components: vec![mk(1, 20.), mk(2, 20.), mk(3, 20.), mk(4, 20.), mk(5, 40.)],
            payload_dry_kg: 200.0,
            throttle: 1.0,
            thrust_dir: Vec3::new(0.0, 1.0, 0.0),
        };
        let before: Vec<_> = veh.components.iter().map(|c| c.fuel_kg).collect();
        step(&b, &mut veh, &AeroModel::default(), 0.5, 16).unwrap();
        for (i, c) in veh.components.iter().enumerate() {
            assert!(c.fuel_kg < before[i]);
        }
    }

    #[test]
    fn jettison_mass_momentum() {
        let mut veh = Vehicle {
            pos: Vec3::new(7e6, 0.0, 0.0),
            vel: Vec3::new(0.0, 7000.0, 0.0),
            components: vec![inert(10, 1000.0, 200.0), inert(20, 500.0, 50.0)],
            payload_dry_kg: 100.0,
            throttle: 0.0,
            thrust_dir: Vec3::new(0.0, 1.0, 0.0),
        };
        let m0 = vehicle_mass_kg(&veh);
        let p0 = veh.vel.scale(m0);
        let d = jettison(&mut veh, 10, Vec3::new(10.0, 0.0, 0.0)).unwrap();
        assert!((d.vel.sub(veh.vel).x - 10.0).abs() < 1e-12);
        let snapshot = veh.clone();
        assert!(jettison(&mut veh, 10, Vec3::default()).is_err());
        assert_eq!(veh, snapshot);
        assert!((d.component.fuel_kg - 200.0).abs() < 1e-12);
        let md = d.component.dry_kg + d.component.fuel_kg;
        let mr = vehicle_mass_kg(&veh);
        assert!((md + mr - m0).abs() < 1e-9);
        let p = d.vel.scale(md).add(veh.vel.scale(mr));
        assert!((p.x - p0.x).abs() < 1e-6 && (p.y - p0.y).abs() < 1e-6);
        assert!(jettison(&mut veh, 99, Vec3::default()).is_err());
    }

    #[test]
    fn invalid_rolls_back() {
        let b = body();
        let mut veh = coast(
            Vec3::new(b.radius + 1e5, 0.0, 0.0),
            Vec3::new(0.0, 1000.0, 0.0),
        );
        let before = veh.clone();
        assert!(step(&b, &mut veh, &AeroModel::default(), f64::NAN, 4).is_err());
        assert_eq!(veh, before);
        veh.throttle = 2.0;
        let before = veh.clone();
        assert!(step(&b, &mut veh, &AeroModel::default(), 0.1, 4).is_err());
        assert_eq!(veh, before);
        veh.throttle = 1.0;
        veh.components[0].ignited = true;
        veh.components[0].thrust_n = 1000.0;
        veh.components[0].fuel_kg = 10.0;
        veh.thrust_dir = Vec3::default();
        let before = veh.clone();
        assert!(step(&b, &mut veh, &AeroModel::default(), 0.1, 4).is_err());
        assert_eq!(veh, before);
    }

    #[test]
    fn flame_in_vacuum_but_smoke_only_with_air_and_burning_engine() {
        let b = body();
        let mut v = coast(Vec3::new(b.radius + 200_000.0, 0.0, 0.0), Vec3::default());
        v.components[0].fuel_kg = 1.0;
        v.components[0].thrust_n = 1000.0;
        v.components[0].ignited = true;
        v.throttle = 1.0;
        let vacuum = engine_effects(&b, &v).unwrap();
        assert!(vacuum.flame_active);
        assert_eq!(vacuum.smoke_density, 0.0);
        v.pos.x = b.radius + 100.0;
        assert!(engine_effects(&b, &v).unwrap().smoke_density > 0.0);
        v.components[0].fuel_kg = 0.0;
        let empty = engine_effects(&b, &v).unwrap();
        assert!(!empty.flame_active);
        assert_eq!(empty.smoke_density, 0.0);
        v.components[0].fuel_kg = 1.0;
        v.throttle = 0.0;
        assert!(!engine_effects(&b, &v).unwrap().flame_active);
    }

    #[test]
    fn bounds_ids_and_nonfinite_intermediates_reject_transactionally() {
        let b = body();
        let mut v = coast(Vec3::new(b.radius + 200_000.0, 0.0, 0.0), Vec3::default());
        for (dt, n) in [(2.0, 64), (1.0, 1), (0.1, 0), (0.1, 65)] {
            let before = v.clone();
            assert!(step(&b, &mut v, &AeroModel::default(), dt, n).is_err());
            assert_eq!(v, before);
        }
        v.components.push(v.components[0].clone());
        let before = v.clone();
        assert!(jettison(&mut v, 1, Vec3::default()).is_err());
        assert_eq!(v, before);
        v.components.pop();
        v.components[0].ignited = true;
        v.components[0].fuel_kg = 1.0;
        v.components[0].thrust_n = 1e308;
        v.components[0].isp_sec = 1e-308;
        v.throttle = 1.0;
        let before = v.clone();
        assert!(step(&b, &mut v, &AeroModel::default(), 0.01, 1).is_err());
        assert_eq!(v, before);
        assert!(
            orbit_diagnostic(&b, Vec3::new(1e308, 0.0, 0.0), Vec3::new(1e308, 0.0, 0.0)).is_err()
        );
    }

    #[test]
    fn strong_drag_never_reverses_horizontal_motion() {
        let b = body();
        let mut v = coast(
            Vec3::new(b.radius + 1000.0, 0.0, 0.0),
            Vec3::new(0.0, 1000.0, 0.0),
        );
        let aero = AeroModel {
            enabled: true,
            area_m2: 1e6,
            cd: 1.0,
        };
        step(&b, &mut v, &aero, 0.05, 1).unwrap();
        assert!(v.vel.y > 0.0 && v.vel.y < 1000.0);
    }

    #[test]
    fn propellant_exhaust_velocity_matches_ideal_rocket_equation() {
        let mut b = body();
        b.mu = 1e-6;
        b.atmosphere_height = 0.0;
        let mut v = coast(Vec3::new(b.radius + 200_000.0, 0.0, 0.0), Vec3::default());
        v.components[0].fuel_kg = 100.0;
        v.components[0].thrust_n = 10_000.0;
        v.components[0].isp_sec = 300.0;
        v.components[0].ignited = true;
        v.throttle = 1.0;
        let start_mass = vehicle_mass_kg(&v);
        for _ in 0..4000 {
            step(&b, &mut v, &AeroModel::default(), 0.01, 1).unwrap();
        }
        assert_eq!(v.components[0].fuel_kg, 0.0);
        let expected = 300.0 * G0 * (start_mass / vehicle_mass_kg(&v)).ln();
        assert!(
            (v.vel.y - expected).abs() < 1e-4,
            "{} vs {}",
            v.vel.y,
            expected
        );
    }
}
