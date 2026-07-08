use crate::constants::{MAX_BOXES, MAX_LINE_LIGHTS, MAX_SPHERES};

mod lab_room;
mod planet;

pub use lab_room::LabRoomScene;
pub use planet::PlanetScene;

use crate::camera::Camera;
use crate::math::Vec3;
use crate::settings::Settings;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GameSceneKind {
    Planet,
    LabRoom,
}

impl GameSceneKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Planet => "Планета",
            Self::LabRoom => "Лабораторный зал",
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            Self::Planet => "Орбитальная сцена с поверхностью, солнцем и атмосферой",
            Self::LabRoom => "Помещение с паркетом, штукатуркой и потолочными лампами",
        }
    }
}

pub struct SphereInstance {
    pub center: [f32; 3],
    pub radius: f32,
    pub color: [f32; 3],
    pub reflectivity: f32,
    pub roughness: f32,
    pub emission: f32,
}

pub struct BoxInstance {
    pub center: [f32; 3],
    pub axis_x: [f32; 3],
    pub axis_y: [f32; 3],
    pub axis_z: [f32; 3],
    pub half: [f32; 3],
    pub color: [f32; 3],
    pub reflectivity: f32,
    pub roughness: f32,
    pub material_type: f32,
}

pub struct LineLightInstance {
    pub p0: [f32; 3],
    pub p1: [f32; 3],
    pub radius: f32,
    pub emission: f32,
    pub color: [f32; 3],
}

#[derive(Clone)]
pub struct SceneGpuData {
    pub sphere_count: u32,
    pub box_count: u32,
    pub line_light_count: u32,
    pub sphere_data: Vec<f32>,
    pub box_data: Vec<f32>,
    pub line_light_data: Vec<f32>,
    pub character_data: Vec<f32>,
}

impl SceneGpuData {
    pub fn shifted_by(&self, offset: [f32; 3]) -> Self {
        let mut out = Self {
            sphere_count: self.sphere_count,
            box_count: self.box_count,
            line_light_count: self.line_light_count,
            sphere_data: self.sphere_data.clone(),
            box_data: self.box_data.clone(),
            line_light_data: self.line_light_data.clone(),
            character_data: self.character_data.clone(),
        };

        for i in 0..self.sphere_count as usize {
            let b = i * 12;
            out.sphere_data[b] += offset[0];
            out.sphere_data[b + 1] += offset[1];
            out.sphere_data[b + 2] += offset[2];
        }
        for i in 0..self.box_count as usize {
            let b = i * 24;
            out.box_data[b] += offset[0];
            out.box_data[b + 1] += offset[1];
            out.box_data[b + 2] += offset[2];
        }
        for i in 0..self.line_light_count as usize {
            let b = i * 12;
            out.line_light_data[b] += offset[0];
            out.line_light_data[b + 1] += offset[1];
            out.line_light_data[b + 2] += offset[2];
            out.line_light_data[b + 4] += offset[0];
            out.line_light_data[b + 5] += offset[1];
            out.line_light_data[b + 6] += offset[2];
        }
        out
    }
}

pub enum ActiveScene {
    Planet(PlanetScene),
    LabRoom(LabRoomScene),
}

impl ActiveScene {
    pub fn new(kind: GameSceneKind) -> Self {
        match kind {
            GameSceneKind::Planet => Self::Planet(PlanetScene::default_spawn()),
            GameSceneKind::LabRoom => Self::LabRoom(LabRoomScene::default_spawn()),
        }
    }

    pub fn kind(&self) -> GameSceneKind {
        match self {
            Self::Planet(_) => GameSceneKind::Planet,
            Self::LabRoom(_) => GameSceneKind::LabRoom,
        }
    }

    pub fn render_origin(&self) -> Vec3 {
        match self {
            Self::Planet(s) => s.render_origin,
            Self::LabRoom(s) => s.render_origin,
        }
    }

    pub fn body_center_at(&self, camera_pos: Vec3) -> [f32; 3] {
        match self {
            Self::Planet(s) => s.body_center.sub(camera_pos).as_f32(),
            Self::LabRoom(_) => Vec3::ZERO.sub(camera_pos).as_f32(),
        }
    }

    pub fn uses_camera_relative_coords(&self) -> bool {
        true
    }

    pub fn gravity_body_radius(&self) -> f32 {
        match self {
            Self::Planet(s) => s.body_radius as f32,
            Self::LabRoom(_) => 0.0,
        }
    }

