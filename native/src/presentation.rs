//! Host-independent view projection. Coordinates: +X right, +Y up, -Z forward.
//! UVs are eye-local framebuffer coordinates with (0,0) at the top left.
//! Units: metres for positions; radians for projection angles; quaternions xyzw.

mod pose;
pub use pose::{CameraView, RigidPose};
mod controllers;
pub use controllers::{ControllerPoseFrame, ControllerPoses, TrackedPose};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ProjectionError {
    InvalidAngles,
    DegenerateFrustum,
    InvalidClipPlanes,
}

#[derive(Clone, Copy, Debug)]
pub struct EyeProjection {
    // left, right, down, up tangents; never infer symmetry or aspect from pixels.
    tangents: [f64; 4],
}

impl EyeProjection {
    pub fn from_angles(left: f64, right: f64, down: f64, up: f64) -> Result<Self, ProjectionError> {
        let angles = [left, right, down, up];
        if angles
            .iter()
            .any(|a| !a.is_finite() || a.abs() >= std::f64::consts::FRAC_PI_2)
        {
            return Err(ProjectionError::InvalidAngles);
        }
        let tangents = angles.map(f64::tan);
        if right <= left
            || up <= down
            || tangents[1] - tangents[0] <= 1e-8
            || tangents[3] - tangents[2] <= 1e-8
        {
            return Err(ProjectionError::DegenerateFrustum);
        }
        Ok(Self { tangents })
    }

    pub fn tangents(self) -> [f64; 4] {
        self.tangents
    }

    /// A normalized ray in the eye's reference axes, before its tracked rotation.
    pub fn ray(self, uv: [f64; 2]) -> Option<[f64; 3]> {
        if uv.iter().any(|v| !v.is_finite()) {
            return None;
        }
        let [left, right, down, up] = self.tangents;
        let x = left + uv[0] * (right - left);
        let y = up - uv[1] * (up - down);
        let length = x.hypot(y).hypot(1.0);
        if !length.is_finite() {
            return None;
        }
        Some([x / length, y / length, -1.0 / length])
    }

    /// Inverse ray mapping. Off-screen UVs are retained for motion/reprojection.
    pub fn project(self, direction: [f64; 3]) -> Option<[f64; 2]> {
        if direction.iter().any(|v| !v.is_finite()) || direction[2] >= 0.0 {
            return None;
        }
        let [left, right, down, up] = self.tangents;
        let x = direction[0] / -direction[2];
        let y = direction[1] / -direction[2];
        let uv = [(x - left) / (right - left), (up - y) / (up - down)];
        uv.iter().all(|v| v.is_finite()).then_some(uv)
    }

