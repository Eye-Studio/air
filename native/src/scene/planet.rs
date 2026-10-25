use crate::constants::BODY_RADIUS;
use crate::math::{local_surface_point, surface_frame, Vec3};
use crate::scene::{BoxInstance, LineLightInstance, SphereInstance};

pub struct PlanetScene {
    pub ring: Option<super::orbit::OrbitalRing>,
    pub collider_roles: Vec<crate::scene::PhysicsColliderRole>,
    pub render_origin: Vec3,
    pub body_center: Vec3,
    pub body_radius: f64,
    pub spheres: Vec<SphereInstance>,
    pub boxes: Vec<BoxInstance>,
    pub line_lights: Vec<LineLightInstance>,
}

impl PlanetScene {
    pub fn orbit_spawn() -> Self {
        let body_center = Vec3::new(0., -BODY_RADIUS, 0.);
        let ring = super::orbit::OrbitalRing::new(body_center, BODY_RADIUS);
        let position = ring.spawn_inside(super::player_shape::RADIUS);
        let up = Vec3::body_up(position, body_center);
        Self {
            ring: Some(ring),
            collider_roles: Vec::new(),
            render_origin: position
                .add(up.scale(super::player_shape::HEIGHT * 0.82 - super::player_shape::RADIUS)),
            body_center,
            body_radius: BODY_RADIUS,
            spheres: Vec::new(),
            boxes: Vec::new(),
            line_lights: Vec::new(),
        }
    }

    pub fn default_spawn() -> Self {
        let body_center = Vec3::new(0.0, -BODY_RADIUS, 0.0);
        let body_radius = BODY_RADIUS;
        let (origin, up, east, north) = surface_frame(body_center, body_radius, 23.0, 0.0);
        let eye_height = 1.65;
        let render_origin = origin.add(up.scale(eye_height));

        let mut spheres = Vec::new();
        let props = [
            (4.5, 0.55, -2.0, 0.55, [0.85, 0.25, 0.18]),
            (-3.0, 0.45, -4.5, 0.42, [0.22, 0.62, 0.92]),
            (1.5, 0.50, -6.0, 0.48, [0.72, 0.78, 0.22]),
            (-5.5, 0.60, 1.0, 0.62, [0.62, 0.32, 0.82]),
            (7.0, 0.40, 2.5, 0.38, [0.92, 0.55, 0.18]),
        ];

        for (e, h, n, r, color) in props {
            let world = local_surface_point(origin, east, north, up, e, h, n);
            let local = world.sub(render_origin);
            spheres.push(SphereInstance {
                center: local.as_f32(),
                radius: r as f32,
                color,
                reflectivity: 0.18,
                roughness: 0.35,
                emission: 0.0,
            });
        }

        let mut boxes = Vec::new();
        let wall_color = [0.58, 0.53, 0.46];
        let center_e = 5.5;
        let center_n = -6.0;
        let house_center = local_surface_point(origin, east, north, up, center_e, 1.5, center_n);
        let house_local = house_center.sub(render_origin);
        let up_f = up.as_f32();
        let east_f = east.as_f32();
        let north_f = north.as_f32();

        boxes.push(BoxInstance {
            center: [
                house_local.x as f32,
                house_local.y as f32,
                house_local.z as f32,
            ],
            axis_x: east_f,
            axis_y: up_f,
            axis_z: north_f,
            half: [3.0, 1.5, 2.5],
            color: wall_color,
            reflectivity: 0.0,
            roughness: 0.85,
            material_type: 0.0,
        });

        Self {
            ring: None,
            collider_roles: vec![crate::scene::PhysicsColliderRole::StaticWall],
            render_origin,
            body_center,
            body_radius,
            spheres,
            boxes,
            line_lights: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn house_floor_uses_radial_height_not_an_extra_global_y_offset() {
        let scene = PlanetScene::default_spawn();
        assert_eq!(scene.collider_roles.len(), scene.boxes.len());
        let house = &scene.boxes[0];
        let center = scene.render_origin.add(Vec3::new(
            house.center[0] as f64,
            house.center[1] as f64,
            house.center[2] as f64,
        ));
        let up = Vec3::new(
            house.axis_y[0] as f64,
            house.axis_y[1] as f64,
            house.axis_y[2] as f64,
        );
        let floor = center.sub(up.scale(house.half[1] as f64));
        assert!((floor.sub(scene.body_center).length() - scene.body_radius).abs() < 1e-4);
    }
}
