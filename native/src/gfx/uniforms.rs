use crate::constants::UNIFORM_BUFFER_SIZE;
use crate::math::{camera_basis, Vec3};
use crate::presentation::EyeProjection;
use crate::scene::ActiveScene;
use crate::settings::Settings;

pub struct FrameState {
    pub time: f32,
    /// Exact f32 integer in prevCamUp.w; zero selects compatibility time sampling.
    pub stochastic_sample_tick: u32,
    pub fov: f32,
    pub aperture: f32,
    pub focus_dist: f32,
    pub sphere_count: f32,
    pub box_count: f32,
    pub line_light_count: f32,
    pub character_tri_count: f32,
    pub character_bvh_nodes: u32,
    pub previous_camera: Option<PostCameraState>,
    /// CPU-only authored topology fact; never a packed uniform word.
    pub orbital_geometry: bool,
    pub gravity_body_radius: f32,
    pub render_width: f32,
    pub render_height: f32,
    pub compute_post_mode: f32,
    pub compute_sharpness: f32,
    pub frame_alpha: f32,
    pub exposure: f32,
    pub enable_sun: f32,
    pub sun_intensity: f32,
    pub sun_angular_radius: f32,
    pub enable_atmosphere: f32,
    pub atmosphere_density: f32,
    /// Dimensionless multiplier of the shared body's atmosphere thickness (1 = 100%).
    pub atmosphere_thickness: f32,
    pub enable_reflections: f32,
    pub enable_shadows: f32,
    pub shadow_method: f32,
    pub enable_smart_reflections: f32,
    pub reflection_blur_method: f32,
    pub enable_reflection_shadows: f32,
    pub dof_mode: f32,
    pub dof_noise_resample: f32,
    pub ambient_method: f32,
    pub enable_aa: f32,
    pub reflection_max_dist: f32,
    pub light_intensity: f32,
    pub glow_strength: f32,
    pub procedural_mip_filtering: f32,
    pub enable_lens_ghosts: f32,
    pub enable_lens_streak: f32,
    pub render_solver_mode: f32,
    pub show_crosshair: f32,
    pub sky_rotation: f32,
    pub use_lab_materials: f32,
    pub line_light_draw_geometry: f32,
    pub sun_dir: [f32; 3],
    pub atmosphere_color: [f32; 3],
    pub light_color: [f32; 3],
    pub cloud_layer: [f32; 4],
    pub terrain_tile: [f32; 4],
    /// Native cross-level BMNG: x=weight+10×primaryPhysical; y/z/w zero.
    pub bmng_terrain_blend: [f32; 4],
    /// Secondary window `[latMax, lonMin, lonMax, latMin]` when standby is GPU-ready; cleared on promotion.
    pub bmng_terrain_secondary_bounds: [f32; 4],
    pub player_light_pos: [f32; 3],
    pub player_light_dir: [f32; 3],
    pub player_light_color: [f32; 3],
    pub player_light_intensity: f32,
    pub player_light_cos_outer: f32,
    pub player_lens_intensity: f32,
    pub player_light_lamp_radius: f32,
    pub motion_blur_amount: f32,
}

impl Default for FrameState {
    fn default() -> Self {
        Self {
            time: 0.0,
            stochastic_sample_tick: 0,
            fov: 120.0,
            aperture: 0.06,
            focus_dist: 6.0,
            sphere_count: 0.0,
            box_count: 0.0,
            line_light_count: 0.0,
            character_tri_count: 0.0,
            character_bvh_nodes: 0,
            previous_camera: None,
            orbital_geometry: true,
            gravity_body_radius: 6_371_000.0,
            render_width: 1280.0,
            render_height: 720.0,
            compute_post_mode: 1.0,
            compute_sharpness: 0.35,
            frame_alpha: 1.0,
            exposure: 1.0,
            enable_sun: 1.0,
            sun_intensity: 36.0,
            sun_angular_radius: 0.00465,
            enable_atmosphere: 1.0,
            atmosphere_density: 1.0,
            atmosphere_thickness: 1.0,
            enable_reflections: 1.0,
            enable_shadows: 1.0,
            shadow_method: 3.0,
            enable_smart_reflections: 1.0,
            reflection_blur_method: 0.0,
            enable_reflection_shadows: 1.0,
            dof_mode: 0.0,
            dof_noise_resample: 1.0,
            ambient_method: 0.0,
            enable_aa: 1.0,
            reflection_max_dist: 140.0,
            light_intensity: 1.0,
            glow_strength: 0.20,
            procedural_mip_filtering: 1.0,
            enable_lens_ghosts: 1.0,
            enable_lens_streak: 1.0,
            render_solver_mode: 0.0,
            show_crosshair: 0.0,
            sky_rotation: 0.0,
            use_lab_materials: 0.0,
            line_light_draw_geometry: 0.0,
            sun_dir: [0.35, 0.82, 0.45],
            atmosphere_color: [0.45, 0.65, 1.0],
            light_color: [1.0, 0.98, 0.92],
            cloud_layer: [1.0, 1800.0, 12_000.0, 0.55],
            terrain_tile: [0.0; 4],
            bmng_terrain_blend: [0.0; 4],
            bmng_terrain_secondary_bounds: [0.0; 4],
            player_light_pos: [0.0, 0.0, 0.0],
            player_light_dir: [0.0, 0.0, 1.0],
            player_light_color: [1.0, 0.96, 0.88],
            player_light_intensity: 0.0,
            player_light_cos_outer: 0.951,
            player_lens_intensity: 0.0,
            player_light_lamp_radius: 0.05,
            motion_blur_amount: 0.0,
        }
    }
}

