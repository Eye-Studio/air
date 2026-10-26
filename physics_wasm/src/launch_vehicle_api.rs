//! Thin owned WASM/native adapter. Units, propagation and staging stay in the
//! shared kernel; no JS duplicate integrator or borrowed linear-memory views.

use crate::launch_vehicle::{self as flight, AeroModel, CentralBody, Component, Vec3, Vehicle};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

fn boolean(value: f64) -> Result<bool, String> {
    match value {
        0.0 => Ok(false),
        1.0 => Ok(true),
        _ => Err("flag must be exactly 0 or 1".into()),
    }
}
fn component_id(value: f64) -> Result<u32, String> {
    if !value.is_finite() || value < 1.0 || value > u32::MAX as f64 || value.fract() != 0.0 {
        return Err("component id must be a nonzero u32".into());
    }
    Ok(value as u32)
}
fn aero(values: &[f64]) -> Result<AeroModel, String> {
    if values.len() != 3 || values.iter().any(|v| !v.is_finite() || *v < 0.0) {
        return Err("aerodynamics require [enabled, Cd, area_m2]".into());
    }
    Ok(AeroModel {
        enabled: boolean(values[0])?,
        cd: values[1],
        area_m2: values[2],
    })
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct RocketFlight {
    body: CentralBody,
    vehicle: Vehicle,
    aero: AeroModel,
    // Authored capacities belong only to this owner's currently attached IDs.
    propellant_capacities: Vec<(u32, f64)>,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl RocketFlight {
    /// Body: radius, mu, density0, scaleHeight, atmosphereHeight.
    /// State: position3, velocity3, direction3, payloadKg, throttle.
    /// Components: repeated id,dryKg,fuelKg,thrustN,IspSeconds,ignited.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(
        body: &[f64],
        state: &[f64],
        components: &[f64],
        aerodynamic: &[f64],
    ) -> Result<RocketFlight, String> {
        if body.len() != 5
            || state.len() != 11
            || components.len() % 6 != 0
            || components.len() > 64 * 6
        {
            return Err("invalid rocket packet dimensions".into());
        }
        let body = CentralBody {
            radius: body[0],
            mu: body[1],
            density0: body[2],
            scale_height: body[3],
            atmosphere_height: body[4],
        };
        let direction = Vec3::new(state[6], state[7], state[8])
            .normalized()
            .ok_or("invalid rocket direction")?;
        let mut stages = Vec::with_capacity(components.len() / 6);
        for c in components.chunks_exact(6) {
            if !c[0].is_finite() || c[0] < 1.0 || c[0] > u32::MAX as f64 || c[0].fract() != 0.0 {
                return Err("component id must be a nonzero u32".into());
            }
            stages.push(Component {
                id: c[0] as u32,
                dry_kg: c[1],
                fuel_kg: c[2],
                thrust_n: c[3],
                isp_sec: c[4],
                ignited: boolean(c[5])?,
            });
        }
        let mut result = Self {
            body,
            aero: aero(aerodynamic)?,
            propellant_capacities: stages.iter().map(|c| (c.id, c.fuel_kg)).collect(),
            vehicle: Vehicle {
                pos: Vec3::new(state[0], state[1], state[2]),
                vel: Vec3::new(state[3], state[4], state[5]),
                thrust_dir: direction,
                payload_dry_kg: state[9],
                throttle: state[10],
                components: stages,
            },
        };
        result.validate()?;
        Ok(result)
    }

    pub fn advance(&mut self, seconds: f64) -> Result<(), String> {
        if !seconds.is_finite() || !(0.0..=1.0).contains(&seconds) {
            return Err("advance requires 0..1 seconds".into());
        }
        let substeps = (seconds / 0.02).ceil().max(1.0) as u32;
        let mut candidate = self.vehicle.clone();
        flight::step(&self.body, &mut candidate, &self.aero, seconds, substeps)
            .map_err(String::from)?;
        self.validate_state(&candidate)?;
        self.vehicle = candidate;
        Ok(())
    }

    pub fn set_throttle(&mut self, throttle: f64) -> Result<(), String> {
        if !throttle.is_finite() || !(0.0..=1.0).contains(&throttle) {
            return Err("throttle must be 0..1".into());
        }
        let mut candidate = self.vehicle.clone();
        candidate.throttle = throttle;
        self.validate_state(&candidate)?;
        self.vehicle = candidate;
        Ok(())
    }

    /// Debug-only mass addition; does not advance, reset or snap the flight state.
    pub fn refill_propellant(&mut self) -> Result<(), String> {
        self.validate_state(&self.vehicle)?;
        if self.propellant_capacities.len() != self.vehicle.components.len() {
            return Err("invalid propellant capacity ownership".into());
        }
        let mut candidate = self.vehicle.clone();
        for component in &mut candidate.components {
            let capacity = self.propellant_capacity(component.id)?;
            component.fuel_kg = capacity;
        }
        self.validate_state(&candidate)?;
        self.vehicle = candidate;
        Ok(())
    }

    /// Apply only the contact solver's displacement and impulse after propagation.
    /// Gravity, thrust, fuel and the final kick remain owned by the shared kernel.
    pub fn apply_contact_correction(
        &mut self,
        displacement: &[f64],
        delta_velocity: &[f64],
    ) -> Result<(), String> {
        if displacement.len() != 3 || delta_velocity.len() != 3
            || displacement.iter().chain(delta_velocity).any(|v| !v.is_finite())
        {
            return Err("contact correction requires finite displacement3 and delta_velocity3".into());
        }
        let mut candidate = self.vehicle.clone();
        candidate.pos = candidate.pos.add(Vec3::new(displacement[0], displacement[1], displacement[2]));
        candidate.vel = candidate.vel.add(Vec3::new(delta_velocity[0], delta_velocity[1], delta_velocity[2]));
        self.validate_state(&candidate)?;
        self.vehicle = candidate;
        Ok(())
    }

    pub fn set_direction(&mut self, x: f64, y: f64, z: f64) -> Result<(), String> {
        let direction = Vec3::new(x, y, z)
            .normalized()
            .ok_or("direction must be finite and nonzero")?;
        self.vehicle.thrust_dir = direction;
        Ok(())
    }

    pub fn set_ignited(&mut self, id: f64, ignited: f64) -> Result<(), String> {
        let id = component_id(id)?;
        let ignited = boolean(ignited)?;
        let i = self
            .vehicle
            .components
            .iter()
            .position(|c| c.id == id)
            .ok_or("unknown or detached component")?;
        let c = &self.vehicle.components[i];
        if ignited && (!(c.isp_sec > 0.0) || !(c.thrust_n > 0.0) || !(c.fuel_kg > 0.0)) {
            return Err("engine cannot ignite".into());
        }
        let mut candidate = self.vehicle.clone();
        candidate.components[i].ignited = ignited;
        self.validate_state(&candidate)?;
        self.vehicle = candidate;
        Ok(())
    }

    pub fn set_aerodynamics(&mut self, values: &[f64]) -> Result<(), String> {
        self.aero = aero(values)?;
        Ok(())
    }

    /// Returns an independently owned coasting body, not a second alias to parent.
    /// The caller authors aerodynamics for each post-separation body separately.
    pub fn separate(
        &mut self,
        id: f64,
        velocity: &[f64],
        aerodynamic: &[f64],
    ) -> Result<RocketFlight, String> {
        if velocity.len() != 3 {
            return Err("separation needs relative velocity3".into());
        }
        let id = component_id(id)?;
        let child_aero = aero(aerodynamic)?;
        let capacity = self.propellant_capacity(id)?;
        let mut candidate = self.vehicle.clone();
        let debris = flight::jettison(
            &mut candidate,
            id,
            Vec3::new(velocity[0], velocity[1], velocity[2]),
        )
        .map_err(String::from)?;
        let mut child = Self {
            body: self.body,
            aero: child_aero,
            propellant_capacities: vec![(id, capacity)],
            vehicle: Vehicle {
                pos: debris.pos,
                vel: debris.vel,
                thrust_dir: self.vehicle.thrust_dir,
                payload_dry_kg: 0.0,
                throttle: 0.0,
                components: vec![debris.component],
            },
        };
        child.validate()?;
        self.validate_state(&candidate)?;
        self.vehicle = candidate;
        self.propellant_capacities.retain(|(attached_id, _)| *attached_id != id);
        Ok(child)
    }

    /// Owned copy, ABI1: version,pos3,vel3,dir3,mass,thrust,flow,flame,smokeDensity,
    /// altitude,periapsisRadius,apoapsisRadius,bound,safeOrbit (20 f64 values).
    /// Infinite apoapsis is intentional for unbound trajectories, never a NaN.
    pub fn snapshot(&self) -> Result<Vec<f64>, String> {
        let orbit = flight::orbit_diagnostic(&self.body, self.vehicle.pos, self.vehicle.vel)
            .map_err(String::from)?;
        let effects = flight::engine_effects(&self.body, &self.vehicle).map_err(String::from)?;
        let v = &self.vehicle;
        Ok(vec![
            1.0,
            v.pos.x,
            v.pos.y,
            v.pos.z,
            v.vel.x,
            v.vel.y,
            v.vel.z,
            v.thrust_dir.x,
            v.thrust_dir.y,
            v.thrust_dir.z,
            flight::vehicle_mass_kg(v),
            effects.thrust_n,
            effects.propellant_kg_s,
            if effects.flame_active { 1.0 } else { 0.0 },
            effects.smoke_density,
            v.pos.norm() - self.body.radius,
            orbit.periapsis_m,
            orbit.apoapsis_m,
            if orbit.bound { 1.0 } else { 0.0 },
            if orbit.safe_orbit { 1.0 } else { 0.0 },
        ])
    }

    pub fn components(&self) -> Vec<f64> {
        self.vehicle
            .components
            .iter()
            .flat_map(|c| {
                [
                    c.id as f64,
                    c.dry_kg,
                    c.fuel_kg,
                    c.thrust_n,
                    c.isp_sec,
                    if c.ignited { 1.0 } else { 0.0 },
                ]
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn vehicle() -> RocketFlight {
        vehicle_with_fuel(20.0, 20.0)
    }
    fn vehicle_with_fuel(first: f64, second: f64) -> RocketFlight {
        let r: f64 = 6_771_000.0;
        let mu: f64 = 3.986004418e14;
        RocketFlight::new(
            &[6_371_000.0, mu, 1.225, 8500.0, 120_000.0],
            &[
                r,
                0.0,
                0.0,
                0.0,
                (mu / r).sqrt(),
                0.0,
                0.0,
                1.0,
                0.0,
                10.0,
                0.0,
            ],
            &[
                10.0, 100.0, first, 1000.0, 300.0, 1.0,
                20.0, 100.0, second, 1000.0, 300.0, 1.0,
            ],
            &[0.0, 0.0, 0.0],
        )
        .unwrap()
    }
    #[test]
    fn snapshots_are_owned_and_propulsion_is_driven_by_the_shared_kernel() {
        let mut v = vehicle();
        let mut a = v.snapshot().unwrap();
        assert_eq!(a.len(), 20);
        assert_eq!(a[0], 1.0);
        assert_eq!(a[19], 1.0);
        a[1] = 0.0;
        assert_ne!(v.snapshot().unwrap()[1], 0.0);
        v.set_throttle(1.0).unwrap();
        let before = v.snapshot().unwrap();
        assert_eq!(before[11], 2000.0);
        assert_eq!(before[13], 1.0);
        assert_eq!(before[14], 0.0);
        v.advance(0.5).unwrap();
        assert!(v.snapshot().unwrap()[10] < before[10]);
    }
    #[test]
    fn refill_restores_authored_fuel_and_mass_without_changing_flight_state() {
        let mut v = vehicle_with_fuel(13.0, 37.0);
        let full = v.vehicle.clone();
        let full_mass = v.snapshot().unwrap()[10];
        v.set_throttle(0.75).unwrap();
        v.set_direction(1.0, 2.0, 3.0).unwrap();
        v.set_ignited(20.0, 0.0).unwrap();
        v.advance(0.5).unwrap();
        let before = v.snapshot().unwrap();
        assert!(before[10] < full_mass);
        let mut expected = v.vehicle.clone();
        for (component, authored) in expected.components.iter_mut().zip(&full.components) {
            component.fuel_kg = authored.fuel_kg;
        }
        v.refill_propellant().unwrap();
        assert_eq!(v.vehicle, expected);
        let after = v.snapshot().unwrap();
        assert_eq!(after[10], full_mass);
        assert!(after[10] > before[10]);
        assert_eq!(&after[..10], &before[..10]);
        assert_eq!(&after[15..], &before[15..]);
        let components = v.components();
        v.refill_propellant().unwrap();
        assert_eq!(v.snapshot().unwrap(), after);
        assert_eq!(v.components(), components);
    }
    #[test]
    fn separated_owners_refill_only_their_original_attached_capacities() {
        let mut parent = vehicle_with_fuel(13.0, 37.0);
        let full_mass = parent.snapshot().unwrap()[10];
        parent.set_throttle(1.0).unwrap();
        parent.advance(0.5).unwrap();
        let mut child = parent.separate(10.0, &[3.0, 0.0, 0.0], &[0.0; 3]).unwrap();
        assert_eq!(parent.propellant_capacities, vec![(20, 37.0)]);
        assert_eq!(child.propellant_capacities, vec![(10, 13.0)]);
        assert!(parent.components()[2] < 37.0);
        assert!(child.components()[2] < 13.0);
        let child_before = child.vehicle.clone();
        let parent_pose = parent.snapshot().unwrap()[..10].to_vec();
        parent.refill_propellant().unwrap();
        assert_eq!(child.vehicle, child_before);
        assert_eq!(parent.components()[2], 37.0);
        assert_eq!(&parent.snapshot().unwrap()[..10], parent_pose.as_slice());
        let parent_after = parent.vehicle.clone();
        let mut expected_child = child_before;
        expected_child.components[0].fuel_kg = 13.0;
        child.refill_propellant().unwrap();
        assert_eq!(child.vehicle, expected_child);
        assert_eq!(parent.vehicle, parent_after);
        assert_eq!(parent.snapshot().unwrap()[10] + child.snapshot().unwrap()[10], full_mass);
        assert!(parent.separate(10.0, &[0.0; 3], &[0.0; 3]).is_err());
        assert_eq!(parent.propellant_capacities, vec![(20, 37.0)]);
        assert_eq!(parent.vehicle, parent_after);
        child.refill_propellant().unwrap();
        parent.refill_propellant().unwrap();
        assert_eq!(child.vehicle, expected_child);
        assert_eq!(parent.vehicle, parent_after);
    }
    #[test]
    fn refill_does_not_invent_fuel_for_zero_capacity_or_empty_owners() {
        let mut v = vehicle_with_fuel(0.0, 37.0);
        v.set_throttle(1.0).unwrap();
        v.advance(0.5).unwrap();
        v.refill_propellant().unwrap();
        assert_eq!(v.components()[2], 0.0);
        assert_eq!(v.components()[8], 37.0);
        v.separate(10.0, &[0.0; 3], &[0.0; 3]).unwrap();
        v.separate(20.0, &[0.0; 3], &[0.0; 3]).unwrap();
        let before = v.vehicle.clone();
        v.refill_propellant().unwrap();
        assert_eq!(v.vehicle, before);
        assert!(v.propellant_capacities.is_empty());
    }
    #[test]
    fn refill_of_depleted_engines_preserves_ignition_and_does_not_coast_or_advance() {
        let mut v = vehicle_with_fuel(0.001, 0.002);
        v.set_throttle(1.0).unwrap();
        v.advance(0.5).unwrap();
        assert!(v.vehicle.components.iter().all(|c| c.fuel_kg == 0.0));
        assert_eq!(v.snapshot().unwrap()[13], 0.0);
        let mut expected = v.vehicle.clone();
        expected.components[0].fuel_kg = 0.001;
        expected.components[1].fuel_kg = 0.002;
        v.refill_propellant().unwrap();
        assert_eq!(v.vehicle, expected);
        assert_eq!(v.snapshot().unwrap()[13], 1.0);
        v.refill_propellant().unwrap();
        assert_eq!(v.vehicle, expected);
    }
    #[test]
    fn invalid_refill_setup_or_candidate_diagnostics_leave_owner_unchanged() {
        for case in 0..6 {
            let mut v = vehicle();
            v.set_throttle(1.0).unwrap();
            v.advance(0.5).unwrap();
            match case {
                0 => v.vehicle.components[0].dry_kg = -1.0,
                1 => v.vehicle.vel = Vec3::new(1e200, 0.0, 0.0),
                2 => { v.propellant_capacities.pop(); }
                3 => v.propellant_capacities[0].1 = f64::INFINITY,
                4 => v.propellant_capacities[0].0 = 20,
                _ => {
                    // Empty engines hide overflowing flow until the refill candidate.
                    v.vehicle.components[0].fuel_kg = 0.0;
                    v.vehicle.components[0].thrust_n = 1e308;
                    v.vehicle.components[0].isp_sec = 1e-308;
                    assert!(v.snapshot().is_ok());
                }
            }
            let before = v.vehicle.clone();
            let capacities = v.propellant_capacities.clone();
            assert!(v.refill_propellant().is_err(), "case {case}");
            assert_eq!(v.vehicle, before, "case {case}");
            assert_eq!(v.propellant_capacities, capacities, "case {case}");
        }
    }
    #[test]
    fn invalid_controls_and_fractional_ids_leave_the_owner_unchanged() {
        let mut v = vehicle();
        let before = v.snapshot().unwrap();
        let stages = v.components();
        assert!(v.set_throttle(f64::NAN).is_err());
        assert!(v.set_direction(0.0, 0.0, 0.0).is_err());
        assert!(v.advance(2.0).is_err());
        assert!(v.set_ignited(10.5, 1.0).is_err());
        assert!(v.set_ignited(10.0, 2.0).is_err());
        assert!(v.separate(10.5, &[0.0; 3], &[0.0; 3]).is_err());
        assert!(v.set_aerodynamics(&[2.0, 0.0, 0.0]).is_err());
        assert_eq!(v.snapshot().unwrap(), before);
        assert_eq!(v.components(), stages);
    }
    #[test]
    fn contact_correction_preserves_propulsion_and_rejects_invalid_results_atomically() {
        let mut v = vehicle();
        v.set_throttle(1.0).unwrap();
        v.advance(1.0 / 120.0).unwrap();
        let before = v.snapshot().unwrap();
        let stages = v.components();
        v.apply_contact_correction(&[0.0; 3], &[0.0; 3]).unwrap();
        assert_eq!(v.snapshot().unwrap(), before);
        v.apply_contact_correction(&[0.01, -0.02, 0.03], &[1.0, 2.0, 3.0]).unwrap();
        let after = v.snapshot().unwrap();
        for i in 0..3 {
            assert_eq!(after[1 + i], before[1 + i] + [0.01, -0.02, 0.03][i]);
            assert_eq!(after[4 + i], before[4 + i] + [1.0, 2.0, 3.0][i]);
        }
        assert_eq!(v.components(), stages);
        assert_eq!(&after[7..15], &before[7..15]);
        for (p, dv) in [
            (vec![0.0; 2], vec![0.0; 3]),
            (vec![0.0; 3], vec![f64::NAN; 3]),
            (vec![f64::INFINITY; 3], vec![0.0; 3]),
            (vec![-after[1], -after[2], -after[3]], vec![0.0; 3]),
            (vec![0.0; 3], vec![1e200; 3]),
        ] {
            assert!(v.apply_contact_correction(&p, &dv).is_err());
            assert_eq!(v.snapshot().unwrap(), after);
            assert_eq!(v.components(), stages);
        }
    }
    #[test]
    fn separation_returns_independent_coasting_owner_and_keeps_stable_ids() {
        let mut v = vehicle();
        v.set_throttle(1.0).unwrap();
        let before = v.snapshot().unwrap();
        let mut child = v.separate(10.0, &[3.0, 0.0, 0.0], &[0.0; 3]).unwrap();
        assert_eq!(v.components()[0], 20.0);
        assert_eq!(child.components()[0], 10.0);
        assert!(v.separate(10.0, &[0.0; 3], &[0.0; 3]).is_err());
        let a = v.snapshot().unwrap();
        let b = child.snapshot().unwrap();
        assert_eq!(a[10] + b[10], before[10]);
        assert_eq!(b[13], 0.0);
        assert!((b[4] - a[4] - 3.0).abs() < 1e-12);
        let parent = v.snapshot().unwrap();
        let fuel = child.components()[2];
        child.advance(1.0).unwrap();
        assert_eq!(child.components()[2], fuel);
        assert_eq!(v.snapshot().unwrap(), parent);
    }
    #[test]
    fn malformed_packets_and_singular_position_reject_before_owner_creation() {
        let b = [6_371_000.0, 3.986004418e14, 0.0, 1.0, 0.0];
        assert!(RocketFlight::new(&b, &[0.0; 11], &[], &[0.0; 3]).is_err());
        assert!(RocketFlight::new(&b[..4], &[0.0; 11], &[], &[0.0; 3]).is_err());
        assert!(RocketFlight::new(&b, &[0.0; 11], &[1.0], &[0.0; 3]).is_err());
    }
    #[test]
    fn a_finite_step_with_invalid_orbit_diagnostics_rolls_back() {
        let mut v = vehicle();
        v.vehicle.components[0].thrust_n = 1e200;
        v.vehicle.components[0].isp_sec = 1e200;
        v.set_throttle(1.0).unwrap();
        let before = v.snapshot().unwrap();
        assert!(v.advance(0.01).is_err());
        assert_eq!(v.snapshot().unwrap(), before);
    }
}

impl RocketFlight {
    fn propellant_capacity(&self, id: u32) -> Result<f64, String> {
        let mut entries = self.propellant_capacities.iter().filter(|(owner_id, _)| *owner_id == id);
        let capacity = entries.next().ok_or("missing authored propellant capacity")?.1;
        if entries.next().is_some() || !capacity.is_finite() || capacity < 0.0 {
            return Err("invalid authored propellant capacity".into());
        }
        Ok(capacity)
    }

    fn validate_state(&self, candidate: &Vehicle) -> Result<(), String> {
        flight::orbit_diagnostic(&self.body, candidate.pos, candidate.vel).map_err(String::from)?;
        flight::engine_effects(&self.body, candidate).map_err(String::from)?;
        Ok(())
    }
    fn validate(&mut self) -> Result<(), String> {
        flight::step(&self.body, &mut self.vehicle, &self.aero, 0.0, 1).map_err(String::from)?;
        self.snapshot().map(|_| ())
    }
}