    pub fn use_lab_materials(&self) -> bool {
        matches!(self, Self::LabRoom(_))
    }

    pub fn default_camera(&self) -> Camera {
        match self {
            Self::Planet(s) => Camera::at_planet_spawn(s.render_origin),
            Self::LabRoom(_) => Camera::at_lab_spawn(),
        }
    }

    pub fn default_settings(&self) -> Settings {
        match self {
            Self::Planet(_) => Settings::default(),
            Self::LabRoom(_) => Settings::lab_defaults(),
        }
    }

    pub fn to_gpu(&self) -> SceneGpuData {
        let (spheres, boxes, line_lights) = match self {
            Self::Planet(s) => (&s.spheres, &s.boxes, &s.line_lights),
            Self::LabRoom(s) => (&s.spheres, &s.boxes, &s.line_lights),
        };
        pack_scene_gpu(spheres, boxes, line_lights)
    }
}

pub fn pack_scene_gpu(
    spheres: &[SphereInstance],
    boxes: &[BoxInstance],
    line_lights: &[LineLightInstance],
) -> SceneGpuData {
    let sphere_stride = 12;
    let box_stride = 24;
    let line_stride = 12;
    let mut sphere_data = vec![0.0f32; MAX_SPHERES * sphere_stride];
    let mut box_data = vec![0.0f32; MAX_BOXES * box_stride];
    let mut line_light_data = vec![0.0f32; MAX_LINE_LIGHTS * line_stride];

    for (i, s) in spheres.iter().take(MAX_SPHERES).enumerate() {
        let b = i * sphere_stride;
        sphere_data[b] = s.center[0];
        sphere_data[b + 1] = s.center[1];
        sphere_data[b + 2] = s.center[2];
        sphere_data[b + 3] = s.radius;
        sphere_data[b + 4] = s.color[0];
        sphere_data[b + 5] = s.color[1];
        sphere_data[b + 6] = s.color[2];
        sphere_data[b + 7] = s.reflectivity;
        sphere_data[b + 8] = s.roughness;
        sphere_data[b + 9] = s.emission;
    }

    for (i, bx) in boxes.iter().take(MAX_BOXES).enumerate() {
        let b = i * box_stride;
        box_data[b] = bx.center[0];
        box_data[b + 1] = bx.center[1];
        box_data[b + 2] = bx.center[2];
        box_data[b + 3] = bx.half[0];
        box_data[b + 4] = bx.axis_x[0];
        box_data[b + 5] = bx.axis_x[1];
        box_data[b + 6] = bx.axis_x[2];
        box_data[b + 7] = bx.half[1];
        box_data[b + 8] = bx.axis_y[0];
        box_data[b + 9] = bx.axis_y[1];
        box_data[b + 10] = bx.axis_y[2];
        box_data[b + 11] = bx.half[2];
        box_data[b + 12] = bx.axis_z[0];
        box_data[b + 13] = bx.axis_z[1];
        box_data[b + 14] = bx.axis_z[2];
        box_data[b + 15] = bx.reflectivity;
        box_data[b + 16] = bx.color[0];
        box_data[b + 17] = bx.color[1];
        box_data[b + 18] = bx.color[2];
        box_data[b + 19] = bx.roughness;
        box_data[b + 20] = bx.material_type;
    }

    for (i, ll) in line_lights.iter().take(MAX_LINE_LIGHTS).enumerate() {
        let b = i * line_stride;
        line_light_data[b] = ll.p0[0];
        line_light_data[b + 1] = ll.p0[1];
        line_light_data[b + 2] = ll.p0[2];
        line_light_data[b + 3] = ll.radius;
        line_light_data[b + 4] = ll.p1[0];
        line_light_data[b + 5] = ll.p1[1];
        line_light_data[b + 6] = ll.p1[2];
        line_light_data[b + 7] = ll.emission;
        line_light_data[b + 8] = ll.color[0];
        line_light_data[b + 9] = ll.color[1];
        line_light_data[b + 10] = ll.color[2];
    }

    SceneGpuData {
        sphere_count: spheres.len().min(MAX_SPHERES) as u32,
        box_count: boxes.len().min(MAX_BOXES) as u32,
        line_light_count: line_lights.len().min(MAX_LINE_LIGHTS) as u32,
        sphere_data,
        box_data,
        line_light_data,
        character_data: vec![0.0; 4096 * 16],
    }
}
