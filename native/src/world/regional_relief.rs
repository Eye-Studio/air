//! Off-by-default local QA admission for regional-v1 relief (`RegionalFineReliefPacket`).
//! Not streaming or production relief publication.

use super::relief_packet::{
    max_regional_transfer_payload_bytes, RegionalFineReliefPacket, MAX_MANIFEST_BYTES,
};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

/// Desktop CLI manifest/payload pair; absent unless both flags are set.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegionalReliefQaPaths {
    pub manifest: PathBuf,
    pub payload: PathBuf,
}

/// Absolute directory of prebuilt `{x}-{y}-manifest.json` / `{x}-{y}-payload.bin` regional transfers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegionalReliefLocalPack {
    pub directory: PathBuf,
}

pub fn regional_pack_tile_paths(directory: &Path, x: usize, y: usize) -> (PathBuf, PathBuf) {
    (
        directory.join(format!("{x}-{y}-manifest.json")),
        directory.join(format!("{x}-{y}-payload.bin")),
    )
}

/// Explicit dry-Earth relief graph; do not derive from `SceneRequirements::global_relief`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlanetReliefGraph {
    OverviewV1,
    RegionalV1,
}

/// Nonblocking ceiling before explicit regional CLI launch falls back to overview once.
pub const REGIONAL_RELIEF_QA_ADMISSION_DEADLINE: Duration = Duration::from_secs(30);

/// Earth scene GPU admission while explicit regional QA paths are active.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RegionalReliefPlanetAdmission {
    /// Await validated local files; do not select a warmup cohort yet.
    Pending,
    ProceedOverview,
    ProceedRegional,
}

pub fn should_commit_planet_load_after_qa(
    admission: RegionalReliefPlanetAdmission,
    ignore_late_ready: bool,
    warmup_committed: bool,
) -> bool {
    if warmup_committed || admission == RegionalReliefPlanetAdmission::Pending {
        return false;
    }
    !(admission == RegionalReliefPlanetAdmission::ProceedRegional && ignore_late_ready)
}

pub fn planet_load_admission(
    qa_paths: Option<&RegionalReliefQaPaths>,
    qa_state: &RegionalReliefQaState,
    wait_started: Option<Instant>,
    now: Instant,
) -> RegionalReliefPlanetAdmission {
    if qa_paths.is_none() {
        return RegionalReliefPlanetAdmission::ProceedOverview;
    }
    match qa_state {
        RegionalReliefQaState::Ready { .. } => RegionalReliefPlanetAdmission::ProceedRegional,
        RegionalReliefQaState::Failed { .. } => RegionalReliefPlanetAdmission::ProceedOverview,
        RegionalReliefQaState::Loading { .. } | RegionalReliefQaState::Off => {
            if wait_started.is_some_and(|started| {
                now.duration_since(started) >= REGIONAL_RELIEF_QA_ADMISSION_DEADLINE
            }) {
                RegionalReliefPlanetAdmission::ProceedOverview
            } else {
                RegionalReliefPlanetAdmission::Pending
            }
        }
    }
}

#[derive(Clone, Debug)]
pub enum RegionalReliefQaEvent {
    Ready,
    Failed(String),
}

pub enum RegionalReliefQaState {
    Off,
    Loading {
        paths: RegionalReliefQaPaths,
        receiver: Receiver<Result<Arc<RegionalFineReliefPacket>, String>>,
    },
    Ready {
        paths: RegionalReliefQaPaths,
        packet: Arc<RegionalFineReliefPacket>,
    },
    Failed {
        paths: RegionalReliefQaPaths,
        error: String,
    },
}

impl Default for RegionalReliefQaState {
    fn default() -> Self {
        Self::Off
    }
}

impl RegionalReliefQaState {
    pub fn recorded_error(&self) -> Option<&str> {
        match self {
            Self::Failed { error, .. } => Some(error.as_str()),
            _ => None,
        }
    }

    pub fn ready_packet(&self) -> Option<Arc<RegionalFineReliefPacket>> {
        match self {
            Self::Ready { packet, .. } => Some(Arc::clone(packet)),
            _ => None,
        }
    }

