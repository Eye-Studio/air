//! Native host ownership for the shared cooked astronaut and presented history.
use super::{character_pass::CharacterPass, uniforms::FrameState};
use crate::{
    camera::Camera,
    character::{bvh::Bvh, frame, pose::Pose, Character},
    math::Vec3,
    scene::ActiveScene,
};

/// Shared `air.character.lod-package` v1 reader + raster LOD owner.
/// Ordinary packaged admission: one inventory-owned read per fixed leaf under
/// installed `air-runtime` (`assets/character/lod-package/`). Diagnostic env
/// opt-in stays separate. Admit only from `NativeCharacter::new` (character
/// init), never the launcher.
#[path = "native_character_lod.rs"]
pub mod native_character_lod;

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
    mesh_height_m: f64,
    feet: Vec3,
    up: Vec3,
    forward: Vec3,
    raster_lod: Option<native_character_lod::NativeRasterLodState>,
    lod_positions: Vec<[f32; 3]>,
    lod_normals: Vec<[f32; 3]>,
    lod_previous_positions: Vec<[f32; 3]>,
    lod_prev_level: Option<native_character_lod::LodLevelId>,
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
        let mesh_height_m = (hi[1] - lo[1]) as f64;
        let pass = CharacterPass::new(device, &mesh).await?;
        let shadow = Bvh::new(&mesh.positions, &mesh.indices);
        // Character-init only: diagnostic env OR ordinary installed inventory.
        let raster_lod = admit_raster_lod_at_character_init(assets.root(), &mesh);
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
            mesh_height_m,
            feet: Vec3::ZERO,
            up: Vec3::new(0., 1., 0.),
            forward: Vec3::new(0., 0., -1.),
            raster_lod,
            lod_positions: Vec::new(),
            lod_normals: Vec::new(),
            lod_previous_positions: Vec::new(),
            lod_prev_level: None,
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

    pub fn raster_lod_enabled(&self) -> bool {
        self.raster_lod.is_some()
    }

    pub fn raster_lod_status(&self) -> Option<native_character_lod::RasterLodStatus> {
        self.raster_lod.as_ref().map(|s| s.status())
    }

    /// Authored full-mesh height used by projected-pixel LOD selection.
    pub fn mesh_height_m(&self) -> f64 {
        self.mesh_height_m
    }

    /// Rest-pose ground anchor (model subtract); paired MRT framing may reuse it.
    pub fn rest_anchor(&self) -> [f32; 3] {
        self.rest_anchor
    }

    /// Owned full-mesh vertex/index counts (shadow/optical contract; never LOD).
    pub fn full_mesh_counts(&self) -> (usize, usize) {
        (self.mesh.positions.len() / 3, self.mesh.indices.len())
    }

    /// Encoded CharacterPass topology after `prepare` (what `draw_indexed` uses).
    pub fn encoded_raster_counts(&self) -> (usize, u32) {
        (
            self.pass.raster_vertex_count(),
            self.pass.raster_index_count(),
        )
    }

    /// Local-space AABB of the pose last uploaded to the raster pass.
    pub fn raster_pose_bounds(&self) -> Option<([f32; 3], [f32; 3])> {
        let positions = match self.lod_prev_level {
            Some(native_character_lod::LodLevelId::Medium)
            | Some(native_character_lod::LodLevelId::Distant)
                if !self.lod_positions.is_empty() =>
            {
                &self.lod_positions
            }
            _ => &self.positions,
        };
        if positions.is_empty() {
            return None;
        }
        let lo: [f32; 3] =
            std::array::from_fn(|k| positions.iter().map(|p| p[k]).fold(f32::INFINITY, f32::min));
        let hi: [f32; 3] = std::array::from_fn(|k| {
            positions
                .iter()
                .map(|p| p[k])
                .fold(f32::NEG_INFINITY, f32::max)
        });
        Some((lo, hi))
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
        if let Some(state) = state {
            self.feet = state.feet;
            self.up = state.up;
            self.forward = state.forward;
            self.pose.sample_blended(&self.mesh, &state.samples)?;
        } else {
            self.pose.sample(&self.mesh, "idle", time, true)?;
        }
        // Full mesh always: shadow BVH + optical consumers stay full topology.
        self.pose
            .positions_and_normals(&self.mesh, &mut self.positions, &mut self.normals);
        if reset {
            self.previous_uniforms = None;
            self.lod_prev_level = None;
        }

        self.upload_raster_pose(queue, camera, settings, height, reset)?;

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
        // Shadow optical input: always full posed mesh + indices.
        self.shadow.refit(&self.positions, &self.mesh.uvs, &model);
        Ok(u)
    }

    fn upload_raster_pose(
        &mut self,
        queue: &wgpu::Queue,
        camera: &Camera,
        settings: &FrameState,
        height: u32,
        reset: bool,
    ) -> Result<(), String> {
        let Some(_) = self.raster_lod.as_ref() else {
            let previous = if self.previous_uniforms.is_some() && !reset {
                &self.previous_positions
            } else {
                &self.positions
            };
            return self
                .pass
                .upload_pose(queue, &self.positions, &self.normals, previous);
        };

        let dist = camera.pos.sub(self.feet).length();
        let px = native_character_lod::estimate_projected_character_height_px(
            self.mesh_height_m,
            dist,
            settings.fov as f64,
            height as f64,
        )?;
        let status = {
            let lod = self.raster_lod.as_mut().unwrap();
            lod.select(px)
        };
        // Safe fallback: missing runtime / count mismatch → full.
        let use_full = status.selected == native_character_lod::LodLevelId::Full
            || self
                .raster_lod
                .as_ref()
                .and_then(|s| s.level_streams(status.selected))
                .map(|b| !b.counts_consistent())
                .unwrap_or(true);

        if use_full {
            self.ensure_full_raster_topology()?;
            let previous = if self.previous_uniforms.is_some() && !reset {
                &self.previous_positions
            } else {
                &self.positions
            };
            self.pass
                .upload_pose(queue, &self.positions, &self.normals, previous)?;
            if let Some(lod) = self.raster_lod.as_mut() {
                lod.mark_uploaded(native_character_lod::LodLevelId::Full);
            }
            self.lod_prev_level = Some(native_character_lod::LodLevelId::Full);
            return Ok(());
        }

        let level = status.selected;
        let dirty = status.mesh_upload_dirty
            || self.pass.raster_vertex_count() != status.vertex_count
            || self.pass.raster_index_count() as usize != status.index_count;
        if dirty {
            let (uvs, indices, vertex_count, index_count) = {
                let bind = self
                    .raster_lod
                    .as_ref()
                    .and_then(|s| s.level_streams(level))
                    .ok_or_else(|| "LOD level runtime missing".to_string())?;
                if bind.vertex_count != status.vertex_count
                    || bind.index_count != status.index_count
                {
                    return Err("LOD vertex/index counts diverged".into());
                }
                (
                    bind.uvs.clone(),
                    bind.indices.clone(),
                    bind.vertex_count,
                    bind.index_count,
                )
            };
            self.pass
                .replace_raster_topology(&uvs, &indices, vertex_count)?;
            if self.pass.raster_vertex_count() != vertex_count
                || self.pass.raster_index_count() as usize != index_count
            {
                // Roll back to full on inconsistent GPU counts.
                self.ensure_full_raster_topology()?;
                let previous = &self.positions;
                self.pass
                    .upload_pose(queue, &self.positions, &self.normals, previous)?;
                if let Some(lod) = self.raster_lod.as_mut() {
                    lod.mark_uploaded(native_character_lod::LodLevelId::Full);
                }
                return Ok(());
            }
            if let Some(lod) = self.raster_lod.as_mut() {
                lod.mark_uploaded(level);
            }
            self.lod_prev_level = None;
        }

        {
            let bind = self
                .raster_lod
                .as_mut()
                .and_then(|s| s.level_streams_mut(level))
                .ok_or_else(|| "LOD level runtime missing".to_string())?;
            native_character_lod::skin_lod_with_pose(
                &self.pose,
                &mut self.mesh,
                bind,
                &mut self.lod_positions,
                &mut self.lod_normals,
            );
        }
        let reuse_prev = !reset
            && self.lod_prev_level == Some(level)
            && self.lod_previous_positions.len() == self.lod_positions.len();
        if !reuse_prev {
            self.lod_previous_positions.clone_from(&self.lod_positions);
        }
        self.pass.upload_pose(
            queue,
            &self.lod_positions,
            &self.lod_normals,
            &self.lod_previous_positions,
        )?;
        self.lod_prev_level = Some(level);
        Ok(())
    }

    fn ensure_full_raster_topology(&mut self) -> Result<(), String> {
        let full_vc = self.mesh.positions.len() / 3;
        let full_ic = self.mesh.indices.len();
        if self.pass.raster_vertex_count() == full_vc
            && self.pass.raster_index_count() as usize == full_ic
        {
            return Ok(());
        }
        self.pass.replace_raster_topology(
            &self.mesh.uvs,
            &self.mesh.indices,
            full_vc,
        )?;
        Ok(())
    }

    pub fn commit(&mut self, uniforms: [f32; 128]) {
        self.previous_positions.clone_from(&self.positions);
        if self.lod_prev_level.is_some()
            && self.lod_prev_level != Some(native_character_lod::LodLevelId::Full)
            && !self.lod_positions.is_empty()
        {
            self.lod_previous_positions.clone_from(&self.lod_positions);
        }
        self.previous_uniforms = Some(uniforms);
    }

    /// Opt-in LOD package admission against this actor's bind identity.
    /// Diagnostic absolute-dir helper; ordinary init uses installed inventory.
    pub fn admit_optional_lod_package(
        &self,
        package_dir: &std::path::Path,
        load_streams: bool,
    ) -> native_character_lod::LodPackageAdmission {
        let bind = native_character_lod::bind_identity_from_character(&self.mesh);
        native_character_lod::load_optional_lod_package_dir(
            package_dir,
            Some(&bind),
            load_streams,
            native_character_lod::DEFAULT_MAX_SIDECAR_BYTES,
            native_character_lod::DEFAULT_MAX_STREAM_BYTES,
            None,
        )
    }
}

