//! Game-owned fixed-step launch session, shared kernel and actual source contacts.
#[cfg(feature = "native-jolt")]
use crate::physics::jolt::rocket_pad::{source_contact_cloud, RocketPadContacts};
use crate::scene::rocket_authoring::{RocketAuthoring, RocketFrame};
use air_physics::{
    launch_vehicle::Vec3,
    launch_vehicle_api::RocketFlight,
    rocket_controls::{step_rocket_controls, RocketAttitude, RocketControls},
    rocket_plume::{PlumeConfig, RocketPlume},
};

pub struct GameRocket {
    flight: RocketFlight,
    #[cfg(feature = "native-jolt")]
    pad: RocketPadContacts,
    attitude: RocketAttitude,
    step: f64,
    max_angular_speed: f64,
    accumulator: f64,
    ticks: u64,
    pub running: bool,
    pub throttle: f64,
    pub following: bool,
    pub distance: f64,
    pub steering: bool,
    accepted: RocketFrame,
    fault: bool,
    plume: RocketPlume,
    ground_radius: f64,
    remembered_throttle: f64,
}
fn vector(a: [f64; 3]) -> Vec3 {
    Vec3::new(a[0], a[1], a[2])
}
fn array(v: Vec3) -> [f64; 3] {
    [v.x, v.y, v.z]
}
impl GameRocket {
    #[cfg(not(feature = "native-jolt"))]
    pub fn new() -> Result<Self, String> {
        Err("Rocket requires native-jolt".into())
    }
    #[cfg(feature = "native-jolt")]
    pub fn new() -> Result<Self, String> {
        let authored = RocketAuthoring::shared();
        let flight = authored.flight()?;
        let nominal_thrust = authored.components.chunks_exact(6).map(|c| c[3]).sum();
        let plume = RocketPlume::new(PlumeConfig::new(
            authored.render.nozzles.clone(),
            nominal_thrust,
        ))?;
        let assets = crate::platform::assets::discover()?;
        let packet: serde_json::Value = serde_json::from_slice(
            &assets.read(&authored.render.mesh)?,
        )
        .map_err(|e| e.to_string())?;
        let positions: Vec<f64> = serde_json::from_value(packet["meshes"][0]["positions"].clone())
            .map_err(|e| e.to_string())?;
        let cloud = source_contact_cloud(&positions, authored.contact.pivot)?;
        let pad = RocketPadContacts::new(
            &[cloud],
            authored.contact.mass_kg,
            authored.contact.half_size,
            authored.contact.origin,
            authored.right,
            authored.forward,
        )?;
        let attitude = RocketAttitude {
            right: vector(authored.right),
            forward: vector(authored.forward),
            up: vector(authored.up),
        };
        let columns = [
            array(attitude.right),
            array(attitude.forward),
            array(attitude.up.scale(-1.)),
        ];
        let state = flight
            .snapshot()?
            .try_into()
            .map_err(|_| "Rocket snapshot ABI")?;
        Ok(Self {
            flight,
            pad,
            attitude,
            step: authored.step,
            max_angular_speed: authored.max_angular_speed,
            accumulator: 0.,
            ticks: 0,
            running: false,
            throttle: 0.,
            following: false,
            distance: authored.camera.distance,
            steering: true,
            accepted: RocketFrame {
                state,
                columns,
                seconds: 0.,
                fuel_kg: authored.components.chunks_exact(6).map(|c| c[2]).sum(),
                plume_particles: Vec::new(),
                plume_lights: Vec::new(),
            },
            fault: false,
            plume,
            ground_radius: vector(authored.contact.origin).norm(),
            remembered_throttle: 0.,
        })
    }
    pub fn snapshot(&self) -> RocketFrame {
        self.accepted.clone()
    }
    pub fn adjust_throttle(&mut self, axis: f64, dt: f64) -> Result<(), String> {
        let next=air_physics::rocket_controls_api::step_rocket_throttle(self.throttle, axis, dt)?;
        self.set_throttle_demand(next)?;
        if axis > 0. && self.throttle > 0. {
            self.running = true;
        }
        Ok(())
    }
    pub fn set_throttle_demand(&mut self,value:f64)->Result<(),String> {
        let value=air_physics::rocket_controls_api::step_rocket_throttle(value,0.,0.)?;
        if self.throttle>0. {self.remembered_throttle=self.throttle;}
        self.throttle=value;Ok(())
    }
    pub fn toggle_engine(&mut self) -> Result<(), String> {
        if self.throttle > 0. {
            self.remembered_throttle = self.throttle;
        }
        self.throttle = air_physics::rocket_controls_api::toggle_rocket_throttle(
            self.throttle,
            self.remembered_throttle,
        )?;
        if self.throttle > 0. {
            self.running = true;
        }
        Ok(())
    }
    pub fn refill_propellant(&mut self) -> Result<(), String> {
        if self.fault {
            return Err("Rocket session faulted".into());
        }
        self.flight.refill_propellant()?;
        self.accepted.fuel_kg = self.flight.components().chunks_exact(6).map(|c| c[2]).sum();
        self.accepted.state = self
            .flight
            .snapshot()?
            .try_into()
            .map_err(|_| "Rocket snapshot ABI")?;
        Ok(())
    }
    pub fn advance(
        &mut self,
        seconds: f64,
        pitch: f64,
        yaw: f64,
        space: bool,
        active: bool,
    ) -> Result<(), String> {
        if self.fault {
            return Err("Rocket session faulted".into());
        }
        if !seconds.is_finite() || seconds < 0. {
            return Err("invalid Rocket frame time".into());
        }
        let throttle = if space { 1. } else { self.throttle };
        let command = RocketControls {
            pitch,
            yaw,
            throttle,
        };
        step_rocket_controls(self.attitude, command, 0., self.max_angular_speed)?;
        if !active || seconds > 0.25 {
            self.running = false;
            self.throttle = 0.;
            self.accumulator = 0.;
            self.flight.set_throttle(0.)?;
        } else {
            if space {
                self.running = true;
            }
            let count = if self.running {
                ((self.accumulator + seconds + 1e-12) / self.step).floor() as u32
            } else {
                0
            };
            if count > 30 {
                return Err("Rocket catch-up budget".into());
            }
            let result = (|| -> Result<(), String> {
                self.flight
                    .set_throttle(if self.running { throttle } else { 0. })?;
                for _ in 0..count {
                    let next = step_rocket_controls(
                        self.attitude,
                        command,
                        self.step,
                        self.max_angular_speed,
                    )?
                    .attitude;
                    self.flight
                        .set_direction(next.forward.x, next.forward.y, next.forward.z)?;
                    let before = self.flight.snapshot()?;
                    self.flight.advance(self.step)?;
                    let predicted = self.flight.snapshot()?;
                    let columns = [
                        array(next.right),
                        array(next.forward),
                        array(next.up.scale(-1.)),
                    ];
                    #[cfg(feature = "native-jolt")]
                    if let Some(correction) = self
                        .pad
                        .resolve("vehicle", self.step, &before, &predicted, columns)?
                    {
                        self.flight.apply_contact_correction(
                            &correction.displacement,
                            &correction.delta_velocity,
                        )?;
                    }
                    self.attitude = next;
                    let snapshot = self
                        .flight
                        .snapshot()?
                        .try_into()
                        .map_err(|_| "Rocket snapshot ABI")?;
                    self.plume.advance(
                        self.step,
                        &snapshot,
                        next,
                        [0.; 3],
                        Some(self.ground_radius),
                    )?;
                    self.ticks += 1;
                }
                self.accumulator = if self.running {
                    (self.accumulator + seconds - count as f64 * self.step).max(0.)
                } else {
                    0.
                };
                Ok(())
            })();
            if let Err(error) = result {
                self.fault = true;
                self.running = false;
                return Err(error);
            }
        }
        let state = self
            .flight
            .snapshot()?
            .try_into()
            .map_err(|_| "Rocket snapshot ABI")?;
        // Zero-time refresh removes the flame immediately on cutoff/pause.
        self.plume
            .advance(0., &state, self.attitude, [0.; 3], Some(self.ground_radius))?;
        self.accepted = RocketFrame {
            state,
            columns: [
                array(self.attitude.right),
                array(self.attitude.forward),
                array(self.attitude.up.scale(-1.)),
            ],
            seconds: self.ticks as f64 * self.step,
            fuel_kg: self.flight.components().chunks_exact(6).map(|c| c[2]).sum(),
            plume_particles: self.plume.particles([0.; 3])?,
            plume_lights: self.plume.lights(
                [state[1], state[2], state[3]],
                self.ground_radius,
            )?,
        };
        Ok(())
    }
}

