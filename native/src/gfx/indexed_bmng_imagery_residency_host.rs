//! Gfx host: seeds overview on GPU, schedules residency decode off the frame path, publishes layer 0 / cross-LOD standby.

use std::path::Path;

use crate::scene::ActiveScene;
use crate::world::earth_spawn_imagery::CpuRgbaAtlas;
use crate::world::indexed_bmng_imagery_residency::{
    bmng_inactive_physical_layer, pack_bmng_terrain_blend, BmngImageryGpuAction, BmngInterestOptics,
    IndexedBmngImageryPublication, IndexedBmngImageryResidency,
};

use super::initialization::{native_bmng_data_root, native_packaged_imagery_root};
use super::shader_profile::ShaderProfile;
use super::textures::{
    native_bmng_cross_level_blend_active, BmngTerrainAtlasPixels, BMNG_TERRAIN_ACTIVE_LAYER,
    SceneTextures, TERRAIN_IMAGERY_ARRAY_LAYERS,
};

impl BmngTerrainAtlasPixels for CpuRgbaAtlas {
    fn terrain_atlas_width(&self) -> u32 {
        self.width
    }

    fn terrain_atlas_height(&self) -> u32 {
        self.height
    }

    fn terrain_atlas_pixels(&self) -> &[u8] {
        &self.pixels
    }
}

/// Scene/profile-aware binding-5 layer count (two physical layers only for native indexed BMNG + cross-LOD blend).
pub fn bmng_terrain_array_layer_count_for_scene(
    scene: &ActiveScene,
    pack_installed: bool,
) -> u32 {
    if ShaderProfile::native_indexed_bmng_imagery(scene)
        && pack_installed
        && native_bmng_cross_level_blend_active()
    {
        2
    } else {
        TERRAIN_IMAGERY_ARRAY_LAYERS
    }
}
use super::uniforms::FrameState;

#[derive(Clone, Debug, PartialEq)]
pub struct TerrainImageryPublication {
    pub terrain_tile: [f32; 4],
    pub window_key: String,
}

#[derive(Clone, Copy, Debug)]
pub struct BmngCameraOptics {
    pub nadir_footprint_m: f32,
    pub body_radius_m: f32,
    pub camera_height_m: f64,
}

pub fn indexed_bmng_nadir_footprint(height: f32, fov_deg: f32, render_height: f32) -> f32 {
    height.max(0.0) * (2.0 * (fov_deg.to_radians() * 0.5).tan()) / render_height.max(1.0)
}

pub struct IndexedBmngImageryResidencyHost {
    bmng_data_root: std::path::PathBuf,
    residency: IndexedBmngImageryResidency,
    gpu_window_key: Option<String>,
    last_terrain_tile: Option<[f32; 4]>,
}

impl IndexedBmngImageryResidencyHost {
    pub fn new() -> Self {
        let bmng_data_root = native_bmng_data_root();
        let overview_root = native_packaged_imagery_root();
        Self::from_roots(&bmng_data_root, &overview_root)
    }

    pub fn from_roots(bmng_data_root: &Path, overview_root: &Path) -> Self {
        let mut residency = IndexedBmngImageryResidency::new(bmng_data_root, overview_root);
        residency.set_cross_level_blend_enabled(native_bmng_cross_level_blend_active());
        let last_terrain_tile = residency.published_terrain_tile();
        Self {
            bmng_data_root: bmng_data_root.to_path_buf(),
            residency,
            gpu_window_key: None,
            last_terrain_tile,
        }
    }

    pub fn residency(&self) -> &IndexedBmngImageryResidency {
        &self.residency
    }

    pub fn residency_mut(&mut self) -> &mut IndexedBmngImageryResidency {
        &mut self.residency
    }

