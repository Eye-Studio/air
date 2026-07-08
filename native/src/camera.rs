use crate::input::{
    key_a, key_arrow_down, key_arrow_left, key_arrow_right, key_arrow_up, key_d, key_s, key_shift,
    key_space, key_w, InputState,
};
use crate::math::{ball_camera_basis, Vec3};
use crate::scene::ActiveScene;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CameraMode {
    Free,
    Ball,
}

#[derive(Clone)]
pub struct Camera {
    pub pos: Vec3,
    pub yaw: f64,
    pub pitch: f64,
    pub roll: f64,
    pub mode: CameraMode,
    pub move_speed: f64,
}

impl Camera {
    pub fn at_planet_spawn(render_origin: Vec3) -> Self {
        Self {
            pos: render_origin,
            yaw: 180.0,
            pitch: -5.0,
            roll: 0.0,
            mode: CameraMode::Free,
            move_speed: 12.0,
        }
    }

    pub fn at_lab_spawn() -> Self {
        Self {
            pos: Vec3::new(0.0, 1.65, -20.0),
            yaw: 180.0,
            pitch: -5.0,
            roll: 0.0,
            mode: CameraMode::Free,
            move_speed: 10.0 / 3.6,
        }
    }

    pub fn basis_for_scene(&self, scene: &ActiveScene) -> crate::math::CameraBasis {
        match scene {
            ActiveScene::Planet(s) => {
                ball_camera_basis(self.pos, s.body_center, self.yaw, self.pitch, self.roll)
            }
            ActiveScene::LabRoom(_) => {
                let body_below = self.pos.add(Vec3::new(0.0, -1.0, 0.0));
                ball_camera_basis(self.pos, body_below, self.yaw, self.pitch, self.roll)
            }
        }
    }

    pub fn apply_mouse_look(&mut self, dx: f64, dy: f64) {
        if dx.abs() + dy.abs() < 1e-6 {
            return;
        }
        let sens = 0.15;
        self.yaw += dx * sens;
        self.pitch -= dy * sens;
        self.pitch = self.pitch.clamp(-89.0, 89.0);
    }

    pub fn update(&mut self, input: &InputState, dt: f64, scene: &ActiveScene) {
        if self.mode == CameraMode::Ball {
            if key_arrow_left(input) {
                self.yaw -= 90.0 * dt;
            }
            if key_arrow_right(input) {
                self.yaw += 90.0 * dt;
            }
            if key_arrow_up(input) {
                self.pitch += 60.0 * dt;
            }
            if key_arrow_down(input) {
                self.pitch -= 60.0 * dt;
            }
            self.pitch = self.pitch.clamp(-60.0, 60.0);
        }

        let basis = self.basis_for_scene(scene);
        let speed = if key_shift(input) {
            self.move_speed * (16.0 / 10.0)
        } else {
            self.move_speed
        };

        let mut move_dir = Vec3::ZERO;
        if self.mode == CameraMode::Free {
            let (forward, right) = if matches!(scene, ActiveScene::LabRoom(_)) {
                let flat_fwd = Vec3::new(basis.forward.x, 0.0, basis.forward.z);
                let flat_right = Vec3::new(basis.right.x, 0.0, basis.right.z);
                (flat_fwd.normalize(), flat_right.normalize())
            } else {
                (basis.forward, basis.right)
            };
            if key_w(input) {
                move_dir = move_dir.add(forward);
            }
            if key_s(input) {
                move_dir = move_dir.add(forward.scale(-1.0));
            }
            if key_a(input) {
                move_dir = move_dir.add(right.scale(-1.0));
            }
            if key_d(input) {
                move_dir = move_dir.add(right);
            }
            if key_space(input) {
                move_dir = move_dir.add(basis.up);
            }
        }

        if move_dir.x.abs() + move_dir.y.abs() + move_dir.z.abs() > 1e-6 {
            move_dir = move_dir.normalize();
            self.pos = self.pos.add(move_dir.scale(speed * dt));
        }

        if let ActiveScene::Planet(s) = scene {
            let up = Vec3::body_up(self.pos, s.body_center);
            let min_dist = s.body_radius + 0.2;
            let offset = self.pos.sub(s.body_center);
            let dist = (offset.x * offset.x + offset.y * offset.y + offset.z * offset.z).sqrt();
            if dist < min_dist {
                self.pos = s.body_center.add(up.scale(min_dist));
            }
        }
    }

    pub fn local_pos(&self, render_origin: Vec3) -> [f32; 3] {
        self.pos.sub(render_origin).as_f32()
    }

    pub fn height_above_surface(&self, scene: &ActiveScene) -> f32 {
        match scene {
            ActiveScene::Planet(s) => {
                let dist = self.pos.sub(s.body_center).length();
                (dist - s.body_radius).max(0.0) as f32
            }
            ActiveScene::LabRoom(_) => self.pos.length() as f32,
        }
    }
}