    pub fn start_if_needed(
        &mut self,
        paths: &RegionalReliefQaPaths,
        body_radius: f64,
    ) {
        if matches!(
            self,
            Self::Loading { paths: active, .. } if active == paths
        ) {
            return;
        }
        if let Self::Ready { paths: active, .. } = self {
            if active == paths {
                return;
            }
        }
        let manifest = paths.manifest.clone();
        let payload = paths.payload.clone();
        let qa_paths = paths.clone();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = tx.send(read_bounded_and_decode(
                &manifest,
                &payload,
                body_radius,
                None,
            ));
        });
        *self = Self::Loading {
            paths: qa_paths,
            receiver: rx,
        };
    }

    pub fn poll(&mut self) -> Option<RegionalReliefQaEvent> {
        let receiver = match self {
            Self::Loading { receiver, .. } => receiver,
            _ => return None,
        };
        match receiver.try_recv() {
            Ok(Ok(packet)) => {
                let paths = match std::mem::replace(self, Self::Off) {
                    Self::Loading { paths, .. } => paths,
                    _ => unreachable!(),
                };
                *self = Self::Ready {
                    paths,
                    packet,
                };
                Some(RegionalReliefQaEvent::Ready)
            }
            Ok(Err(error)) => {
                let paths = match std::mem::replace(self, Self::Off) {
                    Self::Loading { paths, .. } => paths,
                    _ => unreachable!(),
                };
                let event = RegionalReliefQaEvent::Failed(error.clone());
                *self = Self::Failed { paths, error };
                Some(event)
            }
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => {
                let paths = match std::mem::replace(self, Self::Off) {
                    Self::Loading { paths, .. } => paths,
                    _ => unreachable!(),
                };
                let error = "regional relief QA decode thread exited without a result".to_owned();
                let event = RegionalReliefQaEvent::Failed(error.clone());
                *self = Self::Failed { paths, error };
                Some(event)
            }
        }
    }
}

pub(crate) fn read_bounded_and_decode(
    manifest_path: &Path,
    payload_path: &Path,
    body_radius: f64,
    expected_tile: Option<(usize, usize)>,
) -> Result<Arc<RegionalFineReliefPacket>, String> {
    let manifest = read_bounded_file(manifest_path, MAX_MANIFEST_BYTES, "manifest")?;
    let payload =
        read_bounded_file(payload_path, max_regional_transfer_payload_bytes(), "payload")?;
    let packet = RegionalFineReliefPacket::decode(&manifest, &payload, body_radius)?;
    if let Some((tile_x, tile_y)) = expected_tile {
        let (actual_x, actual_y) = packet.region_tiles();
        if actual_x != tile_x || actual_y != tile_y {
            return Err(format!(
                "regional relief pack tile address mismatch: expected ({tile_x},{tile_y}), manifest has ({actual_x},{actual_y})"
            ));
        }
    }
    Ok(Arc::new(packet))
}

pub fn read_regional_pack_tile(
    pack: &RegionalReliefLocalPack,
    tile_x: usize,
    tile_y: usize,
    body_radius: f64,
) -> Result<Arc<RegionalFineReliefPacket>, String> {
    let (manifest, payload) = regional_pack_tile_paths(&pack.directory, tile_x, tile_y);
    read_bounded_and_decode(&manifest, &payload, body_radius, Some((tile_x, tile_y)))
}

