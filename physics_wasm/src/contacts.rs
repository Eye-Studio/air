//! Double-precision OBB contacts matching engine/collisions.js.
//! Inputs share one local origin; never cast global planet positions to f32.

pub type V3 = [f64; 3];
pub struct BoxCollider {
    pub center: V3,
    pub axes: [V3; 3],
    pub half: V3,
    pub restitution: f64,
    pub friction: f64,
}

fn sub(a: V3, b: V3) -> V3 { std::array::from_fn(|i| a[i] - b[i]) }
fn dot(a: V3, b: V3) -> f64 { a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
fn length(a: V3) -> f64 { dot(a, a).sqrt() }
fn world_normal(b: &BoxCollider, n: V3) -> V3 {
    std::array::from_fn(|i| b.axes[0][i]*n[0] + b.axes[1][i]*n[1] + b.axes[2][i]*n[2])
}
fn velocity_contact(v: &mut V3, n: V3, bounce: f64, friction: f64, dt: f64) {
    let vn = dot(*v, n);
    if vn < 0.0 {
        for i in 0..3 { v[i] -= n[i] * vn * (1.0 + bounce.clamp(0.0, 1.0)); }
    }
    if dt > 0.0 && friction > 0.0 {
        let vn = dot(*v, n);
        let factor = (1.0 - friction*dt).max(0.0);
        for i in 0..3 { v[i] = (v[i] - n[i]*vn)*factor + n[i]*vn; }
    }
}

pub fn sweep(prev: V3, next: V3, radius: f64, b: &BoxCollider) -> Option<(f64, V3)> {
    let p = sub(prev, b.center);
    let delta = sub(next, prev);
    let lo: V3 = std::array::from_fn(|i| dot(p, b.axes[i]));
    let ld: V3 = std::array::from_fn(|i| dot(delta, b.axes[i]));
    let h: V3 = std::array::from_fn(|i| b.half[i] + radius);
    if (0..3).all(|i| lo[i].abs() <= h[i]) { return None; }
    let mut enter = 0.0;
    let mut exit: f64 = 1.0;
    let mut axis = None;
    let mut sign = 1.0;
    for i in 0..3 {
        if ld[i].abs() < 1e-8 {
            if lo[i].abs() > h[i] { return None; }
            continue;
        }
        let mut a = (-h[i]-lo[i])/ld[i];
        let mut z = (h[i]-lo[i])/ld[i];
        let mut s = -1.0;
        if a > z { std::mem::swap(&mut a, &mut z); s = 1.0; }
        if a > enter { enter = a; axis = Some(i); sign = s; }
        exit = exit.min(z);
        if enter > exit { return None; }
    }
    let axis = axis?;
    if !(0.0..=1.0).contains(&enter) { return None; }
    Some((enter, b.axes[axis].map(|v| v*sign)))
}

pub fn resolve_sphere_box(
    pos: &mut V3, prev: V3, vel: &mut V3, radius: f64,
    restitution: f64, b: &BoxCollider, dt: f64, object_bounce: f64,
) -> Option<V3> {
    let mut result = None;
    let travel = sub(*pos, prev);
    let bounce = object_bounce * b.restitution * restitution;
    if length(travel) > 0.03_f64.max(radius*0.25) {
        if let Some((t, n)) = sweep(prev, *pos, radius, b) {
            let safe_t = (t - 0.001).max(0.0);
            for i in 0..3 { pos[i] = prev[i] + travel[i]*safe_t + n[i]*0.0015; }
            velocity_contact(vel, n, bounce, b.friction*2.5, dt);
            result = Some(n);
        }
    }
    let p = sub(*pos, b.center);
    let local: V3 = std::array::from_fn(|i| dot(p, b.axes[i]));
    let mut n = [0.0; 3];
    let penetration;
    if (0..3).all(|i| local[i].abs() <= b.half[i]) {
        let gaps: V3 = std::array::from_fn(|i| b.half[i] - local[i].abs());
        let axis = if gaps[0] <= gaps[1] && gaps[0] <= gaps[2] { 0 }
            else if gaps[1] <= gaps[2] { 1 } else { 2 };
        n[axis] = if local[axis] >= 0.0 { 1.0 } else { -1.0 };
        penetration = radius + gaps[axis];
    } else {
        n = std::array::from_fn(|i| local[i] - local[i].clamp(-b.half[i], b.half[i]));
        let distance = length(n);
        if distance <= 1e-8 || distance >= radius { return result; }
        n = n.map(|v| v/distance);
        penetration = radius - distance;
    }
    let normal = world_normal(b, n);
    for i in 0..3 { pos[i] += normal[i]*penetration; }
    velocity_contact(vel, normal, bounce, b.friction*3.0, dt);
    Some(normal)
}
