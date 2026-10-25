use crate::constants::UNIFORM_BUFFER_SIZE;
use crate::math::{camera_basis, Vec3};

pub struct FrameState {
    pub time: f32,
    pub fov: f32,
    pub aperture: f32,
    pub focus_dist: f32,
    pub sphere_count: f32,
    pub box_count: f32,
    pub line_light_count: f32,
    pub character_tri_count: f32,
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
            fov: 120.0,
            aperture: 0.06,
            focus_dist: 6.0,
            sphere_count: 0.0,
            box_count: 0.0,
            line_light_count: 0.0,
            character_tri_count: 0.0,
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
            atmosphere_thickness: 100_000.0,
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

pub struct ViewState {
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
    uniform_data[abi::ORBITAL_DETAIL + 3] = view.coverage_sample_index as f32;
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
            vector(frame.sun_dir, frame.sun_intensity),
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
                0.0,
                0.0,
            ],
        ),
        // No previous-presented-camera owner in this native frontend yet.
        // Explicit invalid correspondence avoids zero-basis motion reprojection.
        (abi::PREV_CAM_POS_FOV, vector(view.cam_pos, frame.fov)),
        (abi::PREV_CAM_FORWARD, vector(forward, 0.0)),
        (abi::PREV_CAM_RIGHT, vector(right, view.ray_y_sign)),
        (abi::PREV_CAM_UP, vector(up, 0.0)),
    ] {
        uniform_data[slot..slot + 4].copy_from_slice(&value);
    }
}

#[derive(Clone)]
pub struct PostCameraState {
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
    post.fill(0.0);
    post[0] = width;
    post[1] = height;
    post[2] = frame.compute_post_mode;
    post[3] = frame.compute_sharpness;
    post[8] = frame.frame_alpha;
    post[9] = if reset_motion_blur { 1.0 } else { 0.0 };
    post[10] = frame.dof_mode;
    post[12] = frame.motion_blur_amount;
    post[14] = frame.fov;
    post[16] = cam.cam_pos[0];
    post[17] = cam.cam_pos[1];
    post[18] = cam.cam_pos[2];
    post[20] = cam.cam_forward[0];
    post[21] = cam.cam_forward[1];
    post[22] = cam.cam_forward[2];
    post[24] = cam.cam_right[0];
    post[25] = cam.cam_right[1];
    post[26] = cam.cam_right[2];
    post[28] = cam.cam_up[0];
    post[29] = cam.cam_up[1];
    post[30] = cam.cam_up[2];
    post[32] = prev.cam_pos[0];
    post[33] = prev.cam_pos[1];
    post[34] = prev.cam_pos[2];
    post[36] = prev.cam_forward[0];
    post[37] = prev.cam_forward[1];
    post[38] = prev.cam_forward[2];
    post[40] = prev.cam_right[0];
    post[41] = prev.cam_right[1];
    post[42] = prev.cam_right[2];
    post[44] = prev.cam_up[0];
    post[45] = prev.cam_up[1];
    post[46] = prev.cam_up[2];
}
