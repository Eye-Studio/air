//! Game player state; the native Jolt owner alone integrates Lab contacts/gravity.
use super::{animation::AnimationState, MoveInput, PlayerController, RADIUS};
use crate::{
    character::{mixer::Mixer, pose::ClipSample},
    math::Vec3,
    scene::ActiveScene,
};

pub struct CharacterState {
    pub feet: Vec3,
    pub up: Vec3,
    pub forward: Vec3,
    pub samples: Vec<ClipSample>,
}

pub struct GameSnapshot {
    pub character: CharacterState,
    pub spheres: Vec<Vec3>,
    pub previous_spheres: Vec<Vec3>,
}
pub struct GamePlayer {
    pub position: Vec3,
    pub velocity: Vec3,
    pub visual_forward: Vec3,
    pub controller: PlayerController,
    mixer: Mixer,
    animation: AnimationState,
    accumulator: f64,
    pending_jump: bool,
    pub successful_steps: u64,
    #[cfg(feature = "native-jolt")]
    world: crate::physics::jolt::JoltWorld,
    #[cfg(feature = "native-jolt")]
    scene: crate::physics::jolt::SceneDesc,
    previous_spheres: Vec<Vec3>,
}
impl GamePlayer {
    pub fn new(scene: &ActiveScene) -> Result<Option<Self>, String> {
        if !scene.use_lab_materials() {
            return Ok(None);
        }
        #[cfg(not(feature = "native-jolt"))]
        {
            let _ = scene;
            Ok(None)
        }
        #[cfg(feature = "native-jolt")]
        {
            use crate::physics::jolt::{
                JoltWorld, OrientedBoxDesc, SceneDesc, SphereDesc, Vec3f64,
            };
            let camera = scene.default_camera();
            let basis = camera.basis_for_scene(scene);
            let forward = Vec3::new(basis.forward.x, 0., basis.forward.z).normalize();
            let spawn = camera.pos.add(forward.scale(4.));
            let position = Vec3::new(spawn.x, RADIUS, spawn.z);
            let ActiveScene::LabRoom(lab) = scene else {
                unreachable!()
            };
            let world_point = |p: [f32; 3]| {
                let p = scene
                    .render_origin()
                    .add(Vec3::new(p[0] as f64, p[1] as f64, p[2] as f64));
                Vec3f64::new(p.x, p.y, p.z)
            };
            let boxes = lab
                .boxes
                .iter()
                .map(|b| OrientedBoxDesc {
                    center: world_point(b.center),
                    axis_x: b.axis_x.map(f64::from),
                    axis_y: b.axis_y.map(f64::from),
                    axis_z: b.axis_z.map(f64::from),
                    half: b.half,
                    friction: 0.8,
                    restitution: 0.,
                    convex_radius: Some(0.001),
                })
                .collect();
            let mut spheres = vec![SphereDesc {
                center: Vec3f64::new(position.x, position.y, position.z),
                velocity: [0.; 3],
                radius: RADIUS as f32,
                mass: 80.,
                friction: 0.,
                restitution: 0.,
            }];
            spheres.extend(lab.spheres.iter().map(|s| SphereDesc {
                center: world_point(s.center),
                velocity: [0.; 3],
                radius: s.radius,
                mass: 1.,
                friction: 0.5,
                restitution: 0.05,
            }));
            let scene = SceneDesc {
                boxes,
                spheres,
                gravity: 9.81,
                scene_revision: 1,
            };
            let mut world = JoltWorld::create()?;
            world.rebuild_scene(&scene, Vec3f64::new(position.x, position.y, position.z))?;
            world.set_player_index(0)?;
            world.set_static_roles(&lab.collider_roles.iter().map(|r|*r as u64).collect::<Vec<_>>())?;
            let mut controller = PlayerController::default();
            controller.facing = Some(forward);
            let previous_spheres = scene
                .spheres
                .iter()
                .skip(1)
                .map(|s| Vec3::new(s.center.x, s.center.y, s.center.z))
                .collect();
            let mut mixer = Mixer::default();
            mixer.advance("idle", 0.);
            Ok(Some(Self {
                position,
                velocity: Vec3::ZERO,
                visual_forward: forward,
                controller,
                mixer,
                animation: AnimationState::default(),
                accumulator: 0.,
                pending_jump: false,
                successful_steps: 0,
                world,
                scene,
                previous_spheres,
            }))
        }
    }