impl FrameState {
    pub fn apply_scene_settings(&mut self, scene: &ActiveScene, settings: &Settings) {
        if scene.use_lab_materials() {
            self.apply_lab_scene();
        } else {
            self.apply_planet_scene();
        }
        self.orbital_geometry = matches!(scene, ActiveScene::Planet(p) if p.ring.is_some());

        self.fov = settings.fov;
        self.aperture = settings.aperture;
        self.exposure = settings.exposure;
        self.focus_dist = settings.focus_dist;
        self.sun_intensity = settings.sun_intensity;
        self.enable_sun = if settings.enable_sun { 1.0 } else { 0.0 };
        self.apply_atmosphere_settings(settings);
        self.apply_solver_settings(settings);
        self.enable_reflections = if settings.enable_reflections {
            1.0
        } else {
            0.0
        };
        self.enable_shadows = if settings.enable_shadows { 1.0 } else { 0.0 };
        self.enable_smart_reflections = if settings.enable_smart_reflections {
            1.0
        } else {
            0.0
        };
        self.shadow_method = settings.shadow_method;
        self.ambient_method = settings.ambient_method;
        self.dof_mode = settings.dof_mode;
        self.dof_noise_resample = if settings.dof_noise_resample {
            1.0
        } else {
            0.0
        };
        self.compute_sharpness = settings.compute_sharpness;
        self.glow_strength = settings.glow_strength;
        self.reflection_max_dist = settings.reflection_max_dist;
        self.enable_lens_ghosts = if settings.enable_lens_ghosts {
            1.0
        } else {
            0.0
        };
        self.enable_lens_streak = if settings.enable_lens_streak {
            1.0
        } else {
            0.0
        };
        self.enable_aa = if settings.enable_aa { 1.0 } else { 0.0 };
        self.show_crosshair = if settings.show_crosshair { 1.0 } else { 0.0 };
        self.frame_alpha = settings.frame_alpha();
        self.motion_blur_amount = settings.motion_blur;
        self.gravity_body_radius = scene.gravity_body_radius();
    }

    pub fn apply_solver_settings(&mut self, settings: &crate::settings::Settings) {
        self.render_solver_mode = match settings.render_solver {
            crate::settings::RenderSolver::Ray => 0.,
            crate::settings::RenderSolver::Path => 1.,
        };
    }

    pub fn apply_atmosphere_settings(&mut self, settings: &crate::settings::Settings) {
        self.enable_atmosphere = if settings.enable_atmosphere { 1.0 } else { 0.0 };
        self.atmosphere_density = settings.atmosphere_density;
        self.atmosphere_thickness = settings.atmosphere_thickness;
    }

    pub fn apply_lab_scene(&mut self) {
        self.enable_atmosphere = 0.0;
        self.enable_sun = 0.0;
        self.ambient_method = 1.0;
        self.enable_shadows = 1.0;
        self.render_solver_mode = 0.0;
        self.use_lab_materials = 1.0;
        self.cloud_layer = [0.0; 4];
        self.gravity_body_radius = 0.0;
        self.compute_post_mode = 1.0;
        self.light_intensity = 1.2;
    }

