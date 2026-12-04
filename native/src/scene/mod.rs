use crate::constants::{scene_abi, MAX_BOXES, MAX_LINE_LIGHTS, MAX_SPHERES};

mod authoring;
pub(crate) mod forest_authoring;
mod earth;
mod lab_room;
mod lake;
pub mod orbit;
mod planet;
pub mod player_shape;
pub(crate) mod rigid_asset;
pub(crate) mod rocket_authoring;
pub(crate) mod surface_packets;
pub(crate) mod visibility;

pub use lab_room::LabRoomScene;
pub use planet::PlanetScene;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u64)]
pub enum PhysicsColliderRole {
    Ground = 3,
    StaticWall = 4,
}

use crate::camera::Camera;
use crate::math::Vec3;
use crate::settings::Settings;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GameSceneKind {
    Planet,
    LabRoom,
    Orbit,
    Lake,
    Rocket,
    Forest,
}

impl GameSceneKind {
    /// Browser-aligned stable IDs for native-supported menu scenes.
    /// `glass-liquid` is browser-only and intentionally absent.
    pub const STABLE_IDS: [&'static str; 6] =
        ["earth", "lab-room", "orbit", "lake", "rocket", "forest"];

    pub fn stable_id(self) -> &'static str {
        match self {
            Self::Planet => "earth",
            Self::LabRoom => "lab-room",
            Self::Orbit => "orbit",
            Self::Lake => "lake",
            Self::Rocket => "rocket",
            Self::Forest => "forest",
        }
    }

    pub fn from_stable_id(id: &str) -> Option<Self> {
        match id {
            "earth" => Some(Self::Planet),
            "lab-room" => Some(Self::LabRoom),
            "orbit" => Some(Self::Orbit),
            "lake" => Some(Self::Lake),
            "rocket" => Some(Self::Rocket),
            "forest" => Some(Self::Forest),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Planet => "Планета",
            Self::LabRoom => "Лабораторный зал",
            Self::Orbit => "Орбита",
            Self::Lake => "Озеро",
            Self::Rocket => "Ракета",
            Self::Forest => "Лес с туманом",
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            Self::Planet => "Поверхность планеты, домик и шары",
            Self::LabRoom => "Помещение с паркетом, штукатуркой и потолочными лампами",
            Self::Orbit => "Внутри стеклянного кольца на высоте 200 км",
            Self::Lake => "Остров, рельеф дна и вода с волнами",
            Self::Rocket => "Запуск с Земли: тяга, наклон и камера слежения; ступени ещё в работе",
            Self::Forest => "Прототип леса: деревья, космонавт и локальный туман",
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

/// Parallel non-player sphere contact metadata; indexed with `SphereInstance`, not embedded.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpherePhysics {
    pub mass: f32,
    pub friction: f32,
    pub restitution: f32,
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

/// Parallel static box contact metadata; indexed with `BoxInstance`, not embedded.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BoxPhysics {
    pub friction: f32,
    pub restitution: f32,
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
            let b = i * scene_abi::sphere::FLOATS;
            for field in [
                scene_abi::sphere::CENTER_RADIUS,
                scene_abi::sphere::PREV_CENTER_PAD,
            ] {
                for axis in 0..3 {
                    out.sphere_data[b + field + axis] += offset[axis];
                }
            }
        }
        for i in 0..self.box_count as usize {
            let b = i * scene_abi::box_prim::FLOATS + scene_abi::box_prim::CENTER_HALF_X;
            out.box_data[b] += offset[0];
            out.box_data[b + 1] += offset[1];
            out.box_data[b + 2] += offset[2];
        }
        for i in 0..self.line_light_count as usize {
            let b = i * scene_abi::line_light_prim::FLOATS;
            for field in [
                scene_abi::line_light_prim::P0_RADIUS,
                scene_abi::line_light_prim::P1_EMISSION,
            ] {
                for axis in 0..3 {
                    out.line_light_data[b + field + axis] += offset[axis];
                }
            }
        }
        out
    }
}

fn f32_pack_component(value: f64, label: &str) -> Result<f32, String> {
    if !value.is_finite() {
        return Err(format!("Nonfinite {label}"));
    }
    let packed = value as f32;
    if !packed.is_finite() {
        return Err(format!("Overflow {label}"));
    }
    Ok(packed)
}

