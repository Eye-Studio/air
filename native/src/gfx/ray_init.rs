use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread;
use std::time::Instant;

use super::{
    pro_frame::ProFrameGraph, shader_profile::ShaderProfile, shader_progress::ShaderProgress,
};
use crate::gfx::textures::{
    earth_overview_mip_qa_requested, mipmap::MipmapPass, resource_root,
    DecodedSceneTextures, SceneTextureRequirements, SceneTextures,
};

#[cfg(test)]
#[path = "ray_warmup_gpu_tests.rs"]
mod gpu_tests;

pub struct RayWarmupResult {
    pub request: WarmupRequest,
    pub scene_textures: SceneTextures,
    pub earth_spawn_terrain_tile: Option<[f32; 4]>,
    /// Reserved spawn terrain mip pass (opt-in only); reused at frame-boundary publish.
    pub spawn_terrain_mipmap_pass: Option<MipmapPass>,
    pub graph: ProFrameGraph,
    pub character: Option<super::native_character::NativeCharacter>,
    pub rigid: Option<super::native_rigid::NativeRigid>,
    pub plume: Option<super::rocket_plume::PlumePass>,
    pub fog: Option<super::local_fog::LocalFog>,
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
    /// Native Planet spawn satellite atlas; ignored unless env opt-in and files verify.
    pub earth_spawn_imagery: bool,
    pub overview_cell: bool,
    /// Renderer window-admission authority: clear-cloud boot graph (not env-gated in constructors).
    pub progressive_cloud_boot: bool,
}
impl WarmupRequest {
    /// Default warmup demand; spawn satellite imagery stays off unless Planet env opt-in sets it.
    pub const fn new(profile: ShaderProfile, actors: SceneActors) -> Self {
        Self {
            profile,
            actors,
            earth_spawn_imagery: false,
            overview_cell: false,
            progressive_cloud_boot: false,
        }
    }

    pub fn textures(self) -> SceneTextureRequirements {
        SceneTextureRequirements {
            world: self.profile.capabilities().world_geometry && self.actors != SceneActors::Forest,
            lab_materials: self.profile == ShaderProfile::Lab,
            character: matches!(self.actors, SceneActors::Astronaut | SceneActors::Forest),
        }
    }
    pub fn queue_progress(self, progress: &ShaderProgress) -> Result<(), String> {
        progress.queue("textures");
        if matches!(self.actors, SceneActors::Astronaut | SceneActors::Forest) {
            progress.queue("character");
        }
        if self.actors == SceneActors::Rocket {
            progress.queue("rocket");
        }
        if self.actors == SceneActors::Forest {progress.queue("forest");progress.queue("localFog");}
        ProFrameGraph::queue_progress(self.profile, None, progress)
    }
}

