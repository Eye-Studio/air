use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Instant;

use super::{
    pro_frame::ProFrameGraph, shader_profile::ShaderProfile,
    shader_progress::{ProgressiveLaunchPolicy, ShaderProgress},
};
use crate::gfx::textures::{
    resource_root, DecodedSceneTextures, SceneTextureRequirements, SceneTextures,
};

#[cfg(test)]
#[path = "ray_warmup_gpu_tests.rs"]
mod gpu_tests;

pub struct RayWarmupResult {
    pub request: WarmupRequest,
    /// `None` when progressive preview already published the uploaded textures.
    pub scene_textures: Option<SceneTextures>,
    pub graph: ProFrameGraph,
    pub character: Option<super::native_character::NativeCharacter>,
    pub rigid: Option<super::native_rigid::NativeRigid>,
    pub plume: Option<super::rocket_plume::PlumePass>,
    pub fog: Option<super::local_fog::LocalFog>,
}

/// Early readiness on the same ray-warmup worker after trace/preview/output compile.
pub struct RayWarmupPreviewReady {
    pub request: WarmupRequest,
    pub profile: super::shader_profile::ShaderProfile,
    pub scene_textures: SceneTextures,
    pub launch: std::sync::Arc<super::pro_frame::ProPreviewLaunch>,
}

