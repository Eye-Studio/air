//! Camera-driven window residency for installed indexed BMNG `tiles-lod` (pure world; no IO/GPU).
use std::collections::BTreeMap;

use super::earth_spawn_imagery::{CpuRgbaAtlas, SpawnImageryAtlas};
use super::earth_spawn_imagery_residency::{
    camera_geodetic_degrees, PublishedImageryMode,
};
use super::indexed_bmng_imagery::{
    contains_point_in_z7_window, indexed_bmng_window_at, IndexedBmngImageryWindowAnchor,
    IndexedBmngZ7WindowBounds,
};
#[cfg(test)]
use super::indexed_bmng_imagery::imagery_window_at_z7;

const MAX_FAILED_WINDOWS: usize = 32;
const MAX_FAILURES_PER_WINDOW: u8 = 2;

/// Primary physical layer id packed into `bmngTerrainBlend.x` (weight occupies [0, 1); id uses +10 steps).
pub const BMNG_PRIMARY_PHYSICAL_SCALE: f32 = 10.0;

pub fn bmng_inactive_physical_layer(primary_physical: u32) -> u32 {
    1 - primary_physical.min(1)
}

pub fn pack_bmng_terrain_blend(weight: f32, primary_physical: u32) -> [f32; 4] {
    let x = weight + (primary_physical.min(1) as f32) * BMNG_PRIMARY_PHYSICAL_SCALE;
    [x, 0.0, 0.0, 0.0]
}

/// Secondary cross-level window ABI: `[latMax, lonMin, lonMax, latMin]` (same as `terrain_tile`).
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

