//! Backend-neutral finite line emitters for rocket exhaust ground lighting.
//! Semantic twin of `engine/effects/rocket-exhaust-lighting.mjs` `rocketExhaustLights`.
//! Pure f64 body-local geometry: no render origin rebase, no GPU, no mutable state.

use crate::launch_vehicle::Vec3;
use crate::rocket_controls::RocketAttitude;

pub const MAX_EXHAUST_NOZZLES: usize = 8;
pub const MIN_LINE_LENGTH: f64 = 0.001;
pub const SURFACE_MARGIN: f64 = 0.05;
pub const MAX_SEGMENT_EXTENT: f64 = 14.0;
pub const DIRECTION_UNIT_TOLERANCE: f64 = 1e-5;

/// Accepted flight snapshot indices (length-20 `f64` ABI shared with launch vehicle).
pub const SNAPSHOT_POS_X: usize = 1;
pub const SNAPSHOT_POS_Y: usize = 2;
pub const SNAPSHOT_POS_Z: usize = 3;
pub const SNAPSHOT_THRUST_DIR_X: usize = 7;
pub const SNAPSHOT_THRUST_DIR_Y: usize = 8;
pub const SNAPSHOT_THRUST_DIR_Z: usize = 9;
pub const SNAPSHOT_ACTUAL_THRUST_N: usize = 11;
pub const SNAPSHOT_ENGINE_ON: usize = 13;

#[derive(Clone, Debug, PartialEq)]
pub struct ExhaustLineLight {
    pub p0: [f64; 3],
    pub p1: [f64; 3],
    pub radius: f64,
    pub emission: f64,
    pub color: [f64; 3],
}

/// Sqrt-normalized thrust power in `[0, 1]` when engines are on and thrust is positive.
#[inline]
pub fn exhaust_power(actual_thrust_n: f64, nominal_thrust_n: f64) -> f64 {
    (actual_thrust_n / nominal_thrust_n).clamp(0.0, 1.0)
}

/// `sqrt(power)` extent scaler used for segment length and emitter radius.
#[inline]
pub fn exhaust_extent(power: f64) -> f64 {
    power.sqrt()
}

#[derive(Clone, Debug, PartialEq)]
pub struct RocketExhaustAuthoring {
    pub nozzles: Vec<[f64; 3]>,
    pub nominal_thrust_n: f64,
    pub body_radius: f64,
}

/// One finite line emitter per nozzle from accepted ignition/thrust and body-local axes.
pub fn rocket_exhaust_lights(
    snapshot: &[f64; 20],
    attitude: &RocketAttitude,
    authoring: &RocketExhaustAuthoring,
) -> Result<Vec<ExhaustLineLight>, String> {
    if snapshot[SNAPSHOT_ENGINE_ON] != 1.0 || snapshot[SNAPSHOT_ACTUAL_THRUST_N] <= 0.0 {
        return Ok(Vec::new());
    }
    validate_active_authoring(authoring)?;
    validate_active_frame(snapshot, attitude)?;

    let direction = Vec3::new(
        -snapshot[SNAPSHOT_THRUST_DIR_X],
        -snapshot[SNAPSHOT_THRUST_DIR_Y],
        -snapshot[SNAPSHOT_THRUST_DIR_Z],
    );
    let dir_len = direction.norm();
    if !dir_len.is_finite() || (dir_len - 1.0).abs() > DIRECTION_UNIT_TOLERANCE {
        return Err("Invalid exhaust direction".into());
    }

    let power = exhaust_power(snapshot[SNAPSHOT_ACTUAL_THRUST_N], authoring.nominal_thrust_n);
    let extent = exhaust_extent(power);
    let surface = authoring.body_radius + SURFACE_MARGIN;
    let emitter_radius = 0.85 * (0.5 + 0.5 * extent);
    let emission = 3.5 * power;
    let color = [1.0, 0.32, 0.03];

    let mut lights = Vec::with_capacity(authoring.nozzles.len());
    for nozzle in &authoring.nozzles {
        let Some(segment) = clip_nozzle_segment(snapshot, attitude, *nozzle, direction, extent, surface)?
        else {
            continue;
        };
        let p1 = segment.start.add(direction.scale(segment.distance));
        if !segment.start.is_finite() || !p1.is_finite() {
            return Err("Nonfinite exhaust emitter".into());
        }
        lights.push(ExhaustLineLight {
            p0: [segment.start.x, segment.start.y, segment.start.z],
            p1: [p1.x, p1.y, p1.z],
            radius: emitter_radius,
            emission,
            color,
        });
    }
    Ok(lights)
}

