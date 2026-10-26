//! f64 body-relative flight <-> bounded local Jolt contact adapter.
use super::rocket_contacts::RocketContactWorld;

type Vector = [f64; 3];
/// Exact-source deduplication before local f32 conversion; never truncate a mesh.
pub fn source_contact_cloud(positions: &[f64], pivot: Vector) -> Result<Vec<[f32; 3]>, String> {
    if positions.is_empty() || positions.len() % 3 != 0 || !finite(pivot) {
        return Err("invalid Rocket contact source positions/pivot".into());
    }
    let mut seen = std::collections::HashSet::new();
    let mut cloud = Vec::new();
    for point in positions.chunks_exact(3) {
        let local: Vector = std::array::from_fn(|i| point[i] - pivot[i]);
        if local.iter().any(|v| !v.is_finite() || v.abs() > 4096.) {
            return Err("Rocket contact source outside finite local volume".into());
        }
        if seen.insert(local.map(|v| if v == 0. { 0 } else { v.to_bits() })) {
            cloud.push(local.map(|v| v as f32));
            if cloud.len() > 8192 {
                return Err("Rocket contact source point budget".into());
            }
        }
    }
    if cloud.len() < 4 {
        return Err("Rocket contact needs four distinct source points".into());
    }
    Ok(cloud)
}
fn dot(a: Vector, b: Vector) -> f64 {
    a.into_iter().zip(b).map(|(x, y)| x * y).sum()
}
fn cross(a: Vector, b: Vector) -> Vector {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn finite(a: Vector) -> bool {
    a.into_iter().all(f64::is_finite)
}
fn basis(axes: [Vector; 3]) -> bool {
    axes.into_iter()
        .all(|a| finite(a) && (dot(a, a) - 1.).abs() < 1e-8)
        && dot(axes[0], axes[1]).abs() < 1e-8
        && dot(axes[1], axes[2]).abs() < 1e-8
        && dot(axes[0], axes[2]).abs() < 1e-8
        && dot(cross(axes[0], axes[1]), axes[2]) > 1. - 1e-8
}
fn quaternion([a, b, c]: [Vector; 3]) -> [f32; 4] {
    let trace = a[0] + b[1] + c[2];
    let q = if trace > 0. {
        let s = 2. * (1. + trace).sqrt();
        [
            (b[2] - c[1]) / s,
            (c[0] - a[2]) / s,
            (a[1] - b[0]) / s,
            s / 4.,
        ]
    } else if a[0] > b[1] && a[0] > c[2] {
        let s = 2. * (1. + a[0] - b[1] - c[2]).sqrt();
        [
            s / 4.,
            (b[0] + a[1]) / s,
            (c[0] + a[2]) / s,
            (b[2] - c[1]) / s,
        ]
    } else if b[1] > c[2] {
        let s = 2. * (1. + b[1] - a[0] - c[2]).sqrt();
        [
            (b[0] + a[1]) / s,
            s / 4.,
            (c[1] + b[2]) / s,
            (c[0] - a[2]) / s,
        ]
    } else {
        let s = 2. * (1. + c[2] - a[0] - b[1]).sqrt();
        [
            (c[0] + a[2]) / s,
            (c[1] + b[2]) / s,
            s / 4.,
            (a[1] - b[0]) / s,
        ]
    };
    let n = q.into_iter().map(|v| v * v).sum::<f64>().sqrt();
    q.map(|v| (v / n) as f32)
}

pub struct RocketPadContacts {
    solver: RocketContactWorld,
    origin: Vector,
    axes: [Vector; 3],
    half_extent: f64,
    reach: f64,
}
#[derive(Debug)]
pub struct ContactCorrection {
    pub displacement: Vector,
    pub delta_velocity: Vector,
}
impl RocketPadContacts {
    pub fn new(
        parts: &[Vec<[f32; 3]>],
        mass: f64,
        half_extent: f64,
        origin: Vector,
        right: Vector,
        up: Vector,
    ) -> Result<Self, String> {
        let axes = [right, up, cross(right, up)];
        if !finite(origin) || !basis(axes) || !mass.is_finite() || !half_extent.is_finite() {
            return Err("invalid Rocket pad frame".into());
        }
        let solver = RocketContactWorld::new(parts, mass as f32, half_extent as f32)?;
        let reach = parts
            .iter()
            .flatten()
            .map(|p| p.iter().map(|v| (*v as f64).powi(2)).sum::<f64>().sqrt())
            .fold(0., f64::max);
        Ok(Self {
            solver,
            origin,
            axes,
            half_extent,
            reach,
        })
    }
    fn local(&self, v: Vector) -> Vector {
        self.axes.map(|axis| dot(v, axis))
    }
    fn world(&self, v: Vector) -> Vector {
        std::array::from_fn(|i| (0..3).map(|j| self.axes[j][i] * v[j]).sum())
    }
    /// Model columns are right, thrust/forward, -body-up (same authored Y-up mesh).
    /// No detached stage may silently reuse this body's collision geometry.
    pub fn resolve(
        &mut self,
        id: &str,
        dt: f64,
        before: &[f64],
        predicted: &[f64],
        columns: [Vector; 3],
    ) -> Result<Option<ContactCorrection>, String> {
        let snapshot_valid = |s: &[f64]| {
            s.len() == 20
                && s[0] == 1.
                && s.iter()
                    .enumerate()
                    .all(|(i, v)| v.is_finite() || (i == 17 && *v == f64::INFINITY))
        };
        if id != "vehicle"
            || !dt.is_finite()
            || !(0. < dt && dt <= 1. / 30.)
            || dt as f32 == 0.
            || !snapshot_valid(before)
            || !snapshot_valid(predicted)
            || !basis(columns)
            || predicted[10] <= 0.
            || predicted[10] >= 1e12
        {
            return Err("invalid Rocket pad resolve command".into());
        }
        let p0 = self.local(std::array::from_fn(|i| before[1 + i] - self.origin[i]));
        let p1 = self.local(std::array::from_fn(|i| predicted[1 + i] - self.origin[i]));
        if p0[1].min(p1[1]) > self.reach + 0.1
            || [0, 2].into_iter().any(|i| {
                p0[i].min(p1[i]) > self.half_extent + self.reach
                    || p0[i].max(p1[i]) < -self.half_extent - self.reach
            })
        {
            return Ok(None);
        }
        let sweep: Vector = std::array::from_fn(|i| (p1[i] - p0[i]) / dt);
        let solved = self.solver.step(
            dt as f32,
            p0,
            quaternion(columns.map(|v| self.local(v))),
            sweep.map(|v| v as f32),
            predicted[10] as f32,
        )?;
        if !solved.touching {
            return Ok(None);
        }
        Ok(Some(ContactCorrection {
            displacement: self.world(std::array::from_fn(|i| solved.position[i] - p1[i])),
            delta_velocity: self.world(std::array::from_fn(|i| {
                solved.velocity[i] as f64 - sweep[i]
            })),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rocket_pad_source_and_frame_admission() {
        let source = [0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0., 1., -0., 0., 0.];
        let cloud = source_contact_cloud(&source, [0.; 3]).unwrap();
        assert_eq!(cloud.len(), 4);
        assert!(source_contact_cloud(&source[..11], [0.; 3]).is_err());
        assert!(source_contact_cloud(&[0.; 12], [0.; 3]).is_err());
        assert!(source_contact_cloud(&source, [f64::NAN, 0., 0.]).is_err());
        assert!(source_contact_cloud(&source, [5000., 0., 0.]).is_err());
        let right = [0., 0., 1.];
        let up = [1., 0., 0.];
        let origin = [1e12, -1e12, 1e12];
        let mut pad =
            RocketPadContacts::new(&[cloud.clone()], 100., 512., origin, right, up).unwrap();
        let mut before = vec![0.; 20];
        before[0] = 1.;
        before[10] = 100.;
        before[1..4].copy_from_slice(&origin);
        let columns = [right, up, cross(right, up)];
        let mut predicted = before.clone();
        predicted[1] -= 0.01;
        let correction = pad
            .resolve("vehicle", 1. / 120., &before, &predicted, columns)
            .unwrap()
            .unwrap();
        assert!(correction.displacement[0] > 0.009 && correction.displacement[0] < 0.011);
        assert!(correction.displacement[1].abs() < 1e-5 && correction.displacement[2].abs() < 1e-5);
        let before_bits: Vec<_> = before.iter().map(|v| v.to_bits()).collect();
        assert!(pad
            .resolve("vehicle", 0., &before, &predicted, columns)
            .is_err());
        assert!(pad
            .resolve("vehicle", 1. / 120., &before[..19], &predicted, columns)
            .is_err());
        assert!(pad
            .resolve("vehicle", 1. / 120., &before, &predicted, [[0.; 3]; 3])
            .is_err());
        assert_eq!(
            before_bits,
            before.iter().map(|v| v.to_bits()).collect::<Vec<_>>()
        );
        assert!(RocketPadContacts::new(&[cloud], 100., 512., origin, right, right).is_err());
        // All matrix-to-quaternion diagonal branches remain normalized.
        for axes in [
            [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
            [[1., 0., 0.], [0., -1., 0.], [0., 0., -1.]],
            [[-1., 0., 0.], [0., 1., 0.], [0., 0., -1.]],
            [[-1., 0., 0.], [0., -1., 0.], [0., 0., 1.]],
        ] {
            assert!(basis(axes));
            assert!((quaternion(axes).iter().map(|v| v * v).sum::<f32>() - 1.).abs() < 1e-6);
        }
    }
}
