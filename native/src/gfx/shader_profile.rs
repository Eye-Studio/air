//! Scene absence specialization uses shared generated WGSL, never reduced lighting math.
use super::{scene_buffers::SceneBuffers, uniforms::FrameState};
use crate::scene::{ActiveScene, GameSceneKind};
use crate::world::regional_relief::{
    PlanetReliefGraph, RegionalReliefQaPaths, RegionalReliefQaState,
};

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
    /// Opt-in dry regional relief bank; ordinary scene routing keeps `WorldDryRelief`.
    WorldDryRegionalRelief,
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
    /// Ordinary Earth with shared authored DEM and no orbital shell topology.
    pub(crate) fn admits_planet_overview_local_dem(scene: &ActiveScene) -> bool {
        match scene {
            ActiveScene::Planet(p) => {
                !p.rocket
                    && p.lake.is_none()
                    && p.forest.is_none()
                    && p.ring.is_none()
                    && p.terrain.is_some()
            }
            _ => false,
        }
    }

    pub fn for_scene(scene: &ActiveScene, line_light_count: u32) -> Self {
        Self::for_scene_relief(scene, line_light_count, None, &RegionalReliefQaState::Off)
    }

    pub fn for_scene_relief(
        scene: &ActiveScene,
        line_light_count: u32,
        qa_paths: Option<&RegionalReliefQaPaths>,
        qa_state: &RegionalReliefQaState,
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
        } else if scene.kind() == GameSceneKind::Rocket {
            Self::WorldDryLit
        } else if scene.kind() == GameSceneKind::Orbit {
            Self::WorldDryRelief
        } else if Self::admits_planet_overview_local_dem(scene) && line_light_count == 0 {
            match Self::planet_relief_graph_for_earth(scene, line_light_count, qa_paths, qa_state) {
                Some(PlanetReliefGraph::RegionalV1) => Self::WorldDryRegionalRelief,
                _ => Self::WorldDryRelief,
            }
        } else if line_light_count == 0 {
            Self::WorldDry
        } else {
            Self::Full
        }
    }

    pub fn planet_relief_graph_for_earth(
        scene: &ActiveScene,
        line_light_count: u32,
        qa_paths: Option<&RegionalReliefQaPaths>,
        qa_state: &RegionalReliefQaState,
    ) -> Option<PlanetReliefGraph> {
        if qa_paths.is_none()
            || !Self::admits_planet_overview_local_dem(scene)
            || line_light_count != 0
        {
            return None;
        }
        if matches!(qa_state, RegionalReliefQaState::Ready { .. }) {
            return Some(PlanetReliefGraph::RegionalV1);
        }
        Some(PlanetReliefGraph::OverviewV1)
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Lab => "lab",
            Self::WorldDry => "world-dry",
            Self::WorldDryLit => "world-dry-lit",
            Self::WorldDryRelief => "world-dry-relief",
            Self::WorldDryRegionalRelief => "world-dry-regional-relief",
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
    pub fn relief_source_capability(self) -> Option<&'static str> {
        generated::RELIEF_SOURCE_CAPABILITIES
            .iter()
            .find(|(id, _)| *id == self.id())
            .expect("Profile relief source capability must be exported by shared assembler")
            .1
    }
    fn validate_relief_source_metadata(self, params: &serde_json::Value) -> Result<(), String> {
        let expected = self.relief_source_capability();
        let matches = match params.get("reliefSourceCapability") {
            None => expected.is_none(),
            Some(value) => value.as_str() == expected,
        };
        if !matches {
            return Err("Native profile differs from generated relief source capability".into());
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
            self.validate_relief_source_metadata(&metadata["params"])?;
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
        self.validate_relief_source_metadata(&profile["params"])?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_scenes_select_existing_profiles() {
        for (kind, expected) in [
            (GameSceneKind::Planet, ShaderProfile::WorldDryRelief),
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
    fn rocket_keeps_dry_lit_profile_instead_of_full_fallback() {
        let scene = ActiveScene::new(GameSceneKind::Rocket);
        for count in [0, 1, u32::MAX] {
            assert_eq!(
                ShaderProfile::for_scene(&scene, count),
                ShaderProfile::WorldDryLit,
            );
        }
    }

    #[test]
    fn planet_overview_fallback_topology_and_warmup_coupling() {
        let earth = ActiveScene::new(GameSceneKind::Planet);
        assert!(ShaderProfile::admits_planet_overview_local_dem(&earth));
        assert_eq!(
            ShaderProfile::for_scene(&earth, 0),
            ShaderProfile::WorldDryRelief
        );
        assert_eq!(
            ShaderProfile::for_scene(&earth, 1),
            ShaderProfile::Full,
            "Line lights keep the full staged profile on Earth"
        );
        let orbit = ActiveScene::new(GameSceneKind::Orbit);
        assert!(!ShaderProfile::admits_planet_overview_local_dem(&orbit));
        let orbit_profile = ShaderProfile::for_scene(&orbit, 0);
        assert_eq!(orbit_profile, ShaderProfile::WorldDryRelief);
        let warmup_caps = orbit_profile.capabilities();
        assert!(warmup_caps.global_relief && warmup_caps.world_geometry);
        assert_eq!(
            ShaderProfile::for_scene(&earth, 0).capabilities(),
            warmup_caps,
            "Earth overview fallback reuses the existing world-dry-relief bank"
        );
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
            ShaderProfile::WorldDryRegionalRelief,
            ShaderProfile::WorldWater,
            ShaderProfile::Forest,
        ] {
            let enabled = matches!(
                profile,
                ShaderProfile::WorldDryRelief | ShaderProfile::WorldDryRegionalRelief
            );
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
            for params in [serde_json::json!({}), serde_json::json!({"reliefSourceCapability": "overview-v1"})] {
                assert_eq!(
                    profile.validate_relief_source_metadata(&params).is_ok(),
                    profile.relief_source_capability().is_none()
                );
            }
            if let Some(capability) = profile.relief_source_capability() {
                assert!(profile
                    .validate_relief_source_metadata(&serde_json::json!({"reliefSourceCapability": capability}))
                    .is_ok());
                assert!(profile
                    .validate_relief_source_metadata(&serde_json::json!({"reliefSourceCapability": "full"}))
                    .is_err());
            }
        }
        assert_eq!(
            ShaderProfile::WorldDryRelief.relief_source_capability(),
            Some("overview-v1")
        );
        assert_eq!(
            ShaderProfile::WorldDryRegionalRelief.relief_source_capability(),
            Some("regional-v1")
        );
        let overview = ShaderProfile::WorldDryRelief.metadata().unwrap()["params"].clone();
        assert_eq!(overview["reliefSourceCapability"], "overview-v1");
        let regional = ShaderProfile::WorldDryRegionalRelief.metadata().unwrap()["params"].clone();
        assert_eq!(regional["reliefSourceCapability"], "regional-v1");
        assert!(ShaderProfile::WorldDryRelief
            .trace_source()
            .unwrap()
            .contains("overviewReliefSource:overview-v1"));
        assert!(ShaderProfile::WorldDryRegionalRelief
            .trace_source()
            .unwrap()
            .contains("regionalReliefSource:parent-v1-primary-fine-no-point"));
    }
    #[test]
    fn opt_in_regional_relief_profile_stays_off_default_scene_routing() {
        let earth = ActiveScene::new(GameSceneKind::Planet);
        let orbit = ActiveScene::new(GameSceneKind::Orbit);
        assert_eq!(
            ShaderProfile::for_scene(&earth, 0),
            ShaderProfile::WorldDryRelief
        );
        assert_eq!(
            ShaderProfile::for_scene(&orbit, 0),
            ShaderProfile::WorldDryRelief
        );
        assert_ne!(
            ShaderProfile::for_scene(&earth, 0),
            ShaderProfile::WorldDryRegionalRelief
        );
    }

    #[test]
    fn earth_regional_graph_requires_explicit_ready_qa_not_global_relief_flag() {
        use crate::world::regional_relief::{PlanetReliefGraph, RegionalReliefQaPaths, RegionalReliefQaState};
        use std::path::PathBuf;

        let earth = ActiveScene::new(GameSceneKind::Planet);
        let orbit = ActiveScene::new(GameSceneKind::Orbit);
        let paths = RegionalReliefQaPaths {
            manifest: PathBuf::from("m.json"),
            payload: PathBuf::from("p.bin"),
        };
        assert!(
            ShaderProfile::WorldDryRelief.capabilities().global_relief
                && ShaderProfile::WorldDryRegionalRelief.capabilities().global_relief
        );
        assert_eq!(
            ShaderProfile::planet_relief_graph_for_earth(&earth, 0, Some(&paths), &RegionalReliefQaState::Off),
            Some(PlanetReliefGraph::OverviewV1)
        );
        assert_eq!(
            ShaderProfile::for_scene_relief(&earth, 0, Some(&paths), &RegionalReliefQaState::Off),
            ShaderProfile::WorldDryRelief
        );
        assert_eq!(
            ShaderProfile::for_scene_relief(
                &earth,
                0,
                Some(&paths),
                &RegionalReliefQaState::Failed {
                    paths: paths.clone(),
                    error: "rejected".into(),
                }
            ),
            ShaderProfile::WorldDryRelief
        );
        assert_eq!(
            ShaderProfile::for_scene_relief(&orbit, 0, Some(&paths), &RegionalReliefQaState::Off),
            ShaderProfile::WorldDryRelief
        );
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
            ShaderProfile::WorldDryRegionalRelief,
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
