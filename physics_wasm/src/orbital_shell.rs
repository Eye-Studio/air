//! Shared orbital hollow-torus shell mesh (f64 positions).
//! Port of `engine/physics/ring-shell.js::tessellateRingShellMesh`.
//! Standalone: `rustc --test --edition2021 physics_wasm/src/orbital_shell.rs`

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// Maximum chord error budget (meters), matching JS `MAX_CHORD_ERROR`.
pub const MAX_CHORD_ERROR: f64 = 0.002;
/// Outer wall thickness beyond inner tube radius (meters).
pub const WALL_THICKNESS: f64 = 0.25;

const MAX_CELLS: i64 = 4096;
const MAX_VERTICES: usize = 263_169;
const MAX_INDICES: usize = 1_572_864;

/// Tube circumference segment count for the chord-error budget.
pub fn tube_segments(radius: f64) -> usize {
    segments_for_radius(radius, MAX_CHORD_ERROR)
}

/// Major-arc cell length (meters) for the chord-error budget.
pub fn arc_cell_length(radius: f64) -> f64 {
    let r = radius.max(1.0);
    let bound = (8.0 * r * MAX_CHORD_ERROR).sqrt();
    r.min(1.0_f64.max(bound))
}

/// Indexed triangle shell: positions as xyz triples (f64), indices as u32.
pub struct Mesh {
    pub positions: Vec<f64>,
    pub indices: Vec<u32>,
}

/// Build a welded closed triangle shell for inclusive major-arc cells `[i0, i1]`.
///
/// `center_minus_anchor` is `(ring.center − anchor)` in double precision so
/// absolute world coordinates never enter the mesh.
pub fn build(
    major_radius: f64,
    tube_radius: f64,
    center_minus_anchor: [f64; 3],
    i0: i64,
    i1: i64,
) -> Result<Mesh, String> {
    validate_inputs(major_radius, tube_radius, center_minus_anchor, i0, i1)?;

    let tube_n = tube_segments(tube_radius);
    let cell = arc_cell_length(major_radius);
    let d_theta = cell / major_radius.max(1.0);
    let d_phi = std::f64::consts::PI * 2.0 / (tube_n as f64);
    let r_in = tube_radius;
    let r_out = tube_radius + WALL_THICKNESS;

    let n_theta = checked_n_theta(i0, i1)?;
    let ring_count = n_theta
        .checked_mul(tube_n)
        .ok_or_else(|| "ring_count overflow".to_string())?;
    let vert_count = ring_count
        .checked_mul(2)
        .ok_or_else(|| "vertex count overflow".to_string())?;
    if vert_count > MAX_VERTICES {
        return Err(format!("vertex count {vert_count} exceeds bound {MAX_VERTICES}"));
    }
    let pos_floats = vert_count
        .checked_mul(3)
        .ok_or_else(|| "position float count overflow".to_string())?;

    let cells_theta = n_theta - 1;
    // 2 layers × cells_theta × tube_n × 2 tris + 2 caps × tube_n × 2 tris
    let tri_count = cells_theta
        .checked_mul(tube_n)
        .and_then(|v| v.checked_mul(4))
        .and_then(|v| v.checked_add(tube_n.checked_mul(4).unwrap_or(usize::MAX)))
        .ok_or_else(|| "triangle count overflow".to_string())?;
    let index_count = tri_count
        .checked_mul(3)
        .ok_or_else(|| "index count overflow".to_string())?;
    if index_count > MAX_INDICES {
        return Err(format!("index count {index_count} exceeds bound {MAX_INDICES}"));
    }

    let mut positions = Vec::with_capacity(pos_floats);
    for layer in 0..2 {
        let radius = if layer == 0 { r_in } else { r_out };
        for t in 0..n_theta {
            let angle = ((i0 + t as i64) as f64) * d_theta;
            for k in 0..tube_n {
                let p = shell_point_local(
                    major_radius,
                    center_minus_anchor,
                    angle,
                    (k as f64) * d_phi,
                    radius,
                );
                if !p.iter().all(|v| v.is_finite()) {
                    return Err("derived mesh coordinate is nonfinite".into());
                }
                positions.push(p[0]);
                positions.push(p[1]);
                positions.push(p[2]);
            }
        }
    }

    let vid = |layer: usize, t: usize, k: usize| -> Result<u32, String> {
        let kk = ((k % tube_n) + tube_n) % tube_n;
        let idx = layer
            .checked_mul(ring_count)
            .and_then(|v| v.checked_add(t.checked_mul(tube_n)?))
            .and_then(|v| v.checked_add(kk))
            .ok_or_else(|| "vertex index overflow".to_string())?;
        u32::try_from(idx).map_err(|_| format!("vertex index {idx} exceeds u32"))
    };

    let mut indices = Vec::with_capacity(index_count);
    // Inner: θ then φ → cross(dΘ,dΦ) inward. Outer reversed → outward.
    for t in 0..cells_theta {
        for k in 0..tube_n {
            let k1 = k + 1;
            let a = vid(0, t, k)?;
            let b = vid(0, t + 1, k)?;
            let c = vid(0, t + 1, k1)?;
            let d = vid(0, t, k1)?;
            indices.push(a);
            indices.push(b);
            indices.push(c);
            indices.push(a);
            indices.push(c);
            indices.push(d);

            let ao = vid(1, t, k)?;
            let bo = vid(1, t + 1, k)?;
            let co = vid(1, t + 1, k1)?;
            let dout = vid(1, t, k1)?;
            indices.push(ao);
            indices.push(co);
            indices.push(bo);
            indices.push(ao);
            indices.push(dout);
            indices.push(co);
        }
    }
    // Start/end caps only (cross(∂r,∂φ)=+tangent): start −tangent, end +tangent.
    for k in 0..tube_n {
        let k1 = k + 1;
        let i_s0 = vid(0, 0, k)?;
        let o_s0 = vid(1, 0, k)?;
        let o_s1 = vid(1, 0, k1)?;
        let i_s1 = vid(0, 0, k1)?;
        indices.push(i_s0);
        indices.push(o_s1);
        indices.push(o_s0);
        indices.push(i_s0);
        indices.push(i_s1);
        indices.push(o_s1);

        let te = n_theta - 1;
        let ie0 = vid(0, te, k)?;
        let oe0 = vid(1, te, k)?;
        let oe1 = vid(1, te, k1)?;
        let ie1 = vid(0, te, k1)?;
        indices.push(ie0);
        indices.push(oe0);
        indices.push(oe1);
        indices.push(ie0);
        indices.push(oe1);
        indices.push(ie1);
    }

    debug_assert_eq!(positions.len(), pos_floats);
    debug_assert_eq!(indices.len(), index_count);
    Ok(Mesh { positions, indices })
}

