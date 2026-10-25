//! Player intent and camera rig, independent of rendering and contact solving.
//! Matches engine/player.js; the physics host owns integration and support contacts.
use crate::math::{ball_camera_basis, Vec3};
pub mod animation;
pub mod gameplay;

pub const RADIUS: f64 = 0.36;
pub const HEIGHT: f64 = 1.76;
pub const WALK_SPEED: f64 = 10.0 / 3.6;
pub const SPRINT_SPEED: f64 = 16.0 / 3.6;
pub const JUMP_HEIGHT: f64 = 0.45;

#[derive(Clone, Copy)]
pub struct MoveInput {
    pub direction: Vec3,
    pub forward: Vec3,
    pub up: Vec3,
    pub sprint: bool,
}

impl MoveInput {
    /// Axes are W-S and D-A. Free flight suppresses player input, not inertia.
    pub fn from_axes(
        position: Vec3,
        body_center: Option<Vec3>,
        yaw: f64,
        forward_axis: f64,
        right_axis: f64,
        sprint: bool,
        controlled: bool,
    ) -> Self {
        let center = body_center.unwrap_or(position.sub(Vec3::new(0.0, 1.0, 0.0)));
        let up = Vec3::body_up(position, center);
        let basis = ball_camera_basis(position, center, yaw, 0.0, 0.0);
        let forward = tangent(basis.forward, up);
        let right = tangent(basis.right, up);
        Self {
            direction: if controlled {
                forward.scale(forward_axis).add(right.scale(right_axis))
            } else {
                Vec3::ZERO
            },
            forward,
            up,
            sprint,
        }
    }

    pub fn has_input(self) -> bool {
        self.direction.length() > 0.0001
    }
}

fn tangent(v: Vec3, up: Vec3) -> Vec3 {
    v.sub(up.scale(v.dot(up)))
}

pub struct PlayerController {
    pub move_speed: f64,
    pub grounded: bool,
    pub facing: Option<Vec3>,
    jump_pending: bool,
}

pub struct ThirdPersonRig {
    pub feet: Vec3,
    pub anchor: Vec3,
    pub distance: f64,
    pub height_offset: f64,
    pub min_distance: f64,
}

impl Default for PlayerController {
    fn default() -> Self {
        Self {
            move_speed: 0.0,
            grounded: false,
            facing: None,
            jump_pending: false,
        }
    }
}

impl PlayerController {
    /// Advance the speed ramp exactly once per physics frame. A solver requesting
    /// delta velocity must not advance it again when applying that delta.
    pub fn locomotion(&mut self, velocity: Vec3, input: MoveInput, dt: f64) -> Vec3 {
        let max_speed = if input.sprint {
            SPRINT_SPEED
        } else {
            WALK_SPEED
        };
        let rate = max_speed / 0.4;
        self.move_speed = if input.has_input() {
            let target_speed = max_speed * input.direction.length().min(1.0);
            target_speed.min(self.move_speed + rate * dt)
        } else {
            (self.move_speed - rate * dt).max(0.0)
        };
        if !input.sprint && self.move_speed > WALK_SPEED {
            self.move_speed = WALK_SPEED.max(self.move_speed - rate * dt);
        }
        let radial = velocity.dot(input.up);
        let current = tangent(velocity, input.up);
        let mut desired = Vec3::ZERO;
        if self.move_speed > 1e-5 {
            if input.has_input() {
                desired = input
                    .direction
                    .scale(self.move_speed / input.direction.length());
            } else if current.length() > 1e-6 {
                desired = current.scale(self.move_speed / current.length());
            }
        }
        desired.add(input.up.scale(radial))
    }

    pub fn try_jump(&mut self, velocity: &mut Vec3, up: Vec3, gravity: f64, scale: f64) -> bool {
        if !self.grounded {
            return false;
        }
        *velocity = velocity.add(up.scale((2.0 * gravity * scale * JUMP_HEIGHT).sqrt()));
        self.grounded = false;
        self.jump_pending = true;
        true
    }

    pub fn take_just_jumped(&mut self) -> bool {
        std::mem::take(&mut self.jump_pending)
    }

