//! Rigid eye/local/world composition before the GPU's camera-relative f32 upload.
use super::{EyeProjection, ProjectionError};

#[derive(Clone, Copy, Debug)]
pub struct RigidPose {
    position: [f64; 3],
    rotation: [f64; 4], // xyzw, local axes into parent axes
}

impl RigidPose {
    /// Build a right-handed XR anchor from a world's forward/up directions.
    pub fn looking_at(
        position: [f64; 3],
        forward: [f64; 3],
        up: [f64; 3],
    ) -> Result<Self, &'static str> {
        let normalize = |v: [f64; 3]| -> Result<[f64; 3], &'static str> {
            let n = v.iter().map(|v| v * v).sum::<f64>().sqrt();
            if !n.is_finite() || n < 1e-10 {
                return Err("Degenerate anchor basis");
            }
            Ok(v.map(|v| v / n))
        };
        let cross = |a: [f64; 3], b: [f64; 3]| {
            [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0],
            ]
        };
        let f = normalize(forward)?;
        let r = normalize(cross(f, normalize(up)?))?;
        let u = cross(r, f);
        let z = f.map(|v| -v);
        let m = [[r[0], u[0], z[0]], [r[1], u[1], z[1]], [r[2], u[2], z[2]]];
        let trace = m[0][0] + m[1][1] + m[2][2];
        let q = if trace > 0.0 {
            let s = (trace + 1.0).sqrt() * 2.0;
            [
                (m[2][1] - m[1][2]) / s,
                (m[0][2] - m[2][0]) / s,
                (m[1][0] - m[0][1]) / s,
                s / 4.0,
            ]
        } else {
            let i = if m[0][0] > m[1][1] && m[0][0] > m[2][2] {
                0
            } else if m[1][1] > m[2][2] {
                1
            } else {
                2
            };
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let s = (1.0 + m[i][i] - m[j][j] - m[k][k]).sqrt() * 2.0;
            let mut q = [0.0; 4];
            q[i] = s / 4.0;
            q[j] = (m[j][i] + m[i][j]) / s;
            q[k] = (m[k][i] + m[i][k]) / s;
            q[3] = (m[k][j] - m[j][k]) / s;
            q
        };
        Self::new(position, q)
    }

    pub fn new(position: [f64; 3], rotation: [f64; 4]) -> Result<Self, &'static str> {
        if position
            .iter()
            .chain(rotation.iter())
            .any(|v| !v.is_finite())
        {
            return Err("Nonfinite rigid pose");
        }
        let length_squared: f64 = rotation.iter().map(|v| v * v).sum();
        if (length_squared - 1.0).abs() > 0.001 {
            return Err("Rigid pose rotation must be a unit quaternion");
        }
        let length = length_squared.sqrt();
        Ok(Self {
            position,
            rotation: rotation.map(|v| v / length),
        })
    }

    pub fn position(self) -> [f64; 3] {
        self.position
    }

    /// Compose a local tracked pose into bounded world axes. Never add a small
    /// hand offset to the large absolute world position before rebasing.
    pub fn compose_relative(self, local: Self, origin: [f64; 3]) -> Result<Self, &'static str> {
        let offset = self.rotate(local.position);
        let position = std::array::from_fn(|i| (self.position[i] - origin[i]) + offset[i]);
        let [ax, ay, az, aw] = self.rotation;
        let [bx, by, bz, bw] = local.rotation;
        Self::new(
            position,
            [
                aw * bx + ax * bw + ay * bz - az * by,
                aw * by - ax * bz + ay * bw + az * bx,
                aw * bz + ax * by - ay * bx + az * bw,
                aw * bw - ax * bx - ay * by - az * bz,
            ],
        )
    }

    fn rotate(self, v: [f64; 3]) -> [f64; 3] {
        let [x, y, z, w] = self.rotation;
        let t = [
            2.0 * (y * v[2] - z * v[1]),
            2.0 * (z * v[0] - x * v[2]),
            2.0 * (x * v[1] - y * v[0]),
        ];
        [
            v[0] + w * t[0] + y * t[2] - z * t[1],
            v[1] + w * t[1] + z * t[0] - x * t[2],
            v[2] + w * t[2] + x * t[1] - y * t[0],
        ]
    }
}

