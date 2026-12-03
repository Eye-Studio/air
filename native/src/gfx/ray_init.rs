use std::sync::mpsc;
use std::thread;
use std::time::Instant;

use super::{
    pro_frame::ProFrameGraph, shader_profile::ShaderProfile, shader_progress::ShaderProgress,
};
use crate::gfx::textures::{
    native_bmng_cross_level_blend_active, resource_root, DecodedSceneTextures,
    SceneTextureRequirements, SceneTextures, TERRAIN_IMAGERY_ARRAY_LAYERS,
};

#[cfg(test)]
#[path = "ray_warmup_gpu_tests.rs"]
mod gpu_tests;

pub struct RayWarmupResult {
    pub request: WarmupRequest,
    pub scene_textures: SceneTextures,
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
    /// Binding-5 array layer capacity selected for this warmup (part of cache identity).
    pub terrain_array_layers: u32,
}
impl WarmupRequest {
    pub fn warmup_supports_indexed_bmng_imagery(self) -> bool {
        if self.actors == SceneActors::Rocket {
            return false;
        }
        matches!(
            self.profile,
            ShaderProfile::WorldDry
                | ShaderProfile::WorldDryRelief
                | ShaderProfile::WorldWater
                | ShaderProfile::Full
        )
    }

    pub fn scoped_terrain_array_layers(self, pack_installed: bool) -> u32 {
        if self.warmup_supports_indexed_bmng_imagery()
            && pack_installed
            && native_bmng_cross_level_blend_active()
        {
            2
        } else {
            TERRAIN_IMAGERY_ARRAY_LAYERS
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

fn orbit_world_derivative_ab_enabled(request: WarmupRequest) -> bool {
    if request.profile != ShaderProfile::WorldDryRelief
        || !request.textures().world
        || request.actors == SceneActors::Forest
    {
        return false;
    }
    resource_root()
        .ok()
        .and_then(|root| {
            crate::gfx::textures::orbit_world_texture_derivative::resolve_derivative_dir(&root)
        })
        .is_some()
}

fn decode_scene_textures_cpu(
    request: WarmupRequest,
    max_texture_dim: u32,
) -> Result<DecodedSceneTextures, String> {
    let requirements = request.textures();
    let mut decoded = resource_root()
        .and_then(|root| {
            if orbit_world_derivative_ab_enabled(request) {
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
                let terrain_layers = request.terrain_array_layers.max(1).min(2);
                let uploaded = decoded.upload_with_terrain_layers(
                    &device,
                    &queue,
                    mipmaps.as_ref(),
                    terrain_layers,
                );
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
                let graph =
                    pollster::block_on(ProFrameGraph::new(&device, request.profile, &progress))?;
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forest_requests_character_and_local_passes_but_no_earth_maps_or_plume() {
        let forest = WarmupRequest {
            profile: ShaderProfile::Forest,
            actors: SceneActors::Forest,
            terrain_array_layers: TERRAIN_IMAGERY_ARRAY_LAYERS,
        };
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
            let astronaut = WarmupRequest {
                profile,
                actors: SceneActors::Astronaut,
                terrain_array_layers: TERRAIN_IMAGERY_ARRAY_LAYERS,
            };
            let empty = WarmupRequest {
                profile,
                actors: SceneActors::None,
                terrain_array_layers: TERRAIN_IMAGERY_ARRAY_LAYERS,
            };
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
    fn warmup_terrain_layer_scope_distinguishes_earth_orbit_from_lab_rocket() {
        let pack = true;
        let base = |profile: ShaderProfile, actors: SceneActors| WarmupRequest {
            profile,
            actors,
            terrain_array_layers: 0,
        };
        let earth = WarmupRequest {
            terrain_array_layers: base(ShaderProfile::WorldDry, SceneActors::Astronaut)
                .scoped_terrain_array_layers(pack),
            ..base(ShaderProfile::WorldDry, SceneActors::Astronaut)
        };
        let orbit = WarmupRequest {
            terrain_array_layers: base(ShaderProfile::WorldDryRelief, SceneActors::Astronaut)
                .scoped_terrain_array_layers(pack),
            ..base(ShaderProfile::WorldDryRelief, SceneActors::Astronaut)
        };
        let lab = WarmupRequest {
            terrain_array_layers: base(ShaderProfile::Lab, SceneActors::Astronaut)
                .scoped_terrain_array_layers(pack),
            ..base(ShaderProfile::Lab, SceneActors::Astronaut)
        };
        let rocket = WarmupRequest {
            terrain_array_layers: base(ShaderProfile::WorldDry, SceneActors::Rocket)
                .scoped_terrain_array_layers(pack),
            ..base(ShaderProfile::WorldDry, SceneActors::Rocket)
        };
        assert_eq!(lab.terrain_array_layers, 1);
        assert_eq!(rocket.terrain_array_layers, 1);
        if native_bmng_cross_level_blend_active() {
            assert_eq!(earth.terrain_array_layers, 2);
            assert_eq!(orbit.terrain_array_layers, 2);
        } else {
            assert_eq!(earth.terrain_array_layers, 1);
            assert_eq!(orbit.terrain_array_layers, 1);
        }
        assert_ne!(earth, lab);
        assert_ne!(earth, rocket);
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
