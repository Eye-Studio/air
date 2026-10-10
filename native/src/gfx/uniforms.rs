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

/// Double-derived equatorial ring residuals (browser slots 100..106).
#[derive(Clone, Copy, Debug)]
pub struct OrbitalPrecisionFrame {
    pub radial_x: f32,
    pub radial_z: f32,
    pub rho_residual: f32,
    pub body_y: f32,
    pub arc_phase: f32,
    pub iterations: f32,
    pub ribs: f32,
}

/// Owned native precision/history slots. Computed from f64 camera/body before f32.
#[derive(Clone, Copy, Debug)]
pub struct NativePrecisionUniforms {
    pub orbital: OrbitalPrecisionFrame,
    pub coverage_sample_index: f32,
    pub prev_motion_valid: f32,
    pub ray_y_sign: f32,
}

pub struct ViewState {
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
    pub precision: NativePrecisionUniforms,
}

fn finite3(v: [f64; 3]) -> bool {
    v[0].is_finite() && v[1].is_finite() && v[2].is_finite()
}

/// Compute browser-matching orbital precision slots from f64 camera/body before any f32 cast.
/// Rejects non-finite or overflowing intermediates instead of writing NaNs.
pub fn compute_orbital_precision_frame(
    cam_pos: [f64; 3],
    body_center: [f64; 3],
    body_radius: f64,
) -> Result<OrbitalPrecisionFrame, &'static str> {
    if !finite3(cam_pos) || !finite3(body_center) || !body_radius.is_finite() || body_radius < 0.0 {
        return Err("non-finite orbital precision inputs");
    }

    let ring_x = cam_pos[0] - body_center[0];
    let ring_y = cam_pos[1] - body_center[1];
    let ring_z = cam_pos[2] - body_center[2];
    if !ring_x.is_finite() || !ring_y.is_finite() || !ring_z.is_finite() {
        return Err("orbital residual overflow");
    }

    let ring_rho = ring_x.hypot(ring_z);
    if !ring_rho.is_finite() {
        return Err("orbital rho overflow");
    }

    let (radial_x, radial_z) = if ring_rho > 0.0 {
        (ring_x / ring_rho, ring_z / ring_rho)
    } else {
        (1.0, 0.0)
    };

    let major = body_radius + 200_000.0;
    let rho_residual = ring_rho - major;
    let ring_arc = ring_z.atan2(ring_x) * major;
    if !radial_x.is_finite()
        || !radial_z.is_finite()
        || !rho_residual.is_finite()
        || !ring_y.is_finite()
        || !ring_arc.is_finite()
        || !major.is_finite()
    {
        return Err("orbital precision non-finite");
    }

    // Positive modulo 100, matching browser `((arc % 100) + 100) % 100`.
    let arc_phase = {
        let m = ring_arc % 100.0;
        let wrapped = (m + 100.0) % 100.0;
        if !wrapped.is_finite() {
            return Err("orbital arc phase non-finite");
        }
        wrapped
    };

    let frame = OrbitalPrecisionFrame {
        radial_x: radial_x as f32,
        radial_z: radial_z as f32,
        rho_residual: rho_residual as f32,
        body_y: ring_y as f32,
        arc_phase: arc_phase as f32,
        iterations: 24.0,
        ribs: 3.0,
    };
    if !frame.radial_x.is_finite()
        || !frame.radial_z.is_finite()
        || !frame.rho_residual.is_finite()
        || !frame.body_y.is_finite()
        || !frame.arc_phase.is_finite()
    {
        return Err("orbital precision f32 non-finite");
    }
    Ok(frame)
}

/// Native first-frame defaults: coverage index 0, absent previous motion invalid, rayYSign +1.
pub fn native_precision_uniforms(
    cam_pos: [f64; 3],
    body_center: [f64; 3],
    body_radius: f64,
) -> Result<NativePrecisionUniforms, &'static str> {
    Ok(NativePrecisionUniforms {
        orbital: compute_orbital_precision_frame(cam_pos, body_center, body_radius)?,
        coverage_sample_index: 0.0,
        prev_motion_valid: 0.0,
        ray_y_sign: 1.0,
    })
}

