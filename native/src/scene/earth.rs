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

#[cfg(feature = "native-jolt")]
pub(crate) mod etopo_contact_stream {
    use crate::math::Vec3;
    use crate::physics::{
        etopo_contact::{build_etopo_contact_patch, build_fine_etopo_contact_patch, pack_contact_patch},
        jolt::{TerrainHeightfieldDesc, Vec3f64},
    };
    use crate::scene::{surface_packets, PlanetScene};
    use crate::world::fine_relief_tiles::FineWindowKey;
    use std::sync::mpsc::{Receiver, SyncSender, TryRecvError};
    use std::sync::Arc;

    pub const PATCH_CELLS: usize = 32;
    pub const PATCH_SPACING_M: f64 = 32.0;
    const HALF_SPAN_M: f64 = PATCH_CELLS as f64 * PATCH_SPACING_M * 0.5;
    const PREPARE_RADIUS_M: f64 = HALF_SPAN_M * 0.5;
    const MAX_READY_LIFETIME_FRAMES: u32 = 240;
    pub const MAX_PUBLISH_ATTEMPTS: u8 = 3;

    #[derive(Clone, Debug)]
    pub struct PreparedContactPatch {
        pub stream_generation: u64,
        /// World-space patch anchor (contact center), separate from scene render anchor.
        pub contact_center: Vec3,
        pub scene_render_origin: Vec3,
        pub packet: Vec<f32>,
        pub jolt: TerrainHeightfieldDesc,
        pub fine_source: bool,
        pub fine_key: Option<FineWindowKey>,
        pub recentered: bool,
        pub publish_attempts: u8,
    }

    pub struct EtopoContactStream {
        stream_generation: u64,
        contact_center: Vec3,
        scene_render_origin: Vec3,
        body_center: Vec3,
        relief: Arc<crate::world::relief_packet::GlobalReliefPacket>,
        fine_tiles: Option<Arc<crate::world::fine_relief_tiles::FineReliefTiles>>,
        published_fine_key: Option<FineWindowKey>,
        worker: Option<Receiver<Result<PreparedContactPatch, String>>>,
        worker_focus: Option<Vec3>,
        ready: Option<(PreparedContactPatch, u32)>,
        walk_qa: bool,
        pub qa_log: Vec<String>,
    }

    pub fn walk_qa_enabled() -> bool {
        std::env::var("AIR_NATIVE_ETOPO_CONTACT_WALK_QA").as_deref() == Ok("1")
    }

    impl EtopoContactStream {
        pub fn begin(planet: &PlanetScene, stream_generation: u64) -> Result<Self, String> {
            let terrain = planet
                .terrain
                .as_ref()
                .ok_or("Earth-site stream requires terrain".to_string())?;
            let contact_center = terrain
                .contact_center
                .ok_or("Earth-site stream requires contact center".to_string())?;
            let relief = terrain
                .global_relief
                .clone()
                .ok_or("Earth-site stream requires overview relief".to_string())?;
            Ok(Self {
                stream_generation,
                contact_center,
                scene_render_origin: planet.render_origin,
                body_center: planet.body_center,
                relief,
                fine_tiles: terrain.fine_tiles.clone(),
                published_fine_key: terrain.fine_key,
                worker: None,
                worker_focus: None,
                ready: None,
                walk_qa: walk_qa_enabled(),
                qa_log: Vec::new(),
            })
        }

        pub fn stream_generation(&self) -> u64 {
            self.stream_generation
        }

        pub fn contact_center(&self) -> Vec3 {
            self.contact_center
        }

        pub fn discard_worker(&mut self) {
            self.worker = None;
            self.worker_focus = None;
        }

        pub fn invalidate(&mut self, generation: u64) {
            self.stream_generation = generation;
            self.discard_worker();
            self.ready = None;
        }

        pub fn note_player_world(&mut self, player_world: Vec3) {
            if self.worker.is_some() {
                return;
            }
            if self.worker.is_some() || self.ready.is_some() {
                if let Some((_, age)) = &mut self.ready {
                    *age = age.saturating_add(1);
                    if *age > MAX_READY_LIFETIME_FRAMES {
                        self.ready = None;
                    }
                }
            }
            let offset = player_world.sub(self.contact_center);
            if offset.length() < PREPARE_RADIUS_M {
                return;
            }
            let focus = player_world;
            if self.worker_focus.is_some_and(|f| f.sub(focus).length() < PREPARE_RADIUS_M * 0.25)
            {
                return;
            }
            self.start_worker(focus);
        }

