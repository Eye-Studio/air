//! WASM physics: gravity, integration, ground collision, sphere-sphere collision.
//! Shared buffer layout: 32 spheres × 10 floats (px,py,pz,vx,vy,vz,r,mass,restitution,friction),
//! then 6 floats: impact, player_involved, cx, cy, cz, _pad.

pub mod contacts;
pub mod orbital_shell;
pub mod launch_vehicle;
pub mod launch_vehicle_api;
pub mod rocket_controls;
pub mod rocket_controls_api;
pub mod rocket_plume;
pub mod rocket_plume_api;
pub mod rocket_exhaust;

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

const MAX_SPHERES: usize = 32;
const FLOATS_PER_SPHERE: usize = 10;
const SPHERE_FLOATS: usize = MAX_SPHERES * FLOATS_PER_SPHERE;
const COLLISION_FLOATS: usize = 6;
pub const BUF_LEN: usize = SPHERE_FLOATS + COLLISION_FLOATS;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn independent_buffers_and_ground_contact() {
        let mut a = [0.0; BUF_LEN];
        a[1] = 2.0; a[6] = 0.36; a[7] = 1.0; a[9] = 0.85;
        let untouched = a;
        let b = a;
        for _ in 0..240 {
            physics_step_buffer(&mut a, 1.0/120.0, 9.81, 0.0, 0.6, 0.8,
                0.0, 0.0, false, 0.0, 0.0, 0);
        }
        assert_eq!(b, untouched, "stepping a world must not mutate another world");
        assert!((a[1] - 0.36).abs() < 1e-6);
        assert_eq!(a[4], 0.0);
    }

    #[test]
    fn shared_buffer_address_is_stable_and_reentrant_borrow_is_rejected() {
        let first = with_physics_buffer(|buffer| {
            buffer[0] = 7.0;
            assert_eq!(with_physics_buffer(|_| ()), Err("Physics buffer is already in use"));
            buffer.as_mut_ptr()
        }).unwrap();
        let second = with_physics_buffer(|buffer| {
            assert_eq!(buffer[0], 7.0);
            buffer.as_mut_ptr()
        }).unwrap();
        assert_eq!(first, second);
    }

    #[test]
    fn sphere_contact_preserves_mass_weighted_center() {
        let mut b = [0.0; BUF_LEN];
        b[6] = 1.0; b[7] = 1.0;
        b[10] = 1.5; b[16] = 1.0; b[17] = 3.0;
        let center = (b[0] + 3.0*b[10])/4.0;
        collide_spheres(&mut b, 31, 0.8);
        assert!((b[10]-b[0]-2.0).abs() < 1e-6);
        assert!(((b[0]+3.0*b[10])/4.0-center).abs() < 1e-6);
    }
}

#[repr(C)]
#[cfg(any(target_arch = "wasm32", test))]
struct Buf {
    data: [f32; BUF_LEN],
}

#[cfg(any(target_arch = "wasm32", test))]
thread_local! {
    // JS accesses this stable address only between synchronous exported steps.
    static BUF: std::cell::RefCell<Buf> = const {
        std::cell::RefCell::new(Buf { data: [0f32; BUF_LEN] })
    };
}

#[cfg(any(target_arch = "wasm32", test))]
fn with_physics_buffer<R>(step: impl FnOnce(&mut [f32; BUF_LEN]) -> R) -> Result<R, &'static str> {
    BUF.with(|buffer| {
        let mut buffer = buffer.try_borrow_mut().map_err(|_| "Physics buffer is already in use")?;
        Ok(step(&mut buffer.data))
    })
}