    pub fn update_facing(&mut self, velocity: Vec3, input: MoveInput) -> Vec3 {
        if input.has_input() {
            self.facing = Some(input.direction.normalize());
        } else {
            let velocity = tangent(velocity, input.up);
            if velocity.length() > 0.35 {
                self.facing = Some(velocity);
            } else if self.facing.is_none() {
                self.facing = Some(input.forward);
            }
        }
        self.facing.unwrap()
    }

    /// Tiny surface corrections only; scene contacts must resolve obstacles.
    /// Jolt lab gameplay must not call this: solver contacts own support.
    pub fn snap_to_surface(
        position: &mut Vec3,
        velocity: &mut Vec3,
        up: Vec3,
        body: Option<(Vec3, f64)>,
        radius: f64,
    ) {
        let gap = Self::surface_gap(*position, body, radius);
        let radial = velocity.dot(up);
        if gap > 0.015 || (radial > 0.45 && gap > -0.04) {
            return;
        }
        if let Some((center, body_radius)) = body {
            if gap <= 0.0001 {
                *position =
                    center.add(position.sub(center).normalize().scale(body_radius + radius));
            }
        } else {
            position.y = position.y.max(radius);
        }
        if radial < 0.0 || (gap <= 0.05 && radial > 0.0 && radial <= 1.25) {
            *velocity = velocity.sub(up.scale(radial));
        }
    }

    pub fn surface_gap(position: Vec3, body: Option<(Vec3, f64)>, radius: f64) -> f64 {
        match body {
            Some((center, body_radius)) => position.sub(center).length() - (body_radius + radius),
            None => position.y - radius,
        }
    }

    pub fn third_person_rig(position: Vec3, up: Vec3) -> ThirdPersonRig {
        let feet = position.sub(up.scale(RADIUS));
        ThirdPersonRig {
            feet,
            anchor: feet.add(up.scale(HEIGHT * 0.82)),
            distance: (HEIGHT * 1.45).max(2.45),
            height_offset: RADIUS + HEIGHT * 0.42,
            min_distance: HEIGHT * 1.05,
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn analog_deflection_scales_target_speed_without_changing_release_braking() {
        let up = Vec3::new(0.0, 1.0, 0.0);
        let make = |axis| MoveInput {
            direction: Vec3::new(0.0, 0.0, axis),
            forward: Vec3::new(0.0, 0.0, 1.0),
            up,
            sprint: false,
        };
        for axis in [0.25, 0.5, 1.0] {
            let mut controller = PlayerController::default();
            let mut velocity = Vec3::ZERO;
            for _ in 0..60 {
                velocity = controller.locomotion(velocity, make(axis), 1.0 / 60.0);
            }
            assert!((velocity.length() - WALK_SPEED * axis).abs() < 1e-12);
            for _ in 0..60 {
                velocity = controller.locomotion(velocity, make(0.0), 1.0 / 60.0);
            }
            assert_eq!(velocity.length(), 0.0);
        }
    }

    use super::*;
    fn vec(v: &serde_json::Value) -> Vec3 {
        Vec3::new(
            v["x"].as_f64().unwrap(),
            v["y"].as_f64().unwrap(),
            v["z"].as_f64().unwrap(),
        )
    }
    fn close(actual: Vec3, expected: Vec3, label: &str) {
        // JS Math.hypot and Rust sqrt may round differently. Bound global
        // position comparisons by f64 ULPs, not by a float32-sized tolerance.
        let tolerance = 3e-8_f64.max(expected.length() * f64::EPSILON * 4.0);
        assert!(
            actual.sub(expected).length() < tolerance,
            "{label}: {actual:?} != {expected:?}"
        );
    }

    #[test]
    fn production_browser_controller_reference() {
        let output = std::process::Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tools/player-reference.mjs"
            ))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let cases: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(cases.as_array().unwrap().len(), 4);
        for case in cases.as_array().unwrap() {
            let center = if case["center"].is_null() {
                None
            } else {
                Some(vec(&case["center"]))
            };
            let mut controller = PlayerController::default();
            for f in case["frames"].as_array().unwrap() {
                let position = vec(&f["position"]);
                let input = MoveInput::from_axes(
                    position,
                    center,
                    f["yaw"].as_f64().unwrap(),
                    f["forwardAxis"].as_f64().unwrap(),
                    f["rightAxis"].as_f64().unwrap(),
                    f["sprint"].as_bool().unwrap(),
                    f["controlled"].as_bool().unwrap(),
                );
                close(input.direction, vec(&f["direction"]), "input direction");
                close(input.up, vec(&f["up"]), "surface up");
                let mut velocity = controller.locomotion(
                    vec(&f["beforeVelocity"]),
                    input,
                    f["dt"].as_f64().unwrap(),
                );
                assert!((controller.move_speed - f["moveSpeed"].as_f64().unwrap()).abs() < 1e-10);
                close(velocity, vec(&f["locomotionVelocity"]), "locomotion");
                controller.grounded = f["grounded"].as_bool().unwrap();
                if f["jump"].as_bool().unwrap() {
                    let accepted = controller.try_jump(&mut velocity, input.up, 9.81, 0.8);
                    assert_eq!(accepted, f["jumpAccepted"].as_bool().unwrap());
                }
                close(velocity, vec(&f["afterJump"]), "jump");
                assert_eq!(
                    controller.take_just_jumped(),
                    f["justJumped"].as_bool().unwrap()
                );
                assert!(!controller.take_just_jumped());
                close(
                    controller.update_facing(velocity, input),
                    vec(&f["facing"]),
                    "facing",
                );
                let rig = PlayerController::third_person_rig(position, input.up);
                close(rig.feet, vec(&f["feet"]), "feet");
                close(rig.anchor, vec(&f["rig"]["cameraAnchor"]), "camera anchor");
                for (actual, key) in [
                    (rig.distance, "distBack"),
                    (rig.height_offset, "heightOffset"),
                    (rig.min_distance, "minCamDist"),
                ] {
                    assert!((actual - f["rig"][key].as_f64().unwrap()).abs() < 1e-10);
                }
                let mut p = position;
                let mut v = velocity;
                PlayerController::snap_to_surface(
                    &mut p,
                    &mut v,
                    input.up,
                    center.map(|c| (c, 6_371_000.0)),
                    RADIUS,
                );
                close(p, vec(&f["snappedPosition"]), "surface position");
                close(v, vec(&f["snappedVelocity"]), "surface velocity");
            }
        }
    }

