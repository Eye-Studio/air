//! Pure rocket attitude + throttle control (no orbit integrator, DOM, GPU, or Jolt).
//! Faithful to `engine/game/rocket-flight-controls.mjs`: body-rate pitch about
//! local right and yaw about local up via Rodrigues, then reorthonormalization.

use crate::launch_vehicle::Vec3;

const ORTHONORMAL_TOLERANCE: f64 = 1e-5;
const HANDEDNESS_TOLERANCE: f64 = 1e-4;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RocketAttitude {
    pub forward: crate::launch_vehicle::Vec3,
    pub right: Vec3,
    pub up: Vec3,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RocketControls {
    pub pitch: f64,
    pub yaw: f64,
    pub throttle: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RocketControlFrame {
    pub attitude: RocketAttitude,
    pub throttle: f64,
    pub angular_speed: f64,
}

fn finite_number(value: f64, name: &str) -> Result<f64, String> {
    if !value.is_finite() {
        return Err(format!("{name} must be a finite number"));
    }
    Ok(value)
}

fn near(a: f64, b: f64, tol: f64) -> bool {
    (a - b).abs() <= tol
}

fn unit_axis(v: Vec3, name: &str) -> Result<Vec3, String> {
    if !v.is_finite() {
        return Err(format!("{name} must be a finite number"));
    }
    v.normalized()
        .ok_or_else(|| format!("{name} must be finite and nonzero"))
}

fn assert_orthonormal_basis(forward: Vec3, right: Vec3, up: Vec3) -> Result<(), String> {
    let tol = ORTHONORMAL_TOLERANCE;
    if !near(forward.dot(right), 0.0, tol)
        || !near(forward.dot(up), 0.0, tol)
        || !near(right.dot(up), 0.0, tol)
    {
        return Err("rocket orientation axes must be orthonormal".into());
    }
    if !near(forward.norm(), 1.0, tol)
        || !near(right.norm(), 1.0, tol)
        || !near(up.norm(), 1.0, tol)
    {
        return Err("rocket orientation axes must be unit length".into());
    }
    // Right-handed (forward, right, up): up = forward × right.
    let expected_up = forward.cross(right);
    if !near(up.dot(expected_up), 1.0, HANDEDNESS_TOLERANCE) {
        return Err("rocket orientation must be right-handed (up = forward × right)".into());
    }
    Ok(())
}

fn reorthonormalize(forward: Vec3, right: Vec3) -> Result<(Vec3, Vec3, Vec3), String> {
    let f = unit_axis(forward, "forward")?;
    let mut r = right.sub(f.scale(right.dot(f)));
    r = unit_axis(r, "right")?;
    let u = unit_axis(f.cross(r), "up")?;
    r = unit_axis(u.cross(f), "right")?;
    Ok((f, r, u))
}

/// Rotate `v` about unit axis `k` by `angle` (Rodrigues). Identity when angle ~ 0.
fn rodrigues(v: Vec3, k: Vec3, angle: f64) -> Vec3 {
    if !(angle.abs() > 0.0) || !angle.is_finite() {
        return v;
    }
    let c = angle.cos();
    let s = angle.sin();
    let parallel = k.scale(k.dot(v));
    let crossed = k.cross(v);
    v.scale(c).add(crossed.scale(s)).add(parallel.scale(1.0 - c))
}

fn clamp_unit_interval(value: f64, name: &str) -> Result<f64, String> {
    let n = finite_number(value, name)?;
    if !(n >= -1.0 && n <= 1.0) {
        return Err(format!("{name} must be in [-1, 1]"));
    }
    Ok(n)
}

fn clamp_throttle(value: f64) -> Result<f64, String> {
    let n = finite_number(value, "throttle")?;
    if !(n >= 0.0 && n <= 1.0) {
        return Err("throttle must be in [0, 1]".into());
    }
    Ok(n)
}

/// Advance rocket attitude from body-rate pitch/yaw commands and set throttle.
///
/// Validates all inputs before work. `dt` in `[0, 1]`, `max_angular_speed` in
/// `(0, pi]`, pitch/yaw in `[-1, 1]`, throttle in `[0, 1]`, all finite. Previous
/// axes must be unit-length, orthogonal to `1e-5`, and right-handed
/// (`up = forward × right`) to `1e-4`.
pub fn step_rocket_controls(
    previous: RocketAttitude,
    controls: RocketControls,
    dt: f64,
    max_angular_speed: f64,
) -> Result<RocketControlFrame, String> {
    let step = finite_number(dt, "dt")?;
    if !(step >= 0.0 && step <= 1.0) {
        return Err("dt must be in [0, 1]".into());
    }
    let max_w = finite_number(max_angular_speed, "maxAngularSpeed")?;
    if !(max_w > 0.0 && max_w <= std::f64::consts::PI) {
        return Err("maxAngularSpeed must be in (0, pi] radians/s".into());
    }

    let mut pitch = clamp_unit_interval(controls.pitch, "pitch")?;
    let mut yaw = clamp_unit_interval(controls.yaw, "yaw")?;
    let throttle = clamp_throttle(controls.throttle)?;

    let forward_in = unit_axis(previous.forward, "forward")?;
    let right_in = unit_axis(previous.right, "right")?;
    let up_in = unit_axis(previous.up, "up")?;
    assert_orthonormal_basis(forward_in, right_in, up_in)?;

    // Diagonal stick normalization: full pitch+yaw is not faster than a single axis.
    let stick = pitch.hypot(yaw);
    if stick > 1.0 {
        pitch /= stick;
        yaw /= stick;
    }

    let mut forward = forward_in;
    let mut right = right_in;
    let mut up = up_in;
    let mut angular_speed = 0.0;

    if step > 0.0 && (pitch != 0.0 || yaw != 0.0) {
        let omega = right_in
            .scale(pitch * max_w)
            .add(up_in.scale(yaw * max_w));
        angular_speed = omega.norm();
        if angular_speed > 0.0 {
            let axis = omega.scale(1.0 / angular_speed);
            let angle = angular_speed * step;
            // Rotate forward/right; reorthonormalize rebuilds up (= forward × right).
            forward = rodrigues(forward_in, axis, angle);
            right = rodrigues(right_in, axis, angle);
            let triad = reorthonormalize(forward, right)?;
            forward = triad.0;
            right = triad.1;
            up = triad.2;
        }
    }

    if !forward.is_finite() || !right.is_finite() || !up.is_finite() {
        return Err("rocket control produced a non-finite orientation".into());
    }

    Ok(RocketControlFrame {
        attitude: RocketAttitude {
            forward,
            right,
            up,
        },
        throttle,
        angular_speed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAX_W: f64 = 0.25;
    const ORTHO_TOL: f64 = 1e-9;

    fn v(x: f64, y: f64, z: f64) -> Vec3 {
        Vec3::new(x, y, z)
    }

    /// Nose along +Y, right +X, up = forward×right = −Z.
    fn vertical_pad() -> RocketAttitude {
        RocketAttitude {
            forward: v(0.0, 1.0, 0.0),
            right: v(1.0, 0.0, 0.0),
            up: v(0.0, 0.0, -1.0),
        }
    }

    fn assert_orthonormal(a: &RocketAttitude, tol: f64) {
        assert!((a.forward.norm() - 1.0).abs() <= tol);
        assert!((a.right.norm() - 1.0).abs() <= tol);
        assert!((a.up.norm() - 1.0).abs() <= tol);
        assert!(a.forward.dot(a.right).abs() <= tol);
        assert!(a.forward.dot(a.up).abs() <= tol);
        assert!(a.right.dot(a.up).abs() <= tol);
        assert!((a.up.dot(a.forward.cross(a.right)) - 1.0).abs() <= tol * 10.0);
    }

    fn ctrl(pitch: f64, yaw: f64, throttle: f64) -> RocketControls {
        RocketControls {
            pitch,
            yaw,
            throttle,
        }
    }

    #[test]
    fn no_input_and_dt_zero_leave_orientation() {
        let prev = vertical_pad();
        let idle = step_rocket_controls(prev, ctrl(0.0, 0.0, 0.5), 0.1, MAX_W).unwrap();
        assert_eq!(idle.attitude, prev);
        assert_eq!(idle.throttle, 0.5);
        assert_eq!(idle.angular_speed, 0.0);

        let zero_dt = step_rocket_controls(prev, ctrl(1.0, -0.5, 0.4), 0.0, MAX_W).unwrap();
        assert_eq!(zero_dt.attitude, prev);
        assert_eq!(zero_dt.throttle, 0.4);
        assert_eq!(zero_dt.angular_speed, 0.0);
    }

    #[test]
    fn diagonal_full_stick_matches_axis_angular_speed() {
        let prev = vertical_pad();
        let dt = 0.2;
        let axis = step_rocket_controls(prev, ctrl(1.0, 0.0, 0.0), dt, MAX_W).unwrap();
        let diag = step_rocket_controls(prev, ctrl(1.0, 1.0, 0.0), dt, MAX_W).unwrap();
        assert!((axis.angular_speed - MAX_W).abs() <= 1e-12);
        assert!((diag.angular_speed - MAX_W).abs() <= 1e-12);
        let axis_angle = prev.forward.dot(axis.attitude.forward).clamp(-1.0, 1.0).acos();
        let diag_angle = prev.forward.dot(diag.attitude.forward).clamp(-1.0, 1.0).acos();
        assert!((axis_angle - MAX_W * dt).abs() <= 1e-9);
        assert!((diag_angle - MAX_W * dt).abs() <= 1e-9);
    }

    #[test]
    fn pitch_and_yaw_signs_match_right_hand_rule() {
        let prev = vertical_pad();
        let dt = 0.2;
        let pitched = step_rocket_controls(prev, ctrl(1.0, 0.0, 0.0), dt, MAX_W).unwrap();
        // Positive pitch about +right(+X): forward(+Y) → toward +Z.
        assert!(pitched.attitude.forward.z > 0.0);
        assert!(pitched.attitude.forward.x.abs() <= 1e-12);
        let angle = pitched.attitude.forward.y.clamp(-1.0, 1.0).acos();
        assert!((angle - MAX_W * dt).abs() <= 1e-9);

        let yawed = step_rocket_controls(prev, ctrl(0.0, 1.0, 1.0), dt, MAX_W).unwrap();
        // Positive yaw about local up(−Z): forward(+Y) → toward +X.
        assert!(yawed.attitude.forward.x > 0.0);
        assert!(yawed.attitude.forward.z.abs() <= 1e-12);
        assert_eq!(yawed.throttle, 1.0);
    }

    #[test]
    fn rotated_horizontal_and_nose_down_frames_remain_finite() {
        let horizontal = RocketAttitude {
            forward: v(1.0, 0.0, 0.0),
            right: v(0.0, 0.0, -1.0),
            up: v(0.0, 1.0, 0.0),
        };
        assert_orthonormal(&horizontal, ORTHO_TOL);
        let h = step_rocket_controls(horizontal, ctrl(1.0, 1.0, 0.0), 0.1, MAX_W).unwrap();
        assert_orthonormal(&h.attitude, 1e-8);
        assert!(h.attitude.forward.is_finite());

        let down = RocketAttitude {
            forward: v(0.0, -1.0, 0.0),
            right: v(1.0, 0.0, 0.0),
            up: v(0.0, 0.0, 1.0),
        };
        assert_orthonormal(&down, ORTHO_TOL);
        let d = step_rocket_controls(down, ctrl(-1.0, 0.25, 1.0), 0.2, MAX_W).unwrap();
        assert_orthonormal(&d.attitude, 1e-8);
        assert!(d.attitude.forward.is_finite());
    }

    #[test]
    fn long_run_orthogonality_survives_many_steps() {
        let mut state = vertical_pad();
        let dt = 1.0 / 60.0;
        for i in 0..10_000 {
            let pitch = (i as f64 * 0.017).sin();
            let yaw = (i as f64 * 0.013).cos();
            let throttle = (i % 11) as f64 / 10.0;
            let frame = step_rocket_controls(state, ctrl(pitch, yaw, throttle), dt, MAX_W).unwrap();
            state = frame.attitude;
        }
        assert_orthonormal(&state, 1e-8);
        assert!(state.forward.is_finite() && state.right.is_finite() && state.up.is_finite());
    }

    #[test]
    fn malformed_inputs_reject() {
        let prev = vertical_pad();
        let bad: &[(RocketAttitude, RocketControls, f64, f64)] = &[
            (prev, ctrl(2.0, 0.0, 0.0), 0.1, MAX_W),
            (prev, ctrl(0.0, -1.1, 0.0), 0.1, MAX_W),
            (prev, ctrl(0.0, 0.0, 1.5), 0.1, MAX_W),
            (prev, ctrl(0.0, 0.0, -0.1), 0.1, MAX_W),
            (prev, ctrl(f64::NAN, 0.0, 0.0), 0.1, MAX_W),
            (prev, ctrl(0.0, 0.0, 0.0), -0.01, MAX_W),
            (prev, ctrl(0.0, 0.0, 0.0), 1.01, MAX_W),
            (prev, ctrl(0.0, 0.0, 0.0), f64::INFINITY, MAX_W),
            (prev, ctrl(0.0, 0.0, 0.0), f64::NAN, MAX_W),
            (prev, ctrl(0.0, 0.0, 0.0), 0.1, f64::INFINITY),
            (prev, ctrl(0.0, 0.0, 0.0), 0.1, -0.1),
            (prev, ctrl(0.0, 0.0, 0.0), 0.1, 0.0),
            (prev, ctrl(0.0, 0.0, 0.0), 0.1, std::f64::consts::PI + 1e-9),
            (
                RocketAttitude {
                    forward: v(1.0, 0.0, 0.0),
                    right: v(1.0, 0.0, 0.0),
                    up: v(0.0, 0.0, 1.0),
                },
                ctrl(0.0, 0.0, 0.0),
                0.1,
                MAX_W,
            ),
            (
                RocketAttitude {
                    forward: v(0.0, 1.0, 0.0),
                    right: v(1.0, 0.0, 0.0),
                    up: v(0.0, 0.0, 1.0), // wrong handedness (should be −Z)
                },
                ctrl(0.0, 0.0, 0.0),
                0.1,
                MAX_W,
            ),
        ];
        for &(attitude, controls, dt, max_w) in bad {
            assert!(
                step_rocket_controls(attitude, controls, dt, max_w).is_err(),
                "expected Err for dt={dt} max_w={max_w} controls={controls:?}"
            );
        }
    }

    #[test]
    fn input_reversals_cancel_net_attitude_change() {
        let prev = vertical_pad();
        let dt = 0.05;
        let forward_step = step_rocket_controls(prev, ctrl(1.0, 0.5, 0.2), dt, MAX_W).unwrap();
        let back =
            step_rocket_controls(forward_step.attitude, ctrl(-1.0, -0.5, 0.2), dt, MAX_W).unwrap();
        assert!((back.attitude.forward.x - prev.forward.x).abs() <= 1e-9);
        assert!((back.attitude.forward.y - prev.forward.y).abs() <= 1e-9);
        assert!((back.attitude.forward.z - prev.forward.z).abs() <= 1e-9);
        assert_orthonormal(&back.attitude, ORTHO_TOL);
    }
}