    /// Column-major wgpu clip transform: +Y up and depth in [0,1].
    /// Backend clip conversion belongs to wgpu, not a second raw-Vulkan Y flip.
    pub fn matrix(self, near: f64, far: Option<f64>) -> Result<[[f64; 4]; 4], ProjectionError> {
        if !near.is_finite() || near <= 0.0 || far.is_some_and(|f| !f.is_finite() || f <= near) {
            return Err(ProjectionError::InvalidClipPlanes);
        }
        let [left, right, down, up] = self.tangents;
        let width = right - left;
        let height = up - down;
        let (depth, offset) = match far {
            Some(f) => (-f / (f - near), -near * (f / (f - near))),
            None => (-1.0, -near),
        };
        let matrix = [
            [2.0 / width, 0.0, 0.0, 0.0],
            [0.0, 2.0 / height, 0.0, 0.0],
            [(right + left) / width, (up + down) / height, depth, -1.0],
            [0.0, 0.0, offset, 0.0],
        ];
        if matrix.iter().flatten().any(|v| !v.is_finite()) {
            return Err(ProjectionError::InvalidClipPlanes);
        }
        Ok(matrix)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn asymmetric() -> EyeProjection {
        EyeProjection::from_angles(-0.9, 0.6, -0.7, 0.8).unwrap()
    }
    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-11, "{a} != {b}");
    }
    fn transform(m: [[f64; 4]; 4], v: [f64; 4]) -> [f64; 3] {
        let clip: [f64; 4] = std::array::from_fn(|row| (0..4).map(|c| m[c][row] * v[c]).sum());
        [clip[0] / clip[3], clip[1] / clip[3], clip[2] / clip[3]]
    }
    #[test]
    fn corners_and_inverse_keep_asymmetric_frustum() {
        let p = asymmetric();
        let [l, r, d, u] = p.tangents();
        for (uv, slope) in [
            ([0.0, 0.0], [l, u]),
            ([1.0, 0.0], [r, u]),
            ([0.0, 1.0], [l, d]),
            ([1.0, 1.0], [r, d]),
        ] {
            let ray = p.ray(uv).unwrap();
            close(ray[0] / -ray[2], slope[0]);
            close(ray[1] / -ray[2], slope[1]);
        }
        for y in -2..=12 {
            for x in -2..=12 {
                let uv = [x as f64 / 10.0, y as f64 / 10.0];
                let ray = p.ray(uv).unwrap();
                close(ray.iter().map(|v| v * v).sum(), 1.0);
                let back = p.project(ray).unwrap();
                close(back[0], uv[0]);
                close(back[1], uv[1]);
            }
        }
        assert!(p.ray([0.5, 0.5]).unwrap()[0].abs() > 0.1);
        assert!(p.project([0.0, 0.0, -1.0]).unwrap()[0] > 0.5);
    }
    #[test]
    fn raster_and_ray_agree_including_depth_and_y() {
        let p = asymmetric();
        for far in [Some(1000.0), None] {
            let m = p.matrix(0.05, far).unwrap();
            for uv in [[0.0, 0.0], [1.0, 1.0], [0.23, 0.71], [0.5, 0.5]] {
                let ray = p.ray(uv).unwrap();
                let distance = 10.0 / -ray[2];
                let ndc = transform(m, [ray[0] * distance, ray[1] * distance, -10.0, 1.0]);
                close(ndc[0], uv[0] * 2.0 - 1.0);
                close(ndc[1], 1.0 - uv[1] * 2.0);
                assert!(ndc[2] > 0.0 && ndc[2] < 1.0);
            }
            close(transform(m, [0.0, 0.0, -0.05, 1.0])[2], 0.0);
            if let Some(f) = far {
                close(transform(m, [0.0, 0.0, -f, 1.0])[2], 1.0);
            } else {
                close(transform(m, [0.0, 0.0, -1e14, 1.0])[2], 1.0);
            }
        }
    }
    #[test]
    fn invalid_inputs_do_not_become_successful_projection() {
        for a in [
            f64::NAN,
            f64::INFINITY,
            std::f64::consts::FRAC_PI_2,
            -std::f64::consts::FRAC_PI_2,
        ] {
            assert_eq!(
                EyeProjection::from_angles(a, 0.5, -0.5, 0.5).unwrap_err(),
                ProjectionError::InvalidAngles
            );
        }
        for a in [
            [0.5, -0.5, -0.5, 0.5],
            [-0.5, 0.5, 0.5, 0.5],
            [0.0, 1e-12, -0.5, 0.5],
        ] {
            assert!(EyeProjection::from_angles(a[0], a[1], a[2], a[3]).is_err());
        }
        let p = asymmetric();
        for (near, far) in [
            (0.0, None),
            (-1.0, None),
            (f64::NAN, None),
            (1.0, Some(1.0)),
            (1.0, Some(f64::INFINITY)),
        ] {
            assert!(p.matrix(near, far).is_err());
        }
        for ray in [[0.0, 0.0, 0.0], [0.0, 0.0, 1.0], [f64::NAN, 0.0, -1.0]] {
            assert!(p.project(ray).is_none());
        }
        assert!(p.ray([f64::INFINITY, 0.0]).is_none());
    }
}