/// CPU-only ignition/contact-vs-flight witnesses for coordinator warm runs (`cfg(test)`).
#[cfg(all(test, feature = "native-jolt"))]
pub mod ignition_altitude_diag {
    use crate::physics::jolt::rocket_pad::RocketPadContacts;
    use crate::scene::rocket_authoring::RocketAuthoring;
    use air_physics::{
        launch_vehicle_api::RocketFlight,
        rocket_controls::{step_rocket_controls, RocketAttitude, RocketControls},
        rocket_plume::{PlumeConfig, RocketPlume},
    };

    pub const WATCH_TICKS: [u64; 4] = [1, 2, 5, 60];

    #[derive(Debug, Clone)]
    pub struct TickDiag {
        pub tick: u64,
        pub com_altitude_m: f64,
        pub radial_velocity_m_s: f64,
        pub first_p0_kernel_alt_m: Option<f64>,
        pub first_p1_kernel_alt_m: Option<f64>,
        pub first_p0_render_alt_m: Option<f64>,
        pub first_p1_render_alt_m: Option<f64>,
        pub contact_disp_m: Option<f64>,
        pub contact_dv_m_s: Option<f64>,
    }

    fn radial_velocity_m_s(pos: [f64; 3], vel: [f64; 3]) -> f64 {
        let r2: f64 = pos.iter().map(|v| v * v).sum();
        if r2 <= 0. {
            return 0.;
        }
        let inv_r = r2.sqrt().recip();
        let ux = pos[0] * inv_r;
        let uy = pos[1] * inv_r;
        let uz = pos[2] * inv_r;
        vel[0] * ux + vel[1] * uy + vel[2] * uz
    }

