//! Gfx host: seeds overview on GPU, schedules residency decode off the frame path, publishes layer 0.

use std::path::Path;

use crate::scene::ActiveScene;
use crate::world::earth_spawn_imagery::CpuRgbaAtlas;
use crate::world::indexed_bmng_imagery_residency::{
    IndexedBmngImageryPublication, IndexedBmngImageryResidency,
};

use super::initialization::{native_bmng_data_root, native_packaged_imagery_root};
use super::shader_profile::ShaderProfile;
use super::textures::SceneTextures;
use super::uniforms::FrameState;

#[derive(Clone, Debug, PartialEq)]
pub struct TerrainImageryPublication {
    pub terrain_tile: [f32; 4],
    pub window_key: String,
}

pub struct IndexedBmngImageryResidencyHost {
    bmng_data_root: std::path::PathBuf,
    residency: IndexedBmngImageryResidency,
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
        Self {
            bmng_data_root: bmng_data_root.to_path_buf(),
            residency,
            gpu_window_key: None,
            last_terrain_tile,
            requested_zoom: None,
        }
    }

    pub fn residency(&self) -> &IndexedBmngImageryResidency {
        &self.residency
    }

    pub fn bootstrap_textures(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> SceneTextures {
        if let Some((rgba, _)) = self.residency.current_layer0_upload() {
            SceneTextures::with_bmng_overview(device, queue, rgba)
        } else {
            SceneTextures::minimal(device, queue)
        }
    }

    pub fn on_scene_changed(&mut self, scene: &ActiveScene) {
        self.requested_zoom = None;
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
        if !ShaderProfile::native_indexed_bmng_imagery(scene) || !self.residency.pack_installed() {
            return;
        }
        let radius = scene.gravity_body_radius_f64();
        let height = camera.length() - radius;
        let Some(zoom) = crate::world::indexed_bmng_imagery::indexed_bmng_stable_zoom(height, self.requested_zoom) else {
            return;
        };
        let anchor = crate::world::indexed_bmng_imagery::indexed_bmng_view_anchor(camera, forward, radius, zoom);
        let Ok((lat, lon)) = crate::world::indexed_bmng_imagery_residency::body_fixed_geodetic_degrees(anchor) else {
            return;
        };
        self.requested_zoom = Some(zoom);
        self.residency.note_interest(lat, lon, zoom);
        self.residency
            .pump_pending_decode_worker(&self.bmng_data_root);
    }

    pub fn poll_frame(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
    ) -> Option<TerrainImageryPublication> {
        if let Some(pub_) = self.residency.poll_decode() {
            return self.commit_publication(queue, textures, frame, pub_);
        }
        let tile = self.residency.published_terrain_tile();
        if self.last_terrain_tile != tile || (tile.is_none() && self.gpu_window_key.is_some()) {
            if let Some((rgba, tile)) = self.residency.current_layer0_upload() {
                textures.publish_bmng_layer0(queue, rgba);
                frame.terrain_tile = tile;
            } else {
                frame.terrain_tile = [0.0; 4];
            }
            self.last_terrain_tile = tile;
            self.gpu_window_key = None;
        }
        None
    }

    pub fn publish_cpu_atlas(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
        atlas: &CpuRgbaAtlas,
        terrain_tile: [f32; 4],
        window_key: &str,
    ) -> TerrainImageryPublication {
        textures.publish_bmng_layer0(queue, atlas);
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
        self.residency.restore_overview();
        if let Some((rgba, tile)) = self.residency.current_layer0_upload() {
            textures.publish_bmng_layer0(queue, rgba);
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
        if let Some((rgba, tile)) = self.residency.current_layer0_upload() {
            textures.publish_bmng_layer0(queue, rgba);
            frame.terrain_tile = tile;
        } else if let Some(tile) = self.residency.published_terrain_tile() {
            self.residency.restore_overview();
            if let Some((rgba, overview_tile)) = self.residency.current_layer0_upload() {
                textures.publish_bmng_layer0(queue, rgba);
                frame.terrain_tile = overview_tile;
            } else {
                frame.terrain_tile = tile;
            }
        }
        self.last_terrain_tile = self.residency.published_terrain_tile();
    }

    fn commit_publication(
        &mut self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
        publication: IndexedBmngImageryPublication,
    ) -> Option<TerrainImageryPublication> {
        let pub_ = self.publish_cpu_atlas(
            queue,
            textures,
            frame,
            &publication.atlas.rgba,
            publication.terrain_tile,
            &publication.window_key,
        );
        log::info!("BMNG imagery published: {}", pub_.window_key);
        Some(pub_)
    }
}
