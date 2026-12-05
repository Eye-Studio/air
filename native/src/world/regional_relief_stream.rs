//! Camera-driven local regional-v1 pack reads for explicit QA directories only.

use super::regional_relief::{read_regional_pack_tile, RegionalReliefLocalPack};
use super::relief_packet::{fine_relief_plan, geographic_from_body_relative, RegionalFineReliefPacket};
use crate::math::Vec3;
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::sync::Arc;
use std::thread;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FineReliefAddress {
    pub x: usize,
    pub y: usize,
}

impl FineReliefAddress {
    fn from_plan(plan: super::relief_packet::FineReliefPlan) -> Self {
        Self {
            x: plan.x,
            y: plan.y,
        }
    }
}

struct InFlightRead {
    address: FineReliefAddress,
    generation: u64,
    receiver: Receiver<Result<Arc<RegionalFineReliefPacket>, String>>,
}

/// One bounded background read; discards stale work on camera/scene generation change.
#[derive(Default)]
pub struct RegionalReliefLiveStream {
    generation: u64,
    resident: Option<FineReliefAddress>,
    failed: Option<FineReliefAddress>,
    in_flight: Option<InFlightRead>,
    last_payload_sha256: Option<String>,
}

pub enum RegionalReliefStreamEvent {
    Ready(Arc<RegionalFineReliefPacket>),
    Failed(String),
}

impl RegionalReliefLiveStream {
    pub fn reset_for_scene(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.failed = None;
        self.resident = None;
        self.last_payload_sha256 = None;
    }

