//! Stateless, owned WASM/native packet adapter for the shared attitude kernel.

use crate::launch_vehicle::Vec3;
use crate::rocket_controls::{step_rocket_controls, RocketAttitude, RocketControls};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// Basis: exactly forward3, right3, up3. Controls: exactly pitch, yaw, throttle.
/// Returns owned forward3, right3, up3, throttle, angular_speed (radians/s).
/// All inputs must be finite; ranges and basis admission follow the shared kernel.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn step_rocket_attitude(
    basis: &[f64],
    controls: &[f64],
    dt: f64,
    max_angular_speed: f64,
) -> Result<Vec<f64>, String> {
    if basis.len() != 9 || controls.len() != 3 {
        return Err("rocket attitude requires exactly basis9 and controls3".into());
    }
    if basis.iter().chain(controls).any(|v| !v.is_finite())
        || !dt.is_finite()
        || !max_angular_speed.is_finite()
    {
        return Err("rocket attitude inputs must be finite".into());
    }
    let frame = step_rocket_controls(
        RocketAttitude {
            forward: Vec3::new(basis[0], basis[1], basis[2]),
            right: Vec3::new(basis[3], basis[4], basis[5]),
            up: Vec3::new(basis[6], basis[7], basis[8]),
        },
        RocketControls {
            pitch: controls[0],
            yaw: controls[1],
            throttle: controls[2],
        },
        dt,
        max_angular_speed,
    )?;
    let a = frame.attitude;
    Ok(vec![
        a.forward.x,
        a.forward.y,
        a.forward.z,
        a.right.x,
        a.right.y,
        a.right.z,
        a.up.x,
        a.up.y,
        a.up.z,
        frame.throttle,
        frame.angular_speed,
    ])
}

/// A motor idles at 5%; below that threshold S cuts it off instead of stalling.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn rocket_min_throttle() -> f64 {
    0.05
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn toggle_rocket_throttle(current: f64, remembered: f64) -> Result<f64, String> {
    if [current, remembered]
        .iter()
        .any(|v| !v.is_finite() || !(0.0..=1.0).contains(v))
    {
        return Err("Engine toggle requires throttle values0..1".into());
    }
    Ok(if current > 0. {
        0.
    } else {
        remembered.max(rocket_min_throttle())
    })
}

