//! Host-neutral controller poses. A pose always belongs to an explicit frame.
use super::RigidPose;

#[derive(Clone, Copy, Debug)]
pub struct TrackedPose {
    pub pose: RigidPose,
    pub position_tracked: bool,
    pub orientation_tracked: bool,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct ControllerPoses {
    pub grip: Option<TrackedPose>,
    pub aim: Option<TrackedPose>,
}

#[derive(Clone, Copy, Debug)]
pub struct ControllerPoseFrame {
    pub display_time_ns: i64,
    pub history_epoch: u64,
    pub origin: [f64; 3],
    /// Metres relative to origin, oriented in world axes, ordered left/right.
    pub hands: [ControllerPoses; 2],
}

impl ControllerPoseFrame {
    pub fn from_local(
        display_time_ns: i64,
        history_epoch: u64,
        origin: [f64; 3],
        anchor: RigidPose,
        hands: [ControllerPoses; 2],
    ) -> Result<Self, &'static str> {
        if origin.iter().any(|v| !v.is_finite()) {
            return Err("Nonfinite controller origin");
        }
        let convert = |pose: Option<TrackedPose>| -> Result<Option<TrackedPose>, &'static str> {
            pose.map(|p| {
                Ok(TrackedPose {
                    pose: anchor.compose_relative(p.pose, origin)?,
                    ..p
                })
            })
            .transpose()
        };
        let hands = [
            ControllerPoses {
                grip: convert(hands[0].grip)?,
                aim: convert(hands[0].aim)?,
            },
            ControllerPoses {
                grip: convert(hands[1].grip)?,
                aim: convert(hands[1].aim)?,
            },
        ];
        Ok(Self {
            display_time_ns,
            history_epoch,
            origin,
            hands,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hand_offsets_survive_large_world_and_keep_tracking_quality() {
        let anchor = RigidPose::new([1e16, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0]).unwrap();
        let pose = TrackedPose {
            pose: RigidPose::new([0.03125, 0.2, -0.4], [0.0, 0.0, 0.0, 1.0]).unwrap(),
            position_tracked: false,
            orientation_tracked: true,
        };
        let hands = [
            ControllerPoses {
                grip: Some(pose),
                aim: None,
            },
            ControllerPoses::default(),
        ];
        let packet =
            ControllerPoseFrame::from_local(123, 7, [1e16, 0.0, 0.0], anchor, hands).unwrap();
        let grip = packet.hands[0].grip.unwrap();
        assert_eq!(grip.pose.position(), [-0.03125, 0.2, 0.4]);
        assert_ne!((1e16_f64 - 0.03125) - 1e16, grip.pose.position()[0]);
        assert!(!grip.position_tracked && grip.orientation_tracked);
        assert!(packet.hands[0].aim.is_none() && packet.hands[1].grip.is_none());
        assert_eq!((packet.display_time_ns, packet.history_epoch), (123, 7));
        assert!(ControllerPoseFrame::from_local(1, 1, [f64::NAN; 3], anchor, hands).is_err());
        let projection = super::super::EyeProjection::from_angles(-0.5, 0.5, -0.5, 0.5).unwrap();
        let camera = super::super::CameraView::from_local_eye(
            grip.pose,
            RigidPose::new([0.0; 3], [0.0, 0.0, 0.0, 1.0]).unwrap(),
            [0.0; 3],
            projection,
        )
        .unwrap();
        assert_eq!(camera.forward, [0.0, 0.0, 1.0]);
    }

    #[test]
    fn composed_hand_rotation_agrees_with_existing_eye_transform() {
        let projection = super::super::EyeProjection::from_angles(-0.6, 0.4, -0.5, 0.7).unwrap();
        let identity = RigidPose::new([0.0; 3], [0.0, 0.0, 0.0, 1.0]).unwrap();
        for a in [0.0_f64, 0.5, 1.5, 3.0] {
            for b in [-2.0_f64, 0.0, 1.0] {
                let anchor = RigidPose::new(
                    [1e16, 123.0, 55.0],
                    [0.0, (a / 2.0).sin(), 0.0, (a / 2.0).cos()],
                )
                .unwrap();
                let local = RigidPose::new(
                    [0.03125, 0.2, -0.4],
                    [(b / 2.0).sin(), 0.0, 0.0, (b / 2.0).cos()],
                )
                .unwrap();
                let origin = [1e16 + 4.0, 120.0, 54.0];
                let expected =
                    super::super::CameraView::from_local_eye(anchor, local, origin, projection)
                        .unwrap();
                let actual = super::super::CameraView::from_local_eye(
                    anchor.compose_relative(local, origin).unwrap(),
                    identity,
                    [0.0; 3],
                    projection,
                )
                .unwrap();
                for (a, b) in [
                    (expected.position, actual.position),
                    (expected.right, actual.right),
                    (expected.up, actual.up),
                    (expected.forward, actual.forward),
                ] {
                    for axis in 0..3 {
                        assert!((a[axis] - b[axis]).abs() < 1e-12);
                    }
                }
            }
        }
    }
}