fn segments_for_radius(radius: f64, max_err: f64) -> usize {
    let r = radius.max(1e-6);
    let err = max_err.max(1e-6).min(r * 0.5);
    let half = 2.0 * (err / (2.0 * r)).sqrt().asin();
    let n = (std::f64::consts::PI / half.max(1e-9)).ceil() as usize;
    n.max(16)
}

fn shell_point_local(
    major_radius: f64,
    center_minus_anchor: [f64; 3],
    angle: f64,
    phi: f64,
    radius: f64,
) -> [f64; 3] {
    let dir_x = angle.cos();
    let dir_z = angle.sin();
    let cl_x = center_minus_anchor[0] + dir_x * major_radius;
    let cl_y = center_minus_anchor[1];
    let cl_z = center_minus_anchor[2] + dir_z * major_radius;
    let cos_phi = phi.cos();
    let sin_phi = phi.sin();
    [
        cl_x + dir_x * (radius * cos_phi),
        cl_y + radius * sin_phi,
        cl_z + dir_z * (radius * cos_phi),
    ]
}

fn validate_inputs(
    major_radius: f64,
    tube_radius: f64,
    center_minus_anchor: [f64; 3],
    i0: i64,
    i1: i64,
) -> Result<(), String> {
    if !major_radius.is_finite() || !(major_radius > 0.0) {
        return Err(format!("major_radius must be finite and positive, got {major_radius}"));
    }
    if !tube_radius.is_finite() || !(tube_radius > 0.0) {
        return Err(format!("tube_radius must be finite and positive, got {tube_radius}"));
    }
    for (axis, v) in center_minus_anchor.iter().enumerate() {
        if !v.is_finite() {
            return Err(format!("center_minus_anchor[{axis}] must be finite, got {v}"));
        }
    }
    if i1 < i0 {
        return Err(format!("range must be ordered inclusive (i0={i0}, i1={i1})"));
    }
    // Endpoint i1+1 must exist, and cell numbers must survive conversion to f64.
    if i1 == i64::MAX || i0.unsigned_abs() > (1u64 << 52) || i1.unsigned_abs() > (1u64 << 52) {
        return Err("cell endpoint exceeds the exact coordinate domain".into());
    }
    let cells = i1
        .checked_sub(i0)
        .and_then(|d| d.checked_add(1))
        .ok_or_else(|| "cell count overflow".to_string())?;
    if cells > MAX_CELLS {
        return Err(format!(
            "inclusive range spans {cells} cells; max is {MAX_CELLS}"
        ));
    }
    if !(WALL_THICKNESS.is_finite() && WALL_THICKNESS > 0.0) {
        return Err("WALL_THICKNESS must be finite and positive".to_string());
    }
    Ok(())
}