fn state_from_admission(
    mesh: &Character,
    admitted: &native_character_lod::LodPackageAdmission,
) -> Option<native_character_lod::NativeRasterLodState> {
    if !admitted.ok || !admitted.ready {
        return None;
    }
    let full_vc = mesh.positions.len() / 3;
    let full_ic = mesh.indices.len();
    native_character_lod::NativeRasterLodState::from_admission(admitted, full_vc, full_ic).ok()
}

/// Explicit diagnostic absolute package path (QA). Unchanged separate route.
fn admit_diagnostic_raster_lod(
    mesh: &Character,
) -> Option<native_character_lod::NativeRasterLodState> {
    if !native_character_lod::diagnostic_raster_lod_opt_in() {
        return None;
    }
    let package_dir = native_character_lod::diagnostic_lod_package_dir()?;
    let bind = native_character_lod::bind_identity_from_character(mesh);
    let admitted = native_character_lod::load_optional_lod_package_dir(
        &package_dir,
        Some(&bind),
        true,
        native_character_lod::DEFAULT_MAX_SIDECAR_BYTES,
        native_character_lod::DEFAULT_MAX_STREAM_BYTES,
        None,
    );
    state_from_admission(mesh, &admitted)
}

/// Ordinary packaged: only the fixed relative package listed in the installed
/// air-runtime manifest. Single owner/read per leaf (sidecar+12 streams);
/// missing inventory → full (no package reads).
fn admit_ordinary_packaged_raster_lod(
    asset_root: &std::path::Path,
    mesh: &Character,
) -> Option<native_character_lod::NativeRasterLodState> {
    let bind = native_character_lod::bind_identity_from_character(mesh);
    let admitted = native_character_lod::load_ordinary_packaged_lod_from_inventory(
        asset_root,
        Some(&bind),
        native_character_lod::DEFAULT_MAX_SIDECAR_BYTES,
        native_character_lod::DEFAULT_MAX_STREAM_BYTES,
    );
    state_from_admission(mesh, &admitted)
}

