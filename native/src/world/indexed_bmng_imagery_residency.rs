//! CPU-side indexed BMNG window residency: interest, bounded decode, overview fallback.
//! No GPU resources and no synchronous JPEG decode on the render thread.

use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc;
use std::thread::{self, JoinHandle};

use crate::constants::BODY_RADIUS;
use crate::math::Vec3;

use super::earth_spawn_imagery::{SpawnImageryAtlas, SPAWN_ATLAS_SIZE, SPAWN_TERRAIN_TILE};
use super::indexed_bmng_imagery::{
    admit_indexed_bmng_window_atlas, admit_indexed_bmng_z7_window_atlas, imagery_window_at_z7,
    indexed_bmng_pack_root_rel, indexed_bmng_window_at, probe_installed_indexed_bmng_pack,
    IndexedBmngImageryWindowAnchor, IndexedBmngZ7WindowAtlas, IndexedBmngZ7WindowBounds,
};

/// Primary physical layer id packed into `bmngTerrainBlend.x` (weight [0, 1); id uses +10 steps).
pub const BMNG_PRIMARY_PHYSICAL_SCALE: f32 = 10.0;
const BMNG_POSTING_DEADBAND_LOG2: f64 = 0.0011;
const CROSS_BLEND_EPS: f64 = 1e-6;
const CROSS_WEIGHT_PROMOTE: f32 = 0.999;
const CROSS_WEIGHT_CANCEL: f32 = 0.0001;

pub fn bmng_inactive_physical_layer(primary_physical: u32) -> u32 {
    1 - primary_physical.min(1)
}

pub fn pack_bmng_terrain_blend(weight: f32, primary_physical: u32) -> [f32; 4] {
    let x = weight + (primary_physical.min(1) as f32) * BMNG_PRIMARY_PHYSICAL_SCALE;
    [x, 0.0, 0.0, 0.0]
}

pub fn pack_bmng_secondary_bounds(tile: [f32; 4]) -> [f32; 4] {
    tile
}

pub fn bmng_primary_physical_from_blend(blend: [f32; 4]) -> u32 {
    ((blend[0] / BMNG_PRIMARY_PHYSICAL_SCALE).round() as u32).min(1)
}

pub fn bmng_cross_level_weight_from_blend(blend: [f32; 4]) -> f32 {
    (blend[0] - bmng_primary_physical_from_blend(blend) as f32 * BMNG_PRIMARY_PHYSICAL_SCALE)
        .clamp(0.0, 1.0)
}

pub fn reversible_cross_level_weight(
    footprint: f32,
    radius: f32,
    primary_zoom: u32,
    secondary_zoom: u32,
) -> f32 {
    let posting = std::f32::consts::PI * radius / 512.0;
    let finer_zoom = primary_zoom.max(secondary_zoom);
    let coarser_zoom = primary_zoom.min(secondary_zoom);
    let foot_finer = posting / (1u32 << finer_zoom) as f32;
    let foot_coarser = posting / (1u32 << coarser_zoom) as f32;
    let log_f = footprint.max(f32::MIN_POSITIVE).ln();
    let log_span = (foot_coarser.ln() - foot_finer.ln()).max(f32::MIN_POSITIVE);
    let t = ((log_f - foot_finer.ln()) / log_span).clamp(0.0, 1.0);
    if secondary_zoom < primary_zoom {
        t
    } else {
        1.0 - t
    }
}

/// Mirror `engine/world/bmng-footprint-lod.mjs::bmngFootprintAtCrossWeight`.
pub fn bmng_footprint_at_cross_weight(
    body_radius_m: f64,
    primary_zoom: u32,
    secondary_zoom: u32,
    weight: f32,
) -> f64 {
    let finer = primary_zoom.max(secondary_zoom);
    let coarser = primary_zoom.min(secondary_zoom);
    let posting = bmng_posting_interval_meters(body_radius_m);
    let foot_finer = posting / f64::from(1u32 << finer);
    let foot_coarser = posting / f64::from(1u32 << coarser);
    let log_span = foot_coarser.ln() - foot_finer.ln();
    let t = if secondary_zoom < primary_zoom {
        f64::from(weight)
    } else {
        f64::from(1.0 - weight)
    };
  (foot_finer.ln() + t * log_span).exp()
}

pub fn bmng_posting_interval_meters(body_radius: f64) -> f64 {
    std::f64::consts::PI * body_radius / 512.0
}

/// Inverse of `gfx::indexed_bmng_imagery_residency_host::indexed_bmng_nadir_footprint`.
pub fn indexed_bmng_nadir_height_from_footprint(
    footprint_m: f64,
    fov_deg: f32,
    render_height: f32,
) -> f64 {
    let rh = f64::from(render_height.max(1.0));
    let half_tan = f64::from((fov_deg.to_radians() * 0.5).tan());
    let denom = 2.0 * half_tan / rh;
    if !(footprint_m.is_finite() && footprint_m > 0.0) || !(denom > 0.0) {
        return 0.0;
    }
    footprint_m / denom
}

/// Interior anchor for the east neighbouring z6 window (`col = witness_x0 + 1`).
pub fn bmng_route_z6_lateral_interior(
    witness_lat: f64,
    witness_lon: f64,
) -> Result<(f64, f64, String), String> {
    let anchor = indexed_bmng_window_at(witness_lat, witness_lon, 6)?;
    let rows = 1u32 << 6;
    let cols = rows * 2;
    let step = 180.0 / f64::from(rows);
    let adj_x0 = (anchor.x0 + 1) % cols;
    let lon_min = -180.0 + f64::from(adj_x0) * step;
    let lon = lon_min + step;
    let lat_max = 90.0 - f64::from(anchor.y0) * step;
    let lat = lat_max - step;
    let window_key = format!("imagery-window/6/{adj_x0}/{}", anchor.y0);
    Ok((lat, lon, window_key))
}

fn bmng_near_published_posting_hold(nadir_footprint: f64, pub_foot: f64) -> bool {
    if !(nadir_footprint > 0.0) || !(pub_foot > 0.0) {
        return false;
    }
    let log_ratio = (nadir_footprint / pub_foot).ln() / std::f64::consts::LN_2;
    log_ratio.abs() <= BMNG_POSTING_DEADBAND_LOG2 + CROSS_BLEND_EPS
}