struct ClippedSegment {
    start: Vec3,
    distance: f64,
}

fn clip_nozzle_segment(
    snapshot: &[f64; 20],
    attitude: &RocketAttitude,
    nozzle: [f64; 3],
    direction: Vec3,
    extent: f64,
    surface: f64,
) -> Result<Option<ClippedSegment>, String> {
    let p0 = nozzle_position(snapshot, attitude, nozzle);
    let r = p0.norm();
    let c = (r - surface) * (r + surface);
    let b = p0.dot(direction);
    let discriminant = b * b - c;
    if ![r, c, b, discriminant].iter().all(|v| v.is_finite()) {
        return Err("Nonfinite exhaust surface clip".into());
    }
    if c <= 0.0 {
        return Ok(None);
    }
    let mut distance = MAX_SEGMENT_EXTENT * extent;
    if b < 0.0 && discriminant >= 0.0 {
        let root = discriminant.sqrt();
        distance = distance.min(c / (-b + root));
    }
    if distance < MIN_LINE_LENGTH {
        return Ok(None);
    }
    Ok(Some(ClippedSegment { start: p0, distance }))
}

fn nozzle_position(snapshot: &[f64; 20], attitude: &RocketAttitude, nozzle: [f64; 3]) -> Vec3 {
    let base = Vec3::new(
        snapshot[SNAPSHOT_POS_X],
        snapshot[SNAPSHOT_POS_Y],
        snapshot[SNAPSHOT_POS_Z],
    );
    base.add(attitude.right.scale(nozzle[0]))
        .add(attitude.forward.scale(nozzle[1]))
        .add(attitude.up.scale(-nozzle[2]))
}

fn validate_active_authoring(authoring: &RocketExhaustAuthoring) -> Result<(), String> {
    if !(authoring.nominal_thrust_n > 0.0)
        || !(authoring.body_radius > 0.0)
        || authoring.nozzles.is_empty()
        || authoring.nozzles.len() > MAX_EXHAUST_NOZZLES
    {
        return Err("Invalid rocket emitter authoring".into());
    }
    if !authoring.nominal_thrust_n.is_finite() || !authoring.body_radius.is_finite() {
        return Err("Invalid rocket emitter authoring".into());
    }
    for nozzle in &authoring.nozzles {
        if !nozzle.iter().all(|v| v.is_finite()) {
            return Err("Invalid rocket emitter authoring".into());
        }
    }
    Ok(())
}

