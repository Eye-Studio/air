use crate::constants::BODY_RADIUS;
use crate::math::Vec3;
use crate::scene::{BoxInstance, BoxPhysics, LineLightInstance, SphereInstance, SpherePhysics};

pub struct PlanetScene {
    pub rocket: bool,
    pub forest: Option<super::forest_authoring::ForestAsset>,
    pub lake: Option<super::lake::LakeSurface>,
    pub terrain: Option<super::earth::EarthTerrain>,
    pub ring: Option<super::orbit::OrbitalRing>,
    pub collider_roles: Vec<crate::scene::PhysicsColliderRole>,
    pub render_origin: Vec3,
    pub body_center: Vec3,
    pub body_radius: f64,
    pub spheres: Vec<SphereInstance>,
    pub boxes: Vec<BoxInstance>,
    pub sphere_physics: Vec<SpherePhysics>,
    pub box_physics: Vec<BoxPhysics>,
    pub line_lights: Vec<LineLightInstance>,
}

impl PlanetScene {
    pub fn orbit_spawn() -> Self {
        let body_center = Vec3::new(0., -BODY_RADIUS, 0.);
        let ring = super::orbit::OrbitalRing::new(body_center, BODY_RADIUS);
        let position = ring.spawn_inside(super::player_shape::RADIUS);
        let up = Vec3::body_up(position, body_center);
        Self {
            rocket: false,
            forest: None,
            lake: None,
            terrain: None,
            ring: Some(ring),
            collider_roles: Vec::new(),
            render_origin: position
                .add(up.scale(super::player_shape::HEIGHT * 0.82 - super::player_shape::RADIUS)),
            body_center,
            body_radius: BODY_RADIUS,
            spheres: Vec::new(),
            boxes: Vec::new(),
            sphere_physics: Vec::new(),
            box_physics: Vec::new(),
            line_lights: Vec::new(),
        }
    }

    pub fn default_spawn() -> Self {
        let body_center = Vec3::new(0.0, -BODY_RADIUS, 0.0);
        let body_radius = BODY_RADIUS;
        let (authored, relative_origin, terrain) = super::earth::shared();
        let render_origin = body_center.add(relative_origin);
        let boxes = authored.boxes;

        Self {
            rocket: false,
            forest: None,
            lake: None,
            terrain: Some(terrain),
            ring: None,
            collider_roles: vec![crate::scene::PhysicsColliderRole::StaticWall; boxes.len()],
            render_origin,
            body_center,
            body_radius,
            spheres: authored.spheres,
            boxes,
            sphere_physics: authored.sphere_physics,
            box_physics: authored.box_physics,
            line_lights: Vec::new(),
        }
    }

    pub fn terrain_packet(&self) -> Option<&[f32]> {
        self.terrain
            .as_ref()
            .map(|t| t.terrain.as_slice())
            .or_else(|| self.lake.as_ref().map(|t| t.terrain.as_slice()))
            .or_else(|| self.forest.as_ref().and_then(|f| f.terrain.as_deref()))
    }
    pub fn surface_player_center(&self) -> Option<Vec3> {
        self.forest.as_ref().map(|f| Vec3::new(f.player_center[0],f.player_center[1],f.player_center[2])).or_else(|| self.terrain
            .as_ref()
            .map(|t| t.player_center)
            .or_else(|| self.lake.as_ref().map(|t| t.player_center)))
    }
    pub fn ground_clearance(&self, relative: Vec3) -> Option<(f64, Vec3)> {
        self.terrain_packet()
            .and_then(|p| super::surface_packets::ground_clearance(p, relative))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn house_floor_uses_radial_height_not_an_extra_global_y_offset() {
        let scene = PlanetScene::default_spawn();
        assert_eq!(scene.collider_roles.len(), scene.boxes.len());
        assert_eq!(scene.sphere_physics.len(), scene.spheres.len());
        assert_eq!(scene.box_physics.len(), scene.boxes.len());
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
        let clearance = scene
            .ground_clearance(floor.sub(scene.render_origin))
            .unwrap()
            .0;
        assert!(
            clearance.abs() < 0.002,
            "house floor must lie on DEM, clearance={clearance}"
        );
        assert!(floor.sub(scene.body_center).length() - scene.body_radius > 300.);
    }
}
