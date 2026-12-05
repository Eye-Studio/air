//! Off-frame indexed BMNG window admission and frame-boundary GPU publish (spawn ABI).
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;

use crate::gfx::textures::{
    mipmap::MipmapPass, native_bmng_cross_level_blend_active,
    publish_spawn_imagery_atlas, publish_spawn_imagery_atlas_layer, BMNG_TERRAIN_ACTIVE_LAYER,
    SceneTextures,
};
use crate::gfx::uniforms::FrameState;
use crate::world::earth_spawn_imagery::SpawnImageryAtlas;
use crate::world::indexed_bmng_imagery::{
    admit_indexed_bmng_window_atlas, indexed_bmng_pack_root_rel, probe_installed_indexed_bmng_pack,
};
use crate::world::indexed_bmng_imagery_residency::{
    bmng_inactive_physical_layer, pack_bmng_terrain_blend, IndexedBmngImageryAdmissionStart,
    IndexedBmngImageryLiveContext, IndexedBmngImageryResidencyOwner,
};

struct AdmissionJob {
    zoom: u32,
    admission_generation: u64,
    scene_activation: u64,
    window_x0: u32,
    window_y0: u32,
    window_key: String,
    project_root: PathBuf,
    pack_rel: String,
}

struct AdmissionComplete {
    admission_generation: u64,
    scene_activation: u64,
    window_x0: u32,
    window_y0: u32,
    window_key: String,
    result: Result<(SpawnImageryAtlas, crate::world::indexed_bmng_imagery::IndexedBmngZ7WindowBounds), String>,
}

#[derive(Clone, Debug)]
pub struct BmngLevelPublicationWitness {
    pub zoom: u32,
    pub window_key: String,
    pub upload_submit_ms: f64,
    pub cross_blend_weight: Option<f32>,
    pub inactive_layer_mip: bool,
}

pub struct NativeIndexedBmngImageryResidencyHost {
    owner: IndexedBmngImageryResidencyOwner,
    admission_rx: Option<mpsc::Receiver<AdmissionComplete>>,
    admission_transport: Option<IndexedBmngImageryAdmissionStart>,
    terrain_mips: Option<MipmapPass>,
    env_session: bool,
    inflight_window_key: Option<String>,
    data_root: Option<PathBuf>,
    installed_pack_admitted: Option<bool>,
    projected_detail: bool,
    projected_zoom: Option<u32>,
    last_level_publication: Option<BmngLevelPublicationWitness>,
}

fn zoom_from_imagery_window_key(window_key: &str) -> Option<u32> {
    let rest = window_key.strip_prefix("imagery-window/")?;
    rest.split('/').next()?.parse().ok()
}

pub(super) fn indexed_bmng_nadir_footprint(height: f32, fov_deg: f32, render_height: f32) -> f32 {
    height.max(0.0) * (2.0 * (fov_deg.to_radians() * 0.5).tan()) / render_height.max(1.0)
}

fn projected_bmng_zoom(footprint: f32, radius: f32, previous: Option<u32>) -> u32 {
    let posting = std::f32::consts::PI * radius / 512.0;
    let zoom = (posting / footprint.max(f32::MIN_POSITIVE)).log2().ceil().clamp(1.0, 7.0) as u32;
    if let Some(old) = previous {
        if (zoom < old && footprint < posting / (1 << (old - 1)) as f32 * 1.1)
            || (zoom > old && footprint > posting / (1 << old) as f32 * 0.9)
        {
            return old;
        }
    }
    zoom
}

pub(super) fn indexed_bmng_detail_visible(footprint: f32, radius: f32, was_visible: bool) -> bool {
    // Conservative reference: the parent can resolve this footprint at 4096 px across the equator.
    let parent_texel = std::f32::consts::TAU * radius / 4096.0;
    footprint.is_finite() && footprint >= 0.0 && parent_texel.is_finite() && parent_texel > 0.0
        && footprint < parent_texel * if was_visible { 1.0 } else { 0.8 }
}

#[cfg(test)]
#[test]
fn indexed_bmng_projected_detail_uses_hysteresis() {
    let radius = 6_371_000.0;
    let texel = std::f32::consts::TAU * radius / 4096.0;
    assert!(indexed_bmng_detail_visible(100.0, radius, false));
    assert!(!indexed_bmng_detail_visible(texel * 0.9, radius, false));
    assert!(indexed_bmng_detail_visible(texel * 0.9, radius, true));
    assert!(!indexed_bmng_detail_visible(texel, radius, true));
    assert!(!indexed_bmng_detail_visible(f32::NAN, radius, true));
}

