//! Gfx host: seeds overview on GPU, schedules residency decode off the frame path, publishes layer 0.
//! When a WorldCover annual-v3 pack root resolves (explicit env or packaged mount), near-camera
//! detail may replace layer 0 after async admission; BMNG/overview stays bound while WorldCover
//! loads or on miss/exit.

use std::path::Path;

use crate::scene::ActiveScene;
use crate::world::earth_spawn_imagery::{CpuRgbaAtlas, TerrainImageryGpuChain};
use crate::world::indexed_bmng_imagery_residency::{
    IndexedBmngImageryPublication, IndexedBmngImageryResidency,
};

use super::initialization::{native_bmng_data_root, native_packaged_imagery_root};
use super::shader_profile::ShaderProfile;
use super::textures::SceneTextures;
use super::uniforms::FrameState;
use super::worldcover_imagery_residency::{
    WorldcoverImageryPublication, WorldcoverImageryResidency,
};
use crate::world::worldcover_imagery::PACKAGED_ANNUAL_V3_REL;

#[derive(Clone, Debug, PartialEq)]
pub struct TerrainImageryPublication {
    pub terrain_tile: [f32; 4],
    pub window_key: String,
}

pub struct IndexedBmngImageryResidencyHost {
    bmng_data_root: std::path::PathBuf,
    residency: IndexedBmngImageryResidency,
    worldcover: Option<WorldcoverImageryResidency>,
    gpu_window_key: Option<String>,
    last_terrain_tile: Option<[f32; 4]>,
    requested_zoom: Option<u32>,
}

impl IndexedBmngImageryResidencyHost {
    pub fn new() -> Self {
        let bmng_data_root = native_bmng_data_root();
        let overview_root = native_packaged_imagery_root();
        Self::from_roots(&bmng_data_root, &overview_root)
    }

    pub fn from_roots(bmng_data_root: &Path, overview_root: &Path) -> Self {
        let residency = IndexedBmngImageryResidency::new(bmng_data_root, overview_root);
        let last_terrain_tile = residency.published_terrain_tile();
        let worldcover = WorldcoverImageryResidency::try_new();
        if worldcover.is_some() {
            if std::env::var_os("AIR_NATIVE_WORLDCOVER_DATA_ROOT").is_some() {
                log::info!(
                    "WorldCover near-camera residency enabled (AIR_NATIVE_WORLDCOVER_DATA_ROOT)"
                );
            } else {
                log::info!(
                    "WorldCover near-camera residency enabled (packaged {PACKAGED_ANNUAL_V3_REL})"
                );
            }
        }
        Self {
            bmng_data_root: bmng_data_root.to_path_buf(),
            residency,
            worldcover,
            gpu_window_key: None,
            last_terrain_tile,
            requested_zoom: None,
        }
    }

    pub fn residency(&self) -> &IndexedBmngImageryResidency {
        &self.residency
    }

    pub fn worldcover_residency(&self) -> Option<&WorldcoverImageryResidency> {
        self.worldcover.as_ref()
    }

    fn active_layer0_upload(
        &self,
    ) -> Option<(&CpuRgbaAtlas, [f32; 4])> {
        if let Some(wc) = &self.worldcover {
            if let Some(upload) = wc.current_layer0_upload() {
                return Some(upload);
            }
        }
        self.residency.current_layer0_upload()
    }

    fn active_gpu_chain(&self) -> Option<&TerrainImageryGpuChain> {
        if let Some(wc) = &self.worldcover {
            if let Some(chain) = wc.current_gpu_upload() {
                return Some(chain);
            }
        }
        self.residency.current_gpu_upload()
    }

    fn worldcover_resident_layer0(&self) -> bool {
        self.worldcover
            .as_ref()
            .is_some_and(|wc| wc.current_layer0_upload().is_some())
    }

