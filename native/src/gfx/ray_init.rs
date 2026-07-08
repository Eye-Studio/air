use std::sync::mpsc;
use std::thread;
use std::time::Instant;

use crate::gfx::pipelines::create_ray_render_pipeline;
use crate::gfx::textures::{project_root, DecodedSceneTextures, SceneTextures};

pub struct RayWarmupResult {
    pub scene_textures: SceneTextures,
    pub ray_pipeline: wgpu::RenderPipeline,
}

pub enum RayWarmupState {
    Idle,
    Running {
        started: Instant,
        receiver: mpsc::Receiver<Result<RayWarmupResult, String>>,
    },
    Done,
    Failed(String),
}

impl RayWarmupState {
    pub fn is_running(&self) -> bool {
        matches!(self, Self::Running { .. })
    }

    pub fn started_at(&self) -> Option<Instant> {
        match self {
            Self::Running { started, .. } => Some(*started),
            _ => None,
        }
    }

    pub fn failed_message(&self) -> Option<&str> {
        match self {
            Self::Failed(msg) => Some(msg.as_str()),
            _ => None,
        }
    }
}

pub fn spawn_ray_warmup(
    device: wgpu::Device,
    queue: wgpu::Queue,
    bind_group_layout: wgpu::BindGroupLayout,
    max_texture_dim: u32,
    predecoded: Option<DecodedSceneTextures>,
) -> RayWarmupState {
    let (tx, rx) = mpsc::channel();
    let root = project_root();

    thread::Builder::new()
        .name("ray-warmup".into())
        .spawn(move || {
            let result = (|| -> Result<RayWarmupResult, String> {
                let decoded = if let Some(decoded) = predecoded {
                    decoded
                } else {
                    let t0 = Instant::now();
                    log::info!("ray-warmup: decoding textures on CPU…");
                    let decoded = DecodedSceneTextures::load_from_disk(&root, max_texture_dim)
                        .map_err(|e| format!("texture decode: {e}"))?;
                    log::info!(
                        "ray-warmup: CPU decode done in {:.1}s",
                        t0.elapsed().as_secs_f32()
                    );
                    decoded
                };

                let t1 = Instant::now();
                log::info!("ray-warmup: creating ray pipeline…");
                let ray_pipeline = create_ray_render_pipeline(&device, &bind_group_layout);
                log::info!(
                    "ray-warmup: pipeline ready in {:.1}s",
                    t1.elapsed().as_secs_f32()
                );

                let t2 = Instant::now();
                log::info!("ray-warmup: uploading textures…");
                let scene_textures = decoded.upload(&device, &queue);
                log::info!(
                    "ray-warmup: upload done in {:.1}s",
                    t2.elapsed().as_secs_f32()
                );

                Ok(RayWarmupResult {
                    scene_textures,
                    ray_pipeline,
                })
            })();

            if let Err(err) = &result {
                log::error!("ray-warmup failed: {err}");
            }
            if tx.send(result).is_err() {
                log::warn!("ray-warmup result dropped");
            }
        })
        .expect("spawn ray-warmup thread");

    RayWarmupState::Running {
        started: Instant::now(),
        receiver: rx,
    }
}

pub fn spawn_texture_preload(
    max_texture_dim: u32,
) -> mpsc::Receiver<Result<DecodedSceneTextures, String>> {
    let (tx, rx) = mpsc::channel();
    let root = project_root();
    thread::Builder::new()
        .name("texture-preload".into())
        .spawn(move || {
            let result = DecodedSceneTextures::load_from_disk(&root, max_texture_dim)
                .map_err(|e| format!("texture preload: {e}"));
            let _ = tx.send(result);
        })
        .expect("spawn texture-preload thread");
    rx
}

pub fn poll_ray_warmup(state: &mut RayWarmupState) -> Option<Result<RayWarmupResult, String>> {
    let RayWarmupState::Running { receiver, .. } = state else {
        return None;
    };

    match receiver.try_recv() {
        Ok(result) => {
            *state = match &result {
                Ok(_) => RayWarmupState::Done,
                Err(msg) => RayWarmupState::Failed(msg.clone()),
            };
            Some(result)
        }
        Err(mpsc::TryRecvError::Empty) => None,
        Err(mpsc::TryRecvError::Disconnected) => {
            let err = "ray-warmup thread exited unexpectedly".to_string();
            *state = RayWarmupState::Failed(err.clone());
            Some(Err(err))
        }
    }
}
