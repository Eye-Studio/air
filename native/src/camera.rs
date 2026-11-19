use crate::input::{
    key_arrow_down, key_arrow_left, key_arrow_right, key_arrow_up, key_shift, InputState,
};
use crate::math::{ball_camera_basis, Vec3};
use crate::scene::ActiveScene;
#[path = "camera/blockers.rs"]
mod blockers;

pub struct ThirdPersonRig {
    pub feet: Vec3,
    pub anchor: Vec3,
    pub distance: f64,
    pub height_offset: f64,
    pub min_distance: f64,
}

pub fn third_person_rig(position: Vec3, up: Vec3) -> ThirdPersonRig {
    use crate::scene::player_shape::{RADIUS, CAMERA_ANCHOR_OFFSET, CAMERA_DISTANCE,
        CAMERA_HEIGHT_OFFSET, CAMERA_MIN_DISTANCE};
    let feet = position.sub(up.scale(RADIUS));
    ThirdPersonRig {
        feet,
        anchor: position.add(up.scale(CAMERA_ANCHOR_OFFSET)),
        distance: CAMERA_DISTANCE,
        height_offset: CAMERA_HEIGHT_OFFSET,
        min_distance: CAMERA_MIN_DISTANCE,
    }
}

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
    pub fn look_at(&mut self, target: Vec3, body_center: Vec3) {
        let up = Vec3::body_up(self.pos, body_center);
        let (east, north) = Vec3::tangent_basis(up);
        let direction = target.sub(self.pos).normalize();
        self.yaw = direction.dot(east).atan2(direction.dot(north)).to_degrees();
        self.pitch = direction.dot(up).clamp(-1., 1.).asin().to_degrees();
        self.roll = 0.;
    }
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
            yaw: 0.0,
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
        self.yaw -= dx * sens;
        self.pitch -= dy * sens;
        self.pitch = self.pitch.clamp(-89.0, 89.0);
    }

    pub fn update(&mut self, input: &InputState, dt: f64, scene: &ActiveScene) {
        if self.mode == CameraMode::Ball {
            if key_arrow_left(input) {
                self.yaw += 90.0 * dt;
            }
            if key_arrow_right(input) {
                self.yaw -= 90.0 * dt;
            }
            if key_arrow_up(input) {
                self.pitch += 60.0 * dt;
            }
            if key_arrow_down(input) {
                self.pitch -= 60.0 * dt;
            }
            self.pitch = self.pitch.clamp(-60.0, 60.0);
        }

        if self.mode == CameraMode::Free {
            let turn =
                f64::from(key_arrow_right(input) as u8) - f64::from(key_arrow_left(input) as u8);
            if key_shift(input) {
                self.roll -= turn * 90. * dt;
            } else {
                self.yaw -= turn * 90. * dt;
            }
            self.pitch += (f64::from(key_arrow_up(input) as u8)
                - f64::from(key_arrow_down(input) as u8))
                * 60.
                * dt;
            self.pitch = self.pitch.clamp(-89., 89.);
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
            let [right_axis, forward_axis] = input.movement_axes();
            move_dir = forward.scale(forward_axis).add(right.scale(right_axis));
            move_dir = move_dir.add(basis.up.scale(input.vertical_axis()));
        }

        if move_dir.x.abs() + move_dir.y.abs() + move_dir.z.abs() > 1e-6 {
            let length = move_dir.length();
            if length > 1.0 {
                move_dir = move_dir.scale(1.0 / length);
            }
            self.pos = self.pos.add(move_dir.scale(speed * dt));
        }

        if let ActiveScene::Planet(s) = scene {
            if let Some((clearance, up)) = s.ground_clearance(self.pos.sub(s.render_origin)) {
                if clearance < 0.2 {
                    self.pos = self.pos.add(up.scale(0.2 - clearance));
                }
                return;
            }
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

    pub fn follow_player(&mut self, position: Vec3, up: Vec3, scene: &ActiveScene) {
        let rig = third_person_rig(position, up);
        let basis = match scene {
            ActiveScene::Planet(p) => {
                ball_camera_basis(position, p.body_center, self.yaw, self.pitch, self.roll)
            }
            ActiveScene::LabRoom(_) => self.basis_for_scene(scene),
        };
        let desired = position
            .sub(basis.forward.scale(rig.distance))
            .add(up.scale(rig.height_offset));
        let origin = scene.render_origin();
        let (boxes, spheres) = match scene {
            ActiveScene::Planet(p) => (&p.boxes, &p.spheres),
            ActiveScene::LabRoom(p) => (&p.boxes, &p.spheres),
        };
        self.pos = origin.add(blockers::pull_back(
            rig.anchor.sub(origin),
            desired.sub(origin),
            boxes,
            spheres,
        ));
        self.constrain_follow_surface(scene);
        self.pos = origin.add(blockers::push_out(self.pos.sub(origin), boxes));
        self.constrain_follow_surface(scene);
    }

    fn constrain_follow_surface(&mut self, scene: &ActiveScene) {
        // Camera clearance is separate from solver-owned player contacts.
        match scene {
            ActiveScene::Planet(p) => {
                if let Some(ring) = p.ring {
                    let offset = self.pos.sub(ring.center);
                    let rho = offset.x.hypot(offset.z).max(1e-12);
                    let centerline = ring.center.add(Vec3::new(
                        offset.x * ring.major_radius / rho,
                        0.,
                        offset.z * ring.major_radius / rho,
                    ));
                    let tube_offset = self.pos.sub(centerline);
                    let max_distance = ring.tube_radius - 0.15;
                    if tube_offset.length() > max_distance {
                        self.pos = centerline.add(tube_offset.normalize().scale(max_distance));
                    }
                }
                if let Some((clearance, up)) = p.ground_clearance(self.pos.sub(p.render_origin)) {
                    if clearance < 0.2 {
                        self.pos = self.pos.add(up.scale(0.2 - clearance));
                    }
                    return;
                }
                let offset = self.pos.sub(p.body_center);
                if offset.length() < p.body_radius + 0.2 {
                    self.pos = p
                        .body_center
                        .add(offset.normalize().scale(p.body_radius + 0.2));
                }
            }
            ActiveScene::LabRoom(_) => self.pos.y = self.pos.y.max(0.2),
        }
    }

    pub fn height_above_surface(&self, scene: &ActiveScene) -> f32 {
        match scene {
            ActiveScene::Planet(s) => {
                let dist = self.pos.sub(s.body_center).length();
                (dist - s.body_radius).max(0.0) as f32
            }
            ActiveScene::LabRoom(_) => self.pos.y.max(0.) as f32,
        }
    }

    /// Apply one sample of the opt-in Forest free-camera benchmark route.
    /// Local east/north offsets and look are deterministic; eye height matches Forest spawn.
    pub fn apply_forest_camera_bench_route(
        &mut self,
        scene: &ActiveScene,
        progress01: f64,
    ) -> bool {
        let ActiveScene::Planet(planet) = scene else {
            return false;
        };
        if planet.forest.is_none() {
            return false;
        }
        let sample = forest_camera_bench_route(progress01);
        let origin = planet.render_origin;
        let up = Vec3::body_up(origin, planet.body_center);
        let (east, north) = Vec3::tangent_basis(up);
        let mut pos = origin
            .add(east.scale(sample.local_east_m))
            .add(north.scale(sample.local_north_m));
        if let Some((clearance, ground_up)) = planet.ground_clearance(pos.sub(origin)) {
            pos = pos.add(ground_up.scale(sample.eye_height_m - clearance));
        } else {
            pos = planet
                .body_center
                .add(up.scale(planet.body_radius + sample.eye_height_m));
        }
        self.mode = CameraMode::Free;
        self.pos = pos;
        self.yaw = sample.yaw_deg;
        self.pitch = sample.pitch_deg;
        self.roll = 0.;
        true
    }
}

/// Stationary ready presents required by the opt-in Forest camera benchmark.
pub const FOREST_CAMERA_BENCH_STATIONARY_FRAMES: u32 = 240;
/// Successful moving presents required by the opt-in Forest camera benchmark.
pub const FOREST_CAMERA_BENCH_MOVING_FRAMES: u32 = 360;

/// One deterministic sample of the Forest free-camera loop (local ground frame).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ForestCameraBenchSample {
    pub local_east_m: f64,
    pub local_north_m: f64,
    pub eye_height_m: f64,
    pub yaw_deg: f64,
    pub pitch_deg: f64,
}