fn read_bounded_file(path: &Path, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
    let meta = std::fs::metadata(path)
        .map_err(|err| format!("regional relief QA {label} unreadable: {err}"))?;
    if !meta.is_file() {
        return Err(format!("regional relief QA {label} is not a regular file"));
    }
    let len = meta.len();
    let bytes = usize::try_from(len)
        .map_err(|_| format!("regional relief QA {label} byte count overflow"))?;
    if bytes > max_bytes {
        return Err(format!(
            "regional relief QA {label} exceeds {max_bytes} byte bound"
        ));
    }
    let mut file = File::open(path)
        .map_err(|err| format!("regional relief QA {label} open failed: {err}"))?;
    let limit = (max_bytes as u64).saturating_add(1);
    let mut payload = Vec::new();
    file.take(limit)
        .read_to_end(&mut payload)
        .map_err(|err| format!("regional relief QA {label} read failed: {err}"))?;
    if payload.len() > max_bytes {
        return Err(format!(
            "regional relief QA {label} exceeds {max_bytes} byte bound"
        ));
    }
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::time::Duration;

    #[test]
    fn oversize_manifest_fails_before_decode() {
        let dir = std::env::temp_dir().join("air-regional-relief-qa-test");
        let _ = std::fs::create_dir_all(&dir);
        let manifest = dir.join("oversize.json");
        let payload = dir.join("empty.bin");
        let mut file = std::fs::File::create(&manifest).unwrap();
        file.write_all(&vec![b' '; MAX_MANIFEST_BYTES + 1]).unwrap();
        std::fs::write(&payload, []).unwrap();
        let err = read_bounded_and_decode(&manifest, &payload, 6_371_000.25, None)
            .err().expect("oversize manifest must be rejected");
        assert!(err.contains("byte bound"), "{err}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn poll_records_failure_and_retains_state() {
        let dir = std::env::temp_dir().join("air-regional-relief-qa-fail");
        let _ = std::fs::create_dir_all(&dir);
        let paths = RegionalReliefQaPaths {
            manifest: dir.join("bad.json"),
            payload: dir.join("bad.bin"),
        };
        std::fs::write(&paths.manifest, b"not-json").unwrap();
        std::fs::write(&paths.payload, b"tiny").unwrap();
        let mut state = RegionalReliefQaState::default();
        state.start_if_needed(&paths, 6_371_000.25);
        let mut event = None;
        for _ in 0..200 {
            if let Some(e) = state.poll() {
                event = Some(e);
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(matches!(event, Some(RegionalReliefQaEvent::Failed(_))));
        assert!(state.recorded_error().is_some());
        assert!(state.ready_packet().is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn bounded_read_enforces_limit_after_metadata() {
        let dir = std::env::temp_dir().join("air-regional-relief-qa-toctou");
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("oversize.bin");
        std::fs::write(&path, vec![0_u8; 5]).unwrap();
        let err = read_bounded_file(&path, 4, "payload")
            .err()
            .expect("bound enforced");
        assert!(err.contains("byte bound"), "{err}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn planet_load_admission_deadline_overview_once() {
        use std::time::Duration;
        let paths = RegionalReliefQaPaths {
            manifest: PathBuf::from("m.json"),
            payload: PathBuf::from("p.bin"),
        };
        let state = RegionalReliefQaState::Loading {
            paths: paths.clone(),
            receiver: mpsc::channel().1,
        };
        let started = Instant::now() - REGIONAL_RELIEF_QA_ADMISSION_DEADLINE - Duration::from_millis(1);
        assert_eq!(
            planet_load_admission(Some(&paths), &state, Some(started), Instant::now()),
            RegionalReliefPlanetAdmission::ProceedOverview
        );
    }

    #[test]
    fn stale_regional_ready_after_overview_commit_is_ignored() {
        assert!(!should_commit_planet_load_after_qa(
            RegionalReliefPlanetAdmission::ProceedRegional,
            true,
            false,
        ));
        assert!(!should_commit_planet_load_after_qa(
            RegionalReliefPlanetAdmission::ProceedRegional,
            false,
            true,
        ));
        assert!(should_commit_planet_load_after_qa(
            RegionalReliefPlanetAdmission::ProceedRegional,
            false,
            false,
        ));
    }

    #[test]
    fn planet_load_admission_stays_pending_before_deadline() {
        let paths = RegionalReliefQaPaths {
            manifest: PathBuf::from("m.json"),
            payload: PathBuf::from("p.bin"),
        };
        let state = RegionalReliefQaState::Loading {
            paths: paths.clone(),
            receiver: mpsc::channel().1,
        };
        assert_eq!(
            planet_load_admission(Some(&paths), &state, Some(Instant::now()), Instant::now()),
            RegionalReliefPlanetAdmission::Pending
        );
    }

    #[test]
    fn off_and_failed_states_do_not_expose_packet() {
        assert!(RegionalReliefQaState::Off.ready_packet().is_none());
        let paths = RegionalReliefQaPaths {
            manifest: PathBuf::from("m.json"),
            payload: PathBuf::from("p.bin"),
        };
        let failed = RegionalReliefQaState::Failed {
            paths,
            error: "decode rejected".into(),
        };
        assert!(failed.ready_packet().is_none());
        assert_eq!(failed.recorded_error(), Some("decode rejected"));
    }
}