fn reset_frame_state_bmng_coarse_parent(frame_state: &mut FrameState) {
    frame_state.terrain_tile = [0.0; 4];
    frame_state.bmng_terrain_blend = [0.0; 4];
    frame_state.bmng_terrain_secondary_bounds = [0.0; 4];
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SatelliteGpuCoarseFallbackCause {
    TerrainMipsUnavailable,
    ActiveLayerUploadFailed,
}

/// Active-layer GPU publish failed after owner staged satellite mode: transition owner + clear shader ABI.
fn apply_satellite_gpu_coarse_fallback(
    owner: &mut IndexedBmngImageryResidencyOwner,
    frame_state: &mut FrameState,
    cause: SatelliteGpuCoarseFallbackCause,
    window_key: Option<&str>,
) {
    match cause {
        SatelliteGpuCoarseFallbackCause::TerrainMipsUnavailable => {
            owner.block_satellite_gpu_publish();
        }
        SatelliteGpuCoarseFallbackCause::ActiveLayerUploadFailed => {
            if let Some(window_key) = window_key {
                owner.fail_satellite_gpu_publish(window_key);
            } else {
                owner.rollback_satellite_gpu_publish();
            }
        }
    }
    reset_frame_state_bmng_coarse_parent(frame_state);
}

fn configured_data_root(value: Option<OsString>) -> Result<Option<PathBuf>, &'static str> {
    let Some(value) = value else { return Ok(None) };
    let path = PathBuf::from(value);
    if !path.is_absolute() {
        return Err("AIR_NATIVE_BMNG_DATA_ROOT must be an absolute asset root");
    }
    Ok(Some(path))
}

#[cfg(test)]
#[test]
fn indexed_bmng_external_root_keeps_the_pinned_pack_layout() {
    assert_eq!(configured_data_root(None).unwrap(), None);
    for relative in ["", "assets", "../tiles-lod"] {
        assert!(configured_data_root(Some(relative.into())).is_err());
    }
    let path = std::env::current_dir().unwrap();
    assert_eq!(configured_data_root(Some(path.clone().into_os_string())).unwrap(), Some(path));
    if let Some(root) = std::env::var_os("AIR_INDEXED_BMNG_QA_FIXTURE") {
        let configured = configured_data_root(Some(root)).unwrap().unwrap();
        let atlas = admit_indexed_bmng_window_atlas(
            &configured, indexed_bmng_pack_root_rel(), 7, 127, 47,
        ).expect("external directory provides a verified BMNG atlas");
        assert_eq!(atlas.window_key, "imagery-window/7/127/47");
    }
}

impl NativeIndexedBmngImageryResidencyHost {
    pub fn new(enabled: bool) -> Self {
        let data_root = configured_data_root(std::env::var_os("AIR_NATIVE_BMNG_DATA_ROOT"))
            .unwrap_or_else(|message| {
                log::warn!("{message}; using the default resource root");
                None
            });
        let mut owner = IndexedBmngImageryResidencyOwner::new(enabled);
        owner.set_cross_level_blend_enabled(native_bmng_cross_level_blend_active());
        Self {
            owner,
            admission_rx: None,
            admission_transport: None,
            terrain_mips: None,
            env_session: enabled,
            inflight_window_key: None,
            data_root,
            installed_pack_admitted: None,
            projected_detail: false,
            projected_zoom: None,
            last_level_publication: None,
        }
    }

    pub fn take_level_publication_witness(&mut self) -> Option<BmngLevelPublicationWitness> {
        self.last_level_publication.take()
    }

    /// Planet/Orbit mount: probe pinned manifest once under the resolved resource root (no JPEG I/O).
    pub fn admit_installed_pack_from_resource_root(&mut self, resource_root: &std::path::Path) -> bool {
        if let Some(admitted) = self.installed_pack_admitted {
            return admitted;
        }
        let admitted = probe_installed_indexed_bmng_pack(resource_root);
        self.installed_pack_admitted = Some(admitted);
        if admitted {
            if !self.env_session {
                self.begin_env_session();
            }
            log::info!(
                "Indexed BMNG pack admitted from installed tiles-lod at {}",
                resource_root.display()
            );
        }
        admitted
    }

    pub fn env_session_active(&self) -> bool {
        self.env_session
    }

    pub fn has_admission_transport(&self) -> bool {
        self.admission_transport.is_some()
    }

