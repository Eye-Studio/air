//! Scene absence specialization uses shared generated WGSL, never reduced lighting math.
use super::{scene_buffers::SceneBuffers, uniforms::FrameState};
use crate::scene::{ActiveScene, GameSceneKind};

mod generated {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/shaders/generated/ray-native-profiles.rs"
    ));
}
mod full {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/shaders/generated/ray-staged-sources.rs"
    ));
}
mod atomic {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/shaders/generated/ray-atomic-sources.rs"
    ));
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShaderProfile {
    Full,
    Lab,
    WorldDry,
    WorldDryRelief,
    WorldWater,
    Forest,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SceneRequirements {
    pub world_geometry: bool,
    pub primary_water: bool,
    pub line_lighting: bool,
    pub global_relief: bool,
    pub orbital_geometry: bool,
}

impl SceneRequirements {
    pub fn from_frame(frame: &FrameState, buffers: &SceneBuffers) -> Self {
        Self::from_surface_state(
            frame,
            buffers.terrain_enabled(),
            buffers.water_enabled(),
            buffers.global_relief_enabled(),
        )
    }
    fn from_surface_state(
        frame: &FrameState,
        terrain_enabled: bool,
        water_enabled: bool,
        global_relief_enabled: bool,
    ) -> Self {
        Self {
            world_geometry: frame.gravity_body_radius > 0.0 || terrain_enabled || global_relief_enabled,
            primary_water: water_enabled,
            line_lighting: frame.line_light_count > 0.0,
            global_relief: global_relief_enabled,
            orbital_geometry: frame.orbital_geometry,
        }
    }
}

impl ShaderProfile {
    /// Opt-in QA admission for ordinary native Planet only; never default gameplay.
    pub fn planet_global_relief_qa_enabled() -> bool {
        std::env::var("AIR_PLANET_GLOBAL_RELIEF").as_deref() == Ok("1")
    }

    /// Opt-in fixed NASA spawn satellite atlas on native Planet only; default OFF.
    pub fn native_earth_satellite_imagery_enabled() -> bool {
        std::env::var("AIR_NATIVE_EARTH_SATELLITE_IMAGERY").as_deref() == Ok("1")
    }

    /// Opt-in native WorldDryRelief boot: clear-cloud DirectPrepare+Atmosphere before first present;
    /// canonical modules publish on the optional scheduler after a confirmed present.
    pub fn native_progressive_cloud_first_present_enabled() -> bool {
        std::env::var("AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT").as_deref() == Ok("1")
    }

    /// Same env gate, but only on supported Windows desktop window presentation (not XR/headless/mobile).
    pub fn native_progressive_cloud_first_present_for_window_presentation() -> bool {
        #[cfg(target_os = "windows")]
        {
            Self::native_progressive_cloud_first_present_enabled()
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = ();
            false
        }
    }

    /// Assembler-exported clear-cloud boot direct prepare (WorldDryRelief progressive path only).
    pub fn progressive_cloud_boot_direct_prepare_source() -> &'static str {
        include_str!("../../shaders/generated/qa/progressive-cloud-boot-direct-prepare.wgsl")
    }

    /// Assembler-exported clear-cloud boot atmosphere (WorldDryRelief progressive path only).
    pub fn progressive_cloud_boot_atmosphere_source() -> &'static str {
        include_str!("../../shaders/generated/qa/progressive-cloud-boot-atmosphere.wgsl")
    }

    /// Env/data-root indexed BMNG opt-in (`1`, or absolute `AIR_NATIVE_BMNG_DATA_ROOT` when unset).
    pub fn native_indexed_bmng_imagery_enabled() -> bool {
        matches!(
            Self::native_indexed_bmng_imagery_admission(),
            NativeIndexedBmngImageryAdmission::EnvOn
        )
    }

    /// Env precedence for indexed BMNG; install auto-admit is deferred to Planet/Orbit scene mount.
    pub fn native_indexed_bmng_imagery_admission() -> NativeIndexedBmngImageryAdmission {
        indexed_bmng_admission(
            std::env::var_os("AIR_NATIVE_INDEXED_BMNG_IMAGERY").as_deref(),
            std::env::var_os("AIR_NATIVE_BMNG_DATA_ROOT").as_deref(),
        )
    }

    pub fn for_scene(scene: &ActiveScene, line_light_count: u32) -> Self {
        Self::for_scene_with_planet_relief_qa(
            scene,
            line_light_count,
            Self::planet_global_relief_qa_enabled(),
        )
    }

    pub(crate) fn for_scene_with_planet_relief_qa(
        scene: &ActiveScene,
        line_light_count: u32,
        planet_relief_qa: bool,
    ) -> Self {
        let lake = match scene {
            ActiveScene::Planet(p) => p.lake.as_ref(),
            _ => None,
        };
        if lake.is_some() {
            Self::WorldWater
        } else if matches!(scene, ActiveScene::Planet(p) if p.forest.is_some() && p.ring.is_none())
            && line_light_count == 0
        {
            Self::Forest
        } else if scene.use_lab_materials() {
            Self::Lab
        } else if scene.kind() == GameSceneKind::Orbit {
            Self::WorldDryRelief
        } else if scene.kind() == GameSceneKind::Planet
            && planet_relief_qa
            && line_light_count == 0
        {
            Self::WorldDryRelief
        } else if line_light_count == 0 {
            Self::WorldDry
        } else {
            Self::Full
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Lab => "lab",
            Self::WorldDry => "world-dry",
            Self::WorldDryRelief => "world-dry-relief",
            Self::WorldWater => "world-water",
            Self::Forest => "forest",
        }
    }
    pub fn capabilities(self) -> SceneRequirements {
        let (_, world, water, lines) = generated::CAPABILITIES
            .iter()
            .find(|(id, ..)| *id == self.id())
            .expect("Profile must be exported by shared assembler");
        let (_, global_relief) = generated::GLOBAL_RELIEF_CAPABILITIES
            .iter()
            .find(|(id, _)| *id == self.id())
            .expect("Profile relief capability must be exported by shared assembler");
        let (_, orbital_geometry) = generated::ORBITAL_GEOMETRY_CAPABILITIES
            .iter()
            .find(|(id, _)| *id == self.id())
            .expect("Profile orbital capability must be exported by shared assembler");
        SceneRequirements {
            world_geometry: *world,
            primary_water: *water,
            line_lighting: *lines,
            global_relief: *global_relief,
            orbital_geometry: *orbital_geometry,
        }
    }
    pub fn validate(self, required: SceneRequirements) -> Result<(), String> {
        let caps = self.capabilities();
        if required.world_geometry && !caps.world_geometry
            || required.primary_water && !caps.primary_water
            || required.line_lighting && !caps.line_lighting
            || required.global_relief && !caps.global_relief
            || required.orbital_geometry && !caps.orbital_geometry
        {
            return Err(format!(
                "Scene requirements {required:?} exceed shader profile {}",
                self.id()
            ));
        }
        Ok(())
    }
    pub fn primary_transmission(self) -> bool {
        let caps = self.capabilities();
        (caps.world_geometry && caps.orbital_geometry) || caps.primary_water
    }
    fn metadata(self) -> Result<serde_json::Value, String> {
        if self == Self::Full {
            let metadata: serde_json::Value = serde_json::from_str(include_str!(
                "../../shaders/generated/ray-staged-manifest.json"
            ))
            .map_err(|e| e.to_string())?;
            self.validate_global_relief_metadata(&metadata["params"])?;
            self.validate_orbital_metadata(&metadata["params"])?;
            return Ok(metadata);
        }
        let catalog: serde_json::Value = serde_json::from_str(include_str!(
            "../../shaders/generated/ray-native-profiles.json"
        ))
        .map_err(|e| e.to_string())?;
        if catalog["schemaVersion"] != 1 {
            return Err("Unsupported shader profile schema".into());
        }
        let profile = catalog["profiles"]
            .as_array()
            .ok_or("Missing shader profiles")?
            .iter()
            .find(|p| p["id"] == self.id())
            .ok_or("Missing shader profile")?
            .clone();
        let caps = self.capabilities();
        self.validate_global_relief_metadata(&profile["params"])?;
        self.validate_orbital_metadata(&profile["params"])?;
        if profile["params"]["worldGeometry"] != caps.world_geometry
            || profile["params"]["primaryWater"] != caps.primary_water
            || profile["params"]["lineLighting"] != caps.line_lighting
            || profile["params"]["maxSpheres"] != crate::constants::MAX_SPHERES
        {
            return Err("Native profile differs from generated shared capabilities".into());
        }
        Ok(profile)
    }
    fn validate_global_relief_metadata(self, params: &serde_json::Value) -> Result<(), String> {
        let expected = self.capabilities().global_relief;
        let matches = match params.get("globalRelief") {
            None => !expected,
            Some(value) => value.as_bool() == Some(expected),
        };
        if !matches {
            return Err("Native profile differs from generated global relief capability".into());
        }
        Ok(())
    }
    fn validate_orbital_metadata(self, params: &serde_json::Value) -> Result<(), String> {
        let actual = match params.get("orbitalGeometry") {
            None => Some(true),
            Some(value) => value.as_bool(),
        };
        if actual != Some(self.capabilities().orbital_geometry) {
            return Err("Native profile differs from generated orbital geometry capability".into());
        }
        Ok(())
    }
    pub fn source(self, file: &str) -> Result<&'static str, String> {
        let sources = if self == Self::Full {
            full::SOURCES
        } else {
            generated::SOURCES
        };
        sources
            .iter()
            .find(|(path, _)| *path == file)
            .map(|(_, source)| *source)
            .or_else(|| {
                if self == Self::Full {
                    atomic::SOURCES
                        .iter()
                        .find(|(path, _)| *path == file)
                        .map(|(_, source)| *source)
                } else {
                    None
                }
            })
            .ok_or_else(|| format!("Missing embedded shader {file}"))
    }
    pub fn trace_source(self) -> Result<&'static str, String> {
        if self == Self::Full {
            return Ok(include_str!("../../shaders/generated/ray-trace.wgsl"));
        }
        let meta = self.metadata()?;
        self.source(meta["traceFile"].as_str().ok_or("Missing profile trace")?)
    }
    pub fn direct_graph(self) -> Result<serde_json::Value, String> {
        self.graph("direct")
    }
    pub fn graph(self, id: &str) -> Result<serde_json::Value, String> {
        self.metadata()?["graphs"]
            .as_array()
            .ok_or("Missing profile graphs")?
            .iter()
            .find(|g| g["id"] == id)
            .cloned()
            .ok_or_else(|| format!("Missing profile {id} graph"))
    }
    pub fn atomic_pass(self, id: &str) -> Result<serde_json::Value, String> {
        let meta = if self == Self::Full {
            serde_json::from_str(include_str!(
                "../../shaders/generated/ray-atomic-manifest.json"
            ))
            .map_err(|e| e.to_string())?
        } else {
            self.metadata()?
        };
        meta["passes"]
            .as_array()
            .ok_or("Missing atomic passes")?
            .iter()
            .find(|p| p["id"] == id)
            .cloned()
            .ok_or_else(|| format!("Missing atomic pass {id}"))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NativeIndexedBmngImageryAdmission {
    ForcedOff,
    EnvOn,
    DeferInstalledPack,
}

fn indexed_bmng_admission(
    flag: Option<&std::ffi::OsStr>,
    root: Option<&std::ffi::OsStr>,
) -> NativeIndexedBmngImageryAdmission {
    match flag {
        Some(value) if value == "0" => NativeIndexedBmngImageryAdmission::ForcedOff,
        Some(value) if value == "1" => NativeIndexedBmngImageryAdmission::EnvOn,
        Some(_) => NativeIndexedBmngImageryAdmission::ForcedOff,
        None => {
            if root.is_some_and(|value| std::path::Path::new(value).is_absolute()) {
                NativeIndexedBmngImageryAdmission::EnvOn
            } else {
                NativeIndexedBmngImageryAdmission::DeferInstalledPack
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indexed_bmng_admission_precedence_env_data_root_and_auto_defer() {
        use std::{env::temp_dir, ffi::OsStr};
        let absolute = temp_dir();
        let root = Some(absolute.as_os_str());
        assert_eq!(
            indexed_bmng_admission(None, root),
            NativeIndexedBmngImageryAdmission::EnvOn
        );
        assert_eq!(
            indexed_bmng_admission(None, None),
            NativeIndexedBmngImageryAdmission::DeferInstalledPack
        );
        assert_eq!(
            indexed_bmng_admission(None, Some(OsStr::new("relative"))),
            NativeIndexedBmngImageryAdmission::DeferInstalledPack
        );
        assert_eq!(
            indexed_bmng_admission(Some(OsStr::new("0")), root),
            NativeIndexedBmngImageryAdmission::ForcedOff
        );
        assert_eq!(
            indexed_bmng_admission(Some(OsStr::new("invalid")), root),
            NativeIndexedBmngImageryAdmission::ForcedOff
        );
        assert_eq!(
            indexed_bmng_admission(Some(OsStr::new("1")), None),
            NativeIndexedBmngImageryAdmission::EnvOn
        );
        assert_eq!(
            indexed_bmng_admission(Some(OsStr::new("0")), None),
            NativeIndexedBmngImageryAdmission::ForcedOff
        );
    }

    #[test]
    fn default_scenes_select_existing_profiles() {
        for (kind, expected) in [
            (GameSceneKind::Planet, ShaderProfile::WorldDry),
            (GameSceneKind::LabRoom, ShaderProfile::Lab),
            (GameSceneKind::Orbit, ShaderProfile::WorldDryRelief),
            (GameSceneKind::Lake, ShaderProfile::WorldWater),
            (GameSceneKind::Rocket, ShaderProfile::WorldDry),
            (GameSceneKind::Forest, ShaderProfile::Forest),
        ] {
            let scene = ActiveScene::new(kind);
            assert_eq!(
                ShaderProfile::for_scene(&scene, scene.to_gpu().line_light_count),
                expected,
                "{kind:?}"
            );
        }
    }

    #[test]
    fn custom_non_lab_planet_uses_line_count_fallback() {
        let mut planet = crate::scene::PlanetScene::orbit_spawn();
        planet.ring = None;
        let scene = ActiveScene::Planet(planet);
        assert_eq!(scene.kind(), GameSceneKind::Planet);
        assert!(!scene.use_lab_materials());
        assert_eq!(ShaderProfile::for_scene(&scene, 0), ShaderProfile::WorldDry);
        for count in [1, u32::MAX] {
            assert_eq!(ShaderProfile::for_scene(&scene, count), ShaderProfile::Full);
        }
    }

    #[test]
    fn planet_global_relief_qa_reuses_shared_overview_profile_without_changing_defaults() {
        let planet = ActiveScene::new(GameSceneKind::Planet);
        assert_eq!(planet.kind(), GameSceneKind::Planet);
        assert_eq!(
            ShaderProfile::for_scene_with_planet_relief_qa(&planet, 0, false),
            ShaderProfile::WorldDry,
        );
        assert_eq!(
            ShaderProfile::for_scene_with_planet_relief_qa(&planet, 0, true),
            ShaderProfile::WorldDryRelief,
        );
        for count in [1, u32::MAX] {
            assert_eq!(
                ShaderProfile::for_scene_with_planet_relief_qa(&planet, count, true),
                ShaderProfile::Full,
            );
        }
        let relief = ShaderProfile::WorldDryRelief.metadata().unwrap()["params"].clone();
        assert_eq!(relief["globalRelief"], true);
        assert_eq!(relief["reliefSourceCapability"], "overview-v1");
    }

    #[test]
    fn planet_global_relief_qa_does_not_apply_to_other_scene_kinds() {
        for (kind, profile) in [
            (GameSceneKind::Lake, ShaderProfile::WorldWater),
            (GameSceneKind::Forest, ShaderProfile::Forest),
            (GameSceneKind::Rocket, ShaderProfile::WorldDry),
            (GameSceneKind::Orbit, ShaderProfile::WorldDryRelief),
            (GameSceneKind::LabRoom, ShaderProfile::Lab),
        ] {
            let scene = ActiveScene::new(kind);
            assert_eq!(
                ShaderProfile::for_scene_with_planet_relief_qa(&scene, 0, true),
                profile,
                "{kind:?}",
            );
        }
    }

    #[test]
    fn water_lab_and_orbit_take_priority_over_line_count() {
        let mut planet = crate::scene::PlanetScene::lake_spawn();
        planet.rocket = true;
        planet.ring = crate::scene::PlanetScene::orbit_spawn().ring;
        let water = ActiveScene::Planet(planet);
        // Lake presence wins even when the scene kind is Rocket.
        assert_eq!(water.kind(), GameSceneKind::Rocket);
        let lab = ActiveScene::new(GameSceneKind::LabRoom);
        let orbit = ActiveScene::new(GameSceneKind::Orbit);
        for count in [0, 1, u32::MAX] {
            assert_eq!(
                ShaderProfile::for_scene(&water, count),
                ShaderProfile::WorldWater
            );
            assert_eq!(ShaderProfile::for_scene(&lab, count), ShaderProfile::Lab);
            assert_eq!(
                ShaderProfile::for_scene(&orbit, count),
                ShaderProfile::WorldDryRelief
            );
        }
    }

    #[test]
    fn enabled_terrain_requires_world_geometry_without_a_planet() {
        let mut flat = FrameState::default();
        flat.gravity_body_radius = 0.;
        flat.line_light_count = 0.;
        let dry = SceneRequirements::from_surface_state(&flat, true, false, false);
        assert!(dry.world_geometry);
        assert!(ShaderProfile::Lab.validate(dry).is_err());
        assert!(ShaderProfile::WorldDry.validate(dry).is_ok());
        let wet = SceneRequirements::from_surface_state(&flat, true, true, false);
        assert!(ShaderProfile::WorldDry.validate(wet).is_err());
        assert!(ShaderProfile::WorldWater.validate(wet).is_ok());
    }
    #[test]
    fn relief_requirements_and_metadata_are_exact() {
        let mut frame = FrameState::default();
        frame.gravity_body_radius = 0.;
        let required = SceneRequirements::from_surface_state(&frame, false, false, true);
        assert!(required.global_relief);
        assert!(required.world_geometry);
        for profile in [
            ShaderProfile::Full,
            ShaderProfile::Lab,
            ShaderProfile::WorldDry,
            ShaderProfile::WorldDryRelief,
            ShaderProfile::WorldWater,
            ShaderProfile::Forest,
        ] {
            let enabled = profile == ShaderProfile::WorldDryRelief;
            assert_eq!(profile.capabilities().global_relief, enabled);
            assert_eq!(profile.validate(required).is_ok(), enabled);
            for params in [
                serde_json::json!({}),
                serde_json::json!({"globalRelief": false}),
            ] {
                assert_eq!(
                    profile.validate_global_relief_metadata(&params).is_ok(),
                    !enabled
                );
            }
            assert_eq!(
                profile
                    .validate_global_relief_metadata(&serde_json::json!({"globalRelief": true}))
                    .is_ok(),
                enabled
            );
            for value in [
                serde_json::Value::Null,
                serde_json::json!(0),
                serde_json::json!("false"),
            ] {
                assert!(profile
                    .validate_global_relief_metadata(&serde_json::json!({"globalRelief": value}))
                    .is_err());
            }
        }
        let params = ShaderProfile::WorldDryRelief.metadata().unwrap()["params"].clone();
        assert_eq!(params["reliefSourceCapability"], "overview-v1");
    }
    #[test]
    fn all_profiles_match_shared_exports_and_absence_guards() {
        for profile in [
            ShaderProfile::Forest,
            ShaderProfile::Full,
            ShaderProfile::Lab,
            ShaderProfile::WorldDry,
            ShaderProfile::WorldDryRelief,
            ShaderProfile::WorldWater,
        ] {
            let caps = profile.capabilities();
            assert!(profile.validate(caps).is_ok());
            assert!(profile.trace_source().unwrap().contains("fn traceMain"));
            for id in ["direct", "glass", "specular", "glossy"] {
                let graph = profile.graph(id).unwrap();
                for stage in graph["stages"].as_array().unwrap() {
                    let entry = stage["entryPoint"].as_str().unwrap();
                    assert!(profile
                        .source(stage["file"].as_str().unwrap())
                        .unwrap()
                        .contains(&format!("fn {entry}")));
                }
            }
            for id in ["resolve", "indirect", "atmosphere", "output", "outputDof"] {
                let pass = profile.atomic_pass(id).unwrap();
                assert!(profile
                    .source(pass["file"].as_str().unwrap())
                    .unwrap()
                    .contains(&format!("fn {}", pass["entryPoint"].as_str().unwrap())));
            }
            let graph = profile.direct_graph().unwrap();
            assert_eq!(
                graph["bytesPerPixel"],
                if caps.primary_water { 816 } else { 16 }
            );
            assert_eq!(graph["stages"].as_array().unwrap().len(), 5);
            for stage in graph["stages"].as_array().unwrap() {
                assert!(profile
                    .source(stage["file"].as_str().unwrap())
                    .unwrap()
                    .contains("fn directMain"));
            }
            for required in [
                SceneRequirements {
                    world_geometry: true,
                    ..caps
                },
                SceneRequirements {
                    primary_water: true,
                    ..caps
                },
                SceneRequirements {
                    line_lighting: true,
                    ..caps
                },
                SceneRequirements {
                    global_relief: true,
                    ..caps
                },
                SceneRequirements {
                    orbital_geometry: true,
                    ..caps
                },
            ] {
                let accepted = (!required.world_geometry || caps.world_geometry)
                    && (!required.primary_water || caps.primary_water)
                    && (!required.line_lighting || caps.line_lighting)
                    && (!required.global_relief || caps.global_relief)
                    && (!required.orbital_geometry || caps.orbital_geometry);
                assert_eq!(profile.validate(required).is_ok(), accepted);
            }
        }
    }

    #[test]
    fn progressive_cloud_first_present_defaults_off_and_requires_explicit_env() {
        let prior = std::env::var("AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT").ok();
        std::env::remove_var("AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT");
        assert!(!ShaderProfile::native_progressive_cloud_first_present_enabled());
        std::env::set_var("AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT", "1");
        assert!(ShaderProfile::native_progressive_cloud_first_present_enabled());
        match prior {
            Some(value) => std::env::set_var("AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT", value),
            None => std::env::remove_var("AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT"),
        }
    }

    #[test]
    fn progressive_cloud_boot_wgsl_differs_from_canonical_relief_modules() {
        let profile = ShaderProfile::WorldDryRelief;
        let boot_direct = ShaderProfile::progressive_cloud_boot_direct_prepare_source();
        let boot_atmosphere = ShaderProfile::progressive_cloud_boot_atmosphere_source();
        let canonical_direct = profile
            .source("ray-profiles/world-dry-relief/direct-prepare.wgsl")
            .expect("canonical direct prepare");
        let canonical_atmosphere = profile
            .source("ray-profiles/world-dry-relief/ray-atmosphere.wgsl")
            .expect("canonical atmosphere");
        assert_ne!(boot_direct, canonical_direct);
        assert_ne!(boot_atmosphere, canonical_atmosphere);
        assert!(boot_direct.contains("vec3f(0.0)"));
        assert!(!boot_direct.contains("getPrimarySkyColorFromProMiss"));
        assert!(canonical_direct.contains("getPrimarySkyColorFromProMiss"));
        assert!(boot_atmosphere.contains("quantizeToF16(getPrimarySkyColor(rd))"));
    }

    #[test]
    fn forest_absence_is_admitted_from_authored_frame_not_profile() {
        let scene = ActiveScene::new(GameSceneKind::Forest);
        let mut frame = FrameState::default();
        frame.apply_scene_settings(&scene, &scene.default_settings());
        assert!(!frame.orbital_geometry);
        let required = SceneRequirements::from_surface_state(&frame, false, false, false);
        assert!(required.world_geometry);
        assert!(ShaderProfile::Forest.validate(required).is_ok());
        assert!(!ShaderProfile::Forest.primary_transmission());
        frame.orbital_geometry = true;
        assert!(ShaderProfile::Forest.validate(SceneRequirements::from_surface_state(
            &frame, false, false, false)).is_err());
        let mut changed = match scene {ActiveScene::Planet(p) => p, _ => unreachable!()};
        changed.ring = crate::scene::PlanetScene::orbit_spawn().ring;
        assert_ne!(ShaderProfile::for_scene(&ActiveScene::Planet(changed), 0), ShaderProfile::Forest);
        for value in [serde_json::Value::Null, serde_json::json!(0),
            serde_json::json!("false"), serde_json::json!(true)] {
            assert!(ShaderProfile::Forest.validate_orbital_metadata(
                &serde_json::json!({"orbitalGeometry":value})).is_err());
        }
        assert!(ShaderProfile::Forest.validate_orbital_metadata(&serde_json::json!({})).is_err());
        assert!(ShaderProfile::Forest.validate_orbital_metadata(
            &serde_json::json!({"orbitalGeometry":false})).is_ok());
        assert!(ShaderProfile::WorldDry.validate_orbital_metadata(&serde_json::json!({})).is_ok());
    }
}