    pub fn apply_planet_scene(&mut self) {
        self.use_lab_materials = 0.0;
        self.ambient_method = 0.0;
        self.enable_sun = 1.0;
        self.enable_atmosphere = 1.0;
        self.gravity_body_radius = 6_371_000.0;
        self.cloud_layer = [1.0, 1800.0, 12_000.0, 0.55];
    }
}

#[derive(Clone, Copy, Debug)]
pub struct OrbitalCoordinates {
    pub frame: [f32; 4],
    pub detail: [f32; 3],
}

#[cfg(test)]
mod scene_settings_tests {
    use super::*;
    use crate::scene::GameSceneKind;
    use crate::settings::RenderSolver;

    fn custom_settings() -> Settings {
        Settings {
            render_solver: RenderSolver::Path,
            fov: 83.0,
            aperture: 0.17,
            exposure: 1.7,
            focus_dist: 19.0,
            sun_intensity: 23.0,
            enable_sun: false,
            enable_atmosphere: false,
            enable_reflections: false,
            enable_shadows: false,
            enable_smart_reflections: false,
            atmosphere_density: 0.63,
            atmosphere_thickness: 1.8,
            compute_sharpness: 0.72,
            glow_strength: 0.41,
            reflection_max_dist: 321.0,
            enable_lens_ghosts: false,
            enable_lens_streak: false,
            enable_aa: true,
            show_crosshair: false,
            temporal_blend: 0.37,
            motion_blur: 0.58,
            dof_mode: 2.0,
            dof_noise_resample: false,
            shadow_method: 2.0,
            ambient_method: 3.0,
            pixel_scale: 1.25,
        }
    }

    fn assert_settings(frame: &FrameState, settings: &Settings) {
        macro_rules! assert_scalars {
            ($($field:ident),+ $(,)?) => {
                $(assert_eq!(frame.$field, settings.$field, stringify!($field));)+
            };
        }
        macro_rules! assert_flags {
            ($($field:ident),+ $(,)?) => {
                $(assert_eq!(
                    frame.$field,
                    if settings.$field { 1.0 } else { 0.0 },
                    stringify!($field),
                );)+
            };
        }
        assert_scalars!(
            fov,
            aperture,
            exposure,
            focus_dist,
            sun_intensity,
            atmosphere_density,
            atmosphere_thickness,
            shadow_method,
            ambient_method,
            dof_mode,
            compute_sharpness,
            glow_strength,
            reflection_max_dist,
        );
        assert_flags!(
            enable_sun,
            enable_atmosphere,
            enable_reflections,
            enable_shadows,
            enable_smart_reflections,
            dof_noise_resample,
            enable_lens_ghosts,
            enable_lens_streak,
            enable_aa,
            show_crosshair,
        );
        assert_eq!(frame.frame_alpha, settings.frame_alpha());
        assert_eq!(frame.motion_blur_amount, settings.motion_blur);
        assert_eq!(
            frame.render_solver_mode,
            match settings.render_solver {
                RenderSolver::Ray => 0.0,
                RenderSolver::Path => 1.0,
            },
        );
    }

    #[test]
    fn lab_and_orbit_pack_settings_after_scene_defaults() {
        for kind in [GameSceneKind::LabRoom, GameSceneKind::Orbit] {
            let scene = ActiveScene::new(kind);
            let mut frame = FrameState::default();
            let mut settings = custom_settings();
            for inverted in [false, true] {
                if inverted {
                    settings.render_solver = RenderSolver::Ray;
                    settings.enable_sun = true;
                    settings.enable_atmosphere = true;
                    settings.enable_reflections = true;
                    settings.enable_shadows = true;
                    settings.enable_smart_reflections = true;
                    settings.dof_noise_resample = true;
                    settings.enable_lens_ghosts = true;
                    settings.enable_lens_streak = true;
                    settings.enable_aa = false;
                    settings.show_crosshair = true;
                }
                frame.apply_scene_settings(&scene, &settings);
                assert_settings(&frame, &settings);
                assert_eq!(frame.gravity_body_radius, scene.gravity_body_radius());
                if kind == GameSceneKind::LabRoom {
                    assert_eq!(frame.use_lab_materials, 1.0);
                    assert_eq!(frame.cloud_layer, [0.0; 4]);
                    assert_eq!(frame.compute_post_mode, 1.0);
                    assert_eq!(frame.light_intensity, 1.2);
                    assert_eq!(frame.gravity_body_radius, 0.0);
                } else {
                    assert_eq!(frame.use_lab_materials, 0.0);
                    assert_eq!(frame.cloud_layer, [1.0, 1800.0, 12_000.0, 0.55]);
                    assert_eq!(frame.gravity_body_radius, 6_371_000.0);
                }
            }
        }
    }

