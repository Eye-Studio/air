use std::sync::mpsc;
use std::thread;
use std::time::Instant;

use super::{
    pro_frame::ProFrameGraph, shader_profile::ShaderProfile, shader_progress::ShaderProgress,
};
use crate::gfx::textures::{
    project_root, DecodedSceneTextures, SceneTextureRequirements, SceneTextures,
};

pub struct RayWarmupResult {
    pub scene_textures: SceneTextures,
    pub graph: ProFrameGraph,
    pub character: super::native_character::NativeCharacter,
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
    profile: ShaderProfile,
    max_texture_dim: u32,
    progress: ShaderProgress,
) -> RayWarmupState {
    let (tx, rx) = mpsc::channel();
    let root = project_root();

    thread::Builder::new()
        .name("ray-warmup".into())
        .spawn(move || {
            let result = (|| -> Result<RayWarmupResult, String> {
                progress.start("textures");
                let decoded = DecodedSceneTextures::load_for_scene(
                    &root,
                    max_texture_dim,
                    SceneTextureRequirements {
                        world: profile.capabilities().world_geometry,
                        lab_materials: profile == ShaderProfile::Lab,
                    },
                )
                .map_err(|e| {
                    progress.failed("textures");
                    format!("texture decode: {e}")
                })?;
                let mipmaps = if decoded.needs_lab_mipmaps() {
                    progress.start("materialMipmaps");
                    match pollster::block_on(crate::gfx::textures::mipmap::MipmapPass::new(&device))
                    {
                        Ok(pass) => Some(pass),
                        Err(error) => {
                            progress.failed("materialMipmaps");
                            progress.failed("textures");
                            return Err(error);
                        }
                    }
                } else {
                    None
                };
                device.push_error_scope(wgpu::ErrorFilter::Validation);
                let uploaded = decoded.upload(&device, &queue, mipmaps.as_ref());
                let validation = pollster::block_on(device.pop_error_scope());
                if let Some(error) = validation {
                    progress.failed("textures");
                    if mipmaps.is_some() {
                        progress.failed("materialMipmaps");
                    }
                    return Err(format!("Texture upload/mipmap validation: {error}"));
                }
                let scene_textures = uploaded.map_err(|error| {
                    progress.failed("textures");
                    if mipmaps.is_some() {
                        progress.failed("materialMipmaps");
                    }
                    error
                })?;
                if mipmaps.is_some() {
                    progress.ready("materialMipmaps");
                }
                progress.ready("textures");
                let graph = pollster::block_on(ProFrameGraph::new(&device, profile, &progress))?;
                progress.start("character");
                let character = match pollster::block_on(
                    super::native_character::NativeCharacter::new(&device),
                ) {
                    Ok(character) => {
                        progress.ready("character");
                        character
                    }
                    Err(error) => {
                        progress.failed("character");
                        return Err(format!("Character warmup: {error}"));
                    }
                };

                Ok(RayWarmupResult {
                    scene_textures,
                    graph,
                    character,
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
