//! Native host ownership for the shared cooked astronaut and presented history.
use super::{character_pass::CharacterPass, uniforms::FrameState};
use crate::{
    camera::Camera,
    character::{
        bvh::{Bvh, GpuRefitPlan},
        frame, pose::Pose, Character,
    },
    math::Vec3,
    scene::ActiveScene,
};
use std::time::Instant;

/// Opt-in prepare-phase CPU costs; filled only when profiling is armed.
#[derive(Clone, Copy, Debug, Default)]
pub struct CharacterPrepareProfile {
    pub pose_skin_ms: f64,
    pub raster_pose_ms: f64,
    pub shadow_refit_ms: f64,
}

pub struct NativeCharacter {
    pub pass: CharacterPass,
    mesh: Character,
    pose: Pose,
    pub shadow: Bvh,
    positions: Vec<[f32; 3]>,
    normals: Vec<[f32; 3]>,
    previous_positions: Vec<[f32; 3]>,
    previous_uniforms: Option<[f32; 128]>,
    rest_anchor: [f32; 3],
    feet: Vec3,
    up: Vec3,
    forward: Vec3,
    prepare_profile: Option<CharacterPrepareProfile>,
    gpu_refit_plan: Option<GpuRefitPlan>,
    /// When false, `prepare` skips CPU BVH refit (GPU Forest path after admission).
    cpu_shadow_refit: bool,
}