    #[test]
    fn scene_radius_overrides_planet_default_and_lab_clears_it() {
        let mut orbit = ActiveScene::new(GameSceneKind::Orbit);
        if let ActiveScene::Planet(planet) = &mut orbit {
            planet.body_radius = 1_737_400.125;
        }
        let settings = custom_settings();
        let mut frame = FrameState::default();
        frame.apply_scene_settings(&orbit, &settings);
        assert_eq!(frame.gravity_body_radius, 1_737_400.125_f64 as f32);
        frame.apply_scene_settings(&ActiveScene::new(GameSceneKind::LabRoom), &settings);
        assert_eq!(frame.gravity_body_radius, 0.0);
        frame.apply_scene_settings(&orbit, &settings);
        assert_eq!(frame.gravity_body_radius, 1_737_400.125_f64 as f32);
        assert_settings(&frame, &settings);
    }
}
impl OrbitalCoordinates {
    /// Subtract the major radius before casting to GPU floats (browser packing policy).
    pub fn from_body_relative(relative: Vec3, body_radius: f64) -> Self {
        let rho = relative.x.hypot(relative.z);
        let major = body_radius + crate::scene::orbit::contract::ALTITUDE;
        let arc = relative.z.atan2(relative.x) * major;
        Self {
            frame: [
                if rho > 0.0 {
                    (relative.x / rho) as f32
                } else {
                    1.0
                },
                if rho > 0.0 {
                    (relative.z / rho) as f32
                } else {
                    0.0
                },
                (rho - major) as f32,
                relative.y as f32,
            ],
            detail: [(((arc % 100.0) + 100.0) % 100.0) as f32, 24.0, 3.0],
        }
    }
}

pub struct ViewState {
    /// Ordinary world hosts supply this before f32 rebasing loses local precision.
    pub orbital_coordinates: Option<OrbitalCoordinates>,
    /// Framebuffer-to-ray Y convention: -1 shared compute, +1 legacy fragment.
    pub ray_y_sign: f32,
    pub coverage_sample_index: u32,
    pub resolution_width: f32,
    pub resolution_height: f32,
    pub eye_offset_x: f32,
    pub cam_pos: [f32; 3],
    pub cam_yaw: f32,
    pub cam_pitch: f32,
    pub cam_roll: f32,
    pub body_center: [f32; 3],
    pub camera_height: f32,
    pub render_origin: [f32; 3],
    pub cam_forward: Option<[f32; 3]>,
    pub cam_right: Option<[f32; 3]>,
    pub cam_up: Option<[f32; 3]>,
}

