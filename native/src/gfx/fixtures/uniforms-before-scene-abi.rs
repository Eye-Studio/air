// Frozen pre-ABI-change native writer. Test oracle only.
use super::{FrameState, ViewState};
use crate::math::{camera_basis, Vec3};
const UNIFORM_BUFFER_SIZE: usize = 400;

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
}

