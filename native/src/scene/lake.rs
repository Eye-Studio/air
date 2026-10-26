//! Shared authored Lake snapshot. No wave formulas, solver, or GPU resources live here.
use super::{authoring, surface_packets, PlanetScene};
use crate::math::{surface_frame, Vec3};
use serde::Deserialize;
use surface_packets::contract::{terrain as t, water as w};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    schema_version: u32,
    geometry: serde_json::Value,
    player_center: [f64; 3],
    terrain: Vec<f32>,
    water: Vec<f32>,
}

pub struct LakeSurface {
    pub player_center: Vec3,
    pub terrain: Vec<f32>,
    pub water: [f32; w::HEADER_FLOATS],
}

impl LakeSurface {
    pub fn weather(&self) -> [f32; 2] {
        [self.water[w::HDR_STORM], self.water[w::HDR_WIND_SPEED]]
    }

    pub fn set_weather(&mut self, [storm, wind]: [f32; 2]) -> Result<(), String> {
        if !storm.is_finite()
            || !(0.0..=1.0).contains(&storm)
            || !wind.is_finite()
            || !(0.0..=50.0).contains(&wind)
        {
            return Err("Lake weather outside supported storm/wind range".into());
        }
        self.water[w::HDR_STORM] = storm;
        self.water[w::HDR_WIND_SPEED] = wind;
        Ok(())
    }

    /// Signed height above the exact packed triangle lattice (not the analytic sphere).
    pub fn ground_clearance(&self, relative_point: Vec3) -> Option<(f64, Vec3)> {
        let p = &self.terrain;
        let v = |offset| Vec3::new(p[offset] as f64, p[offset + 1] as f64, p[offset + 2] as f64);
        let up = v(t::HDR_UP_X);
        let delta = relative_point.sub(v(t::HDR_ORIGIN_X));
        let cells = p[t::HDR_CELLS] as usize;
        let x = (delta.dot(v(t::HDR_EAST_X)) - p[t::HDR_MIN_X] as f64) / p[t::HDR_SPACING] as f64;
        let z = (delta.dot(v(t::HDR_SOUTH_X)) - p[t::HDR_MIN_Z] as f64) / p[t::HDR_SPACING] as f64;
        if !(0.0..=cells as f64).contains(&x) || !(0.0..=cells as f64).contains(&z) {
            return None;
        }
        let i = (x.floor() as usize).min(cells - 1);
        let j = (z.floor() as usize).min(cells - 1);
        let u = x - i as f64;
        let v = z - j as f64;
        let n = t::HEADER_FLOATS + j * (cells + 1) + i;
        let [h00, h10, h01, h11] =
            [p[n], p[n + 1], p[n + cells + 1], p[n + cells + 2]].map(f64::from);
        let height = if u + v <= 1. {
            h00 * (1. - u - v) + h10 * u + h01 * v
        } else {
            h10 * (1. - v) + h01 * (1. - u) + h11 * (u + v - 1.)
        };
        Some((delta.dot(up) - height, up))
    }
}

fn parse(source: &str) -> Result<(authoring::PlanetGeometry, LakeSurface), String> {
    let packet: Packet = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if packet.schema_version != 1 || packet.player_center.iter().any(|v| !v.is_finite()) {
        return Err("Invalid authored Lake schema/player".into());
    }
    let geometry = authoring::parse(&packet.geometry.to_string())?;
    let origins = surface_packets::terrain_origins(&packet.terrain)?;
    if packet.terrain[t::HDR_VERSION] != t::VERSION as f32 || origins.len() != 1 {
        return Err("Authored Lake requires one enabled terrain heightfield".into());
    }
    if surface_packets::water_origin(&packet.water)?.is_none() {
        return Err("Authored Lake requires enabled water".into());
    }
    for (a, b) in [
        (t::HDR_ORIGIN_X, w::HDR_ORIGIN_X),
        (t::HDR_EAST_X, w::HDR_EAST_X),
        (t::HDR_UP_X, w::HDR_UP_X),
        (t::HDR_SOUTH_X, w::HDR_SOUTH_X),
    ] {
        if packet.terrain[a..a + 3] != packet.water[b..b + 3] {
            return Err("Authored Lake terrain/water frames differ".into());
        }
    }
    let water = packet.water.try_into().map_err(|_| "Water header size")?;
    Ok((
        geometry,
        LakeSurface {
            player_center: Vec3::new(
                packet.player_center[0],
                packet.player_center[1],
                packet.player_center[2],
            ),
            terrain: packet.terrain,
            water,
        },
    ))
}

