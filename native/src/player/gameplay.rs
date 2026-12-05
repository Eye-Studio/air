//! Game player state; the native Jolt owner alone integrates contacts/gravity.
#[cfg(feature = "native-jolt")]
use super::MoveInput;
use super::{animation::AnimationState, PlayerController, RADIUS};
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
    body: Option<(Vec3, f64)>,
    #[cfg(feature = "native-jolt")]
    world: crate::physics::jolt::JoltWorld,
    #[cfg(feature = "native-jolt")]
    scene: crate::physics::jolt::SceneDesc,
    previous_spheres: Vec<Vec3>,
}
impl GamePlayer {
    pub fn new(scene: &ActiveScene) -> Result<Option<Self>, String> {
        if scene.kind() == crate::scene::GameSceneKind::Rocket {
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
                JoltCapacityBudget, JoltWorld, OrientedBoxDesc, PlanetBodyDesc, RingShellDesc,
                SceneDesc, SphereDesc, Vec3f64, DEFAULT_MAX_BODIES, DESIGN_BODY_HEADROOM,
                RING_STATIC_CHUNK_RESERVE,
            };
            let (authored_boxes, authored_spheres, box_physics, sphere_physics, collider_roles) =
                match scene {
                    ActiveScene::Planet(p) => (
                        &p.boxes,
                        &p.spheres,
                        &p.box_physics,
                        &p.sphere_physics,
                        &p.collider_roles,
                    ),
                    ActiveScene::LabRoom(p) => (
                        &p.boxes,
                        &p.spheres,
                        &p.box_physics,
                        &p.sphere_physics,
                        &p.collider_roles,
                    ),
                };
            if authored_spheres.len() != sphere_physics.len()
                || authored_boxes.len() != box_physics.len()
                || authored_boxes.len() != collider_roles.len()
            {
                return Err("Authored physics metadata must match render geometry counts".into());
            }
            let camera = scene.default_camera();
            let basis = camera.basis_for_scene(scene);
            let body = match scene {
                ActiveScene::Planet(p) => Some((p.body_center, p.body_radius)),
                ActiveScene::LabRoom(_) => None,
            };
            let up = body.map_or(Vec3::new(0., 1., 0.), |(center, _)| {
                Vec3::body_up(camera.pos, center)
            });
            let forward = basis
                .forward
                .sub(up.scale(basis.forward.dot(up)))
                .normalize();
            let spawn = camera.pos.add(forward.scale(4.));
            let ring = match scene {
                ActiveScene::Planet(p) => p.ring,
                _ => None,
            };
            let surface_player = match scene {
                ActiveScene::Planet(p) => p.surface_player_center(),
                _ => None,
            };
            let terrain = match scene {
                ActiveScene::Planet(p) => p.terrain_packet(),
                _ => None,
            };
            let position = if let ActiveScene::LabRoom(lab) = scene {
                lab.render_origin.add(lab.player_center)
            } else if let Some(center) = surface_player {
                scene.render_origin().add(center)
            } else if let Some(ring) = ring {
                ring.spawn_inside(RADIUS)
            } else if let Some((center, radius)) = body {
                center.add(spawn.sub(center).normalize().scale(radius + RADIUS))
            } else {
                Vec3::new(spawn.x, RADIUS, spawn.z)
            };
            let roles = collider_roles.iter().map(|r| *r as u64).collect::<Vec<_>>();
            let world_point = |p: [f32; 3]| {
                let p = scene
                    .render_origin()
                    .add(Vec3::new(p[0] as f64, p[1] as f64, p[2] as f64));
                Vec3f64::new(p.x, p.y, p.z)
            };
            let boxes: Vec<_> = authored_boxes
                .iter()
                .zip(box_physics.iter())
                .map(|(b, phys)| OrientedBoxDesc {
                    center: world_point(b.center),
                    axis_x: b.axis_x.map(f64::from),
                    axis_y: b.axis_y.map(f64::from),
                    axis_z: b.axis_z.map(f64::from),
                    half: b.half,
                    friction: phys.friction,
                    restitution: phys.restitution,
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
            spheres.extend(
                authored_spheres
                    .iter()
                    .zip(sphere_physics.iter())
                    .map(|(s, phys)| SphereDesc {
                        center: world_point(s.center),
                        velocity: [0.; 3],
                        radius: s.radius,
                        mass: phys.mass,
                        friction: phys.friction,
                        restitution: phys.restitution,
                    }),
            );
            let render_anchor = scene.render_origin();
            let support_terrain = usize::from(terrain.is_some());
            let ring_static_chunks = if ring.is_some() {
                RING_STATIC_CHUNK_RESERVE
            } else {
                0
            };
            // Planet-tangent ground may appear with radial gravity / terrain exterior.
            let mut design_headroom = usize::from(body.is_some() && (terrain.is_some() || ring.is_none()));
            let demand = boxes
                .len()
                .saturating_add(spheres.len())
                .saturating_add(support_terrain)
                .saturating_add(ring_static_chunks)
                .saturating_add(design_headroom);
            if demand > DEFAULT_MAX_BODIES as usize {
                design_headroom = design_headroom.saturating_add(DESIGN_BODY_HEADROOM);
            }
            let capacity = JoltCapacityBudget {
                authored_boxes: boxes.len(),
                spheres: spheres.len(),
                support_terrain,
                ring_static_chunks,
                design_headroom,
            }
            .max_bodies();
            let scene = SceneDesc {
                boxes,
                spheres,
                gravity: 9.81,
                scene_revision: 1,
            };
            let mut world = JoltWorld::create_with_capacity(capacity)?;
            if let Some(p) = terrain {
                use crate::scene::surface_packets::contract::terrain as t;
                let vector =
                    |offset| [p[offset] as f64, p[offset + 1] as f64, p[offset + 2] as f64];
                // Terrain and props share the authored render anchor, not the player spawn.
                let origin = render_anchor.add(Vec3::new(
                    p[t::HDR_ORIGIN_X] as f64,
                    p[t::HDR_ORIGIN_Y] as f64,
                    p[t::HDR_ORIGIN_Z] as f64,
                ));
                world.configure_terrain(Some(crate::physics::jolt::TerrainHeightfieldDesc {
                    origin: Vec3f64::new(origin.x, origin.y, origin.z),
                    east: vector(t::HDR_EAST_X),
                    up: vector(t::HDR_UP_X),
                    south: vector(t::HDR_SOUTH_X),
                    cells: p[t::HDR_CELLS] as usize,
                    spacing: p[t::HDR_SPACING] as f64,
                    min_x: p[t::HDR_MIN_X] as f64,
                    min_z: p[t::HDR_MIN_Z] as f64,
                    heights: p[t::HEADER_FLOATS..].to_vec(),
                }))?;
            }
            if let Some((center, radius)) = body {
                world.configure_radial_gravity(
                    PlanetBodyDesc {
                        center: Vec3f64::new(center.x, center.y, center.z),
                        radius,
                    },
                    scene.gravity,
                )?;
            }
            if let Some(ring) = ring {
                world.configure_ring(Some(RingShellDesc {
                    center: Vec3f64::new(ring.center.x, ring.center.y, ring.center.z),
                    major_radius: ring.major_radius,
                    tube_radius: ring.tube_radius,
                }))?;
            }
            world.rebuild_scene(&scene, Vec3f64::new(position.x, position.y, position.z))?;
            world.set_player_index(0)?;
            world.set_static_roles(&roles)?;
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
                body,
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
                    self.body.map(|(center, _)| center),
                    yaw,
                    axes[1],
                    axes[0],
                    sprint,
                    controlled,
                );
                self.velocity = self.controller.locomotion(self.velocity, input, STEP);
                let gravity = self.local_gravity();
                let just_jumped = self.pending_jump
                    && self
                        .controller
                        .try_jump(&mut self.velocity, input.up, gravity, 1.);
                self.pending_jump = false;
                self.world.set_sphere_velocity(0, self.velocity.as_f32());
                self.world.step_scene(&self.scene, STEP as f32, 1)?;
                self.successful_steps += 1;
                let state = self.world.sphere_state(0);
                for i in 0..self.world.sphere_count() {
                    let result = self.world.sphere_state(i);
                    if result.position.to_array().iter().any(|v| !v.is_finite())
                        || result.velocity.iter().any(|v| !v.is_finite())
                    {
                        return Err(format!("Nonfinite Jolt body result: {i}"));
                    }
                }
                self.position = Vec3::new(state.position.x, state.position.y, state.position.z);
                self.velocity = Vec3::new(
                    state.velocity[0] as f64,
                    state.velocity[1] as f64,
                    state.velocity[2] as f64,
                );
                // Support classification only: never alters the solver's position/velocity.
                let up = self.up();
                let radial_speed = self.velocity.dot(up);
                let supported = |b: &crate::physics::jolt::OrientedBoxDesc| {
                    let gap = sphere_obb_separation(state.position, RADIUS, b);
                    gap.signed_distance <= 0.035
                        && gap.signed_distance >= -0.05
                        && gap
                            .normal
                            .dot(crate::physics::jolt::Vec3f64::new(up.x, up.y, up.z))
                            > 0.35
                };
                self.controller.grounded = radial_speed <= 0.45
                    && (self.scene.boxes.iter().any(supported)
                        || self
                            .world
                            .terrain_support(state.position, RADIUS)
                            .is_some_and(|(gap, normal)| {
                                gap >= -0.05
                                    && gap <= 0.035
                                    && normal
                                        .dot(crate::physics::jolt::Vec3f64::new(up.x, up.y, up.z))
                                        > 0.35
                            })
                        || self
                            .world
                            .planet_ground_box()
                            .as_ref()
                            .is_some_and(supported)
                        || self.world.ring_support(state.position, RADIUS).is_some_and(
                            |(gap, normal)| {
                                gap <= 0.035
                                    && gap >= -0.05
                                    && normal
                                        .dot(crate::physics::jolt::Vec3f64::new(up.x, up.y, up.z))
                                        > 0.35
                            },
                        ));
                if !self.controller.grounded && radial_speed <= 0.45 {
                    self.controller.grounded = (1..self.world.sphere_count()).any(|i| {
                        let other = self.world.sphere_state(i);
                        let delta = state.position.sub(other.position);
                        let distance = delta.length();
                        let gap = distance - RADIUS - f64::from(self.scene.spheres[i].radius);
                        gap.abs() < 0.035
                            && distance > 1e-8
                            && (delta.x * up.x + delta.y * up.y + delta.z * up.z) / distance > 0.62
                    });
                }
                self.visual_forward = self
                    .controller
                    .update_facing(self.velocity, input)
                    .normalize();
                self.visual_forward = self
                    .visual_forward
                    .sub(up.scale(self.visual_forward.dot(up)))
                    .normalize();
                let horizontal = self.velocity.sub(up.scale(radial_speed)).length();
                let clip = self.animation.advance(
                    STEP,
                    self.controller.grounded,
                    input.has_input(),
                    sprint,
                    radial_speed,
                    horizontal,
                    just_jumped,
                );
                self.mixer.advance(clip, STEP);
                self.accumulator -= STEP;
            }
            Ok(())
        }
    }

    pub fn up(&self) -> Vec3 {
        self.body.map_or(Vec3::new(0., 1., 0.), |(center, _)| {
            Vec3::body_up(self.position, center)
        })
    }

    #[cfg(feature = "native-jolt")]
    fn local_gravity(&self) -> f64 {
        self.body.map_or(9.81, |(center, radius)| {
            let ratio = radius / self.position.sub(center).length();
            9.81 * ratio * ratio
        })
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
                feet: self.position.sub(self.up().scale(RADIUS)),
                up: self.up(),
                forward: self.visual_forward,
                samples: self.mixer.samples(),
            },
            spheres: self.spheres(),
            previous_spheres: self.previous_spheres.clone(),
        }
    }

    #[cfg(feature = "native-jolt")]
    pub fn jolt_max_bodies(&self) -> u32 {
        self.world.max_bodies()
    }

    #[cfg(feature = "native-jolt")]
    pub fn jolt_authored_static_count(&self) -> usize {
        self.world.authored_static_count()
    }

    #[cfg(feature = "native-jolt")]
    pub(crate) fn replace_etopo_contact_terrain(
        &mut self,
        terrain: crate::physics::jolt::TerrainHeightfieldDesc,
    ) -> Result<(), String> {
        self.world.replace_terrain_in_place(terrain)
    }

    #[cfg(feature = "native-jolt")]
    pub fn sphere_velocity_world(&self) -> Vec3 {
        let v = self.world.sphere_state(0).velocity;
        Vec3::new(v[0] as f64, v[1] as f64, v[2] as f64)
    }

    #[cfg(feature = "native-jolt")]
    pub(crate) fn etopo_contact_support_gap(&self) -> Option<f64> {
        let player = self.world.sphere_state(0);
        self.world.terrain_support(player.position, RADIUS).map(|support| support.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(feature = "native-jolt")]
    #[test]
    fn etopo_contact_stream_two_overlap_handoff_preserves_body_state() {
        use crate::scene::earth::etopo_contact_stream::{
            apply_prepared_to_planet, prepare_patch, EtopoContactStream, PATCH_SPACING_M,
        };
        let scene = ActiveScene::Planet(crate::scene::PlanetScene::etopo_qa_spawn("23,179.999").unwrap());
        let mut player = GamePlayer::new(&scene).unwrap().unwrap();
        let ActiveScene::Planet(mut planet) = scene else {
            unreachable!()
        };
        let velocity_before = player.sphere_velocity_world();
        let position_before = player.world.sphere_state(0).position;
        let gap_before = player.world.terrain_support(position_before, RADIUS).unwrap().0;
        let mut stream = EtopoContactStream::begin(&planet, 1).unwrap();
        let shift = PATCH_SPACING_M * 10.0;
        let focus = stream
            .contact_center()
            .add(crate::math::Vec3::new(shift, 0.0, 0.0));
        let patch_a = prepare_patch(
            1,
            planet.body_center,
            planet.render_origin,
            focus,
            planet.prepared_global_relief().unwrap().clone(),
            None,
        )
        .unwrap();
        stream.stage_test_patch(patch_a.clone(), false);
        let handoff =
            stream.take_publishable(focus).expect("first overlap publication");
        let planet_scene = ActiveScene::Planet(planet);
        player
            .replace_etopo_contact_terrain(handoff.jolt.clone())
            .unwrap();
        let ActiveScene::Planet(mut planet) = planet_scene else {
            unreachable!()
        };
        apply_prepared_to_planet(&mut planet, &handoff);
        stream.acknowledge_publication(&handoff);
        let focus_b = handoff
            .contact_center
            .add(crate::math::Vec3::new(shift * 0.5, 0.0, 0.0));
        let patch_b = prepare_patch(
            1,
            planet.body_center,
            planet.render_origin,
            focus_b,
            planet.prepared_global_relief().unwrap().clone(),
            None,
        )
        .unwrap();
        stream.stage_test_patch(patch_b.clone(), false);
        let handoff_b = stream.take_publishable(focus_b).expect("second overlap");
        let planet_scene = ActiveScene::Planet(planet);
        player
            .replace_etopo_contact_terrain(handoff_b.jolt.clone())
            .unwrap();
        let velocity_after = player.sphere_velocity_world();
        assert!(
            velocity_before.sub(velocity_after).length() < 0.05,
            "overlap handoff must not reset velocity"
        );
        let pos = player.world.sphere_state(0).position;
        let gap = player
            .world
            .terrain_support(crate::physics::jolt::Vec3f64::new(pos.x, pos.y, pos.z), RADIUS)
            .unwrap()
            .0;
        assert!(pos.sub(position_before).length() < 1e-6);
        assert!((gap - gap_before).abs() < 0.03, "gap changed from {gap_before} to {gap}");
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn etopo_contact_walk_qa_log_records_fine_crossing_and_recenter() {
        use crate::scene::earth::etopo_contact_stream::{
            prepare_patch, EtopoContactStream, PATCH_SPACING_M,
        };
        let planet = crate::scene::PlanetScene::etopo_qa_spawn("23,179.999").unwrap();
        let mut stream = EtopoContactStream::begin(&planet, 1).unwrap();
        let focus = stream
            .contact_center()
            .add(crate::math::Vec3::new(PATCH_SPACING_M * 12.0, 0.0, 0.0));
        let patch = prepare_patch(
            1,
            planet.body_center,
            planet.render_origin,
            focus,
            planet.prepared_global_relief().unwrap().clone(),
            None,
        )
        .unwrap();
        stream.stage_test_patch(patch.clone(), true);
        let handoff = stream.take_publishable(focus).expect("candidate");
        stream.acknowledge_publication(&handoff);
        assert!(
            stream
                .qa_log
                .iter()
                .any(|line| line.contains("local recenter")),
            "walk QA log must record recenter: {:?}",
            stream.qa_log
        );
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn earth_site_player_uses_shared_terrain_packet_for_jolt() {
        let planet = crate::scene::PlanetScene::etopo_qa_spawn("23,179.999").unwrap();
        let scene = ActiveScene::Planet(planet);
        let mut player = GamePlayer::new(&scene).unwrap().unwrap();
        assert_eq!(player.scene.boxes.len(), 0);
        assert_eq!(player.jolt_authored_static_count(), 0);
        for _ in 0..240 {
            player
                .advance(1. / 120., 0., [0., 0.], false, true, false)
                .unwrap();
        }
        assert!(player.controller.grounded);
        let gap = player
            .world
            .terrain_support(
                crate::physics::jolt::Vec3f64::new(
                    player.position.x,
                    player.position.y,
                    player.position.z,
                ),
                RADIUS,
            )
            .unwrap()
            .0;
        assert!(gap.abs() < 0.02, "earth-site Jolt gap {gap}");
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn embedded_etopo_contact_rest_matches_radial_relief_near_equator() {
        use crate::physics::{
            etopo_contact::{build_etopo_contact_patch, pack_contact_patch},
            jolt::{JoltWorld, PlanetBodyDesc, SceneDesc, SphereDesc, Vec3f64},
        };
        use crate::scene::surface_packets::jolt_heightfield;
        use crate::world::default_relief::load_default_relief;
        let radius = 6_371_000.0;
        let field = load_default_relief(radius).unwrap();
        let height = |p: Vec3f64| {
            let lat = p.y.atan2(p.x.hypot(p.z)).to_degrees();
            let lon = p.x.atan2(p.z).to_degrees();
            f64::from(field.coarse_height_at(lat, lon).unwrap())
        };
        let up = Vec3f64::new(0.0, 0.0, 1.0);
        let anchor = Vec3::new(0.0, 0.0, radius + f64::from(field.coarse_height_at(0.0, 0.0).unwrap()));
        let origin = Vec3f64::new(anchor.x, anchor.y, anchor.z);
        let patch = build_etopo_contact_patch(
            &field,
            Vec3f64::new(0.0, 0.0, 0.0),
            origin,
            8,
            32.0,
        )
        .unwrap();
        let packed = pack_contact_patch(&patch, origin).unwrap();
        let terrain = jolt_heightfield(&packed, anchor).unwrap();
        let start = origin.add(Vec3f64::new(14.0, -11.0, 5.0));
        let scene = SceneDesc {
            boxes: vec![],
            spheres: vec![SphereDesc {
                center: start,
                velocity: [0.0; 3],
                radius: RADIUS as f32,
                mass: 80.0,
                friction: 0.8,
                restitution: 0.0,
            }],
            gravity: 9.81,
            scene_revision: 1,
        };
        let mut world = JoltWorld::create().unwrap();
        world
            .configure_radial_gravity(
                PlanetBodyDesc {
                    center: Vec3f64::new(0.0, 0.0, 0.0),
                    radius,
                },
                scene.gravity,
            )
            .unwrap();
        world.configure_terrain(Some(terrain)).unwrap();
        world.rebuild_scene(&scene, start).unwrap();
        world.set_player_index(0).unwrap();
        for _ in 0..600 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        assert!(!world.planet_ground_included());
        let resting = world.sphere_state(0).position;
        let (gap, normal) = world
            .terrain_support(resting, f64::from(RADIUS as f32))
            .unwrap();
        assert!(gap.abs() < 0.01, "Jolt ETOPO mesh gap={gap}");
        let contact = resting.sub(normal.scale(f64::from(RADIUS as f32)));
        assert!((contact.length() - radius - height(contact)).abs() < 0.05);
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn real_shared_forest_player_keeps_trunks_and_walks_on_planet() {
        use crate::physics::jolt::{
            JoltCapacityBudget, DEFAULT_MAX_BODIES, DESIGN_BODY_HEADROOM,
        };
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Forest);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        assert_eq!(p.boxes.len(), 3264);
        assert!(p.terrain_packet().is_some());
        let budget = JoltCapacityBudget {
            authored_boxes: 3264,
            spheres: 1,
            support_terrain: 1,
            ring_static_chunks: 0,
            design_headroom: 1 + DESIGN_BODY_HEADROOM,
        };
        assert_eq!(budget.max_bodies(), 3275);
        assert!(budget.max_bodies() > DEFAULT_MAX_BODIES);
        let mut player = GamePlayer::new(&scene).unwrap().unwrap();
        assert_eq!(player.scene.boxes.len(), 3264);
        assert_eq!(player.jolt_authored_static_count(), 3264);
        assert_eq!(player.scene.spheres.len(), 1);
        assert_eq!(player.jolt_max_bodies(), 3275);
        let start = p.render_origin.add(p.surface_player_center().unwrap());
        assert!(player.position.sub(start).length() < 1e-6);
        for _ in 0..120 {
            player
                .advance(1. / 120., 0., [0., 0.], false, true, false)
                .unwrap();
        }
        assert!(player.controller.grounded);
        assert!(
            (player.position.sub(p.body_center).length() - p.body_radius - RADIUS).abs() < 0.005
        );
        assert_eq!(player.jolt_authored_static_count(), 3264);
    }
    #[cfg(feature = "native-jolt")]
    #[test]
    fn real_shared_lake_player_uses_authored_spawn_and_bottom_contacts() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Lake);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        let lake = p.lake.as_ref().unwrap();
        let mut player = GamePlayer::new(&scene).unwrap().unwrap();
        assert!(
            player
                .position
                .sub(p.render_origin.add(lake.player_center))
                .length()
                < 1e-6
        );
        assert!(!player.world.planet_ground_included());
        for _ in 0..240 {
            player
                .advance(1. / 120., 0., [0., 0.], false, true, false)
                .unwrap();
        }
        assert!(player.controller.grounded);
        assert!(
            player
                .world
                .terrain_support(
                    crate::physics::jolt::Vec3f64::new(
                        player.position.x,
                        player.position.y,
                        player.position.z
                    ),
                    RADIUS
                )
                .unwrap()
                .0
                .abs()
                < 0.008
        );
        let start = player.position;
        for _ in 0..1800 {
            player
                .advance(1. / 120., 0., [0., 1.], false, true, false)
                .unwrap();
        }
        assert!(player.position.sub(start).length() > 10.);
        assert!(!player.world.planet_ground_included());
        let (gap, _) = player
            .world
            .terrain_support(
                crate::physics::jolt::Vec3f64::new(
                    player.position.x,
                    player.position.y,
                    player.position.z,
                ),
                RADIUS,
            )
            .unwrap();
        assert!(gap.abs() < 0.02, "bottom gap {gap}");
        assert!(
            player.position.sub(p.body_center).length() < p.body_radius - 1.,
            "must descend into basin, not walk on invisible water floor"
        );
    }
    #[test]
    fn unavailable_scene_or_feature_never_fakes_jolt_player() {
        #[cfg(not(feature = "native-jolt"))]
        for kind in [
            crate::scene::GameSceneKind::Planet,
            crate::scene::GameSceneKind::LabRoom,
            crate::scene::GameSceneKind::Orbit,
        ] {
            assert!(GamePlayer::new(&ActiveScene::new(kind)).unwrap().is_none());
        }
    }
    #[cfg(feature = "native-jolt")]
    #[test]
    fn real_orbit_player_rests_and_moves_inside_shared_shell() {
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Orbit);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        let ring = p.ring.unwrap();
        let tube_distance = |position: Vec3| {
            let d = position.sub(ring.center);
            (d.x.hypot(d.z) - ring.major_radius).hypot(d.y)
        };
        let mut player = GamePlayer::new(&scene).unwrap().unwrap();
        assert!(tube_distance(player.position) + RADIUS < ring.tube_radius);
        assert!(!player.world.planet_ground_included());
        for _ in 0..240 {
            player
                .advance(1. / 120., 90., [0., 0.], false, true, false)
                .unwrap();
        }
        assert!(player.controller.grounded);
        assert!((tube_distance(player.position) + RADIUS - ring.tube_radius).abs() < 0.007);
        let start = player.position;
        let before = tube_distance(player.position);
        player
            .advance(1. / 120., 90., [0., 0.], false, true, true)
            .unwrap();
        let mut rise = 0f64;
        for _ in 0..180 {
            player
                .advance(1. / 120., 90., [0., 0.], false, true, false)
                .unwrap();
            rise = rise.max(before - tube_distance(player.position));
        }
        assert!((0.35..0.55).contains(&rise), "orbit jump {rise}");
        for _ in 0..6000 {
            player
                .advance(1. / 120., 90., [0., 1.], true, true, false)
                .unwrap();
            assert!(
                tube_distance(player.position) + RADIUS < ring.tube_radius + 0.01,
                "Actor left actual shell at {:?}",
                player.position
            );
        }
        assert!(player.position.sub(start).length() > 200.);
        assert!(player.world.rebuild_count() > 1);
        assert!(!player.world.planet_ground_included());
        let snapshot = player.snapshot();
        assert!((tube_distance(snapshot.character.feet) - ring.tube_radius).abs() < 0.01);
        assert_eq!(snapshot.spheres.len(), 0);
    }
    #[cfg(feature = "native-jolt")]
    #[test]
    fn real_planet_player_radial_rest_jump_walk_rebase_and_translation() {
        for translation in [Vec3::ZERO, Vec3::new(1e12, -1e12, 1e12)] {
            let mut scene = ActiveScene::new(crate::scene::GameSceneKind::Planet);
            let ActiveScene::Planet(p) = &mut scene else {
                unreachable!()
            };
            p.body_center = p.body_center.add(translation);
            p.render_origin = p.render_origin.add(translation);
            // This locomotion fixture starts on an unobstructed DEM sample;
            // the authored game spawn is inside the house and must hit its walls.
            let d=p.terrain_packet().unwrap();
            use crate::scene::surface_packets::contract::terrain as t;
            let v=|i|Vec3::new(d[i] as f64,d[i+1] as f64,d[i+2] as f64);
            let up=v(t::HDR_UP_X);
            let sample=v(t::HDR_ORIGIN_X).add(v(t::HDR_EAST_X).scale(-25.))
                .add(v(t::HDR_SOUTH_X).scale(-25.)).add(up.scale(30.));
            let gap=p.ground_clearance(sample).unwrap().0;
            p.terrain.as_mut().unwrap().player_center=sample.sub(up.scale(gap-RADIUS));
            let (center, radius) = (p.body_center, p.body_radius);
            let mut player = GamePlayer::new(&scene).unwrap().unwrap();
            let altitude = |position: Vec3| position.sub(center).length() - radius;
            let terrain_gap = |player: &GamePlayer, position: Vec3, radius: f64| {
                player
                    .world
                    .terrain_support(
                        crate::physics::jolt::Vec3f64::new(position.x, position.y, position.z),
                        radius,
                    )
                    .unwrap()
                    .0
            };
            for _ in 0..240 {
                player
                    .advance(1. / 120., 0., [0., 0.], false, true, false)
                    .unwrap();
            }
            assert!(player.controller.grounded);
            assert!(terrain_gap(&player, player.position, RADIUS).abs() < 0.004);
            assert!(!player.world.planet_ground_included());
            let base = altitude(player.position);
            player
                .advance(1. / 120., 0., [0., 0.], false, true, true)
                .unwrap();
            assert!(player.velocity.dot(player.up()) > 2.);
            assert!(!player.controller.grounded);
            let mut peak = altitude(player.position);
            for i in 0..180 {
                player
                    .advance(1. / 120., 0., [0., 0.], false, true, i == 10)
                    .unwrap();
                peak = peak.max(altitude(player.position));
            }
            assert!(
                (0.35..0.55).contains(&(peak - base)),
                "radial jump {}",
                peak - base
            );
            assert!(player.controller.grounded);
            let start = player.position;
            let rebuilds = player.world.rebuild_count();
            // Walk away from the actual house wall, staying inside the 512m DEM.
            for _ in 0..3600 {
                player
                    .advance(1. / 120., 0., [-1., 0.], true, true, false)
                    .unwrap();
            }
            assert!(player.position.sub(start).length() > 120.,"DEM travel {}",player.position.sub(start).length());
            assert!(
                player.world.rebuild_count() > rebuilds,
                "must exercise local origin refresh"
            );
            assert!(
                terrain_gap(&player, player.position, RADIUS).abs() < 0.005,
                "radial surface rest {}",
                altitude(player.position)
            );
            let snapshot = player.snapshot();
            assert!(snapshot.character.up.dot(player.up()) > 0.999999);
            assert!(snapshot.character.forward.dot(snapshot.character.up).abs() < 1e-9);
            assert!(terrain_gap(&player, snapshot.character.feet, 0.).abs() < 0.005);
            assert_eq!(snapshot.spheres.len(), scene.to_gpu().sphere_count as usize);
            println!(
                "planet translation {:?}, jump {:.4}m, travel {:.3}m, rest {:.6}m, rebuilds {}",
                translation,
                peak - base,
                player.position.sub(start).length(),
                altitude(player.position),
                player.world.rebuild_count()
            );
        }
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
    fn planet_and_lake_scene_desc_maps_authored_prop_physics() {
        for kind in [
            crate::scene::GameSceneKind::Planet,
            crate::scene::GameSceneKind::Lake,
        ] {
            let scene = ActiveScene::new(kind);
            let ActiveScene::Planet(p) = &scene else {
                unreachable!()
            };
            let player = GamePlayer::new(&scene).unwrap().unwrap();
            assert_eq!(player.scene.spheres[0].mass, 80.);
            assert_eq!(player.scene.spheres[0].friction, 0.);
            assert_eq!(player.scene.spheres[0].restitution, 0.);
            assert_eq!(player.scene.spheres.len(), p.spheres.len() + 1);
            assert_eq!(player.scene.boxes.len(), p.boxes.len());
            for (desc, phys) in player
                .scene
                .spheres
                .iter()
                .skip(1)
                .zip(p.sphere_physics.iter())
            {
                assert_eq!(desc.mass, phys.mass);
                assert_eq!(desc.friction, phys.friction);
                assert_eq!(desc.restitution, phys.restitution);
            }
            for (desc, phys) in player.scene.boxes.iter().zip(p.box_physics.iter()) {
                assert_eq!(desc.friction, phys.friction);
                assert_eq!(desc.restitution, phys.restitution);
            }
            assert!(p
                .box_physics
                .iter()
                .all(|phys| (phys.friction - 0.28).abs() < 1e-6
                    && (phys.restitution - 0.35).abs() < 1e-6));
            assert!(p.sphere_physics.iter().any(|phys| phys.restitution > 0.5));
        }
        let lab = ActiveScene::new(crate::scene::GameSceneKind::LabRoom);
        let lab_player = GamePlayer::new(&lab).unwrap().unwrap();
        let ActiveScene::LabRoom(source) = &lab else {
            unreachable!()
        };
        assert_eq!(
            lab_player.jolt_max_bodies(),
            crate::physics::jolt::DEFAULT_MAX_BODIES
        );
        assert!(
            lab_player
                .position
                .sub(source.render_origin.add(source.player_center))
                .length()
                < 1e-10
        );
        assert_eq!(lab_player.scene.spheres.len(), source.spheres.len() + 1);
        for (body, physical) in lab_player
            .scene
            .spheres
            .iter()
            .skip(1)
            .zip(&source.sphere_physics)
        {
            assert_eq!(body.mass, physical.mass);
            assert_eq!(body.friction, physical.friction);
            assert_eq!(body.restitution, physical.restitution);
        }
        for (body, physical) in lab_player.scene.boxes.iter().zip(&source.box_physics) {
            assert_eq!(body.friction, physical.friction);
            assert_eq!(body.restitution, physical.restitution);
        }
    }
    #[cfg(feature = "native-jolt")]
    #[test]
    fn authored_prop_restitution_changes_actual_jolt_bounce() {
        let bounce = |inelastic: bool| {
            let mut scene = ActiveScene::new(crate::scene::GameSceneKind::Planet);
            let ActiveScene::Planet(p) = &mut scene else {
                unreachable!()
            };
            let index = p
                .sphere_physics
                .iter()
                .position(|v| v.restitution > 0.7)
                .unwrap();
            p.spheres.swap(0, index);
            p.sphere_physics.swap(0, index);
            p.spheres.truncate(1);
            p.sphere_physics.truncate(1);
            p.boxes.clear();
            p.box_physics.clear();
            p.collider_roles.clear();
            let up = Vec3::body_up(p.render_origin, p.body_center);
            let (east, _) = Vec3::tangent_basis(up);
            p.spheres[0].center = east.scale(20.).add(up.scale(6.)).as_f32();
            if inelastic {
                p.sphere_physics[0].restitution = 0.;
            }
            let mut player = GamePlayer::new(&scene).unwrap().unwrap();
            let mut falling = false;
            let mut rebound = 0f64;
            for _ in 0..360 {
                player
                    .advance(1. / 120., 0., [0., 0.], false, false, false)
                    .unwrap();
                let state = player.world.sphere_state(1);
                let vertical = Vec3::new(
                    state.velocity[0] as f64,
                    state.velocity[1] as f64,
                    state.velocity[2] as f64,
                )
                .dot(up);
                falling |= vertical < -1.;
                if falling {
                    rebound = rebound.max(vertical);
                }
            }
            assert!(falling, "Prop must actually fall onto the ground");
            rebound
        };
        let elastic = bounce(false);
        let inelastic = bounce(true);
        assert!(
            elastic > 2.,
            "Authored high-rest prop failed to bounce: {elastic}"
        );
        assert!(
            inelastic < 0.2,
            "Zero-rest control unexpectedly bounced: {inelastic}"
        );
    }
    #[cfg(feature = "native-jolt")]
    #[test]
    fn runtime_geometry_metadata_mismatch_is_not_silently_zipped() {
        let mut scene = ActiveScene::new(crate::scene::GameSceneKind::Planet);
        let ActiveScene::Planet(p) = &mut scene else {
            unreachable!()
        };
        p.sphere_physics.pop();
        assert!(GamePlayer::new(&scene).is_err());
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