    fn endpoint_kernel_alt(com: [f64; 3], local: [f64; 3], radius: f64) -> f64 {
        let p = [
            com[0] + local[0],
            com[1] + local[1],
            com[2] + local[2],
        ];
        p.iter().map(|v| v * v).sum::<f64>().sqrt() - radius
    }

    fn endpoint_render_alt(
        body_center: crate::math::Vec3,
        radius: f64,
        vehicle: crate::math::Vec3,
        local: [f64; 3],
    ) -> f64 {
        vehicle
            .add(crate::math::Vec3::new(local[0], local[1], local[2]))
            .sub(body_center)
            .length()
            - radius
    }

    fn plume_first_light_alts(
        snapshot: &[f64; 20],
        body_center: crate::math::Vec3,
        radius: f64,
        plume: &RocketPlume,
        ground_radius: f64,
    ) -> Result<(Option<f64>, Option<f64>, Option<f64>, Option<f64>), String> {
        let lights = plume.lights(
            [snapshot[1], snapshot[2], snapshot[3]],
            ground_radius,
        )?;
        let Some(first) = lights.first() else {
            return Ok((None, None, None, None));
        };
        let com = [snapshot[1], snapshot[2], snapshot[3]];
        let vehicle = body_center.add(crate::math::Vec3::new(com[0], com[1], com[2]));
        Ok((
            Some(endpoint_kernel_alt(com, first.p0, radius)),
            Some(endpoint_kernel_alt(com, first.p1, radius)),
            Some(endpoint_render_alt(body_center, radius, vehicle, first.p0)),
            Some(endpoint_render_alt(body_center, radius, vehicle, first.p1)),
        ))
    }

