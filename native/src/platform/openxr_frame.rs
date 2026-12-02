//! Graphics-generic OpenXR **frame** adapter for the native `presentation` contract.
//! Does not create instances/sessions, load runtimes, or submit engine layers.
//! Android builds compile this module only when `openxr-frame` is enabled; no loader/activity wiring here.

use crate::presentation::{CameraView, EyeProjection, RigidPose};
use openxr as xr;

/// Maps runtime-located eye FOVs without a symmetric-FOV approximation.
pub fn stereo_projections(
    flags: xr::ViewStateFlags,
    views: &[xr::View],
) -> Result<[EyeProjection; 2], &'static str> {
    let valid = xr::ViewStateFlags::ORIENTATION_VALID | xr::ViewStateFlags::POSITION_VALID;
    if !flags.contains(valid) {
        return Err("Located views have no valid orientation/position");
    }
    let [left, right] = views else {
        return Err("Primary stereo requires exactly two located views");
    };
    let convert = |view: &xr::View| {
        let fov = view.fov;
        EyeProjection::from_angles(
            fov.angle_left as f64,
            fov.angle_right as f64,
            fov.angle_down as f64,
            fov.angle_up as f64,
        )
        .map_err(|_| "Runtime supplied an invalid eye FOV")
    };
    Ok([convert(left)?, convert(right)?])
}

/// Local tracked eye poses in the session reference space (metres, xyzw).
pub fn stereo_eye_poses(views: &[xr::View]) -> Result<[RigidPose; 2], &'static str> {
    let [left, right] = views else {
        return Err("Primary stereo requires exactly two located views");
    };
    let convert = |view: &xr::View| -> Result<RigidPose, &'static str> {
        let p = view.pose.position;
        let q = view.pose.orientation;
        let values = [q.x, q.y, q.z, q.w, p.x, p.y, p.z];
        if values.iter().any(|v| !v.is_finite()) {
            return Err("Runtime supplied a nonfinite tracked eye pose");
        }
        if (q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w - 1.0).abs() > 0.001 {
            return Err("Runtime supplied an invalid tracked eye pose");
        }
        RigidPose::new(
            [p.x as f64, p.y as f64, p.z as f64],
            [q.x as f64, q.y as f64, q.z as f64, q.w as f64],
        )
    };
    Ok([convert(left)?, convert(right)?])
}

#[derive(Clone, Copy)]
pub struct LocatedStereo {
    pub display_time: xr::Time,
    pub display_period: xr::Duration,
    pub projections: [EyeProjection; 2],
    /// Eye pose in the caller's OpenXR reference space (input to `CameraView::from_local_eye`).
    pub eye_poses: [RigidPose; 2],
    /// Runtime view poses/FOVs for OpenXR composition layers (same predicted sample as projections).
    pub composition_views: [xr::View; 2],
}

impl LocatedStereo {
    /// Compose presentation cameras with the same f64 anchor/rebase as mono.
    pub fn cameras(
        &self,
        world_from_local: RigidPose,
        render_origin: [f64; 3],
    ) -> Result<[CameraView; 2], &'static str> {
        let camera = |projection: EyeProjection, local_from_eye: RigidPose| {
            CameraView::from_local_eye(world_from_local, local_from_eye, render_origin, projection)
        };
        Ok([
            camera(self.projections[0], self.eye_poses[0])?,
            camera(self.projections[1], self.eye_poses[1])?,
        ])
    }
}

/// Locate PRIMARY_STEREO views at one predicted display time.
pub fn locate_stereo<G: xr::Graphics>(
    session: &xr::Session<G>,
    space: &xr::Space,
    display_time: xr::Time,
    display_period: xr::Duration,
) -> Result<LocatedStereo, &'static str> {
    let (flags, views) = session
        .locate_views(xr::ViewConfigurationType::PRIMARY_STEREO, display_time, space)
        .map_err(|_| "OpenXR locate_views failed")?;
    let projections = stereo_projections(flags, &views)?;
    let eye_poses = stereo_eye_poses(&views)?;
    let [left, right] = views.as_slice() else {
        return Err("Primary stereo requires exactly two located views");
    };
    Ok(LocatedStereo {
        display_time,
        display_period,
        projections,
        eye_poses,
        composition_views: [*left, *right],
    })
}

/// Submitted color per eye for one `CompositionLayerProjection`.
#[derive(Clone, Copy)]
pub struct StereoEyeSubImage<'a, G: xr::Graphics> {
    pub swapchain: &'a xr::Swapchain<G>,
    pub width: u32,
    pub height: u32,
}