    pub fn bootstrap_textures(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> SceneTextures {
        self.bootstrap_textures_for_scene(device, queue, None)
    }

    pub fn bootstrap_textures_for_scene(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: Option<&ActiveScene>,
    ) -> SceneTextures {
        let layers = scene
            .map(|s| bmng_terrain_array_layer_count_for_scene(s, self.residency.pack_installed()))
            .unwrap_or(TERRAIN_IMAGERY_ARRAY_LAYERS);
        if let Some((rgba, _)) = self.residency.current_layer0_upload() {
            SceneTextures::with_bmng_overview(device, queue, rgba, layers)
        } else {
            SceneTextures::minimal_with_array_layers(device, queue, layers)
        }
    }

    fn cross_blend_host_active(
        &self,
        scene: &ActiveScene,
        textures: &SceneTextures,
    ) -> bool {
        textures.terrain_texture().depth_or_array_layers() >= 2
            && ShaderProfile::native_indexed_bmng_imagery(scene)
            && self.residency.pack_installed()
            && native_bmng_cross_level_blend_active()
    }

    fn clear_frame_cross_blend_metadata(frame: &mut FrameState) {
        frame.bmng_terrain_blend = [0.0; 4];
        frame.bmng_terrain_secondary_bounds = [0.0; 4];
    }

    fn resident_bmng_physical_layer(&self, textures: &SceneTextures) -> u32 {
        if textures.terrain_texture().depth_or_array_layers() >= 2
            && native_bmng_cross_level_blend_active()
        {
            self.residency.bmng_primary_physical_layer().min(1)
        } else {
            BMNG_TERRAIN_ACTIVE_LAYER
        }
    }

    fn publish_resident_atlas(
        &self,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        rgba: &CpuRgbaAtlas,
    ) {
        let layer = self.resident_bmng_physical_layer(textures);
        if layer == BMNG_TERRAIN_ACTIVE_LAYER {
            textures.publish_bmng_layer0(queue, rgba);
        } else {
            let _ = textures
                .publish_bmng_layer(queue, layer, rgba)
                .expect("resident atlas rebind");
        }
    }

    pub fn on_scene_changed(&mut self, scene: &ActiveScene) {
        self.residency.set_cross_level_blend_enabled(
            ShaderProfile::native_indexed_bmng_imagery(scene)
                && native_bmng_cross_level_blend_active()
                && self.residency.pack_installed(),
        );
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

    pub fn note_camera_nadir(
        &mut self,
        scene: &ActiveScene,
        body_relative_nadir: crate::math::Vec3,
        optics: Option<BmngCameraOptics>,
    ) {
        if !ShaderProfile::native_indexed_bmng_imagery(scene) || !self.residency.pack_installed() {
            return;
        }
        let Ok((lat, lon)) =
            crate::world::indexed_bmng_imagery_residency::body_fixed_geodetic_degrees(body_relative_nadir)
        else {
            return;
        };
        let interest_optics = optics.map(|o| BmngInterestOptics {
            cross_blend_enabled: ShaderProfile::native_indexed_bmng_imagery(scene)
                && self.residency.pack_installed()
                && native_bmng_cross_level_blend_active(),
            nadir_footprint_m: o.nadir_footprint_m,
            body_radius_m: o.body_radius_m,
            camera_height_m: o.camera_height_m,
        });
        self.residency
            .note_interest_with_optics(lat, lon, interest_optics);
        self.residency
            .pump_pending_decode_worker(&self.bmng_data_root);
    }

    pub fn poll_frame(
        &mut self,
        scene: &ActiveScene,
        queue: &wgpu::Queue,
        textures: &SceneTextures,
        frame: &mut FrameState,
        optics: Option<BmngCameraOptics>,
    ) -> Option<TerrainImageryPublication> {
        let cross_host = self.cross_blend_host_active(scene, textures);
        self.residency.set_cross_level_blend_enabled(cross_host);
        if !cross_host {
            Self::clear_frame_cross_blend_metadata(frame);
        }
        if let Some(o) = optics {
            if cross_host
                && self
                    .residency
                    .cancel_cross_blend_if_needed(o.nadir_footprint_m, o.body_radius_m)
            {
                frame.bmng_terrain_blend =
                    pack_bmng_terrain_blend(0.0, self.residency.bmng_primary_physical_layer());
                frame.bmng_terrain_secondary_bounds = [0.0; 4];
            } else if cross_host {
                if let Some(blend) = self.residency.observe_cross_level_blend_weight(
                    o.nadir_footprint_m,
                    o.body_radius_m,
                ) {
                    frame.bmng_terrain_blend = blend;
                    frame.bmng_terrain_secondary_bounds =
                        self.residency.cross_secondary_bounds_uniform();
                    if let Some(primary) = self.residency.cross_primary_tile() {
                        frame.terrain_tile = primary;
                    }
                } else {
                    frame.bmng_terrain_blend =
                        pack_bmng_terrain_blend(0.0, self.residency.bmng_primary_physical_layer());
                    frame.bmng_terrain_secondary_bounds = [0.0; 4];
                }
            }
            if let Some(promote) = self.residency.take_cross_promote_publication() {
                return self.commit_publication(queue, textures, frame, promote);
            }
        }

        if let Some(pub_) = self.residency.poll_decode() {
            return self.commit_publication(queue, textures, frame, pub_);
        }
        if let Some(tile) = self.residency.published_terrain_tile() {
            if self.last_terrain_tile != Some(tile) {
                self.last_terrain_tile = Some(tile);
                frame.terrain_tile = tile;
            }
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
        if textures.terrain_texture().depth_or_array_layers() >= 2
            && native_bmng_cross_level_blend_active()
        {
            frame.bmng_terrain_blend =
                pack_bmng_terrain_blend(0.0, self.residency.bmng_primary_physical_layer());
        } else {
            frame.bmng_terrain_blend = [0.0; 4];
        }
        frame.bmng_terrain_secondary_bounds = [0.0; 4];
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
        self.residency.restore_overview();
        if let Some((rgba, tile)) = self.residency.current_layer0_upload() {
            textures.publish_bmng_layer0(queue, rgba);
            frame.terrain_tile = tile;
        } else {
            frame.terrain_tile = [0.0; 4];
        }
        frame.bmng_terrain_blend = [0.0; 4];
        frame.bmng_terrain_secondary_bounds = [0.0; 4];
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
            self.publish_resident_atlas(queue, textures, rgba);
            frame.terrain_tile = tile;
        } else if let Some(tile) = self.residency.published_terrain_tile() {
            self.residency.restore_overview();
            if let Some((rgba, overview_tile)) = self.residency.current_layer0_upload() {
                self.publish_resident_atlas(queue, textures, rgba);
                frame.terrain_tile = overview_tile;
            } else {
                frame.terrain_tile = tile;
            }
        }
        if textures.terrain_texture().depth_or_array_layers() >= 2
            && native_bmng_cross_level_blend_active()
        {
            self.residency
                .invalidate_cross_standby_after_texture_rebind();
            frame.bmng_terrain_blend =
                pack_bmng_terrain_blend(0.0, self.residency.bmng_primary_physical_layer());
            frame.bmng_terrain_secondary_bounds = [0.0; 4];
        } else {
            self.residency.set_cross_level_blend_enabled(false);
            Self::clear_frame_cross_blend_metadata(frame);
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
        let physical_primary = self.residency.bmng_primary_physical_layer();
        let terrain_layers = textures.terrain_texture().depth_or_array_layers();
        match publication.action {
            BmngImageryGpuAction::PublishCrossInactive => {
                if terrain_layers < 2 {
                    self.residency.set_cross_level_blend_enabled(false);
                    Self::clear_frame_cross_blend_metadata(frame);
                    return None;
                }
                let inactive_layer = bmng_inactive_physical_layer(physical_primary);
                if textures
                    .publish_bmng_layer(queue, inactive_layer, &publication.atlas.rgba)
                    .is_err()
                {
                    return None;
                }
                self.residency.mark_cross_standby_ready();
                frame.terrain_tile = publication.terrain_tile;
                frame.bmng_terrain_blend = publication.bmng_terrain_blend;
                frame.bmng_terrain_secondary_bounds = publication.bmng_terrain_secondary_bounds;
                self.gpu_window_key = Some(publication.window_key.clone());
                self.last_terrain_tile = Some(publication.terrain_tile);
            }
            BmngImageryGpuAction::PromoteCrossLevel => {
                frame.terrain_tile = publication.terrain_tile;
                frame.bmng_terrain_blend = publication.bmng_terrain_blend;
                frame.bmng_terrain_secondary_bounds = publication.bmng_terrain_secondary_bounds;
                self.gpu_window_key = Some(publication.window_key.clone());
                self.last_terrain_tile = Some(publication.terrain_tile);
            }
            BmngImageryGpuAction::ReplacePrimaryLayer0 => {
                let primary_layer = if terrain_layers >= 2 && native_bmng_cross_level_blend_active() {
                    physical_primary.min(1)
                } else {
                    BMNG_TERRAIN_ACTIVE_LAYER
                };
                if textures
                    .publish_bmng_layer(queue, primary_layer, &publication.atlas.rgba)
                    .is_err()
                {
                    return None;
                }
                frame.terrain_tile = publication.terrain_tile;
                frame.bmng_terrain_blend = publication.bmng_terrain_blend;
                frame.bmng_terrain_secondary_bounds = publication.bmng_terrain_secondary_bounds;
                self.gpu_window_key = Some(publication.window_key.clone());
                self.last_terrain_tile = Some(publication.terrain_tile);
            }
        }
        Some(TerrainImageryPublication {
            terrain_tile: publication.terrain_tile,
            window_key: publication.window_key,
        })
    }
}