    fn vec_len3(v: [f64; 3]) -> f64 {
        v.iter().map(|x| x * x).sum::<f64>().sqrt()
    }

    pub struct DualSessions {
        pub contact: Vec<TickDiag>,
        pub bare: Vec<TickDiag>,
    }

    /// Mirrored fixed-step throttle ascent: native pad contacts vs shared kernel only.
    pub fn dual_ignition_sessions() -> Result<DualSessions, String> {
        let authored = RocketAuthoring::shared();
        let step = authored.step;
        let body_center = crate::scene::ActiveScene::new(crate::scene::GameSceneKind::Rocket)
            .body_center_world();
        let radius = authored.body[0];
        let nominal_thrust = authored.components.chunks_exact(6).map(|c| c[3]).sum();
        let command = RocketControls {
            pitch: 0.,
            yaw: 0.,
            throttle: 1.,
        };
        let attitude0 = RocketAttitude {
            right: super::vector(authored.right),
            forward: super::vector(authored.forward),
            up: super::vector(authored.up),
        };

        let mut contact_flight = authored.flight()?;
        let mut bare_flight = authored.flight()?;
        contact_flight.set_throttle(1.)?;
        bare_flight.set_throttle(1.)?;

        let mut pad = {
            let assets = crate::platform::assets::discover()?;
            let packet: serde_json::Value = serde_json::from_slice(
                &assets.read(&authored.render.mesh)?,
            )
            .map_err(|e| e.to_string())?;
            let positions: Vec<f64> =
                serde_json::from_value(packet["meshes"][0]["positions"].clone())
                    .map_err(|e| e.to_string())?;
            let cloud = crate::physics::jolt::rocket_pad::source_contact_cloud(
                &positions,
                authored.contact.pivot,
            )?;
            RocketPadContacts::new(
                &[cloud],
                authored.contact.mass_kg,
                authored.contact.half_size,
                authored.contact.origin,
                authored.right,
                authored.forward,
            )?
        };

        let mut contact_plume = RocketPlume::new(PlumeConfig::new(
            authored.render.nozzles.clone(),
            nominal_thrust,
        ))?;
        let mut bare_plume = RocketPlume::new(PlumeConfig::new(
            authored.render.nozzles.clone(),
            nominal_thrust,
        ))?;
        let ground_radius = super::vector(authored.contact.origin).norm();

        let mut attitude = attitude0;
        let mut contact_rows = Vec::new();
        let mut bare_rows = Vec::new();
        let mut tick = 0u64;
        let watch = |t: u64| WATCH_TICKS.contains(&t);

        loop {
            tick += 1;
            let frame = step_rocket_controls(attitude, command, step, authored.max_angular_speed)?;
            attitude = frame.attitude;
            let columns = [
                super::array(attitude.right),
                super::array(attitude.forward),
                super::array(attitude.up.scale(-1.)),
            ];

            let sample_contact = watch(tick);
            let sample_bare = watch(tick);
            let mut contact_corr = (None, None);

            if sample_contact || tick <= 60 {
                contact_flight.set_direction(
                    attitude.forward.x,
                    attitude.forward.y,
                    attitude.forward.z,
                )?;
                let before = contact_flight.snapshot()?;
                contact_flight.advance(step)?;
                let predicted = contact_flight.snapshot()?;
                if let Some(correction) = pad
                    .resolve("vehicle", step, &before, &predicted, columns)?
                {
                    contact_corr = (
                        Some(vec_len3(correction.displacement)),
                        Some(vec_len3(correction.delta_velocity)),
                    );
                    contact_flight.apply_contact_correction(
                        &correction.displacement,
                        &correction.delta_velocity,
                    )?;
                }
                let snap = contact_flight
                    .snapshot()?
                    .try_into()
                    .map_err(|_| "Rocket snapshot ABI")?;
                contact_plume.advance(step, &snap, attitude, [0.; 3], Some(ground_radius))?;
                if sample_contact {
                    let pos = [snap[1], snap[2], snap[3]];
                    let vel = [snap[4], snap[5], snap[6]];
                    let (p0_k, p1_k, p0_r, p1_r) = plume_first_light_alts(
                        &snap,
                        body_center,
                        radius,
                        &contact_plume,
                        ground_radius,
                    )?;
                    contact_rows.push(TickDiag {
                        tick,
                        com_altitude_m: snap[15],
                        radial_velocity_m_s: radial_velocity_m_s(pos, vel),
                        first_p0_kernel_alt_m: p0_k,
                        first_p1_kernel_alt_m: p1_k,
                        first_p0_render_alt_m: p0_r,
                        first_p1_render_alt_m: p1_r,
                        contact_disp_m: contact_corr.0,
                        contact_dv_m_s: contact_corr.1,
                    });
                }
            }

            if sample_bare || tick <= 60 {
                bare_flight.set_direction(
                    attitude.forward.x,
                    attitude.forward.y,
                    attitude.forward.z,
                )?;
                bare_flight.advance(step)?;
                let snap = bare_flight
                    .snapshot()?
                    .try_into()
                    .map_err(|_| "Rocket snapshot ABI")?;
                bare_plume.advance(step, &snap, attitude, [0.; 3], Some(ground_radius))?;
                if sample_bare {
                    let pos = [snap[1], snap[2], snap[3]];
                    let vel = [snap[4], snap[5], snap[6]];
                    let (p0_k, p1_k, p0_r, p1_r) = plume_first_light_alts(
                        &snap,
                        body_center,
                        radius,
                        &bare_plume,
                        ground_radius,
                    )?;
                    bare_rows.push(TickDiag {
                        tick,
                        com_altitude_m: snap[15],
                        radial_velocity_m_s: radial_velocity_m_s(pos, vel),
                        first_p0_kernel_alt_m: p0_k,
                        first_p1_kernel_alt_m: p1_k,
                        first_p0_render_alt_m: p0_r,
                        first_p1_render_alt_m: p1_r,
                        contact_disp_m: None,
                        contact_dv_m_s: None,
                    });
                }
            }

            if tick >= 60 {
                break;
            }
        }
        Ok(DualSessions {
            contact: contact_rows,
            bare: bare_rows,
        })
    }

