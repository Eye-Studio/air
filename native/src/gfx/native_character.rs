//! Native host ownership for the shared cooked astronaut and presented history.
use super::{character_pass::CharacterPass, uniforms::FrameState};
use crate::{
    camera::Camera,
    character::{bvh::{Bvh, IndexedShadowBvhCpuOwner}, frame, pose::Pose, Character},
    math::Vec3,
    scene::ActiveScene,
};

/// Per-character shadow BVH CPU preparation mode (default legacy ship path).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum CharacterShadowBvhPrep {
    #[default]
    Legacy,
    Indexed,
}

pub struct NativeCharacter {
    pub pass: CharacterPass,
    mesh: Character,
    pose: Pose,
    pub shadow: Bvh,
    shadow_prep: CharacterShadowBvhPrep,
    indexed_shadow: Option<IndexedShadowBvhCpuOwner>,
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
            shadow_prep: CharacterShadowBvhPrep::Legacy,
            indexed_shadow: None,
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

    pub fn character_shadow_bvh_prep(&self) -> CharacterShadowBvhPrep {
        self.shadow_prep
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub const INDEXED_SHADOW_BVH_LIVE_QA_ENV: &str = "AIR_NATIVE_INDEXED_SHADOW_BVH_LIVE_QA";

    /// Requires `AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME=1` at build **and** live QA env at process start (non-Android).
    /// Android: live QA is on only when `AIR_NATIVE_INDEXED_SHADOW_BVH_ANDROID_QA_ARM=legacy|indexed` was set at compile time.
    #[cfg(all(air_native_indexed_shadow_bvh_runtime, not(target_os = "android")))]
    pub fn indexed_shadow_bvh_live_qa_enabled() -> bool {
        std::env::var(Self::INDEXED_SHADOW_BVH_LIVE_QA_ENV).as_deref() == Ok("1")
    }

    #[cfg(all(air_native_indexed_shadow_bvh_runtime, target_os = "android"))]
    pub fn indexed_shadow_bvh_live_qa_enabled() -> bool {
        cfg!(feature = "android-frame-profile")
            && matches!(
                option_env!("AIR_NATIVE_INDEXED_SHADOW_BVH_ANDROID_QA_ARM"),
                Some("legacy" | "indexed")
            )
    }

    /// A/B arm for windowed Orbit live QA (`legacy` vs default `indexed` character slab).
    #[cfg(all(air_native_indexed_shadow_bvh_runtime, not(target_os = "android")))]
    pub fn indexed_shadow_bvh_live_arm_indexed() -> bool {
        !matches!(
            std::env::var("AIR_NATIVE_INDEXED_SHADOW_BVH_LIVE_ARM").as_deref(),
            Ok("legacy")
        )
    }

    #[cfg(all(air_native_indexed_shadow_bvh_runtime, target_os = "android"))]
    pub fn indexed_shadow_bvh_live_arm_indexed() -> bool {
        matches!(
            option_env!("AIR_NATIVE_INDEXED_SHADOW_BVH_ANDROID_QA_ARM"),
            Some("indexed")
        )
    }

    /// Opt-in indexed CPU owner; clears lazy owner when returning to legacy. Gameplay stays legacy unless QA selects indexed.
    pub fn set_character_shadow_bvh_prep(
        &mut self,
        prep: CharacterShadowBvhPrep,
    ) -> Result<(), String> {
        if prep == CharacterShadowBvhPrep::Legacy {
            self.indexed_shadow = None;
        } else if self.indexed_shadow.is_none() {
            self.indexed_shadow = Some(IndexedShadowBvhCpuOwner::from_bvh(&self.shadow));
        }
        self.shadow_prep = prep;
        Ok(())
    }

    /// Legacy `characterTris` f32 packet (`shadow.data`). Refused while indexed prep is active.
    pub fn legacy_shadow_bvh_packet(&self) -> Result<&[f32], String> {
        if self.shadow_prep == CharacterShadowBvhPrep::Indexed {
            return Err("legacy shadow BVH packet unavailable while indexed prep is active".into());
        }
        Ok(&self.shadow.data)
    }

    /// One-time indexed seed: full shared pack (header + current dynamic + topology). Requires indexed prep after prepare.
    pub fn indexed_shadow_bvh_seed_pack(&self) -> Result<Vec<f32>, String> {
        if self.shadow_prep != CharacterShadowBvhPrep::Indexed {
            return Err("indexed shadow seed pack requires CharacterShadowBvhPrep::Indexed".into());
        }
        let indexed = self
            .indexed_shadow
            .as_ref()
            .ok_or_else(|| {
                String::from("indexed shadow owner missing; call prepare while indexed")
            })?;
        Ok(indexed.pack_character_tris_shared())
    }

    /// Static topology tail (`escape`…`indices`) for resident GPU suffix; separate from per-frame dynamic.
    pub fn indexed_shadow_topology_suffix(&self) -> Result<Vec<f32>, String> {
        if self.shadow_prep != CharacterShadowBvhPrep::Indexed {
            return Err("indexed topology suffix requires CharacterShadowBvhPrep::Indexed".into());
        }
        let indexed = self.indexed_shadow.as_ref().ok_or_else(|| {
            String::from("indexed shadow owner missing; call prepare while indexed")
        })?;
        Ok(indexed.topology_suffix_from_shared_pack())
    }

    /// Per-frame contiguous dynamic borrow (AABBs then render-relative vertices) into caller storage.
    pub fn fill_indexed_shadow_dynamic_contiguous(&self, out: &mut [f32]) -> Result<(), String> {
        if self.shadow_prep != CharacterShadowBvhPrep::Indexed {
            return Err("indexed dynamic fill requires CharacterShadowBvhPrep::Indexed".into());
        }
        let indexed = self
            .indexed_shadow
            .as_ref()
            .ok_or_else(|| {
                String::from("indexed shadow owner missing; call prepare while indexed")
            })?;
        indexed
            .fill_dynamic_contiguous(out)
            .map_err(|reason| reason.to_string())
    }

    fn ensure_indexed_shadow_owner(&mut self) {
        if self.indexed_shadow.is_none() {
            self.indexed_shadow = Some(IndexedShadowBvhCpuOwner::from_bvh(&self.shadow));
        }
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
        self.prepare_projection(
            queue,
            time,
            camera,
            scene,
            settings,
            width,
            height,
            reset,
            state,
            sphere_positions,
            None,
            None,
        )
    }

    /// Same packet layout as [`Self::prepare`], but projection uses a presentation
    /// `CameraView` (asymmetric tangents, roll, rebased eye). Model/lighting path
    /// is unchanged; renderer presentation hookup supplies matching eye origins.
    pub fn prepare_with_camera_view(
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
        camera_view: &crate::presentation::CameraView,
    ) -> Result<[f32; 128], String> {
        self.prepare_projection(
            queue,
            time,
            camera,
            scene,
            settings,
            width,
            height,
            reset,
            state,
            sphere_positions,
            Some(camera_view),
            None,
        )
    }

    /// Same as [`Self::prepare`] but records Android opt-in character CPU splits.
    pub(crate) fn prepare_with_breakdown(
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
        breakdown: &mut super::frame_profile::CharacterPrepareBreakdownClock,
    ) -> Result<[f32; 128], String> {
        self.prepare_projection(
            queue,
            time,
            camera,
            scene,
            settings,
            width,
            height,
            reset,
            state,
            sphere_positions,
            None,
            Some(breakdown),
        )
    }

    /// Same as [`Self::prepare_with_camera_view`] with Android character CPU splits.
    pub(crate) fn prepare_with_camera_view_and_breakdown(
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
        camera_view: &crate::presentation::CameraView,
        breakdown: &mut super::frame_profile::CharacterPrepareBreakdownClock,
    ) -> Result<[f32; 128], String> {
        self.prepare_projection(
            queue,
            time,
            camera,
            scene,
            settings,
            width,
            height,
            reset,
            state,
            sphere_positions,
            Some(camera_view),
            Some(breakdown),
        )
    }

    fn prepare_projection(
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
        camera_view: Option<&crate::presentation::CameraView>,
        mut breakdown: Option<&mut super::frame_profile::CharacterPrepareBreakdownClock>,
    ) -> Result<[f32; 128], String> {
        if let Some(state) = state {
            self.feet = state.feet;
            self.up = state.up;
            self.forward = state.forward;
            self.pose.sample_blended(&self.mesh, &state.samples)?;
        } else {
            self.pose.sample(&self.mesh, "idle", time, true)?;
        }
        if let Some(clock) = breakdown.as_deref_mut() {
            clock.mark();
        }
        self.pose
            .positions_and_normals(&self.mesh, &mut self.positions, &mut self.normals);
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
        if let Some(clock) = breakdown.as_deref_mut() {
            clock.mark();
        }
        let mut u = [0.; 128];
        u[..16].copy_from_slice(&frame::pack_actor_view_projection(
            camera_view,
            camera.basis_for_scene(scene),
            settings.fov as f64,
            width as f64 / height as f64,
            frame::DEFAULT_CHARACTER_FAR,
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
        match self.shadow_prep {
            CharacterShadowBvhPrep::Legacy => {
                self.shadow
                    .refit(&self.positions, &self.mesh.uvs, &model);
            }
            CharacterShadowBvhPrep::Indexed => {
                self.ensure_indexed_shadow_owner();
                if let Some(indexed) = self.indexed_shadow.as_mut() {
                    indexed.refit_dynamic(&self.positions, &model);
                }
            }
        }
        if let Some(clock) = breakdown.as_deref_mut() {
            clock.mark();
        }
        Ok(u)
    }

    pub fn commit(&mut self, uniforms: [f32; 128]) {
        self.previous_positions.clone_from(&self.positions);
        self.previous_uniforms = Some(uniforms);
    }

    /// Opt-in fixed Orbit GPU QA: same pose/model as `prepare`, indexed `characterTris` slab.
    #[cfg(test)]
    pub fn pack_indexed_shadow_bvh_for_model(&self, model: &[f32; 16]) -> Vec<f32> {
        let mut indexed = IndexedShadowBvhCpuOwner::from_bvh(&self.shadow);
        indexed.refit(&self.positions, &self.mesh.uvs, model);
        indexed.pack_character_tris_shared()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::character::frame;
    use crate::presentation::{CameraView, EyeProjection, RigidPose};

    #[test]
    fn indexed_shadow_seed_requires_prep_refit_before_first_pack() {
        let positions = vec![[0_f32, 0., 0.], [1., 0., 0.], [0., 1., 0.]];
        let indices = vec![0_u32, 1, 2];
        let shadow = Bvh::new(positions.as_flattened(), &indices);
        let mut owner = IndexedShadowBvhCpuOwner::from_bvh(&shadow);
        assert_eq!(
            owner.pack_character_tris_shared()[2],
            0.,
            "fresh indexed owner must not seed before dynamic refit"
        );
        let model = [
            1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
        ];
        owner.refit_dynamic(&positions, &model);
        let vertices = owner.pack_character_tris_shared()[2];
        assert!(
            vertices > 0. && vertices == vertices.floor(),
            "post-refit seed header must publish a positive exact vertex count"
        );
    }

    #[test]
    fn production_packet_keeps_eye_relative_model_with_camera_view() {
        let projection = EyeProjection::from_angles(-0.85, 0.55, -0.65, 0.75).unwrap();
        let s = std::f64::consts::FRAC_1_SQRT_2;
        let anchor = RigidPose::new([4e9, -2e9, 7e9], [0.0, s, 0.0, s]).unwrap();
        let eye = RigidPose::new([0.03125, 1.625, -0.02], [s, 0.0, 0.0, s]).unwrap();
        let origin = [4e9 - 12.0, -2e9 + 8.0, 7e9 - 16.0];
        let camera = CameraView::from_local_eye(anchor, eye, origin, projection).unwrap();
        let vp = frame::pack_actor_view_projection(
            Some(&camera),
            crate::math::camera_basis(0., 0., 0.),
            60.,
            1.,
            frame::DEFAULT_CHARACTER_FAR,
        )
        .unwrap();
        let feet = Vec3::new(origin[0] + 2.0, origin[1], origin[2] + 4.0);
        let eye_world = Vec3::new(
            origin[0] + camera.position[0],
            origin[1] + camera.position[1],
            origin[2] + camera.position[2],
        );
        let model = frame::model(feet, eye_world, Vec3::new(0., 1., 0.), Vec3::new(0., 0., 1.))
            .unwrap();
        assert!((model[12] as f64 - (feet.x - eye_world.x)).abs() < 1e-4);
        assert!((model[13] as f64 - (feet.y - eye_world.y)).abs() < 1e-4);
        assert!((model[14] as f64 - (feet.z - eye_world.z)).abs() < 1e-4);
        let uv = [0.42, 0.61];
        let ray = camera.ray(uv).unwrap();
        let landmark = Vec3::new(ray[0] * 5.0, ray[1] * 5.0, ray[2] * 5.0);
        let v = [landmark.x, landmark.y, landmark.z, 1.0];
        let clip_x = (0..4)
            .map(|col| vp[col * 4] as f64 * v[col])
            .sum::<f64>();
        let clip_y = (0..4)
            .map(|col| vp[col * 4 + 1] as f64 * v[col])
            .sum::<f64>();
        let clip_w = (0..4)
            .map(|col| vp[col * 4 + 3] as f64 * v[col])
            .sum::<f64>();
        assert!(clip_w > 0.0);
        let ndc_x = clip_x / clip_w;
        let ndc_y = clip_y / clip_w;
        assert!((ndc_x - (2.0 * uv[0] - 1.0)).abs() < 3e-3);
        assert!((ndc_y - (1.0 - 2.0 * uv[1])).abs() < 3e-3);
    }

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