pub fn write_uniforms(uniform_data: &mut [f32], frame: &FrameState, view: &ViewState) {
    assert!(frame.stochastic_sample_tick <= 0x00ff_ffff);
    use crate::constants::scene_abi::frame_uniforms as abi;
    assert_eq!(uniform_data.len(), UNIFORM_BUFFER_SIZE / 4);
    assert!(
        matches!(view.ray_y_sign, -1.0 | 1.0),
        "Invalid ray Y convention"
    );

    let basis = if let (Some(f), Some(r), Some(u)) = (view.cam_forward, view.cam_right, view.cam_up)
    {
        (
            Vec3::new(f[0] as f64, f[1] as f64, f[2] as f64).normalize(),
            Vec3::new(r[0] as f64, r[1] as f64, r[2] as f64).normalize(),
            Vec3::new(u[0] as f64, u[1] as f64, u[2] as f64).normalize(),
        )
    } else {
        let b = camera_basis(
            view.cam_yaw as f64,
            view.cam_pitch as f64,
            view.cam_roll as f64,
        );
        (b.forward, b.right, b.up)
    };

    uniform_data.fill(0.0);
    assert!(
        view.coverage_sample_index <= 4,
        "Invalid coverage sample index"
    );
    let orbital = view.orbital_coordinates.unwrap_or_else(|| {
        OrbitalCoordinates::from_body_relative(
            Vec3::new(
                view.cam_pos[0] as f64 - view.body_center[0] as f64,
                view.cam_pos[1] as f64 - view.body_center[1] as f64,
                view.cam_pos[2] as f64 - view.body_center[2] as f64,
            ),
            frame.gravity_body_radius as f64,
        )
    });
    let forward = [basis.0.x as f32, basis.0.y as f32, basis.0.z as f32];
    let right = [basis.1.x as f32, basis.1.y as f32, basis.1.z as f32];
    let up = [basis.2.x as f32, basis.2.y as f32, basis.2.z as f32];
    let vector = |v: [f32; 3], w| [v[0], v[1], v[2], w];
    for (slot, value) in [
        (
            abi::RESOLUTION_EYE_TIME,
            [
                view.resolution_width,
                view.resolution_height,
                view.eye_offset_x,
                frame.time,
            ],
        ),
        (abi::CAM_POS_FOV, vector(view.cam_pos, frame.fov)),
        (
            abi::CAM_ANGLES_APERTURE_FOCUS,
            [
                view.cam_yaw,
                view.cam_pitch,
                frame.aperture,
                frame.focus_dist,
            ],
        ),
        (
            abi::FLAGS0,
            [
                frame.show_crosshair,
                frame.enable_shadows,
                frame.shadow_method,
                frame.enable_reflections,
            ],
        ),
        (
            abi::FLAGS1,
            [
                frame.enable_smart_reflections,
                frame.reflection_blur_method,
                frame.enable_reflection_shadows,
                frame.dof_mode,
            ],
        ),
        (
            abi::FLAGS2,
            [
                frame.ambient_method,
                frame.exposure,
                frame.enable_aa,
                frame.frame_alpha,
            ],
        ),
        (
            abi::PARAMS0,
            [
                frame.reflection_max_dist,
                frame.light_intensity,
                frame.glow_strength,
                frame.sphere_count,
            ],
        ),
        (abi::LIGHT_COLOR, vector(frame.light_color, frame.box_count)),
        (
            abi::PLAYER_LIGHT_POS_INTENSITY,
            vector(frame.player_light_pos, frame.player_light_intensity),
        ),
        (
            abi::PLAYER_LIGHT_COLOR,
            vector(frame.player_light_color, frame.sky_rotation),
        ),
        (
            abi::SUN_DIR_INTENSITY,
            vector(
                frame.sun_dir,
                if frame.enable_sun > 0.5 {
                    frame.sun_intensity
                } else {
                    0.0
                },
            ),
        ),
        (
            abi::ATMOSPHERE_PARAMS,
            [
                frame.enable_sun,
                frame.sun_angular_radius,
                frame.enable_atmosphere,
                frame.atmosphere_density,
            ],
        ),
        (
            abi::ATMOSPHERE_COLOR,
            [
                frame.atmosphere_thickness,
                frame.atmosphere_color[0],
                frame.atmosphere_color[1],
                frame.atmosphere_color[2],
            ],
        ),
        (
            abi::RENDER_PARAMS,
            [
                frame.procedural_mip_filtering,
                view.cam_roll,
                frame.enable_lens_ghosts,
                frame.enable_lens_streak,
            ],
        ),
        (
            abi::BODY_CENTER_RADIUS,
            vector(view.body_center, view.camera_height),
        ),
        (
            abi::RENDER_ORIGIN_PAD,
            vector(view.render_origin, frame.render_solver_mode),
        ),
        (abi::CLOUD_LAYER, frame.cloud_layer),
        (abi::TERRAIN_TILE, frame.terrain_tile),
        (abi::ORBITAL_FRAME, orbital.frame),
        (
            abi::ORBITAL_DETAIL,
            [
                orbital.detail[0],
                orbital.detail[1],
                orbital.detail[2],
                view.coverage_sample_index as f32,
            ],
        ),
        (
            abi::CAMERA_FORWARD,
            vector(forward, frame.player_lens_intensity),
        ),
        (abi::CAMERA_RIGHT, vector(right, frame.dof_noise_resample)),
        (abi::CAMERA_UP, vector(up, 0.0)),
        (
            abi::CHARACTER_PARAMS,
            [
                frame.character_tri_count,
                frame.gravity_body_radius,
                frame.line_light_count,
                frame.player_light_lamp_radius,
            ],
        ),
        (
            abi::PLAYER_LIGHT_BEAM,
            vector(frame.player_light_dir, frame.player_light_cos_outer),
        ),
        (
            abi::LAB_MATERIAL_PARAMS,
            [
                frame.use_lab_materials,
                frame.line_light_draw_geometry,
                if frame.character_bvh_nodes > 0 {
                    -(frame.character_bvh_nodes as f32)
                } else {
                    0.0
                },
                (frame.character_bvh_nodes as f32) * 8.0,
            ],
        ),
        (
            abi::PREV_CAM_POS_FOV,
            frame
                .previous_camera
                .as_ref()
                .map_or(vector(view.cam_pos, frame.fov), |p| {
                    vector(p.cam_pos, p.fov)
                }),
        ),
        (
            abi::PREV_CAM_FORWARD,
            frame
                .previous_camera
                .as_ref()
                .map_or(vector(forward, 0.), |p| vector(p.cam_forward, 1.)),
        ),
        (
            abi::PREV_CAM_RIGHT,
            frame
                .previous_camera
                .as_ref()
                .map_or(vector(right, view.ray_y_sign), |p| {
                    vector(p.cam_right, p.ray_y_sign)
                }),
        ),
        (
            abi::PREV_CAM_UP,
            frame
                .previous_camera
                .as_ref()
                .map_or(vector(up, frame.stochastic_sample_tick as f32), |p| {
                    vector(p.cam_up, frame.stochastic_sample_tick as f32)
                }),
        ),
        (abi::BMNG_TERRAIN_BLEND, frame.bmng_terrain_blend),
        (
            abi::BMNG_TERRAIN_SECONDARY_BOUNDS,
            frame.bmng_terrain_secondary_bounds,
        ),
    ] {
        uniform_data[slot..slot + 4].copy_from_slice(&value);
    }
}