    pub fn log_dual_sessions(dual: &DualSessions) {
        println!("rocket-ignition-diag WATCH_TICKS={WATCH_TICKS:?}");
        for tick in WATCH_TICKS {
            let c = dual
                .contact
                .iter()
                .find(|r| r.tick == tick)
                .expect("contact watch row");
            let b = dual
                .bare
                .iter()
                .find(|r| r.tick == tick)
                .expect("bare watch row");
            println!(
                "tick {tick}: contact alt={:.6} v_rad={:.6} p0/p1 kernel={:?}/{:?} render={:?}/{:?} corr_disp={:?} corr_dv={:?}",
                c.com_altitude_m,
                c.radial_velocity_m_s,
                c.first_p0_kernel_alt_m,
                c.first_p1_kernel_alt_m,
                c.first_p0_render_alt_m,
                c.first_p1_render_alt_m,
                c.contact_disp_m,
                c.contact_dv_m_s,
            );
            println!(
                "tick {tick}: bare    alt={:.6} v_rad={:.6} p0/p1 kernel={:?}/{:?} render={:?}/{:?} d_alt={:.6} d_v_rad={:.6}",
                b.com_altitude_m,
                b.radial_velocity_m_s,
                b.first_p0_kernel_alt_m,
                b.first_p1_kernel_alt_m,
                b.first_p0_render_alt_m,
                b.first_p1_render_alt_m,
                c.com_altitude_m - b.com_altitude_m,
                c.radial_velocity_m_s - b.radial_velocity_m_s,
            );
        }
        let c60 = dual.contact.last().unwrap();
        let b60 = dual.bare.last().unwrap();
        let first_alt_diverge = WATCH_TICKS.iter().copied().find(|&t| {
            dual.contact
                .iter()
                .find(|r| r.tick == t)
                .zip(dual.bare.iter().find(|r| r.tick == t))
                .map(|(c, b)| (c.com_altitude_m - b.com_altitude_m).abs() > 1e-6)
                .unwrap_or(false)
        });
        println!(
            "summary@60: first_divergent_alt_tick={}",
            first_alt_diverge
                .map(|t| t.to_string())
                .unwrap_or_else(|| "none_in_watch_ticks".into())
        );
        println!(
            "summary@60: contact_vs_bare_alt={:.6} render_p0_delta={:.6} kernel_vs_render_p0@contact={:.6}",
            c60.com_altitude_m - b60.com_altitude_m,
            c60
                .first_p0_render_alt_m
                .zip(b60.first_p0_render_alt_m)
                .map(|(c, b)| c - b)
                .unwrap_or(f64::NAN),
            c60
                .first_p0_kernel_alt_m
                .zip(c60.first_p0_render_alt_m)
                .map(|(k, r)| k - r)
                .unwrap_or(f64::NAN),
        );
    }
}