    pub fn advance(
        &mut self,
        dt: f64,
        yaw: f64,
        axes: [f64; 2],
        sprint: bool,
        controlled: bool,
        jump: bool,
    ) -> Result<(), String> {
        if !dt.is_finite() || dt < 0. || !yaw.is_finite() || axes.iter().any(|a| !a.is_finite()) {
            return Err("Invalid player clock/input".into());
        }
        if controlled {
            self.pending_jump |= jump;
        } else {
            self.pending_jump = false;
        }
        if dt > 0.25 {
            self.accumulator = 0.;
            self.pending_jump = false;
            return Ok(());
        }
        #[cfg(not(feature = "native-jolt"))]
        {
            let _ = (dt, yaw, axes, sprint, controlled);
            Err("Native Jolt was not compiled; no manual fallback".into())
        }
        #[cfg(feature = "native-jolt")]
        {
            use crate::physics::jolt::sphere_obb_separation;
            self.previous_spheres = self.spheres();
            self.accumulator += dt;
            const STEP: f64 = 1. / 120.;
            while self.accumulator + 1e-12 >= STEP {
                let input = MoveInput::from_axes(
                    self.position,
                    None,
                    yaw,
                    axes[1],
                    axes[0],
                    sprint,
                    controlled,
                );
                self.velocity = self.controller.locomotion(self.velocity, input, STEP);
                let just_jumped = self.pending_jump
                    && self
                        .controller
                        .try_jump(&mut self.velocity, input.up, 9.81, 1.);
                self.pending_jump = false;
                self.world.set_sphere_velocity(0, self.velocity.as_f32());
                self.world.step_scene(&self.scene, STEP as f32, 1)?;
                self.successful_steps += 1;
                let state = self.world.sphere_state(0);
                if state.position.to_array().iter().any(|v| !v.is_finite())
                    || state.velocity.iter().any(|v| !v.is_finite())
                {
                    return Err("Nonfinite Jolt player result".into());
                }
                self.position = Vec3::new(state.position.x, state.position.y, state.position.z);
                self.velocity = Vec3::new(
                    state.velocity[0] as f64,
                    state.velocity[1] as f64,
                    state.velocity[2] as f64,
                );
                // Support classification only: never alters the solver's position/velocity.
                self.controller.grounded = self.velocity.y <= 0.45
                    && self.scene.boxes.iter().any(|b| {
                        let gap = sphere_obb_separation(state.position, RADIUS, b);
                        gap.signed_distance <= 0.035
                            && gap.signed_distance >= -0.05
                            && gap.normal.y > 0.35
                    });
                if !self.controller.grounded && self.velocity.y <= 0.45 {
                    self.controller.grounded = (1..self.world.sphere_count()).any(|i| {
                        let other = self.world.sphere_state(i);
                        let delta = state.position.sub(other.position);
                        let distance = delta.length();
                        let gap = distance - RADIUS - f64::from(self.scene.spheres[i].radius);
                        gap.abs() < 0.035 && distance > 1e-8 && delta.y / distance > 0.62
                    });
                }
                self.visual_forward = self
                    .controller
                    .update_facing(self.velocity, input)
                    .normalize();
                let horizontal = Vec3::new(self.velocity.x, 0., self.velocity.z).length();
                let clip = self.animation.advance(
                    STEP,
                    self.controller.grounded,
                    input.has_input(),
                    sprint,
                    self.velocity.y,
                    horizontal,
                    just_jumped,
                );
                self.mixer.advance(clip, STEP);
                self.accumulator -= STEP;
            }
            Ok(())
        }
    }