    pub fn begin_env_session(&mut self) {
        if self.env_session {
            return;
        }
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.set_cross_level_blend_enabled(native_bmng_cross_level_blend_active());
        self.owner = owner;
        self.env_session = true;
    }

    pub fn set_planet_demand_enabled(&mut self, enabled: bool) {
        if !self.env_session {
            return;
        }
        self.owner.set_planet_demand_enabled(enabled);
    }

    pub fn owner(&self) -> &IndexedBmngImageryResidencyOwner {
        &self.owner
    }

    pub fn bind_planet_scene(&mut self, scene_activation: u64) {
        self.projected_detail = false;
        self.projected_zoom = None;
        if self.owner.enabled() {
            self.owner.bind_scene(scene_activation);
        }
    }

    pub fn observe_projected_camera(&mut self, cam_pos: [f32; 3], body_center: [f32; 3],
        project_root: PathBuf, footprint: f32, radius: f32) {
        self.projected_detail = indexed_bmng_detail_visible(footprint, radius, self.projected_detail);
        if self.projected_detail {
            let zoom = projected_bmng_zoom(footprint, radius, self.projected_zoom);
            self.projected_zoom = Some(zoom);
            self.observe_camera_at_zoom(cam_pos, body_center, project_root, zoom);
        } else {
            self.projected_zoom = None;
            self.owner.suspend_camera_demand(self.admission_transport.is_some());
        }
    }

    fn drop_admission_transport(&mut self) {
        self.admission_rx = None;
        self.admission_transport = None;
        self.inflight_window_key = None;
    }

    /// Pending `None` drops stored mips only; `Some` adopts warmup output and clears a prior block.
    pub fn adopt_warmup_terrain_mips(&mut self, mips: Option<MipmapPass>) {
        match mips {
            Some(mips) => {
                self.terrain_mips = Some(mips);
                self.owner.clear_satellite_gpu_publish_block();
            }
            None => self.terrain_mips = None,
        }
    }

    pub fn block_warmup_terrain_mips_unavailable(&mut self) {
        self.terrain_mips = None;
        if self.owner.enabled() {
            self.owner.block_satellite_gpu_publish();
        }
    }

    pub fn observe_camera(&mut self, cam_pos: [f32; 3], body_center: [f32; 3], project_root: PathBuf) {
        self.observe_camera_at_zoom(cam_pos, body_center, project_root, 7);
    }

    fn observe_camera_at_zoom(&mut self, cam_pos: [f32; 3], body_center: [f32; 3], project_root: PathBuf, zoom: u32) {
        if !self.owner.enabled() {
            return;
        }
        let transport_busy = self.admission_transport.is_some();
        self.owner
            .update_camera_demand_at_zoom(cam_pos, body_center, transport_busy, zoom);
        if transport_busy {
            return;
        }
        let Some(start) = self.owner.try_begin_admission() else {
            return;
        };
        let window_key = self
            .owner
            .target_window_key()
            .unwrap_or("imagery-window/7/0/0")
            .to_string();
        self.spawn_admission(start, window_key, project_root);
    }

    fn spawn_admission(
        &mut self,
        start: IndexedBmngImageryAdmissionStart,
        window_key: String,
        project_root: PathBuf,
    ) {
        let pack_rel = indexed_bmng_pack_root_rel().to_string();
        let (tx, rx) = mpsc::channel();
        let job = AdmissionJob {
            zoom: start.zoom,
            admission_generation: start.admission_generation,
            scene_activation: start.scene_activation,
            window_x0: start.window_x0,
            window_y0: start.window_y0,
            window_key: window_key.clone(),
            project_root: self.data_root.clone().unwrap_or(project_root),
            pack_rel,
        };
        match thread::Builder::new()
            .name("indexed-bmng-imagery-admit".into())
            .spawn(move || {
                let result = admit_indexed_bmng_window_atlas(
                    &job.project_root,
                    &job.pack_rel,
                    job.zoom,
                    job.window_x0,
                    job.window_y0,
                )
                .map(|window| {
                    let atlas = SpawnImageryAtlas {
                        rgba: window.rgba,
                        terrain_tile: window.terrain_tile,
                    };
                    (atlas, window.bounds)
                });
                let _ = tx.send(AdmissionComplete {
                    admission_generation: job.admission_generation,
                    scene_activation: job.scene_activation,
                    window_x0: job.window_x0,
                    window_y0: job.window_y0,
                    window_key: job.window_key,
                    result,
                });
            }) {
            Ok(_) => {
                self.admission_rx = Some(rx);
                self.admission_transport = Some(start);
                self.inflight_window_key = Some(window_key);
            }
            Err(error) => {
                log::info!("Indexed BMNG imagery admission thread unavailable: {error}");
                let _ = self
                    .owner
                    .fail_admission(start.admission_generation, start.scene_activation, &window_key);
            }
        }
    }

