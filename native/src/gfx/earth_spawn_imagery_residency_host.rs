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
    admission_transport: Option<EarthSpawnImageryAdmissionStart>,
    terrain_mips: Option<MipmapPass>,
    /// Env opt-in session: retain one host (and inflight transport) across Planet↔other hops.
    env_session: bool,
}

impl NativeEarthSpawnImageryResidencyHost {
    pub fn new(enabled: bool) -> Self {
        Self {
            owner: EarthSpawnImageryResidencyOwner::new(enabled),
            admission_rx: None,
            admission_transport: None,
            terrain_mips: None,
            env_session: enabled,
        }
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
        self.owner = EarthSpawnImageryResidencyOwner::new(true);
        self.env_session = true;
    }

    pub fn set_planet_demand_enabled(&mut self, enabled: bool) {
        if !self.env_session {
            return;
        }
        self.owner.set_planet_demand_enabled(enabled);
    }

    pub fn owner(&self) -> &EarthSpawnImageryResidencyOwner {
        &self.owner
    }

    pub fn bind_planet_scene(&mut self, scene_activation: u64) {
        if self.owner.enabled() {
            self.owner.bind_scene(scene_activation);
        }
    }

    fn drop_admission_transport(&mut self) {
        self.admission_rx = None;
        self.admission_transport = None;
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
        if !self.owner.enabled() {
            return;
        }
        let transport_busy = self.admission_transport.is_some();
        self.owner
            .update_camera_demand(cam_pos, body_center, transport_busy);
        if transport_busy {
            return;
        }
        let Some(start) = self.owner.try_begin_admission() else {
            return;
        };
        self.spawn_admission(start, project_root);
    }

    fn spawn_admission(&mut self, start: EarthSpawnImageryAdmissionStart, project_root: PathBuf) {
        let (tx, rx) = mpsc::channel();
        let job = AdmissionJob {
            admission_generation: start.admission_generation,
            scene_activation: start.scene_activation,
            project_root,
        };
        match thread::Builder::new()
            .name("earth-spawn-imagery-admit".into())
            .spawn(move || {
                let result = crate::world::earth_spawn_imagery::try_load(&job.project_root)
                    .ok_or_else(|| "native Earth spawn imagery unavailable".to_string());
                let _ = tx.send(AdmissionComplete {
                    admission_generation: job.admission_generation,
                    scene_activation: job.scene_activation,
                    result,
                });
            }) {
            Ok(_) => {
                self.admission_rx = Some(rx);
                self.admission_transport = Some(start);
            }
            Err(error) => {
                log::info!("Spawn imagery admission thread unavailable: {error}");
                let _ = self.owner.fail_admission(
                    start.admission_generation,
                    start.scene_activation,
                );
            }
        }
    }

    pub fn poll_admission(&mut self) {
        let Some(rx) = &self.admission_rx else {
            return;
        };
        match rx.try_recv() {
            Ok(complete) => {
                self.drop_admission_transport();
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
            Err(mpsc::TryRecvError::Empty) => {}
            Err(mpsc::TryRecvError::Disconnected) => {
                let Some(tag) = self.admission_transport.take() else {
                    self.admission_rx = None;
                    return;
                };
                self.admission_rx = None;
                log::info!("Spawn imagery admission transport disconnected");
                let _ = self
                    .owner
                    .fail_admission(tag.admission_generation, tag.scene_activation);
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