fn validate_active_frame(snapshot: &[f64; 20], attitude: &RocketAttitude) -> Result<(), String> {
    for i in [
        SNAPSHOT_POS_X,
        SNAPSHOT_POS_Y,
        SNAPSHOT_POS_Z,
        SNAPSHOT_THRUST_DIR_X,
        SNAPSHOT_THRUST_DIR_Y,
        SNAPSHOT_THRUST_DIR_Z,
        SNAPSHOT_ACTUAL_THRUST_N,
    ] {
        if !snapshot[i].is_finite() {
            return Err("Invalid rocket exhaust frame".into());
        }
    }
    if !attitude.forward.is_finite() || !attitude.right.is_finite() || !attitude.up.is_finite() {
        return Err("Invalid rocket exhaust frame".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rocket_controls::RocketAttitude;

    const RADIUS: f64 = 6_371_000.0;
    const NOMINAL: f64 = 5_500_000.0;

    fn snapshot() -> [f64; 20] {
        let mut s = [0.0; 20];
        s[0] = 1.0;
        s[2] = RADIUS + 25.0;
        s[8] = 1.0;
        s[11] = NOMINAL;
        s[13] = 1.0;
        s
    }

    fn attitude() -> RocketAttitude {
        RocketAttitude {
            forward: Vec3::new(0.0, 1.0, 0.0),
            right: Vec3::new(1.0, 0.0, 0.0),
            up: Vec3::new(0.0, 0.0, -1.0),
        }
    }

    fn authoring() -> RocketExhaustAuthoring {
        RocketExhaustAuthoring {
            nozzles: vec![[0.0, -22.5, 0.0], [3.5, -22.5, 0.0]],
            nominal_thrust_n: NOMINAL,
            body_radius: RADIUS,
        }
    }

    fn sample_along(p0: [f64; 3], p1: [f64; 3], t: f64) -> [f64; 3] {
        [
            p0[0] + (p1[0] - p0[0]) * t,
            p0[1] + (p1[1] - p0[1]) * t,
            p0[2] + (p1[2] - p0[2]) * t,
        ]
    }

    fn hyp3(p: [f64; 3]) -> f64 {
        (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt()
    }

    #[test]
    fn cutoff_returns_empty_without_authoring_validation() {
        let mut snap = snapshot();
        let bad = RocketExhaustAuthoring {
            nozzles: vec![],
            nominal_thrust_n: -1.0,
            body_radius: 0.0,
        };
        snap[13] = 0.0;
        assert!(rocket_exhaust_lights(&snap, &attitude(), &bad).unwrap().is_empty());
        snap[13] = 1.0;
        snap[11] = 0.0;
        assert!(rocket_exhaust_lights(&snap, &attitude(), &bad).unwrap().is_empty());
    }

    #[test]
    fn active_emitters_clip_above_surface_with_positive_coefficients() {
        let snap = snapshot();
        let lights = rocket_exhaust_lights(&snap, &attitude(), &authoring()).unwrap();
        assert_eq!(lights.len(), 2);
        for light in &lights {
            assert!(light.emission > 0.0 && light.radius > 0.0);
            assert!(light.p0[1] > light.p1[1]);
            for step in 0..=20 {
                let p = sample_along(light.p0, light.p1, step as f64 / 20.0);
                assert!(hyp3(p) >= RADIUS + 0.049999);
            }
        }
    }

    #[test]
    fn power_scales_emission_and_segment_length() {
        let mut snap = snapshot();
        snap[2] += 100.0;
        let full = rocket_exhaust_lights(&snap, &attitude(), &authoring()).unwrap();
        assert!((full[0].p0[1] - full[0].p1[1] - 14.0).abs() < 1e-9);
        snap[11] /= 4.0;
        let low = rocket_exhaust_lights(&snap, &attitude(), &authoring()).unwrap();
        assert!((low[0].emission - full[0].emission / 4.0).abs() < 1e-9);
        assert!((low[0].p0[1] - low[0].p1[1] - 7.0).abs() < 1e-9);
    }

    #[test]
    fn tilted_nozzle_axes_change_endpoint_along_exhaust() {
        let mut snap = snapshot();
        snap[7] = 1.0;
        snap[8] = 0.0;
        snap[9] = 0.0;
        let tilted = RocketAttitude {
            forward: Vec3::new(1.0, 0.0, 0.0),
            right: Vec3::new(0.0, -1.0, 0.0),
            up: Vec3::new(0.0, 0.0, -1.0),
        };
        let lights = rocket_exhaust_lights(&snap, &tilted, &authoring()).unwrap();
        assert_eq!(lights.len(), 2);
        assert!(lights[0].p1[0] < lights[0].p0[0]);
    }

    #[test]
    fn malformed_active_path_is_deterministic_err() {
        let snap = snapshot();
        let mut bad_snap = snap;
        bad_snap[1] = f64::NAN;
        assert_eq!(
            rocket_exhaust_lights(&bad_snap, &attitude(), &authoring()).unwrap_err(),
            "Invalid rocket exhaust frame"
        );
        let too_many = RocketExhaustAuthoring {
            nozzles: vec![[0.0; 3]; MAX_EXHAUST_NOZZLES + 1],
            nominal_thrust_n: NOMINAL,
            body_radius: RADIUS,
        };
        assert_eq!(
            rocket_exhaust_lights(&snap, &attitude(), &too_many).unwrap_err(),
            "Invalid rocket emitter authoring"
        );
        let mut bad_dir = snap;
        bad_dir[8] = 2.0;
        assert_eq!(
            rocket_exhaust_lights(&bad_dir, &attitude(), &authoring()).unwrap_err(),
            "Invalid exhaust direction"
        );
    }

    #[test]
    fn sqrt_normalized_extent_matches_helpers() {
        let power = exhaust_power(NOMINAL / 4.0, NOMINAL);
        assert!((power - 0.25).abs() < 1e-12);
        assert!((exhaust_extent(power) - 0.5).abs() < 1e-12);
    }
}