    pub fn poll_admission(&mut self) {
        let Some(rx) = &self.admission_rx else {
            return;
        };
        match rx.try_recv() {
            Ok(complete) => {
                let window_key = complete.window_key.clone();
                self.drop_admission_transport();
                match complete.result {
                    Ok((atlas, bounds)) => {
                        if let Err(error) = self.owner.complete_admission(
                            complete.admission_generation,
                            complete.scene_activation,
                            complete.window_x0,
                            complete.window_y0,
                            &window_key,
                            bounds,
                            atlas,
                        ) {
                            log::info!("Indexed BMNG imagery admission discarded: {error}");
                        }
                    }
                    Err(error) => {
                        log::info!("Indexed BMNG imagery admission failed: {error}");
                        let _ = self.owner.fail_admission(
                            complete.admission_generation,
                            complete.scene_activation,
                            &window_key,
                        );
                    }
                }
            }
            Err(mpsc::TryRecvError::Empty) => {}
            Err(mpsc::TryRecvError::Disconnected) => {
                let Some(tag) = self.admission_transport.take() else {
                    self.admission_rx = None;
                    return;
                };
                let window_key = self
                    .inflight_window_key
                    .take()
                    .unwrap_or_else(|| "imagery-window/7/0/0".into());
                self.admission_rx = None;
                log::info!("Indexed BMNG imagery admission transport disconnected");
                let _ = self
                    .owner
                    .fail_admission(tag.admission_generation, tag.scene_activation, &window_key);
            }
        }
    }

