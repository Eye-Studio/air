//! Opt-in near-camera WorldCover annual-v3 residency (layer-0 upload only).
//! Root resolution: absolute `AIR_NATIVE_WORLDCOVER_DATA_ROOT` wins; when unset,
//! one-shot discovery under the platform resource mount
//! (`PACKAGED_ANNUAL_V3_REL` + `preparation.json` recipe gate). No GPU objects and
//! no synchronous tile IO on the render thread. Worker atlas prep retains a full CPU
//! premultiplied-linear mip chain; gfx uploads the ready chain without frame-time build.
//!
//! Windows coordinate smoke (portable unit tests, no pack required):
//! ```powershell
//! cargo test -p gl-native worldcover_imagery_residency::tests:: --manifest-path native/Cargo.toml
//! ```

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};

use crate::gfx::initialization::native_packaged_imagery_root;
use crate::world::worldcover_imagery::{
    admit_prepared_tile, packaged_annual_v3_pack_admits, planet_imagery_tile_at,
    prepare_bounded_atlas, terrain_tile_from_bounds, PlanetImageryBounds, PlanetImageryTile,
    PACKAGED_ANNUAL_V3_REL, WORLDCOVER_ATLAS_EDGE, WORLDCOVER_ATLAS_TILE_BUDGET,
    WORLDCOVER_MAX_ZOOM, WORLDCOVER_MIN_ZOOM, WorldcoverOfflineAtlas,
};

const WORLDCOVER_LAT_COVERAGE_MIN: f64 = -60.0;
const WORLDCOVER_LAT_COVERAGE_MAX: f64 = 83.0;
const DETAIL_MAX_HEIGHT_M: f64 = 20_000.0;

/// Cook root for annual-v3 tiles: explicit absolute env, else packaged mount when admitted.
pub fn select_worldcover_data_root(
    packaged_mount: &Path,
    explicit: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(root) = explicit {
        let path = root.to_path_buf();
        return if path.is_absolute() {
            Some(path)
        } else {
            None
        };
    }
    let candidate = packaged_mount.join(PACKAGED_ANNUAL_V3_REL);
    if packaged_annual_v3_pack_admits(&candidate) {
        Some(candidate)
    } else {
        None
    }
}