        fn start_worker(&mut self, focus: Vec3) {
            self.discard_worker();
            let (send, receive): (SyncSender<_>, Receiver<_>) =
                std::sync::mpsc::sync_channel(1);
            let stream_generation = self.stream_generation;
            let body_center = self.body_center;
            let scene_render_origin = self.scene_render_origin;
            let relief = self.relief.clone();
            let fine_tiles = self.fine_tiles.clone();
            let worker_focus = focus;
            let started = std::thread::Builder::new()
                .name("air-etopo-contact".into())
                .spawn(move || {
                    let _ = send.send(prepare_patch(
                        stream_generation,
                        body_center,
                        scene_render_origin,
                        worker_focus,
                        relief,
                        fine_tiles,
                    ));
                })
                .is_ok();
            if started {
                self.worker = Some(receive);
                self.worker_focus = Some(focus);
            }
        }

        pub fn poll_ready(&mut self) -> Option<Result<PreparedContactPatch, String>> {
            let Some(worker) = &self.worker else {
                return None;
            };
            match worker.try_recv() {
                Ok(result) => {
                    self.worker = None;
                    self.worker_focus = None;
                    match &result {
                        Ok(patch) if patch.stream_generation == self.stream_generation => {
                            self.ready = Some((patch.clone(), 0));
                        }
                        Ok(_) => return Some(Err("stale contact patch".into())),
                        Err(error) => {
                            if self.walk_qa {
                                self.qa_log
                                    .push(format!("contact patch prepare error: {error}"));
                            }
                            log::warn!("ETOPO contact prepare: {error}");
                        }
                    }
                    Some(result)
                }
                Err(TryRecvError::Empty) => None,
                Err(TryRecvError::Disconnected) => {
                    self.worker = None;
                    self.worker_focus = None;
                    Some(Err("Earth contact worker disconnected".into()))
                }
            }
        }

        pub fn take_publishable(
            &mut self,
            player_world: Vec3,
        ) -> Option<PreparedContactPatch> {
            let (patch, _) = self.ready.take()?;
            if patch.stream_generation != self.stream_generation {
                return None;
            }
            if patch.contact_center.sub(self.contact_center).length() < PREPARE_RADIUS_M * 0.5 {
                return None;
            }
            let recentered = patch.contact_center.sub(self.contact_center).length() > 1.0;
            let mut patch = patch;
            patch.recentered = recentered;
            let _ = player_world;
            Some(patch)
        }

        pub fn restore_unpublished(&mut self, patch: PreparedContactPatch) {
            if patch.publish_attempts >= MAX_PUBLISH_ATTEMPTS {
                log::warn!("ETOPO contact patch discarded after publish retries");
                return;
            }
            self.ready = Some((patch, 0));
        }

        pub fn acknowledge_publication(&mut self, patch: &PreparedContactPatch) {
            if self.walk_qa {
                if patch.fine_source && self.published_fine_key != patch.fine_key {
                    self.qa_log.push(format!(
                        "fine_source crossing key={:?}",
                        patch.fine_key
                    ));
                }
                if patch.recentered {
                    self.qa_log
                        .push(format!("local recenter origin={:?}", patch.contact_center));
                }
            }
            self.contact_center = patch.contact_center;
            self.published_fine_key = patch.fine_key;
        }

        #[cfg(test)]
        pub(crate) fn stage_test_patch(&mut self, patch: PreparedContactPatch, walk_qa: bool) {
            self.walk_qa = walk_qa;
            self.ready = Some((patch, 0));
        }

        pub fn has_ready_patch(&self) -> bool {
            self.ready.is_some()
        }
    }