/// Smooth closed loop at Forest ground eye height. `progress01` wraps every 1.0.
pub fn forest_camera_bench_route(progress01: f64) -> ForestCameraBenchSample {
    let t = progress01.rem_euclid(1.0);
    let theta = std::f64::consts::TAU * t;
    let radius_m = 8.0;
    let eye_height_m =
        crate::scene::player_shape::HEIGHT * 0.82 - crate::scene::player_shape::RADIUS;
    // Circle in the local east/north plane; yaw follows the tangent (velocity).
    let local_east_m = radius_m * theta.cos();
    let local_north_m = radius_m * theta.sin();
    let yaw_deg = -theta.to_degrees();
    ForestCameraBenchSample {
        local_east_m,
        local_north_m,
        eye_height_m,
        yaw_deg,
        pitch_deg: -12.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use winit::keyboard::KeyCode;

    #[test]
    fn free_camera_preserves_subunit_touch_speed_and_keyboard_diagonal_cap() {
        use winit::event::{DeviceId, Touch, TouchPhase};
        let scene = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        for (offset, fraction) in [(32.0, 0.25), (48.0, 0.5), (80.0, 1.0)] {
            let mut input = InputState::default();
            let mut touch = Touch {
                device_id: DeviceId::dummy(),
                phase: TouchPhase::Started,
                location: winit::dpi::PhysicalPosition::new(100.0, 100.0),
                force: None,
                id: 1,
            };
            input.route_touch(
                &touch,
                [800.0, 600.0],
                1.0,
                Some(crate::touch::TouchZone::Movement),
            );
            touch.phase = TouchPhase::Moved;
            touch.location.x += offset;
            input.route_touch(&touch, [800.0, 600.0], 1.0, None);
            let mut camera = scene.default_camera();
            camera.mode = CameraMode::Free;
            let start = camera.pos;
            camera.update(&input, 0.1, &scene);
            assert!(
                (camera.pos.sub(start).length() - camera.move_speed * 0.1 * fraction).abs() < 1e-12
            );
        }
        for keys in [
            vec![KeyCode::KeyW],
            vec![KeyCode::KeyW, KeyCode::KeyD],
            vec![KeyCode::KeyW, KeyCode::Space],
        ] {
            let mut input = InputState::default();
            input.keys.extend(keys);
            let mut camera = scene.default_camera();
            camera.mode = CameraMode::Free;
            let start = camera.pos;
            camera.update(&input, 0.1, &scene);
            assert!((camera.pos.sub(start).length() - camera.move_speed * 0.1).abs() < 1e-12);
        }
    }

    #[test]
    fn free_camera_vertical_touch_is_analog_and_ball_mode_does_not_translate() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        for axis in [-1.0, -0.25, 0.25, 1.0] {
            let mut input = InputState::default();
            input.set_touch_vertical(axis);
            let mut camera = scene.default_camera();
            camera.mode = CameraMode::Free;
            let start = camera.pos;
            let up = camera.basis_for_scene(&scene).up;
            camera.update(&input, 0.1, &scene);
            let expected = up.scale(camera.move_speed * 0.1 * axis);
            assert!(camera.pos.sub(start).sub(expected).length() < 1e-12);
            camera.mode = CameraMode::Ball;
            let start = camera.pos;
            camera.update(&input, 0.1, &scene);
            assert!(camera.pos.sub(start).length() < 1e-12);
        }
    }
    #[test]
    fn follow_rig_pitch_extremes_never_put_camera_under_surface() {
        for kind in [
            crate::scene::GameSceneKind::LabRoom,
            crate::scene::GameSceneKind::Planet,
        ] {
            let scene = ActiveScene::new(kind);
            let mut camera = scene.default_camera();
            let (position, up) = match &scene {
                ActiveScene::Planet(p) => {
                    let up = Vec3::body_up(camera.pos, p.body_center);
                    (
                        p.body_center
                            .add(up.scale(p.body_radius + crate::scene::player_shape::RADIUS)),
                        up,
                    )
                }
                ActiveScene::LabRoom(_) => (
                    Vec3::new(0., crate::scene::player_shape::RADIUS, 0.),
                    Vec3::new(0., 1., 0.),
                ),
            };
            for pitch in [-60., 0., 60.] {
                camera.pitch = pitch;
                camera.follow_player(position, up, &scene);
                assert!(
                    camera.height_above_surface(&scene) >= 0.1999,
                    "pitch {pitch}"
                );
            }
        }
    }
    #[test]
    fn orbital_follow_camera_stays_inside_rendered_tube() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Orbit);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        let ring = p.ring.unwrap();
        let position = ring.spawn_inside(crate::scene::player_shape::RADIUS);
        let up = Vec3::body_up(position, p.body_center);
        let mut camera = scene.default_camera();
        for yaw in [0., 90., 180., 270.] {
            for pitch in [-60., 0., 60.] {
                camera.yaw = yaw;
                camera.pitch = pitch;
                camera.follow_player(position, up, &scene);
                let d = camera.pos.sub(ring.center);
                let distance = (d.x.hypot(d.z) - ring.major_radius).hypot(d.y);
                assert!(
                    distance < ring.tube_radius - 0.1499,
                    "Camera outside: {distance}"
                );
                assert!(camera.height_above_surface(&scene) > 199_000.);
            }
        }
    }
    #[test]
    fn forest_keeps_character_follow_and_free_flight() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Forest);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        let mut camera = scene.default_camera();
        let center = p.render_origin.add(p.surface_player_center().unwrap());
        let up = Vec3::body_up(center, p.body_center);
        camera.follow_player(center, up, &scene);
        assert!(camera.height_above_surface(&scene) >= 0.1999);
        camera.mode = CameraMode::Free;
        camera.pos = camera.pos.add(up.scale(2.0));
        let start = camera.pos;
        let step = camera.basis_for_scene(&scene).forward.scale(camera.move_speed * 0.1);
        let mut input = InputState::default();
        input.keys.insert(KeyCode::KeyW);
        camera.update(&input, 0.1, &scene);
        assert!(camera.pos.sub(start).sub(step).length() < 1e-8);
    }
    #[test]
    fn lake_free_and_follow_cameras_can_descend_below_planet_surface() {
        use crate::scene::surface_packets::contract::terrain as t;
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Lake);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        let lake = p.lake.as_ref().unwrap();
        let d = &lake.terrain;
        let vector =
            |offset| Vec3::new(d[offset] as f64, d[offset + 1] as f64, d[offset + 2] as f64);
        let up = vector(t::HDR_UP_X);
        let location = p
            .render_origin
            .add(vector(t::HDR_ORIGIN_X))
            .add(vector(t::HDR_EAST_X).scale(100.));
        let (clearance, _) = lake
            .ground_clearance(location.sub(p.render_origin))
            .unwrap();
        let ground = location.sub(up.scale(clearance));
        let mut camera = scene.default_camera();
        camera.mode = CameraMode::Free;
        camera.pos = ground.add(up.scale(2.));
        let before = camera.pos;
        camera.update(&InputState::default(), 1. / 60., &scene);
        assert!(camera.pos.sub(before).length() < 1e-7);
        assert!(camera.pos.sub(p.body_center).length() < p.body_radius - 1.);
        for pitch in [-60., 0., 60.] {
            camera.pitch = pitch;
            camera.follow_player(
                ground.add(up.scale(crate::scene::player_shape::RADIUS)),
                up,
                &scene,
            );
            assert!(camera.pos.sub(p.body_center).length() < p.body_radius - 1.);
            assert!(
                lake.ground_clearance(camera.pos.sub(p.render_origin))
                    .unwrap()
                    .0
                    >= 0.1999
            );
        }
    }
    #[test]
    fn lab_height_is_vertical_distance_not_distance_from_scene_origin() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        let mut camera = scene.default_camera();
        camera.pos = Vec3::new(40., 1.65, -45.);
        assert!((camera.height_above_surface(&scene) - 1.65).abs() < 1e-6);
    }
    #[test]
    fn right_arrow_and_mouse_turn_toward_screen_right() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        for mode in [CameraMode::Free, CameraMode::Ball] {
            let mut camera = scene.default_camera();
            camera.mode = mode;
            let before = camera.basis_for_scene(&scene);
            let mut input = InputState::default();
            input.keys.insert(KeyCode::ArrowRight);
            camera.update(&input, 0.1, &scene);
            assert!(camera.basis_for_scene(&scene).forward.dot(before.right) > 0.1);
            let before = camera.basis_for_scene(&scene);
            camera.apply_mouse_look(10., 10.);
            let after = camera.basis_for_scene(&scene);
            assert!(after.forward.dot(before.right) > 0.01);
            assert!(after.forward.dot(before.up) < -0.01);
        }
    }
    #[test]
    fn shift_arrow_rolls_without_yaw_in_free_mode() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        let mut camera = scene.default_camera();
        let yaw = camera.yaw;
        let before = camera.basis_for_scene(&scene);
        let mut input = InputState::default();
        input.keys.extend([KeyCode::ArrowRight, KeyCode::ShiftLeft]);
        camera.update(&input, 0.1, &scene);
        assert_eq!(camera.yaw, yaw);
        assert!(camera.basis_for_scene(&scene).right.dot(before.up) < -0.1);
    }

    #[test]
    fn forest_camera_bench_route_is_closed_smooth_and_ground_height() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Forest);
        let a = forest_camera_bench_route(0.0);
        let b = forest_camera_bench_route(1.0);
        assert!((a.local_east_m - b.local_east_m).abs() < 1e-9);
        assert!((a.local_north_m - b.local_north_m).abs() < 1e-9);
        assert!((a.yaw_deg - b.yaw_deg).abs() < 1e-9);
        assert_eq!(a.eye_height_m, b.eye_height_m);
        assert_eq!(a.pitch_deg, -12.0);
        let mut prev = forest_camera_bench_route(0.0);
        for i in 1..=360 {
            let sample = forest_camera_bench_route(f64::from(i) / 360.0);
            let step = (sample.local_east_m - prev.local_east_m)
                .hypot(sample.local_north_m - prev.local_north_m);
            assert!(step < 0.25, "route step {i} too large: {step}");
            assert!((sample.eye_height_m - prev.eye_height_m).abs() < 1e-12);
            prev = sample;
        }
        let mut camera = scene.default_camera();
        assert!(camera.apply_forest_camera_bench_route(&scene, 0.25));
        let ActiveScene::Planet(planet) = &scene else {
            unreachable!()
        };
        let clearance = planet
            .ground_clearance(camera.pos.sub(planet.render_origin))
            .expect("Forest DEM clearance")
            .0;
        assert!(
            (clearance - a.eye_height_m).abs() < 0.05,
            "eye height clearance={clearance} expected={}",
            a.eye_height_m
        );
        assert_eq!(camera.mode, CameraMode::Free);
        assert_eq!(
            forest_camera_bench_route(0.1),
            forest_camera_bench_route(0.1)
        );
    }
}