impl PlanetScene {
    pub fn lake_spawn() -> Self {
        let (authored, lake) = parse(include_str!(concat!(env!("OUT_DIR"), "/lake-scene.json")))
            .expect("build-exported shared Lake contract");
        let body_radius = crate::constants::BODY_RADIUS;
        let body_center = Vec3::new(0., -body_radius, 0.);
        let (origin, up, _, _) = surface_frame(
            body_center,
            body_radius,
            authored.latitude,
            authored.longitude,
        );
        Self {
            rocket: false,
            lake: Some(lake),
            ring: None,
            collider_roles: vec![super::PhysicsColliderRole::StaticWall; authored.boxes.len()],
            render_origin: origin.add(up.scale(authored.eye_height)),
            body_center,
            body_radius,
            spheres: authored.spheres,
            boxes: authored.boxes,
            sphere_physics: authored.sphere_physics,
            box_physics: authored.box_physics,
            line_lights: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SOURCE: &str = include_str!(concat!(env!("OUT_DIR"), "/lake-scene.json"));

    #[test]
    fn authored_lake_owns_real_heightfield_water_and_dry_spawn() {
        let scene = PlanetScene::lake_spawn();
        let lake = scene.lake.as_ref().unwrap();
        let data = &lake.terrain;
        assert_eq!(data[t::HDR_CELLS], 256.);
        assert_eq!(data.len(), t::HEADER_FLOATS + 257 * 257);
        assert!(data[t::HDR_MIN_Y] < lake.water[w::HDR_BASE_LEVEL] - 5.);
        assert!(data[t::HDR_MAX_Y] > lake.water[w::HDR_BASE_LEVEL]);
        assert_eq!(lake.water[w::HDR_ENABLED], 1.);
        assert_eq!(scene.spheres.len(), crate::constants::MAX_SPHERES - 1);
        assert_eq!(scene.sphere_physics.len(), scene.spheres.len());
        assert_eq!(scene.box_physics.len(), scene.boxes.len());
        assert!(scene.boxes.len() > 10);
        let up = Vec3::new(
            data[t::HDR_UP_X] as f64,
            data[t::HDR_UP_Y] as f64,
            data[t::HDR_UP_Z] as f64,
        );
        let origin = Vec3::new(
            data[t::HDR_ORIGIN_X] as f64,
            data[t::HDR_ORIGIN_Y] as f64,
            data[t::HDR_ORIGIN_Z] as f64,
        );
        assert!(lake.player_center.sub(origin).dot(up) > lake.water[w::HDR_BASE_LEVEL] as f64 + 1.);
    }

    #[test]
    fn malformed_or_disagreeing_lake_packets_fail_closed() {
        for kind in 0..5 {
            let mut v: serde_json::Value = serde_json::from_str(SOURCE).unwrap();
            match kind {
                0 => v["schema_version"] = 2.into(),
                1 => v["water"][w::HDR_ENABLED] = 0.into(),
                2 => v["terrain"][t::HDR_SPACING] = 0.into(),
                3 => v["water"][w::HDR_ORIGIN_Y] = 999.into(),
                _ => {
                    v["terrain"].as_array_mut().unwrap().pop();
                }
            }
            assert!(parse(&v.to_string()).is_err(), "mutation {kind}");
        }
    }

    #[test]
    fn lake_weather_changes_only_shared_weather_fields() {
        let (_, mut lake) = parse(SOURCE).unwrap();
        let original = lake.water;
        assert_eq!(lake.weather(), [0.15, 4.]);
        lake.set_weather([1., 25.]).unwrap();
        assert_eq!(lake.weather(), [1., 25.]);
        for i in 0..w::HEADER_FLOATS {
            if i != w::HDR_STORM && i != w::HDR_WIND_SPEED {
                assert_eq!(lake.water[i], original[i]);
            }
        }
        let accepted = lake.water;
        for weather in [[f32::NAN, 4.], [1.1, 4.], [0., -1.], [0., f32::INFINITY]] {
            assert!(lake.set_weather(weather).is_err());
            assert_eq!(lake.water, accepted);
        }
    }
}