/// Both raster and ray consumers use the same axes and off-axis projection.
/// Positions are relative to one caller-selected world origin, not eye-local.
#[derive(Clone, Copy, Debug)]
pub struct CameraView {
    pub position: [f64; 3],
    pub right: [f64; 3],
    pub up: [f64; 3],
    pub forward: [f64; 3],
    pub projection: EyeProjection,
}

impl CameraView {
    pub fn from_local_eye(
        world_from_local: RigidPose,
        local_from_eye: RigidPose,
        render_origin: [f64; 3],
        projection: EyeProjection,
    ) -> Result<Self, &'static str> {
        if render_origin.iter().any(|v| !v.is_finite()) {
            return Err("Nonfinite render origin");
        }
        let eye_offset = world_from_local.rotate(local_from_eye.position);
        // Subtract the large world coordinates BEFORE adding the small eye offset.
        let position = std::array::from_fn(|i| {
            (world_from_local.position[i] - render_origin[i]) + eye_offset[i]
        });
        if position.iter().any(|v| !v.is_finite()) {
            return Err("Camera-relative position overflow");
        }
        let axis = |v| world_from_local.rotate(local_from_eye.rotate(v));
        Ok(Self {
            position,
            right: axis([1.0, 0.0, 0.0]),
            up: axis([0.0, 1.0, 0.0]),
            forward: axis([0.0, 0.0, -1.0]),
            projection,
        })
    }

    pub fn ray(self, uv: [f64; 2]) -> Option<[f64; 3]> {
        let r = self.projection.ray(uv)?;
        Some(std::array::from_fn(|i| {
            self.right[i] * r[0] + self.up[i] * r[1] - self.forward[i] * r[2]
        }))
    }

    /// Column-major camera-relative world -> wgpu clip transform.
    pub fn matrix(self, near: f64, far: Option<f64>) -> Result<[[f64; 4]; 4], ProjectionError> {
        let dot = |a: [f64; 3]| (0..3).map(|i| a[i] * self.position[i]).sum::<f64>();
        let view = [
            [self.right[0], self.up[0], -self.forward[0], 0.0],
            [self.right[1], self.up[1], -self.forward[1], 0.0],
            [self.right[2], self.up[2], -self.forward[2], 0.0],
            [-dot(self.right), -dot(self.up), dot(self.forward), 1.0],
        ];
        let p = self.projection.matrix(near, far)?;
        let result: [[f64; 4]; 4] = std::array::from_fn(|column| {
            std::array::from_fn(|row| (0..4).map(|k| p[k][row] * view[column][k]).sum())
        });
        if result.iter().flatten().any(|v| !v.is_finite()) {
            return Err(ProjectionError::InvalidClipPlanes);
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-10, "{a} != {b}");
    }
    fn projection() -> EyeProjection {
        EyeProjection::from_angles(-0.9, 0.6, -0.7, 0.8).unwrap()
    }
    #[test]
    fn planet_and_solar_scale_preserve_eye_offsets_before_upload() {
        for distance in [6_571_000.0, 1e12, 1e16] {
            let anchor = RigidPose::new([distance; 3], [0.0, 0.0, 0.0, 1.0]).unwrap();
            let cameras = [-0.03125, 0.03125].map(|x| {
                CameraView::from_local_eye(
                    anchor,
                    RigidPose::new([x, 1.7, 0.01], [0.0, 0.0, 0.0, 1.0]).unwrap(),
                    [distance; 3],
                    projection(),
                )
                .unwrap()
            });
            close(cameras[1].position[0] - cameras[0].position[0], 0.0625);
            close(cameras[0].position[1], 1.7);
            close(cameras[0].position[2], 0.01);
        }
    }
    #[test]
    fn composed_rotation_ray_and_raster_agree_after_rebase() {
        let s = std::f64::consts::FRAC_1_SQRT_2;
        let anchor = RigidPose::new([1e9, 2e9, 3e9], [0.0, s, 0.0, s]).unwrap();
        let eye = RigidPose::new([0.03, 1.6, -0.2], [s, 0.0, 0.0, s]).unwrap();
        for origin in [[1e9, 2e9, 3e9], [1e9 - 16.0, 2e9 + 32.0, 3e9 - 64.0]] {
            let camera = CameraView::from_local_eye(anchor, eye, origin, projection()).unwrap();
            close(camera.forward[0], 0.0);
            close(camera.forward[1], 1.0);
            let m = camera.matrix(0.05, Some(1000.0)).unwrap();
            for uv in [[0.0, 0.0], [1.0, 1.0], [0.23, 0.71], [0.5, 0.5]] {
                let ray = camera.ray(uv).unwrap();
                let point = [
                    camera.position[0] + ray[0] * 10.0,
                    camera.position[1] + ray[1] * 10.0,
                    camera.position[2] + ray[2] * 10.0,
                    1.0,
                ];
                let clip: [f64; 4] = std::array::from_fn(|row| {
                    (0..4).map(|column| m[column][row] * point[column]).sum()
                });
                close(clip[0] / clip[3], 2.0 * uv[0] - 1.0);
                close(clip[1] / clip[3], 1.0 - 2.0 * uv[1]);
                assert!(clip[2] / clip[3] > 0.0 && clip[2] / clip[3] < 1.0);
            }
        }
    }
    #[test]
    fn look_anchor_preserves_world_forward_up_and_right_handedness() {
        for forward in [
            [0.0, 0.0, -1.0],
            [0.0, 0.0, 1.0],
            [1.0, 0.0, 0.0],
            [-1.0, 0.0, 0.0],
            [0.2, 0.4, 0.8],
        ] {
            let length = forward.iter().map(|v| v * v).sum::<f64>().sqrt();
            let f = forward.map(|v| v / length);
            let anchor = RigidPose::looking_at([1e16, 0.0, 0.0], forward, [0.0, 1.0, 0.0]).unwrap();
            let eye = RigidPose::new([0.0; 3], [0.0, 0.0, 0.0, 1.0]).unwrap();
            let camera =
                CameraView::from_local_eye(anchor, eye, anchor.position(), projection()).unwrap();
            let ray = camera.ray([0.5, 0.5]).unwrap();
            // Test axes directly: asymmetric projection need not aim at UV centre.
            for axis in 0..3 {
                close(camera.forward[axis], f[axis]);
            }
            assert!(ray.iter().all(|v| v.is_finite()));
            let r = camera.right;
            let u = camera.up;
            let cross = [
                r[1] * u[2] - r[2] * u[1],
                r[2] * u[0] - r[0] * u[2],
                r[0] * u[1] - r[1] * u[0],
            ];
            for axis in 0..3 {
                close(cross[axis], -f[axis]);
            }
            assert!(camera.up[1] > 0.0);
        }
        assert!(RigidPose::looking_at([0.0; 3], [0.0; 3], [0.0, 1.0, 0.0]).is_err());
        assert!(RigidPose::looking_at([0.0; 3], [0.0, 1.0, 0.0], [0.0, 1.0, 0.0]).is_err());
        assert!(RigidPose::looking_at([0.0; 3], [0.0, 0.0, -1.0], [f64::NAN, 1.0, 0.0]).is_err());
    }

    #[test]
    fn invalid_pose_and_origin_fail_before_camera_construction() {
        for q in [[0.0; 4], [0.0, 0.0, 0.0, 2.0], [f64::NAN, 0.0, 0.0, 1.0]] {
            assert!(RigidPose::new([0.0; 3], q).is_err());
        }
        assert!(RigidPose::new([f64::INFINITY, 0.0, 0.0], [0.0, 0.0, 0.0, 1.0]).is_err());
        let identity = RigidPose::new([0.0; 3], [0.0, 0.0, 0.0, 1.0]).unwrap();
        assert!(
            CameraView::from_local_eye(identity, identity, [f64::NAN; 3], projection()).is_err()
        );
    }
}
