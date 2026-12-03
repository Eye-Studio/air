//! Real shared DEM snapshot. No native height formula or imagery provider here.
use super::{authoring, rocket_authoring::RocketAuthoring, surface_packets};
use crate::math::Vec3;
use serde::Deserialize;
use surface_packets::contract::terrain as t;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    schema_version: u32,
    geometry: serde_json::Value,
    render_origin: [f64; 3],
    player_center: [f64; 3],
    terrain: Vec<f32>,
    rocket: serde_json::Value,
}
pub struct EarthTerrain {
    pub player_center: Vec3,
    pub terrain: Vec<f32>,
    pub global_relief: Option<std::sync::Arc<crate::world::relief_packet::GlobalReliefPacket>>,
    pub fine_relief: Option<std::sync::Arc<crate::world::fine_relief::FineReliefWindow>>,
    pub fine_tiles: Option<std::sync::Arc<crate::world::fine_relief_tiles::FineReliefTiles>>,
    pub fine_key: Option<crate::world::fine_relief_tiles::FineWindowKey>,
    #[cfg(feature = "native-jolt")]
    pub contact_center: Option<Vec3>,
}
fn vector(p: [f64; 3]) -> Vec3 {
    Vec3::new(p[0], p[1], p[2])
}
fn packet(source: &str) -> Result<Packet, String> {
    let p: Packet = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if p.schema_version != 1
        || p.render_origin
            .iter()
            .chain(&p.player_center)
            .any(|v| !v.is_finite())
    {
        return Err("Invalid shared Earth schema/frame".into());
    }
    let origins = surface_packets::terrain_origins(&p.terrain)?;
    if origins.len() != 1 || p.terrain[t::HDR_VERSION] != t::VERSION as f32 {
        return Err("Shared Earth requires one enabled DEM heightfield".into());
    }
    Ok(p)
}
pub(super) fn shared() -> (authoring::PlanetGeometry, Vec3, EarthTerrain) {
    let p = packet(include_str!(concat!(env!("OUT_DIR"), "/earth-scene.json")))
        .expect("build-exported DEM Earth contract");
    let geometry =
        authoring::parse(&p.geometry.to_string()).expect("shared Earth geometry contract");
    (
        geometry,
        vector(p.render_origin),
        EarthTerrain {
            player_center: vector(p.player_center),
            terrain: p.terrain,
            global_relief: None,
            fine_relief: None,
            fine_tiles: None,
            fine_key: None,
            #[cfg(feature = "native-jolt")]
            contact_center: None,
        },
    )
}
pub(super) fn rocket() -> RocketAuthoring {
    let p = packet(include_str!(concat!(env!("OUT_DIR"), "/earth-scene.json")))
        .expect("build-exported DEM Earth contract");
    RocketAuthoring::parse(&p.rocket.to_string()).expect("shared DEM Rocket contract")
}