/// Resolved once per process on first call; host `try_new` reads this at init only.
pub fn native_worldcover_data_root() -> Option<PathBuf> {
    static CACHED: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
    CACHED
        .get_or_init(|| {
            let explicit = std::env::var_os("AIR_NATIVE_WORLDCOVER_DATA_ROOT").map(PathBuf::from);
            select_worldcover_data_root(
                &native_packaged_imagery_root(),
                explicit.as_deref(),
            )
        })
        .clone()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WorldcoverResidencyPhase {
    /// Gfx should keep BMNG/overview layer 0.
    Fallback,
    Loading { demand_key: String },
    Resident { demand_key: String },
}

#[derive(Clone, Debug, PartialEq)]
pub struct WorldcoverImageryPublication {
    pub terrain_tile: [f32; 4],
    pub demand_key: String,
    /// Geographic zoom encoded in `demand_key` (height-driven request).
    pub requested_zoom: u32,
    /// Deepest installed zoom admitted for this publication.
    pub source_zoom: u32,
    pub primary_tile_key: String,
    pub atlas: Arc<WorldcoverOfflineAtlas>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DetailDemandPlan {
    pub key: String,
    pub zoom: u32,
    pub bounds: PlanetImageryBounds,
    pub tiles: Vec<PlanetImageryTile>,
}

/// Matches `planDetailImageryDemand` for `worldcover-annual-v3`.
pub fn plan_detail_imagery_demand(
    latitude: f64,
    longitude: f64,
    height_m: f64,
) -> Option<DetailDemandPlan> {
    if !latitude.is_finite() || !longitude.is_finite() {
        return None;
    }
    if latitude < -90.0 || latitude > 90.0 {
        return None;
    }
    if !height_m.is_finite() || height_m < 0.0 || height_m > DETAIL_MAX_HEIGHT_M {
        return None;
    }
    let max_zoom = WORLDCOVER_MAX_ZOOM.min(match height_m {
        h if h <= 1000.0 => 14,
        h if h <= 3000.0 => 13,
        h if h <= 7000.0 => 12,
        _ => 11,
    });
    let bounds = planet_imagery_tile_at(latitude, longitude, max_zoom)
        .ok()?
        .bounds;
    plan_detail_imagery_demand_for_bounds(latitude, longitude, bounds, max_zoom)
}

fn plan_detail_imagery_demand_for_bounds(
    _latitude: f64,
    _longitude: f64,
    bounds: PlanetImageryBounds,
    maximum_zoom: u32,
) -> Option<DetailDemandPlan> {
    let lat_min = bounds.lat_min;
    let lat_max = bounds.lat_max;
    let lon_min = bounds.lon_min;
    let lon_max = bounds.lon_max;
    if !(lat_min < lat_max && lon_min < lon_max) {
        return None;
    }
    if lat_min < WORLDCOVER_LAT_COVERAGE_MIN || lat_max > WORLDCOVER_LAT_COVERAGE_MAX {
        return None;
    }
    let west = wrap_longitude(lon_min);
    let east = west + (lon_max - lon_min);
    for zoom in (WORLDCOVER_MIN_ZOOM..=maximum_zoom).rev() {
        let rows = 1u32 << zoom;
        let cols = rows * 2;
        let step = 180.0 / f64::from(rows);
        let x0 = ((west + 180.0) / step).floor() as i32;
        let x1 = ((east + 180.0) / step).ceil() as i32 - 1;
        let y0 = ((90.0 - lat_max) / step).floor() as i32;
        let y1 = ((90.0 - lat_min) / step).ceil() as i32 - 1;
        if (x1 - x0 + 1) * (y1 - y0 + 1) > WORLDCOVER_ATLAS_TILE_BUDGET as i32 {
            continue;
        }
        let mut tiles = Vec::new();
        let mut seen = HashSet::new();
        let mut covered = true;
        for y_idx in y0..=y1 {
            for x_idx in x0..=x1 {
                let canonical_x = x_idx.rem_euclid(cols as i32) as u32;
                let y = y_idx as u32;
                let lat = 90.0 - (f64::from(y) + 0.5) * step;
                let lon = -180.0 + (f64::from(canonical_x) + 0.5) * step;
                let tile = planet_imagery_tile_at(lat, lon, zoom).ok()?;
                if tile.bounds.lat_min < WORLDCOVER_LAT_COVERAGE_MIN
                    || tile.bounds.lat_max > WORLDCOVER_LAT_COVERAGE_MAX
                {
                    covered = false;
                }
                if seen.insert(tile.key.clone()) {
                    tiles.push(tile);
                }
            }
        }
        if !covered {
            return None;
        }
        tiles.sort_by(|a, b| a.y.cmp(&b.y).then(a.x.cmp(&b.x)));
        let key = format!(
            "worldcover-demand/{}",
            tiles
                .iter()
                .map(|t| t.key.as_str())
                .collect::<Vec<_>>()
                .join(";")
        );
        return Some(DetailDemandPlan {
            key,
            zoom,
            bounds,
            tiles,
        });
    }
    None
}

fn wrap_longitude(lon: f64) -> f64 {
    let mut x = lon % 360.0;
    if x < -180.0 {
        x += 360.0;
    }
    if x >= 180.0 {
        x -= 360.0;
    }
    x
}

/// Same-zoom union of admitted tile footprints (antimeridian-safe unwrapped span).
fn union_admitted_tile_bounds(tiles: &[PlanetImageryTile]) -> Option<PlanetImageryBounds> {
    if tiles.is_empty() {
        return None;
    }
    let lat_min = tiles
        .iter()
        .map(|t| t.bounds.lat_min)
        .fold(f64::INFINITY, f64::min);
    let lat_max = tiles
        .iter()
        .map(|t| t.bounds.lat_max)
        .fold(f64::NEG_INFINITY, f64::max);
    let west = tiles
        .iter()
        .map(|t| wrap_longitude(t.bounds.lon_min))
        .fold(f64::INFINITY, f64::min);
    let east = tiles
        .iter()
        .map(|t| {
            let w = wrap_longitude(t.bounds.lon_min);
            w + (t.bounds.lon_max - t.bounds.lon_min)
        })
        .fold(f64::NEG_INFINITY, f64::max);
    let span = east - west;
    if !(span > 0.0 && span <= 360.0) {
        return None;
    }
    let lon_min = wrap_longitude(west);
    let lon_max = if span > 180.0 {
        wrap_longitude(east)
    } else {
        west + span
    };
    if !(lat_min < lat_max && lon_min < lon_max) {
        return None;
    }
    Some(PlanetImageryBounds {
        lat_min,
        lat_max,
        lon_min,
        lon_max,
    })
}

fn bounds_contains_footprint(outer: PlanetImageryBounds, inner: PlanetImageryBounds) -> bool {
    if inner.lat_min < outer.lat_min || inner.lat_max > outer.lat_max {
        return false;
    }
    let outer_w = wrap_longitude(outer.lon_min);
    let outer_e = outer_w + (outer.lon_max - outer.lon_min);
    let inner_w = wrap_longitude(inner.lon_min);
    let inner_e = inner_w + (inner.lon_max - inner.lon_min);
    inner_w >= outer_w && inner_e <= outer_e
}

fn footprint_strictly_inside_parent(
    parent: PlanetImageryBounds,
    child: PlanetImageryBounds,
) -> bool {
    bounds_contains_footprint(parent, child)
        && (parent.lat_min < child.lat_min
            || parent.lat_max > child.lat_max
            || parent.lon_min < child.lon_min
            || parent.lon_max > child.lon_max)
}

fn parent_demand_key_for_plan(plan: &DetailDemandPlan, source_zoom: u32) -> Option<String> {
    plan_detail_imagery_demand_for_bounds(0.0, 0.0, plan.bounds, source_zoom).map(|p| p.key)
}

fn receipt_rel_for_tile(tile: &PlanetImageryTile) -> String {
    format!("tiles/{}/{}/{}.json", tile.zoom, tile.x, tile.y)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TileAdmitClass {
    Absent,
    Integrity,
}

fn classify_tile_admit_error(error: &str) -> TileAdmitClass {
    if error.contains("worldcover missing") {
        TileAdmitClass::Absent
    } else if error.contains("integrity")
        || error.contains("mismatch")
        || error.contains("schema")
        || error.contains("contract")
        || error.contains("malformed")
        || error.contains("decode")
        || error.contains("dimensions")
        || error.contains("budget")
        || error.contains("escape")
        || error.contains("not png")
    {
        TileAdmitClass::Integrity
    } else {
        TileAdmitClass::Integrity
    }
}

struct DecodeMessage {
    session: u64,
    demand_key: String,
    plan: DetailDemandPlan,
    data_root: PathBuf,
}

struct DecodeOutcome {
    session: u64,
    demand_key: String,
    resident_key: String,
    requested_zoom: u32,
    source_zoom: Option<u32>,
    result: Result<Arc<WorldcoverOfflineAtlas>, String>,
    absent_tile_keys: Vec<String>,
    integrity_failure: bool,
}

const MAX_DUPLICATE_FAILURE_LOGS: u32 = 3;

/// Bounded near-camera controller: one async decode+atlas job, latched misses.
pub struct WorldcoverImageryResidency {
    session: u64,
    data_root: PathBuf,
    phase: WorldcoverResidencyPhase,
    resident: Option<Arc<WorldcoverOfflineAtlas>>,
    resident_demand_key: Option<String>,
    resident_source_zoom: Option<u32>,
    pending: Option<DecodeMessage>,
    decode_rx: Option<mpsc::Receiver<DecodeOutcome>>,
    decode_thread: Option<JoinHandle<()>>,
    wanted_demand_key: Option<String>,
    deferred_interest: Option<(f64, f64, f64)>,
    latched_missing_tiles: HashSet<String>,
    decode_failures: HashMap<String, u32>,
}

impl WorldcoverImageryResidency {
    pub fn try_new() -> Option<Self> {
        let data_root = native_worldcover_data_root()?;
        if !data_root.is_dir() {
            log::info!(
                "WorldCover residency disabled: AIR_NATIVE_WORLDCOVER_DATA_ROOT not a directory ({})",
                data_root.display()
            );
            return None;
        }
        Some(Self {
            session: 1,
            data_root,
            phase: WorldcoverResidencyPhase::Fallback,
            resident: None,
            resident_demand_key: None,
            resident_source_zoom: None,
            pending: None,
            decode_rx: None,
            decode_thread: None,
            wanted_demand_key: None,
            deferred_interest: None,
            latched_missing_tiles: HashSet::new(),
            decode_failures: HashMap::new(),
        })
    }

    pub fn from_root_for_tests(data_root: PathBuf) -> Self {
        Self {
            session: 1,
            data_root,
            phase: WorldcoverResidencyPhase::Fallback,
            resident: None,
            resident_demand_key: None,
            resident_source_zoom: None,
            pending: None,
            decode_rx: None,
            decode_thread: None,
            wanted_demand_key: None,
            deferred_interest: None,
            latched_missing_tiles: HashSet::new(),
            decode_failures: HashMap::new(),
        }
    }

    pub fn enabled(&self) -> bool {
        true
    }

    pub fn data_root(&self) -> &Path {
        &self.data_root
    }

    pub fn phase(&self) -> &WorldcoverResidencyPhase {
        &self.phase
    }

    /// Resident atlas only; loading/fallback returns None so BMNG layer 0 stays bound.
    pub fn current_layer0_upload(
        &self,
    ) -> Option<(&crate::world::earth_spawn_imagery::CpuRgbaAtlas, [f32; 4])> {
        let atlas = self.resident.as_ref()?;
        Some((&atlas.rgba, atlas.terrain_tile))
    }

    pub fn current_gpu_upload(
        &self,
    ) -> Option<&crate::world::earth_spawn_imagery::TerrainImageryGpuChain> {
        Some(&self.resident.as_ref()?.gpu_mips)
    }

    pub fn published_demand_key(&self) -> Option<&str> {
        self.resident_demand_key.as_deref()
    }

    pub fn published_source_zoom(&self) -> Option<u32> {
        self.resident_source_zoom
    }

    pub fn reset_session(&mut self) {
        self.session = self.session.saturating_add(1);
        self.invalidate_in_flight();
        self.phase = WorldcoverResidencyPhase::Fallback;
        self.resident = None;
        self.resident_demand_key = None;
        self.resident_source_zoom = None;
        self.latched_missing_tiles.clear();
    }

    pub fn exit_to_bmng_fallback(&mut self) {
        self.invalidate_in_flight();
        self.phase = WorldcoverResidencyPhase::Fallback;
        self.resident = None;
        self.resident_demand_key = None;
        self.resident_source_zoom = None;
    }

    fn retain_published_or_fallback(&mut self) {
        if let Some(key) = self.resident_demand_key.clone() {
            self.phase = WorldcoverResidencyPhase::Resident { demand_key: key };
        } else {
            self.phase = WorldcoverResidencyPhase::Fallback;
        }
    }

    fn invalidate_in_flight(&mut self) {
        self.pending = None;
        self.wanted_demand_key = None;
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

    fn log_decode_failure(&mut self, demand_key: &str, error: &str) {
        let count = self.decode_failures.entry(demand_key.to_string()).or_insert(0);
        *count = count.saturating_add(1);
        if *count <= MAX_DUPLICATE_FAILURE_LOGS {
            log::info!("WorldCover decode rejected ({demand_key}): {error}");
        }
    }

    fn failure_suppressed(&self, demand_key: &str) -> bool {
        self.decode_failures
            .get(demand_key)
            .copied()
            .unwrap_or(0)
            >= MAX_DUPLICATE_FAILURE_LOGS
    }

    fn demand_latched_missing(&self, plan: &DetailDemandPlan) -> bool {
        plan.tiles
            .iter()
            .any(|t| self.latched_missing_tiles.contains(&t.key))
    }

    fn any_demand_failure_suppressed(&self, plan: &DetailDemandPlan) -> bool {
        if self.failure_suppressed(&plan.key) {
            return true;
        }
        for source_zoom in WORLDCOVER_MIN_ZOOM..plan.zoom {
            let Some(parent_key) = parent_demand_key_for_plan(plan, source_zoom) else {
                continue;
            };
            if self.failure_suppressed(&parent_key) {
                return true;
            }
        }
        false
    }

    fn resident_admits_plan(&self, plan: &DetailDemandPlan) -> bool {
        let Some(atlas) = self.resident.as_ref() else {
            return false;
        };
        let Some(source_zoom) = self.resident_source_zoom else {
            return false;
        };
        let Some(resident_key) = self.resident_demand_key.as_deref() else {
            return false;
        };
        if plan.zoom <= source_zoom {
            return resident_key == plan.key.as_str();
        }
        let Some(parent_key) = parent_demand_key_for_plan(plan, source_zoom) else {
            return false;
        };
        if parent_key != resident_key {
            return false;
        }
        bounds_contains_footprint(atlas.bounds, plan.bounds)
    }

    /// Camera-driven demand; never blocks on IO.
    pub fn note_interest(&mut self, latitude: f64, longitude: f64, height_m: f64) {
        let Some(plan) = plan_detail_imagery_demand(latitude, longitude, height_m) else {
            if !matches!(self.phase, WorldcoverResidencyPhase::Fallback) {
                self.exit_to_bmng_fallback();
            }
            return;
        };
        if self.resident_admits_plan(&plan) {
            self.invalidate_in_flight();
            self.wanted_demand_key = Some(plan.key.clone());
            let resident_key = self.resident_demand_key.clone().unwrap_or(plan.key.clone());
            self.phase = WorldcoverResidencyPhase::Resident {
                demand_key: resident_key,
            };
            return;
        }
        if matches!(&self.phase, WorldcoverResidencyPhase::Loading { demand_key } if demand_key == &plan.key)
        {
            self.wanted_demand_key = Some(plan.key.clone());
            self.deferred_interest = None;
            return;
        }
        if self.any_demand_failure_suppressed(&plan) || self.demand_latched_missing(&plan) {
            return;
        }
        self.wanted_demand_key = Some(plan.key.clone());
        if self.decode_in_flight() {
            self.deferred_interest = Some((latitude, longitude, height_m));
            return;
        }
        self.begin_load(plan);
    }

    fn begin_load(&mut self, plan: DetailDemandPlan) {
        let key = plan.key.clone();
        self.invalidate_in_flight();
        self.wanted_demand_key = Some(key.clone());
        self.phase = WorldcoverResidencyPhase::Loading {
            demand_key: key.clone(),
        };
        self.pending = Some(DecodeMessage {
            session: self.session,
            demand_key: key,
            plan,
            data_root: self.data_root.clone(),
        });
    }

    pub fn decode_in_flight(&self) -> bool {
        self.decode_rx.is_some()
    }

    fn take_pending_for_worker(&mut self) -> Option<DecodeMessage> {
        let msg = self.pending.take()?;
        if msg.session != self.session {
            return None;
        }
        if self.wanted_demand_key.as_deref() != Some(msg.demand_key.as_str()) {
            return None;
        }
        Some(msg)
    }

    fn spawn_decode_worker(&mut self, msg: DecodeMessage) {
        if msg.session != self.session {
            return;
        }
        if self.wanted_demand_key.as_deref() != Some(msg.demand_key.as_str()) {
            return;
        }
        if self.decode_in_flight() {
            return;
        }
        let (tx, rx) = mpsc::channel();
        self.decode_rx = Some(rx);
        let session = msg.session;
        let demand_key = msg.demand_key.clone();
        let requested_zoom = msg.plan.zoom;
        let diagnostic_key = demand_key.clone();
        let handle = thread::Builder::new()
            .name("air-worldcover-decode".into())
            .spawn(move || {
                let (result, absent, integrity, source_zoom, resident_key) =
                    decode_plan_off_thread(&msg.data_root, &msg.plan);
                let resident_key = resident_key.unwrap_or_else(|| demand_key.clone());
                let _ = tx.send(DecodeOutcome {
                    session,
                    demand_key,
                    resident_key,
                    requested_zoom,
                    source_zoom,
                    result,
                    absent_tile_keys: absent,
                    integrity_failure: integrity,
                });
            });
        match handle {
            Ok(handle) => self.decode_thread = Some(handle),
            Err(error) => {
                self.decode_rx = None;
                self.decode_thread = None;
                self.log_decode_failure(&diagnostic_key, &format!("decode worker spawn: {error}"));
                self.exit_to_bmng_fallback();
            }
        }
    }

    pub(crate) fn pump_pending_decode_worker(&mut self) {
        if let Some(msg) = self.take_pending_for_worker() {
            self.spawn_decode_worker(msg);
        }
    }

    fn apply_deferred_interest(&mut self) {
        if let Some((lat, lon, height)) = self.deferred_interest.take() {
            self.note_interest(lat, lon, height);
        }
    }

    pub fn poll_decode(&mut self) -> Option<WorldcoverImageryPublication> {
        let rx = self.decode_rx.as_ref()?;
        let outcome = match rx.try_recv() {
            Ok(outcome) => outcome,
            Err(mpsc::TryRecvError::Empty) => return None,
            Err(mpsc::TryRecvError::Disconnected) => {
                self.decode_rx = None;
                let key = self
                    .wanted_demand_key
                    .clone()
                    .unwrap_or_else(|| "<unknown>".into());
                self.log_decode_failure(&key, "decode worker disconnected");
                self.exit_to_bmng_fallback();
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
        let wanted = self.wanted_demand_key.as_deref();
        if outcome.session != self.session || wanted != Some(outcome.demand_key.as_str()) {
            self.retain_published_or_fallback();
            self.drop_decode_pipe_if_worker_done();
            self.apply_deferred_interest();
            return None;
        }
        if outcome.integrity_failure {
            if let Err(ref error) = outcome.result {
                self.log_decode_failure(&outcome.demand_key, error);
            }
            self.exit_to_bmng_fallback();
            self.apply_deferred_interest();
            return None;
        }
        for key in &outcome.absent_tile_keys {
            self.latched_missing_tiles.insert(key.clone());
        }
        let atlas = match outcome.result {
            Ok(atlas) => atlas,
            Err(error) => {
                self.log_decode_failure(&outcome.demand_key, &error);
                self.exit_to_bmng_fallback();
                self.apply_deferred_interest();
                return None;
            }
        };
        if atlas.tile_keys.is_empty() {
            self.log_decode_failure(&outcome.demand_key, "empty tile key list");
            self.exit_to_bmng_fallback();
            self.apply_deferred_interest();
            return None;
        }
        let source_zoom = outcome
            .source_zoom
            .unwrap_or(outcome.requested_zoom);
        let primary_tile_key = atlas.tile_keys[0].clone();
        self.phase = WorldcoverResidencyPhase::Resident {
            demand_key: outcome.resident_key.clone(),
        };
        self.resident = Some(Arc::clone(&atlas));
        self.resident_demand_key = Some(outcome.resident_key.clone());
        self.resident_source_zoom = Some(source_zoom);
        self.wanted_demand_key = Some(outcome.demand_key.clone());
        self.decode_failures.remove(&outcome.demand_key);
        self.decode_failures.remove(&outcome.resident_key);
        let publication = WorldcoverImageryPublication {
            terrain_tile: atlas.terrain_tile,
            demand_key: outcome.demand_key,
            requested_zoom: outcome.requested_zoom,
            source_zoom,
            primary_tile_key,
            atlas,
        };
        self.apply_deferred_interest();
        Some(publication)
    }
}

struct ResolvedInstalledSource {
    source_zoom: u32,
    prepared: Vec<crate::world::worldcover_imagery::WorldcoverPreparedTile>,
    atlas_bounds: PlanetImageryBounds,
    resident_key: String,
}

/// Deepest installed zoom that fully covers the requested footprint, using admitted parent bounds for atlas prep.
fn resolve_deepest_installed_source(
    data_root: &Path,
    plan: &DetailDemandPlan,
) -> Result<ResolvedInstalledSource, (String, Vec<String>, bool)> {
    for source_zoom in (WORLDCOVER_MIN_ZOOM..=plan.zoom).rev() {
        let Some(source_plan) = plan_detail_imagery_demand_for_bounds(
            0.0,
            0.0,
            plan.bounds,
            source_zoom,
        ) else {
            continue;
        };
        let mut prepared = Vec::with_capacity(source_plan.tiles.len());
        let mut absent = Vec::new();
        let mut integrity: Option<String> = None;
        for tile in &source_plan.tiles {
            let receipt = receipt_rel_for_tile(tile);
            match admit_prepared_tile(data_root, &receipt) {
                Ok(p) => prepared.push(p),
                Err(error) => match classify_tile_admit_error(&error) {
                    TileAdmitClass::Absent => {
                        absent.push(tile.key.clone());
                        break;
                    }
                    TileAdmitClass::Integrity => {
                        integrity = Some(format!("tile {}: {error}", tile.key));
                        break;
                    }
                },
            }
        }
        if let Some(error) = integrity {
            return Err((error, absent, true));
        }
        if !absent.is_empty() || prepared.len() != source_plan.tiles.len() {
            continue;
        }
        let Some(atlas_bounds) = union_admitted_tile_bounds(&source_plan.tiles) else {
            continue;
        };
        return Ok(ResolvedInstalledSource {
            source_zoom,
            prepared,
            atlas_bounds,
            resident_key: source_plan.key,
        });
    }
    let requested_absent = plan.tiles.iter().map(|t| t.key.clone()).collect();
    Err((
        format!(
            "no installed WorldCover tiles for demand through z{}",
            plan.zoom
        ),
        requested_absent,
        false,
    ))
}

fn decode_plan_off_thread(
    data_root: &Path,
    plan: &DetailDemandPlan,
) -> (
    Result<Arc<WorldcoverOfflineAtlas>, String>,
    Vec<String>,
    bool,
    Option<u32>,
    Option<String>,
) {
    match resolve_deepest_installed_source(data_root, plan) {
        Ok(resolved) => match prepare_bounded_atlas(resolved.atlas_bounds, &resolved.prepared) {
            Ok(atlas) => (
                Ok(Arc::new(atlas)),
                Vec::new(),
                false,
                Some(resolved.source_zoom),
                Some(resolved.resident_key),
            ),
            Err(error) => (Err(error), Vec::new(), true, None, None),
        },
        Err((error, absent, integrity)) => (Err(error), absent, integrity, None, None),
    }
}

#[cfg(test)]
impl WorldcoverImageryResidency {
    fn inject_failure_count(&mut self, key: &str, count: u32) {
        self.decode_failures.insert(key.to_string(), count);
    }

    fn latch_tile(&mut self, key: &str) {
        self.latched_missing_tiles.insert(key.to_string());
    }

    fn install_resident_parent_for_tests(
        &mut self,
        parent_key: &str,
        source_zoom: u32,
        bounds: PlanetImageryBounds,
        tile_keys: Vec<String>,
    ) {
        let rgba = crate::world::earth_spawn_imagery::CpuRgbaAtlas {
            pixels: vec![255u8; (WORLDCOVER_ATLAS_EDGE * WORLDCOVER_ATLAS_EDGE * 4) as usize],
            width: WORLDCOVER_ATLAS_EDGE,
            height: WORLDCOVER_ATLAS_EDGE,
        };
        let gpu_mips = crate::world::earth_spawn_imagery::build_terrain_imagery_gpu_mips(
            &rgba,
            crate::world::earth_spawn_imagery::TerrainImagerySourceLayout::WorldcoverStraightAlpha,
        )
        .expect("test mips");
        let atlas = Arc::new(WorldcoverOfflineAtlas {
            rgba,
            gpu_mips,
            terrain_tile: terrain_tile_from_bounds(bounds),
            bounds,
            tile_keys,
        });
        self.resident = Some(atlas);
        self.resident_demand_key = Some(parent_key.to_string());
        self.resident_source_zoom = Some(source_zoom);
        self.phase = WorldcoverResidencyPhase::Resident {
            demand_key: parent_key.to_string(),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::worldcover_imagery::ANNUAL_V3_RECIPE;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::mpsc;
    use std::time::{SystemTime, UNIX_EPOCH};

    static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

    fn temp_pack_tree() -> PathBuf {
        let base = fs::canonicalize(std::env::temp_dir()).expect("temp dir");
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        loop {
            let seq = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
            let path = base.join(format!(
                "air-worldcover-root-tests-{}-{stamp}-{seq}",
                std::process::id()
            ));
            match fs::create_dir(&path) {
                Ok(()) => return path,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("temp dir: {error}"),
            }
        }
    }

    fn write_packaged_marker(mount: &Path) -> PathBuf {
        let pack = mount.join(PACKAGED_ANNUAL_V3_REL);
        fs::create_dir_all(&pack).expect("pack dirs");
        fs::write(
            pack.join("preparation.json"),
            format!(r#"{{"recipe":"{ANNUAL_V3_RECIPE}"}}"#),
        )
        .expect("preparation.json");
        pack
    }

    #[test]
    fn select_root_explicit_absolute_wins_over_packaged_marker() {
        let mount = temp_pack_tree();
        write_packaged_marker(&mount);
        let explicit = mount.join("explicit-cook-root");
        fs::create_dir_all(&explicit).expect("explicit");
        assert_eq!(
            select_worldcover_data_root(&mount, Some(&explicit)),
            Some(explicit)
        );
        let _ = fs::remove_dir_all(&mount);
    }

    #[test]
    fn select_root_non_absolute_explicit_disables_packaged_fallback() {
        let mount = temp_pack_tree();
        write_packaged_marker(&mount);
        assert_eq!(
            select_worldcover_data_root(&mount, Some(Path::new("relative/cook"))),
            None
        );
        let _ = fs::remove_dir_all(&mount);
    }

    #[test]
    fn select_root_discovers_packaged_annual_v3_under_mount() {
        let mount = temp_pack_tree();
        let pack = write_packaged_marker(&mount);
        assert_eq!(
            select_worldcover_data_root(&mount, None),
            Some(pack)
        );
        let _ = fs::remove_dir_all(&mount);
    }

    #[test]
    fn select_root_missing_pack_preserves_bmng_path() {
        let mount = temp_pack_tree();
        assert_eq!(select_worldcover_data_root(&mount, None), None);
        let _ = fs::remove_dir_all(&mount);
    }

    #[test]
    fn select_root_invalid_explicit_does_not_fall_back_to_packaged() {
        let mount = temp_pack_tree();
        write_packaged_marker(&mount);
        let missing = mount.join("missing-explicit-root");
        assert_eq!(
            select_worldcover_data_root(&mount, Some(&missing)),
            Some(missing)
        );
        let _ = fs::remove_dir_all(&mount);
    }

    #[test]
    fn demand_height_policy_matches_browser_thresholds() {
        let lat = 46.5;
        let lon = 9.5;
        for (height, zoom) in [(500.0, 14), (1000.0, 14), (1001.0, 13), (3000.0, 13), (3001.0, 12),
            (7000.0, 12), (7001.0, 11)] {
            let plan = plan_detail_imagery_demand(lat, lon, height).expect("demand");
            assert_eq!(plan.zoom, zoom, "height {height}");
        }
        assert!(plan_detail_imagery_demand(lat, lon, 25_000.0).is_none());
    }

    #[test]
    fn planet_imagery_tile_identity_matches_shared_grid_windows() {
        assert_eq!(
            planet_imagery_tile_at(46.5, 9.5, 12).expect("tile").key,
            "imagery/12/4312/989"
        );
        let plan = plan_detail_imagery_demand(46.5, 9.5, 500.0).expect("demand");
        assert_eq!(plan.zoom, 14, "500 m retains fine demand zoom");
        let anchor = planet_imagery_tile_at(46.5, 9.5, plan.zoom).expect("anchor tile");
        assert!(
            plan.tiles.iter().any(|t| t.key == anchor.key),
            "near-camera demand should cover the view anchor tile at chosen zoom"
        );
    }

    #[test]
    fn parent_walk_uses_requested_bounds_for_coarser_installed_zoom() {
        let plan = plan_detail_imagery_demand(46.5, 9.5, 500.0).expect("demand");
        let z12_plan =
            plan_detail_imagery_demand_for_bounds(46.5, 9.5, plan.bounds, 12).expect("z12 plan");
        assert_eq!(z12_plan.zoom, 12);
        assert_eq!(z12_plan.tiles.len(), 1);
        assert_eq!(z12_plan.tiles[0].key, "imagery/12/4312/989");
        let parent_bounds = z12_plan.tiles[0].bounds;
        assert!(bounds_contains_footprint(parent_bounds, plan.bounds));
        assert!(footprint_strictly_inside_parent(parent_bounds, plan.bounds));
    }

    #[test]
    fn sibling_child_demands_reuse_single_parent_publication() {
        let z12 = planet_imagery_tile_at(46.5, 9.5, 12).expect("z12");
        let child_a = planet_imagery_tile_at(46.5, 9.5, 14).expect("child a");
        let child_b = planet_imagery_tile_at(46.51, 9.52, 14).expect("child b");
        assert_eq!(z12.key, "imagery/12/4312/989");
        assert_ne!(child_a.key, child_b.key);
        let plan_a = plan_detail_imagery_demand(child_a.bounds.lat_min + 0.001, child_a.bounds.lon_min + 0.001, 500.0)
            .expect("plan a");
        let plan_b = plan_detail_imagery_demand(child_b.bounds.lat_min + 0.001, child_b.bounds.lon_min + 0.001, 500.0)
            .expect("plan b");
        assert_ne!(plan_a.key, plan_b.key);
        let parent_key = plan_detail_imagery_demand_for_bounds(0.0, 0.0, plan_a.bounds, 12)
            .expect("parent")
            .key;
        assert!(parent_key.contains("imagery/12/4312/989"));
        let parent_bounds = union_admitted_tile_bounds(&[z12.clone()]).expect("union");
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = WorldcoverImageryResidency::from_root_for_tests(root);
        residency.install_resident_parent_for_tests(
            &parent_key,
            12,
            parent_bounds,
            vec![z12.key.clone()],
        );
        residency.note_interest(
            child_a.bounds.lat_min + 0.001,
            child_a.bounds.lon_min + 0.001,
            500.0,
        );
        residency.note_interest(
            child_b.bounds.lat_min + 0.001,
            child_b.bounds.lon_min + 0.001,
            500.0,
        );
        assert!(!residency.decode_in_flight());
        assert!(!matches!(
            residency.phase(),
            WorldcoverResidencyPhase::Loading { .. }
        ));
        assert_eq!(residency.published_demand_key(), Some(parent_key.as_str()));
        assert!(residency.current_layer0_upload().is_some());
    }

    #[test]
    fn session_reset_drops_loading_without_join_storm() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = WorldcoverImageryResidency::from_root_for_tests(root);
        residency.phase = WorldcoverResidencyPhase::Loading {
            demand_key: "worldcover-demand/imagery/12/1/2".into(),
        };
        residency.reset_session();
        assert_eq!(residency.phase(), &WorldcoverResidencyPhase::Fallback);
        assert!(!residency.decode_in_flight());
    }

    #[test]
    fn stale_session_discards_worker_result() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = WorldcoverImageryResidency::from_root_for_tests(root);
        let (tx, rx) = mpsc::channel();
        residency.decode_rx = Some(rx);
        residency.wanted_demand_key = Some("worldcover-demand/imagery/12/1/2".into());
        residency.phase = WorldcoverResidencyPhase::Loading {
            demand_key: "worldcover-demand/imagery/12/1/2".into(),
        };
        let started = residency.session;
        residency.session = started.saturating_add(1);
        tx.send(DecodeOutcome {
            session: started,
            demand_key: "worldcover-demand/imagery/12/1/2".into(),
            resident_key: "worldcover-demand/imagery/12/1/2".into(),
            requested_zoom: 12,
            source_zoom: None,
            result: Err("stale".into()),
            absent_tile_keys: vec![],
            integrity_failure: false,
        })
        .unwrap();
        assert!(residency.poll_decode().is_none());
        assert_eq!(residency.phase(), &WorldcoverResidencyPhase::Fallback);
    }

    #[test]
    fn loading_phase_layer0_defers_to_bmng() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = WorldcoverImageryResidency::from_root_for_tests(root);
        residency.phase = WorldcoverResidencyPhase::Loading {
            demand_key: "worldcover-demand/x".into(),
        };
        assert!(residency.current_layer0_upload().is_none());
    }

    #[test]
    fn latched_missing_tile_suppresses_repeat_demand() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = WorldcoverImageryResidency::from_root_for_tests(root);
        let plan = plan_detail_imagery_demand(46.5, 9.5, 500.0).expect("demand");
        for tile in &plan.tiles {
            residency.latch_tile(&tile.key);
        }
        residency.note_interest(46.5, 9.5, 500.0);
        assert!(!matches!(
            residency.phase(),
            WorldcoverResidencyPhase::Loading { .. }
        ));
    }

    #[test]
    fn failure_suppression_limits_duplicate_retries() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = WorldcoverImageryResidency::from_root_for_tests(root);
        let plan = plan_detail_imagery_demand(46.5, 9.5, 500.0).expect("demand");
        let parent_key = parent_demand_key_for_plan(&plan, 12).expect("parent key");
        residency.inject_failure_count(&parent_key, MAX_DUPLICATE_FAILURE_LOGS + 1);
        residency.note_interest(46.5, 9.5, 500.0);
        assert!(!matches!(
            residency.phase(),
            WorldcoverResidencyPhase::Loading { .. }
        ));
    }

    #[test]
    fn high_altitude_interest_restores_fallback() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut residency = WorldcoverImageryResidency::from_root_for_tests(root);
        residency.phase = WorldcoverResidencyPhase::Resident {
            demand_key: "worldcover-demand/imagery/14/x/y".into(),
        };
        residency.resident_source_zoom = Some(12);
        residency.note_interest(46.5, 9.5, 25_000.0);
        assert_eq!(residency.phase(), &WorldcoverResidencyPhase::Fallback);
        assert!(residency.current_layer0_upload().is_none());
        assert!(residency.published_source_zoom().is_none());
    }

    #[test]
    #[ignore = "Requires absolute AIR_NATIVE_WORLDCOVER_DATA_ROOT with annual-v3 Alps tile pack"]
    fn qa_pinned_v3_tile_when_present() {
        let root = native_worldcover_data_root().expect("AIR_NATIVE_WORLDCOVER_DATA_ROOT");
        assert!(root.is_absolute());
        let mut residency = WorldcoverImageryResidency::try_new().expect("pack dir");
        let demand = plan_detail_imagery_demand(46.5, 9.5, 500.0).expect("demand");
        assert_eq!(demand.zoom, 14);
        residency.note_interest(46.5, 9.5, 500.0);
        residency.pump_pending_decode_worker();
        let mut publication = None;
        for _ in 0..500 {
            if let Some(pub_) = residency.poll_decode() {
                publication = Some(pub_);
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let pub_ = publication.expect("resident layer0 publication");
        assert_eq!(pub_.requested_zoom, 14);
        assert_eq!(pub_.source_zoom, 12);
        assert_eq!(pub_.primary_tile_key, "imagery/12/4312/989");
        assert!(pub_.demand_key.contains("imagery/14/"), "demand identity stays at requested z14");
        assert_eq!(
            residency.published_demand_key(),
            Some("worldcover-demand/imagery/12/4312/989")
        );
        let upload = residency.current_layer0_upload().expect("resident layer0");
        assert_eq!(upload.0.width, 1024);
        assert_eq!(upload.0.height, 1024);
        assert_eq!(residency.published_source_zoom(), Some(12));
        residency.note_interest(46.5, 9.5, 25_000.0);
        assert_eq!(residency.phase(), &WorldcoverResidencyPhase::Fallback);
        assert!(residency.current_layer0_upload().is_none());
    }
}