pub enum RayWarmupMessage {
    Preview(RayWarmupPreviewReady),
    Terminal(Result<RayWarmupResult, String>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SceneActors {
    None,
    Astronaut,
    Rocket,
    Forest,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WarmupRequest {
    pub profile: ShaderProfile,
    pub actors: SceneActors,
}
pub fn ordinary_world_dry_earth_or_rocket(request: WarmupRequest) -> bool {
    request.profile == ShaderProfile::WorldDry
        && matches!(
            request.actors,
            SceneActors::None | SceneActors::Astronaut | SceneActors::Rocket
        )
}

impl WarmupRequest {
    pub fn textures(self) -> SceneTextureRequirements {
        SceneTextureRequirements {
            world: self.profile.capabilities().world_geometry && self.actors != SceneActors::Forest,
            lab_materials: self.profile == ShaderProfile::Lab,
            character: matches!(self.actors, SceneActors::Astronaut | SceneActors::Forest),
        }
    }
    pub fn queue_progress(
        self,
        progress: &ShaderProgress,
        policy: ProgressiveLaunchPolicy,
    ) -> Result<(), String> {
        progress.queue("textures");
        if matches!(self.actors, SceneActors::Astronaut | SceneActors::Forest) {
            progress.queue("character");
        }
        if self.actors == SceneActors::Rocket {
            progress.queue("rocket");
        }
        if self.actors == SceneActors::Forest {progress.queue("forest");progress.queue("localFog");}
        ProFrameGraph::queue_progress(self.profile, None, progress, policy)
    }
}

pub fn resolve_progressive_launch_policy(
    backend: wgpu::Backend,
    request: WarmupRequest,
) -> ProgressiveLaunchPolicy {
    resolve_progressive_launch_policy_for_scene(backend, request, false)
}

/// Scene-aware resolver; set `orbit_scene` from `GameSceneKind::Orbit` at the warmup site.
pub fn resolve_progressive_launch_policy_for_scene(
    backend: wgpu::Backend,
    request: WarmupRequest,
    orbit_scene: bool,
) -> ProgressiveLaunchPolicy {
    resolve_progressive_launch_policy_for_scene_inputs(
        backend,
        request,
        orbit_scene,
        super::shader_progress::orbit_early_preview_armed_from_process_env(),
    )
}

pub fn resolve_progressive_launch_policy_for_scene_inputs(
    backend: wgpu::Backend,
    request: WarmupRequest,
    orbit_scene: bool,
    orbit_early_preview_armed: bool,
) -> ProgressiveLaunchPolicy {
    ProgressiveLaunchPolicy::resolve_with_scene_inputs(
        backend,
        request.profile,
        ordinary_world_dry_earth_or_rocket(request),
        orbit_scene,
        ProgressiveLaunchPolicy::read_env(),
        orbit_early_preview_armed,
    )
}

pub enum RayWarmupState {
    Idle,
    Running {
        started: Instant,
        receiver: mpsc::Receiver<RayWarmupMessage>,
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

fn supports_world_texture_derivatives(request: WarmupRequest) -> bool {
    super::textures::orbit_world_texture_derivative::warmup_derivative_eligible(
        request.profile.id(),
        request.textures().world,
    )
}

fn orbit_world_derivative_ab_enabled(request: WarmupRequest, root: &std::path::Path) -> bool {
    if !supports_world_texture_derivatives(request) {
        return false;
    }
    crate::gfx::textures::orbit_world_texture_derivative::resolve_derivative_dir(root).is_some()
}

fn decode_scene_textures_cpu(
    request: WarmupRequest,
    max_texture_dim: u32,
) -> Result<DecodedSceneTextures, String> {
    let requirements = request.textures();
    let mut decoded = resource_root()
        .and_then(|root| {
            if orbit_world_derivative_ab_enabled(request, &root) {
                DecodedSceneTextures::load_for_scene_orbit_derivative_ab(
                    &root,
                    max_texture_dim,
                    requirements,
                )
            } else {
                DecodedSceneTextures::load_for_scene(&root, max_texture_dim, requirements)
            }
        })
        .map_err(|e| format!("texture decode: {e}"))?;
    if request.actors == SceneActors::Forest {
        let forest = crate::scene::forest_authoring::ForestAsset::shared()?;
        decoded.ground = super::textures::DecodedImage {
            pixels: forest.ground_rgba.to_vec(),
            width: 1,
            height: 1,
        };
    }
    Ok(decoded)
}

#[cfg(test)]
#[test]
fn world_texture_derivatives_eligible_for_world_dry_family_with_world_maps_only() {
    for (profile, actors, expected) in [
        (ShaderProfile::WorldDry, SceneActors::Astronaut, true),
        (ShaderProfile::WorldDry, SceneActors::Rocket, true),
        (ShaderProfile::WorldDry, SceneActors::Forest, false),
        (ShaderProfile::WorldDryRelief, SceneActors::Astronaut, true),
        (ShaderProfile::WorldDryFineRelief, SceneActors::Astronaut, true),
        (ShaderProfile::WorldDryRelief, SceneActors::Forest, false),
        (ShaderProfile::WorldWater, SceneActors::Astronaut, false),
        (ShaderProfile::Lab, SceneActors::Astronaut, false),
        (ShaderProfile::Forest, SceneActors::Forest, false),
        (ShaderProfile::Full, SceneActors::Astronaut, false),
    ] {
        assert_eq!(supports_world_texture_derivatives(WarmupRequest { profile, actors }), expected);
    }
}


pub fn spawn_ray_warmup(
    device: wgpu::Device,
    queue: wgpu::Queue,
    request: WarmupRequest,
    max_texture_dim: u32,
    progress: ShaderProgress,
    progressive: ProgressiveLaunchPolicy,
) -> RayWarmupState {
    let (tx, rx) = mpsc::channel();

    thread::Builder::new()
        .name("ray-warmup".into())
        .spawn(move || {
            let result = (|| -> Result<RayWarmupResult, String> {
                progress.check_cancelled()?;
                progress.start("textures");
                let mut decoded = decode_scene_textures_cpu(request, max_texture_dim).map_err(|e| {
                    progress.failed("textures");
                    e
                })?;
                progress.check_cancelled()?;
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
                let rigid = if request.actors == SceneActors::Forest {
                    progress.start("forest");
                    let forest=crate::scene::forest_authoring::ForestAsset::shared()?;
                    let result=pollster::block_on(super::native_rigid::NativeRigid::from_rgba(
                        &device,&queue,&forest.mesh,forest.palette_width,forest.palette_height,&forest.palette_rgba,[0.;3],
                        if forest.palette_height > 1 { super::native_rigid::AtlasSampling::MipmappedRepeat }
                        else { super::native_rigid::AtlasSampling::PaletteNearest },
                    ));
                    match result {Ok(asset)=>{progress.ready("forest");Some(asset)},Err(error)=>{progress.failed("forest");return Err(error)}}
                } else if request.actors == SceneActors::Rocket {
                    progress.start("rocket");
                    match pollster::block_on(super::native_rigid::NativeRigid::load(
                        &device,
                        &queue,
                        &crate::scene::rocket_authoring::RocketAuthoring::shared().render,
                    )) {
                        Ok(asset) => {
                            progress.ready("rocket");
                            Some(asset)
                        }
                        Err(error) => {
                            progress.failed("rocket");
                            return Err(error);
                        }
                    }
                } else {
                    None
                };
                let plume = if request.actors == SceneActors::Rocket {
                    progress.start("rocketPlume");
                    match pollster::block_on(super::rocket_plume::PlumePass::new(&device)) {
                        Ok(pass) => { progress.ready("rocketPlume"); Some(pass) },
                        Err(error) => { progress.failed("rocketPlume"); return Err(error) },
                    }
                } else {
                    None
                };
                let fog=if request.actors==SceneActors::Forest {
                    progress.start("localFog");
                    match pollster::block_on(super::local_fog::LocalFog::new(&device)) {
                        Ok(pass)=>{progress.ready("localFog");Some(pass)},
                        Err(error)=>{progress.failed("localFog");return Err(error)},
                    }
                } else {None};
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
                let mut scene_textures = Some(uploaded.map_err(|error| {
                    progress.failed("textures");
                    if mipmaps.is_some() {
                        progress.failed("materialMipmaps");
                    }
                    error
                })?);
                if mipmaps.is_some() {
                    progress.ready("materialMipmaps");
                }
                progress.ready("textures");
                progress.check_cancelled()?;
                let graph = pollster::block_on(async {
                    if progressive.compile_progressive_core {
                        match ProFrameGraph::compile_preview_launch(
                            &device,
                            request.profile,
                            &progress,
                        )
                        .await
                        {
                            Ok(preview) => {
                                let launch = std::sync::Arc::new(preview);
                                if progressive.display_progressive_preview {
                                    match tx.send(RayWarmupMessage::Preview(
                                        RayWarmupPreviewReady {
                                            request,
                                            profile: request.profile,
                                            scene_textures: scene_textures
                                                .take()
                                                .expect("preview publish requires uploaded textures"),
                                            launch: launch.clone(),
                                        },
                                    )) {
                                        Ok(()) => {}
                                        Err(err) => {
                                            if let RayWarmupMessage::Preview(ready) = err.0 {
                                                scene_textures = Some(ready.scene_textures);
                                            }
                                            log::warn!("ray-warmup preview result dropped");
                                        }
                                    }
                                }
                                progress.check_cancelled()?;
                                ProFrameGraph::finish_progressive_launch(
                                    &device,
                                    launch,
                                    &progress,
                                )
                                .await
                            }
                            Err(error) => {
                                log::warn!(
                                    "Progressive preview launch failed for {}: {error}; using canonical core order",
                                    request.profile.id()
                                );
                                for id in ["preview", "output", "trace"] {
                                    progress.queue(id);
                                }
                                ProFrameGraph::new(&device, request.profile, &progress).await
                            }
                        }
                    } else {
                        ProFrameGraph::new(&device, request.profile, &progress).await
                    }
                })?;
                progress.check_cancelled()?;
                let character = if matches!(request.actors, SceneActors::Astronaut | SceneActors::Forest) {
                    progress.start("character");
                    Some(
                        match pollster::block_on(super::native_character::NativeCharacter::new(
                            &device,
                        )) {
                            Ok(character) => {
                                progress.ready("character");
                                character
                            }
                            Err(error) => {
                                progress.failed("character");
                                return Err(format!("Character warmup: {error}"));
                            }
                        },
                    )
                } else {
                    None
                };

                Ok(RayWarmupResult {
                    request,
                    scene_textures,
                    graph,
                    character,
                    rigid,
                    plume,
                    fog,
                })
            })();
            let result = progress.check_cancelled().and(result);

            if let Err(err) = &result {
                if err != super::shader_progress::CANCELLED { log::error!("ray-warmup failed: {err}"); }
            }
            if tx.send(RayWarmupMessage::Terminal(result)).is_err() {
                log::warn!("ray-warmup result dropped");
            }
        })
        .expect("spawn ray-warmup thread");

    RayWarmupState::Running {
        started: Instant::now(),
        receiver: rx,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelled_warmup_does_not_latch_an_error() {
        let (send, receiver) = mpsc::channel();
        let mut state = RayWarmupState::Running { started: Instant::now(), receiver };
        send.send(RayWarmupMessage::Terminal(Err(
            crate::gfx::shader_progress::CANCELLED.into(),
        )))
        .unwrap();
        assert!(matches!(
            poll_ray_warmup(&mut state),
            Some(RayWarmupPoll::Terminal(Err(_)))
        ));
        assert!(matches!(state, RayWarmupState::Idle));
        assert!(state.failed_message().is_none());
    }

    #[test]
    fn preview_poll_is_non_terminal_and_preserves_worker_state() {
        let (_send, receiver) = mpsc::channel::<RayWarmupMessage>();
        let mut state = RayWarmupState::Running {
            started: Instant::now(),
            receiver,
        };
        assert!(poll_ray_warmup(&mut state).is_none());
        assert!(matches!(state, RayWarmupState::Running { .. }));
    }
    #[test]
    fn forest_requests_character_and_local_passes_but_no_earth_maps_or_plume() {
        let forest=WarmupRequest{profile:ShaderProfile::Forest,actors:SceneActors::Forest};
        let textures=forest.textures();
        assert!(textures.character);assert!(!textures.world&&!textures.lab_materials);
        let progress=ShaderProgress::default();
        forest
            .queue_progress(&progress, ProgressiveLaunchPolicy::DISABLED)
            .unwrap();
        let ids=progress.rows().into_iter().map(|r|r.id).collect::<Vec<_>>();
        for id in ["forest","localFog","character"] {assert!(ids.iter().any(|x|x==id));}
        for id in ["rocket","rocketPlume"] {assert!(!ids.iter().any(|x|x==id));}
    }
    #[test]
    fn orbit_preview_policy_requires_explicit_scene_flag() {
        let relief_orbit = WarmupRequest {
            profile: ShaderProfile::WorldDryRelief,
            actors: SceneActors::Astronaut,
        };
        let off = resolve_progressive_launch_policy_for_scene_inputs(
            wgpu::Backend::Dx12,
            relief_orbit,
            false,
            true,
        );
        let on = resolve_progressive_launch_policy_for_scene_inputs(
            wgpu::Backend::Dx12,
            relief_orbit,
            true,
            true,
        );
        assert_eq!(off.compile_progressive_core, false);
        assert_eq!(
            on.compile_progressive_core,
            cfg!(target_os = "windows")
        );
    }

    #[test]
    fn warmup_demand_distinguishes_same_shader_profile_actors() {
        for profile in [
            ShaderProfile::Lab,
            ShaderProfile::WorldDry,
            ShaderProfile::WorldDryRelief,
            ShaderProfile::WorldWater,
            ShaderProfile::Full,
        ] {
            let astronaut = WarmupRequest {
                profile,
                actors: SceneActors::Astronaut,
            };
            let empty = WarmupRequest {
                profile,
                actors: SceneActors::None,
            };
            assert_ne!(astronaut, empty);
            for request in [astronaut, empty] {
                let progress = ShaderProgress::default();
                request
                    .queue_progress(&progress, ProgressiveLaunchPolicy::DISABLED)
                    .unwrap();
                assert_eq!(
                    progress.rows().iter().any(|r| r.id == "character"),
                    request.actors == SceneActors::Astronaut
                );
                assert_eq!(
                    request.textures().character,
                    request.actors == SceneActors::Astronaut
                );
                assert_eq!(
                    request.textures().world,
                    profile.capabilities().world_geometry
                );
                assert_eq!(
                    request.textures().lab_materials,
                    profile == ShaderProfile::Lab
                );
            }
        }
    }
}

pub enum RayWarmupPoll {
    Preview(RayWarmupPreviewReady),
    Terminal(Result<RayWarmupResult, String>),
}

pub fn poll_ray_warmup(state: &mut RayWarmupState) -> Option<RayWarmupPoll> {
    let RayWarmupState::Running { receiver, .. } = state else {
        return None;
    };

    match receiver.try_recv() {
        Ok(RayWarmupMessage::Preview(ready)) => Some(RayWarmupPoll::Preview(ready)),
        Ok(RayWarmupMessage::Terminal(result)) => {
            *state = match &result {
                Ok(_) => RayWarmupState::Done,
                Err(msg) if msg == super::shader_progress::CANCELLED => RayWarmupState::Idle,
                Err(msg) => RayWarmupState::Failed(msg.clone()),
            };
            Some(RayWarmupPoll::Terminal(result))
        }
        Err(mpsc::TryRecvError::Empty) => None,
        Err(mpsc::TryRecvError::Disconnected) => {
            let err = "ray-warmup thread exited unexpectedly".to_string();
            *state = RayWarmupState::Failed(err.clone());
            Some(RayWarmupPoll::Terminal(Err(err)))
        }
    }
}