    pub(crate) fn prepare_patch(
        stream_generation: u64,
        body_center: Vec3,
        scene_render_origin: Vec3,
        focus_world: Vec3,
        relief: Arc<crate::world::relief_packet::GlobalReliefPacket>,
        fine_tiles: Option<Arc<crate::world::fine_relief_tiles::FineReliefTiles>>,
    ) -> Result<PreparedContactPatch, String> {
        let center = Vec3f64::new(body_center.x, body_center.y, body_center.z);
        let focus = Vec3f64::new(focus_world.x, focus_world.y, focus_world.z);
        let (lat, lon) = geodetic_from_world(focus, body_center)?;
        let fine_key = FineWindowKey::at(lat, lon)?;
        let fine_window = match (&fine_tiles, fine_key) {
            (Some(tiles), Some(key)) => Some(tiles.load(relief.clone(), key)?),
            _ => None,
        };
        let patch = match &fine_window {
            Some(window) => build_fine_etopo_contact_patch(
                window,
                center,
                focus,
                PATCH_CELLS,
                PATCH_SPACING_M,
            )?,
            None => build_etopo_contact_patch(
                &relief,
                center,
                focus,
                PATCH_CELLS,
                PATCH_SPACING_M,
            )?,
        };
        let contact_center = Vec3::new(patch.origin.x, patch.origin.y, patch.origin.z);
        let anchor = Vec3f64::new(
            scene_render_origin.x,
            scene_render_origin.y,
            scene_render_origin.z,
        );
        let packet = pack_contact_patch(&patch, anchor)?;
        surface_packets::terrain_origins(&packet)?;
        let jolt = surface_packets::jolt_heightfield(&packet, scene_render_origin)?;
        jolt.validate()?;
        Ok(PreparedContactPatch {
            stream_generation,
            contact_center,
            scene_render_origin,
            packet,
            jolt,
            fine_source: fine_window.is_some(),
            fine_key,
            recentered: false,
            publish_attempts: 0,
        })
    }

    pub fn validate_contact_publication(
        packet: &[f32],
        scene_render_origin: Vec3,
        jolt: &TerrainHeightfieldDesc,
        sample_local: Vec3,
    ) -> Result<(), String> {
        if surface_packets::terrain_origins(packet)?.is_empty() {
            return Err("Terrain packet disabled".into());
        }
        jolt.validate()?;
        let rebuilt = surface_packets::jolt_heightfield(packet, scene_render_origin)?;
        if rebuilt.cells != jolt.cells
            || rebuilt.spacing != jolt.spacing
            || rebuilt.heights != jolt.heights
        {
            return Err("Jolt lattice disagrees with GPU surface packet".into());
        }
        let clearance = surface_packets::ground_clearance(packet, sample_local)
            .ok_or("Terrain sample outside contact patch")?;
        if !clearance.0.is_finite() || clearance.0.abs() > HALF_SPAN_M {
            return Err("Terrain sample outside local contact volume".into());
        }
        Ok(())
    }

    pub fn apply_prepared_to_planet(planet: &mut PlanetScene, patch: &PreparedContactPatch) {
        if let Some(terrain) = planet.terrain.as_mut() {
            terrain.terrain = patch.packet.clone();
            terrain.fine_key = patch.fine_key;
            terrain.contact_center = Some(patch.contact_center);
        }
    }

