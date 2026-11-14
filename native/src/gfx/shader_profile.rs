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
    WorldDryLit,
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
    pub fn for_scene(scene: &ActiveScene, line_light_count: u32) -> Self {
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
        } else if scene.kind() == GameSceneKind::Rocket {
            Self::WorldDryLit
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
            Self::WorldDryLit => "world-dry-lit",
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
    pub fn uses_dry_specular_source(self) -> bool {
        cfg!(target_os = "android") && self == Self::Lab
            && matches!(option_env!("AIR_ANDROID_DRY_SPECULAR_SOURCE"), Some("1" | "compact" | "split-color"))
    }
    /// The immutable owner capability excludes future secondary/underwater
    /// uploads too; a currently disabled packet alone is insufficient.
    pub fn validate_dry_source_owner(self, allows_water: bool, water_enabled: bool) -> Result<(), String> {
        if self != Self::Lab || allows_water || water_enabled {
            return Err("Dry Specular source requires a Lab owner with water capability and packet both disabled".into());
        }
        Ok(())
    }
    pub fn graph(self, id: &str) -> Result<serde_json::Value, String> {
        let id = if id == "specular" && self.uses_dry_specular_source() {
            // Research only: split-color is known unsupported on the tested
            // Adreno810/0800.46 driver (LocalLighting ERROR_UNKNOWN/device loss).
            // Metadata fallback is not link-failure recovery. See the dated
            // specular-split-color-adreno receipt; do not enable normal builds.
            if option_env!("AIR_ANDROID_DRY_SPECULAR_SOURCE") == Some("split-color") {
                "specular-split-color"
            } else if option_env!("AIR_ANDROID_DRY_SPECULAR_SOURCE") == Some("compact") {
                "specular-dry-compact"
            } else { "specular-dry-source" }
        } else {
            id
        };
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dry_specular_source_requires_both_immutable_owner_and_packet_absence() {
        for (allows_water, water_enabled, valid) in [
            (false, false, true), (true, false, false),
            (false, true, false), (true, true, false),
        ] {
            assert_eq!(ShaderProfile::Lab.validate_dry_source_owner(allows_water, water_enabled).is_ok(), valid);
        }
        for profile in [ShaderProfile::Full, ShaderProfile::WorldDry, ShaderProfile::WorldDryLit,
            ShaderProfile::WorldDryRelief, ShaderProfile::WorldWater, ShaderProfile::Forest] {
            assert!(profile.validate_dry_source_owner(false, false).is_err());
            assert!(!profile.uses_dry_specular_source());
        }
    }

    #[test]
    fn dry_specular_source_preserves_compact_abi_and_is_explicit_opt_in() {
        let meta = ShaderProfile::Lab.metadata().unwrap();
        let canonical = meta["graphs"].as_array().unwrap().iter()
            .find(|graph| graph["id"] == "specular").unwrap();
        let dry = ShaderProfile::Lab.graph("specular-dry-source").unwrap();
        assert_eq!(dry["params"]["dryWaterSource"], true);
        assert_eq!(dry["params"]["primaryWater"], false);
        assert_eq!(dry["bytesPerPixel"], canonical["bytesPerPixel"]);
        assert_eq!(dry["manifest"], canonical["manifest"]);
        assert_eq!(dry["stages"].as_array().unwrap().len(), 5);
        let compact = ShaderProfile::Lab.graph("specular-dry-compact").unwrap();
        assert_eq!(compact["dryCompactBase"], true);
        assert_eq!(compact["manifest"]["dryCompactBase"], true);
        assert_eq!(compact["bytesPerPixel"], 256);
        assert_eq!(compact["manifest"]["layouts"]["SpecularStageBase"]["stride"], 64);
        assert_eq!(compact["manifest"]["layouts"]["SpecularContinuationLeaf"], dry["manifest"]["layouts"]["SpecularContinuationLeaf"]);
        let selected = ShaderProfile::Lab.graph("specular").unwrap();
        assert_eq!(selected["id"], if ShaderProfile::Lab.uses_dry_specular_source() {
            if option_env!("AIR_ANDROID_DRY_SPECULAR_SOURCE") == Some("split-color") {
                "specular-split-color"
            } else if option_env!("AIR_ANDROID_DRY_SPECULAR_SOURCE") == Some("compact") {
                "specular-dry-compact"
            } else { "specular-dry-source" }
        } else { "specular" });
        for stage in dry["stages"].as_array().unwrap() {
            assert!(ShaderProfile::Lab.source(stage["file"].as_str().unwrap()).unwrap().contains("fn specularMain"));
        }
    }

    #[test]
    fn split_color_side_graph_has_fixed_binding_and_no_aos_stride() {
        let graph = ShaderProfile::Lab.graph("specular-split-color").unwrap();
        assert_eq!(graph["layoutKind"], "split-color-v1");
        assert_eq!(graph["fixedBindingBytes"], 4194304);
        assert_eq!(graph["capacity"], 16384);
        assert!(graph.get("bytesPerPixel").is_none() && graph.get("recordType").is_none());
        assert_eq!(graph["stages"].as_array().unwrap().len(), 5);
        for stage in graph["stages"].as_array().unwrap() {
            let file = stage["file"].as_str().unwrap();
            assert!(file.starts_with("ray-profiles/lab/split-color/"));
            assert!(ShaderProfile::Lab.source(file).unwrap().contains("scratch: SpecularSplitScratch"));
        }
        for profile in [ShaderProfile::Full, ShaderProfile::WorldDry, ShaderProfile::WorldDryLit,
            ShaderProfile::WorldDryRelief, ShaderProfile::WorldWater, ShaderProfile::Forest] {
            assert!(profile.graph("specular-split-color").is_err());
        }
    }

    #[test]
    fn default_scenes_select_existing_profiles() {
        for (kind, expected) in [
            (GameSceneKind::Planet, ShaderProfile::WorldDry),
            (GameSceneKind::LabRoom, ShaderProfile::Lab),
            (GameSceneKind::Orbit, ShaderProfile::WorldDryRelief),
            (GameSceneKind::Lake, ShaderProfile::WorldWater),
            (GameSceneKind::Rocket, ShaderProfile::WorldDryLit),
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
    fn rocket_reserves_dry_lighting_before_lamps_are_uploaded() {
        let scene = ActiveScene::new(GameSceneKind::Rocket);
        for count in [0, 1, u32::MAX] {
            assert_eq!(
                ShaderProfile::for_scene(&scene, count),
                ShaderProfile::WorldDryLit
            );
        }
        let profile = ShaderProfile::WorldDryLit;
        assert_eq!(profile.id(), "world-dry-lit");
        let caps = SceneRequirements {
            world_geometry: true,
            primary_water: false,
            line_lighting: true,
            global_relief: false,
            orbital_geometry: false,
        };
        assert_eq!(profile.capabilities(), caps);
        assert!(!profile.primary_transmission());
        let mut frame = FrameState::default();
        frame.apply_scene_settings(&scene, &scene.default_settings());
        for count in [0.0, 1.0, 32.0] {
            frame.line_light_count = count;
            let required = SceneRequirements::from_surface_state(&frame, false, false, false);
            assert!(required.world_geometry);
            assert!(!required.orbital_geometry);
            assert!(profile.validate(required).is_ok());
        }
        assert!(ShaderProfile::WorldDry.validate(caps).is_err());
        for required in [
            SceneRequirements {
                primary_water: true,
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
            assert!(profile.validate(required).is_err());
        }
        let metadata = profile.metadata().unwrap();
        assert_eq!(
            metadata["params"],
            serde_json::json!({
                "maxSpheres": crate::constants::MAX_SPHERES,
                "worldGeometry": true,
                "primaryWater": false,
                "lineLighting": true,
                "orbitalGeometry": false,
                "globalSupportStep": false,
            })
        );
        assert_eq!(profile.direct_graph().unwrap()["bytesPerPixel"], 16);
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
            ShaderProfile::WorldDryLit,
            ShaderProfile::WorldDryRelief,
            ShaderProfile::WorldWater,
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
            ShaderProfile::WorldDryLit,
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
            for id in ["resolve", "indirect", "atmosphere", "output", "outputDof",
                "outputRadiance", "outputResolved", "focusMetadata"] {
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