#[inline(always)]
fn sphere_idx(i: usize, field: usize) -> usize {
    i * FLOATS_PER_SPHERE + field
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub fn get_physics_buffer_ptr() -> Result<u32, JsValue> {
    with_physics_buffer(|buffer| buffer.as_mut_ptr() as u32).map_err(JsValue::from_str)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn physics_buffer_len() -> u32 {
    BUF_LEN as u32
}

/// Returns the Wasm instance's WebAssembly.Memory so JS can create a view at get_physics_buffer_ptr().
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub fn get_physics_memory() -> JsValue {
    wasm_bindgen::memory()
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub fn physics_step_planet_local(
    dt: f32,
    g: f32,
    earth_radius: f32,
    up_x: f32,
    up_y: f32,
    up_z: f32,
    _floor_bounce: f32,
    obj_bounce: f32,
    player_delta_vx: f32,
    player_delta_vy: f32,
    player_delta_vz: f32,
    can_accel: bool,
    _max_speed: f32,
    damping: f32,
    player_index: i32,
) -> Result<(), JsValue> {
    with_physics_buffer(|buffer| physics_step_planet_local_buffer(buffer, dt, g, earth_radius, up_x, up_y, up_z, _floor_bounce, obj_bounce, player_delta_vx, player_delta_vy, player_delta_vz, can_accel, _max_speed, damping, player_index))
        .map_err(JsValue::from_str)
}

pub fn physics_step_planet_local_buffer(b: &mut [f32; BUF_LEN],
    dt: f32,
    g: f32,
    earth_radius: f32,
    up_x: f32,
    up_y: f32,
    up_z: f32,
    _floor_bounce: f32,
    obj_bounce: f32,
    player_delta_vx: f32,
    player_delta_vy: f32,
    player_delta_vz: f32,
    can_accel: bool,
    _max_speed: f32,
    damping: f32,
    player_index: i32,
) {
    let pi = player_index as usize;
    if pi >= MAX_SPHERES {
        return;
    }
    let dt = if dt > 0.05f32 { 0.05f32 } else if dt < 0f32 { 0f32 } else { dt };

    {
        if dt > 1e-6 {
            let px = b[sphere_idx(pi, 0)];
            let py = b[sphere_idx(pi, 1)];
            let pz = b[sphere_idx(pi, 2)];
            let (upx, upy, upz) = planet_body_up(px, py, pz, earth_radius, up_x, up_y, up_z);
            let vx = b[sphere_idx(pi, 3)];
            let vy = b[sphere_idx(pi, 4)];
            let vz = b[sphere_idx(pi, 5)];
            let dir_len_sq = player_delta_vx * player_delta_vx
                + player_delta_vy * player_delta_vy
                + player_delta_vz * player_delta_vz;
            let player_has_move_input = dir_len_sq > 1e-8 && can_accel;
            if player_has_move_input {
                b[sphere_idx(pi, 3)] = vx + player_delta_vx;
                b[sphere_idx(pi, 4)] = vy + player_delta_vy;
                b[sphere_idx(pi, 5)] = vz + player_delta_vz;
            } else {
                let radial = vx * upx + vy * upy + vz * upz;
                let tx = vx - upx * radial;
                let ty = vy - upy * radial;
                let tz = vz - upz * radial;
                let speed_sq = tx * tx + ty * ty + tz * tz;
                if speed_sq > 1e-12 {
                    let speed = sqrt_f32(speed_sq);
                    let drop = (speed - damping * dt).max(0f32) / speed;
                    b[sphere_idx(pi, 3)] = tx * drop + upx * radial;
                    b[sphere_idx(pi, 4)] = ty * drop + upy * radial;
                    b[sphere_idx(pi, 5)] = tz * drop + upz * radial;
                }
            }
        }

        b[SPHERE_FLOATS] = 0f32;
        b[SPHERE_FLOATS + 1] = 0f32;
        b[SPHERE_FLOATS + 2] = 0f32;
        b[SPHERE_FLOATS + 3] = 0f32;
        b[SPHERE_FLOATS + 4] = 0f32;

        for i in 0..MAX_SPHERES {
            let base = sphere_idx(i, 0);
            if b[base + 7] <= 0f32 {
                continue;
            }
            if dt > 1e-6 {
                let px = b[base];
                let py = b[base + 1];
                let pz = b[base + 2];
                let r_sq = planet_dist_sq(px, py, pz, earth_radius, up_x, up_y, up_z).max(1e-8);
                let (wx, wy, wz) = planet_radial_w(px, py, pz, earth_radius, up_x, up_y, up_z);
                let g_local = g * (earth_radius * earth_radius) / r_sq;
                let r = sqrt_f32(r_sq);
                let inv_r = 1f32 / r;
                b[base + 3] -= wx * inv_r * g_local * dt;
                b[base + 4] -= wy * inv_r * g_local * dt;
                b[base + 5] -= wz * inv_r * g_local * dt;
                b[base] += b[base + 3] * dt;
                b[base + 1] += b[base + 4] * dt;
                b[base + 2] += b[base + 5] * dt;
            }
        }

        collide_spheres(b, pi, obj_bounce);
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub fn physics_step(
    dt: f32,
    g: f32,
    ground_y: f32,
    floor_bounce: f32,
    obj_bounce: f32,
    player_delta_vx: f32,
    player_delta_vz: f32,
    can_accel: bool,
    _max_speed: f32,
    damping: f32,
    player_index: i32,
) -> Result<(), JsValue> {
    with_physics_buffer(|buffer| physics_step_buffer(buffer, dt, g, ground_y, floor_bounce, obj_bounce, player_delta_vx, player_delta_vz, can_accel, _max_speed, damping, player_index))
        .map_err(JsValue::from_str)
}

pub fn physics_step_buffer(b: &mut [f32; BUF_LEN],
    dt: f32,
    g: f32,
    ground_y: f32,
    floor_bounce: f32,
    obj_bounce: f32,
    player_delta_vx: f32,
    player_delta_vz: f32,
    can_accel: bool,
    _max_speed: f32,
    damping: f32,
    player_index: i32,
) {
    let pi = player_index as usize;
    if pi >= MAX_SPHERES {
        return;
    }
    let dt = if dt > 0.05f32 { 0.05f32 } else if dt < 0f32 { 0f32 } else { dt };

    {
        let mut player_has_move_input = false;

        // --- Player input: add velocity delta or apply damping ---
        if dt > 1e-6 {
            let vx = b[sphere_idx(pi, 3)];
            let vz = b[sphere_idx(pi, 5)];
            let dir_len_sq = player_delta_vx * player_delta_vx + player_delta_vz * player_delta_vz;
            player_has_move_input = dir_len_sq > 1e-8 && can_accel;
            if player_has_move_input {
                b[sphere_idx(pi, 3)] = vx + player_delta_vx;
                b[sphere_idx(pi, 5)] = vz + player_delta_vz;
            } else {
                let speed_sq = vx * vx + vz * vz;
                if speed_sq > 1e-12 {
                    let speed = sqrt_f32(speed_sq);
                    let drop = (speed - damping * dt).max(0f32) / speed;
                    b[sphere_idx(pi, 3)] = vx * drop;
                    b[sphere_idx(pi, 5)] = vz * drop;
                }
            }
        }

        // --- Gravity + integration ---
        for i in 0..MAX_SPHERES {
            let base = sphere_idx(i, 0);
            if dt > 1e-6 {
                b[base + 4] -= g * dt; // vel.y
                b[base + 0] += b[base + 3] * dt; // pos.x += vel.x*dt
                b[base + 1] += b[base + 4] * dt;
                b[base + 2] += b[base + 5] * dt;
            }
            let bottom = b[base + 1] - b[base + 6]; // pos.y - radius
            if bottom < ground_y {
                let r = b[base + 6];
                let rest = b[base + 8];
                let fric = b[base + 9];
                b[base + 1] = ground_y + r;
                if b[base + 4] < 0f32 {
                    b[base + 4] = -b[base + 4] * floor_bounce * rest * obj_bounce;
                }
                if dt > 1e-6 {
                    let sp2_sq = b[base + 3] * b[base + 3] + b[base + 5] * b[base + 5];
                    if sp2_sq > 1e-12 && !(i == pi && player_has_move_input) {
                        let friction = fric * g;
                        let factor = (1f32 - friction * dt).max(0f32);
                        b[base + 3] *= factor;
                        b[base + 5] *= factor;
                    }
                }
            }
        }

        b[SPHERE_FLOATS] = 0f32;     // impact
        b[SPHERE_FLOATS + 1] = 0f32;  // player_involved
        b[SPHERE_FLOATS + 2] = 0f32;
        b[SPHERE_FLOATS + 3] = 0f32;
        b[SPHERE_FLOATS + 4] = 0f32;
        collide_spheres(b, pi, obj_bounce);
    }
}

fn collide_spheres(b: &mut [f32], pi: usize, obj_bounce: f32) {
    for i in 0..MAX_SPHERES {
        if b[sphere_idx(i, 7)] <= 0f32 {
            continue;
        }
        for j in (i + 1)..MAX_SPHERES {
            if b[sphere_idx(j, 7)] <= 0f32 {
                continue;
            }
            if i == pi || j == pi {
                continue;
            }
            let ai = sphere_idx(i, 0);
            let bj = sphere_idx(j, 0);
            let dx = b[bj] - b[ai];
            let dy = b[bj + 1] - b[ai + 1];
            let dz = b[bj + 2] - b[ai + 2];
            let dist_sq = dx * dx + dy * dy + dz * dz;
            let dist = sqrt_f32(dist_sq);
            let min_dist = b[ai + 6] + b[bj + 6];
            if dist > 1e-4 && dist < min_dist {
                let nx = dx / dist;
                let ny = dy / dist;
                let nz = dz / dist;
                let penetration = min_dist - dist;
                let inv_a = 1f32 / b[ai + 7];
                let inv_b = 1f32 / b[bj + 7];
                let inv_sum = inv_a + inv_b;
                let move_a = penetration * (inv_a / inv_sum);
                let move_b = penetration * (inv_b / inv_sum);
                b[ai] -= nx * move_a;
                b[ai + 1] -= ny * move_a;
                b[ai + 2] -= nz * move_a;
                b[bj] += nx * move_b;
                b[bj + 1] += ny * move_b;
                b[bj + 2] += nz * move_b;
                let rvx = b[bj + 3] - b[ai + 3];
                let rvy = b[bj + 4] - b[ai + 4];
                let rvz = b[bj + 5] - b[ai + 5];
                let rel_vel = rvx * nx + rvy * ny + rvz * nz;
                if rel_vel < 0f32 {
                    let e = obj_bounce * 0.5 * (b[ai + 8] + b[bj + 8]);
                    let j_imp = -(1f32 + e) * rel_vel / inv_sum;
                    b[ai + 3] -= j_imp * nx * inv_a;
                    b[ai + 4] -= j_imp * ny * inv_a;
                    b[ai + 5] -= j_imp * nz * inv_a;
                    b[bj + 3] += j_imp * nx * inv_b;
                    b[bj + 4] += j_imp * ny * inv_b;
                    b[bj + 5] += j_imp * nz * inv_b;

                    let rel_speed = -rel_vel;
                    let ma = b[ai + 7];
                    let mb = b[bj + 7];
                    let reduced_mass = (ma * mb) / (ma + mb);
                    let energy = 0.5 * reduced_mass * rel_speed * rel_speed;
                    let impact = (energy / (energy + 50f32)).max(0f32).min(1f32);
                    let player_hit = (i == pi || j == pi) as i32 as f32;
                    b[SPHERE_FLOATS] = impact;
                    b[SPHERE_FLOATS + 1] = player_hit;
                    b[SPHERE_FLOATS + 2] = (b[ai] + b[bj]) * 0.5;
                    b[SPHERE_FLOATS + 3] = (b[ai + 1] + b[bj + 1]) * 0.5;
                    b[SPHERE_FLOATS + 4] = (b[ai + 2] + b[bj + 2]) * 0.5;
                }
            }
        }
    }
}

#[inline]
fn planet_radial_w(px: f32, py: f32, pz: f32, r: f32, upx: f32, upy: f32, upz: f32) -> (f32, f32, f32) {
    (r * upx + px, r * upy + py, r * upz + pz)
}

#[inline]
fn planet_dist_sq(px: f32, py: f32, pz: f32, r: f32, upx: f32, upy: f32, upz: f32) -> f32 {
    let dot_up_p = upx * px + upy * py + upz * pz;
    r * r + 2.0 * r * dot_up_p + px * px + py * py + pz * pz
}

#[inline]
fn planet_body_up(px: f32, py: f32, pz: f32, r: f32, upx: f32, upy: f32, upz: f32) -> (f32, f32, f32) {
    let (wx, wy, wz) = planet_radial_w(px, py, pz, r, upx, upy, upz);
    norm3(wx, wy, wz)
}

#[inline]
fn norm3(x: f32, y: f32, z: f32) -> (f32, f32, f32) {
    let len = sqrt_f32((x * x + y * y + z * z).max(1e-8));
    (x / len, y / len, z / len)
}

#[inline]
fn sqrt_f32(x: f32) -> f32 {
    x.sqrt()
}