    fn geodetic_from_world(world: Vec3f64, body_center: Vec3) -> Result<(f64, f64), String> {
        let relative = Vec3::new(
            world.x - body_center.x,
            world.y - body_center.y,
            world.z - body_center.z,
        );
        let r = relative.length();
        if !r.is_finite() || r <= 0.0 {
            return Err("invalid focus radius".into());
        }
        let lat = relative.y.atan2((relative.x * relative.x + relative.z * relative.z).sqrt());
        let lon = relative.x.atan2(relative.z);
        Ok((lat.to_degrees(), lon.to_degrees()))
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::scene::PlanetScene;

        #[test]
        fn overlap_prepare_keeps_published_center_until_handoff() {
            let planet = PlanetScene::etopo_qa_spawn("23,179.999").unwrap();
            let mut stream = EtopoContactStream::begin(&planet, 1).unwrap();
            let center = stream.contact_center();
            let east = center.add(Vec3::new(1.0, 0.0, 0.0).scale(PREPARE_RADIUS_M + 8.0));
            stream.note_player_world(east);
            assert!(stream.worker.is_some());
            let north = center.add(Vec3::new(0.0, 0.0, 1.0).scale(PREPARE_RADIUS_M + 8.0));
            stream.note_player_world(north);
            assert!(stream.worker.is_some());
            stream.invalidate(2);
            assert!(stream.ready.is_none());
            assert_eq!(stream.contact_center().sub(center).length(), 0.0);
        }

        #[test]
        fn worker_result_stale_generation_is_rejected() {
            let planet = PlanetScene::etopo_qa_spawn("23,0").unwrap();
            let mut stream = EtopoContactStream::begin(&planet, 1).unwrap();
            let center = stream.contact_center();
            let focus = center.add(Vec3::new(300.0, 0.0, 0.0));
            let patch = prepare_patch(
                1,
                planet.body_center,
                planet.render_origin,
                focus,
                planet.prepared_global_relief().unwrap().clone(),
                None,
            )
            .unwrap();
            let mut stale = patch.clone();
            stale.stream_generation = 99;
            stream.ready = Some((stale, 0));
            stream.stream_generation = 2;
            assert!(stream.take_publishable(focus).is_none());
            assert_eq!(stream.contact_center().sub(center).length(), 0.0);
            stream.ready = Some((patch, 0));
            stream.stream_generation = 1;
            let published = stream.take_publishable(focus).expect("handoff");
            assert!(published.contact_center.sub(stream.contact_center()).length() > 1.0);
            stream.acknowledge_publication(&published);
            assert!(published.contact_center.sub(stream.contact_center()).length() < 1e-6);
        }

        #[test]
        fn validate_uses_packet_local_not_geocentric_sample() {
            let planet = PlanetScene::etopo_qa_spawn("23,0").unwrap();
            let focus = planet
                .terrain
                .as_ref()
                .and_then(|t| t.contact_center)
                .unwrap()
                .add(Vec3::new(300.0, 0.0, 0.0));
            let patch = prepare_patch(
                1,
                planet.body_center,
                planet.render_origin,
                focus,
                planet.prepared_global_relief().unwrap().clone(),
                None,
            )
            .unwrap();
            let geocentric = patch.contact_center.sub(planet.body_center);
            assert!(validate_contact_publication(
                &patch.packet,
                patch.scene_render_origin,
                &patch.jolt,
                geocentric,
            )
            .is_err());
            assert!(validate_contact_publication(
                &patch.packet,
                patch.scene_render_origin,
                &patch.jolt,
                focus.sub(planet.render_origin),
            )
            .is_ok());
        }

        #[test]
        fn apply_prepared_preserves_scene_render_origin() {
            let mut planet = PlanetScene::etopo_qa_spawn("23,0").unwrap();
            let anchor = planet.render_origin;
            let focus = planet
                .terrain
                .as_ref()
                .and_then(|t| t.contact_center)
                .unwrap()
                .add(Vec3::new(400.0, 0.0, 0.0));
            let patch = prepare_patch(
                1,
                planet.body_center,
                planet.render_origin,
                focus,
                planet.prepared_global_relief().unwrap().clone(),
                None,
            )
            .unwrap();
            apply_prepared_to_planet(&mut planet, &patch);
            assert_eq!(planet.render_origin.sub(anchor).length(), 0.0);
            assert!(
                planet
                    .terrain
                    .as_ref()
                    .and_then(|t| t.contact_center)
                    .is_some_and(|c| c.sub(patch.contact_center).length() < 1e-6)
            );
        }

        #[test]
        fn failed_publication_restores_ready_and_keeps_contact_center() {
            let planet = PlanetScene::etopo_qa_spawn("23,0").unwrap();
            let mut stream = EtopoContactStream::begin(&planet, 1).unwrap();
            let before = stream.contact_center();
            let focus = before.add(Vec3::new(300.0, 0.0, 0.0));
            let patch = prepare_patch(
                1,
                planet.body_center,
                planet.render_origin,
                focus,
                planet.prepared_global_relief().unwrap().clone(),
                None,
            )
            .unwrap();
            stream.ready = Some((patch.clone(), 0));
            let handoff = stream.take_publishable(focus).expect("candidate");
            assert_eq!(stream.contact_center().sub(before).length(), 0.0);
            let mut rejected = handoff;
            rejected.publish_attempts = 1;
            stream.restore_unpublished(rejected);
            assert!(stream.has_ready_patch());
            assert_eq!(stream.contact_center().sub(before).length(), 0.0);
        }
    }
}