fn checked_n_theta(i0: i64, i1: i64) -> Result<usize, String> {
    // nTheta = i1 - i0 + 2
    let n = i1
        .checked_sub(i0)
        .and_then(|d| d.checked_add(2))
        .ok_or_else(|| "n_theta overflow".to_string())?;
    if n <= 0 {
        return Err(format!("n_theta must be positive, got {n}"));
    }
    usize::try_from(n).map_err(|_| format!("n_theta {n} exceeds usize"))
}

/// WASM binding wrapper: stores a built [`Mesh`] and clones buffers for JS.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub struct OrbitalShellMesh {
    mesh: Mesh,
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
impl OrbitalShellMesh {
    #[wasm_bindgen(constructor)]
    pub fn new(
        major: f64,
        tube: f64,
        offset_x: f64,
        offset_y: f64,
        offset_z: f64,
        i0: i32,
        i1: i32,
    ) -> Result<OrbitalShellMesh, String> {
        let mesh = build(major, tube, [offset_x, offset_y, offset_z], i0 as i64, i1 as i64)?;
        Ok(OrbitalShellMesh { mesh })
    }

    pub fn positions(&self) -> Vec<f64> {
        self.mesh.positions.clone()
    }

    pub fn indices(&self) -> Vec<u32> {
        self.mesh.indices.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn pos_at(positions: &[f64], i: usize) -> [f64; 3] {
        let o = i * 3;
        [positions[o], positions[o + 1], positions[o + 2]]
    }

    fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
        [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    }

    fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
        [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ]
    }

    fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
        a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    }

    fn len(a: [f64; 3]) -> f64 {
        dot(a, a).sqrt()
    }

    fn face_normal(positions: &[f64], ia: u32, ib: u32, ic: u32) -> [f64; 3] {
        let a = pos_at(positions, ia as usize);
        let b = pos_at(positions, ib as usize);
        let c = pos_at(positions, ic as usize);
        cross(sub(b, a), sub(c, a))
    }

    fn assert_manifold(indices: &[u32]) {
        let mut directed: HashMap<(u32, u32), (u32, u32)> = HashMap::new();
        assert_eq!(indices.len() % 3, 0);
        for tri in indices.chunks_exact(3) {
            for e in 0..3 {
                let a = tri[e];
                let b = tri[(e + 1) % 3];
                let key = if a < b { (a, b) } else { (b, a) };
                let slot = directed.entry(key).or_insert((0, 0));
                if a < b {
                    slot.0 += 1;
                } else {
                    slot.1 += 1;
                }
            }
        }
        for (key, (fwd, rev)) in &directed {
            assert_eq!(*fwd, 1, "edge {:?} fwd count", key);
            assert_eq!(*rev, 1, "edge {:?} rev count", key);
        }
    }

    fn assert_finite_bounds(mesh: &Mesh) {
        let v_count = mesh.positions.len() / 3;
        assert_eq!(mesh.positions.len() % 3, 0);
        for v in &mesh.positions {
            assert!(v.is_finite(), "non-finite position {v}");
        }
        for &ix in &mesh.indices {
            assert!((ix as usize) < v_count, "index {ix} out of bounds");
        }
    }

    fn validate_mesh(
        major: f64,
        tube: f64,
        offset: [f64; 3],
        i0: i64,
        i1: i64,
        max_local: Option<f64>,
    ) -> Mesh {
        let mesh = build(major, tube, offset, i0, i1).expect("build");
        assert_finite_bounds(&mesh);
        assert_manifold(&mesh.indices);

        let tube_n = tube_segments(tube);
        let n_theta = (i1 - i0 + 2) as usize;
        let v_count = mesh.positions.len() / 3;
        assert_eq!(v_count, 2 * n_theta * tube_n);

        let cell = arc_cell_length(major);
        let d_theta = cell / major.max(1.0);
        let ring_count = n_theta * tube_n;
        let vid = |layer: usize, t: usize, k: usize| -> u32 {
            (layer * ring_count + t * tube_n + (k % tube_n)) as u32
        };

        let t_mid = (n_theta - 1) / 2;
        let a = vid(0, t_mid, 0);
        let b = vid(0, t_mid + 1, 0);
        let c = vid(0, t_mid + 1, 1);
        let n_in = face_normal(&mesh.positions, a, b, c);
        let mid_in = {
            let pa = pos_at(&mesh.positions, a as usize);
            let pb = pos_at(&mesh.positions, b as usize);
            let pc = pos_at(&mesh.positions, c as usize);
            [
                (pa[0] + pb[0] + pc[0]) / 3.0,
                (pa[1] + pb[1] + pc[1]) / 3.0,
                (pa[2] + pb[2] + pc[2]) / 3.0,
            ]
        };
        let ang = (i0 as f64 + t_mid as f64 + 0.5) * d_theta;
        let cl = [
            offset[0] + ang.cos() * major,
            offset[1],
            offset[2] + ang.sin() * major,
        ];
        assert!(dot(n_in, sub(cl, mid_in)) > 0.0, "inner normal into cavity");

        let ao = vid(1, t_mid, 0);
        let bo = vid(1, t_mid + 1, 0);
        let co = vid(1, t_mid + 1, 1);
        let n_out = face_normal(&mesh.positions, ao, co, bo);
        let mid_out = {
            let pa = pos_at(&mesh.positions, ao as usize);
            let pb = pos_at(&mesh.positions, bo as usize);
            let pc = pos_at(&mesh.positions, co as usize);
            [
                (pa[0] + pb[0] + pc[0]) / 3.0,
                (pa[1] + pb[1] + pc[1]) / 3.0,
                (pa[2] + pb[2] + pc[2]) / 3.0,
            ]
        };
        assert!(dot(n_out, sub(mid_out, cl)) > 0.0, "outer normal outward");

        let tangent = [-(i0 as f64 * d_theta).sin(), 0.0, (i0 as f64 * d_theta).cos()];
        let n_start = face_normal(
            &mesh.positions,
            vid(0, 0, 0),
            vid(1, 0, 1),
            vid(1, 0, 0),
        );
        assert!(dot(n_start, tangent) < 0.0, "start cap −tangent");

        let te = n_theta - 1;
        let ang_end = (i0 as f64 + te as f64) * d_theta;
        let tangent_end = [-ang_end.sin(), 0.0, ang_end.cos()];
        let n_end = face_normal(
            &mesh.positions,
            vid(0, te, 0),
            vid(1, te, 0),
            vid(1, te, 1),
        );
        assert!(dot(n_end, tangent_end) > 0.0, "end cap +tangent");

        let cells_theta = n_theta - 1;
        let expected_tris = 2 * cells_theta * tube_n * 2 + 2 * tube_n * 2;
        assert_eq!(mesh.indices.len() / 3, expected_tris);

        if let Some(max_l) = max_local {
            for i in 0..v_count {
                let p = pos_at(&mesh.positions, i);
                assert!(len(p) < max_l, "local |p|={} exceeds {}", len(p), max_l);
            }
        }
        mesh
    }

    #[test]
    fn constants_match_js() {
        assert_eq!(MAX_CHORD_ERROR, 0.002);
        assert_eq!(WALL_THICKNESS, 0.25);
    }

    fn patch_range_for_angle(major: f64, angle: f64) -> (i64, i64) {
        let cell = arc_cell_length(major);
        const PATCH_HALF_ARC_M: f64 = 8.0;
        const PATCH_MAX_SPAN_M: f64 = 64.0;
        let half = if cell + 1e-9 >= PATCH_MAX_SPAN_M {
            PATCH_HALF_ARC_M
        } else {
            PATCH_HALF_ARC_M.max(0.5 * cell)
        };
        let s = angle * major;
        let i0 = ((s - half) / cell).floor() as i64;
        let i1 = i0.max(((s + half) / cell).ceil() as i64 - 1);
        (i0, i1)
    }

    #[test]
    fn manifold_winding_modest_radii() {
        let major = 80.0;
        let tube = 4.0;
        let (i0, i1) = patch_range_for_angle(major, 0.1);
        validate_mesh(major, tube, [0.0, 0.0, 0.0], i0, i1, None);
    }

    #[test]
    fn production_125m_tube_6571000_major() {
        let major = 6_571_000.0;
        let tube = 125.0;
        let (i0, i1) = patch_range_for_angle(major, 0.0);
        // center (0,-6371000,0), anchor (major,-6371000,0) → offset (-major,0,0)
        let offset = [-major, 0.0, 0.0];
        validate_mesh(major, tube, offset, i0, i1, Some(2000.0));
    }

    #[test]
    fn translated_offsets_stay_local() {
        let c = 1.5e11;
        let major = 200.0;
        let tube = 10.0;
        let angle = 0.25;
        let (i0, i1) = patch_range_for_angle(major, angle);
        // near-shell anchor at centerline; center_minus_anchor = center - cl
        let cl = [c + angle.cos() * major, c, c + angle.sin() * major];
        let offset = [c - cl[0], c - cl[1], c - cl[2]];
        let mesh = validate_mesh(
            major,
            tube,
            offset,
            i0,
            i1,
            Some(major + tube + 50.0),
        );
        for chunk in mesh.positions.chunks_exact(3) {
            assert!(chunk[0].abs() < 1e6);
            assert!(chunk[1].abs() < 1e6);
            assert!(chunk[2].abs() < 1e6);
        }
    }

    #[test]
    fn single_cell_manifold() {
        validate_mesh(50.0, 3.0, [0.0, 0.0, 0.0], 0, 0, None);
    }

    #[test]
    fn invalid_dimensions_rejected() {
        assert!(build(0.0, 10.0, [0.0; 3], 0, 0).is_err());
        assert!(build(-1.0, 10.0, [0.0; 3], 0, 0).is_err());
        assert!(build(100.0, 0.0, [0.0; 3], 0, 0).is_err());
        assert!(build(100.0, -2.0, [0.0; 3], 0, 0).is_err());
        assert!(build(f64::NAN, 10.0, [0.0; 3], 0, 0).is_err());
        assert!(build(100.0, f64::INFINITY, [0.0; 3], 0, 0).is_err());
        assert!(build(100.0, 10.0, [f64::NAN, 0.0, 0.0], 0, 0).is_err());
        assert!(build(100.0, 10.0, [0.0, f64::INFINITY, 0.0], 0, 0).is_err());
        assert!(build(f64::MAX, 10.0, [f64::MAX, 0.0, 0.0], 0, 0).is_err(), "finite inputs must not publish nonfinite coordinates");
    }

    #[test]
    fn unordered_and_oversized_range_rejected() {
        assert!(build(100.0, 10.0, [0.0; 3], 5, 4).is_err());
        assert!(build(100.0, 10.0, [0.0; 3], 0, MAX_CELLS).is_err());
        assert!(build(100.0, 10.0, [0.0; 3], 0, 7).is_ok());
        assert!(build(100.0, 10.0, [0.0; 3], 0, 15).is_ok(), "small-radius patches may span more than eight cells");
        assert!(build(100.0, 10.0, [0.0; 3], i64::MAX, i64::MAX).is_err());
        assert!(build(100.0, 10.0, [0.0; 3], i64::MIN, i64::MIN).is_err());
        assert!(build(100.0, 1e300, [0.0; 3], 0, 0).is_err(), "reject excessive vertex allocation before allocating");
    }

    #[test]
    fn tube_segments_and_arc_cell_positive() {
        let n = tube_segments(125.0);
        assert!(n >= 16);
        let cell = arc_cell_length(6_571_000.0);
        assert!(cell.is_finite() && cell >= 1.0);
        assert!(cell <= 6_571_000.0);
    }
}