pub enum RayWarmupState {
    Idle,
    Running {
        started: Instant,
        request: WarmupRequest,
        warmup_session: std::sync::Arc<()>,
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

fn world_derivative_supported(request: WarmupRequest) -> bool {
    matches!(request.profile, ShaderProfile::WorldDry | ShaderProfile::WorldDryRelief)
        && request.textures().world
}

fn decode_scene_textures_cpu(
    request: WarmupRequest,
    max_texture_dim: u32,
) -> Result<DecodedSceneTextures, String> {
    let requirements = request.textures();
    let mut decoded = resource_root()
        .and_then(|root| {
            if world_derivative_supported(request) {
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


pub fn spawn_ray_warmup(
    device: wgpu::Device,
    queue: wgpu::Queue,
    request: WarmupRequest,
    max_texture_dim: u32,
    progress: ShaderProgress,
    cached_base: Option<ProFrameGraph>,
    warmup_session: std::sync::Arc<()>,
) -> RayWarmupState {
    let (tx, rx) = mpsc::channel();

    thread::Builder::new()
        .name("ray-warmup".into())
        .spawn(move || {
            let result = (|| -> Result<RayWarmupResult, String> {
                progress.start("textures");
                let mut decoded = decode_scene_textures_cpu(request, max_texture_dim).map_err(|e| {
                    progress.failed("textures");
                    e
                })?;
                let reserve_spawn_terrain = request.earth_spawn_imagery;
                let overview_parent_mip_qa = earth_overview_mip_qa_requested();
                let needs_terrain_mipmap_pass =
                    reserve_spawn_terrain || overview_parent_mip_qa;
                let needs_lab_mipmaps = decoded.needs_lab_mipmaps();
                let mipmaps = if needs_lab_mipmaps {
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
                let terrain_mipmaps = if needs_terrain_mipmap_pass {
                    match pollster::block_on(MipmapPass::new_with_format(
                        &device,
                        wgpu::TextureFormat::Rgba8UnormSrgb,
                    )) {
                        Ok(pass) => Some(pass),
                        Err(error) => {
                            if reserve_spawn_terrain {
                                log::warn!(
                                    "Spawn imagery optional terrain mipmap pass unavailable: {error}"
                                );
                            } else {
                                log::warn!(
                                    "Overview parent mip QA sRGB mipmap pass unavailable: {error}"
                                );
                            }
                            None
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
                let uploaded = DecodedSceneTextures::upload_with_spawn(
                    &device,
                    &queue,
                    &decoded,
                    mipmaps.as_ref(),
                    terrain_mipmaps.as_ref(),
                    None,
                    reserve_spawn_terrain,
                );
                let validation = pollster::block_on(device.pop_error_scope());
                if let Some(error) = validation {
                    progress.failed("textures");
                    if mipmaps.is_some() {
                        progress.failed("materialMipmaps");
                    }
                    return Err(format!("Texture upload/mipmap validation: {error}"));
                }
                let (scene_textures, earth_spawn_terrain_tile) = uploaded.map_err(|error| {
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
                let graph = if let Some(graph) = cached_base {
                    graph.report_cached_base(&progress)?;
                    log::info!("Shared Pro base reused: {:?}", request);
                    graph
                } else {
                    pollster::block_on(ProFrameGraph::new_with_overview_cell(
                        &device,
                        request.profile,
                        &progress,
                        request.overview_cell,
                        request.progressive_cloud_boot,
                    ))?
                };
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
                    earth_spawn_terrain_tile: if reserve_spawn_terrain {
                        None
                    } else {
                        earth_spawn_terrain_tile
                    },
                    spawn_terrain_mipmap_pass: if reserve_spawn_terrain {
                        terrain_mipmaps
                    } else {
                        None
                    },
                    graph,
                    character,
                    rigid,
                    plume,
                    fog,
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
        request,
        warmup_session,
        receiver: rx,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RayWarmupJob {
    pub request: WarmupRequest,
    pub session: std::sync::Arc<()>,
}

impl RayWarmupState {
    pub fn running_job(&self) -> Option<RayWarmupJob> {
        match self {
            Self::Running {
                request,
                warmup_session,
                ..
            } => Some(RayWarmupJob {
                request: *request,
                session: warmup_session.clone(),
            }),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forest_requests_character_and_local_passes_but_no_earth_maps_or_plume() {
        let forest = WarmupRequest::new(ShaderProfile::Forest, SceneActors::Forest);
        let textures=forest.textures();
        assert!(textures.character);assert!(!textures.world&&!textures.lab_materials);
        let progress=ShaderProgress::default();forest.queue_progress(&progress).unwrap();
        let ids=progress.rows().into_iter().map(|r|r.id).collect::<Vec<_>>();
        for id in ["forest","localFog","character"] {assert!(ids.iter().any(|x|x==id));}
        for id in ["rocket","rocketPlume"] {assert!(!ids.iter().any(|x|x==id));}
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
            let astronaut = WarmupRequest::new(profile, SceneActors::Astronaut);
            let empty = WarmupRequest::new(profile, SceneActors::None);
            assert_ne!(astronaut, empty);
            for request in [astronaut, empty] {
                let progress = ShaderProgress::default();
                request.queue_progress(&progress).unwrap();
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

    #[test]
    fn world_derivatives_follow_dry_world_texture_demand() {
        for (profile, actors, expected) in [
            (ShaderProfile::WorldDry, SceneActors::Astronaut, true),
            (ShaderProfile::WorldDry, SceneActors::Rocket, true),
            (ShaderProfile::WorldDryRelief, SceneActors::Astronaut, true),
            (ShaderProfile::WorldDry, SceneActors::Forest, false),
            (ShaderProfile::Lab, SceneActors::Astronaut, false),
        ] {
            assert_eq!(world_derivative_supported(WarmupRequest::new(profile, actors)), expected);
        }
    }

    #[test]
    fn earth_spawn_imagery_mip_pass_is_mandatory_only_with_lab_materials() {
        let planet = WarmupRequest {
            profile: ShaderProfile::WorldDry,
            actors: SceneActors::None,
            earth_spawn_imagery: true,
            overview_cell: false,
            progressive_cloud_boot: false,
        };
        assert!(
            !planet.textures().lab_materials,
            "Planet spawn imagery without lab must allow optional terrain mips only"
        );
        let lab = WarmupRequest {
            profile: ShaderProfile::Lab,
            actors: SceneActors::None,
            earth_spawn_imagery: true,
            overview_cell: false,
            progressive_cloud_boot: false,
        };
        assert!(
            lab.textures().lab_materials,
            "lab mipmaps remain mandatory when spawn imagery is also opt-in"
        );
    }

    #[test]
    fn suspend_presentation_eligibility_tracks_worker_state() {
        assert!(!suspend_presentation_eligible(true, false, false));
        assert!(!suspend_presentation_eligible(false, true, false));
        assert!(!suspend_presentation_eligible(false, false, true));
        assert!(suspend_presentation_eligible(false, false, false));
    }

    #[test]
    fn presentation_device_lost_flag_blocks_before_poll() {
        assert!(PresentationDeviceHealth::lost_for_test().is_lost());
    }

    #[test]
    fn presentation_device_health_starts_unlost() {
        assert!(!PresentationDeviceHealth::unset_for_test().is_lost());
    }
}

/// Android surface suspend/reattach: wgpu 24 `set_device_lost_callback` + scoped poll before transactions.
#[derive(Clone)]
pub struct PresentationDeviceHealth {
    lost: Arc<AtomicBool>,
}

impl PresentationDeviceHealth {
    pub fn install(device: &wgpu::Device) -> Self {
        let lost = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&lost);
        device.set_device_lost_callback(move |reason, message| {
            log::warn!("presentation GPU device lost ({reason:?}): {message}");
            flag.store(true, Ordering::Release);
        });
        Self { lost }
    }

    #[cfg(test)]
    pub fn unset_for_test() -> Self {
        Self {
            lost: Arc::new(AtomicBool::new(false)),
        }
    }

    #[cfg(test)]
    pub fn lost_for_test() -> Self {
        Self {
            lost: Arc::new(AtomicBool::new(true)),
        }
    }

    pub fn is_lost(&self) -> bool {
        self.lost.load(Ordering::Acquire)
    }

    pub fn poll_before_presentation_transaction(
        device: &wgpu::Device,
        health: &Self,
    ) -> Result<(), String> {
        if health.is_lost() {
            return Err("GPU device lost".into());
        }
        device.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
        device.push_error_scope(wgpu::ErrorFilter::Internal);
        device.poll(wgpu::Maintain::Poll);
        if health.is_lost() {
            drain_presentation_error_scopes(device, 2);
            return Err("GPU device lost".into());
        }
        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            drain_presentation_error_scopes(device, 1);
            return Err(format!("GPU device internal: {error}"));
        }
        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            return Err(format!("GPU device OOM: {error}"));
        }
        Ok(())
    }

    pub fn configure_presentation_surface(
        device: &wgpu::Device,
        health: &Self,
        configure: impl FnOnce(),
    ) -> Result<(), String> {
        device.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
        device.push_error_scope(wgpu::ErrorFilter::Internal);
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        configure();
        let validation = pollster::block_on(device.pop_error_scope());
        let internal = pollster::block_on(device.pop_error_scope());
        let oom = pollster::block_on(device.pop_error_scope());
        if let Some(error) = validation.or(internal).or(oom) {
            return Err(format!("reattach surface configure: {error}"));
        }
        Self::poll_before_presentation_transaction(device, health)
    }
}

fn drain_presentation_error_scopes(device: &wgpu::Device, count: usize) {
    for _ in 0..count {
        let _ = pollster::block_on(device.pop_error_scope());
    }
}

/// Android HOT resume may park the renderer only when no worker holds the session queue.
pub fn suspend_presentation_eligible(
    ray_warmup_running: bool,
    optional_shader_in_flight: bool,
    queued_warmup: bool,
) -> bool {
    !ray_warmup_running && !optional_shader_in_flight && !queued_warmup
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
