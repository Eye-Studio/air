//! Off-by-default local QA admission for regional-v1 relief (`RegionalFineReliefPacket`).
//! Not streaming or production relief publication.

use super::relief_packet::{
    max_regional_transfer_payload_bytes, RegionalFineReliefPacket, MAX_MANIFEST_BYTES,
};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::sync::Arc;
use std::thread;

/// Desktop CLI manifest/payload pair; absent unless both flags are set.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegionalReliefQaPaths {
    pub manifest: PathBuf,
    pub payload: PathBuf,
}

/// Explicit dry-Earth relief graph; do not derive from `SceneRequirements::global_relief`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlanetReliefGraph {
    OverviewV1,
    RegionalV1,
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
            let _ = tx.send(read_bounded_and_decode(&manifest, &payload, body_radius));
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

fn read_bounded_and_decode(
    manifest_path: &Path,
    payload_path: &Path,
    body_radius: f64,
) -> Result<Arc<RegionalFineReliefPacket>, String> {
    let manifest = read_bounded_file(manifest_path, MAX_MANIFEST_BYTES, "manifest")?;
    let payload =
        read_bounded_file(payload_path, max_regional_transfer_payload_bytes(), "payload")?;
    RegionalFineReliefPacket::decode(&manifest, &payload, body_radius).map(Arc::new)
}

fn read_bounded_file(path: &Path, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
    let meta = std::fs::metadata(path)
        .map_err(|err| format!("regional relief QA {label} unreadable: {err}"))?;
    let len = meta.len();
    let bytes = usize::try_from(len)
        .map_err(|_| format!("regional relief QA {label} byte count overflow"))?;
    if bytes > max_bytes {
        return Err(format!(
            "regional relief QA {label} exceeds {max_bytes} byte bound"
        ));
    }
    std::fs::read(path).map_err(|err| format!("regional relief QA {label} read failed: {err}"))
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
        let err = read_bounded_and_decode(&manifest, &payload, 6_371_000.25)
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