/// Packed `EyeProjection` tangents for `FrameUniforms.eyeProjectionTangents` (left, right, down, up).
pub fn pack_eye_projection_tangents(projection: Option<EyeProjection>) -> [f32; 4] {
    match projection {
        Some(p) => {
            let [left, right, down, up] = p.tangents();
            [left as f32, right as f32, down as f32, up as f32]
        }
        None => [0.0; 4],
    }
}

pub fn apply_eye_projection_tangents(
    uniform_data: &mut [f32],
    projection: Option<EyeProjection>,
) {
    use crate::constants::scene_abi::frame_uniforms as abi;
    assert_eq!(uniform_data.len(), UNIFORM_BUFFER_SIZE / 4);
    let tangents = pack_eye_projection_tangents(projection);
    uniform_data[abi::EYE_PROJECTION_TANGENTS..abi::EYE_PROJECTION_TANGENTS + 4]
        .copy_from_slice(&tangents);
}

#[cfg(test)]
mod eye_projection_tangent_tests {
    use super::*;
    use crate::math::{camera_basis, CameraBasis};
    use crate::presentation::EyeProjection;

    fn world_ray_legacy(base_uv: [f64; 2], fov_deg: f64, basis: &CameraBasis) -> Vec3 {
        let scale = (fov_deg.to_radians() * 0.5).tan();
        basis
            .forward
            .add(basis.right.scale(base_uv[0] * scale))
            .add(basis.up.scale(base_uv[1] * scale))
            .normalize()
    }

    fn world_ray_wgsl(base_uv: [f64; 2], width: f64, height: f64, projection: EyeProjection, basis: &CameraBasis) -> Vec3 {
        let [left, right, down, up] = projection.tangents();
        let u = base_uv[0] * height / width + 0.5;
        let v = 0.5 - base_uv[1];
        let x = left + u * (right - left);
        let y = up - v * (up - down);
        basis
            .forward
            .add(basis.right.scale(x))
            .add(basis.up.scale(y))
            .normalize()
    }

    fn presentation_world(uv: [f64; 2], projection: EyeProjection, basis: &CameraBasis) -> Vec3 {
        let eye = projection.ray(uv).expect("finite uv");
        basis
            .right
            .scale(eye[0])
            .add(basis.up.scale(eye[1]))
            .add(basis.forward.scale(-eye[2]))
            .normalize()
    }

    fn pro_base_uv(px: f64, py: f64, width: f64, height: f64) -> [f64; 2] {
        let uv_x = (px + 0.5 - width * 0.5) / height;
        let uv_y = -((py + 0.5 - height * 0.5) / height);
        [uv_x, uv_y]
    }

    #[test]
    fn pack_eye_projection_tangents_zero_sentinel_and_order() {
        assert_eq!(pack_eye_projection_tangents(None), [0.0; 4]);
        let projection = EyeProjection::from_angles(-0.9, 0.6, -0.7, 0.8).unwrap();
        let [left, right, down, up] = projection.tangents();
        assert_eq!(
            pack_eye_projection_tangents(Some(projection)),
            [left as f32, right as f32, down as f32, up as f32],
        );
    }