/// Owned projection view slots (left then right); borrow at the same call site as `FrameTransaction::finish`.
pub fn stereo_projection_views<'a, G: xr::Graphics>(
    located: &LocatedStereo,
    eyes: [StereoEyeSubImage<'a, G>; 2],
) -> Result<[xr::CompositionLayerProjectionView<'a, G>; 2], &'static str> {
    for eye in &eyes {
        if eye.width == 0 || eye.height == 0 {
            return Err("composition sub-image extent must be non-zero");
        }
    }
    Ok(std::array::from_fn(|i| {
        let view = located.composition_views[i];
        xr::CompositionLayerProjectionView::new()
            .pose(view.pose)
            .fov(view.fov)
            .sub_image(
                xr::SwapchainSubImage::new()
                    .swapchain(eyes[i].swapchain)
                    .image_array_index(0)
                    .image_rect(xr::Rect2Di {
                        offset: xr::Offset2Di { x: 0, y: 0 },
                        extent: xr::Extent2Di {
                            width: eyes[i].width as i32,
                            height: eyes[i].height as i32,
                        },
                    }),
            )
    }))
}

/// Build one projection layer referencing caller-owned `views` (same stack frame as `finish`).
pub fn stereo_projection_layer<'a, G: xr::Graphics>(
    space: &'a xr::Space,
    views: &'a [xr::CompositionLayerProjectionView<'a, G>; 2],
) -> xr::CompositionLayerProjection<'a, G> {
    xr::CompositionLayerProjection::new().space(space).views(views)
}

/// Predicted timing gate used before binding swapchains or advancing simulation.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TimingGate {
    pub hidden: u64,
    pub invalid_period: u64,
}

impl TimingGate {
    pub fn admit_should_render(should_render: bool, period_ns: i64) -> bool {
        should_render && period_ns > 0
    }

    pub fn record_skip(&mut self, should_render: bool, period_ns: i64) {
        if !should_render {
            self.hidden += 1;
        } else if period_ns <= 0 {
            self.invalid_period += 1;
        }
    }

    pub fn admit(&mut self, should_render: bool, period_ns: i64) -> bool {
        let ok = Self::admit_should_render(should_render, period_ns);
        if !ok {
            self.record_skip(should_render, period_ns);
        }
        ok
    }
}

/// One OpenXR display interval: `wait` + `begin` exactly once; `end` exactly once (RAII).
///
/// `finish` / `finish_skip` consume `self` so a second `xrEndFrame` cannot compile.
/// `finished` is set before `stream.end`; if `end` fails, `Drop` does not retry.
/// If the caller never finishes, `Drop` issues one zero-layer `end`.
pub struct FrameTransaction<'a, G: xr::Graphics> {
    stream: &'a mut xr::FrameStream<G>,
    blend: xr::EnvironmentBlendMode,
    state: xr::FrameState,
    finished: bool,
}

impl<'a, G: xr::Graphics> FrameTransaction<'a, G> {
    pub fn predicted_display_time(self: &FrameTransaction<'a, G>) -> xr::Time {
        self.state.predicted_display_time
    }

    pub fn predicted_display_period(self: &FrameTransaction<'a, G>) -> xr::Duration {
        self.state.predicted_display_period
    }

    pub fn should_render(self: &FrameTransaction<'a, G>) -> bool {
        self.state.should_render
    }

    /// `true` when the runtime asks for visible content and period is positive.
    pub fn render_timing_admitted(self: &FrameTransaction<'a, G>) -> bool {
        TimingGate::admit_should_render(
            self.state.should_render,
            self.state.predicted_display_period.as_nanos(),
        )
    }

    /// Map located views when timing is admitted; otherwise `None` (caller ends with zero layers).
    pub fn try_locate_stereo(
        &self,
        session: &xr::Session<G>,
        space: &xr::Space,
        gate: &mut TimingGate,
    ) -> Option<Result<LocatedStereo, &'static str>> {
        if !gate.admit(
            self.state.should_render,
            self.state.predicted_display_period.as_nanos(),
        ) {
            return None;
        }
        Some(locate_stereo(
            session,
            space,
            self.state.predicted_display_time,
            self.state.predicted_display_period,
        ))
    }

    /// End the frame with zero composition layers (hidden/invalid/skipped content).
    pub fn finish_skip(self) -> xr::Result<()> {
        self.finish(&[])
    }

    /// End the frame; caller supplies already-built OpenXR composition layers.
    pub fn finish(
        mut self,
        layers: &[&xr::CompositionLayerBase<G>],
    ) -> xr::Result<()> {
        self.finished = true;
        self.stream.end(
            self.state.predicted_display_time,
            self.blend,
            layers,
        )
    }
}