#[cfg(all(test, feature = "native-jolt"))]
mod tests {
    use super::*;
    #[test]
    fn keyboard_throttle_engine_toggle_and_refill_keep_flight_live() {
        let mut game=GameRocket::new().unwrap();
        game.adjust_throttle(1.,0.1).unwrap();assert!((game.throttle-0.09).abs()<1e-12);
        assert!(game.running);game.advance(0.1,0.,0.,false,true).unwrap();
        let before=game.snapshot();assert!(before.fuel_kg<200000.);
        game.toggle_engine().unwrap();assert_eq!(game.throttle,0.);assert!(game.running);
        game.advance(0.,0.,0.,false,true).unwrap();assert_eq!(game.snapshot().state[13],0.);
        assert_eq!(game.snapshot().seconds,before.seconds);
        game.toggle_engine().unwrap();assert!((game.throttle-0.09).abs()<1e-12);
        let position=game.snapshot().state[..10].to_vec();
        game.refill_propellant().unwrap();assert_eq!(game.snapshot().fuel_kg,200000.);
        assert_eq!(game.snapshot().state[..10],position);
        game.adjust_throttle(-1.,0.25).unwrap();assert_eq!(game.throttle,0.);
    }
    #[test]
    fn shared_controls_match_actual_js_reference() {
        let script = r#"import {stepRocketControls} from './engine/game/rocket-flight-controls.mjs';
        let a={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}},out=[];
        for(let i=0;i<256;i++) {const controls={pitch:(i%3)-1,yaw:((i*7)%3)-1,throttle:(i%11)/10},dt=i%13===0?0:1/120;
        a=stepRocketControls(a,controls,dt,{maxAngularSpeed:.25});
        out.push({controls:[controls.pitch,controls.yaw,controls.throttle,dt],expected:[...Object.values(a.forward),...Object.values(a.right),...Object.values(a.up),a.throttle,a.angularSpeed]});}
        process.stdout.write(JSON.stringify(out));"#;
        let output = std::process::Command::new("node")
            .args(["--input-type=module", "-e", script])
            .current_dir(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .parent()
                    .unwrap(),
            )
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let cases: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        let mut previous = RocketAttitude {
            forward: Vec3::new(0., 1., 0.),
            right: Vec3::new(1., 0., 0.),
            up: Vec3::new(0., 0., -1.),
        };
        for case in cases.as_array().unwrap() {
            let c = &case["controls"];
            let frame = step_rocket_controls(
                previous,
                RocketControls {
                    pitch: c[0].as_f64().unwrap(),
                    yaw: c[1].as_f64().unwrap(),
                    throttle: c[2].as_f64().unwrap(),
                },
                c[3].as_f64().unwrap(),
                0.25,
            )
            .unwrap();
            let mut actual = vec![];
            for v in [
                frame.attitude.forward,
                frame.attitude.right,
                frame.attitude.up,
            ] {
                actual.extend(array(v));
            }
            actual.extend([frame.throttle, frame.angular_speed]);
            for (i, value) in actual.iter().enumerate() {
                assert!((value - case["expected"][i].as_f64().unwrap()).abs() < 1e-12);
            }
            previous = frame.attitude;
        }
    }
    #[test]
    fn rocket_scene_uses_authored_camera_and_has_no_player() {
        let scene = crate::scene::ActiveScene::new(crate::scene::GameSceneKind::Rocket);
        let camera = scene.default_camera();
        let authored = RocketAuthoring::shared();
        let target = scene.body_center_world().add(crate::math::Vec3::new(
            authored.state[0],
            authored.state[1],
            authored.state[2],
        ));
        assert!(
            camera
                .basis_for_scene(&scene)
                .forward
                .dot(target.sub(camera.pos).normalize())
                > 1. - 1e-10
        );
        assert_eq!(scene.default_settings().fov, authored.camera.fov as f32);
        assert!(crate::player::gameplay::GamePlayer::new(&scene)
            .unwrap()
            .is_none());
    }
    #[test]
    fn game_rocket_actual_session_launch_pause_and_input_admission() {
        let mut game = GameRocket::new().unwrap();
        let initial = game.snapshot();
        game.advance(0.1, 0., 0., false, true).unwrap();
        assert_eq!(game.snapshot().state, initial.state);
        assert!(game.advance(0.1, 2., 0., true, true).is_err());
        assert_eq!(game.snapshot().state, initial.state);
        for _ in 0..120 {
            game.advance(1. / 120., 0., 0., true, true).unwrap();
        }
        let flown = game.snapshot();
        assert!(flown.state[15] > initial.state[15] + 5.);
        assert!(flown.state[10] < initial.state[10]);
        assert!(flown.plume_particles.iter().any(|p| !p.smoke));
        assert!(flown.plume_particles.iter().any(|p| p.smoke));
        assert!(flown.plume_particles.len() <= 512);
        game.advance(1. / 120., 1., 0., true, true).unwrap();
        assert_ne!(game.snapshot().columns, flown.columns);
        let before_pause = game.snapshot();
        game.advance(1., 0., 0., false, true).unwrap();
        assert!(!game.running);
        assert_eq!(game.snapshot().seconds, before_pause.seconds);
        assert_eq!(game.snapshot().state[13], 0.);
        assert!(!game.snapshot().plume_particles.iter().any(|p| !p.smoke));
        assert!(game.snapshot().plume_lights.is_empty());
        game.advance(1. / 120., 0., 0., true, false).unwrap();
        assert!(!game.running);
    }

    #[test]
    fn shared_plume_lights_follow_cutoff_and_ignition_bounds() {
        let mut game = GameRocket::new().unwrap();
        assert!(game.snapshot().plume_lights.is_empty());
        for _ in 0..60 {
            game.advance(1. / 120., 0., 0., true, true).unwrap();
        }
        let burning = game.snapshot();
        assert!(!burning.plume_lights.is_empty());
        assert!(burning.plume_lights.len() <= 8);
        game.advance(0., 0., 0., false, true).unwrap();
        assert!(game.snapshot().plume_lights.is_empty());
    }

    #[test]
    fn rocket_contact_session_vs_bare_flight_ignition_ticks() {
        let dual = ignition_altitude_diag::dual_ignition_sessions().expect("dual sessions");
        ignition_altitude_diag::log_dual_sessions(&dual);
        for row in &dual.contact {
            assert!(row.com_altitude_m.is_finite() && row.radial_velocity_m_s.is_finite());
        }
    }
}