/// Keyboard lever: 40 percentage points per second, independent of frame rate.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn step_rocket_throttle(current: f64, axis: f64, dt: f64) -> Result<f64, String> {
    if !current.is_finite()
        || !(0.0..=1.0).contains(&current)
        || !axis.is_finite()
        || !(-1.0..=1.0).contains(&axis)
        || !dt.is_finite()
        || !(0.0..=0.25).contains(&dt)
    {
        return Err("Throttle requires current0..1/axis-1..1/dt0..0.25".into());
    }
    if axis == 0. || dt == 0. {
        return Ok(current);
    }
    let base = if axis > 0. && current < rocket_min_throttle() {
        rocket_min_throttle()
    } else {
        current
    };
    let next = (base + axis * dt * 0.4).clamp(0., 1.);
    Ok(if next < rocket_min_throttle() {
        0.
    } else {
        next
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAD: [f64; 9] = [0.0, 1.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, -1.0];
    const MAX_W: f64 = 0.25;

    #[test]
    fn throttle_ignition_cutoff_and_frame_rate_independence() {
        let mut a = 0.;
        let mut b = 0.;
        for _ in 0..120 {
            a = step_rocket_throttle(a, 1., 1. / 120.).unwrap();
        }
        for _ in 0..60 {
            b = step_rocket_throttle(b, 1., 1. / 60.).unwrap();
        }
        assert!((a - b).abs() < 1e-12);
        assert!((a - 0.45).abs() < 1e-12);
        assert_eq!(step_rocket_throttle(0.05, -1., 0.01).unwrap(), 0.);
        assert_eq!(step_rocket_throttle(0.9, 1., 0.25).unwrap(), 1.);
        assert_eq!(step_rocket_throttle(0., 1., 0.).unwrap(), 0.);
        assert_eq!(step_rocket_throttle(0.8, 0., 0.1).unwrap(), 0.8);
        for bad in [f64::NAN, f64::INFINITY, -1., 2.] {
            assert!(step_rocket_throttle(bad, 1., 0.1).is_err());
            assert!(step_rocket_throttle(0.5, 1., bad).is_err());
        }
    }

    #[test]
    fn packets_match_direct_kernel_exactly_over_repeated_steps() {
        let mut basis = PAD.to_vec();
        for i in 0..256 {
            let controls = [
                (i as f64 * 0.17).sin(),
                (i as f64 * 0.13).cos(),
                (i % 11) as f64 / 10.0,
            ];
            let dt = if i % 17 == 0 { 0.0 } else { 1.0 / 120.0 };
            let direct = step_rocket_controls(
                RocketAttitude {
                    forward: Vec3::new(basis[0], basis[1], basis[2]),
                    right: Vec3::new(basis[3], basis[4], basis[5]),
                    up: Vec3::new(basis[6], basis[7], basis[8]),
                },
                RocketControls {
                    pitch: controls[0],
                    yaw: controls[1],
                    throttle: controls[2],
                },
                dt,
                MAX_W,
            )
            .unwrap();
            let packet = step_rocket_attitude(&basis, &controls, dt, MAX_W).unwrap();
            let a = direct.attitude;
            assert_eq!(packet.len(), 11);
            assert_eq!(
                packet,
                vec![
                    a.forward.x,
                    a.forward.y,
                    a.forward.z,
                    a.right.x,
                    a.right.y,
                    a.right.z,
                    a.up.x,
                    a.up.y,
                    a.up.z,
                    direct.throttle,
                    direct.angular_speed,
                ]
            );
            basis = packet[..9].to_vec();
        }
    }

    #[test]
    fn exact_sizes_reject_short_and_oversized_packets() {
        for len in [0, 1, 8, 10, 18] {
            assert!(step_rocket_attitude(&vec![0.0; len], &[0.0; 3], 0.1, MAX_W).is_err());
        }
        for len in [0, 1, 2, 4, 6] {
            assert!(step_rocket_attitude(&PAD, &vec![0.0; len], 0.1, MAX_W).is_err());
        }
    }

    #[test]
    fn every_nonfinite_input_slot_rejects_even_at_zero_dt() {
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            for slot in 0..9 {
                let mut basis = PAD;
                basis[slot] = bad;
                assert!(step_rocket_attitude(&basis, &[0.0; 3], 0.0, MAX_W).is_err());
            }
            for slot in 0..3 {
                let mut controls = [0.0; 3];
                controls[slot] = bad;
                assert!(step_rocket_attitude(&PAD, &controls, 0.0, MAX_W).is_err());
            }
            assert!(step_rocket_attitude(&PAD, &[0.0; 3], bad, MAX_W).is_err());
            assert!(step_rocket_attitude(&PAD, &[0.0; 3], 0.0, bad).is_err());
        }
    }

    #[test]
    fn invalid_ranges_and_bases_reach_kernel_validation() {
        for controls in [
            [1.01, 0.0, 0.0],
            [-1.01, 0.0, 0.0],
            [0.0, 1.01, 0.0],
            [0.0, -1.01, 0.0],
            [0.0, 0.0, -0.01],
            [0.0, 0.0, 1.01],
        ] {
            assert!(step_rocket_attitude(&PAD, &controls, 0.1, MAX_W).is_err());
        }
        for dt in [-0.01, 1.01] {
            assert!(step_rocket_attitude(&PAD, &[0.0; 3], dt, MAX_W).is_err());
        }
        for speed in [-0.1, 0.0, std::f64::consts::PI + 1e-9] {
            assert!(step_rocket_attitude(&PAD, &[0.0; 3], 0.1, speed).is_err());
        }
        let mut parallel = PAD;
        parallel[3..6].copy_from_slice(&PAD[..3]);
        let mut left_handed = PAD;
        left_handed[8] = 1.0;
        for basis in [[0.0; 9], parallel, left_handed] {
            assert!(step_rocket_attitude(&basis, &[0.0; 3], 0.0, MAX_W).is_err());
        }
    }

    #[test]
    fn zero_dt_and_boundary_controls_preserve_packet_contract() {
        let packet =
            step_rocket_attitude(&PAD, &[1.0, -1.0, 1.0], 0.0, std::f64::consts::PI).unwrap();
        assert_eq!(&packet[..9], &PAD);
        assert_eq!(&packet[9..], &[1.0, 0.0]);
        let active =
            step_rocket_attitude(&PAD, &[-1.0, 1.0, 0.0], 1.0, std::f64::consts::PI).unwrap();
        assert!(active.iter().all(|v| v.is_finite()));
        assert_eq!(active[9], 0.0);
        assert!((active[10] - std::f64::consts::PI).abs() <= 1e-12);
    }

    #[test]
    fn returned_packets_own_storage_and_do_not_mutate_inputs() {
        let mut basis = PAD.to_vec();
        let mut controls = vec![0.5, -0.25, 0.75];
        let mut first = step_rocket_attitude(&basis, &controls, 0.1, MAX_W).unwrap();
        let saved = first.clone();
        let second = step_rocket_attitude(&basis, &controls, 0.1, MAX_W).unwrap();
        assert_eq!(basis, PAD);
        assert_eq!(controls, [0.5, -0.25, 0.75]);
        assert_eq!(first, second);
        basis.fill(0.0);
        controls.fill(0.0);
        assert_eq!(first, saved);
        first.fill(99.0);
        assert_eq!(second, saved);
        assert_eq!(
            step_rocket_attitude(&PAD, &[0.5, -0.25, 0.75], 0.1, MAX_W).unwrap(),
            saved
        );
    }
}
