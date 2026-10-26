use crate::constants::BODY_RADIUS;
use crate::math::{surface_frame, Vec3};
use crate::scene::{BoxInstance, LineLightInstance, SphereInstance};

pub struct PlanetScene {
    pub lake: Option<super::lake::LakeSurface>,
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
            lake: None,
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
        let authored = super::authoring::planet_geometry();
        let (origin, up, _, _) = surface_frame(
            body_center,
            body_radius,
            authored.latitude,
            authored.longitude,
        );
        let render_origin = origin.add(up.scale(authored.eye_height));
        let boxes = authored.boxes;

        Self {
            lake: None,
            ring: None,
            collider_roles: vec![crate::scene::PhysicsColliderRole::StaticWall; boxes.len()],
            render_origin,
            body_center,
            body_radius,
            spheres: authored.spheres,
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