impl<G: xr::Graphics> Drop for FrameTransaction<'_, G> {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self.stream.end(
                self.state.predicted_display_time,
                self.blend,
                &[],
            );
        }
    }
}

/// Begin one display frame (`wait` then `begin`). Session ownership stays with the caller.
pub fn begin_frame<'a, G: xr::Graphics>(
    waiter: &mut xr::FrameWaiter,
    stream: &'a mut xr::FrameStream<G>,
    blend: xr::EnvironmentBlendMode,
) -> Result<FrameTransaction<'a, G>, xr::sys::Result> {
    let state = waiter.wait()?;
    stream.begin()?;
    Ok(FrameTransaction {
        stream,
        blend,
        state,
        finished: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use xr::{Fovf, View, ViewStateFlags as Flags};

    #[test]
    fn located_stereo_keeps_each_eye_fov_and_requires_valid_flags() {
        let pose = xr::Posef::IDENTITY;
        let left = View {
            pose,
            fov: Fovf {
                angle_left: -0.9,
                angle_right: 0.6,
                angle_down: -0.7,
                angle_up: 0.8,
            },
        };
        let right = View {
            pose,
            fov: Fovf {
                angle_left: -0.6,
                angle_right: 0.9,
                angle_down: -0.7,
                angle_up: 0.8,
            },
        };
        let valid = Flags::ORIENTATION_VALID | Flags::POSITION_VALID;
        let eyes = stereo_projections(valid, &[left, right]).unwrap();
        assert!(eyes[0].ray([0.5, 0.5]).unwrap()[0] < -0.1);
        assert!(eyes[1].ray([0.5, 0.5]).unwrap()[0] > 0.1);
        for flags in [
            Flags::EMPTY,
            Flags::ORIENTATION_VALID,
            Flags::POSITION_VALID,
        ] {
            assert!(stereo_projections(flags, &[left, right]).is_err());
        }
        for views in [vec![], vec![left], vec![left, right, left]] {
            assert!(stereo_projections(valid, &views).is_err());
        }
    }

    #[test]
    fn eye_poses_reject_invalid_quaternions() {
        let mut bad = View {
            pose: xr::Posef::IDENTITY,
            fov: Fovf {
                angle_left: -0.5,
                angle_right: 0.5,
                angle_down: -0.5,
                angle_up: 0.5,
            },
        };
        bad.pose.orientation.w = f32::NAN;
        assert!(stereo_eye_poses(&[bad, bad]).is_err());
    }

    #[test]
    fn cameras_share_anchor_rebase_with_presentation() {
        let pose = xr::Posef::IDENTITY;
        let view = View {
            pose,
            fov: Fovf {
                angle_left: -0.5,
                angle_right: 0.5,
                angle_down: -0.5,
                angle_up: 0.5,
            },
        };
        let valid = Flags::ORIENTATION_VALID | Flags::POSITION_VALID;
        let projections = stereo_projections(valid, &[view, view]).unwrap();
        let eye_poses = stereo_eye_poses(&[view, view]).unwrap();
        let packet = LocatedStereo {
            display_time: xr::Time::from_nanos(1),
            display_period: xr::Duration::from_nanos(11_111_111),
            projections,
            eye_poses,
            composition_views: [view, view],
        };
        let anchor = RigidPose::new([1e9, 2e9, 3e9], [0.0, 0.0, 0.0, 1.0]).unwrap();
        let origin = anchor.position();
        let cameras = packet.cameras(anchor, origin).unwrap();
        assert!(cameras[0].position[0].abs() < 1e-6);
        assert!(cameras[1].position[0].abs() < 1e-6);
    }

    #[test]
    fn timing_gate_matches_hidden_and_invalid_period() {
        let mut gate = TimingGate::default();
        assert!(!gate.admit(false, 11_111_111));
        assert!(!gate.admit(true, 0));
        assert!(!gate.admit(true, -1));
        assert!(gate.admit(true, 11_111_111));
        assert_eq!(
            gate,
            TimingGate {
                hidden: 1,
                invalid_period: 2
            }
        );
    }

    /// Regression: `finish` / `finish_skip` must take owning `self` (no second `xrEndFrame`).
    #[test]
    fn frame_finish_consumes_self_signature() {
        fn assert_receivers<'a, G: xr::Graphics + 'a>() {
            let _: fn(FrameTransaction<'a, G>) -> xr::Result<()> = FrameTransaction::finish_skip;
            let _: fn(FrameTransaction<'a, G>, &[&xr::CompositionLayerBase<G>]) -> xr::Result<()> =
                FrameTransaction::finish;
        }
        assert_receivers::<xr::Vulkan>();
    }
}