    fn spheres(&self) -> Vec<Vec3> {
        #[cfg(feature = "native-jolt")]
        {
            return (1..self.world.sphere_count())
                .map(|i| {
                    let p = self.world.sphere_state(i).position;
                    Vec3::new(p.x, p.y, p.z)
                })
                .collect();
        }
        #[cfg(not(feature = "native-jolt"))]
        Vec::new()
    }
    pub fn snapshot(&self) -> GameSnapshot {
        GameSnapshot {
            character: CharacterState {
                feet: self.position.sub(Vec3::new(0., RADIUS, 0.)),
                up: Vec3::new(0., 1., 0.),
                forward: self.visual_forward,
                samples: self.mixer.samples(),
            },
            spheres: self.spheres(),
            previous_spheres: self.previous_spheres.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unavailable_scene_or_feature_never_fakes_jolt_player() {
        let planet = ActiveScene::new(crate::scene::GameSceneKind::Planet);
        assert!(GamePlayer::new(&planet).unwrap().is_none());
        #[cfg(not(feature = "native-jolt"))]
        assert!(
            GamePlayer::new(&ActiveScene::new(crate::scene::GameSceneKind::LabRoom))
                .unwrap()
                .is_none()
        );
    }
    #[cfg(feature = "native-jolt")]
    #[test]
    fn real_jolt_lab_rest_walk_wall_jump_free_and_snapshots() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        let mut player = GamePlayer::new(&scene).unwrap().unwrap();
        for _ in 0..240 {
            player
                .advance(1. / 120., 180., [0., 0.], false, true, false)
                .unwrap();
        }
        assert!(player.controller.grounded);
        assert!(
            (player.position.y - RADIUS).abs() < 0.002,
            "Jolt floor precision: {:?}",
            player.position
        );
        let start = player.position;
        for _ in 0..180 {
            player
                .advance(1. / 120., 180., [0., 1.], false, true, false)
                .unwrap();
        }
        assert!(player.position.sub(start).length() > 3.);
        assert!(player.visual_forward.dot(Vec3::new(0., 0., -1.)) > 0.99);
        assert!(player
            .snapshot()
            .character
            .samples
            .iter()
            .any(|s| s.name == "running" && s.weight > 0.5));
        // Reversal faces the requested direction, not the old velocity vector.
        player
            .advance(1. / 120., 180., [0., -1.], false, true, false)
            .unwrap();
        assert!(player.visual_forward.dot(Vec3::new(0., 0., 1.)) > 0.99);
        for _ in 0..1200 {
            player
                .advance(1. / 120., 180., [0., 1.], false, true, false)
                .unwrap();
        }
        assert!(
            player.position.z > -49.7,
            "Jolt wall contact failed: {:?}",
            player.position
        );
        for _ in 0..120 {
            player
                .advance(1. / 120., 180., [0., 0.], false, true, false)
                .unwrap();
        }
        let base = player.position.y;
        player
            .advance(1. / 120., 180., [0., 0.], false, true, true)
            .unwrap();
        assert!(!player.controller.grounded);
        let mut peak = player.position.y;
        for i in 0..180 {
            player
                .advance(1. / 120., 180., [0., 0.], false, true, i == 10)
                .unwrap();
            peak = peak.max(player.position.y);
        }
        assert!(
            peak - base > 0.35 && peak - base < 0.55,
            "Jump/double-jump height {}",
            peak - base
        );
        assert!(player.controller.grounded);
        let free_start = player.position;
        let steps = player.successful_steps;
        for _ in 0..120 {
            player
                .advance(1. / 120., 180., [1., 1.], true, false, true)
                .unwrap();
        }
        assert!(
            player.position.sub(free_start).length() < 0.002,
            "Free camera must not drive player"
        );
        assert_eq!(player.successful_steps, steps + 120);
        assert_eq!(player.world.rebuild_count(), 1);
        player
            .advance(0., 180., [0., 0.], false, true, true)
            .unwrap();
        player
            .advance(1. / 120., 180., [0., 0.], false, false, false)
            .unwrap();
        assert!(
            player.controller.grounded,
            "Free switch must cancel an unconsumed jump"
        );
        let snapshot = player.snapshot();
        assert_eq!(snapshot.spheres.len(), scene.to_gpu().sphere_count as usize);
        assert_eq!(snapshot.spheres.len(), snapshot.previous_spheres.len());
        assert!((snapshot.character.feet.y - (player.position.y - RADIUS)).abs() < 1e-12);
        println!("Jolt gameplay {} successful steps, floor rest {:.6}, jump {:.3}m, wall z={:.3}, no rebuild/manual contact path",player.successful_steps,player.position.y,peak-base,player.position.z);
    }
    #[cfg(feature = "native-jolt")]
    #[test]
    fn real_jolt_fixed_step_matches_frame_partition_and_rejects_bad_input() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        let mut a = GamePlayer::new(&scene).unwrap().unwrap();
        let mut b = GamePlayer::new(&scene).unwrap().unwrap();
        for _ in 0..120 {
            a.advance(1. / 60., 180., [1., 1.], false, true, false)
                .unwrap();
        }
        for _ in 0..240 {
            b.advance(1. / 120., 180., [1., 1.], false, true, false)
                .unwrap();
        }
        assert!(a.position.sub(b.position).length() < 1e-5);
        assert_eq!(a.successful_steps, b.successful_steps);
        assert!(a
            .advance(f64::NAN, 180., [0., 0.], false, true, false)
            .is_err());
        assert!(a.advance(-1., 180., [0., 0.], false, true, false).is_err());
        let steps = a.successful_steps;
        a.advance(1., 180., [1., 1.], false, true, true).unwrap();
        assert_eq!(
            a.successful_steps, steps,
            "Stalled clock must not catch up an unbounded simulation"
        );
    }
}