/// Character-initialization admission only (not launcher / menu boot).
fn admit_raster_lod_at_character_init(
    asset_root: &std::path::Path,
    mesh: &Character,
) -> Option<native_character_lod::NativeRasterLodState> {
    if native_character_lod::diagnostic_raster_lod_opt_in() {
        return admit_diagnostic_raster_lod(mesh);
    }
    admit_ordinary_packaged_raster_lod(asset_root, mesh)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostic_raster_lod_defaults_off_without_env() {
        assert!(!native_character_lod::diagnostic_raster_lod_opt_in());
        assert!(admit_diagnostic_raster_lod_probe_disabled());
    }

    fn admit_diagnostic_raster_lod_probe_disabled() -> bool {
        // Without opt-in env, diagnostic helper must not attach.
        !native_character_lod::diagnostic_raster_lod_opt_in()
    }

    #[test]
    fn ordinary_packaged_absent_inventory_stays_full_without_package_probe() {
        let dir = std::env::temp_dir().join(format!(
            "air-lod-ord-absent-{}-{}",
            std::process::id(),
            native_character_lod::sha256_hex(b"absent")
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        // Manifest without LOD ids — must not require/read lod-package/.
        let manifest = serde_json::json!({
            "schemaVersion": 1,
            "files": [{
                "path": "assets/character/baked-v5/manifest.json",
                "bytes": 2,
                "sha256": native_character_lod::sha256_hex(b"{}")
            }]
        });
        std::fs::write(
            dir.join("manifest.json"),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::create_dir_all(dir.join("assets/character/baked-v5")).unwrap();
        std::fs::write(dir.join("assets/character/baked-v5/manifest.json"), b"{}").unwrap();
        let inspect = native_character_lod::inspect_ordinary_packaged_lod_inventory(&dir);
        assert!(!inspect.admitted);
        assert!(!inspect.present);
        assert_eq!(inspect.mode, "off");
        assert!(inspect.issues.is_empty());
        assert!(inspect.package_dir.is_none());
        assert!(admit_ordinary_packaged_raster_lod(&dir, &dummy_mesh_for_admit_tests()).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn dummy_mesh_for_admit_tests() -> Character {
        // Ordinary absent path never reaches bind validation; keep a tiny stub
        // unavailable — use real baked-v5 when present for corrupt/hash tests.
        Character::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5"),
        )
        .expect("baked-v5 available for admission unit tests")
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
        assert!(
            !character.raster_lod_enabled(),
            "default native path must not activate raster LOD"
        );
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
