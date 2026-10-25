//! Native host ownership for the shared cooked astronaut and presented history.
use super::{character_pass::CharacterPass, uniforms::FrameState};
use crate::{
    camera::Camera,
    character::{bvh::Bvh, frame, pose::Pose, Character},
    math::Vec3,
    scene::ActiveScene,
};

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
}

impl NativeCharacter {
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        let mesh =
            Character::load(&super::textures::project_root().join("assets/character/baked-v5"))?;
        let mut pose = Pose::new(&mesh);
        pose.sample(&mesh, "idle", 0., true)?;
        let (mut positions, mut normals) = (Vec::new(), Vec::new());
        pose.positions(&mesh, &mut positions);
        pose.normals(&mesh, &mut normals);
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
        })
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
    ) -> Result<[f32; 128], String> {
        if let Some(state) = state {
            self.feet = state.feet;
            self.up = state.up;
            self.forward = state.forward;
            self.pose.sample_blended(&self.mesh, &state.samples)?;
        } else {
            self.pose.sample(&self.mesh, "idle", time, true)?;
        }
        self.pose.positions(&self.mesh, &mut self.positions);
        self.pose.normals(&self.mesh, &mut self.normals);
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
        let visible = match scene {
            ActiveScene::Planet(p) => {
                let to_center = p.body_center.sub(self.feet.add(self.up));
                let along = to_center.dot(sun);
                !(along > 0.
                    && to_center.dot(to_center) - along * along < p.body_radius * p.body_radius)
            }
            _ => true,
        };
        u[35] = settings.sun_intensity * settings.enable_sun * if visible { 1. } else { 0. };
        u[36] = 1.;
        u[37] = if scene.use_lab_materials() {
            0.72
        } else {
            0.02 + if visible { 0.08 } else { 0. }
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
        self.shadow.refit(&self.positions, &self.mesh.uvs, &model);
        Ok(u)
    }

    pub fn commit(&mut self, uniforms: [f32; 128]) {
        self.previous_positions.clone_from(&self.positions);
        self.previous_uniforms = Some(uniforms);
    }
}