    pub fn bootstrap_textures(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> SceneTextures {
        if let Some(chain) = self.active_gpu_chain().or_else(|| self.residency.overview_gpu_mips())
        {
            SceneTextures::with_bmng_overview(device, queue, chain)
        } else {
            SceneTextures::minimal(device, queue)
        }
    }

    pub fn on_scene_changed(&mut self, scene: &ActiveScene) {
        self.requested_zoom = None;
        if let Some(wc) = &mut self.worldcover {
            wc.reset_session();
        }
        if !ShaderProfile::native_indexed_bmng_imagery(scene) {
            self.residency.restore_overview();
            self.gpu_window_key = None;
            self.last_terrain_tile = self.residency.published_terrain_tile();
            return;
        }
        self.residency.reset_session();
        self.gpu_window_key = None;
        self.last_terrain_tile = self.residency.published_terrain_tile();
    }

    pub fn note_camera_view(&mut self, scene: &ActiveScene, camera: crate::math::Vec3, forward: crate::math::Vec3) {
        if !ShaderProfile::native_indexed_bmng_imagery(scene) {
            return;
        }
        let radius = scene.gravity_body_radius_f64();
        let height = camera.length() - radius;
        let zoom_for_anchor = self
            .requested_zoom
            .or_else(|| crate::world::indexed_bmng_imagery::indexed_bmng_stable_zoom(height, None))
            .unwrap_or(7);
        let anchor = crate::world::indexed_bmng_imagery::indexed_bmng_view_anchor(
            camera,
            forward,
            radius,
            zoom_for_anchor,
        );
        let Ok((lat, lon)) =
            crate::world::indexed_bmng_imagery_residency::body_fixed_geodetic_degrees(anchor)
        else {
            return;
        };

        if self.residency.pack_installed() {
            if let Some(zoom) =
                crate::world::indexed_bmng_imagery::indexed_bmng_stable_zoom(height, self.requested_zoom)
            {
                self.requested_zoom = Some(zoom);
                self.residency.note_interest(lat, lon, zoom);
                self.residency
                    .pump_pending_decode_worker(&self.bmng_data_root);
            }
        }

        if let Some(wc) = &mut self.worldcover {
            wc.note_interest(lat, lon, height);
            wc.pump_pending_decode_worker();
        }
    }

    pub fn poll_frame(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
    ) -> Option<TerrainImageryPublication> {
        if let Some(wc) = &mut self.worldcover {
            if let Some(pub_) = wc.poll_decode() {
                return self.commit_worldcover_publication(queue, textures, frame, pub_);
            }
        }
        if let Some(pub_) = self.residency.poll_decode() {
            if self.worldcover_resident_layer0() {
                return None;
            }
            return self.commit_bmng_publication(queue, textures, frame, pub_);
        }
        self.sync_layer0_if_tile_changed(queue, textures, frame);
        None
    }

    pub fn publish_terrain_imagery(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
        chain: &TerrainImageryGpuChain,
        terrain_tile: [f32; 4],
        window_key: &str,
    ) -> TerrainImageryPublication {
        textures.publish_terrain_imagery_chain(queue, chain);
        frame.terrain_tile = terrain_tile;
        self.gpu_window_key = Some(window_key.to_string());
        self.last_terrain_tile = Some(terrain_tile);
        TerrainImageryPublication {
            terrain_tile,
            window_key: window_key.to_string(),
        }
    }

    pub fn restore_overview_gpu(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
    ) {
        self.requested_zoom = None;
        if let Some(wc) = &mut self.worldcover {
            wc.exit_to_bmng_fallback();
        }
        self.residency.restore_overview();
        if let Some(chain) = self.residency.current_gpu_upload() {
            let tile = self
                .residency
                .current_layer0_upload()
                .map(|(_, tile)| tile)
                .unwrap_or([0.0; 4]);
            textures.publish_terrain_imagery_chain(queue, chain);
            frame.terrain_tile = tile;
        } else {
            frame.terrain_tile = [0.0; 4];
        }
        self.gpu_window_key = None;
        self.last_terrain_tile = self.residency.published_terrain_tile();
    }

    pub fn rebind_after_texture_swap(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
    ) {
        if let Some(wc) = &self.worldcover {
            if let (Some(chain), Some((_, tile))) = (
                wc.current_gpu_upload(),
                wc.current_layer0_upload(),
            ) {
                textures.publish_terrain_imagery_chain(queue, chain);
                frame.terrain_tile = tile;
                self.last_terrain_tile = Some(tile);
                return;
            }
        }
        if let (Some(chain), Some((_, tile))) = (
            self.residency.current_gpu_upload(),
            self.residency.current_layer0_upload(),
        ) {
            textures.publish_terrain_imagery_chain(queue, chain);
            frame.terrain_tile = tile;
        } else if let Some(tile) = self.residency.published_terrain_tile() {
            self.residency.restore_overview();
            if let Some(chain) = self.residency.current_gpu_upload() {
                let overview_tile = self
                    .residency
                    .current_layer0_upload()
                    .map(|(_, t)| t)
                    .unwrap_or(tile);
                textures.publish_terrain_imagery_chain(queue, chain);
                frame.terrain_tile = overview_tile;
            } else {
                frame.terrain_tile = tile;
            }
        }
        self.last_terrain_tile = self.residency.published_terrain_tile();
    }

    fn sync_layer0_if_tile_changed(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
    ) {
        let tile = self
            .active_layer0_upload()
            .map(|(_, tile)| tile)
            .or_else(|| self.residency.published_terrain_tile());
        if self.last_terrain_tile != tile || (tile.is_none() && self.gpu_window_key.is_some()) {
            if let (Some(chain), Some((_, tile))) = (
                self.active_gpu_chain(),
                self.active_layer0_upload(),
            ) {
                textures.publish_terrain_imagery_chain(queue, chain);
                frame.terrain_tile = tile;
            } else if let (Some(chain), Some((_, tile))) = (
                self.residency.current_gpu_upload(),
                self.residency.current_layer0_upload(),
            ) {
                textures.publish_terrain_imagery_chain(queue, chain);
                frame.terrain_tile = tile;
            } else {
                frame.terrain_tile = [0.0; 4];
            }
            self.last_terrain_tile = tile;
            self.gpu_window_key = None;
        }
    }

    fn commit_bmng_publication(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
        publication: IndexedBmngImageryPublication,
    ) -> Option<TerrainImageryPublication> {
        let pub_ = self.publish_terrain_imagery(
            queue,
            textures,
            frame,
            &publication.atlas.gpu_mips,
            publication.terrain_tile,
            &publication.window_key,
        );
        log::info!("BMNG imagery published: {}", pub_.window_key);
        Some(pub_)
    }

    fn commit_worldcover_publication(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
        publication: WorldcoverImageryPublication,
    ) -> Option<TerrainImageryPublication> {
        let window_key = publication.demand_key.clone();
        let tile_key = publication.primary_tile_key.clone();
        let source_zoom = publication.source_zoom;
        let requested_zoom = publication.requested_zoom;
        let pub_ = self.publish_terrain_imagery(
            queue,
            textures,
            frame,
            &publication.atlas.gpu_mips,
            publication.terrain_tile,
            &window_key,
        );
        log::info!(
            "WorldCover imagery published: tile_key={tile_key} demand={} requested_z{requested_zoom} source_z{source_zoom}",
            pub_.window_key
        );
        Some(pub_)
    }
}