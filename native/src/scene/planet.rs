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

    #[cfg(feature = "native-jolt")]
    pub(crate) fn etopo_qa_spawn(site: &str) -> Result<Self, String> {
        Self::etopo_qa_spawn_with_tiles(site, None, None)
    }

    #[cfg(feature = "native-jolt")]
    pub(crate) fn etopo_qa_spawn_with_tiles(
        site: &str,
        fine_root: Option<&std::path::Path>,
        tiles_root: Option<&std::path::Path>,
    ) -> Result<Self, String> {
        use crate::physics::{
            etopo_contact::{build_etopo_contact_patch, build_fine_etopo_contact_patch, pack_contact_patch},
            jolt::Vec3f64,
        };
        use crate::world::default_relief::load_default_relief;
        let (lat, lon) = site
            .split_once(',')
            .ok_or("Expected ETOPO site as latitude,longitude")?;
        let parse = |value: &str| {
            value
                .trim()
                .parse::<f64>()
                .map_err(|_| "Invalid ETOPO site coordinate".to_string())
        };
        let (lat, lon) = (parse(lat)?, parse(lon)?);
        if !lat.is_finite() || !lon.is_finite() {
            return Err("ETOPO site coordinates must be finite".into());
        }
        let relief = load_default_relief(BODY_RADIUS)?;
        relief.coarse_height_at(lat, lon)?;
        let (sin_lat, cos_lat) = lat.to_radians().sin_cos();
        let (sin_lon, cos_lon) = lon.rem_euclid(360.0).to_radians().sin_cos();
        let up = Vec3f64::new(cos_lat * sin_lon, sin_lat, cos_lat * cos_lon);
        let center = Vec3f64::new(0.0, -BODY_RADIUS, 0.0);
        use crate::world::fine_relief_tiles::{FineReliefTiles, FineWindowKey};
        if fine_root.is_some() && tiles_root.is_some() {
            return Err("Choose a fixed fine window or an ETOPO tile pack, not both".into());
        }
        let fine_tiles = tiles_root
            .map(FineReliefTiles::open)
            .transpose()?
            .map(std::sync::Arc::new);
        let fine_key = if fine_tiles.is_some() {
            FineWindowKey::at(lat, lon)?
        } else {
            None
        };
        let fine = match (fine_root, &fine_tiles, fine_key) {
            (Some(root), _, _) => Some(crate::world::fine_relief::FineReliefWindow::load(
                relief.clone(),
                root,
            )?),
            (_, Some(tiles), Some(key)) => Some(tiles.load(relief.clone(), key)?),
            _ => None,
        }
        .map(std::sync::Arc::new);
        let focus = center.add(up.scale(BODY_RADIUS));
        let patch = match &fine {
            Some(window) => build_fine_etopo_contact_patch(window, center, focus, 32, 32.0)?,
            None => build_etopo_contact_patch(&relief, center, focus, 32, 32.0)?,
        };
        let anchor = patch.origin;
        let render_origin = Vec3::new(anchor.x, anchor.y, anchor.z);
        let terrain = pack_contact_patch(
            &patch,
            Vec3f64::new(render_origin.x, render_origin.y, render_origin.z),
        )?;
        let center_height = f64::from(patch.heights[16 * 33 + 16]);
        let spawn_height = center_height + super::player_shape::RADIUS + 0.05;
        Ok(Self {
            rocket: false,
            forest: None,
            lake: None,
            terrain: Some(super::earth::EarthTerrain {
                player_center: Vec3::new(up.x, up.y, up.z).scale(spawn_height),
                terrain,
                global_relief: Some(relief),
                fine_relief: fine,
                fine_tiles,
                fine_key,
                contact_center: Some(Vec3::new(anchor.x, anchor.y, anchor.z)),
            }),
            ring: None,
            collider_roles: Vec::new(),
            render_origin,
            body_center: Vec3::new(center.x, center.y, center.z),
            body_radius: BODY_RADIUS,
            spheres: Vec::new(),
            boxes: Vec::new(),
            sphere_physics: Vec::new(),
            box_physics: Vec::new(),
            line_lights: Vec::new(),
        })
    }

    pub(crate) fn prepared_global_relief(
        &self,
    ) -> Option<&std::sync::Arc<crate::world::relief_packet::GlobalReliefPacket>> {
        self.terrain.as_ref()?.global_relief.as_ref()
    }

    #[cfg(feature = "native-jolt")]
    pub(crate) fn is_desktop_earth_site(&self) -> bool {
        self.ring.is_none()
            && self.forest.is_none()
            && self.lake.is_none()
            && !self.rocket
            && self.boxes.is_empty()
            && self
                .terrain
                .as_ref()
                .and_then(|t| t.contact_center)
                .is_some()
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

    #[cfg(feature = "native-jolt")]
    #[test]
    fn etopo_site_spawn_uses_one_local_packet_without_authored_props() {
        let scene = PlanetScene::etopo_qa_spawn("23,179.999").unwrap();
        assert!(scene.boxes.is_empty() && scene.spheres.is_empty());
        let packet = scene.terrain_packet().expect("single shared terrain packet");
        assert!(crate::scene::surface_packets::terrain_origins(packet).is_ok());
        let expected_height =
            f64::from(scene.prepared_global_relief().unwrap().coarse_height_at(23.0, 179.999).unwrap());
        let radial = scene.render_origin.sub(scene.body_center).length();
        assert!((radial - scene.body_radius - expected_height).abs() < 0.002);
    }
}