/// Coarse fraction over log-footprint between projected zoom thresholds (`posting / 2^z`),
/// aligned with `projected_bmng_zoom` hysteresis in the residency host.
pub(super) fn reversible_cross_level_weight(
    footprint: f32,
    radius: f32,
    primary_zoom: u32,
    secondary_zoom: u32,
    _previous: f32,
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

#[derive(Clone, Debug, PartialEq)]
pub struct IndexedBmngImageryFramePublication {
    pub terrain_tile: [f32; 4],
    pub atlas: Option<CpuRgbaAtlas>,
    /// Cross-level opt-in: upload+mip this atlas on the inactive physical layer before metadata promotion.
    pub inactive_atlas: Option<CpuRgbaAtlas>,
    pub bmng_terrain_blend: [f32; 4],
    pub bmng_terrain_secondary_bounds: [f32; 4],
    pub promote_cross_level: bool,
    pub promotion_bounds: Option<IndexedBmngZ7WindowBounds>,
    pub mode: PublishedImageryMode,
    pub window_key: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IndexedBmngImageryLiveContext {
    pub scene_activation: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IndexedBmngImageryInflightTag {
    pub admission_generation: u64,
    pub scene_activation: u64,
    pub window_x0: u32,
    pub window_y0: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IndexedBmngImageryAdmissionStart {
    pub zoom: u32,
    pub admission_generation: u64,
    pub scene_activation: u64,
    pub window_x0: u32,
    pub window_y0: u32,
}

#[derive(Debug)]
enum PendingPublication {
    Satellite {
        zoom: u32,
        admission_generation: u64,
        scene_activation: u64,
        window_key: String,
        bounds: IndexedBmngZ7WindowBounds,
        atlas: SpawnImageryAtlas,
    },
    Coarse {
        scene_activation: u64,
    },
}

/// Bounded one-inflight demand owner tagged by scene activation and grid anchor.
#[derive(Debug)]
pub struct IndexedBmngImageryResidencyOwner {
    enabled: bool,
    bound_scene_activation: u64,
    target_anchor: Option<IndexedBmngImageryWindowAnchor>,
    published_bounds: Option<IndexedBmngZ7WindowBounds>,
    published_zoom: Option<u32>,
    published_window_key: Option<String>,
    published_terrain_tile: Option<[f32; 4]>,
    demand_active: bool,
    published_mode: PublishedImageryMode,
    admission_generation: u64,
    inflight: Option<IndexedBmngImageryInflightTag>,
    pending: Option<PendingPublication>,
    failed_windows: BTreeMap<String, u8>,
    satellite_gpu_blocked: bool,
    cross_blend_enabled: bool,
    cross_primary_tile: Option<[f32; 4]>,
    cross_secondary_tile: Option<[f32; 4]>,
    cross_primary_zoom: Option<u32>,
    cross_secondary_zoom: Option<u32>,
    cross_blend_weight: f32,
    cross_admission_generation: u64,
    cross_window_key: Option<String>,
    cross_pending_atlas: Option<CpuRgbaAtlas>,
    cross_promotion_bounds: Option<IndexedBmngZ7WindowBounds>,
    cross_standby_gpu_ready: bool,
    bmng_primary_physical_layer: u32,
}

impl IndexedBmngImageryResidencyOwner {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            bound_scene_activation: 0,
            target_anchor: None,
            published_bounds: None,
            published_zoom: None,
            published_window_key: None,
            published_terrain_tile: None,
            demand_active: false,
            published_mode: PublishedImageryMode::CoarseParent,
            admission_generation: 0,
            inflight: None,
            pending: None,
            failed_windows: BTreeMap::new(),
            satellite_gpu_blocked: false,
            cross_blend_enabled: false,
            cross_primary_tile: None,
            cross_secondary_tile: None,
            cross_primary_zoom: None,
            cross_secondary_zoom: None,
            cross_blend_weight: 0.0,
            cross_admission_generation: 0,
            cross_window_key: None,
            cross_pending_atlas: None,
            cross_promotion_bounds: None,
            cross_standby_gpu_ready: false,
            bmng_primary_physical_layer: 0,
        }
    }

    pub fn bmng_primary_physical_layer(&self) -> u32 {
        self.bmng_primary_physical_layer
    }

    pub fn set_cross_level_blend_enabled(&mut self, enabled: bool) {
        self.cross_blend_enabled = enabled;
        if !enabled {
            self.clear_cross_blend();
        }
    }

    fn clear_cross_blend(&mut self) {
        self.cross_primary_tile = None;
        self.cross_secondary_tile = None;
        self.cross_primary_zoom = None;
        self.cross_secondary_zoom = None;
        self.cross_blend_weight = 0.0;
        self.cross_admission_generation = 0;
        self.cross_window_key = None;
        self.cross_pending_atlas = None;
        self.cross_promotion_bounds = None;
        self.cross_standby_gpu_ready = false;
    }

    fn adjacent_zoom(a: u32, b: u32) -> bool {
        a.abs_diff(b) == 1
    }

    pub fn cross_level_blend_active(&self) -> bool {
        self.cross_blend_enabled
            && self.cross_standby_gpu_ready
            && self.cross_secondary_tile.is_some()
            && self.cross_primary_tile.is_some()
    }

    pub fn mark_cross_standby_gpu_ready(&mut self) {
        if self.cross_secondary_tile.is_some() && self.cross_primary_tile.is_some() {
            self.cross_standby_gpu_ready = true;
        }
    }

    pub fn cross_level_blend_weight(&self) -> f32 {
        self.cross_blend_weight
    }

    pub fn cross_primary_tile(&self) -> Option<[f32; 4]> {
        self.cross_primary_tile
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
        self.cross_blend_weight = reversible_cross_level_weight(
            footprint,
            radius,
            pz,
            sz,
            f32::NAN,
        );
        Some(pack_bmng_terrain_blend(
            self.cross_blend_weight,
            self.bmng_primary_physical_layer,
        ))
    }

    pub fn cross_secondary_bounds_uniform(&self) -> [f32; 4] {
        if self.cross_level_blend_active() {
            self.cross_secondary_tile.unwrap_or([0.0; 4])
        } else {
            [0.0; 4]
        }
    }

    fn finish_cross_level_promotion(&mut self, bounds: IndexedBmngZ7WindowBounds) {
        self.bmng_primary_physical_layer = bmng_inactive_physical_layer(self.bmng_primary_physical_layer);
        if let (Some(tile), Some(zoom), Some(key)) = (
            self.cross_secondary_tile.take(),
            self.cross_secondary_zoom,
            self.cross_window_key.clone(),
        ) {
            self.published_bounds = Some(bounds);
            self.published_zoom = Some(zoom);
            self.published_window_key = Some(key);
            self.published_terrain_tile = Some(tile);
            self.published_mode = PublishedImageryMode::SpawnSatellite;
        }
        self.clear_cross_blend();
    }

    pub fn commit_cross_level_gpu_promotion(&mut self, bounds: IndexedBmngZ7WindowBounds) {
        self.finish_cross_level_promotion(bounds);
    }

    pub fn take_cross_pending_atlas(&mut self) -> Option<CpuRgbaAtlas> {
        self.cross_pending_atlas.take()
    }

    pub fn restore_cross_level_promotion_atlas(&mut self, atlas: CpuRgbaAtlas) {
        if self.cross_secondary_tile.is_some() {
            self.cross_pending_atlas = Some(atlas);
        }
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    pub fn set_planet_demand_enabled(&mut self, enabled: bool) {
        if enabled == self.enabled {
            return;
        }
        self.enabled = enabled;
        if !enabled {
            self.demand_active = false;
            self.pending = None;
        }
    }

    pub fn published_mode(&self) -> PublishedImageryMode {
        self.published_mode
    }

    pub fn target_window_key(&self) -> Option<&str> {
        self.target_anchor.as_ref().map(|a| a.window_key.as_str())
    }

    pub fn has_inflight_admission(&self) -> bool {
        self.inflight.is_some()
    }

    pub fn has_pending_publication(&self) -> bool {
        self.pending.is_some()
    }

    pub fn suspend_camera_demand(&mut self, preserve_inflight: bool) {
        self.demand_active = false;
        self.target_anchor = None;
        self.pending = (self.published_mode == PublishedImageryMode::SpawnSatellite).then_some(
            PendingPublication::Coarse {
                scene_activation: self.bound_scene_activation,
            },
        );
        if !preserve_inflight {
            self.inflight = None;
        }
    }

    pub fn bind_scene(&mut self, scene_activation: u64) {
        self.bound_scene_activation = scene_activation;
        self.pending = None;
        self.demand_active = false;
        self.target_anchor = None;
        self.published_bounds = None;
        self.published_zoom = None;
        self.published_window_key = None;
        self.published_terrain_tile = None;
        self.published_mode = PublishedImageryMode::CoarseParent;
        self.satellite_gpu_blocked = false;
        self.failed_windows.clear();
        self.bmng_primary_physical_layer = 0;
        self.clear_cross_blend();
    }

    fn window_admission_suppressed(&self, window_key: &str) -> bool {
        self.failed_windows
            .get(window_key)
            .copied()
            .unwrap_or(0)
            >= MAX_FAILURES_PER_WINDOW
    }

    fn record_window_failure(&mut self, window_key: &str) {
        let count = self
            .failed_windows
            .get(window_key)
            .copied()
            .unwrap_or(0)
            .saturating_add(1);
        self.failed_windows.insert(window_key.to_string(), count);
        while self.failed_windows.len() > MAX_FAILED_WINDOWS {
            // Keep the new strike even when its key sorts before every retained window.
            if let Some(victim) = self
                .failed_windows
                .keys()
                .find(|key| key.as_str() != window_key)
                .cloned()
            {
                self.failed_windows.remove(&victim);
            } else {
                break;
            }
        }
    }

    /// Refresh camera-snapped demand with published-window hysteresis.
    pub fn update_camera_demand(
        &mut self,
        cam_pos: [f32; 3],
        body_center: [f32; 3],
        preserve_inflight: bool,
    ) {
        self.update_camera_demand_at_zoom(cam_pos, body_center, preserve_inflight, 7);
    }

    pub fn update_camera_demand_at_zoom(
        &mut self,
        cam_pos: [f32; 3],
        body_center: [f32; 3],
        preserve_inflight: bool,
        zoom: u32,
    ) {
        if !self.enabled || self.bound_scene_activation == 0 || self.satellite_gpu_blocked {
            return;
        }
        let Some((lat, lon)) = camera_geodetic_degrees(cam_pos, body_center) else {
            self.suspend_camera_demand(preserve_inflight);
            return;
        };
        let anchor = match indexed_bmng_window_at(lat, lon, zoom) {
            Ok(anchor) => anchor,
            Err(_) => {
                self.target_anchor = None;
                return;
            }
        };
        if matches!(&self.pending, Some(PendingPublication::Satellite { window_key, .. })
            if window_key != &anchor.window_key) {
            self.pending = None;
        }
        self.target_anchor = Some(anchor.clone());
        let in_target = contains_point_in_z7_window(anchor.bounds, lat, lon);
        let in_published_coverage = self
            .published_bounds
            .map(|bounds| contains_point_in_z7_window(bounds, lat, lon))
            .unwrap_or(false);
        let inflight_matches_target = self.inflight.is_some_and(|tag| {
            tag.window_x0 == anchor.x0 && tag.window_y0 == anchor.y0
        });
        if in_target != self.demand_active {
            self.demand_active = in_target;
            if !in_target && !preserve_inflight && !inflight_matches_target {
                self.inflight = None;
            }
        }
        let satellite_pending_ready = matches!(
            &self.pending,
            Some(PendingPublication::Satellite { window_key, .. })
                if window_key == &anchor.window_key
        );
        if in_published_coverage {
            if matches!(&self.pending, Some(PendingPublication::Coarse { .. })) {
                self.pending = None;
            }
        } else if self.published_mode == PublishedImageryMode::SpawnSatellite && !satellite_pending_ready
        {
            self.pending = Some(PendingPublication::Coarse {
                scene_activation: self.bound_scene_activation,
            });
        }
    }

    pub fn try_begin_admission(&mut self) -> Option<IndexedBmngImageryAdmissionStart> {
        if !self.enabled || self.bound_scene_activation == 0 || self.satellite_gpu_blocked {
            return None;
        }
        if !self.demand_active {
            return None;
        }
        if self.inflight.is_some() || self.pending.is_some() {
            return None;
        }
        let target = self.target_anchor.as_ref()?;
        if self.published_window_key.as_deref() == Some(target.window_key.as_str()) {
            return None;
        }
        if self.window_admission_suppressed(&target.window_key) {
            return None;
        }
        let generation = self.admission_generation.saturating_add(1);
        if generation == self.admission_generation {
            return None;
        }
        self.admission_generation = generation;
        self.inflight = Some(IndexedBmngImageryInflightTag {
            admission_generation: generation,
            scene_activation: self.bound_scene_activation,
            window_x0: target.x0,
            window_y0: target.y0,
        });
        Some(IndexedBmngImageryAdmissionStart {
            zoom: target.zoom,
            admission_generation: generation,
            scene_activation: self.bound_scene_activation,
            window_x0: target.x0,
            window_y0: target.y0,
        })
    }

    pub fn observe_camera_demand(
        &mut self,
        cam_pos: [f32; 3],
        body_center: [f32; 3],
    ) -> Option<IndexedBmngImageryAdmissionStart> {
        self.update_camera_demand(cam_pos, body_center, false);
        self.try_begin_admission()
    }

    pub fn complete_admission(
        &mut self,
        admission_generation: u64,
        scene_activation: u64,
        window_x0: u32,
        window_y0: u32,
        window_key: &str,
        bounds: IndexedBmngZ7WindowBounds,
        atlas: SpawnImageryAtlas,
    ) -> Result<(), String> {
        if scene_activation != self.bound_scene_activation {
            if self
                .inflight
                .is_some_and(|tag| tag.admission_generation == admission_generation)
            {
                self.inflight = None;
            }
            return Err("indexed BMNG admission scene activation is stale".into());
        }
        let Some(inflight) = self.inflight else {
            return Err("indexed BMNG admission is not inflight".into());
        };
        if inflight.admission_generation != admission_generation {
            return Err("indexed BMNG admission generation is stale".into());
        }
        if inflight.window_x0 != window_x0 || inflight.window_y0 != window_y0 {
            self.inflight = None;
            return Err("indexed BMNG admission window is stale".into());
        }
        let Some(target) = &self.target_anchor else {
            self.inflight = None;
            return Err("indexed BMNG admission target is unset".into());
        };
        if target.window_key != window_key || target.x0 != window_x0 || target.y0 != window_y0 {
            self.inflight = None;
            return Err("indexed BMNG admission window does not match camera plan".into());
        }
        if !self.demand_active {
            self.inflight = None;
            return Err("indexed BMNG demand ended before admission completed".into());
        }
        self.inflight = None;
        self.pending = Some(PendingPublication::Satellite {
            zoom: target.zoom,
            admission_generation,
            scene_activation,
            window_key: window_key.to_string(),
            bounds,
            atlas,
        });
        Ok(())
    }

    pub fn fail_admission(
        &mut self,
        admission_generation: u64,
        scene_activation: u64,
        window_key: &str,
    ) -> Result<(), String> {
        if scene_activation != self.bound_scene_activation {
            if self
                .inflight
                .is_some_and(|tag| tag.admission_generation == admission_generation)
            {
                self.inflight = None;
            }
            return Err("indexed BMNG admission scene activation is stale".into());
        }
        let Some(inflight) = self.inflight else {
            return Err("indexed BMNG admission generation is stale".into());
        };
        if inflight.admission_generation != admission_generation {
            return Err("indexed BMNG admission generation is stale".into());
        }
        self.inflight = None;
        self.record_window_failure(window_key);
        Ok(())
    }

    pub fn rollback_satellite_gpu_publish(&mut self) {
        if self.published_mode != PublishedImageryMode::SpawnSatellite {
            return;
        }
        self.published_mode = PublishedImageryMode::CoarseParent;
        self.published_bounds = None;
        self.published_zoom = None;
        self.published_window_key = None;
        self.published_terrain_tile = None;
        self.inflight = None;
        self.pending = None;
        self.clear_cross_blend();
    }

    /// GPU atlas upload failed after owner staged satellite mode; coarse parent + strike.
    pub fn fail_satellite_gpu_publish(&mut self, window_key: &str) {
        self.rollback_satellite_gpu_publish();
        self.record_window_failure(window_key);
    }

    pub fn block_satellite_gpu_publish(&mut self) {
        if !self.enabled {
            return;
        }
        self.satellite_gpu_blocked = true;
        self.published_mode = PublishedImageryMode::CoarseParent;
        self.published_bounds = None;
        self.published_zoom = None;
        self.published_window_key = None;
        self.inflight = None;
        self.pending = None;
    }

    /// Warmup delivered a terrain mip pass after a pending clear or coarse block guard.
    pub fn clear_satellite_gpu_publish_block(&mut self) {
        self.satellite_gpu_blocked = false;
    }

    pub fn publish_frame_boundary(
        &mut self,
        live: IndexedBmngImageryLiveContext,
    ) -> Result<Option<IndexedBmngImageryFramePublication>, String> {
        if !self.enabled {
            return Ok(None);
        }
        if self.cross_level_blend_active()
            && self.cross_blend_weight >= 0.999
            && self.cross_pending_atlas.is_some()
        {
            let bounds = self
                .cross_promotion_bounds
                .or(self.published_bounds)
                .ok_or_else(|| "indexed BMNG cross-level promotion bounds are unset".to_string())?;
            let window_key = self.cross_window_key.clone().unwrap_or_default();
            let terrain_tile = self.cross_secondary_tile.unwrap_or([0.0; 4]);
            return Ok(Some(IndexedBmngImageryFramePublication {
                terrain_tile,
                atlas: None,
                inactive_atlas: None,
                bmng_terrain_blend: [0.0; 4],
                bmng_terrain_secondary_bounds: [0.0; 4],
                promote_cross_level: true,
                promotion_bounds: Some(bounds),
                mode: PublishedImageryMode::SpawnSatellite,
                window_key: Some(window_key),
            }));
        }
        let Some(pending) = self.pending.take() else {
            return Ok(None);
        };
        if live.scene_activation == 0 {
            return Err("indexed BMNG publication scene activation must be positive".into());
        }
        match pending {
            PendingPublication::Coarse { scene_activation } => {
                if live.scene_activation != scene_activation {
                    return Err("indexed BMNG publication scene activation mismatch".into());
                }
                self.published_mode = PublishedImageryMode::CoarseParent;
                self.published_bounds = None;
                self.published_zoom = None;
                self.published_window_key = None;
                self.published_terrain_tile = None;
                self.bmng_primary_physical_layer = 0;
                self.clear_cross_blend();
                Ok(Some(IndexedBmngImageryFramePublication {
                    terrain_tile: [0.0; 4],
                    atlas: None,
                    inactive_atlas: None,
                    bmng_terrain_blend: [0.0; 4],
                    bmng_terrain_secondary_bounds: [0.0; 4],
                    promote_cross_level: false,
                    promotion_bounds: None,
                    mode: PublishedImageryMode::CoarseParent,
                    window_key: None,
                }))
            }
            PendingPublication::Satellite {
                zoom,
                admission_generation,
                scene_activation,
                window_key,
                bounds,
                atlas,
            } => {
                if live.scene_activation != scene_activation {
                    return Err("indexed BMNG publication scene activation mismatch".into());
                }
                if !self.demand_active {
                    return Err("indexed BMNG publication demand ended".into());
                }
                let promote_cross_level =
                    self.cross_blend_enabled
                        && self
                            .published_zoom
                            .is_some_and(|published| Self::adjacent_zoom(published, zoom))
                        && self.published_mode == PublishedImageryMode::SpawnSatellite
                        && !self.cross_level_blend_active();
                if promote_cross_level {
                    self.cross_primary_tile = self.published_terrain_tile;
                    self.cross_primary_zoom = self.published_zoom;
                    self.cross_secondary_tile = Some(atlas.terrain_tile);
                    self.cross_secondary_zoom = Some(zoom);
                    self.cross_admission_generation = admission_generation;
                    self.cross_window_key = Some(window_key.clone());
                    self.cross_pending_atlas = Some(atlas.rgba.clone());
                    self.cross_promotion_bounds = Some(bounds);
                    self.cross_standby_gpu_ready = false;
                    let primary_tile = self.cross_primary_tile.unwrap_or(atlas.terrain_tile);
                    return Ok(Some(IndexedBmngImageryFramePublication {
                        terrain_tile: primary_tile,
                        atlas: None,
                        inactive_atlas: Some(atlas.rgba),
                        bmng_terrain_blend: pack_bmng_terrain_blend(
                            0.0,
                            self.bmng_primary_physical_layer,
                        ),
                        bmng_terrain_secondary_bounds: pack_bmng_secondary_bounds(atlas.terrain_tile),
                        promote_cross_level: false,
                        promotion_bounds: None,
                        mode: PublishedImageryMode::SpawnSatellite,
                        window_key: Some(window_key),
                    }));
                }
                self.published_mode = PublishedImageryMode::SpawnSatellite;
                self.published_bounds = Some(bounds);
                self.published_zoom = Some(zoom);
                self.published_window_key = Some(window_key.clone());
                self.published_terrain_tile = Some(atlas.terrain_tile);
                self.bmng_primary_physical_layer = 0;
                Ok(Some(IndexedBmngImageryFramePublication {
                    terrain_tile: atlas.terrain_tile,
                    atlas: Some(atlas.rgba),
                    inactive_atlas: None,
                    bmng_terrain_blend: [0.0; 4],
                    bmng_terrain_secondary_bounds: [0.0; 4],
                    promote_cross_level: false,
                    promotion_bounds: None,
                    mode: PublishedImageryMode::SpawnSatellite,
                    window_key: Some(window_key),
                }))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::earth_spawn_imagery::SPAWN_TERRAIN_TILE;
    use crate::world::earth_spawn_imagery_residency::camera_geodetic_degrees;

    const OVERLAP_LON_DEG: f64 = 0.9;

    fn stub_atlas() -> SpawnImageryAtlas {
        SpawnImageryAtlas {
            rgba: CpuRgbaAtlas {
                pixels: vec![1; 16],
                width: 4,
                height: 4,
            },
            terrain_tile: SPAWN_TERRAIN_TILE,
        }
    }

    fn spawn_bounds() -> IndexedBmngZ7WindowBounds {
        imagery_window_at_z7(23.0, 0.0).unwrap().bounds
    }

    fn nadir_cam_deg(lat: f64, lon: f64) -> [f32; 3] {
        let lat_r = lat.to_radians();
        let lon_r = lon.to_radians();
        let unit = [
            (lon_r.sin() * lat_r.cos()) as f32,
            lat_r.sin() as f32,
            (lon_r.cos() * lat_r.cos()) as f32,
        ];
        [unit[0] * 1.1, unit[1] * 1.1, unit[2] * 1.1]
    }

    fn publish_west_window(owner: &mut IndexedBmngImageryResidencyOwner) -> String {
        let west = imagery_window_at_z7(23.0, 0.0).expect("west anchor");
        owner.update_camera_demand(nadir_cam_deg(23.0, 0.0), [0.0; 3], false);
        let start = owner.try_begin_admission().expect("west admission");
        owner
            .complete_admission(
                start.admission_generation,
                1,
                start.window_x0,
                start.window_y0,
                &west.window_key,
                west.bounds,
                stub_atlas(),
            )
            .unwrap();
        owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext {
                scene_activation: 1,
            })
            .unwrap();
        west.window_key
    }

    #[test]
    fn hysteresis_retains_published_window_until_leave() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        let east_anchor = imagery_window_at_z7(23.0, 2.0).expect("east anchor");
        assert_ne!(east_anchor.window_key, "imagery-window/7/127/47");
        let start = owner
            .observe_camera_demand([0.0, 0.92, 0.39], [0.0; 3])
            .expect("admit west");
        let window_key = owner.target_window_key().unwrap().to_string();
        let bounds = owner
            .target_anchor
            .as_ref()
            .expect("camera plan anchor")
            .bounds;
        owner
            .complete_admission(
                start.admission_generation,
                1,
                start.window_x0,
                start.window_y0,
                &window_key,
                bounds,
                stub_atlas(),
            )
            .unwrap();
        owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext {
                scene_activation: 1,
            })
            .unwrap();
        owner.update_camera_demand([0.0, 0.92, 0.42], [0.0; 3], false);
        assert_eq!(owner.published_mode, PublishedImageryMode::SpawnSatellite);
        assert!(owner.observe_camera_demand([0.0, 0.92, 0.42], [0.0; 3]).is_none());
        owner.update_camera_demand([0.0, 0.5, 0.87], [0.0; 3], false);
        let coarse = owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext {
                scene_activation: 1,
            })
            .unwrap()
            .expect("coarse after leave");
        assert_eq!(coarse.mode, PublishedImageryMode::CoarseParent);
    }

    #[test]
    fn bmng_primary_physical_pack_and_metadata_promotion_swap() {
        let packed = pack_bmng_terrain_blend(0.35, 0);
        assert_eq!(bmng_primary_physical_from_blend(packed), 0);
        assert!((bmng_cross_level_weight_from_blend(packed) - 0.35).abs() < 1.0e-6);
        assert_eq!(&packed[1..], &[0.0; 3]);
        let secondary = pack_bmng_secondary_bounds([10.0, 1.0, 5.0, -5.0]);
        assert_eq!(secondary, [10.0, 1.0, 5.0, -5.0]);
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        assert_eq!(owner.bmng_primary_physical_layer(), 0);
        owner.commit_cross_level_gpu_promotion(spawn_bounds());
        assert_eq!(owner.bmng_primary_physical_layer(), 1);
        let idle = pack_bmng_terrain_blend(0.0, 1);
        assert_eq!(bmng_primary_physical_from_blend(idle), 1);
        assert_eq!(bmng_inactive_physical_layer(1), 0);
    }

    #[test]
    fn reversible_cross_level_weight_endpoints_monotone_and_mirrored() {
        let radius = 6_371_000.0;
        let posting = std::f32::consts::PI * radius / 512.0;
        let foot_z7 = posting / 128.0;
        let foot_z6 = posting / 64.0;
        let no_prev = f32::NAN;

        let w_at_finer = reversible_cross_level_weight(foot_z7, radius, 7, 6, no_prev);
        let w_at_coarser = reversible_cross_level_weight(foot_z6, radius, 7, 6, no_prev);
        assert!((w_at_finer - 0.0).abs() < 1.0e-5, "primary z7: weight 0 at finer endpoint");
        assert!((w_at_coarser - 1.0).abs() < 1.0e-5, "primary z7: weight 1 at coarser endpoint");

        let mut prev = w_at_finer;
        for footprint in [foot_z7 * 1.05, (foot_z7 * foot_z6).sqrt(), foot_z6 * 0.98] {
            let w = reversible_cross_level_weight(footprint, radius, 7, 6, no_prev);
            assert!(
                w > prev,
                "secondary coarser: weight must increase with footprint ({prev} -> {w})"
            );
            prev = w;
        }

        let w_expanded = reversible_cross_level_weight(foot_z6 * 0.9, radius, 7, 6, no_prev);
        let w_contracted = reversible_cross_level_weight(foot_z7 * 1.02, radius, 7, 6, no_prev);
        assert!(w_expanded > w_at_finer);
        assert!(w_contracted < w_expanded);

        let w_mirrored_fine =
            reversible_cross_level_weight(foot_z7, radius, 6, 7, no_prev);
        let w_mirrored_coarse =
            reversible_cross_level_weight(foot_z6, radius, 6, 7, no_prev);
        assert!(
            (w_mirrored_fine - 1.0).abs() < 1.0e-5,
            "secondary finer: weight 1 at fine endpoint"
        );
        assert!(
            (w_mirrored_coarse - 0.0).abs() < 1.0e-5,
            "secondary finer: weight 0 at coarse endpoint"
        );
        assert!(
            (w_mirrored_fine - w_at_finer + w_mirrored_coarse - w_at_coarser).abs() < 1.0e-5,
            "incoming coarser vs finer weights mirror at shared endpoints"
        );
    }

    #[test]
    fn level_replacement_retains_current_until_frame_boundary() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        let live = || IndexedBmngImageryLiveContext { scene_activation: 1 };
        let mut previous = None;
        for zoom in [6, 7, 6] {
            owner.update_camera_demand_at_zoom([0.0, 0.92, 0.39], [0.0; 3], false, zoom);
            let start = owner.try_begin_admission().expect("requested level starts");
            assert_eq!(start.zoom, zoom);
            assert_eq!(owner.published_zoom, previous);
            assert!(owner.publish_frame_boundary(live()).unwrap().is_none());
            let anchor = owner.target_anchor.clone().unwrap();
            owner
                .complete_admission(
                    start.admission_generation,
                    start.scene_activation,
                    start.window_x0,
                    start.window_y0,
                    &anchor.window_key,
                    anchor.bounds,
                    stub_atlas(),
                )
                .unwrap();
            assert_eq!(owner.published_zoom, previous);
            let published = owner.publish_frame_boundary(live()).unwrap().unwrap();
            assert_eq!(published.mode, PublishedImageryMode::SpawnSatellite);
            assert_eq!(owner.published_zoom, Some(zoom));
            previous = Some(zoom);
        }
    }

    #[test]
    fn admission_suppressed_after_two_failures_until_scene_bind() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(3);
        owner.update_camera_demand([0.0, 0.92, 0.39], [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        let key = owner.target_window_key().unwrap().to_string();
        owner.fail_admission(start.admission_generation, 3, &key).unwrap();
        let start2 = owner.try_begin_admission().expect("retry after one failure");
        owner.fail_admission(start2.admission_generation, 3, &key).unwrap();
        assert!(owner.try_begin_admission().is_none());
        owner.bind_scene(4);
        owner.update_camera_demand([0.0, 0.92, 0.39], [0.0; 3], false);
        assert!(owner.try_begin_admission().is_some());
    }

    #[test]
    fn full_failure_cache_keeps_new_window_suppression_local() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(3);
        for i in 0..MAX_FAILED_WINDOWS {
            owner.record_window_failure(&format!("z-failed-{i}"));
        }
        let first = owner.observe_camera_demand([0.0, 0.92, 0.39], [0.0; 3]).unwrap();
        let key = owner.target_window_key().unwrap().to_string();
        owner.fail_admission(first.admission_generation, 3, &key).unwrap();
        let retry = owner.try_begin_admission().unwrap();
        owner.fail_admission(retry.admission_generation, 3, &key).unwrap();
        assert_eq!(owner.failed_windows.len(), MAX_FAILED_WINDOWS);
        assert!(owner.try_begin_admission().is_none());
        assert!(owner.observe_camera_demand([0.0, 0.5, 0.87], [0.0; 3]).is_some());
        assert_ne!(owner.target_window_key(), Some(key.as_str()));
    }

    #[test]
    fn distant_view_drains_admission_and_reopens_on_return() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        let camera = [0.0, 0.92, 0.39];
        let start = owner.observe_camera_demand(camera, [0.0; 3]).unwrap();
        let key = owner.target_window_key().unwrap().to_string();
        owner.suspend_camera_demand(true);
        assert!(owner.has_inflight_admission());
        assert!(owner.complete_admission(start.admission_generation, 1, start.window_x0,
            start.window_y0, &key, spawn_bounds(), stub_atlas()).is_err());
        assert!(owner.try_begin_admission().is_none());
        assert!(owner.observe_camera_demand(camera, [0.0; 3]).is_some());
    }

    #[test]
    fn planet_demand_disabled_discards_completed_admission_without_pending() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(8);
        owner.update_camera_demand([0.0, 0.92, 0.39], [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        owner.set_planet_demand_enabled(false);
        let atlas = stub_atlas();
        let key = "imagery-window/7/127/47";
        assert!(owner
            .complete_admission(
                start.admission_generation,
                8,
                start.window_x0,
                start.window_y0,
                key,
                spawn_bounds(),
                atlas,
            )
            .is_err());
        assert!(!owner.has_inflight_admission());
        assert!(!owner.has_pending_publication());
    }

    #[test]
    fn fail_satellite_gpu_publish_rolls_back_and_suppresses_after_two_strikes() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(6);
        owner.update_camera_demand([0.0, 0.92, 0.39], [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        let key = owner.target_window_key().unwrap().to_string();
        owner
            .complete_admission(
                start.admission_generation,
                6,
                start.window_x0,
                start.window_y0,
                &key,
                spawn_bounds(),
                stub_atlas(),
            )
            .unwrap();
        owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext {
                scene_activation: 6,
            })
            .unwrap();
        assert_eq!(owner.published_mode, PublishedImageryMode::SpawnSatellite);
        owner.fail_satellite_gpu_publish(&key);
        assert_eq!(owner.published_mode, PublishedImageryMode::CoarseParent);
        let start2 = owner.try_begin_admission().expect("one GPU strike still admits");
        owner
            .complete_admission(
                start2.admission_generation,
                6,
                start2.window_x0,
                start2.window_y0,
                &key,
                spawn_bounds(),
                stub_atlas(),
            )
            .unwrap();
        owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext {
                scene_activation: 6,
            })
            .unwrap();
        owner.fail_satellite_gpu_publish(&key);
        assert!(owner.try_begin_admission().is_none());
    }

    #[test]
    fn clear_satellite_gpu_publish_block_reopens_admission() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(9);
        owner.block_satellite_gpu_publish();
        assert!(owner.try_begin_admission().is_none());
        owner.clear_satellite_gpu_publish_block();
        owner.update_camera_demand([0.0, 0.92, 0.39], [0.0; 3], false);
        assert!(owner.try_begin_admission().is_some());
    }

    #[test]
    fn stale_window_completion_discarded() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        owner.update_camera_demand([0.0, 0.92, 0.39], [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        owner.update_camera_demand([0.0, -0.4, 0.87], [0.0; 3], false);
        assert!(owner
            .complete_admission(
                start.admission_generation,
                1,
                start.window_x0,
                start.window_y0,
                "imagery-window/7/127/47",
                spawn_bounds(),
                stub_atlas(),
            )
            .is_err());
    }

    #[test]
    fn same_level_overlap_admits_east_while_west_published() {
        let overlap_lon = OVERLAP_LON_DEG;
        let west = imagery_window_at_z7(23.0, 0.0).unwrap();
        let east = imagery_window_at_z7(23.0, overlap_lon).unwrap();
        assert_ne!(west.window_key, east.window_key);
        assert!(contains_point_in_z7_window(west.bounds, 23.0, overlap_lon));
        assert!(contains_point_in_z7_window(east.bounds, 23.0, overlap_lon));
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        let west_key = publish_west_window(&mut owner);
        assert_eq!(owner.published_window_key.as_deref(), Some(west_key.as_str()));
        owner.update_camera_demand(nadir_cam_deg(23.0, overlap_lon), [0.0; 3], false);
        assert_eq!(
            owner.target_window_key(),
            Some(east.window_key.as_str()),
            "overlap view must plan the east grid anchor"
        );
        assert!(
            owner.try_begin_admission().is_some(),
            "same zoom east handoff must admit on full window key, not zoom alone"
        );
        assert!(
            !matches!(&owner.pending, Some(PendingPublication::Coarse { .. })),
            "overlap must keep published detail, not stage coarse parent"
        );
        assert_eq!(owner.published_mode, PublishedImageryMode::SpawnSatellite);
        let (lat, lon) =
            camera_geodetic_degrees(nadir_cam_deg(23.0, overlap_lon), [0.0; 3]).unwrap();
        assert!(contains_point_in_z7_window(west.bounds, lat, lon));
    }

    #[test]
    fn overlap_ready_east_replaces_west_at_frame_boundary() {
        let overlap_lon = OVERLAP_LON_DEG;
        let east = imagery_window_at_z7(23.0, overlap_lon).unwrap();
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        publish_west_window(&mut owner);
        owner.update_camera_demand(nadir_cam_deg(23.0, overlap_lon), [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        owner
            .complete_admission(
                start.admission_generation,
                1,
                start.window_x0,
                start.window_y0,
                &east.window_key,
                east.bounds,
                stub_atlas(),
            )
            .unwrap();
        assert_eq!(owner.published_mode, PublishedImageryMode::SpawnSatellite);
        assert_ne!(
            owner.published_window_key.as_deref(),
            Some(east.window_key.as_str())
        );
        let published = owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext {
                scene_activation: 1,
            })
            .unwrap()
            .expect("east publication");
        assert_eq!(published.mode, PublishedImageryMode::SpawnSatellite);
        assert_eq!(
            owner.published_window_key.as_deref(),
            Some(east.window_key.as_str())
        );
    }

    #[test]
    fn outside_published_stages_coarse_until_satellite_ready() {
        let east = imagery_window_at_z7(23.0, 1.6).unwrap();
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        publish_west_window(&mut owner);
        owner.update_camera_demand(nadir_cam_deg(23.0, 1.6), [0.0; 3], false);
        assert!(
            matches!(&owner.pending, Some(PendingPublication::Coarse { .. })),
            "teleport outside published coverage must stage coarse parent"
        );
        owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext {
                scene_activation: 1,
            })
            .unwrap();
        assert_eq!(owner.published_mode, PublishedImageryMode::CoarseParent);
        let start = owner.try_begin_admission().expect("east admission after coarse");
        owner
            .complete_admission(
                start.admission_generation,
                1,
                start.window_x0,
                start.window_y0,
                &east.window_key,
                east.bounds,
                stub_atlas(),
            )
            .unwrap();
        assert!(
            !matches!(&owner.pending, Some(PendingPublication::Coarse { .. })),
            "pending satellite for current target suppresses a second coarse stage"
        );
    }

    #[test]
    fn coverage_return_cancels_staged_coarse_before_publication() {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        publish_west_window(&mut owner);
        owner.update_camera_demand(nadir_cam_deg(23.0, 1.6), [0.0; 3], false);
        assert!(matches!(&owner.pending, Some(PendingPublication::Coarse { .. })));
        owner.update_camera_demand(nadir_cam_deg(23.0, 0.0), [0.0; 3], false);
        assert!(
            owner.pending.is_none(),
            "returning inside published coverage before publish must drop staged coarse"
        );
        assert_eq!(owner.published_mode, PublishedImageryMode::SpawnSatellite);
        assert!(owner.try_begin_admission().is_none());
    }
}
