//! Off-frame admission decode and frame-boundary GPU publish for spawn satellite residency.
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;

use crate::gfx::textures::{
    mipmap::MipmapPass, publish_spawn_imagery_atlas, SceneTextures,
};
use crate::gfx::uniforms::FrameState;
use crate::world::earth_spawn_imagery::SpawnImageryAtlas;
use crate::world::earth_spawn_imagery_residency::{
    EarthSpawnImageryAdmissionStart, EarthSpawnImageryLiveContext,
    EarthSpawnImageryResidencyOwner,
};

struct AdmissionJob {
    admission_generation: u64,
    scene_activation: u64,
    project_root: PathBuf,
}

struct AdmissionComplete {
    admission_generation: u64,
    scene_activation: u64,
    result: Result<SpawnImageryAtlas, String>,
}

pub struct NativeEarthSpawnImageryResidencyHost {
    owner: EarthSpawnImageryResidencyOwner,
    admission_rx: Option<mpsc::Receiver<AdmissionComplete>>,
    terrain_mips: Option<MipmapPass>,
}

impl NativeEarthSpawnImageryResidencyHost {
    pub fn new(enabled: bool) -> Self {
        Self {
            owner: EarthSpawnImageryResidencyOwner::new(enabled),
            admission_rx: None,
            terrain_mips: None,
        }
    }

    pub fn owner(&self) -> &EarthSpawnImageryResidencyOwner {
        &self.owner
    }

    pub fn bind_planet_scene(&mut self, scene_activation: u64) {
        if self.owner.enabled() {
            self.owner.bind_scene(scene_activation);
        }
    }

    /// Takes ownership of the mip pass compiled on the `ray-warmup` worker for reserved spawn terrain.
    pub fn adopt_warmup_terrain_mips(&mut self, mips: Option<MipmapPass>) {
        if let Some(mips) = mips {
            self.terrain_mips = Some(mips);
        } else if self.owner.enabled() {
            self.owner.block_satellite_gpu_publish();
        }
    }

    pub fn observe_camera(&mut self, cam_pos: [f32; 3], body_center: [f32; 3], project_root: PathBuf) {
        if !self.owner.enabled() {
            return;
        }
        let start = self.owner.observe_camera_demand(cam_pos, body_center);
        if self.admission_rx.is_some() {
            return;
        }
        let Some(start) = start else {
            return;
        };
        self.spawn_admission(start, project_root);
    }

    fn spawn_admission(&mut self, start: EarthSpawnImageryAdmissionStart, project_root: PathBuf) {
        let (tx, rx) = mpsc::channel();
        self.admission_rx = Some(rx);
        let job = AdmissionJob {
            admission_generation: start.admission_generation,
            scene_activation: start.scene_activation,
            project_root,
        };
        thread::Builder::new()
            .name("earth-spawn-imagery-admit".into())
            .spawn(move || {
                let result = crate::world::earth_spawn_imagery::try_load(&job.project_root)
                    .ok_or_else(|| "native Earth spawn imagery unavailable".to_string());
                let _ = tx.send(AdmissionComplete {
                    admission_generation: job.admission_generation,
                    scene_activation: job.scene_activation,
                    result,
                });
            })
            .expect("earth-spawn-imagery admission thread");
    }

    pub fn poll_admission(&mut self) {
        let Some(rx) = &self.admission_rx else {
            return;
        };
        let Ok(complete) = rx.try_recv() else {
            return;
        };
        self.admission_rx = None;
        match complete.result {
            Ok(atlas) => {
                if let Err(error) = self.owner.complete_admission(
                    complete.admission_generation,
                    complete.scene_activation,
                    atlas,
                ) {
                    log::info!("Spawn imagery admission discarded: {error}");
                }
            }
            Err(error) => {
                log::info!("Spawn imagery admission failed: {error}");
                let _ = self.owner.fail_admission(
                    complete.admission_generation,
                    complete.scene_activation,
                );
            }
        }
    }

    pub fn publish_frame_boundary(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene_textures: &SceneTextures,
        frame_state: &mut FrameState,
        live: EarthSpawnImageryLiveContext,
    ) -> Result<(), String> {
        if !self.owner.enabled() {
            return Ok(());
        }
        let Some(publication) = self.owner.publish_frame_boundary(live)? else {
            return Ok(());
        };
        match publication.atlas {
            Some(atlas) => {
                let Some(mips) = self.terrain_mips.as_ref() else {
                    log::info!(
                        "Spawn imagery atlas decoded but terrain mipmap pass is unavailable; coarse parent retained"
                    );
                    self.owner.block_satellite_gpu_publish();
                    return Ok(());
                };
                publish_spawn_imagery_atlas(device, queue, mips, scene_textures.terrain(), &atlas)
                    .map_err(|error| {
                        self.owner.rollback_satellite_gpu_publish();
                        error
                    })?;
                frame_state.terrain_tile = publication.terrain_tile;
            }
            None => {
                frame_state.terrain_tile = publication.terrain_tile;
            }
        }
        Ok(())
    }
}