    #[test]
    fn asymmetric_corners_and_center_match_presentation_rays() {
        let projection = EyeProjection::from_angles(-0.85, 0.55, -0.65, 0.75).unwrap();
        let basis = camera_basis(12.0, -8.0, 5.0);
        let (width, height) = (1280.0, 720.0);
        for (px, py) in [
            (width * 0.5 - 0.5, height * 0.5 - 0.5),
            (0.0, 0.0),
            (width - 1.0, height - 1.0),
            (220.0, 140.0),
        ] {
            let base_uv = pro_base_uv(px, py, width, height);
            let u = base_uv[0] * height / width + 0.5;
            let v = 0.5 - base_uv[1];
            let wgsl = world_ray_wgsl(base_uv, width, height, projection, &basis);
            let reference = presentation_world([u, v], projection, &basis);
            assert!(
                (wgsl.x - reference.x).abs() < 1e-6
                    && (wgsl.y - reference.y).abs() < 1e-6
                    && (wgsl.z - reference.z).abs() < 1e-6,
                "pixel ({px},{py})"
            );
        }
    }

    #[test]
    fn zero_packed_tangents_imply_legacy_fov_center() {
        assert_eq!(pack_eye_projection_tangents(None), [0.0; 4]);
        let basis = camera_basis(0.0, 0.0, 0.0);
        let center = world_ray_legacy([0.0, 0.0], 60.0, &basis);
        assert!((center.dot(basis.forward) - 1.0).abs() < 1e-6);
    }

    #[test]
    fn apply_eye_projection_tangents_writes_tail_slot() {
        let projection = EyeProjection::from_angles(-0.5, 0.5, -0.5, 0.5).unwrap();
        let mut words = vec![f32::NAN; UNIFORM_BUFFER_SIZE / 4];
        apply_eye_projection_tangents(&mut words, Some(projection));
        let expected = pack_eye_projection_tangents(Some(projection));
        assert_eq!(&words[124..128], expected.as_slice());
        apply_eye_projection_tangents(&mut words, None);
        assert_eq!(&words[124..128], &[0.0; 4]);
    }
}

#[cfg(test)]
mod solar_packet_tests {
    use super::*;
    use crate::constants::scene_abi::frame_uniforms as abi;

    fn pack(frame: &FrameState) -> Vec<f32> {
        let view = ViewState {
            orbital_coordinates: None,
            ray_y_sign: -1.0,
            coverage_sample_index: 0,
            resolution_width: 1280.0,
            resolution_height: 720.0,
            eye_offset_x: 0.0,
            cam_pos: [0.0, 0.0, 0.0],
            cam_yaw: 0.0,
            cam_pitch: 0.0,
            cam_roll: 0.0,
            body_center: [0.0, 0.0, 0.0],
            camera_height: 0.0,
            render_origin: [0.0, 0.0, 0.0],
            cam_forward: None,
            cam_right: None,
            cam_up: None,
        };
        let mut words = vec![0.0; UNIFORM_BUFFER_SIZE / 4];
        write_uniforms(&mut words, frame, &view);
        words
    }

    #[test]
    fn solar_packet_gates_only_intensity_at_shader_threshold() {
        for intensity in [23.125_f32, -7.25, -0.0, f32::MAX] {
            for enable_sun in [0.0, 0.5, f32::from_bits(0.5_f32.to_bits() + 1), 1.0] {
                let frame = FrameState {
                    enable_sun,
                    sun_intensity: intensity,
                    sun_dir: [-0.25, 0.75, 0.125],
                    ..FrameState::default()
                };
                let words = pack(&frame);
                let expected = if enable_sun > 0.5 { intensity } else { 0.0 };
                assert_eq!(words[abi::SUN_DIR_INTENSITY + 3].to_bits(), expected.to_bits());
                assert_eq!(
                    &words[abi::SUN_DIR_INTENSITY..abi::SUN_DIR_INTENSITY + 3],
                    &frame.sun_dir,
                );
                assert_eq!(words[abi::ATMOSPHERE_PARAMS].to_bits(), enable_sun.to_bits());
                assert_eq!(frame.sun_intensity.to_bits(), intensity.to_bits());
                assert_eq!(frame.enable_sun.to_bits(), enable_sun.to_bits());
            }
        }
    }