    #[test]
    fn diagonal_input_does_not_boost_speed_and_jump_cannot_repeat_in_air() {
        let mut c = PlayerController::default();
        let input = MoveInput::from_axes(Vec3::ZERO, None, 70.0, 1.0, 1.0, false, true);
        let velocity = c.locomotion(input.up.scale(2.0), input, 0.4);
        assert!((tangent(velocity, input.up).length() - WALK_SPEED).abs() < 1e-12);
        assert!((velocity.dot(input.up) - 2.0).abs() < 1e-12);
        c.grounded = true;
        let mut velocity = Vec3::ZERO;
        assert!(c.try_jump(&mut velocity, input.up, 9.81, 0.8));
        let before = velocity;
        assert!(!c.try_jump(&mut velocity, input.up, 9.81, 0.8));
        assert_eq!(velocity.sub(before).length(), 0.0);
        assert!((velocity.length().powi(2) / (2.0 * 9.81 * 0.8) - JUMP_HEIGHT).abs() < 1e-12);
    }

    #[test]
    fn facing_follows_intent_on_reversal_not_velocity_inertia() {
        let mut controller = PlayerController::default();
        let forward = MoveInput::from_axes(Vec3::ZERO, None, 180.0, 1.0, 0.0, false, true);
        let reverse = MoveInput::from_axes(Vec3::ZERO, None, 180.0, -1.0, 0.0, false, true);
        let old_velocity = forward.direction.scale(4.0);
        close(
            controller.update_facing(old_velocity, forward),
            forward.direction.normalize(),
            "initial intent",
        );
        close(
            controller.update_facing(old_velocity, reverse),
            reverse.direction.normalize(),
            "rapid reverse",
        );
        let idle = MoveInput::from_axes(Vec3::ZERO, None, 180.0, 0.0, 0.0, false, true);
        close(
            controller.update_facing(Vec3::ZERO, idle),
            reverse.direction.normalize(),
            "idle facing",
        );
    }
}