pub fn write_uniforms(uniform_data: &mut [f32], frame: &FrameState, view: &ViewState) {
    debug_assert_eq!(uniform_data.len(), UNIFORM_BUFFER_SIZE / 4);

    let basis = if let (Some(f), Some(r), Some(u)) =
        (view.cam_forward, view.cam_right, view.cam_up)
    {
        (
            Vec3::new(f[0] as f64, f[1] as f64, f[2] as f64).normalize(),
            Vec3::new(r[0] as f64, r[1] as f64, r[2] as f64).normalize(),
            Vec3::new(u[0] as f64, u[1] as f64, u[2] as f64).normalize(),
        )
    } else {
        let b = camera_basis(view.cam_yaw as f64, view.cam_pitch as f64, view.cam_roll as f64);
        (b.forward, b.right, b.up)
    };

    uniform_data.fill(0.0);
    uniform_data[0] = view.resolution_width;
    uniform_data[1] = view.resolution_height;
    uniform_data[2] = view.eye_offset_x;
    uniform_data[3] = frame.time;
    uniform_data[4] = view.cam_pos[0];
    uniform_data[5] = view.cam_pos[1];
    uniform_data[6] = view.cam_pos[2];
    uniform_data[7] = frame.fov;
    uniform_data[8] = view.cam_yaw;
    uniform_data[9] = view.cam_pitch;
    uniform_data[10] = frame.aperture;
    uniform_data[11] = frame.focus_dist;
    uniform_data[12] = frame.show_crosshair;
    uniform_data[13] = frame.enable_shadows;
    uniform_data[14] = frame.shadow_method;
    uniform_data[15] = frame.enable_reflections;
    uniform_data[16] = frame.enable_smart_reflections;
    uniform_data[17] = frame.reflection_blur_method;
    uniform_data[18] = frame.enable_reflection_shadows;
    uniform_data[19] = frame.dof_mode;
    uniform_data[20] = frame.ambient_method;
    uniform_data[21] = frame.exposure;
    uniform_data[22] = frame.enable_aa;
    uniform_data[23] = frame.frame_alpha;
    uniform_data[24] = frame.reflection_max_dist;
    uniform_data[25] = frame.light_intensity;
    uniform_data[26] = frame.glow_strength;
    uniform_data[27] = frame.sphere_count;
    uniform_data[28] = frame.light_color[0];
    uniform_data[29] = frame.light_color[1];
    uniform_data[30] = frame.light_color[2];
    uniform_data[31] = frame.box_count;
    uniform_data[32] = frame.player_light_pos[0];
    uniform_data[33] = frame.player_light_pos[1];
    uniform_data[34] = frame.player_light_pos[2];
    uniform_data[35] = frame.player_light_intensity;
    uniform_data[36] = frame.player_light_color[0];
    uniform_data[37] = frame.player_light_color[1];
    uniform_data[38] = frame.player_light_color[2];
    uniform_data[39] = frame.sky_rotation;
    uniform_data[40] = frame.sun_dir[0];
    uniform_data[41] = frame.sun_dir[1];
    uniform_data[42] = frame.sun_dir[2];
    uniform_data[43] = frame.sun_intensity;
    uniform_data[44] = frame.enable_sun;
    uniform_data[45] = frame.sun_angular_radius;
    uniform_data[46] = frame.enable_atmosphere;
    uniform_data[47] = frame.atmosphere_density;
    uniform_data[48] = frame.atmosphere_thickness;
    uniform_data[49] = frame.atmosphere_color[0];
    uniform_data[50] = frame.atmosphere_color[1];
    uniform_data[51] = frame.atmosphere_color[2];
    uniform_data[52] = frame.procedural_mip_filtering;
    uniform_data[53] = view.cam_roll;
    uniform_data[54] = frame.enable_lens_ghosts;
    uniform_data[55] = frame.enable_lens_streak;
    uniform_data[56] = view.body_center[0];
    uniform_data[57] = view.body_center[1];
    uniform_data[58] = view.body_center[2];
    uniform_data[59] = view.camera_height;
    uniform_data[60] = view.render_origin[0];
    uniform_data[61] = view.render_origin[1];
    uniform_data[62] = view.render_origin[2];
    uniform_data[63] = frame.render_solver_mode;
    uniform_data[64] = frame.cloud_layer[0];
    uniform_data[65] = frame.cloud_layer[1];
    uniform_data[66] = frame.cloud_layer[2];
    uniform_data[67] = frame.cloud_layer[3];
    uniform_data[68] = frame.terrain_tile[0];
    uniform_data[69] = frame.terrain_tile[1];
    uniform_data[70] = frame.terrain_tile[2];
    uniform_data[71] = frame.terrain_tile[3];
    uniform_data[72] = basis.0.x as f32;
    uniform_data[73] = basis.0.y as f32;
    uniform_data[74] = basis.0.z as f32;
    uniform_data[75] = frame.player_lens_intensity;
    uniform_data[76] = basis.1.x as f32;
    uniform_data[77] = basis.1.y as f32;
    uniform_data[78] = basis.1.z as f32;
    uniform_data[79] = frame.dof_noise_resample;
    uniform_data[80] = basis.2.x as f32;
    uniform_data[81] = basis.2.y as f32;
    uniform_data[82] = basis.2.z as f32;
    uniform_data[88] = frame.character_tri_count;
    uniform_data[89] = frame.gravity_body_radius;
    uniform_data[90] = frame.line_light_count;
    uniform_data[91] = frame.player_light_lamp_radius;
    uniform_data[92] = frame.player_light_dir[0];
    uniform_data[93] = frame.player_light_dir[1];
    uniform_data[94] = frame.player_light_dir[2];
    uniform_data[95] = frame.player_light_cos_outer;
    uniform_data[96] = frame.use_lab_materials;
    uniform_data[97] = frame.line_light_draw_geometry;
    // Slots 98..99 reserved (character capsules); keep deterministic zeros from fill.
    let p = &view.precision;
    uniform_data[100] = p.orbital.radial_x;
    uniform_data[101] = p.orbital.radial_z;
    uniform_data[102] = p.orbital.rho_residual;
    uniform_data[103] = p.orbital.body_y;
    uniform_data[104] = p.orbital.arc_phase;
    uniform_data[105] = p.orbital.iterations;
    uniform_data[106] = p.orbital.ribs;
    uniform_data[107] = p.coverage_sample_index;
    // Previous motion absent: leave 108..114/116..118/120..123 zero; invalid + native Y sign.
    uniform_data[115] = p.prev_motion_valid;
    uniform_data[119] = p.ray_y_sign;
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
