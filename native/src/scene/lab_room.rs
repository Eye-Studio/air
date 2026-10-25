use crate::math::Vec3;
use crate::scene::{BoxInstance, LineLightInstance, SphereInstance};

const ROOM_HALF: f32 = 50.0;
const ROOM_HEIGHT: f32 = 12.5;
const WALL_T: f32 = 0.1;

pub struct LabRoomScene {
    pub collider_roles: Vec<crate::scene::PhysicsColliderRole>,
    pub render_origin: Vec3,
    pub spheres: Vec<SphereInstance>,
    pub boxes: Vec<BoxInstance>,
    pub line_lights: Vec<LineLightInstance>,
}

fn world_box(
    cx: f32,
    cy: f32,
    cz: f32,
    hx: f32,
    hy: f32,
    hz: f32,
    color: [f32; 3],
    material_type: f32,
    roughness: f32,
    reflectivity: f32,
) -> BoxInstance {
    BoxInstance {
        center: [cx, cy, cz],
        axis_x: [1.0, 0.0, 0.0],
        axis_y: [0.0, 1.0, 0.0],
        axis_z: [0.0, 0.0, 1.0],
        half: [hx, hy, hz],
        color,
        reflectivity,
        roughness,
        material_type,
    }
}

fn lamp_fixture(
    center_z: f32,
    half_len: f32,
    color: [f32; 3],
    emission: f32,
) -> (BoxInstance, LineLightInstance) {
    let lamp_y = ROOM_HEIGHT - 0.18;
    let lamp_half_y = 0.12;
    let lamp_half_z = 0.18;
    let emitter_y = lamp_y - lamp_half_y - 0.01;
    let emitter_radius = 0.025;

    let body = world_box(
        0.0,
        lamp_y,
        center_z,
        half_len,
        lamp_half_y,
        lamp_half_z,
        color,
        0.0,
        0.04,
        -emission,
    );
    let light = LineLightInstance {
        p0: [-half_len, emitter_y, center_z],
        p1: [half_len, emitter_y, center_z],
        radius: emitter_radius,
        emission,
        color,
    };
    (body, light)
}

impl LabRoomScene {
    pub fn default_spawn() -> Self {
        let render_origin = Vec3::ZERO;
        let ht = WALL_T * 0.5;
        let mid_y = ROOM_HEIGHT * 0.5;
        let wall_color = [0.54, 0.58, 0.66];
        let floor_color = [0.36, 0.35, 0.33];

        let mut boxes = vec![
            world_box(
                0.0,
                -ht,
                0.0,
                ROOM_HALF,
                ht,
                ROOM_HALF,
                floor_color,
                1.0,
                0.82,
                0.025,
            ),
            world_box(
                0.0,
                ROOM_HEIGHT + ht,
                0.0,
                ROOM_HALF,
                ht,
                ROOM_HALF,
                [0.96, 0.97, 0.98],
                3.0,
                0.88,
                0.0,
            ),
            world_box(
                0.0,
                mid_y,
                ROOM_HALF + ht,
                ROOM_HALF,
                mid_y,
                ht,
                wall_color,
                2.0,
                0.96,
                0.0,
            ),
            world_box(
                0.0,
                mid_y,
                -ROOM_HALF - ht,
                ROOM_HALF,
                mid_y,
                ht,
                wall_color,
                2.0,
                0.96,
                0.0,
            ),
            world_box(
                ROOM_HALF + ht,
                mid_y,
                0.0,
                ht,
                mid_y,
                ROOM_HALF,
                wall_color,
                2.0,
                0.96,
                0.0,
            ),
            world_box(
                -ROOM_HALF - ht,
                mid_y,
                0.0,
                ht,
                mid_y,
                ROOM_HALF,
                wall_color,
                2.0,
                0.96,
                0.0,
            ),
        ];
        use crate::scene::PhysicsColliderRole::{Ground, StaticWall};
        let mut collider_roles = vec![
            Ground, StaticWall, StaticWall, StaticWall, StaticWall, StaticWall,
        ];

        let lamp_color = [1.0, 0.98, 0.9];
        // Same scene-linear radiance as browser Lab; preserves old far-field illumination.
        let lamp_emission = 289.02652;
        let lamp_half_len = 12.0;

        let mut line_lights = Vec::new();
        for z in [-ROOM_HALF * 0.32, ROOM_HALF * 0.32] {
            let (body, light) = lamp_fixture(z, lamp_half_len, lamp_color, lamp_emission);
            boxes.push(body);
            collider_roles.push(StaticWall);
            line_lights.push(light);
        }

        let decorative: [([f32; 3], f32, [f32; 3]); 6] = [
            ([-18.0, 0.35, 8.0], 0.38, [0.82, 0.22, 0.18]),
            ([12.0, 0.42, -14.0], 0.45, [0.18, 0.55, 0.92]),
            ([-8.0, 0.28, -22.0], 0.32, [0.72, 0.78, 0.22]),
            ([25.0, 0.50, 5.0], 0.52, [0.62, 0.32, 0.82]),
            ([-30.0, 0.40, -10.0], 0.40, [0.92, 0.55, 0.18]),
            ([5.0, 0.33, 18.0], 0.36, [0.35, 0.82, 0.55]),
        ];
        let spheres = decorative
            .iter()
            .map(|(pos, r, color)| SphereInstance {
                center: *pos,
                radius: *r,
                color: *color,
                reflectivity: 0.2,
                roughness: 0.4,
                emission: 0.0,
            })
            .collect();

        Self {
            collider_roles,
            render_origin,
            spheres,
            boxes,
            line_lights,
        }
    }
}