    pub fn in_flight(&self) -> bool {
        self.in_flight.is_some()
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// Poll completed reads and optionally start one new read when the fine window changed.
    pub fn tick(
        &mut self,
        pack: &RegionalReliefLocalPack,
        body_radius: f64,
        camera_body_relative: Vec3,
        allow_load: bool,
    ) -> Option<RegionalReliefStreamEvent> {
        let requested = geographic_from_body_relative(
            camera_body_relative.x,
            camera_body_relative.y,
            camera_body_relative.z,
        )
        .and_then(|(lat, lon)| fine_relief_plan(lat, lon))
        .filter(|_| allow_load)
        .map(FineReliefAddress::from_plan);
        if let Some(job) = self.in_flight.as_ref() {
            if job.generation == self.generation && Some(job.address) == requested {
                return self.poll_in_flight();
            }
            if matches!(job.receiver.try_recv(), Err(TryRecvError::Empty)) {
                return None;
            }
            self.in_flight = None;
        }
        let address = requested?;
        if self.resident == Some(address) || self.failed == Some(address) {
            return None;
        }
        if self.in_flight.is_some() {
            return None;
        }
        self.start_load(pack, body_radius, address);
        None
    }

    fn poll_in_flight(&mut self) -> Option<RegionalReliefStreamEvent> {
        let receiver = match self.in_flight.as_ref() {
            Some(job) => &job.receiver,
            None => return None,
        };
        match receiver.try_recv() {
            Ok(Ok(packet)) => {
                let job = self.in_flight.take().expect("in flight");
                if job.generation != self.generation {
                    return None;
                }
                let sha = packet.payload_sha256().to_owned();
                if self.last_payload_sha256.as_deref() == Some(sha.as_str()) {
                    self.resident = Some(job.address);
                    self.failed = None;
                    return None;
                }
                self.resident = Some(job.address);
                self.failed = None;
                self.last_payload_sha256 = Some(sha);
                Some(RegionalReliefStreamEvent::Ready(packet))
            }
            Ok(Err(error)) => {
                let job = self.in_flight.take().expect("in flight");
                if job.generation != self.generation {
                    return None;
                }
                self.failed = Some(job.address);
                Some(RegionalReliefStreamEvent::Failed(error))
            }
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => {
                let job = self.in_flight.take().expect("in flight");
                if job.generation != self.generation {
                    return None;
                }
                self.failed = Some(job.address);
                Some(RegionalReliefStreamEvent::Failed(
                    "regional relief pack read thread exited without a result".into(),
                ))
            }
        }
    }

    fn start_load(
        &mut self,
        pack: &RegionalReliefLocalPack,
        body_radius: f64,
        address: FineReliefAddress,
    ) {
        let directory = pack.directory.clone();
        let generation = self.generation;
        let (tx, rx) = mpsc::channel();
        let tile_x = address.x;
        let tile_y = address.y;
        thread::spawn(move || {
            let pack = RegionalReliefLocalPack { directory };
            let _ = tx.send(read_regional_pack_tile(&pack, tile_x, tile_y, body_radius));
        });
        self.in_flight = Some(InFlightRead {
            address,
            generation,
            receiver: rx,
        });
    }

    pub fn request_address_change(
        &mut self,
        pack: &RegionalReliefLocalPack,
        body_radius: f64,
        address: FineReliefAddress,
    ) -> Option<RegionalReliefStreamEvent> {
        if self.resident == Some(address) {
            return self.poll_in_flight();
        }
        if self.in_flight.as_ref().is_some_and(|job| job.address == address) {
            return self.poll_in_flight();
        }
        self.generation = self.generation.wrapping_add(1);
        self.in_flight = None;
        self.failed = None;
        self.start_load(pack, body_radius, address);
        self.poll_in_flight()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::relief_packet::{fine_relief_plan, geographic_from_body_relative};
    use std::time::Duration;

    fn body_relative(lat: f64, lon: f64, altitude_m: f64) -> Vec3 {
        let plan = fine_relief_plan(lat, lon).expect("mid latitude plan");
        let _ = plan;
        let lat_r = lat.to_radians();
        let lon_r = lon.to_radians();
        let distance = 6_371_000.25 + altitude_m;
        Vec3::new(
            distance * lat_r.cos() * lon_r.sin(),
            distance * lat_r.sin(),
            distance * lat_r.cos() * lon_r.cos(),
        )
    }

    #[test]
    fn address_from_camera_uses_absolute_body_relative_f64() {
        let relative = body_relative(46.5, 9.5, 5000.0);
        let (lat, lon) = geographic_from_body_relative(relative.x, relative.y, relative.z).unwrap();
        let plan = fine_relief_plan(lat, lon).unwrap();
        assert_eq!(FineReliefAddress::from_plan(plan), FineReliefAddress { x: plan.x, y: plan.y });
    }

    #[test]
    fn stale_read_discarded_when_generation_advances() {
        let mut stream = RegionalReliefLiveStream::default();
        let (tx, rx) = mpsc::channel();
        stream.in_flight = Some(InFlightRead {
            address: FineReliefAddress { x: 35, y: 12 },
            generation: 1,
            receiver: rx,
        });
        stream.generation = 2;
        tx.send(Err("late".into())).ok();
        assert!(stream.poll_in_flight().is_none());
    }

    #[test]
    fn completed_read_for_previous_camera_region_is_ignored() {
        let pack = RegionalReliefLocalPack { directory: std::env::temp_dir() };
        let mut stream = RegionalReliefLiveStream::default();
        let (tx, rx) = mpsc::channel();
        stream.in_flight = Some(InFlightRead {
            address: FineReliefAddress { x: 35, y: 12 }, generation: 0, receiver: rx,
        });
        stream.resident = Some(FineReliefAddress { x: 36, y: 12 });
        tx.send(Err("stale result must not affect the current region".into())).unwrap();
        assert!(stream.tick(&pack, 6_371_000.0, body_relative(23.0, 3.0, 100.0), true).is_none());
        assert!(stream.in_flight.is_none() && stream.failed.is_none());
    }

    #[test]
    fn failed_address_not_retried_until_change() {
        let pack = RegionalReliefLocalPack {
            directory: std::env::temp_dir().join("air-regional-stream-missing-pack"),
        };
        let mut stream = RegionalReliefLiveStream::default();
        let relative = body_relative(46.5, 9.5, 5000.0);
        let (lat, lon) =
            geographic_from_body_relative(relative.x, relative.y, relative.z).unwrap();
        let address = FineReliefAddress::from_plan(fine_relief_plan(lat, lon).unwrap());
        stream.failed = Some(address);
        assert!(
            stream
                .tick(&pack, 6_371_000.25, relative, true)
                .is_none()
        );
        assert!(!stream.in_flight());
    }

    #[test]
    fn tick_does_not_start_second_read_while_first_in_flight() {
        let pack = RegionalReliefLocalPack {
            directory: std::env::temp_dir().join("air-regional-stream-one-flight"),
        };
        let mut stream = RegionalReliefLiveStream::default();
        let a = FineReliefAddress { x: 10, y: 11 };
        stream.start_load(&pack, 6_371_000.25, a);
        assert!(stream.in_flight());
        let relative = body_relative(-32.6, -70.0, 5000.0);
        assert!(
            stream.tick(&pack, 6_371_000.25, relative, true).is_none(),
            "tick must not queue another read while one is active"
        );
        assert_eq!(stream.in_flight.as_ref().map(|job| job.address), Some(a));
    }

    #[test]
    fn request_address_change_bumps_generation_and_replaces_load() {
        let pack = RegionalReliefLocalPack {
            directory: std::env::temp_dir().join("air-regional-stream-replace"),
        };
        let mut stream = RegionalReliefLiveStream::default();
        let before = stream.generation();
        stream.start_load(&pack, 6_371_000.25, FineReliefAddress { x: 5, y: 6 });
        stream.request_address_change(
            &pack,
            6_371_000.25,
            FineReliefAddress { x: 6, y: 6 },
        );
        assert!(stream.generation() > before);
        assert_eq!(
            stream.in_flight.as_ref().map(|job| job.address),
            Some(FineReliefAddress { x: 6, y: 6 })
        );
    }

    #[test]
    fn pack_tile_roundtrip_when_fixture_present() {
        let manifest = std::env::var_os("AIR_REGIONAL_RELIEF_MANIFEST");
        let payload = std::env::var_os("AIR_REGIONAL_RELIEF_PAYLOAD");
        let Some(manifest) = manifest else {
            return;
        };
        let Some(payload) = payload else {
            return;
        };
        let manifest = std::fs::read(manifest).expect("manifest");
        let payload = std::fs::read(payload).expect("payload");
        let packet =
            RegionalFineReliefPacket::decode(&manifest, &payload, 6_371_000.25).expect("decode");
        let (x, y) = packet.region_tiles();
        let dir = std::env::temp_dir().join("air-regional-stream-fixture-roundtrip");
        let _ = std::fs::create_dir_all(&dir);
        let (manifest_path, payload_path) =
            super::super::regional_relief::regional_pack_tile_paths(&dir, x, y);
        std::fs::write(&manifest_path, &manifest).unwrap();
        std::fs::write(&payload_path, &payload).unwrap();
        let pack = RegionalReliefLocalPack {
            directory: dir.clone(),
        };
        let loaded = read_regional_pack_tile(&pack, x, y, 6_371_000.25).expect("pack read");
        assert_eq!(loaded.payload_sha256(), packet.payload_sha256());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn poll_waits_for_coordinator_fixture_when_present() {
        let manifest_path = match std::env::var_os("AIR_REGIONAL_RELIEF_MANIFEST") {
            Some(path) => path,
            None => return,
        };
        let payload_path = match std::env::var_os("AIR_REGIONAL_RELIEF_PAYLOAD") {
            Some(path) => path,
            None => return,
        };
        let manifest = std::fs::read(manifest_path).expect("manifest");
        let payload = std::fs::read(payload_path).expect("payload");
        let packet =
            RegionalFineReliefPacket::decode(&manifest, &payload, 6_371_000.25).expect("decode");
        let (x, y) = packet.region_tiles();
        let dir = std::env::temp_dir().join("air-regional-stream-poll");
        let _ = std::fs::create_dir_all(&dir);
        let (mp, pp) = super::super::regional_relief::regional_pack_tile_paths(&dir, x, y);
        std::fs::write(&mp, &manifest).unwrap();
        std::fs::write(&pp, &payload).unwrap();
        let pack = RegionalReliefLocalPack { directory: dir.clone() };
        let mut stream = RegionalReliefLiveStream::default();
        stream.start_load(&pack, 6_371_000.25, FineReliefAddress { x, y });
        let mut ready = None;
        for _ in 0..400 {
            if let Some(RegionalReliefStreamEvent::Ready(loaded)) = stream.poll_in_flight() {
                ready = Some(loaded);
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        ready.expect("background read must complete");
        let _ = std::fs::remove_dir_all(dir);
    }
}
