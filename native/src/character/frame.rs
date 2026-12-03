//! Portable character view/model math for current native Pro composition.
//!
//! Projection inverts shared Pro primary rays (`proScreenUv` + `proCameraRay`)
//! with framebuffer top-left and `ray_y_sign = -1` (always-flipped screen Y).
//! Half-extent uses `(pixel - halfRes) / height`, not conventional NDC FOV.
//! Model columns are `[right, up, -forward]` (rest mesh faces local -Z, det +1).

use crate::math::{CameraBasis, Vec3};
use crate::presentation::CameraView;

pub const PACK_NEAR: f64 = 0.1;
pub const DEFAULT_CHARACTER_FAR: f64 = 5000.0;
const NEAR: f64 = PACK_NEAR;
const FAR: f64 = DEFAULT_CHARACTER_FAR;

fn column_major_f32(matrix: [[f64; 4]; 4]) -> [f32; 16] {
    let mut out = [0f32; 16];
    for column in 0..4 {
        for row in 0..4 {
            out[column * 4 + row] = matrix[column][row] as f32;
        }
    }
    out
}

/// Presentation `CameraView` packed for eye-relative actor models (translation omitted).
fn actor_packing_view(view: &CameraView) -> CameraView {
    let mut packing = *view;
    packing.position = [0.0, 0.0, 0.0];
    packing
}

/// Shared actor raster packet projection: legacy symmetric Pro path, or optional
/// presentation `CameraView` (rolled basis + asymmetric `EyeProjection`, zero
/// view translation — model columns are already eye-relative). `None` preserves mono output.
pub fn pack_actor_view_projection(
    camera_view: Option<&CameraView>,
    basis: CameraBasis,
    fov_degrees: f64,
    aspect: f64,
    far: f64,
) -> Result<[f32; 16], String> {
    if let Some(view) = camera_view {
        let matrix = actor_packing_view(view)
            .matrix(NEAR, Some(far))
            .map_err(|e| format!("Presentation view-projection invalid: {e:?}"))?;
        let packed = column_major_f32(matrix);
        if !packed.iter().all(|v| v.is_finite()) {
            return Err("Nonfinite presentation view-projection".into());
        }
        Ok(packed)
    } else {
        projection_with_far(basis, fov_degrees, aspect, far)
    }
}

fn finite3(v: Vec3) -> bool {
    v.x.is_finite() && v.y.is_finite() && v.z.is_finite()
}

/// Ray-matched view-projection (camera-relative, column-major).
///
/// Inverts WGSL: `uv = (frag - 0.5*res)/res.y; uv.y = -uv.y;` then
/// `rd = normalize(forward + uv.x*fovScale*right + uv.y*fovScale*up)` with
/// `fovScale = tan(radians(fov)*0.5)`. Positive Y row matches that flip under
/// WebGPU NDC (+Y up → top of top-left framebuffer). Obsolete native packets
/// used a negative raster Y; do not restore that.
pub fn projection(basis: CameraBasis, fov_degrees: f64, aspect: f64) -> Result<[f32; 16], String> {
    projection_with_far(basis, fov_degrees, aspect, FAR)
}
pub fn projection_with_far(
    basis: CameraBasis,
    fov_degrees: f64,
    aspect: f64,
    far: f64,
) -> Result<[f32; 16], String> {
    if !far.is_finite() || far <= NEAR {
        return Err("Invalid projection far plane".into());
    }
    if !fov_degrees.is_finite() || !(fov_degrees > 0.0) || !(fov_degrees < 180.0) {
        return Err("Invalid character FOV".into());
    }
    if !aspect.is_finite() || !(aspect > 0.0) {
        return Err("Invalid character aspect".into());
    }
    if !finite3(basis.right) || !finite3(basis.up) || !finite3(basis.forward) {
        return Err("Nonfinite camera basis".into());
    }
    if [basis.right, basis.up, basis.forward]
        .iter()
        .any(|v| (v.length() - 1.).abs() > 1e-6)
        || basis.right.dot(basis.up).abs() > 1e-6
        || basis.right.dot(basis.forward).abs() > 1e-6
        || basis.up.dot(basis.forward).abs() > 1e-6
    {
        return Err("Character camera basis must be orthonormal".into());
    }
    let scale = (fov_degrees.to_radians() * 0.5).tan();
    if !scale.is_finite() || !(scale > 0.0) {
        return Err("Degenerate FOV scale".into());
    }
    let right = [basis.right.x, basis.right.y, basis.right.z];
    let up = [basis.up.x, basis.up.y, basis.up.z];
    let forward = [basis.forward.x, basis.forward.y, basis.forward.z];
    let mut m = [0.0f32; 16];
    // y_sign = +1: matches Pro's flipped UV under top-left FB (ray_y_sign=-1).
    for i in 0..3 {
        m[i * 4] = (2.0 * right[i] / (scale * aspect)) as f32;
        m[i * 4 + 1] = (2.0 * up[i] / scale) as f32;
        m[i * 4 + 2] = (forward[i] * far / (far - NEAR)) as f32;
        m[i * 4 + 3] = forward[i] as f32;
    }
    m[14] = (-NEAR * far / (far - NEAR)) as f32;
    if !m.iter().all(|v| v.is_finite()) {
        return Err("Nonfinite character projection".into());
    }
    Ok(m)
}