impl NativeCharacter {
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        let assets = crate::platform::assets::discover()?;
        let mesh = Character::load(&assets.resolve("assets/character/baked-v5")?)?;
        let mut pose = Pose::new(&mesh);
        pose.sample(&mesh, "idle", 0., true)?;
        let (mut positions, mut normals) = (Vec::new(), Vec::new());
        pose.positions_and_normals(&mesh, &mut positions, &mut normals);
        let lo: [f32; 3] =
            std::array::from_fn(|i| positions.iter().map(|p| p[i]).fold(f32::INFINITY, f32::min));
        let hi: [f32; 3] = std::array::from_fn(|i| {
            positions
                .iter()
                .map(|p| p[i])
                .fold(f32::NEG_INFINITY, f32::max)
        });
        let rest_anchor = [
            (lo[0] + hi[0]) * 0.5,
            lo[1] + crate::character::FOOT_GROUND_SINK,
            (lo[2] + hi[2]) * 0.5,
        ];
        let pass = CharacterPass::new(device, &mesh).await?;
        let shadow = Bvh::new(&mesh.positions, &mesh.indices);
        Ok(Self {
            pass,
            mesh,
            pose,
            shadow,
            previous_positions: positions.clone(),
            positions,
            normals,
            previous_uniforms: None,
            rest_anchor,
            feet: Vec3::ZERO,
            up: Vec3::new(0., 1., 0.),
            forward: Vec3::new(0., 0., -1.),
            prepare_profile: None,
            gpu_refit_plan: None,
            cpu_shadow_refit: true,
        })
    }

    /// Opt-in Forest GPU path clears this only after admission; default remains CPU.
    pub fn set_cpu_shadow_refit(&mut self, enabled: bool) {
        self.cpu_shadow_refit = enabled;
    }

    /// Arm opt-in prepare clocks for the next `prepare` call only.
    pub fn arm_prepare_profile(&mut self) {
        self.prepare_profile = Some(CharacterPrepareProfile::default());
    }

    /// Take prepare-phase timings after a profiled `prepare`, if armed.
    pub fn take_prepare_profile(&mut self) -> Option<CharacterPrepareProfile> {
        self.prepare_profile.take()
    }

    pub fn reset_scene(&mut self, scene: &ActiveScene) {
        let camera = scene.default_camera();
        let basis = camera.basis_for_scene(scene);
        match scene {
            ActiveScene::LabRoom(_) => {
                self.up = Vec3::new(0., 1., 0.);
                self.forward = basis
                    .forward
                    .sub(self.up.scale(basis.forward.dot(self.up)))
                    .normalize()
                    .scale(-1.);
                let p = camera.pos.sub(self.forward.scale(4.));
                self.feet = Vec3::new(p.x, 0., p.z);
            }
            ActiveScene::Planet(p) => {
                self.up = Vec3::body_up(camera.pos, p.body_center);
                self.forward = basis
                    .forward
                    .sub(self.up.scale(basis.forward.dot(self.up)))
                    .normalize()
                    .scale(-1.);
                self.feet = p.body_center.add(
                    camera
                        .pos
                        .sub(p.body_center)
                        .sub(self.forward.scale(4.))
                        .normalize()
                        .scale(p.body_radius),
                );
                self.up = Vec3::body_up(self.feet, p.body_center);
            }
        }
        self.previous_uniforms = None;
    }

    pub fn prepare(
        &mut self,
        queue: &wgpu::Queue,
        time: f64,
        camera: &Camera,
        scene: &ActiveScene,
        settings: &FrameState,
        width: u32,
        height: u32,
        reset: bool,
        state: Option<&crate::player::gameplay::CharacterState>,
        sphere_positions: Option<&[Vec3]>,
    ) -> Result<[f32; 128], String> {
        let profiling = self.prepare_profile.is_some();
        let skin_start = profiling.then(Instant::now);
        if let Some(state) = state {
            self.feet = state.feet;
            self.up = state.up;
            self.forward = state.forward;
            self.pose.sample_blended(&self.mesh, &state.samples)?;
        } else {
            self.pose.sample(&self.mesh, "idle", time, true)?;
        }
        self.pose
            .positions_and_normals(&self.mesh, &mut self.positions, &mut self.normals);
        let pose_skin_ms = skin_start
            .map(|start| start.elapsed().as_secs_f64() * 1000.)
            .unwrap_or(0.);

        let raster_start = profiling.then(Instant::now);
        if reset {
            self.previous_uniforms = None;
        }
        let previous = if self.previous_uniforms.is_some() {
            &self.previous_positions
        } else {
            &self.positions
        };
        self.pass
            .upload_pose(queue, &self.positions, &self.normals, previous)?;
        let mut u = [0.; 128];
        u[..16].copy_from_slice(&frame::projection(
            camera.basis_for_scene(scene),
            settings.fov as f64,
            width as f64 / height as f64,
        )?);
        let mut model = frame::model(self.feet, camera.pos, self.up, self.forward)?;
        // Use a stable rest anchor; idle animation must not slide the actor in XZ.
        for k in 0..3 {
            model[12 + k] -= model[k] * self.rest_anchor[0]
                + model[4 + k] * self.rest_anchor[1]
                + model[8 + k] * self.rest_anchor[2];
        }
        u[16..32].copy_from_slice(&model);
        u[32..35].copy_from_slice(&settings.sun_dir);
        let sun = Vec3::new(
            settings.sun_dir[0] as f64,
            settings.sun_dir[1] as f64,
            settings.sun_dir[2] as f64,
        )
        .normalize();
        let anchor =
            self.feet.add(self.up.scale(
                crate::scene::player_shape::RADIUS + crate::scene::player_shape::HEIGHT * 0.55,
            ));
        let visible = crate::scene::visibility::sun_visibility_with_positions(
            scene,
            anchor,
            sun,
            settings.sun_angular_radius as f64,
            sphere_positions,
        )? as f32;
        u[35] = settings.sun_intensity * settings.enable_sun * visible;
        u[36] = 1.;
        u[37] = if scene.use_lab_materials() {
            0.72
        } else {
            0.02 + visible * settings.enable_sun * 0.08
        };
        u[38] = settings.exposure;
        let lights = match scene {
            ActiveScene::LabRoom(s) => &s.line_lights,
            ActiveScene::Planet(s) => &s.line_lights,
        };
        let anchor = self.feet.add(self.up.scale(1.));
        let mut samples: Vec<_> = lights
            .iter()
            .map(|light| {
                let point = |p: [f32; 3]| {
                    scene
                        .render_origin()
                        .add(Vec3::new(p[0] as f64, p[1] as f64, p[2] as f64))
                };
                let a = point(light.p0);
                let delta = point(light.p1).sub(a);
                let t = (anchor.sub(a).dot(delta) / delta.dot(delta).max(1e-12)).clamp(0., 1.);
                let p = a.add(delta.scale(t));
                (p.sub(anchor).length(), p, light)
            })
            .collect();
        samples.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (i, (_, p, light)) in samples.iter().take(3).enumerate() {
            let offset = 40 + i * 8;
            u[offset..offset + 3].copy_from_slice(&p.sub(camera.pos).as_f32());
            u[offset + 3] =
                light.emission * (2. * light.radius / std::f32::consts::PI) * (12. / 1.15);
            u[offset + 4..offset + 7].copy_from_slice(&light.color);
        }
        u[76] = settings.exposure;
        u[77] = settings.aperture;
        u[78] = settings.focus_dist;
        u[112] = width as f32;
        u[113] = height as f32;
        u[115] = settings.focus_dist;
        if let Some(previous) = self.previous_uniforms {
            u[80..96].copy_from_slice(&previous[..16]);
            u[96..112].copy_from_slice(&previous[16..32]);
            u[114] = 1.;
        } else {
            u.copy_within(..16, 80);
            u[96..112].copy_from_slice(&model);
        }
        let raster_pose_ms = raster_start
            .map(|start| start.elapsed().as_secs_f64() * 1000.)
            .unwrap_or(0.);

        // CPU default publishes a full-mesh packet; GPU Forest path skips this after admit.
        let refit_start = profiling.then(Instant::now);
        let shadow_refit_ms = if self.cpu_shadow_refit {
            self.shadow.refit(&self.positions, &self.mesh.uvs, &model);
            refit_start
                .map(|start| start.elapsed().as_secs_f64() * 1000.)
                .unwrap_or(0.)
        } else {
            0.
        };
        // Restore CPU default so a failed GPU publish cannot leave the next frame empty.
        self.cpu_shadow_refit = true;

        if let Some(out) = self.prepare_profile.as_mut() {
            *out = CharacterPrepareProfile {
                pose_skin_ms,
                raster_pose_ms,
                shadow_refit_ms,
            };
        }
        Ok(u)
    }

    /// CPU fallback after a skipped prepare when GPU admission rejects the frame.
    pub fn refit_cpu_shadow(&mut self, model: &[f32; 16]) -> f64 {
        let start = Instant::now();
        self.shadow
            .refit(&self.positions, &self.mesh.uvs, model);
        start.elapsed().as_secs_f64() * 1000.
    }

    pub fn shadow_node_count(&self) -> u32 {
        self.shadow.node_count() as u32
    }

    pub fn shadow_positions(&self) -> &[[f32; 3]] {
        &self.positions
    }

    pub fn shadow_uvs(&self) -> &[f32] {
        &self.mesh.uvs
    }

    pub fn shadow_model_matrix(uniforms: &[f32; 128]) -> [f32; 16] {
        let mut model = [0.; 16];
        model.copy_from_slice(&uniforms[16..32]);
        model
    }

    /// Build once and cache static GPU refit metadata from the live native BVH.
    pub fn ensure_shadow_gpu_refit_plan(&mut self) -> Result<(), String> {
        if self.gpu_refit_plan.is_none() {
            self.gpu_refit_plan = Some(
                self.shadow
                    .gpu_refit_plan(self.mesh.positions.len() / 3)?,
            );
        }
        Ok(())
    }

    pub fn shadow_gpu_refit_plan(&self) -> Option<&GpuRefitPlan> {
        self.gpu_refit_plan.as_ref()
    }

    pub fn commit(&mut self, uniforms: [f32; 128]) {
        self.previous_positions.clone_from(&self.positions);
        self.previous_uniforms = Some(uniforms);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires actual GPU and cooked character; select WGPU_BACKEND"]
    fn production_character_uniforms_respect_house_occlusion_and_sun_toggle() {
        let setup = crate::gfx::instance::descriptor().unwrap();
        let instance = wgpu::Instance::new(&setup.descriptor);
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        }))
        .unwrap();
        println!("Character visibility adapter: {:?}", adapter.get_info());
        let (device, queue) =
            pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
                .unwrap();
        let scene = ActiveScene::new(crate::scene::GameSceneKind::Planet);
        let ActiveScene::Planet(p) = &scene else {
            unreachable!()
        };
        let center = p.render_origin.add(p.surface_player_center().unwrap());
        let up = Vec3::body_up(center, p.body_center);
        let mut state = crate::player::gameplay::CharacterState {
            feet: center.sub(up.scale(crate::scene::player_shape::RADIUS)),
            up,
            forward: Vec3::tangent_basis(up).1,
            samples: vec![crate::character::pose::ClipSample {
                name: "idle".into(),
                seconds: 0.,
                weight: 1.,
                looping: true,
            }],
        };
        let mut frame = FrameState::default();
        frame.sun_dir = up.as_f32();
        frame.sun_intensity = 36.;
        frame.enable_sun = 1.;
        let mut character = pollster::block_on(NativeCharacter::new(&device)).unwrap();
        let camera = scene.default_camera();
        let mut sphere_positions: Vec<_> = p
            .spheres
            .iter()
            .map(|s| {
                p.render_origin.add(Vec3::new(
                    s.center[0] as f64,
                    s.center[1] as f64,
                    s.center[2] as f64,
                ))
            })
            .collect();
        let inside = character
            .prepare(
                &queue,
                0.,
                &camera,
                &scene,
                &frame,
                128,
                192,
                true,
                Some(&state),
                Some(&sphere_positions),
            )
            .unwrap();
        assert_eq!(
            inside[35], 0.,
            "actual host must not upload sunlight through the roof"
        );
        state.feet = state.feet.add(up.scale(10.));
        let outside = character
            .prepare(
                &queue,
                0.,
                &camera,
                &scene,
                &frame,
                128,
                192,
                true,
                Some(&state),
                Some(&sphere_positions),
            )
            .unwrap();
        assert!(outside[35] > 35.9, "clear sky must retain direct sun");
        let anchor =
            state.feet.add(up.scale(
                crate::scene::player_shape::RADIUS + crate::scene::player_shape::HEIGHT * 0.55,
            ));
        sphere_positions[0] = anchor.add(up.scale(p.spheres[0].radius as f64 * 10.));
        let moved = character
            .prepare(
                &queue,
                0.,
                &camera,
                &scene,
                &frame,
                128,
                192,
                true,
                Some(&state),
                Some(&sphere_positions),
            )
            .unwrap();
        assert_eq!(
            moved[35], 0.,
            "live physics sphere must occlude instead of its authored pose"
        );
        frame.enable_sun = 0.;
        let disabled = character
            .prepare(
                &queue,
                0.,
                &camera,
                &scene,
                &frame,
                128,
                192,
                true,
                Some(&state),
                Some(&sphere_positions),
            )
            .unwrap();
        assert_eq!(disabled[35], 0.);
        assert!(inside
            .iter()
            .chain(&outside)
            .chain(&disabled)
            .all(|v| v.is_finite()));
        queue.submit([]);
        device.poll(wgpu::Maintain::Wait);
        println!(
            "Production character sun slots: inside={}, outside={}, off={}",
            inside[35], outside[35], disabled[35]
        );
    }
}
