//! CPU-side indexed BMNG window residency: interest, bounded decode, overview fallback.
//! No GPU resources and no synchronous JPEG decode on the render thread.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};

use crate::math::Vec3;

use super::earth_spawn_imagery::{
    build_terrain_imagery_gpu_mips, SpawnImageryAtlas, TerrainImageryGpuChain,
    TerrainImagerySourceLayout, SPAWN_ATLAS_SIZE, SPAWN_TERRAIN_TILE,
};
use super::indexed_bmng_imagery::{
    admit_indexed_bmng_window_atlas, indexed_bmng_window_at, indexed_bmng_pack_root_rel,
    probe_installed_indexed_bmng_pack, IndexedBmngZ7WindowAtlas,
};

/// Air body-fixed geodetic degrees from a position relative to the body center (+Y north, +Z Greenwich).
pub fn body_fixed_geodetic_degrees(relative: Vec3) -> Result<(f64, f64), String> {
    let r = relative.length();
    if !r.is_finite() || r <= 0.0 {
        return Err("bmng geodetic radius".into());
    }
    let x = relative.x / r;
    let y = relative.y / r;
    let z = relative.z / r;
    if !(x.is_finite() && y.is_finite() && z.is_finite()) {
        return Err("bmng geodetic components".into());
    }
    let lat = y.clamp(-1.0, 1.0).asin().to_degrees();
    let lon = x.atan2(z).to_degrees();
    Ok((lat, lon))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ResidencyPhase {
    Overview,
    Loading { window_key: String },
    Resident { window_key: String },
}

/// Decode-worker payload: straight CPU atlas plus ready GPU mip chain (no frame-time build).
#[derive(Clone, Debug, PartialEq)]
pub struct IndexedBmngResidentAtlas {
    pub window: IndexedBmngZ7WindowAtlas,
    pub gpu_mips: TerrainImageryGpuChain,
}

fn build_bmng_resident_atlas(window: IndexedBmngZ7WindowAtlas) -> Result<IndexedBmngResidentAtlas, String> {
    let gpu_mips = build_terrain_imagery_gpu_mips(
        &window.rgba,
        TerrainImagerySourceLayout::BmngOpaqueStraight,
    )?;
    Ok(IndexedBmngResidentAtlas { window, gpu_mips })
}

#[derive(Clone, Debug, PartialEq)]
pub struct IndexedBmngImageryPublication {
    pub terrain_tile: [f32; 4],
    pub window_key: String,
    pub atlas: Arc<IndexedBmngResidentAtlas>,
}

struct DecodeMessage {
    session: u64,
    window_key: String,
    zoom: u32,
    x0: u32,
    y0: u32,
    pack_rel: String,
    project_root: std::path::PathBuf,
}

struct DecodeOutcome {
    session: u64,
    window_key: String,
    result: Result<IndexedBmngResidentAtlas, String>,
}

const MAX_DUPLICATE_FAILURE_LOGS: u32 = 3;

/// Bounded residency controller: max one in-flight decode, session-scoped rejection.
pub struct IndexedBmngImageryResidency {
    session: u64,
    phase: ResidencyPhase,
    pack_installed: bool,
    overview: Option<SpawnImageryAtlas>,
    resident_atlas: Option<Arc<IndexedBmngResidentAtlas>>,
    pending: Option<DecodeMessage>,
    decode_rx: Option<mpsc::Receiver<DecodeOutcome>>,
    decode_thread: Option<JoinHandle<()>>,
    wanted_window_key: Option<String>,
    deferred_interest: Option<(f64, f64, u32)>,
    decode_failures: HashMap<String, u32>,
}

impl IndexedBmngImageryResidency {
    /// `bmng_data_root` — indexed pyramid (`tiles-lod`); `overview_root` — packaged spawn quartet only.
    pub fn new(bmng_data_root: &Path, overview_root: &Path) -> Self {
        let pack_installed = probe_installed_indexed_bmng_pack(bmng_data_root);
        let overview = super::earth_spawn_imagery::try_load(overview_root);
        Self {
            session: 1,
            phase: ResidencyPhase::Overview,
            pack_installed,
            overview,
            resident_atlas: None,
            pending: None,
            decode_rx: None,
            decode_thread: None,
            wanted_window_key: None,
            deferred_interest: None,
            decode_failures: HashMap::new(),
        }
    }

    pub fn pack_installed(&self) -> bool {
        self.pack_installed
    }

    pub fn overview_atlas(&self) -> Option<&SpawnImageryAtlas> {
        self.overview.as_ref()
    }

    pub fn overview_terrain_tile(&self) -> Option<[f32; 4]> {
        self.overview.as_ref().map(|o| o.terrain_tile)
    }

    pub fn overview_gpu_mips(&self) -> Option<&TerrainImageryGpuChain> {
        self.overview.as_ref().map(|o| &o.gpu_mips)
    }

    pub fn published_terrain_tile(&self) -> Option<[f32; 4]> {
        self.current_layer0_upload().map(|(_, tile)| tile)
    }

    pub fn phase(&self) -> &ResidencyPhase {
        &self.phase
    }

    /// Layer-0 texels and `terrain_tile` that must be uploaded together.
    pub fn current_layer0_upload(
        &self,
    ) -> Option<(&super::earth_spawn_imagery::CpuRgbaAtlas, [f32; 4])> {
        if let Some(atlas) = &self.resident_atlas {
            Some((&atlas.window.rgba, atlas.window.terrain_tile))
        } else {
            self.overview
                .as_ref()
                .map(|atlas| (&atlas.rgba, atlas.terrain_tile))
        }
    }

    /// Ready premultiplied-linear chain for GPU upload (worker or overview bootstrap).
    pub fn current_gpu_upload(&self) -> Option<&TerrainImageryGpuChain> {
        if let Some(atlas) = &self.resident_atlas {
            Some(&atlas.gpu_mips)
        } else {
            self.overview.as_ref().map(|o| &o.gpu_mips)
        }
    }

    pub fn reset_session(&mut self) {
        self.session = self.session.saturating_add(1);
        self.invalidate_in_flight();
        self.phase = ResidencyPhase::Overview;
        self.resident_atlas = None;
        self.pending = None;
        self.wanted_window_key = None;
        self.deferred_interest = None;
    }

    fn invalidate_in_flight(&mut self) {
        self.pending = None;
        self.wanted_window_key = None;
        self.deferred_interest = None;
    }

    fn drop_decode_pipe_if_worker_done(&mut self) {
        if let Some(handle) = self.decode_thread.as_ref() {
            if !handle.is_finished() {
                return;
            }
        }
        if let Some(handle) = self.decode_thread.take() {
            let _ = handle.join();
        }
        if self
            .decode_rx
            .as_ref()
            .is_some_and(|rx| rx.try_recv().is_err())
        {
            self.decode_rx = None;
        }
    }

    fn adopt_overview_fallback(&mut self) {
        self.phase = ResidencyPhase::Overview;
        self.resident_atlas = None;
    }

    fn retain_published_atlas(&mut self) {
        self.phase = self.resident_atlas.as_ref().map_or(ResidencyPhase::Overview, |atlas| {
            ResidencyPhase::Resident {
                window_key: atlas.window.window_key.clone(),
            }
        });
    }

    fn log_decode_failure(&mut self, window_key: &str, error: &str) {
        let count = self.decode_failures.entry(window_key.to_string()).or_insert(0);
        *count = count.saturating_add(1);
        if *count <= MAX_DUPLICATE_FAILURE_LOGS {
            log::info!("indexed BMNG decode rejected ({window_key}): {error}");
        }
    }

    fn failure_suppressed(&self, window_key: &str) -> bool {
        self.decode_failures
            .get(window_key)
            .copied()
            .unwrap_or(0)
            >= MAX_DUPLICATE_FAILURE_LOGS
    }

    /// Camera-driven interest; never blocks on IO.
    pub fn note_interest(&mut self, latitude: f64, longitude: f64, zoom: u32) {
        if !self.pack_installed {
            return;
        }
        let anchor = match indexed_bmng_window_at(latitude, longitude, zoom) {
            Ok(anchor) => anchor,
            Err(_) => return,
        };
        let key = anchor.window_key.clone();
        if self
            .resident_atlas
            .as_ref()
            .is_some_and(|atlas| atlas.window.window_key == key)
        {
            self.invalidate_in_flight();
            self.wanted_window_key = Some(key);
            self.retain_published_atlas();
            return;
        }
        if matches!(&self.phase, ResidencyPhase::Loading { window_key } if window_key == &key) {
            self.wanted_window_key = Some(key);
            self.deferred_interest = None;
            return;
        }
        if self.failure_suppressed(&key) {
            return;
        }
        self.wanted_window_key = Some(key.clone());
        if self.decode_in_flight() {
            self.deferred_interest = Some((latitude, longitude, zoom));
            return;
        }
        self.begin_load(anchor);
    }

    fn begin_load(&mut self, anchor: super::indexed_bmng_imagery::IndexedBmngImageryWindowAnchor) {
        let key = anchor.window_key.clone();
        self.invalidate_in_flight();
        self.wanted_window_key = Some(key.clone());
        self.phase = ResidencyPhase::Loading {
            window_key: key.clone(),
        };
        self.pending = Some(DecodeMessage {
            session: self.session,
            window_key: key,
            zoom: anchor.zoom,
            x0: anchor.x0,
            y0: anchor.y0,
            pack_rel: indexed_bmng_pack_root_rel().to_string(),
            project_root: std::path::PathBuf::new(),
        });
    }

    pub fn decode_in_flight(&self) -> bool {
        self.decode_rx.is_some()
    }

    fn take_pending_for_worker(&mut self, project_root: &Path) -> Option<DecodeMessage> {
        let msg = self.pending.take()?;
        if msg.session != self.session {
            return None;
        }
        if self.wanted_window_key.as_deref() != Some(msg.window_key.as_str()) {
            return None;
        }
        let mut msg = msg;
        msg.project_root = project_root.to_path_buf();
        Some(msg)
    }

    fn spawn_decode_worker(&mut self, msg: DecodeMessage) {
        if msg.session != self.session {
            return;
        }
        if self.wanted_window_key.as_deref() != Some(msg.window_key.as_str()) {
            return;
        }
        if self.decode_in_flight() {
            return;
        }
        let (tx, rx) = mpsc::channel();
        self.decode_rx = Some(rx);
        let session = msg.session;
        let window_key = msg.window_key.clone();
        let diagnostic_window_key = window_key.clone();
        let handle = thread::Builder::new()
            .name("air-indexed-bmng-decode".into())
            .spawn(move || {
                let result = admit_indexed_bmng_window_atlas(
                    &msg.project_root,
                    &msg.pack_rel,
                    msg.zoom,
                    msg.x0,
                    msg.y0,
                )
                .and_then(build_bmng_resident_atlas);
                let _ = tx.send(DecodeOutcome {
                    session,
                    window_key,
                    result,
                });
            });
        match handle {
            Ok(handle) => self.decode_thread = Some(handle),
            Err(error) => {
                self.decode_rx = None;
                self.decode_thread = None;
                self.log_decode_failure(&diagnostic_window_key, &format!("decode worker spawn: {error}"));
                self.retain_published_atlas();
            }
        }
    }

    /// Gfx boundary: take session-valid pending decode and spawn worker without exposing `DecodeMessage`.
    pub(crate) fn pump_pending_decode_worker(&mut self, project_root: &Path) {
        if let Some(msg) = self.take_pending_for_worker(project_root) {
            self.spawn_decode_worker(msg);
        }
    }

    fn apply_deferred_interest(&mut self) {
        if let Some((lat, lon, zoom)) = self.deferred_interest.take() {
            self.note_interest(lat, lon, zoom);
        }
    }

    /// Non-blocking completion; stale session/worker results are discarded.
    pub fn poll_decode(&mut self) -> Option<IndexedBmngImageryPublication> {
        let rx = self.decode_rx.as_ref()?;
        let outcome = match rx.try_recv() {
            Ok(outcome) => outcome,
            Err(mpsc::TryRecvError::Empty) => {
                return None;
            }
            Err(mpsc::TryRecvError::Disconnected) => {
                self.decode_rx = None;
                let key = self
                    .wanted_window_key
                    .clone()
                    .unwrap_or_else(|| "<unknown>".into());
                self.log_decode_failure(&key, "decode worker disconnected");
                self.retain_published_atlas();
                self.drop_decode_pipe_if_worker_done();
                self.apply_deferred_interest();
                return None;
            }
        };
        self.decode_rx = None;
        if let Some(handle) = self.decode_thread.as_ref() {
            if handle.is_finished() {
                if let Some(handle) = self.decode_thread.take() {
                    let _ = handle.join();
                }
            }
        }
        let wanted = self.wanted_window_key.as_deref();
        if outcome.session != self.session {
            if matches!(self.phase, ResidencyPhase::Loading { .. }) {
                self.retain_published_atlas();
            }
            self.drop_decode_pipe_if_worker_done();
            self.apply_deferred_interest();
            return None;
        }
        if wanted != Some(outcome.window_key.as_str()) {
            self.retain_published_atlas();
            self.drop_decode_pipe_if_worker_done();
            self.apply_deferred_interest();
            return None;
        }
        let atlas = match outcome.result {
            Ok(atlas) => atlas,
            Err(error) => {
                self.log_decode_failure(&outcome.window_key, &error);
                self.retain_published_atlas();
                self.apply_deferred_interest();
                return None;
            }
        };
        if atlas.window.window_key != outcome.window_key {
            log::info!("indexed BMNG window key drift rejected");
            self.retain_published_atlas();
            self.apply_deferred_interest();
            return None;
        }
        self.phase = ResidencyPhase::Resident {
            window_key: atlas.window.window_key.clone(),
        };
        let atlas = Arc::new(atlas);
        self.resident_atlas = Some(Arc::clone(&atlas));
        self.wanted_window_key = Some(atlas.window.window_key.clone());
        self.decode_failures.remove(&atlas.window.window_key);
        let publication = IndexedBmngImageryPublication {
            terrain_tile: atlas.window.terrain_tile,
            window_key: atlas.window.window_key.clone(),
            atlas,
        };
        self.apply_deferred_interest();
        Some(publication)
    }

    pub fn restore_overview(&mut self) {
        self.invalidate_in_flight();
        self.adopt_overview_fallback();
        if self.decode_in_flight() {
            self.drop_decode_pipe_if_worker_done();
        }
    }
}

#[cfg(test)]
impl IndexedBmngImageryResidency {
    fn inject_failure_count(&mut self, key: &str, count: u32) {
        self.decode_failures.insert(key.to_string(), count);
    }

    fn is_failure_suppressed(&self, key: &str) -> bool {
        self.failure_suppressed(key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn geodetic_matches_spawn_equator() {
        let (lat, lon) = body_fixed_geodetic_degrees(Vec3::new(0.0, 0.0, 6_371_000.0)).unwrap();
        assert!((lat - 0.0).abs() < 1e-6);
        assert!((lon - 0.0).abs() < 1e-6);
    }

    #[test]
    fn geodetic_spawn_north_up() {
        let (lat, lon) =
            body_fixed_geodetic_degrees(Vec3::new(0.0, 6_371_000.0, 0.0)).unwrap();
        assert!((lat - 90.0).abs() < 1e-3);
        assert!(lon.is_finite());
    }

    #[test]
    fn overview_fallback_uses_spawn_tile_abi() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let residency = IndexedBmngImageryResidency::new(&root, &root);
        assert_eq!(
            residency.overview_terrain_tile(),
            Some(SPAWN_TERRAIN_TILE)
        );
        assert_eq!(residency.phase(), &ResidencyPhase::Overview);
    }

    #[test]
    fn session_reset_clears_loading_phase_without_join_storm() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        residency.phase = ResidencyPhase::Loading {
            window_key: "imagery-window/7/127/47".into(),
        };
        residency.reset_session();
        assert_eq!(residency.phase(), &ResidencyPhase::Overview);
        assert!(!residency.decode_in_flight());
    }

    #[test]
    fn session_invalidation_drops_stale_worker_result() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        let (tx, rx) = mpsc::channel();
        residency.decode_rx = Some(rx);
        residency.wanted_window_key = Some("imagery-window/7/127/47".into());
        residency.phase = ResidencyPhase::Loading {
            window_key: "imagery-window/7/127/47".into(),
        };
        let started = residency.session;
        residency.session = started.saturating_add(1);
        tx.send(DecodeOutcome {
            session: started,
            window_key: "imagery-window/7/127/47".into(),
            result: Err("stale".into()),
        })
        .unwrap();
        assert!(residency.poll_decode().is_none());
        assert_eq!(residency.phase(), &ResidencyPhase::Overview);
    }

    #[test]
    fn returning_to_in_flight_window_replaces_deferred_interest() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        residency.pack_installed = true;
        residency.note_interest(23.0, 0.0, 7);
        let key = residency.wanted_window_key.clone().unwrap();
        let (_send, receive) = mpsc::channel();
        residency.decode_rx = Some(receive);
        residency.note_interest(23.0, 0.0, 3);
        assert_ne!(residency.wanted_window_key.as_deref(), Some(key.as_str()));
        assert!(residency.deferred_interest.is_some());
        residency.note_interest(23.0, 0.0, 7);
        assert_eq!(residency.wanted_window_key.as_deref(), Some(key.as_str()));
        assert!(residency.deferred_interest.is_none());
        assert!(residency.decode_in_flight());
    }

    #[test]
    fn deferred_interest_requests_latest_imagery_level() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        residency.pack_installed = true;
        residency.note_interest(23.0, 0.0, 7);
        let first = residency.pending.take().unwrap();
        let (send, receive) = mpsc::channel();
        residency.decode_rx = Some(receive);
        residency.note_interest(23.0, 0.0, 3);
        send.send(DecodeOutcome {
            session: first.session,
            window_key: first.window_key,
            result: Err("obsolete level".into()),
        }).unwrap();
        assert!(residency.poll_decode().is_none());
        let pending = residency.pending.unwrap();
        assert_eq!(pending.zoom, 3);
        assert_eq!(pending.window_key, indexed_bmng_window_at(23.0, 0.0, 3).unwrap().window_key);
    }

    #[test]
    fn imagery_height_policy_matches_browser_thresholds_with_index_clamp() {
        let zoom = super::super::indexed_bmng_imagery::indexed_bmng_zoom_for_height;
        for (height, level) in [(0.0, 7), (156_250.0, 7), (156_251.0, 6),
            (312_500.0, 6), (312_501.0, 5), (400_000.0, 5), (20_000_000.0, 1)] {
            assert_eq!(zoom(height), Some(level), "height {height}");
        }
        assert_eq!(zoom(f64::NAN), None);
    }

    #[test]
    fn imagery_zoom_rejects_threshold_chatter_but_allows_large_jumps() {
        let zoom = super::super::indexed_bmng_imagery::indexed_bmng_stable_zoom;
        let mut current = zoom(150_000.0, None);
        for height in [156_251.0, 156_249.0, 160_000.0, 155_000.0] {
            current = zoom(height, current);
            assert_eq!(current, Some(7));
        }
        current = zoom(165_000.0, current);
        assert_eq!(current, Some(6));
        assert_eq!(zoom(155_000.0, current), Some(6));
        assert_eq!(zoom(148_000.0, current), Some(7));
        assert_eq!(zoom(4_000_000.0, Some(7)), Some(2));
        assert_eq!(zoom(0.0, Some(1)), Some(7));
        assert_eq!(zoom(f64::INFINITY, Some(7)), None);
    }

    #[test]
    fn orbital_imagery_anchor_follows_visible_surface_and_ground_keeps_nadir() {
        let anchor = super::super::indexed_bmng_imagery::indexed_bmng_view_anchor;
        let radius = 6_371_000.0;
        let camera = Vec3::new(0.0, 0.0, radius + 400_000.0);
        let look = Vec3::new(1.0, 0.0, -1.0);
        let hit = anchor(camera, look, radius, 5);
        assert!((hit.length() - radius).abs() < 1e-6);
        let (_, longitude) = body_fixed_geodetic_degrees(hit).unwrap();
        assert!(longitude > 3.0 && longitude < 5.0);
        for fallback in [anchor(camera, look, radius, 7), anchor(camera, Vec3::new(1.0, 0.0, 0.0), radius, 5),
            anchor(camera, Vec3::new(0.0, 0.0, 1.0), radius, 5)] {
            assert_eq!(fallback.as_f32(), camera.as_f32());
        }
    }

    #[test]
    fn loading_phase_layer0_matches_overview_pixels_and_tile() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        let overview_tile = residency.overview_terrain_tile().unwrap();
        residency.phase = ResidencyPhase::Loading {
            window_key: "imagery-window/7/0/0".into(),
        };
        let (atlas, tile) = residency.current_layer0_upload().unwrap();
        assert_eq!(tile, overview_tile);
        assert_eq!(atlas.width, SPAWN_ATLAS_SIZE);
    }

    #[test]
    fn decode_failure_without_resident_atlas_keeps_overview_bounds() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        let overview_tile = residency.overview_terrain_tile().unwrap();
        let (tx, rx) = mpsc::channel();
        residency.decode_rx = Some(rx);
        residency.wanted_window_key = Some("imagery-window/7/127/48".into());
        residency.phase = ResidencyPhase::Loading {
            window_key: "imagery-window/7/127/48".into(),
        };
        tx.send(DecodeOutcome {
            session: residency.session,
            window_key: "imagery-window/7/127/48".into(),
            result: Err("missing tile".into()),
        })
        .unwrap();
        assert!(residency.poll_decode().is_none());
        assert_eq!(residency.published_terrain_tile(), Some(overview_tile));
        assert_eq!(residency.phase(), &ResidencyPhase::Overview);
    }

    #[test]
    fn replacement_keeps_published_pixels_and_bounds_until_verified() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        residency.pack_installed = true;
        let anchor = indexed_bmng_window_at(23.0, 2.0, 7).unwrap();
        let mut pixels = vec![0u8; (SPAWN_ATLAS_SIZE * SPAWN_ATLAS_SIZE * 4) as usize];
        for chunk in pixels.chunks_exact_mut(4) {
            chunk.copy_from_slice(&[1, 2, 3, 255]);
        }
        let window = IndexedBmngZ7WindowAtlas {
            rgba: super::super::earth_spawn_imagery::CpuRgbaAtlas {
                pixels,
                width: SPAWN_ATLAS_SIZE,
                height: SPAWN_ATLAS_SIZE,
            },
            terrain_tile: anchor.terrain_tile,
            window_key: anchor.window_key.clone(),
            bounds: anchor.bounds,
            pack_rel: indexed_bmng_pack_root_rel().into(),
        };
        let atlas = build_bmng_resident_atlas(window).unwrap();
        residency.note_interest(23.0, 2.0, 7);
        let (send, receive) = mpsc::channel();
        residency.decode_rx = Some(receive);
        send.send(DecodeOutcome {
            session: residency.session,
            window_key: anchor.window_key.clone(),
            result: Ok(atlas),
        })
        .unwrap();
        let published = residency.poll_decode().unwrap();
        assert!(Arc::ptr_eq(&published.atlas, residency.resident_atlas.as_ref().unwrap()));

        residency.note_interest(23.0, 2.0, 6);
        let pending = residency.pending.take().unwrap();
        assert_eq!(pending.zoom, 6);
        let (send, receive) = mpsc::channel();
        residency.decode_rx = Some(receive);
        let (rgba, bounds) = residency.current_layer0_upload().unwrap();
        assert_eq!(bounds, anchor.terrain_tile);
        assert_eq!(rgba.pixels.len(), (SPAWN_ATLAS_SIZE * SPAWN_ATLAS_SIZE * 4) as usize);
        assert!(rgba.pixels.chunks_exact(4).all(|pixel| pixel == [1, 2, 3, 255]));
        send.send(DecodeOutcome { session: pending.session, window_key: pending.window_key, result: Err("missing tile".into()) }).unwrap();
        assert!(residency.poll_decode().is_none());
        assert_eq!(residency.phase(), &ResidencyPhase::Resident { window_key: anchor.window_key });
        assert_eq!(residency.published_terrain_tile(), Some(anchor.terrain_tile));
        residency.reset_session();
        assert_eq!(residency.published_terrain_tile(), residency.overview_terrain_tile());
    }

    #[test]
    fn failure_suppression_limits_duplicate_retries() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        if !residency.pack_installed() {
            return;
        }
        let key = "imagery-window/7/127/47".to_string();
        residency.inject_failure_count(&key, MAX_DUPLICATE_FAILURE_LOGS + 1);
        assert!(residency.is_failure_suppressed(&key));
        residency.note_interest(0.0, 0.0, 7);
        assert!(!matches!(
            residency.phase(),
            ResidencyPhase::Loading { window_key } if window_key == &key
        ));
    }

    #[test]
    fn atlas_size_matches_spawn_contract() {
        assert_eq!(SPAWN_ATLAS_SIZE, 1024);
    }
}
