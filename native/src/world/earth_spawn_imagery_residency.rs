//! Camera-demand residency for the fixed native NASA spawn window (pure world; no IO/GPU).
use super::earth_spawn_imagery::{CpuRgbaAtlas, SPAWN_TERRAIN_TILE, SpawnImageryAtlas};

/// Shared window bounds from the published `terrain_tile` ABI
/// (`[latMax, lonMin, lonMax, latMin]`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpawnImageryWindowBounds {
    pub lat_min: f64,
    pub lat_max: f64,
    pub lon_min: f64,
    pub lon_max: f64,
}

impl SpawnImageryWindowBounds {
    pub const FIXED: Self = Self {
        lat_max: SPAWN_TERRAIN_TILE[0] as f64,
        lon_min: SPAWN_TERRAIN_TILE[1] as f64,
        lon_max: SPAWN_TERRAIN_TILE[2] as f64,
        lat_min: SPAWN_TERRAIN_TILE[3] as f64,
    };
}

fn lon_center(bounds: SpawnImageryWindowBounds) -> f64 {
    0.5 * (bounds.lon_min + bounds.lon_max)
}

fn unwrap_lon(lon: f64, center: f64) -> f64 {
    let mut x = lon - center;
    x = ((x + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;
    center + x
}

/// Matches `containsPoint` in `engine/world/detail-imagery-plan.mjs`.
pub fn contains_point_in_spawn_window(bounds: SpawnImageryWindowBounds, lat: f64, lon: f64) -> bool {
    if !(lat >= bounds.lat_min && lat <= bounds.lat_max) {
        return false;
    }
    let lon_u = unwrap_lon(lon, lon_center(bounds));
    lon_u >= bounds.lon_min && lon_u <= bounds.lon_max
}

/// Air body-relative unit → geodetic degrees (+Y north, +Z Greenwich).
pub fn spherical_geodetic_degrees_from_unit(unit: [f64; 3]) -> (f64, f64) {
    let [x, y, z] = unit;
    let lat = y.clamp(-1.0, 1.0).asin().to_degrees();
    let lon = x.atan2(z).to_degrees();
    (lat, lon)
}

pub fn camera_geodetic_degrees(
    cam_pos: [f32; 3],
    body_center: [f32; 3],
) -> Option<(f64, f64)> {
    let rel = [
        f64::from(cam_pos[0]) - f64::from(body_center[0]),
        f64::from(cam_pos[1]) - f64::from(body_center[1]),
        f64::from(cam_pos[2]) - f64::from(body_center[2]),
    ];
    let len = (rel[0].powi(2) + rel[1].powi(2) + rel[2].powi(2)).sqrt();
    if !len.is_finite() || len <= 0.0 {
        return None;
    }
    let unit = [rel[0] / len, rel[1] / len, rel[2] / len];
    Some(spherical_geodetic_degrees_from_unit(unit))
}

pub fn spawn_window_demands_satellite(
    cam_pos: [f32; 3],
    body_center: [f32; 3],
) -> bool {
    let Some((lat, lon)) = camera_geodetic_degrees(cam_pos, body_center) else {
        return false;
    };
    contains_point_in_spawn_window(SpawnImageryWindowBounds::FIXED, lat, lon)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PublishedImageryMode {
    CoarseParent,
    SpawnSatellite,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EarthSpawnImageryFramePublication {
    pub terrain_tile: [f32; 4],
    pub atlas: Option<CpuRgbaAtlas>,
    pub mode: PublishedImageryMode,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EarthSpawnImageryLiveContext {
    pub scene_activation: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EarthSpawnImageryAdmissionStart {
    pub admission_generation: u64,
    pub scene_activation: u64,
}

#[derive(Debug)]
enum PendingPublication {
    Satellite {
        admission_generation: u64,
        scene_activation: u64,
        atlas: SpawnImageryAtlas,
    },
    Coarse {
        scene_activation: u64,
    },
}

/// Bounded one-inflight demand owner; hosts own IO and GPU publication.
#[derive(Debug)]
pub struct EarthSpawnImageryResidencyOwner {
    enabled: bool,
    bounds: SpawnImageryWindowBounds,
    bound_scene_activation: u64,
    demand_active: bool,
    published_mode: PublishedImageryMode,
    admission_generation: u64,
    inflight_generation: Option<u64>,
    pending: Option<PendingPublication>,
    /// Missing optional warmup terrain mips or persistent GPU upload guard; no re-admission while set.
    satellite_gpu_blocked: bool,
}

impl EarthSpawnImageryResidencyOwner {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            bounds: SpawnImageryWindowBounds::FIXED,
            bound_scene_activation: 0,
            demand_active: false,
            published_mode: PublishedImageryMode::CoarseParent,
            admission_generation: 0,
            inflight_generation: None,
            pending: None,
            satellite_gpu_blocked: false,
        }
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    /// Gate Planet camera demand and frame publish without clearing inflight admission tags.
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

    pub fn has_inflight_admission(&self) -> bool {
        self.inflight_generation.is_some()
    }

    pub fn has_pending_publication(&self) -> bool {
        self.pending.is_some()
    }

    pub fn bind_scene(&mut self, scene_activation: u64) {
        self.bound_scene_activation = scene_activation;
        self.pending = None;
        self.demand_active = false;
        self.published_mode = PublishedImageryMode::CoarseParent;
        self.satellite_gpu_blocked = false;
    }

    /// Refresh satellite-window demand; optionally retain inflight while transport is busy.
    pub fn update_camera_demand(
        &mut self,
        cam_pos: [f32; 3],
        body_center: [f32; 3],
        preserve_inflight: bool,
    ) {
        if !self.enabled || self.bound_scene_activation == 0 || self.satellite_gpu_blocked {
            return;
        }
        let in_window = spawn_window_demands_satellite(cam_pos, body_center);
        if !in_window && !preserve_inflight {
            self.inflight_generation = None;
        }
        if in_window != self.demand_active {
            self.demand_active = in_window;
            if !in_window {
                if self.published_mode == PublishedImageryMode::SpawnSatellite {
                    self.pending = Some(PendingPublication::Coarse {
                        scene_activation: self.bound_scene_activation,
                    });
                }
            }
        }
    }

    /// Begin off-frame admission when demand permits (at most one inflight).
    pub fn try_begin_admission(&mut self) -> Option<EarthSpawnImageryAdmissionStart> {
        if !self.enabled || self.bound_scene_activation == 0 || self.satellite_gpu_blocked {
            return None;
        }
        if !self.demand_active {
            return None;
        }
        if self.published_mode == PublishedImageryMode::SpawnSatellite {
            return None;
        }
        if self.inflight_generation.is_some() || self.pending.is_some() {
            return None;
        }
        let generation = self.admission_generation.saturating_add(1);
        if generation == self.admission_generation {
            return None;
        }
        self.admission_generation = generation;
        self.inflight_generation = Some(generation);
        Some(EarthSpawnImageryAdmissionStart {
            admission_generation: generation,
            scene_activation: self.bound_scene_activation,
        })
    }

    /// Update camera demand and optionally start admission when the transport slot is free.
    pub fn observe_camera_demand(
        &mut self,
        cam_pos: [f32; 3],
        body_center: [f32; 3],
    ) -> Option<EarthSpawnImageryAdmissionStart> {
        self.update_camera_demand(cam_pos, body_center, false);
        self.try_begin_admission()
    }

    pub fn complete_admission(
        &mut self,
        admission_generation: u64,
        scene_activation: u64,
        atlas: SpawnImageryAtlas,
    ) -> Result<(), String> {
        if scene_activation != self.bound_scene_activation {
            if self.inflight_generation == Some(admission_generation) {
                self.inflight_generation = None;
            }
            return Err("Spawn imagery admission scene activation is stale".into());
        }
        let Some(inflight) = self.inflight_generation else {
            return Err("Spawn imagery admission is not inflight".into());
        };
        if inflight != admission_generation {
            return Err("Spawn imagery admission generation is stale".into());
        }
        if !self.demand_active {
            self.inflight_generation = None;
            return Err("Spawn imagery demand ended before admission completed".into());
        }
        self.inflight_generation = None;
        self.pending = Some(PendingPublication::Satellite {
            admission_generation,
            scene_activation,
            atlas,
        });
        Ok(())
    }

    pub fn fail_admission(
        &mut self,
        admission_generation: u64,
        scene_activation: u64,
    ) -> Result<(), String> {
        if scene_activation != self.bound_scene_activation {
            if self.inflight_generation == Some(admission_generation) {
                self.inflight_generation = None;
            }
            return Err("Spawn imagery admission scene activation is stale".into());
        }
        if self.inflight_generation != Some(admission_generation) {
            return Err("Spawn imagery admission generation is stale".into());
        }
        self.inflight_generation = None;
        Ok(())
    }

    /// Revert a satellite GPU publish failure so demand can re-admit on a later frame.
    pub fn rollback_satellite_gpu_publish(&mut self) {
        if self.published_mode != PublishedImageryMode::SpawnSatellite {
            return;
        }
        self.published_mode = PublishedImageryMode::CoarseParent;
        self.inflight_generation = None;
        self.pending = None;
    }

    /// Satellite atlas cannot be GPU-published this session (missing optional terrain mips, etc.).
    pub fn block_satellite_gpu_publish(&mut self) {
        if !self.enabled {
            return;
        }
        self.satellite_gpu_blocked = true;
        self.published_mode = PublishedImageryMode::CoarseParent;
        self.inflight_generation = None;
        self.pending = None;
    }

    /// Warmup delivered a terrain mip pass after a pending clear or coarse block guard.
    pub fn clear_satellite_gpu_publish_block(&mut self) {
        self.satellite_gpu_blocked = false;
    }

    pub fn publish_frame_boundary(
        &mut self,
        live: EarthSpawnImageryLiveContext,
    ) -> Result<Option<EarthSpawnImageryFramePublication>, String> {
        if !self.enabled {
            return Ok(None);
        }
        let Some(pending) = self.pending.take() else {
            return Ok(None);
        };
        if live.scene_activation == 0 {
            return Err("Spawn imagery publication scene activation must be positive".into());
        }
        match pending {
            PendingPublication::Coarse { scene_activation } => {
                if live.scene_activation != scene_activation {
                    return Err("Spawn imagery publication scene activation mismatch".into());
                }
                self.published_mode = PublishedImageryMode::CoarseParent;
                Ok(Some(EarthSpawnImageryFramePublication {
                    terrain_tile: [0.0; 4],
                    atlas: None,
                    mode: PublishedImageryMode::CoarseParent,
                }))
            }
            PendingPublication::Satellite {
                scene_activation,
                atlas,
                ..
            } => {
                if live.scene_activation != scene_activation {
                    return Err("Spawn imagery publication scene activation mismatch".into());
                }
                if !self.demand_active {
                    return Err("Spawn imagery publication demand ended".into());
                }
                self.published_mode = PublishedImageryMode::SpawnSatellite;
                Ok(Some(EarthSpawnImageryFramePublication {
                    terrain_tile: atlas.terrain_tile,
                    atlas: Some(atlas.rgba),
                    mode: PublishedImageryMode::SpawnSatellite,
                }))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::earth_spawn_imagery::SPAWN_TERRAIN_TILE;

    fn spawn_camera() -> [f32; 3] {
        let latitude = 23.0_f32.to_radians();
        [0.0, latitude.sin(), latitude.cos()]
    }

    #[test]
    fn fixed_window_matches_terrain_tile_abi() {
        let b = SpawnImageryWindowBounds::FIXED;
        assert_eq!(b.lat_max, f64::from(SPAWN_TERRAIN_TILE[0]));
        assert_eq!(b.lon_min, f64::from(SPAWN_TERRAIN_TILE[1]));
        assert_eq!(b.lon_max, f64::from(SPAWN_TERRAIN_TILE[2]));
        assert_eq!(b.lat_min, f64::from(SPAWN_TERRAIN_TILE[3]));
    }

    #[test]
    fn spawn_center_in_window_outside_equator_not() {
        let b = SpawnImageryWindowBounds::FIXED;
        assert!(contains_point_in_spawn_window(b, 23.0, 0.0));
        assert!(!contains_point_in_spawn_window(b, 60.0, 0.0));
    }

    #[test]
    fn camera_demand_matches_geodetic_radial() {
        let r = 23.0_f32.to_radians();
        let inside = [0.0, r.sin(), r.cos()];
        let alt = 120_000.0_f32;
        let scale = (6_371_000.0 + f64::from(alt)) / 6_371_000.0;
        let pos = [
            inside[0] * scale as f32,
            inside[1] * scale as f32,
            inside[2] * scale as f32,
        ];
        assert!(spawn_window_demands_satellite(pos, [0.0; 3]));
        let r60 = 60.0_f32.to_radians();
        let outside = [
            0.0,
            r60.sin() * scale as f32,
            r60.cos() * scale as f32,
        ];
        assert!(!spawn_window_demands_satellite(outside, [0.0; 3]));
    }

    #[test]
    fn residency_admits_once_and_publishes_atomically() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        let start = owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .expect("inside window must start admission");
        assert!(!owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .is_some());
        let atlas = SpawnImageryAtlas {
            rgba: CpuRgbaAtlas {
                pixels: vec![1; 16],
                width: 4,
                height: 4,
            },
            terrain_tile: SPAWN_TERRAIN_TILE,
        };
        owner
            .complete_admission(start.admission_generation, 1, atlas)
            .unwrap();
        let published = owner
            .publish_frame_boundary(EarthSpawnImageryLiveContext {
                scene_activation: 1,
            })
            .unwrap()
            .expect("staged atlas must publish");
        assert_eq!(published.mode, PublishedImageryMode::SpawnSatellite);
        assert_eq!(published.terrain_tile, SPAWN_TERRAIN_TILE);
        assert!(owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .is_none());
    }

    #[test]
    fn stale_scene_activation_discards_completed_admission() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        let start = owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .unwrap();
        owner.bind_scene(2);
        let atlas = SpawnImageryAtlas {
            rgba: CpuRgbaAtlas {
                pixels: vec![2; 16],
                width: 4,
                height: 4,
            },
            terrain_tile: SPAWN_TERRAIN_TILE,
        };
        assert!(owner
            .complete_admission(start.admission_generation, 1, atlas)
            .is_err());
    }

    #[test]
    fn rollback_after_failed_gpu_publish_reopens_demand() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        let start = owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .unwrap();
        let atlas = SpawnImageryAtlas {
            rgba: CpuRgbaAtlas {
                pixels: vec![3; 16],
                width: 4,
                height: 4,
            },
            terrain_tile: SPAWN_TERRAIN_TILE,
        };
        owner
            .complete_admission(start.admission_generation, 1, atlas)
            .unwrap();
        owner
            .publish_frame_boundary(EarthSpawnImageryLiveContext {
                scene_activation: 1,
            })
            .unwrap();
        assert_eq!(owner.published_mode(), PublishedImageryMode::SpawnSatellite);
        owner.rollback_satellite_gpu_publish();
        assert_eq!(owner.published_mode(), PublishedImageryMode::CoarseParent);
        assert!(owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .is_some());
    }

    #[test]
    fn block_after_staged_publication_keeps_coarse_owner() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(5);
        let start = owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .unwrap();
        owner
            .complete_admission(
                start.admission_generation,
                5,
                SpawnImageryAtlas {
                    rgba: CpuRgbaAtlas {
                        pixels: vec![4; 16],
                        width: 4,
                        height: 4,
                    },
                    terrain_tile: SPAWN_TERRAIN_TILE,
                },
            )
            .unwrap();
        let published = owner
            .publish_frame_boundary(EarthSpawnImageryLiveContext {
                scene_activation: 5,
            })
            .unwrap()
            .expect("staged atlas");
        assert_eq!(published.mode, PublishedImageryMode::SpawnSatellite);
        owner.block_satellite_gpu_publish();
        assert_eq!(owner.published_mode(), PublishedImageryMode::CoarseParent);
        assert!(owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .is_none());
    }

    #[test]
    fn blocked_gpu_publish_suppresses_admission_without_terrain_tile_publish() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(9);
        owner.block_satellite_gpu_publish();
        assert_eq!(owner.published_mode(), PublishedImageryMode::CoarseParent);
        assert!(owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .is_none());
        owner.bind_scene(10);
        assert!(owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .is_some());
    }

    #[test]
    fn leaving_window_preserves_inflight_while_transport_busy() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        owner.update_camera_demand(spawn_camera(), [0.0; 3], false);
        let start = owner.try_begin_admission().expect("demand must admit");
        owner.update_camera_demand([0.0, 0.5, 0.87], [0.0; 3], true);
        assert!(!owner.demand_active);
        assert_eq!(owner.inflight_generation, Some(start.admission_generation));
        owner.update_camera_demand([0.0, 0.5, 0.87], [0.0; 3], false);
        assert!(owner.inflight_generation.is_none());
        let next = owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .expect("reentry must admit again");
        assert!(next.admission_generation > start.admission_generation);
        assert!(owner
            .fail_admission(start.admission_generation, start.scene_activation)
            .is_err());
        assert_eq!(owner.inflight_generation, Some(next.admission_generation));
    }

    #[test]
    fn fail_admission_clears_only_tagged_inflight() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(4);
        owner.update_camera_demand(spawn_camera(), [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        assert!(owner
            .fail_admission(start.admission_generation.wrapping_add(1), 4)
            .is_err());
        assert_eq!(owner.inflight_generation, Some(start.admission_generation));
        owner.fail_admission(start.admission_generation, 4).unwrap();
        assert!(owner.inflight_generation.is_none());
        assert!(owner.try_begin_admission().is_some());
    }

    #[test]
    fn stale_admission_failure_does_not_reopen_inflight() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        owner.update_camera_demand(spawn_camera(), [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        owner.bind_scene(2);
        assert_eq!(owner.inflight_generation, Some(start.admission_generation));
        assert!(owner.try_begin_admission().is_none());
        assert!(owner
            .fail_admission(start.admission_generation, 1)
            .is_err());
        assert!(owner.inflight_generation.is_none());
    }

    #[test]
    fn planet_demand_disabled_preserves_inflight_and_discards_pending() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(7);
        owner.update_camera_demand(spawn_camera(), [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        assert!(owner.has_inflight_admission());
        owner.set_planet_demand_enabled(false);
        assert!(!owner.enabled());
        assert_eq!(owner.inflight_generation, Some(start.admission_generation));
        assert!(!owner.has_pending_publication());
        owner.set_planet_demand_enabled(true);
        assert!(owner.enabled());
        assert_eq!(owner.inflight_generation, Some(start.admission_generation));
    }

    #[test]
    fn planet_demand_disabled_discards_completed_admission_without_pending() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(8);
        owner.update_camera_demand(spawn_camera(), [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        owner.set_planet_demand_enabled(false);
        let atlas = SpawnImageryAtlas {
            rgba: CpuRgbaAtlas {
                pixels: vec![9; 16],
                width: 4,
                height: 4,
            },
            terrain_tile: SPAWN_TERRAIN_TILE,
        };
        assert!(owner
            .complete_admission(start.admission_generation, 8, atlas)
            .is_err());
        assert!(!owner.has_inflight_admission());
        assert!(!owner.has_pending_publication());
    }

    #[test]
    fn bind_scene_keeps_inflight_until_stale_admission_discard() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(1);
        owner.update_camera_demand(spawn_camera(), [0.0; 3], false);
        let start = owner.try_begin_admission().unwrap();
        owner.bind_scene(2);
        assert_eq!(owner.inflight_generation, Some(start.admission_generation));
        let atlas = SpawnImageryAtlas {
            rgba: CpuRgbaAtlas {
                pixels: vec![5; 16],
                width: 4,
                height: 4,
            },
            terrain_tile: SPAWN_TERRAIN_TILE,
        };
        assert!(owner
            .complete_admission(start.admission_generation, 1, atlas)
            .is_err());
        assert!(owner.inflight_generation.is_none());
        owner.update_camera_demand(spawn_camera(), [0.0; 3], false);
        assert!(owner.try_begin_admission().is_some());
    }

    #[test]
    fn leaving_window_publishes_coarse_at_boundary() {
        let mut owner = EarthSpawnImageryResidencyOwner::new(true);
        owner.bind_scene(3);
        let start = owner
            .observe_camera_demand(spawn_camera(), [0.0; 3])
            .unwrap();
        owner
            .complete_admission(
                start.admission_generation,
                3,
                SpawnImageryAtlas {
                    rgba: CpuRgbaAtlas {
                        pixels: vec![3; 16],
                        width: 4,
                        height: 4,
                    },
                    terrain_tile: SPAWN_TERRAIN_TILE,
                },
            )
            .unwrap();
        owner
            .publish_frame_boundary(EarthSpawnImageryLiveContext {
                scene_activation: 3,
            })
            .unwrap();
        owner.update_camera_demand([0.0, 0.5, 0.87], [0.0; 3], false);
        let coarse = owner
            .publish_frame_boundary(EarthSpawnImageryLiveContext {
                scene_activation: 3,
            })
            .unwrap()
            .expect("leave window must stage coarse");
        assert_eq!(coarse.mode, PublishedImageryMode::CoarseParent);
        assert_eq!(coarse.terrain_tile, [0.0; 4]);
    }
}