    pub fn publish_frame_boundary(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene_textures: &SceneTextures,
        frame_state: &mut FrameState,
        live: IndexedBmngImageryLiveContext,
        footprint: f32,
        body_radius: f32,
    ) -> Result<(), String> {
        if !self.owner.enabled() {
            return Ok(());
        }
        self.owner
            .set_cross_level_blend_enabled(native_bmng_cross_level_blend_active());
        if let Some(blend) = self
            .owner
            .observe_cross_level_blend_weight(footprint, body_radius)
        {
            frame_state.bmng_terrain_blend = blend;
            frame_state.bmng_terrain_secondary_bounds = self.owner.cross_secondary_bounds_uniform();
            frame_state.terrain_tile = self.owner.cross_primary_tile().unwrap_or(frame_state.terrain_tile);
        } else if native_bmng_cross_level_blend_active() {
            frame_state.bmng_terrain_blend = pack_bmng_terrain_blend(
                0.0,
                self.owner.bmng_primary_physical_layer(),
            );
            frame_state.bmng_terrain_secondary_bounds = [0.0; 4];
        } else {
            frame_state.bmng_terrain_blend = [0.0; 4];
            frame_state.bmng_terrain_secondary_bounds = [0.0; 4];
        }
        let Some(publication) = self.owner.publish_frame_boundary(live)? else {
            return Ok(());
        };
        let mut inactive_layer_mip = false;
        if let Some(inactive) = publication.inactive_atlas.as_ref() {
            let Some(mips) = self.terrain_mips.as_ref() else {
                log::info!(
                    "Indexed BMNG inactive atlas decoded but terrain mipmap pass is unavailable"
                );
                return Ok(());
            };
            let inactive_layer =
                bmng_inactive_physical_layer(self.owner.bmng_primary_physical_layer());
            if let Err(error) = publish_spawn_imagery_atlas_layer(
                device,
                queue,
                mips,
                scene_textures.terrain(),
                inactive,
                inactive_layer,
            ) {
                log::info!("Indexed BMNG inactive-layer GPU upload failed: {error}");
                return Ok(());
            }
            inactive_layer_mip = true;
            self.owner.mark_cross_standby_gpu_ready();
            frame_state.terrain_tile = publication.terrain_tile;
            frame_state.bmng_terrain_blend = publication.bmng_terrain_blend;
            frame_state.bmng_terrain_secondary_bounds = publication.bmng_terrain_secondary_bounds;
            let window_key = publication.window_key.clone().unwrap_or_else(|| "unknown".into());
            let zoom = zoom_from_imagery_window_key(&window_key).unwrap_or(0);
            self.last_level_publication = Some(BmngLevelPublicationWitness {
                zoom,
                window_key,
                upload_submit_ms: 0.0,
                cross_blend_weight: Some(0.0),
                inactive_layer_mip: true,
            });
        }
        if publication.promote_cross_level {
            let Some(bounds) = publication.promotion_bounds else {
                log::info!("Indexed BMNG cross-level promotion staged without bounds; retained");
                return Ok(());
            };
            self.owner.commit_cross_level_gpu_promotion(bounds);
            frame_state.terrain_tile = publication.terrain_tile;
            frame_state.bmng_terrain_blend = pack_bmng_terrain_blend(
                0.0,
                self.owner.bmng_primary_physical_layer(),
            );
            frame_state.bmng_terrain_secondary_bounds = [0.0; 4];
            let upload_submit_ms = 0.0;
            let window_key = publication.window_key.clone().unwrap_or_else(|| "unknown".into());
            let zoom = zoom_from_imagery_window_key(&window_key).unwrap_or_else(|| {
                self.projected_zoom.unwrap_or(0)
            });
            self.last_level_publication = Some(BmngLevelPublicationWitness {
                zoom,
                window_key: window_key.clone(),
                upload_submit_ms,
                cross_blend_weight: Some(1.0),
                inactive_layer_mip,
            });
            log::info!(
                "Indexed BMNG cross-level promotion: zoom={zoom} window={window_key} primary-physical={}",
                self.owner.bmng_primary_physical_layer()
            );
            return Ok(());
        }
        match publication.atlas {
            Some(atlas) => {
                let Some(mips) = self.terrain_mips.as_ref() else {
                    log::info!(
                        "Indexed BMNG atlas decoded but terrain mipmap pass is unavailable; coarse parent retained"
                    );
                    apply_satellite_gpu_coarse_fallback(
                        &mut self.owner,
                        frame_state,
                        SatelliteGpuCoarseFallbackCause::TerrainMipsUnavailable,
                        None,
                    );
                    return Ok(());
                };
                let spawn = SpawnImageryAtlas {
                    rgba: atlas,
                    terrain_tile: publication.terrain_tile,
                };
                let upload_started = std::time::Instant::now();
                if let Err(error) = publish_spawn_imagery_atlas_layer(
                    device,
                    queue,
                    mips,
                    scene_textures.terrain(),
                    &spawn.rgba,
                    BMNG_TERRAIN_ACTIVE_LAYER,
                ) {
                    log::info!("Indexed BMNG atlas GPU upload failed: {error}");
                    apply_satellite_gpu_coarse_fallback(
                        &mut self.owner,
                        frame_state,
                        SatelliteGpuCoarseFallbackCause::ActiveLayerUploadFailed,
                        publication.window_key.as_deref(),
                    );
                    return Ok(());
                }
                frame_state.terrain_tile = publication.terrain_tile;
                frame_state.bmng_terrain_blend = publication.bmng_terrain_blend;
                frame_state.bmng_terrain_secondary_bounds = publication.bmng_terrain_secondary_bounds;
                let upload_submit_ms = upload_started.elapsed().as_secs_f64() * 1000.0;
                let window_key = publication.window_key.clone().unwrap_or_else(|| "unknown".into());
                let zoom = zoom_from_imagery_window_key(&window_key).unwrap_or_else(|| {
                    self.projected_zoom.unwrap_or(0)
                });
                self.last_level_publication = Some(BmngLevelPublicationWitness {
                    zoom,
                    window_key: window_key.clone(),
                    upload_submit_ms,
                    cross_blend_weight: self.owner.cross_level_blend_active().then_some(
                        self.owner.cross_level_blend_weight(),
                    ),
                    inactive_layer_mip,
                });
                log::info!(
                    "Indexed BMNG atlas published: zoom={zoom} window={window_key} upload-submit-ms={upload_submit_ms:.3}"
                );
            }
            None if publication.inactive_atlas.is_none() => {
                if frame_state.terrain_tile != [0.0; 4] {
                    log::info!(
                        "Indexed BMNG overview restored: previous-bounds={:?}",
                        frame_state.terrain_tile,
                    );
                }
                frame_state.terrain_tile = publication.terrain_tile;
                frame_state.bmng_terrain_blend = publication.bmng_terrain_blend;
                frame_state.bmng_terrain_secondary_bounds = publication.bmng_terrain_secondary_bounds;
            }
            None => {}
        }
        Ok(())
    }
}