/// Pack shared [`RocketPlume::lights`] rows into camera-relative scene line-light ABI.
/// Uses f64 vehicle body position and render eye before f32 conversion.
/// Fails closed on overflow, nonfinite values, or capacity exceed.
pub fn pack_plume_exhaust_lights(
    data: &mut SceneGpuData,
    lights: &[air_physics::rocket_plume::PlumeLight],
    vehicle_body_position: Vec3,
    eye_world: Vec3,
) -> Result<(), String> {
    if lights.len() > MAX_LINE_LIGHTS {
        return Err(format!(
            "Rocket exhaust exceeds scene light capacity ({}/{})",
            lights.len(),
            MAX_LINE_LIGHTS
        ));
    }
    if data.line_light_count != 0 {
        return Err("Rocket exhaust line lights require an empty lamp packet".into());
    }
    if !vehicle_body_position.x.is_finite()
        || !vehicle_body_position.y.is_finite()
        || !vehicle_body_position.z.is_finite()
    {
        return Err("Nonfinite rocket body position".into());
    }
    if !eye_world.x.is_finite() || !eye_world.y.is_finite() || !eye_world.z.is_finite() {
        return Err("Nonfinite render eye".into());
    }
    let line_stride = scene_abi::line_light_prim::FLOATS;
    let rebase_endpoint = |body_local: [f64; 3]| -> Result<[f64; 3], String> {
        let point = Vec3::new(body_local[0], body_local[1], body_local[2]);
        let world = vehicle_body_position.add(point);
        let eye_relative = world.sub(eye_world);
        if !eye_relative.x.is_finite()
            || !eye_relative.y.is_finite()
            || !eye_relative.z.is_finite()
        {
            return Err("Nonfinite plume light eye rebase".into());
        }
        Ok([eye_relative.x, eye_relative.y, eye_relative.z])
    };
    for (index, light) in lights.iter().enumerate() {
        if !light.radius.is_finite()
            || !light.emission.is_finite()
            || light.radius <= 0.0
            || light.emission < 0.0
            || !light.color.iter().all(|c| c.is_finite() && *c >= 0.0)
        {
            return Err(format!("Invalid plume light row {index}"));
        }
        let p0 = rebase_endpoint(light.p0)?;
        let p1 = rebase_endpoint(light.p1)?;
        if p0 == p1 {
            return Err(format!("Degenerate plume light segment {index}"));
        }
        let b = index * line_stride;
        for (axis, value) in p0.into_iter().enumerate() {
            data.line_light_data[b + scene_abi::line_light_prim::P0_RADIUS + axis] =
                f32_pack_component(value, &format!("plume light p0[{index}][{axis}]"))?;
        }
        data.line_light_data[b + scene_abi::line_light_prim::P0_RADIUS + 3] =
            f32_pack_component(light.radius, &format!("plume light radius[{index}]"))?;
        for (axis, value) in p1.into_iter().enumerate() {
            data.line_light_data[b + scene_abi::line_light_prim::P1_EMISSION + axis] =
                f32_pack_component(value, &format!("plume light p1[{index}][{axis}]"))?;
        }
        data.line_light_data[b + scene_abi::line_light_prim::P1_EMISSION + 3] =
            f32_pack_component(light.emission, &format!("plume light emission[{index}]"))?;
        for (axis, value) in light.color.into_iter().enumerate() {
            data.line_light_data[b + scene_abi::line_light_prim::COLOR_PAD + axis] =
                f32_pack_component(value, &format!("plume light color[{index}][{axis}]"))?;
        }
        data.line_light_data[b + scene_abi::line_light_prim::COLOR_PAD + 3] = 0.0;
    }
    data.line_light_count = lights.len() as u32;
    Ok(())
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
            GameSceneKind::Orbit => Self::Planet(PlanetScene::orbit_spawn()),
            GameSceneKind::Lake => Self::Planet(PlanetScene::lake_spawn()),
            GameSceneKind::Forest => Self::Planet(PlanetScene::forest_spawn()),
            GameSceneKind::Rocket => {
                let mut scene = PlanetScene::default_spawn();
                scene.rocket = true;
                Self::Planet(scene)
            }
        }
    }

    pub fn kind(&self) -> GameSceneKind {
        match self {
            Self::Planet(p) => {
                if p.rocket {
                    GameSceneKind::Rocket
                } else if p.forest.is_some() {
                    GameSceneKind::Forest
                } else if p.lake.is_some() {
                    GameSceneKind::Lake
                } else if p.ring.is_some() {
                    GameSceneKind::Orbit
                } else {
                    GameSceneKind::Planet
                }
            }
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
        self.gravity_body_radius_f64() as f32
    }

    pub fn body_center_world(&self) -> Vec3 {
        match self {
            Self::Planet(s) => s.body_center,
            Self::LabRoom(_) => Vec3::ZERO,
        }
    }

    pub fn gravity_body_radius_f64(&self) -> f64 {
        match self {
            Self::Planet(s) => s.body_radius,
            Self::LabRoom(_) => 0.0,
        }
    }

    pub fn use_lab_materials(&self) -> bool {
        matches!(self, Self::LabRoom(_))
    }

    pub fn default_camera(&self) -> Camera {
        match self {
            Self::Planet(s) => {
                let mut camera = Camera::at_planet_spawn(s.render_origin);
                if s.rocket {
                    let authored = rocket_authoring::RocketAuthoring::shared();
                    camera.pos = s.body_center.add(Vec3::new(
                        authored.camera.position[0],
                        authored.camera.position[1],
                        authored.camera.position[2],
                    ));
                    camera.look_at(
                        s.body_center.add(Vec3::new(
                            authored.state[0],
                            authored.state[1],
                            authored.state[2],
                        )),
                        s.body_center,
                    );
                }
                if s.ring.is_some() {
                    camera.yaw = 90.;
                    camera.pitch = -5.;
                }
                if !s.rocket {
                    if let Some(player_center) = s.surface_player_center() {
                        let up = Vec3::body_up(s.render_origin, s.body_center);
                        camera.pos = s
                            .render_origin
                            .add(player_center)
                            .add(up.scale(player_shape::HEIGHT * 0.82 - player_shape::RADIUS));
                        camera.pitch = -12.;
                    }
                }
                camera
            }
            Self::LabRoom(s) => {
                let mut camera = Camera::at_lab_spawn();
                let eye_height = camera.pos.y;
                camera.pos = s.render_origin.add(s.player_center).add(Vec3::new(
                    0.,
                    eye_height - player_shape::RADIUS,
                    0.,
                ));
                camera
            }
        }
    }

    pub fn default_settings(&self) -> Settings {
        match self {
            Self::Planet(s) => {
                let mut settings = Settings::default();
                if s.rocket {
                    settings.fov = rocket_authoring::RocketAuthoring::shared().camera.fov as f32;
                }
                settings
            }
            Self::LabRoom(_) => Settings::lab_defaults(),
        }
    }

    pub fn to_gpu(&self) -> SceneGpuData {
        if let Self::Planet(p) = self {
            if p.forest.is_some() { return pack_scene_gpu(&p.spheres, &[], &p.line_lights); }
        }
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
    let sphere_stride = scene_abi::sphere::FLOATS;
    let box_stride = scene_abi::box_prim::FLOATS;
    let line_stride = scene_abi::line_light_prim::FLOATS;
    let mut sphere_data = vec![0.0f32; MAX_SPHERES * sphere_stride];
    let mut box_data = vec![0.0f32; MAX_BOXES * box_stride];
    let mut line_light_data = vec![0.0f32; MAX_LINE_LIGHTS * line_stride];

    for (i, s) in spheres.iter().take(MAX_SPHERES).enumerate() {
        let b = i * sphere_stride;
        for (field, value) in [
            (
                scene_abi::sphere::CENTER_RADIUS,
                [s.center[0], s.center[1], s.center[2], s.radius],
            ),
            (
                scene_abi::sphere::COLOR_REFLECTIVITY,
                [s.color[0], s.color[1], s.color[2], s.reflectivity],
            ),
            (
                scene_abi::sphere::ROUGHNESS_EMISSION,
                [s.roughness, s.emission, 0.0, 0.0],
            ),
            // No accepted presented-history owner yet: use the current center,
            // but leave correspondence invalid instead of fabricating motion.
            (
                scene_abi::sphere::PREV_CENTER_PAD,
                [s.center[0], s.center[1], s.center[2], 0.0],
            ),
        ] {
            sphere_data[b + field..b + field + 4].copy_from_slice(&value);
        }
    }

    for (i, bx) in boxes.iter().take(MAX_BOXES).enumerate() {
        let b = i * box_stride;
        for (field, value) in [
            (
                scene_abi::box_prim::CENTER_HALF_X,
                [bx.center[0], bx.center[1], bx.center[2], bx.half[0]],
            ),
            (
                scene_abi::box_prim::AXIS_X_HALF_Y,
                [bx.axis_x[0], bx.axis_x[1], bx.axis_x[2], bx.half[1]],
            ),
            (
                scene_abi::box_prim::AXIS_Y_HALF_Z,
                [bx.axis_y[0], bx.axis_y[1], bx.axis_y[2], bx.half[2]],
            ),
            (
                scene_abi::box_prim::AXIS_Z_REFLECTIVITY,
                [bx.axis_z[0], bx.axis_z[1], bx.axis_z[2], bx.reflectivity],
            ),
            (
                scene_abi::box_prim::COLOR_ROUGHNESS,
                [bx.color[0], bx.color[1], bx.color[2], bx.roughness],
            ),
            (
                scene_abi::box_prim::MAT_TYPE_PAD,
                [bx.material_type, 0.0, 0.0, 0.0],
            ),
        ] {
            box_data[b + field..b + field + 4].copy_from_slice(&value);
        }
    }

    for (i, ll) in line_lights.iter().take(MAX_LINE_LIGHTS).enumerate() {
        let b = i * line_stride;
        for (field, value) in [
            (
                scene_abi::line_light_prim::P0_RADIUS,
                [ll.p0[0], ll.p0[1], ll.p0[2], ll.radius],
            ),
            (
                scene_abi::line_light_prim::P1_EMISSION,
                [ll.p1[0], ll.p1[1], ll.p1[2], ll.emission],
            ),
            (
                scene_abi::line_light_prim::COLOR_PAD,
                [ll.color[0], ll.color[1], ll.color[2], 0.0],
            ),
        ] {
            line_light_data[b + field..b + field + 4].copy_from_slice(&value);
        }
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
