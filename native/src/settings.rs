#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum RenderSolver {
    #[default]
    Ray,
    Path,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    pub render_solver: RenderSolver,
    pub fov: f32,
    pub aperture: f32,
    pub exposure: f32,
    pub focus_dist: f32,
    pub sun_intensity: f32,
    pub enable_sun: bool,
    pub enable_atmosphere: bool,
    pub enable_reflections: bool,
    pub enable_shadows: bool,
    pub enable_smart_reflections: bool,
    pub atmosphere_density: f32,
    /// Shared shader multiplier: 1.0 means the body's authored thickness (100%).
    pub atmosphere_thickness: f32,
    pub compute_sharpness: f32,
    pub glow_strength: f32,
    pub reflection_max_dist: f32,
    pub enable_lens_ghosts: bool,
    pub enable_lens_streak: bool,
    pub enable_aa: bool,
    pub show_crosshair: bool,
    pub frame_generation: bool,
    pub temporal_blend: f32,
    pub motion_blur: f32,
    pub dof_mode: f32,
    pub dof_noise_resample: bool,
    pub shadow_method: f32,
    pub ambient_method: f32,
    pub pixel_scale: f32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            render_solver: RenderSolver::Ray,
            fov: 120.0,
            aperture: 0.06,
            exposure: 1.0,
            focus_dist: 6.0,
            sun_intensity: 36.0,
            enable_sun: true,
            enable_atmosphere: true,
            enable_reflections: true,
            enable_shadows: true,
            enable_smart_reflections: true,
            atmosphere_density: 1.0,
            atmosphere_thickness: 1.0,
            compute_sharpness: 0.35,
            glow_strength: 0.20,
            reflection_max_dist: 140.0,
            enable_lens_ghosts: true,
            enable_lens_streak: true,
            enable_aa: false,
            show_crosshair: true,
            frame_generation: cfg!(target_os = "ios"),
            temporal_blend: 0.0,
            motion_blur: 0.0,
            dof_mode: 0.0,
            dof_noise_resample: true,
            shadow_method: 3.0,
            ambient_method: 0.0,
            pixel_scale: 2.0,
        }
    }
}

impl Settings {
    pub fn lab_defaults() -> Self {
        let mut s = Self::default();
        s.exposure = 0.92;
        s.enable_atmosphere = false;
        s.enable_sun = false;
        s.ambient_method = 1.0;
        s.enable_aa = false;
        s
    }

    pub fn frame_alpha(&self) -> f32 {
        if self.temporal_blend <= 0.0001 {
            1.0
        } else {
            (1.0 - self.temporal_blend).clamp(0.05, 1.0)
        }
    }
}