#[cfg(test)]
mod satellite_gpu_coarse_fallback_tests {
    use super::*;
    use crate::world::earth_spawn_imagery::{CpuRgbaAtlas, SpawnImageryAtlas, SPAWN_TERRAIN_TILE};
    use crate::world::indexed_bmng_imagery::imagery_window_at_z7;
    use crate::world::earth_spawn_imagery_residency::PublishedImageryMode;

    fn stale_satellite_frame_state() -> FrameState {
        let mut frame = FrameState::default();
        frame.exposure = 2.25;
        frame.terrain_tile = [9.0, 8.0, 7.0, 6.0];
        frame.bmng_terrain_blend = [0.5, 1.0, 0.0, 3.0];
        frame.bmng_terrain_secondary_bounds = [1.0, 2.0, 3.0, 4.0];
        frame
    }

    fn owner_staged_for_active_layer_upload(scene_activation: u64) -> (IndexedBmngImageryResidencyOwner, String) {
        let mut owner = IndexedBmngImageryResidencyOwner::new(true);
        owner.bind_scene(scene_activation);
        owner.update_camera_demand([0.0, 0.92, 0.39], [0.0; 3], false);
        let start = owner.try_begin_admission().expect("admission");
        let window_key = owner.target_window_key().unwrap().to_string();
        let bounds = imagery_window_at_z7(23.0, 0.0).expect("window bounds").bounds;
        let atlas = SpawnImageryAtlas {
            rgba: CpuRgbaAtlas {
                pixels: vec![1; 16],
                width: 4,
                height: 4,
            },
            terrain_tile: SPAWN_TERRAIN_TILE,
        };
        owner
            .complete_admission(
                start.admission_generation,
                scene_activation,
                start.window_x0,
                start.window_y0,
                &window_key,
                bounds,
                atlas,
            )
            .expect("complete admission");
        owner
            .publish_frame_boundary(IndexedBmngImageryLiveContext { scene_activation })
            .expect("stage publication")
            .expect("pending satellite publication");
        assert_eq!(owner.published_mode(), PublishedImageryMode::SpawnSatellite);
        (owner, window_key)
    }

    fn assert_frame_abi_cleared(frame: &FrameState, exposure: f32) {
        assert_eq!(frame.terrain_tile, [0.0; 4]);
        assert_eq!(frame.bmng_terrain_blend, [0.0; 4]);
        assert_eq!(frame.bmng_terrain_secondary_bounds, [0.0; 4]);
        assert_eq!(frame.exposure, exposure);
    }

    #[test]
    fn satellite_coarse_fallback_after_unavailable_mips_blocks_and_clears_abi() {
        let (mut owner, _window_key) = owner_staged_for_active_layer_upload(11);
        let exposure = 2.25;
        let mut frame = stale_satellite_frame_state();
        apply_satellite_gpu_coarse_fallback(
            &mut owner,
            &mut frame,
            SatelliteGpuCoarseFallbackCause::TerrainMipsUnavailable,
            None,
        );
        assert_eq!(owner.published_mode(), PublishedImageryMode::CoarseParent);
        assert!(owner.try_begin_admission().is_none(), "blocked until warmup mips");
        assert_frame_abi_cleared(&frame, exposure);
    }

    #[test]
    fn satellite_coarse_fallback_after_upload_fail_retains_retry_and_clears_abi() {
        let (mut owner, window_key) = owner_staged_for_active_layer_upload(12);
        let exposure = 2.25;
        let mut frame = stale_satellite_frame_state();
        apply_satellite_gpu_coarse_fallback(
            &mut owner,
            &mut frame,
            SatelliteGpuCoarseFallbackCause::ActiveLayerUploadFailed,
            Some(&window_key),
        );
        assert_eq!(owner.published_mode(), PublishedImageryMode::CoarseParent);
        assert!(
            owner.try_begin_admission().is_some(),
            "one GPU strike still re-admits"
        );
        assert_frame_abi_cleared(&frame, exposure);
    }

    #[test]
    fn satellite_coarse_fallback_upload_fail_without_window_key_rolls_back() {
        let (mut owner, _window_key) = owner_staged_for_active_layer_upload(13);
        let mut frame = stale_satellite_frame_state();
        apply_satellite_gpu_coarse_fallback(
            &mut owner,
            &mut frame,
            SatelliteGpuCoarseFallbackCause::ActiveLayerUploadFailed,
            None,
        );
        assert_eq!(owner.published_mode(), PublishedImageryMode::CoarseParent);
        assert!(owner.try_begin_admission().is_some());
        assert_frame_abi_cleared(&frame, 2.25);
    }
}