/// Feet-anchored model matrix: columns `[right, up, -forward]`, det +1.
/// `right = forward × up` after projecting forward onto the up plane.
/// Translation is `feet - eye` in f64, then stored as f32.
pub fn model(
    feet: crate::math::Vec3,
    eye: crate::math::Vec3,
    up: crate::math::Vec3,
    forward: crate::math::Vec3,
) -> Result<[f32; 16], String> {
    if !finite3(feet) || !finite3(eye) || !finite3(up) || !finite3(forward) {
        return Err("Nonfinite character model inputs".into());
    }
    let up_len = up.length();
    if !(up_len > 1e-12) {
        return Err("Degenerate character up".into());
    }
    let up = up.scale(1.0 / up_len);
    let mut forward = forward.sub(up.scale(forward.dot(up)));
    let fl = forward.length();
    if !(fl > 1e-12) {
        return Err("Forward parallel to up".into());
    }
    forward = forward.scale(1.0 / fl);
    let mut right = forward.cross(up);
    let rl = right.length();
    if !(rl > 1e-12) {
        return Err("Degenerate character right".into());
    }
    right = right.scale(1.0 / rl);
    // Re-orthogonalize facing after cross (matches browser characterFacingBasis).
    forward = up.cross(right).normalize();
    let translation = feet.sub(eye);
    let mut m = [0.0f32; 16];
    m[0] = right.x as f32;
    m[1] = right.y as f32;
    m[2] = right.z as f32;
    m[4] = up.x as f32;
    m[5] = up.y as f32;
    m[6] = up.z as f32;
    m[8] = (-forward.x) as f32;
    m[9] = (-forward.y) as f32;
    m[10] = (-forward.z) as f32;
    m[12] = translation.x as f32;
    m[13] = translation.y as f32;
    m[14] = translation.z as f32;
    m[15] = 1.0;
    if !m.iter().all(|v| v.is_finite()) {
        return Err("Nonfinite character model".into());
    }
    let det = (right.x * (up.y * (-forward.z) - up.z * (-forward.y)))
        - (right.y * (up.x * (-forward.z) - up.z * (-forward.x)))
        + (right.z * (up.x * (-forward.y) - up.y * (-forward.x)));
    if (det - 1.0).abs() > 1e-6 {
        return Err(format!("Character model determinant {det}, expected +1"));
    }
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::math::camera_basis;

    /// Independent reconstruction of shared Pro primary ray (ray_y_sign=-1).
    fn pro_pixel_ray(
        px: f64,
        py: f64,
        width: f64,
        height: f64,
        basis: &CameraBasis,
        fov_degrees: f64,
    ) -> Vec3 {
        let scale = (fov_degrees.to_radians() * 0.5).tan();
        let uv_x = (px + 0.5 - width * 0.5) / height;
        let uv_y = -((py + 0.5 - height * 0.5) / height);
        basis
            .forward
            .add(basis.right.scale(uv_x * scale))
            .add(basis.up.scale(uv_y * scale))
            .normalize()
    }

    fn mul_point(m: &[f32; 16], p: Vec3) -> [f64; 4] {
        let v = [p.x, p.y, p.z, 1.0];
        std::array::from_fn(|row| {
            (0..4)
                .map(|col| m[col * 4 + row] as f64 * v[col])
                .sum::<f64>()
        })
    }

    /// WebGPU viewport: NDC +Y → top of top-left framebuffer.
    fn clip_to_pixel(clip: [f64; 4], width: f64, height: f64) -> (f64, f64) {
        let ndc_x = clip[0] / clip[3];
        let ndc_y = clip[1] / clip[3];
        let px = (ndc_x + 1.0) * 0.5 * width - 0.5;
        let py = (1.0 - ndc_y) * 0.5 * height - 0.5;
        (px, py)
    }

    fn clone_basis(b: &CameraBasis) -> CameraBasis {
        CameraBasis {
            forward: b.forward,
            right: b.right,
            up: b.up,
        }
    }

    fn assert_ray_projects_to_pixel(
        basis: &CameraBasis,
        fov: f64,
        width: f64,
        height: f64,
        px: f64,
        py: f64,
    ) {
        let m = projection(clone_basis(basis), fov, width / height).unwrap();
        let rd = pro_pixel_ray(px, py, width, height, basis, fov);
        for dist in [1.0f64, 3.7, 42.0, 900.0] {
            let clip = mul_point(&m, rd.scale(dist));
            assert!(clip[3] > 0.0, "point behind clip plane");
            let (gx, gy) = clip_to_pixel(clip, width, height);
            assert!(
                (gx - px).abs() < 1e-4 && (gy - py).abs() < 1e-4,
                "pixel ({px},{py}) dist={dist}: got ({gx},{gy})"
            );
        }
    }

    #[test]
    fn center_and_asymmetric_pixels_match_pro_rays() {
        let basis = CameraBasis {
            forward: Vec3::new(0.0, 0.0, 1.0),
            right: Vec3::new(1.0, 0.0, 0.0),
            up: Vec3::new(0.0, 1.0, 0.0),
        };
        let (w, h, fov) = (640.0, 360.0, 60.0);
        assert_ray_projects_to_pixel(&basis, fov, w, h, (w - 1.0) * 0.5, (h - 1.0) * 0.5);
        assert_ray_projects_to_pixel(&basis, fov, w, h, 120.0, 40.0);
        assert_ray_projects_to_pixel(&basis, fov, w, h, 500.0, 300.0);
        // Pro half-extent ≠ conventional vertical-FOV perspective at same FOV.
        let scale = (fov.to_radians() * 0.5).tan();
        let conventional_x = 1.0 / (scale * (w / h));
        let pro_x = 2.0 / (scale * (w / h));
        assert!((pro_x - 2.0 * conventional_x).abs() < 1e-12);
    }

    #[test]
    fn rotated_bases_still_invert_pro_rays() {
        for (yaw, pitch, roll) in [(0.0, 0.0, 0.0), (35.0, -12.0, 8.0), (-80.0, 25.0, -15.0)] {
            let basis = camera_basis(yaw, pitch, roll);
            assert_ray_projects_to_pixel(&basis, 50.0, 1280.0, 720.0, 100.0, 200.0);
            assert_ray_projects_to_pixel(&basis, 50.0, 1280.0, 720.0, 900.0, 500.0);
        }
    }

    #[test]
    fn near_far_map_metric_depth() {
        let basis = CameraBasis {
            forward: Vec3::new(0.0, 0.0, 1.0),
            right: Vec3::new(1.0, 0.0, 0.0),
            up: Vec3::new(0.0, 1.0, 0.0),
        };
        let m = projection(basis, 60.0, 16.0 / 9.0).unwrap();
        for z in [NEAR, 1.0, 100.0, FAR] {
            let clip = mul_point(&m, Vec3::new(0.0, 0.0, z));
            let ndc_z = clip[2] / clip[3];
            let want = (FAR / (FAR - NEAR)) + (-NEAR * FAR / (FAR - NEAR)) / z;
            assert!((ndc_z - want).abs() < 2e-7, "z={z}: {ndc_z} vs {want}");
        }
        let near_clip = mul_point(&m, Vec3::new(0.0, 0.0, NEAR));
        let far_clip = mul_point(&m, Vec3::new(0.0, 0.0, FAR));
        assert!((near_clip[2] / near_clip[3]).abs() < 2e-7);
        assert!(((far_clip[2] / far_clip[3]) - 1.0).abs() < 2e-7);
    }

    #[test]
    fn projection_rejects_invalid_inputs() {
        let basis = || CameraBasis {
            forward: Vec3::new(0.0, 0.0, 1.0),
            right: Vec3::new(1.0, 0.0, 0.0),
            up: Vec3::new(0.0, 1.0, 0.0),
        };
        assert!(projection(basis(), 0.0, 1.0).is_err());
        assert!(projection(basis(), 180.0, 1.0).is_err());
        assert!(projection(basis(), f64::NAN, 1.0).is_err());
        assert!(projection(basis(), 60.0, 0.0).is_err());
        assert!(projection(basis(), 60.0, -1.0).is_err());
        let bad = CameraBasis {
            forward: Vec3::new(f64::INFINITY, 0.0, 1.0),
            right: Vec3::new(1.0, 0.0, 0.0),
            up: Vec3::new(0.0, 1.0, 0.0),
        };
        assert!(projection(bad, 60.0, 1.0).is_err());
    }

    #[test]
    fn model_basis_det_plus_one_and_minus_z_facing() {
        let feet = Vec3::new(1.0, 0.0, 2.0);
        let eye = Vec3::new(0.0, 1.7, 0.0);
        let up = Vec3::new(0.0, 1.0, 0.0);
        let forward = Vec3::new(0.0, 0.0, 1.0);
        let m = model(feet, eye, up, forward).unwrap();
        // +Z facing requires -X right: [+X,+Y,-Z] would mirror the model.
        assert!((m[0] + 1.0).abs() < 1e-6);
        assert!((m[5] - 1.0).abs() < 1e-6);
        assert!((m[10] + 1.0).abs() < 1e-6);
        assert!((m[12] - 1.0).abs() < 1e-6);
        assert!((m[13] + 1.7).abs() < 1e-6);
        assert!((m[14] - 2.0).abs() < 1e-6);
        let yawed = model(feet, eye, up, Vec3::new(1.0, 0.1, 1.0)).unwrap();
        let r = Vec3::new(yawed[0] as f64, yawed[1] as f64, yawed[2] as f64);
        let u = Vec3::new(yawed[4] as f64, yawed[5] as f64, yawed[6] as f64);
        let back = Vec3::new(yawed[8] as f64, yawed[9] as f64, yawed[10] as f64);
        let det = r.dot(u.cross(back));
        assert!((det - 1.0).abs() < 1e-6);
        assert!(model(feet, eye, up, up).is_err());
        assert!(model(feet, eye, Vec3::ZERO, forward).is_err());
        assert!(model(feet, eye, up, Vec3::new(f64::NAN, 0.0, 1.0)).is_err());
    }

    #[test]
    fn pack_actor_view_projection_none_matches_legacy() {
        let basis = CameraBasis {
            forward: Vec3::new(0.0, 0.0, 1.0),
            right: Vec3::new(1.0, 0.0, 0.0),
            up: Vec3::new(0.0, 1.0, 0.0),
        };
        let legacy = projection_with_far(clone_basis(&basis), 60.0, 16.0 / 9.0, FAR).unwrap();
        let packed = pack_actor_view_projection(None, basis, 60.0, 16.0 / 9.0, FAR).unwrap();
        for (a, b) in legacy.iter().zip(packed) {
            assert!((a - b).abs() < 1e-7, "{a} vs {b}");
        }
    }

    #[test]
    fn packed_camera_view_matches_presentation_rays_and_depth() {
        use crate::presentation::{EyeProjection, RigidPose};
        let projection = EyeProjection::from_angles(-0.85, 0.55, -0.65, 0.75).unwrap();
        let s = std::f64::consts::FRAC_1_SQRT_2;
        let anchor = RigidPose::new([4e9, -2e9, 7e9], [0.0, s, 0.0, s]).unwrap();
        let eye = RigidPose::new([0.03125, 1.625, -0.02], [s, 0.0, 0.0, s]).unwrap();
        let origin = [4e9 - 12.0, -2e9 + 8.0, 7e9 - 16.0];
        let camera = CameraView::from_local_eye(anchor, eye, origin, projection).unwrap();
        let far = 5000.0;
        let packed = pack_actor_view_projection(
            Some(&camera),
            camera_basis(0., 0., 0.),
            60.,
            1.,
            far,
        )
        .unwrap();
        let reference =
            column_major_f32(actor_packing_view(&camera).matrix(NEAR, Some(far)).unwrap());
        for (a, b) in packed.iter().zip(reference) {
            assert!((a - b as f32).abs() < 1e-5, "{a} vs {b}");
        }
        for uv in [[0.0, 0.0], [1.0, 1.0], [0.18, 0.82], [0.5, 0.5]] {
            let ray = camera.ray(uv).unwrap();
            for distance in [2.0, 17.0, 240.0] {
                let point = Vec3::new(ray[0] * distance, ray[1] * distance, ray[2] * distance);
                let clip = mul_point(&packed, point);
                assert!(clip[3] > 0.0, "landmark behind near plane");
                let ndc_x = clip[0] / clip[3];
                let ndc_y = clip[1] / clip[3];
                let ndc_z = clip[2] / clip[3];
                assert!((ndc_x - (2.0 * uv[0] - 1.0)).abs() < 2e-4);
                assert!((ndc_y - (1.0 - 2.0 * uv[1])).abs() < 2e-4);
                assert!(ndc_z > 0.0 && ndc_z <= 1.0, "clip depth must stay in wgpu [0,1]");
            }
        }
    }

    #[test]
    fn production_packet_stereo_landmarks_match_per_eye_offsets() {
        use crate::presentation::{EyeProjection, RigidPose};
        let projection = EyeProjection::from_angles(-0.9, 0.6, -0.7, 0.8).unwrap();
        let distance = 6_371_000.0;
        let anchor = RigidPose::new([distance; 3], [0.0, 0.0, 0.0, 1.0]).unwrap();
        let render_origin = [distance; 3];
        let far = DEFAULT_CHARACTER_FAR;
        for (x_offset, px) in [(-0.03125, 0.18), (0.03125, 0.82)] {
            let eye = RigidPose::new(
                [x_offset, 1.7, 0.01],
                [0.0, 0.0, 0.0, 1.0],
            )
            .unwrap();
            let camera =
                CameraView::from_local_eye(anchor, eye, render_origin, projection).unwrap();
            let packed = pack_actor_view_projection(
                Some(&camera),
                camera_basis(0., 0., 0.),
                60.,
                1.,
                far,
            )
            .unwrap();
            let uv = [px, 0.5];
            let ray = camera.ray(uv).unwrap();
            let landmark = Vec3::new(ray[0] * 7.0, ray[1] * 7.0, ray[2] * 7.0);
            let clip = mul_point(&packed, landmark);
            assert!(clip[3] > 0.0);
            let ndc_x = clip[0] / clip[3];
            let ndc_y = clip[1] / clip[3];
            assert!((ndc_x - (2.0 * uv[0] - 1.0)).abs() < 2e-4);
            assert!((ndc_y - (1.0 - 2.0 * uv[1])).abs() < 2e-4);
        }
    }

    #[test]
    fn f64_translation_invariant_at_earth_and_1e12() {
        let up = Vec3::new(0.0, 1.0, 0.0);
        let forward = Vec3::new(0.0, 0.0, 1.0);
        let local_feet = Vec3::new(3.0, 0.0, -5.0);
        // Binary-exact local offsets remain representable even at 1e12.
        let local_eye = Vec3::new(0.25, 1.625, 2.0);
        let local = model(local_feet, local_eye, up, forward).unwrap();
        for origin in [
            Vec3::new(6_371_000.0, 0.0, 0.0),
            Vec3::new(1e12, -2e12, 3e12),
        ] {
            let m = model(local_feet.add(origin), local_eye.add(origin), up, forward).unwrap();
            for i in 0..16 {
                assert!(
                    (m[i] - local[i]).abs() < 1e-5,
                    "index {i}: {} vs {} at {:?}",
                    m[i],
                    local[i],
                    origin
                );
            }
        }
    }
}