fn stable_zoom_from_footprint(footprint: f64, body_radius: f64, fallback: u32) -> u32 {
    let posting = bmng_posting_interval_meters(body_radius);
    for zoom in (1..=7).rev() {
        let coarse_leading = if zoom > 1 {
            posting / f64::from(1u32 << (zoom - 1))
        } else {
            f64::INFINITY
        };
        let fine_trailing = posting / f64::from(1u32 << (zoom + 1));
        if footprint < coarse_leading - CROSS_BLEND_EPS && footprint >= fine_trailing - CROSS_BLEND_EPS {
            return zoom;
        }
    }
    fallback.clamp(1, 7)
}

/// Footprint-led indexed demand (`engine/world/bmng-footprint-lod.mjs::bmngIndexedImageryDemandZoom`).
pub fn indexed_imagery_demand_zoom(
    height_m: f64,
    nadir_footprint_m: f64,
    body_radius_m: f64,
    published_zoom: Option<u32>,
) -> u32 {
    let height_zoom = ((height_m / 4_900_000.0).log2() + 7.0).clamp(1.0, 7.0) as u32;
    if !(nadir_footprint_m > 0.0)
        || !(body_radius_m > 0.0)
        || !nadir_footprint_m.is_finite()
    {
        return height_zoom;
    }
    let Some(published) = published_zoom.filter(|z| (1..=7).contains(z)) else {
        return stable_zoom_from_footprint(nadir_footprint_m, body_radius_m, height_zoom);
    };
    let posting = bmng_posting_interval_meters(body_radius_m);
    let pub_foot = posting / f64::from(1u32 << published);
    let coarser_pub = if published > 1 { pub_foot * 2.0 } else { f64::INFINITY };
    let finer_pub = if published < 7 { pub_foot / 2.0 } else { 0.0 };
    if published > 1 && nadir_footprint_m >= coarser_pub - CROSS_BLEND_EPS {
        return published - 1;
    }
    if published < 7 && nadir_footprint_m <= finer_pub + CROSS_BLEND_EPS {
        return published + 1;
    }
    if bmng_near_published_posting_hold(nadir_footprint_m, pub_foot) {
        return published;
    }
    if published > 1 && nadir_footprint_m >= pub_foot - CROSS_BLEND_EPS {
        return published - 1;
    }
    if published < 7 && nadir_footprint_m <= pub_foot + CROSS_BLEND_EPS {
        return published + 1;
    }
    published
}

pub fn bmng_imagery_bounds_overlap(a: IndexedBmngZ7WindowBounds, b: IndexedBmngZ7WindowBounds) -> bool {
    if !(a.lat_min < a.lat_max && a.lon_min < a.lon_max && b.lat_min < b.lat_max && b.lon_min < b.lon_max)
    {
        return false;
    }
    if !(a.lat_min < b.lat_max && b.lat_min < a.lat_max) {
        return false;
    }
    let shift = 360.0 * ((a.lon_min + a.lon_max - b.lon_min - b.lon_max) / 720.0).round();
    let lon_min = b.lon_min + shift;
    let lon_max = b.lon_max + shift;
    a.lon_min < lon_max && lon_min < a.lon_max
}

fn zoom_from_window_key(window_key: &str) -> Option<u32> {
    let rest = window_key.strip_prefix("imagery-window/")?;
    rest.split('/').next()?.parse().ok()
}

