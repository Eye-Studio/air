//! Scene absence specialization uses shared generated WGSL, never reduced lighting math.
use super::{scene_buffers::SceneBuffers, uniforms::FrameState};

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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShaderProfile {
    Full,
    Lab,
    WorldDry,
    WorldWater,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SceneRequirements {
    pub world_geometry: bool,
    pub primary_water: bool,
    pub line_lighting: bool,
}

impl SceneRequirements {
    pub fn from_frame(frame: &FrameState, buffers: &SceneBuffers) -> Self {
        Self {
            world_geometry: frame.gravity_body_radius > 0.0,
            primary_water: buffers.water_enabled(),
            line_lighting: frame.line_light_count > 0.0,
        }
    }
}

impl ShaderProfile {
    pub fn id(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Lab => "lab",
            Self::WorldDry => "world-dry",
            Self::WorldWater => "world-water",
        }
    }
    pub fn capabilities(self) -> SceneRequirements {
        let (_, world, water, lines) = generated::CAPABILITIES
            .iter()
            .find(|(id, ..)| *id == self.id())
            .expect("Profile must be exported by shared assembler");
        SceneRequirements {
            world_geometry: *world,
            primary_water: *water,
            line_lighting: *lines,
        }
    }
    pub fn validate(self, required: SceneRequirements) -> Result<(), String> {
        let caps = self.capabilities();
        if required.world_geometry && !caps.world_geometry
            || required.primary_water && !caps.primary_water
            || required.line_lighting && !caps.line_lighting
        {
            return Err(format!(
                "Scene requirements {required:?} exceed shader profile {}",
                self.id()
            ));
        }
        Ok(())
    }
    fn metadata(self) -> Result<serde_json::Value, String> {
        if self == Self::Full {
            return serde_json::from_str(include_str!(
                "../../shaders/generated/ray-staged-manifest.json"
            ))
            .map_err(|e| e.to_string());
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
        if profile["params"]["worldGeometry"] != caps.world_geometry
            || profile["params"]["primaryWater"] != caps.primary_water
            || profile["params"]["lineLighting"] != caps.line_lighting
            || profile["params"]["maxSpheres"] != crate::constants::MAX_SPHERES
        {
            return Err("Native profile differs from generated shared capabilities".into());
        }
        Ok(profile)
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
        self.metadata()?["graphs"]
            .as_array()
            .ok_or("Missing profile graphs")?
            .iter()
            .find(|g| g["id"] == "direct")
            .cloned()
            .ok_or_else(|| "Missing profile Direct graph".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_profiles_match_shared_exports_and_absence_guards() {
        for profile in [
            ShaderProfile::Full,
            ShaderProfile::Lab,
            ShaderProfile::WorldDry,
            ShaderProfile::WorldWater,
        ] {
            let caps = profile.capabilities();
            assert!(profile.validate(caps).is_ok());
            assert!(profile.trace_source().unwrap().contains("fn traceMain"));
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
            ] {
                let accepted = (!required.world_geometry || caps.world_geometry)
                    && (!required.primary_water || caps.primary_water)
                    && (!required.line_lighting || caps.line_lighting);
                assert_eq!(profile.validate(required).is_ok(), accepted);
            }
        }
    }
}