    #[test]
    fn solar_packet_toggle_preserves_authored_state_and_extinction_words() {
        for enable_atmosphere in [0.0, 1.0] {
            let mut frame = FrameState {
                sun_intensity: 23.125,
                sun_dir: [-0.25, 0.75, 0.125],
                sun_angular_radius: 0.007,
                enable_atmosphere,
                atmosphere_density: 0.63,
                atmosphere_thickness: 1.8,
                atmosphere_color: [0.31, 0.57, 0.91],
                ..FrameState::default()
            };
            let enabled = pack(&frame);
            assert_eq!(
                &enabled[abi::ATMOSPHERE_PARAMS + 1..abi::ATMOSPHERE_PARAMS + 4],
                &[0.007, enable_atmosphere, 0.63],
            );
            assert_eq!(
                &enabled[abi::ATMOSPHERE_COLOR..abi::ATMOSPHERE_COLOR + 4],
                &[1.8, 0.31, 0.57, 0.91],
            );
            for enable_sun in [0.0, 0.5, 1.0] {
                frame.enable_sun = enable_sun;
                let toggled = pack(&frame);
                for (index, (&actual, &original)) in toggled.iter().zip(&enabled).enumerate() {
                    if index != abi::SUN_DIR_INTENSITY + 3 && index != abi::ATMOSPHERE_PARAMS {
                        assert_eq!(actual.to_bits(), original.to_bits(), "ABI word {index}");
                    }
                }
                assert_eq!(frame.enable_sun, enable_sun);
                assert_eq!(frame.sun_intensity, 23.125);
                assert_eq!(frame.sun_dir, [-0.25, 0.75, 0.125]);
                assert_eq!(frame.sun_angular_radius, 0.007);
                assert_eq!(frame.enable_atmosphere, enable_atmosphere);
                assert_eq!(frame.atmosphere_density, 0.63);
                assert_eq!(frame.atmosphere_thickness, 1.8);
                assert_eq!(frame.atmosphere_color, [0.31, 0.57, 0.91]);
                if enable_sun > 0.5 {
                    assert_eq!(toggled, enabled);
                }
            }
        }
    }
}

#[derive(Clone)]
pub struct PostCameraState {
    pub fov: f32,
    pub ray_y_sign: f32,
    pub cam_pos: [f32; 3],
    pub cam_forward: [f32; 3],
    pub cam_right: [f32; 3],
    pub cam_up: [f32; 3],
}

pub fn write_post_uniforms(
    post: &mut [f32],
    width: f32,
    height: f32,
    frame: &FrameState,
    cam: &PostCameraState,
    prev: &PostCameraState,
    reset_motion_blur: bool,
) {
    use crate::constants::post_abi as abi;
    assert_eq!(
        post.len(),
        abi::FLOATS,
        "PostUniforms allocation differs from shared WGSL"
    );
    post.fill(0.0);
    post[abi::SIZE..abi::SIZE + 2].copy_from_slice(&[width, height]);
    post[abi::MODE] = frame.compute_post_mode;
    post[abi::SHARPNESS] = frame.compute_sharpness;
    post[abi::FRAME_ALPHA] = frame.frame_alpha;
    post[abi::RESET_ACCUM] = if reset_motion_blur { 1.0 } else { 0.0 };
    post[abi::DOF_MODE] = frame.dof_mode;
    post[abi::MOTION_BLUR_STRENGTH] = frame.motion_blur_amount;
    post[abi::FOV] = frame.fov;
    post[abi::RAY_Y_SIGN] = cam.ray_y_sign;
    post[abi::PREVIOUS_FOV] = prev.fov;
    post[abi::VIEW_RECT..abi::VIEW_RECT + 4].copy_from_slice(&[0.0, 0.0, width, height]);
    for (offset, vector) in [
        (abi::CAM_POS, cam.cam_pos),
        (abi::CAM_FORWARD, cam.cam_forward),
        (abi::CAM_RIGHT, cam.cam_right),
        (abi::CAM_UP, cam.cam_up),
        (abi::PREV_CAM_POS, prev.cam_pos),
        (abi::PREV_FORWARD, prev.cam_forward),
        (abi::PREV_RIGHT, prev.cam_right),
        (abi::PREV_UP, prev.cam_up),
    ] {
        post[offset..offset + 3].copy_from_slice(&vector);
    }
}