fn adjacent_zoom(a: u32, b: u32) -> bool {
    a.abs_diff(b) == 1
}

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

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BmngImageryGpuAction {
    ReplacePrimaryLayer0,
    PublishCrossInactive,
    PromoteCrossLevel,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IndexedBmngImageryPublication {
    pub terrain_tile: [f32; 4],
    pub window_key: String,
    pub atlas: IndexedBmngZ7WindowAtlas,
    pub action: BmngImageryGpuAction,
    pub bmng_terrain_blend: [f32; 4],
    pub bmng_terrain_secondary_bounds: [f32; 4],
    pub promotion_bounds: Option<IndexedBmngZ7WindowBounds>,
}

#[derive(Clone, Copy, Debug)]
pub struct BmngInterestOptics {
    pub cross_blend_enabled: bool,
    pub nadir_footprint_m: f32,
    pub body_radius_m: f32,
    pub camera_height_m: f64,
}

struct DecodeMessage {
    session: u64,
    zoom: u32,
    window_key: String,
    x0: u32,
    y0: u32,
    pack_rel: String,
    project_root: std::path::PathBuf,
}

struct DecodeOutcome {
    session: u64,
    window_key: String,
    result: Result<IndexedBmngZ7WindowAtlas, String>,
}

const MAX_DUPLICATE_FAILURE_LOGS: u32 = 3;

/// Bounded residency controller: max one in-flight decode, session-scoped rejection.
pub struct IndexedBmngImageryResidency {
    session: u64,
    phase: ResidencyPhase,
    pack_installed: bool,
    overview: Option<SpawnImageryAtlas>,
    resident_tile: Option<[f32; 4]>,
    resident_atlas: Option<IndexedBmngZ7WindowAtlas>,
    pending: Option<DecodeMessage>,
    decode_rx: Option<mpsc::Receiver<DecodeOutcome>>,
    decode_thread: Option<JoinHandle<()>>,
    wanted_window_key: Option<String>,
    deferred_interest: Option<(f64, f64, Option<BmngInterestOptics>)>,
    /// Latest camera interest retained while cross-LOD primary+standby are visible (drain later).
    drain_interest: Option<(f64, f64, Option<BmngInterestOptics>)>,
    decode_failures: HashMap<String, u32>,
    published_zoom: Option<u32>,
    resident_bounds: Option<IndexedBmngZ7WindowBounds>,
    cross_blend_enabled: bool,
    cross_primary_tile: Option<[f32; 4]>,
    cross_secondary_tile: Option<[f32; 4]>,
    cross_primary_zoom: Option<u32>,
    cross_secondary_zoom: Option<u32>,
    cross_blend_weight: f32,
    cross_window_key: Option<String>,
    cross_pending_atlas: Option<IndexedBmngZ7WindowAtlas>,
    cross_promotion_bounds: Option<IndexedBmngZ7WindowBounds>,
    cross_standby_ready: bool,
    bmng_primary_physical_layer: u32,
  /// Stabilized primary digest witness for tests (first RGBA texel after promotion).
    gpu_digest_stable: Option<Vec<u8>>,
}

impl IndexedBmngImageryResidency {
    /// `bmng_data_root` — indexed pyramid (`tiles-lod`); `overview_root` — packaged spawn quartet only.
    pub fn new(bmng_data_root: &Path, overview_root: &Path) -> Self {
        let pack_installed = probe_installed_indexed_bmng_pack(bmng_data_root);
        let overview = super::earth_spawn_imagery::try_load(overview_root);
        let resident_tile = overview.as_ref().map(|o| o.terrain_tile);
        Self {
            session: 1,
            phase: ResidencyPhase::Overview,
            pack_installed,
            overview,
            resident_tile,
            resident_atlas: None,
            pending: None,
            decode_rx: None,
            decode_thread: None,
            wanted_window_key: None,
            deferred_interest: None,
            drain_interest: None,
            decode_failures: HashMap::new(),
            published_zoom: None,
            resident_bounds: None,
            cross_blend_enabled: false,
            cross_primary_tile: None,
            cross_secondary_tile: None,
            cross_primary_zoom: None,
            cross_secondary_zoom: None,
            cross_blend_weight: 0.0,
            cross_window_key: None,
            cross_pending_atlas: None,
            cross_promotion_bounds: None,
            cross_standby_ready: false,
            bmng_primary_physical_layer: 0,
            gpu_digest_stable: None,
        }
    }

    pub fn set_cross_level_blend_enabled(&mut self, enabled: bool) {
        self.cross_blend_enabled = enabled;
        if !enabled {
            self.clear_cross_blend();
        }
    }

    pub fn cross_level_blend_active(&self) -> bool {
        self.cross_blend_enabled
            && self.cross_standby_ready
            && self.cross_secondary_tile.is_some()
            && self.cross_primary_tile.is_some()
    }

    pub fn bmng_primary_physical_layer(&self) -> u32 {
        self.bmng_primary_physical_layer
    }

    fn clear_cross_blend(&mut self) {
        self.cross_primary_tile = None;
        self.cross_secondary_tile = None;
        self.cross_primary_zoom = None;
        self.cross_secondary_zoom = None;
        self.cross_blend_weight = 0.0;
        self.cross_window_key = None;
        self.cross_pending_atlas = None;
        self.cross_promotion_bounds = None;
        self.cross_standby_ready = false;
    }

    pub fn mark_cross_standby_ready(&mut self) {
        if self.cross_secondary_tile.is_some() && self.cross_primary_tile.is_some() {
            self.cross_standby_ready = true;
        }
    }

    pub fn observe_cross_level_blend_weight(
        &mut self,
        footprint: f32,
        radius: f32,
    ) -> Option<[f32; 4]> {
        if !self.cross_level_blend_active() {
            return None;
        }
        let (Some(pz), Some(sz)) = (self.cross_primary_zoom, self.cross_secondary_zoom) else {
            return None;
        };
        self.cross_blend_weight = reversible_cross_level_weight(footprint, radius, pz, sz);
        Some(pack_bmng_terrain_blend(
            self.cross_blend_weight,
            self.bmng_primary_physical_layer,
        ))
    }

    pub fn cross_primary_tile(&self) -> Option<[f32; 4]> {
        self.cross_primary_tile
    }

    pub fn cross_secondary_bounds_uniform(&self) -> [f32; 4] {
        if self.cross_level_blend_active() {
            self.cross_secondary_tile.unwrap_or([0.0; 4])
        } else {
            [0.0; 4]
        }
    }

    pub fn take_cross_promote_publication(&mut self) -> Option<IndexedBmngImageryPublication> {
        if !self.cross_level_blend_active()
            || self.cross_blend_weight < CROSS_WEIGHT_PROMOTE
            || self.cross_pending_atlas.is_none()
        {
            return None;
        }
        let bounds = self.cross_promotion_bounds.or(self.resident_bounds)?;
        let atlas = self.cross_pending_atlas.take()?;
        let window_key = self.cross_window_key.clone().unwrap_or(atlas.window_key.clone());
        self.bmng_primary_physical_layer =
            bmng_inactive_physical_layer(self.bmng_primary_physical_layer);
        self.phase = ResidencyPhase::Resident {
            window_key: window_key.clone(),
        };
        self.resident_tile = Some(atlas.terrain_tile);
        self.resident_atlas = Some(atlas.clone());
        self.published_zoom = self.cross_secondary_zoom;
        self.resident_bounds = Some(bounds);
        self.gpu_digest_stable = self.resident_atlas.as_ref().map(|a| a.rgba.pixels[0..4].to_vec());
        let terrain_tile = atlas.terrain_tile;
        self.clear_cross_blend();
        Some(IndexedBmngImageryPublication {
            terrain_tile,
            window_key,
            atlas,
            action: BmngImageryGpuAction::PromoteCrossLevel,
            bmng_terrain_blend: pack_bmng_terrain_blend(0.0, self.bmng_primary_physical_layer),
            bmng_terrain_secondary_bounds: [0.0; 4],
            promotion_bounds: Some(bounds),
        })
    }

    pub fn cancel_cross_blend_if_needed(&mut self, footprint: f32, radius: f32) -> bool {
        if !self.cross_blend_enabled || !self.cross_standby_ready {
            return false;
        }
        if let (Some(pz), Some(sz)) = (self.cross_primary_zoom, self.cross_secondary_zoom) {
            let w = reversible_cross_level_weight(footprint, radius, pz, sz);
            if w <= CROSS_WEIGHT_CANCEL {
                self.clear_cross_blend();
                return true;
            }
        }
        false
    }

    pub fn stable_primary_digest(&self) -> Option<&[u8]> {
        self.gpu_digest_stable.as_deref()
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

    pub fn published_terrain_tile(&self) -> Option<[f32; 4]> {
        match &self.phase {
            ResidencyPhase::Resident { .. } => self.resident_tile,
            _ => self.overview_terrain_tile(),
        }
    }

    pub fn phase(&self) -> &ResidencyPhase {
        &self.phase
    }

  /// Layer-0 texels and `terrain_tile` that must be uploaded together.
    pub fn current_layer0_upload(
        &self,
    ) -> Option<(&super::earth_spawn_imagery::CpuRgbaAtlas, [f32; 4])> {
        match &self.phase {
            ResidencyPhase::Resident { .. } => {
                let atlas = self.resident_atlas.as_ref()?;
                Some((&atlas.rgba, atlas.terrain_tile))
            }
            ResidencyPhase::Overview | ResidencyPhase::Loading { .. } => {
                let overview = self.overview.as_ref()?;
                Some((&overview.rgba, overview.terrain_tile))
            }
        }
    }

    pub fn reset_session(&mut self) {
        self.session = self.session.saturating_add(1);
        self.invalidate_in_flight();
        self.phase = ResidencyPhase::Overview;
        self.resident_tile = self.overview.as_ref().map(|o| o.terrain_tile);
        self.resident_atlas = None;
        self.pending = None;
        self.wanted_window_key = None;
        self.deferred_interest = None;
        self.drain_interest = None;
        self.published_zoom = None;
        self.resident_bounds = None;
        self.bmng_primary_physical_layer = 0;
        self.clear_cross_blend();
        self.gpu_digest_stable = None;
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
        self.resident_tile = self.overview.as_ref().map(|o| o.terrain_tile);
        self.resident_atlas = None;
        self.published_zoom = None;
        self.resident_bounds = None;
        self.bmng_primary_physical_layer = 0;
        self.clear_cross_blend();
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
    pub fn note_interest(&mut self, latitude: f64, longitude: f64) {
        self.note_interest_with_optics(latitude, longitude, None);
    }

  /// Footprint-aware demand when [`BmngInterestOptics::cross_blend_enabled`]; otherwise legacy z7.
    pub fn note_interest_with_optics(
        &mut self,
        latitude: f64,
        longitude: f64,
        optics: Option<BmngInterestOptics>,
    ) {
        if !self.pack_installed {
            return;
        }
        let cross_active = self.cross_standby_ready || self.cross_pending_atlas.is_some();
        let demand_zoom = if optics.as_ref().is_some_and(|o| o.cross_blend_enabled) {
            let o = optics.as_ref().unwrap();
            indexed_imagery_demand_zoom(
                o.camera_height_m,
                f64::from(o.nadir_footprint_m),
                f64::from(o.body_radius_m),
                self.published_zoom,
            )
        } else {
            7
        };
        let anchor = match indexed_bmng_window_at(latitude, longitude, demand_zoom) {
            Ok(anchor) => anchor,
            Err(_) => return,
        };
        let key = anchor.window_key.clone();
        if cross_active {
            let resident_key = match &self.phase {
                ResidencyPhase::Resident { window_key } => Some(window_key.as_str()),
                _ => None,
            };
            let cross_key = self.cross_window_key.as_deref();
            if resident_key == Some(key.as_str()) || cross_key == Some(key.as_str()) {
                self.drain_interest = Some((latitude, longitude, optics));
                return;
            }
            return;
        }
        if matches!(&self.phase, ResidencyPhase::Resident { window_key } if window_key == &key) {
            return;
        }
        if matches!(&self.phase, ResidencyPhase::Loading { window_key } if window_key == &key) {
            return;
        }
        if self.failure_suppressed(&key) {
            return;
        }
        self.wanted_window_key = Some(key.clone());
        if self.decode_in_flight() {
            self.deferred_interest = Some((latitude, longitude, optics));
            return;
        }
        self.begin_load(anchor);
    }

    fn begin_load(&mut self, anchor: IndexedBmngImageryWindowAnchor) {
        let key = anchor.window_key.clone();
        self.invalidate_in_flight();
        self.wanted_window_key = Some(key.clone());
        self.phase = ResidencyPhase::Loading {
            window_key: key.clone(),
        };
        self.pending = Some(DecodeMessage {
            session: self.session,
            zoom: anchor.zoom,
            window_key: key,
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
                );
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
                self.adopt_overview_fallback();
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
        if let Some((lat, lon, optics)) = self.deferred_interest.take() {
            self.note_interest_with_optics(lat, lon, optics);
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
                self.adopt_overview_fallback();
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
                self.adopt_overview_fallback();
            }
            self.drop_decode_pipe_if_worker_done();
            self.apply_deferred_interest();
            return None;
        }
        if wanted != Some(outcome.window_key.as_str()) {
            self.adopt_overview_fallback();
            self.drop_decode_pipe_if_worker_done();
            self.apply_deferred_interest();
            return None;
        }
        let atlas = match outcome.result {
            Ok(atlas) => atlas,
            Err(error) => {
                self.log_decode_failure(&outcome.window_key, &error);
                self.adopt_overview_fallback();
                self.apply_deferred_interest();
                return None;
            }
        };
        if atlas.window_key != outcome.window_key {
            log::info!("indexed BMNG window key drift rejected");
            self.adopt_overview_fallback();
            self.apply_deferred_interest();
            return None;
        }
        self.decode_failures.remove(&atlas.window_key);
        let incoming_zoom = zoom_from_window_key(&atlas.window_key).unwrap_or(7);
        let promote_cross = self.cross_blend_enabled
            && self.resident_atlas.is_some()
            && self
                .published_zoom
                .is_some_and(|published| adjacent_zoom(published, incoming_zoom))
            && self
                .resident_bounds
                .is_some_and(|bounds| bmng_imagery_bounds_overlap(bounds, atlas.bounds))
            && !self.cross_level_blend_active();
        if promote_cross {
            let primary_tile = self.resident_tile.unwrap_or(atlas.terrain_tile);
            self.cross_primary_tile = self.resident_tile;
            self.cross_primary_zoom = self.published_zoom;
            self.cross_secondary_tile = Some(atlas.terrain_tile);
            self.cross_secondary_zoom = Some(incoming_zoom);
            self.cross_window_key = Some(atlas.window_key.clone());
            self.cross_pending_atlas = Some(atlas.clone());
            self.cross_promotion_bounds = Some(atlas.bounds);
            self.cross_standby_ready = false;
            if let Some(resident) = self.resident_atlas.as_ref() {
                self.phase = ResidencyPhase::Resident {
                    window_key: resident.window_key.clone(),
                };
            }
            let publication = IndexedBmngImageryPublication {
                terrain_tile: primary_tile,
                window_key: atlas.window_key.clone(),
                atlas,
                action: BmngImageryGpuAction::PublishCrossInactive,
                bmng_terrain_blend: pack_bmng_terrain_blend(0.0, self.bmng_primary_physical_layer),
                bmng_terrain_secondary_bounds: pack_bmng_secondary_bounds(
                    self.cross_secondary_tile.unwrap_or([0.0; 4]),
                ),
                promotion_bounds: None,
            };
            self.apply_deferred_interest();
            return Some(publication);
        }
        self.phase = ResidencyPhase::Resident {
            window_key: atlas.window_key.clone(),
        };
        self.resident_tile = Some(atlas.terrain_tile);
        self.resident_atlas = Some(atlas.clone());
        self.published_zoom = Some(incoming_zoom);
        self.resident_bounds = Some(atlas.bounds);
        self.wanted_window_key = Some(atlas.window_key.clone());
        self.gpu_digest_stable = Some(atlas.rgba.pixels[0..4].to_vec());
        let publication = IndexedBmngImageryPublication {
            terrain_tile: atlas.terrain_tile,
            window_key: atlas.window_key.clone(),
            atlas,
            action: BmngImageryGpuAction::ReplacePrimaryLayer0,
            bmng_terrain_blend: pack_bmng_terrain_blend(0.0, self.bmng_primary_physical_layer),
            bmng_terrain_secondary_bounds: [0.0; 4],
            promotion_bounds: None,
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

    pub fn resident_window_key(&self) -> Option<&str> {
        match &self.phase {
            ResidencyPhase::Resident { window_key } => Some(window_key.as_str()),
            _ => None,
        }
    }

    pub fn requested_window_key(&self) -> Option<&str> {
        self.wanted_window_key.as_deref()
    }

    pub fn cross_standby_window_key(&self) -> Option<&str> {
        self.cross_window_key.as_deref()
    }

    pub fn route_qa_phase_label(&self) -> &'static str {
        match &self.phase {
            ResidencyPhase::Loading { .. } => "loading",
            ResidencyPhase::Overview => "overview",
            ResidencyPhase::Resident { .. } if self.cross_level_blend_active() => "cross",
            ResidencyPhase::Resident { .. } => "resident",
        }
    }
}

/// Opt-in native Earth continuous BMNG route (`AIR_NATIVE_BMNG_ROUTE_QA=1`).
pub const BMNG_ROUTE_QA_ENV: &str = "AIR_NATIVE_BMNG_ROUTE_QA";
pub const BMNG_ROUTE_WITNESS_LAT: f64 = 23.0;
pub const BMNG_ROUTE_WITNESS_LON: f64 = 1.6;
pub const BMNG_ROUTE_SEGMENT_FRAMES: u32 = 120;

pub fn bmng_route_qa_requested() -> bool {
    std::env::var(BMNG_ROUTE_QA_ENV).as_deref() == Ok("1")
}

#[derive(Clone, Copy, Debug)]
struct BmngRouteQaWaypoint {
    lat: f64,
    lon: f64,
    height_m: f64,
    label: &'static str,
}

/// Deterministic 23N/1.6E climb z7→z6, adjacent z6, descend z7; optical footprint from live camera.
pub struct BmngRouteQaDriver {
    waypoints: Vec<BmngRouteQaWaypoint>,
    waypoint_index: usize,
    frames_in_segment: u32,
    frame_total: u64,
    finished: bool,
    end_logged: bool,
    calibrated: bool,
    fov_deg: f32,
    render_height: f32,
}

impl BmngRouteQaDriver {
    pub fn new() -> Self {
        Self {
            waypoints: Vec::new(),
            waypoint_index: 0,
            frames_in_segment: 0,
            frame_total: 0,
            finished: false,
            end_logged: false,
            calibrated: false,
            fov_deg: 0.0,
            render_height: 0.0,
        }
    }

    pub fn is_calibrated(&self) -> bool {
        self.calibrated
    }

    /// Rebuild waypoints from effective frame optics (replaces inherited dirty snapshots).
    pub fn calibrate_from_optics(&mut self, fov_deg: f32, render_height: f32) {
        if !(fov_deg > 0.0) || !(render_height >= 1.0) {
            return;
        }
        let posting = bmng_posting_interval_meters(BODY_RADIUS);
        let foot_z7 = posting / 128.0;
        let foot_z6 = posting / 64.0;
        let foot_372 = bmng_footprint_at_cross_weight(BODY_RADIUS, 7, 6, 0.285);
        let foot_501 = bmng_footprint_at_cross_weight(BODY_RADIUS, 7, 6, 0.501);
        let height_z7 =
            indexed_bmng_nadir_height_from_footprint(foot_z7, fov_deg, render_height);
        let height_z6 =
            indexed_bmng_nadir_height_from_footprint(foot_z6, fov_deg, render_height);
        let height_372 =
            indexed_bmng_nadir_height_from_footprint(foot_372, fov_deg, render_height);
        let height_501 =
            indexed_bmng_nadir_height_from_footprint(foot_501, fov_deg, render_height);
        let (adj_lat, adj_lon) = bmng_route_z6_lateral_interior(
            BMNG_ROUTE_WITNESS_LAT,
            BMNG_ROUTE_WITNESS_LON,
        )
        .map(|(lat, lon, _)| (lat, lon))
        .unwrap_or((BMNG_ROUTE_WITNESS_LAT, BMNG_ROUTE_WITNESS_LON + 5.625));
        self.fov_deg = fov_deg;
        self.render_height = render_height;
        self.waypoints = vec![
            BmngRouteQaWaypoint {
                lat: BMNG_ROUTE_WITNESS_LAT,
                lon: BMNG_ROUTE_WITNESS_LON,
                height_m: height_z7,
                label: "settle_z7",
            },
            BmngRouteQaWaypoint {
                lat: BMNG_ROUTE_WITNESS_LAT,
                lon: BMNG_ROUTE_WITNESS_LON,
                height_m: height_z6,
                label: "climb_z6",
            },
            BmngRouteQaWaypoint {
                lat: BMNG_ROUTE_WITNESS_LAT,
                lon: BMNG_ROUTE_WITNESS_LON,
                height_m: height_z6,
                label: "settle_z6",
            },
            BmngRouteQaWaypoint {
                lat: adj_lat,
                lon: adj_lon,
                height_m: height_z6,
                label: "lateral_z6",
            },
            BmngRouteQaWaypoint {
                lat: BMNG_ROUTE_WITNESS_LAT,
                lon: BMNG_ROUTE_WITNESS_LON,
                height_m: height_372,
                label: "descend_372",
            },
            BmngRouteQaWaypoint {
                lat: BMNG_ROUTE_WITNESS_LAT,
                lon: BMNG_ROUTE_WITNESS_LON,
                height_m: height_501,
                label: "descend_501",
            },
            BmngRouteQaWaypoint {
                lat: BMNG_ROUTE_WITNESS_LAT,
                lon: BMNG_ROUTE_WITNESS_LON,
                height_m: height_z7,
                label: "settle_z7",
            },
        ];
        self.calibrated = true;
        self.waypoint_index = 0;
        self.frames_in_segment = 0;
        self.frame_total = 0;
        self.finished = false;
        self.end_logged = false;
    }

    pub fn segment_count(&self) -> usize {
        self.waypoints.len()
    }

    pub fn frame_total(&self) -> u64 {
        self.frame_total
    }

    pub fn current_label(&self) -> &'static str {
        if !self.calibrated || self.waypoints.is_empty() {
            return "warmup";
        }
        self.waypoints[self.waypoint_index.min(self.waypoints.len() - 1)].label
    }

    pub fn derived_nadir_footprint(&self) -> f64 {
        if !self.calibrated || !(self.fov_deg > 0.0) || !(self.render_height >= 1.0) {
            return 0.0;
        }
        let (_, _, height_m) = self.sample_nadir();
        let rh = f64::from(self.render_height);
        let half_tan = f64::from((self.fov_deg.to_radians() * 0.5).tan());
        height_m * 2.0 * half_tan / rh
    }

    fn segment_t(&self) -> f64 {
        if BMNG_ROUTE_SEGMENT_FRAMES <= 1 {
            return 1.0;
        }
        let max = (BMNG_ROUTE_SEGMENT_FRAMES - 1) as f64;
        (f64::from(self.frames_in_segment.saturating_sub(1))).clamp(0.0, max) / max
    }

    fn sample_nadir(&self) -> (f64, f64, f64) {
        if !self.calibrated || self.waypoints.is_empty() {
            let posting = bmng_posting_interval_meters(BODY_RADIUS) / 128.0;
            let fov = if self.fov_deg > 0.0 {
                self.fov_deg
            } else {
                120.0
            };
            let rh = self.render_height.max(1.0);
            return (
                BMNG_ROUTE_WITNESS_LAT,
                BMNG_ROUTE_WITNESS_LON,
                indexed_bmng_nadir_height_from_footprint(posting, fov, rh),
            );
        }
        let t = self.segment_t();
        let to = &self.waypoints[self.waypoint_index];
        let from = if self.waypoint_index > 0 {
            &self.waypoints[self.waypoint_index - 1]
        } else {
            to
        };
        let lat = from.lat + (to.lat - from.lat) * t;
        let lon = from.lon + (to.lon - from.lon) * t;
        let height = from.height_m + (to.height_m - from.height_m) * t;
        (lat, lon, height)
    }

    pub fn finished(&self) -> bool {
        self.finished
    }

    pub fn end_logged(&self) -> bool {
        self.end_logged
    }

    pub fn mark_end_logged(&mut self) {
        self.end_logged = true;
    }

    pub fn tick_real_scene_frame(&mut self) {
        if !self.calibrated || self.finished {
            return;
        }
        self.frame_total = self.frame_total.saturating_add(1);
        self.frames_in_segment = self.frames_in_segment.saturating_add(1);
        if self.frames_in_segment < BMNG_ROUTE_SEGMENT_FRAMES {
            return;
        }
        self.frames_in_segment = 0;
        if self.waypoint_index + 1 < self.waypoints.len() {
            self.waypoint_index += 1;
            log::info!(
                "bmng-route-qa segment -> {} ({}/{})",
                self.current_label(),
                self.waypoint_index + 1,
                self.waypoints.len()
            );
        } else if !self.finished {
            self.finished = true;
        }
    }

    pub fn apply_nadir_camera(&self, camera: &mut crate::camera::Camera, body_center: Vec3) {
        let (lat, lon, height_m) = self.sample_nadir();
        let (_, up, _, _) = crate::math::surface_frame(body_center, BODY_RADIUS, lat, lon);
        camera.pos = body_center.add(up.scale(BODY_RADIUS + height_m));
        camera.yaw = 0.0;
        camera.pitch = -90.0;
        camera.roll = 0.0;
        camera.mode = crate::camera::CameraMode::Free;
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

    fn inject_cross_standby(&mut self, primary_zoom: u32, secondary_zoom: u32) {
        self.cross_blend_enabled = true;
        self.cross_primary_zoom = Some(primary_zoom);
        self.cross_secondary_zoom = Some(secondary_zoom);
        self.cross_primary_tile = Some([1.0, 2.0, 3.0, 4.0]);
        self.cross_secondary_tile = Some([5.0, 6.0, 7.0, 8.0]);
        self.cross_standby_ready = true;
    }

    fn inject_cross_visible_pair(
        &mut self,
        primary_key: &str,
        cross_key: &str,
        standby_ready: bool,
    ) {
        self.cross_blend_enabled = true;
        self.phase = ResidencyPhase::Resident {
            window_key: primary_key.to_string(),
        };
        self.cross_window_key = Some(cross_key.to_string());
        self.published_zoom = Some(7);
        self.cross_primary_zoom = Some(7);
        self.cross_secondary_zoom = Some(6);
        self.cross_primary_tile = Some([1.0, 2.0, 3.0, 4.0]);
        self.cross_secondary_tile = Some([5.0, 6.0, 7.0, 8.0]);
        self.cross_standby_ready = standby_ready;
        self.cross_pending_atlas = if standby_ready {
            None
        } else {
            Some(IndexedBmngZ7WindowAtlas {
                rgba: crate::world::earth_spawn_imagery::CpuRgbaAtlas {
                    width: SPAWN_ATLAS_SIZE,
                    height: SPAWN_ATLAS_SIZE,
                    pixels: vec![0; SPAWN_ATLAS_SIZE as usize * SPAWN_ATLAS_SIZE as usize * 4],
                },
                terrain_tile: [5.0, 6.0, 7.0, 8.0],
                window_key: cross_key.to_string(),
                bounds: IndexedBmngZ7WindowBounds {
                    lat_min: -1.0,
                    lat_max: 1.0,
                    lon_min: -1.0,
                    lon_max: 1.0,
                },
                pack_rel: indexed_bmng_pack_root_rel().to_string(),
            })
        };
    }

    fn decode_scheduled(&self) -> bool {
        self.pending.is_some() || self.decode_in_flight()
    }

    fn drain_interest_lat_lon(&self) -> Option<(f64, f64)> {
        self.drain_interest
            .as_ref()
            .map(|(lat, lon, _)| (*lat, *lon))
    }

    fn set_primary_physical_layer_for_test(&mut self, layer: u32) {
        self.bmng_primary_physical_layer = layer;
    }

    pub(crate) fn inject_cross_visible_pair_for_test(
        &mut self,
        primary_key: &str,
        cross_key: &str,
        standby_ready: bool,
    ) {
        self.inject_cross_visible_pair(primary_key, cross_key, standby_ready);
    }

    pub(crate) fn decode_scheduled_for_test(&self) -> bool {
        self.decode_scheduled()
    }

    pub(crate) fn inject_cross_promote_ready_for_test(
        &mut self,
        primary_key: &str,
        cross_key: &str,
        pending: IndexedBmngZ7WindowAtlas,
    ) {
        self.inject_cross_visible_pair(primary_key, cross_key, true);
        self.cross_promotion_bounds = Some(pending.bounds);
        self.cross_pending_atlas = Some(pending);
        self.cross_blend_weight = CROSS_WEIGHT_PROMOTE;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::indexed_bmng_imagery::{
        admit_indexed_bmng_z7_window_atlas, imagery_window_at_z7, indexed_bmng_pack_root_rel,
    };
    use std::path::PathBuf;

    #[test]
    fn route_qa_driver_has_seven_bounded_segments_at_witness() {
        const FOV: f32 = 120.0;
        const RH: f32 = 540.0;
        let mut driver = BmngRouteQaDriver::new();
        assert_eq!(driver.current_label(), "warmup");
        driver.calibrate_from_optics(FOV, RH);
        assert_eq!(driver.segment_count(), 7);
        assert_eq!(driver.current_label(), "settle_z7");
        let foot372 = bmng_footprint_at_cross_weight(BODY_RADIUS, 7, 6, 0.285);
        assert!((foot372 - 372.0).abs() < 2.0);
        let posting = bmng_posting_interval_meters(BODY_RADIUS);
        let foot_z7 = posting / 128.0;
        assert!(
            (driver.derived_nadir_footprint() - foot_z7).abs() / foot_z7 < 0.02,
            "z7 hold footprint"
        );
    }

    #[test]
    fn route_qa_lateral_uses_x0_plus_one_interior_anchor() {
        let witness = indexed_bmng_window_at(BMNG_ROUTE_WITNESS_LAT, BMNG_ROUTE_WITNESS_LON, 6)
            .expect("witness z6 anchor");
        let (lat, lon, key) = bmng_route_z6_lateral_interior(
            BMNG_ROUTE_WITNESS_LAT,
            BMNG_ROUTE_WITNESS_LON,
        )
        .expect("lateral interior");
        let rows = 1u32 << 6;
        let cols = rows * 2;
        let step = 180.0 / f64::from(rows);
        let adj_x0 = (witness.x0 + 1) % cols;
        assert_eq!(key, format!("imagery-window/6/{adj_x0}/{}", witness.y0));
        let lon_min = -180.0 + f64::from(adj_x0) * step;
        assert!((lon - (lon_min + step)).abs() < 1e-9);
        let lat_max = 90.0 - f64::from(witness.y0) * step;
        assert!((lat - (lat_max - step)).abs() < 1e-9);
        assert!(lat > BMNG_ROUTE_WITNESS_LAT - 1.0 && lat < BMNG_ROUTE_WITNESS_LAT + 1.0);
    }

    #[test]
    fn route_qa_climb_segment_height_monotone() {
        const FOV: f32 = 120.0;
        const RH: f32 = 540.0;
        let mut driver = BmngRouteQaDriver::new();
        driver.calibrate_from_optics(FOV, RH);
        driver.waypoint_index = 1;
        let mut prev = f64::NEG_INFINITY;
        for frames in 1..=BMNG_ROUTE_SEGMENT_FRAMES {
            driver.frames_in_segment = frames;
            let foot = driver.derived_nadir_footprint();
            assert!(foot >= prev - 1e-6, "footprint must be monotone non-decreasing");
            prev = foot;
        }
        let posting = bmng_posting_interval_meters(BODY_RADIUS);
        let foot_z6 = posting / 64.0;
        assert!((prev - foot_z6).abs() / foot_z6 < 0.02);
    }

    #[test]
    fn indexed_nadir_height_inverts_footprint() {
        const FOV: f32 = 120.0;
        const RH: f32 = 540.0;
        let foot = 412.5;
        let h = indexed_bmng_nadir_height_from_footprint(foot, FOV, RH);
        let half_tan = f64::from((FOV.to_radians() * 0.5).tan());
        let roundtrip = h * 2.0 * half_tan / f64::from(RH);
        assert!((roundtrip - foot).abs() < 0.01);
    }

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
    fn loading_phase_layer0_matches_overview_pixels_and_tile() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        let overview_tile = residency.overview_terrain_tile().unwrap();
        residency.phase = ResidencyPhase::Loading {
            window_key: "imagery-window/7/0/0".into(),
        };
        residency.resident_tile = Some([9.0; 4]);
        let (atlas, tile) = residency.current_layer0_upload().unwrap();
        assert_eq!(tile, overview_tile);
        assert_eq!(atlas.width, SPAWN_ATLAS_SIZE);
    }

    #[test]
    fn decode_failure_does_not_publish_resident_tile_bounds() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        let overview_tile = residency.overview_terrain_tile().unwrap();
        residency.phase = ResidencyPhase::Resident {
            window_key: "imagery-window/7/127/47".into(),
        };
        residency.resident_tile = Some([1.0, 2.0, 3.0, 4.0]);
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
    fn failure_suppression_limits_duplicate_retries() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        if !residency.pack_installed() {
            return;
        }
        let key = "imagery-window/7/127/47".to_string();
        residency.inject_failure_count(&key, MAX_DUPLICATE_FAILURE_LOGS + 1);
        assert!(residency.is_failure_suppressed(&key));
        residency.note_interest(0.0, 0.0);
        assert!(!matches!(
            residency.phase(),
            ResidencyPhase::Loading { window_key } if window_key == &key
        ));
    }

    #[test]
    fn atlas_size_matches_spawn_contract() {
        assert_eq!(SPAWN_ATLAS_SIZE, 1024);
    }

    #[test]
    fn bmng_primary_physical_pack_and_metadata_promotion_swap() {
        let packed = pack_bmng_terrain_blend(0.35, 0);
        assert_eq!(bmng_primary_physical_from_blend(packed), 0);
        assert!((bmng_cross_level_weight_from_blend(packed) - 0.35).abs() < 1.0e-6);
        let idle = pack_bmng_terrain_blend(0.0, 1);
        assert_eq!(bmng_primary_physical_from_blend(idle), 1);
        assert_eq!(bmng_inactive_physical_layer(1), 0);
        assert_eq!(bmng_inactive_physical_layer(0), 1);
    }

    #[test]
    fn reversible_cross_level_weight_endpoints_monotone() {
        let radius = 6_371_000.0_f32;
        let posting = std::f32::consts::PI * radius / 512.0;
        let foot_z7 = posting / 128.0;
        let foot_z6 = posting / 64.0;
        let w_at_finer = reversible_cross_level_weight(foot_z7, radius, 7, 6);
        let w_at_coarser = reversible_cross_level_weight(foot_z6, radius, 7, 6);
        assert!((w_at_finer - 0.0).abs() < 1.0e-5);
        assert!((w_at_coarser - 1.0).abs() < 1.0e-5);
    }

    #[test]
    fn cross_blend_cancel_clears_standby_at_fine_endpoint() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        residency.inject_cross_standby(7, 6);
        assert!(residency.cross_level_blend_active());
        let radius = 6_371_000.0_f32;
        let posting = std::f32::consts::PI * radius / 512.0;
        let foot_z7 = posting / 128.0;
        assert!(residency.cancel_cross_blend_if_needed(foot_z7, radius));
        assert!(!residency.cross_level_blend_active());
    }

    #[test]
    fn cross_active_matching_cross_key_preserves_standby_without_decode() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        if !residency.pack_installed() {
            return;
        }
        let east = imagery_window_at_z7(23.0, 1.6).expect("east tile anchor");
        let cross_key = format!("imagery-window/7/{}/{}", east.x0, east.y0);
        let primary_key = "imagery-window/7/127/47".to_string();
        residency.inject_cross_visible_pair(&primary_key, &cross_key, true);
        let radius = 6_371_000.0_f32;
        let posting = std::f32::consts::PI * radius / 512.0;
        let foot_pub_z7 = posting / 128.0;
        let optics = BmngInterestOptics {
            cross_blend_enabled: true,
            nadir_footprint_m: foot_pub_z7,
            body_radius_m: radius,
            camera_height_m: 2_500.0,
        };
        for _ in 0..4 {
            residency.note_interest_with_optics(23.0, 1.6, Some(optics));
        }
        assert!(!residency.decode_scheduled());
        assert!(residency.cross_level_blend_active());
        assert_eq!(residency.drain_interest_lat_lon(), Some((23.0, 1.6)));
        assert_eq!(residency.phase(), &ResidencyPhase::Resident { window_key: primary_key });
    }

    #[test]
    fn cross_active_unrelated_interest_does_not_schedule_decode() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        if !residency.pack_installed() {
            return;
        }
        residency.inject_cross_visible_pair(
            "imagery-window/7/127/47",
            "imagery-window/7/128/47",
            true,
        );
        residency.note_interest(45.0, 90.0);
        assert!(!residency.decode_scheduled());
        assert!(residency.cross_level_blend_active());
        assert!(residency.drain_interest_lat_lon().is_none());
    }

    #[test]
    fn replace_primary_blend_encodes_physical_layer_not_zero_tail() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = IndexedBmngImageryResidency::new(&root, &root);
        residency.set_primary_physical_layer_for_test(1);
        let (tx, rx) = mpsc::channel();
        residency.decode_rx = Some(rx);
        let east = imagery_window_at_z7(23.0, 1.6).expect("atlas anchor");
        let window_key = format!("imagery-window/7/{}/{}", east.x0, east.y0);
        residency.wanted_window_key = Some(window_key.clone());
        residency.phase = ResidencyPhase::Loading {
            window_key: window_key.clone(),
        };
        let atlas = admit_indexed_bmng_z7_window_atlas(
            &root,
            indexed_bmng_pack_root_rel(),
            east.x0,
            east.y0,
        )
        .unwrap_or_else(|error| {
            if residency.pack_installed() {
                panic!("indexed BMNG atlas required: {error}");
            }
            return IndexedBmngZ7WindowAtlas {
                rgba: crate::world::earth_spawn_imagery::CpuRgbaAtlas {
                    width: SPAWN_ATLAS_SIZE,
                    height: SPAWN_ATLAS_SIZE,
                    pixels: vec![1; SPAWN_ATLAS_SIZE as usize * SPAWN_ATLAS_SIZE as usize * 4],
                },
                terrain_tile: [9.0; 4],
                window_key: window_key.clone(),
                bounds: IndexedBmngZ7WindowBounds {
                    lat_min: -1.0,
                    lat_max: 1.0,
                    lon_min: -1.0,
                    lon_max: 1.0,
                },
                pack_rel: indexed_bmng_pack_root_rel().to_string(),
            };
        });
        tx.send(DecodeOutcome {
            session: residency.session,
            window_key: window_key.clone(),
            result: Ok(atlas),
        })
        .unwrap();
        let publication = residency.poll_decode().expect("resident publication");
        assert_eq!(
            publication.action,
            BmngImageryGpuAction::ReplacePrimaryLayer0
        );
        assert_eq!(
            publication.bmng_terrain_blend,
            pack_bmng_terrain_blend(0.0, 1)
        );
        assert_eq!(bmng_primary_physical_from_blend(publication.bmng_terrain_blend), 1);
        assert!((bmng_cross_level_weight_from_blend(publication.bmng_terrain_blend)).abs() < 1e-6);
    }
}