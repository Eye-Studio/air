//! Native execution of the shared Pro graph; optional passes publish only when ready.
#[cfg(test)]
#[path = "pro_frame_gpu_tests.rs"]
mod gpu_tests;
#[cfg(test)]
#[path = "lake_capture_gpu_tests.rs"]
mod lake_capture_tests;
#[cfg(test)]
#[path = "lake_optics_gpu_tests.rs"]
mod lake_gpu_tests;
#[cfg(test)]
#[path = "reflection_demand_gpu_tests.rs"]
mod reflection_demand_gpu_tests;
#[cfg(all(test, feature = "native-jolt"))]
#[path = "orbit_fixed_frame_gpu_tests.rs"]
mod orbit_fixed_frame_gpu_tests;
#[cfg(all(test, feature = "native-jolt"))]
#[path = "forest_capture_gpu_tests.rs"]
mod forest_capture_gpu_tests;
use super::{
    pro_image_pass::{ImagePassKind, ProImageBindings, ProImagePass},
    pro_resources,
    pro_trace::{ProTracePass, ProTraceTargets, ProTraceView},
    pro_transport::{ProTransportPass, ProTransportTargets, TransportKind},
    shader_profile::ShaderProfile,
    shader_progress::ShaderProgress,
    uniforms::FrameState,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OptionalKind {
    Reflections,
    Glass,
    Specular,
    Glossy,
    Indirect,
    Dof,
    ProgressiveCloudCanonical,
}
pub enum OptionalPasses {
    Glass(ProTransportPass),
    Reflections {
        glass: Option<ProTransportPass>,
        specular: ProTransportPass,
    },
    Glossy(ProTransportPass),
    Indirect(ProImagePass),
    Dof(ProImagePass),
    ProgressiveCloudCanonical {
        atmosphere: ProImagePass,
        direct_prepare: wgpu::ComputePipeline,
        direct_prepare_readonly: bool,
        direct_prepare_depth: u32,
    },
}
impl OptionalPasses {
    pub async fn compile(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: OptionalKind,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Ok(match kind {
            OptionalKind::Glass => Self::Glass(
                ProTransportPass::new_reporting(device, profile, TransportKind::Glass, progress).await?,
            ),
            OptionalKind::Specular => Self::Reflections {
                glass: None,
                specular: ProTransportPass::new_reporting(device, profile, TransportKind::Specular, progress).await?,
            },
            OptionalKind::Reflections => Self::Reflections {
                glass: if profile.primary_transmission() {
                    Some(
                        ProTransportPass::new_reporting(
                            device,
                            profile,
                            TransportKind::Glass,
                            progress,
                        )
                        .await?,
                    )
                } else {
                    None
                },
                specular: ProTransportPass::new_reporting(
                    device,
                    profile,
                    TransportKind::Specular,
                    progress,
                )
                .await?,
            },
            OptionalKind::Glossy => Self::Glossy(
                ProTransportPass::new_reporting(device, profile, TransportKind::Glossy, progress)
                    .await?,
            ),
            OptionalKind::Indirect => Self::Indirect(
                ProImagePass::new_reporting(device, profile, ImagePassKind::Indirect, progress)
                    .await?,
            ),
            OptionalKind::Dof => Self::Dof(
                ProImagePass::new_reporting(device, profile, ImagePassKind::OutputDof, progress)
                    .await?,
            ),
            OptionalKind::ProgressiveCloudCanonical => {
                progress.start("directPrepare");
                let (_, pipeline, readonly, depth) = ProTransportPass::compile_stage_reporting(
                    device,
                    profile,
                    TransportKind::Direct,
                    "directPrepare",
                    progress,
                    profile.source(
                        profile.graph("direct")?["stages"]
                            .as_array()
                            .ok_or("Missing Direct stage list")?
                            .iter()
                            .find(|s| s["id"] == "directPrepare")
                            .ok_or("Missing directPrepare descriptor")?["file"]
                            .as_str()
                            .ok_or("Missing directPrepare source file")?,
                    )?,
                )
                .await?;
                let atmosphere = ProImagePass::compile_canonical_atmosphere_reporting(
                    device, profile, progress,
                )
                .await?;
                Self::ProgressiveCloudCanonical {
                    atmosphere,
                    direct_prepare: pipeline,
                    direct_prepare_readonly: readonly,
                    direct_prepare_depth: depth,
                }
            }
        })
    }
}
#[derive(Clone, Copy, Default)]
pub struct FrameOptions {
    pub skip_specular: bool,
    pub glossy: bool,
    pub indirect: bool,
    pub dof: bool,
}
impl FrameOptions {
    pub fn from_frame(f: &FrameState) -> Self {
        mod shared { include!(concat!(env!("OUT_DIR"), "/reflection-demand.rs")); }
        let count = f.line_light_count + 0.5;
        // Unknown WGSL i32 conversions retain the consumer conservatively.
        let indirect = f.render_solver_mode > 0.5
            && (!count.is_finite() || count < -2147483648.0 || count >= 2147483648.0 || count.trunc() < 1.0);
        let facts = usize::from(!(f.enable_reflections < 0.5))
            | usize::from(!(f.reflection_blur_method < 0.5)) << 1
            | usize::from(indirect) << 2;
        let mask = shared::MASKS[facts];
        Self {
            skip_specular: mask & 4 == 0,
            glossy: mask & 1 != 0,
            indirect: mask & 2 != 0,
            dof: f.dof_mode > 0.5 && f.aperture > 0.0001,
        }
    }
    pub(super) fn encode_specular(self, primary_water: bool) -> bool {
        !self.skip_specular || primary_water || self.glossy || self.indirect
    }
    pub fn needs_reflection_pipelines(self, profile: ShaderProfile) -> bool {
        let caps = profile.capabilities();
        // Actual ring/water transmission is independent of reflected radiance.
        profile.primary_transmission() || self.encode_specular(caps.primary_water)
    }
}

#[cfg(test)]
mod reflection_demand_tests {
    use super::*;

    #[test]
    fn all_shared_feature_combinations_roundtrip_through_frame_packing() {
        mod shared { include!(concat!(env!("OUT_DIR"), "/reflection-demand.rs")); }
        for facts in 0..16 {
            let frame = FrameState {
                enable_reflections: if facts & 1 != 0 { 1. } else { 0. },
                reflection_blur_method: if facts & 2 != 0 { 1. } else { 0. },
                render_solver_mode: if facts & 4 != 0 { 1. } else { 0. },
                line_light_count: 0.,
                ..Default::default()
            };
            let options = FrameOptions::from_frame(&frame);
            let mask = shared::MASKS[facts];
            assert_eq!(options.glossy, mask & 1 != 0);
            assert_eq!(options.indirect, mask & 2 != 0);
            assert_eq!(options.encode_specular(facts & 8 != 0), mask & 4 != 0);
        }
    }

    #[test]
    fn dry_off_bypasses_specular_but_gi_and_water_retain_it() {
        let mut frame = FrameState::default();
        frame.enable_reflections = 0.;
        frame.render_solver_mode = 0.;
        frame.reflection_blur_method = 0.;
        let off = FrameOptions::from_frame(&frame);
        assert!(!off.encode_specular(false));
        assert!(off.encode_specular(true));
        assert!(!off.needs_reflection_pipelines(ShaderProfile::Lab));
        assert!(!off.needs_reflection_pipelines(ShaderProfile::Forest));
        assert!(off.needs_reflection_pipelines(ShaderProfile::WorldDry));
        assert!(off.needs_reflection_pipelines(ShaderProfile::WorldWater));
        frame.render_solver_mode = 1.;
        frame.line_light_count = 0.;
        let gi = FrameOptions::from_frame(&frame);
        assert!(gi.indirect && gi.encode_specular(false));
        assert!(gi.needs_reflection_pipelines(ShaderProfile::Lab));
        assert!(gi.needs_reflection_pipelines(ShaderProfile::Forest));
        assert!(FrameOptions::default().encode_specular(false));
    }

    #[test]
    fn forest_reflection_progress_does_not_queue_unowned_glass() {
        let progress = ShaderProgress::default();
        ProFrameGraph::queue_progress(ShaderProfile::Forest,
            Some(OptionalKind::Reflections), &progress).unwrap();
        let rows = progress.rows();
        assert!(!rows.iter().any(|r| r.id.starts_with("glass")));
        assert!(rows.iter().any(|r| r.id.starts_with("specular")));
    }

    #[test]
    fn packed_boundaries_and_unknown_count_domains_are_conservative() {
        let mut frame = FrameState::default();
        frame.reflection_blur_method = 0.5;
        frame.render_solver_mode = 0.;
        for value in [0.5, 1., f32::NAN, f32::INFINITY] {
            frame.enable_reflections = value;
            let options = FrameOptions::from_frame(&frame);
            assert!(options.glossy && options.encode_specular(false));
        }
        frame.enable_reflections = 0.;
        frame.render_solver_mode = 1.;
        for count in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, 2147483648., -2147483904.] {
            frame.line_light_count = count;
            assert!(FrameOptions::from_frame(&frame).indirect);
        }
        for (count, expected) in [(0.49999997, false), (0., true), (0.5, false), (1., false), (-1.6, true)] {
            frame.line_light_count = count;
            assert_eq!(FrameOptions::from_frame(&frame).indirect, expected, "{count}");
        }
    }
}
pub struct ProFrameGraph {
    owner: std::sync::Arc<()>,
    pub profile: ShaderProfile,
    pub trace: ProTracePass,
    direct: ProTransportPass,
    atmosphere: ProImagePass,
    output: ProImagePass,
    reflection: Option<(Option<ProTransportPass>, ProTransportPass)>,
    early_glass: Option<ProTransportPass>,
    glossy: Option<ProTransportPass>,
    indirect: Option<ProImagePass>,
    dof: Option<ProImagePass>,
    revision: u64,
    progressive_cloud_boot: bool,
    progressive_cloud_canonical: bool,
    graph_session: Option<std::sync::Arc<()>>,
}
pub struct ProFrameTargets {
    owner: std::sync::Arc<()>,
    pub primary: ProTraceTargets,
    direct: ProTransportTargets,
    _fx: wgpu::Texture,
    base_atmosphere: ProImageBindings,
    early_glass: Option<(ProTransportTargets, ProImageBindings)>,
    output: ProImageBindings,
    dof: Option<ProImageBindings>,
    reflection: Option<ReflectionTargets>,
    pub revision: u64,
    character: Option<CharacterTargets>,
    rigid: Option<RigidCompositionTargets>,
    scene: wgpu::Texture,
    focus: wgpu::Texture,
    /// Opt-in fixed-horizon limb QA: copy gbufHit0 / atmosphere in+out after atmosphere on the PNG shot frame only.
    pub(crate) limb_roi_shot: bool,
}

struct CharacterTargets {
    scene: wgpu::Texture,
    focus: wgpu::Texture,
    depth: wgpu::Texture,
}

#[cfg(test)]
impl ProFrameTargets {
    pub(crate) fn diagnostic_images(&self) -> [(&'static str, &wgpu::Texture); 2] {
        [("direct", self.direct.output()), ("atmosphere", &self._fx)]
    }
}
pub struct CharacterComposition<'a> {
    pub pass: &'a super::character_pass::CharacterPass,
    pub uniforms: &'a [f32; 128],
    pub materials: &'a super::textures::SceneTextures,
}
pub struct RigidComposition<'a> {
    pub pass: &'a super::rigid_pass::RigidPass,
    pub frame: &'a [f32; 104],
    pub color: &'a wgpu::TextureView,
    pub sampler: &'a wgpu::Sampler,
    pub plume: Option<(&'a super::rocket_plume::PlumePass, &'a super::rocket_plume::PlumeFrame)>,
}
struct RigidCompositionTargets {
    hit: wgpu::Texture,
    depth: wgpu::Texture,
}
struct ReflectionTargets {
    glass: Option<ProTransportTargets>,
    specular: ProTransportTargets,
    glossy: Option<ProTransportTargets>,
    _indirect_image: Option<wgpu::Texture>,
    indirect_specular: Option<ProImageBindings>,
    indirect_glossy: Option<ProImageBindings>,
    atmosphere_specular: ProImageBindings,
    atmosphere_glass: ProImageBindings,
    atmosphere_glossy: Option<ProImageBindings>,
    atmosphere_indirect: Option<ProImageBindings>,
}
impl ProFrameGraph {
    #[cfg(test)]
    pub(crate) fn diagnostic_output_only(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &ProFrameTargets,
    ) -> Result<(), String> {
        self.output.encode(encoder, view, &targets.output)
    }

    pub async fn new(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_with_overview_cell(device, profile, progress, false, false).await
    }

    pub(super) async fn new_with_overview_cell(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
        overview_cell: bool,
        progressive_cloud_boot: bool,
    ) -> Result<Self, String> {
        if progressive_cloud_boot && profile == ShaderProfile::WorldDryRelief {
            return Self::new_with_progressive_cloud_boot(device, profile, progress, overview_cell)
                .await;
        }
        progress.start("trace");
        // Runtime trace module choice (cell-step vs radial positive-return) is resolved inside
        // `ProTracePass::new_for_overview_cell_opt_in` from the same Windows QA env as the renderer.
        let compiled = if overview_cell && profile == ShaderProfile::WorldDryRelief {
            ProTracePass::new_for_overview_cell_opt_in(device).await
        } else {
            ProTracePass::new_for_profile(device, profile).await
        };
        let trace = match compiled {
            Ok(p) => {
                progress.ready("trace");
                p
            }
            Err(e) => {
                progress.failed("trace");
                return Err(e);
            }
        };
        let direct =
            ProTransportPass::new_reporting(device, profile, TransportKind::Direct, progress)
                .await?;
        let atmosphere =
            ProImagePass::new_reporting(device, profile, ImagePassKind::Atmosphere, progress)
                .await?;
        let output =
            ProImagePass::new_reporting(device, profile, ImagePassKind::Output, progress).await?;
        Ok(Self {
            owner: std::sync::Arc::new(()),
            profile,
            trace,
            direct,
            atmosphere,
            output,
            reflection: None,
            early_glass: None,
            glossy: None,
            indirect: None,
            dof: None,
            revision: 0,
            progressive_cloud_boot: false,
            progressive_cloud_canonical: false,
            graph_session: None,
        })
    }

    async fn new_with_progressive_cloud_boot(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
        overview_cell: bool,
    ) -> Result<Self, String> {
        progress.start("trace");
        let compiled = if overview_cell {
            ProTracePass::new_for_overview_cell_opt_in(device).await
        } else {
            ProTracePass::new_for_profile(device, profile).await
        };
        let trace = match compiled {
            Ok(p) => {
                progress.ready("trace");
                p
            }
            Err(e) => {
                progress.failed("trace");
                return Err(e);
            }
        };
        let boot_direct = ShaderProfile::progressive_cloud_boot_direct_prepare_source();
        let boot_atmosphere = ShaderProfile::progressive_cloud_boot_atmosphere_source();
        let direct = ProTransportPass::new_reporting_with_overrides(
            device,
            profile,
            TransportKind::Direct,
            progress,
            &[("directPrepare", boot_direct)],
            false,
            None,
        )
        .await?;
        let atmosphere = ProImagePass::new_reporting_with_source(
            device,
            profile,
            ImagePassKind::Atmosphere,
            progress,
            Some(boot_atmosphere),
        )
        .await?;
        let output =
            ProImagePass::new_reporting(device, profile, ImagePassKind::Output, progress).await?;
        Ok(Self {
            owner: std::sync::Arc::new(()),
            profile,
            trace,
            direct,
            atmosphere,
            output,
            reflection: None,
            early_glass: None,
            glossy: None,
            indirect: None,
            dof: None,
            revision: 0,
            progressive_cloud_boot: true,
            progressive_cloud_canonical: false,
            graph_session: None,
        })
    }

    pub fn needs_progressive_cloud_canonical(&self) -> bool {
        self.progressive_cloud_boot
            && !self.progressive_cloud_canonical
            && self.profile == ShaderProfile::WorldDryRelief
    }

    pub fn queue_progressive_cloud_canonical(progress: &ShaderProgress) -> Result<(), String> {
        progress.queue("directPrepare");
        progress.queue("atmosphere");
        Ok(())
    }

    pub(crate) fn bind_graph_session(&mut self, session: &std::sync::Arc<()>) {
        self.graph_session = Some(session.clone());
    }

    pub(crate) fn graph_session_matches(&self, session: &std::sync::Arc<()>) -> bool {
        self.graph_session
            .as_ref()
            .is_some_and(|s| std::sync::Arc::ptr_eq(s, session))
    }

    /// Opt-in QA: production trace/output with substituted Direct prepare and Atmosphere only.
    #[cfg(test)]
    #[cfg(test)]
    pub(crate) async fn new_for_indexed_shadow_qa_overrides(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
        trace_source: &str,
        direct_overrides: &[(&str, &'static str)],
        atmosphere_source: Option<&'static str>,
        output_source: Option<&'static str>,
    ) -> Result<Self, String> {
        progress.start("trace");
        let trace = match ProTracePass::new_for_qa_trace_wgsl(device, trace_source).await {
            Ok(p) => {
                progress.ready("trace");
                p
            }
            Err(e) => {
                progress.failed("trace");
                return Err(e);
            }
        };
        let direct = ProTransportPass::new_for_qa_transport_overrides(
            device,
            profile,
            TransportKind::Direct,
            progress,
            direct_overrides,
        )
        .await?;
        let atmosphere = match atmosphere_source {
            Some(source) => {
                ProImagePass::new_for_qa_atmosphere_wgsl(device, profile, source, progress).await?
            }
            None => {
                ProImagePass::new_reporting(device, profile, ImagePassKind::Atmosphere, progress)
                    .await?
            }
        };
        let output = match output_source {
            Some(source) => {
                ProImagePass::new_reporting_with_source(
                    device,
                    profile,
                    ImagePassKind::Output,
                    progress,
                    Some(source),
                )
                .await?
            }
            None => {
                ProImagePass::new_reporting(device, profile, ImagePassKind::Output, progress).await?
            }
        };
        Ok(Self {
            owner: std::sync::Arc::new(()),
            profile,
            trace,
            direct,
            atmosphere,
            output,
            reflection: None,
            early_glass: None,
            glossy: None,
            indirect: None,
            dof: None,
            revision: 0,
            progressive_cloud_boot: false,
            progressive_cloud_canonical: false,
            graph_session: None,
        })
    }

    #[cfg(test)]
    pub async fn new_for_interval_shader_qa(
        device: &wgpu::Device,
        direct_prepare: &'static str,
        atmosphere: &'static str,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        let profile = ShaderProfile::WorldDryRelief;
        progress.start("trace");
        let trace = match ProTracePass::new_for_profile(device, profile).await {
            Ok(p) => {
                progress.ready("trace");
                p
            }
            Err(e) => {
                progress.failed("trace");
                return Err(e);
            }
        };
        let direct = ProTransportPass::new_for_qa_direct_prepare_wgsl(
            device, profile, direct_prepare, progress,
        )
        .await?;
        let atmosphere = ProImagePass::new_for_qa_atmosphere_wgsl(
            device, profile, atmosphere, progress,
        )
        .await?;
        let output =
            ProImagePass::new_reporting(device, profile, ImagePassKind::Output, progress).await?;
        Ok(Self {
            owner: std::sync::Arc::new(()),
            profile,
            trace,
            direct,
            atmosphere,
            output,
            reflection: None,
            early_glass: None,
            glossy: None,
            indirect: None,
            dof: None,
            revision: 0,
            progressive_cloud_boot: false,
            progressive_cloud_canonical: false,
            graph_session: None,
        })
    }

    pub fn queue_progress(
        profile: ShaderProfile,
        kind: Option<OptionalKind>,
        progress: &ShaderProgress,
    ) -> Result<(), String> {
        let graphs = match kind {
            None => vec!["direct"],
            Some(OptionalKind::Reflections) => {
                if profile.primary_transmission() {
                    vec!["glass", "specular"]
                } else {
                    vec!["specular"]
                }
            }
            Some(OptionalKind::Glossy) => vec!["glossy"],
            Some(OptionalKind::Glass) => vec!["glass"],
            Some(OptionalKind::Specular) => vec!["specular"],
            _ => vec![],
        };
        if kind.is_none() {
            for id in ["textures", "trace"] {
                progress.queue(id);
            }
        }
        for graph in graphs {
            for stage in profile.graph(graph)?["stages"]
                .as_array()
                .ok_or("Missing stage list")?
            {
                progress.queue(stage["id"].as_str().ok_or("Missing stage ID")?);
            }
        }
        match kind {
            None => {
                progress.queue("atmosphere");
                progress.queue("output");
            }
            Some(OptionalKind::Indirect) => progress.queue("indirect"),
            Some(OptionalKind::Dof) => progress.queue("outputDof"),
            _ => {}
        }
        Ok(())
    }
    pub fn has(&self, kind: OptionalKind) -> bool {
        match kind {
            OptionalKind::Reflections | OptionalKind::Specular => self.reflection.is_some(),
            OptionalKind::Glass => self.early_glass.is_some()
                || self.reflection.as_ref().is_some_and(|(glass, _)| glass.is_some()),
            OptionalKind::Glossy => self.glossy.is_some(),
            OptionalKind::Indirect => self.indirect.is_some(),
            OptionalKind::Dof => self.dof.is_some(),
            OptionalKind::ProgressiveCloudCanonical => self.progressive_cloud_canonical,
        }
    }
    pub(super) fn take_reflections(&mut self) -> Option<OptionalPasses> {
        self.reflection.take()
            .map(|(glass, specular)| OptionalPasses::Reflections { glass, specular })
            .or_else(|| self.early_glass.take().map(OptionalPasses::Glass))
    }

    pub(super) fn reset_to_base(&mut self) {
        self.reflection = None;
        self.early_glass = None;
        self.glossy = None;
        self.indirect = None;
        self.dof = None;
        self.revision = 0;
    }

    pub(super) fn report_cached_base(&self, progress: &ShaderProgress) -> Result<(), String> {
        for id in ["trace", "atmosphere", "output"] {
            progress.ready(id);
        }
        for stage in self.profile.graph("direct")?["stages"].as_array().ok_or("Missing stage list")? {
            progress.ready(stage["id"].as_str().ok_or("Missing stage ID")?);
        }
        Ok(())
    }

    pub fn attach(&mut self, passes: OptionalPasses) -> bool {
        let mut published = true;
        match passes {
            OptionalPasses::Glass(pass) => self.early_glass = Some(pass),
            OptionalPasses::Reflections { glass, specular } => {
                let early_glass = self.early_glass.take();
                self.reflection = Some((glass.or(early_glass), specular));
            }
            OptionalPasses::Glossy(p) => self.glossy = Some(p),
            OptionalPasses::Indirect(p) => self.indirect = Some(p),
            OptionalPasses::Dof(p) => self.dof = Some(p),
            OptionalPasses::ProgressiveCloudCanonical {
                atmosphere,
                direct_prepare,
                direct_prepare_readonly,
                direct_prepare_depth,
            } => {
                if !self.needs_progressive_cloud_canonical() {
                    log::warn!("Ignored stale progressive cloud canonical publication");
                    published = false;
                } else if let Err(error) = self.direct.replace_stage_pipeline(
                    "directPrepare",
                    direct_prepare,
                    direct_prepare_readonly,
                    direct_prepare_depth,
                ) {
                    log::warn!("Progressive cloud canonical Direct prepare rejected: {error}");
                    published = false;
                } else {
                    self.atmosphere = atmosphere;
                    self.progressive_cloud_canonical = true;
                }
            }
        }
        if published {
            self.revision += 1;
        }
        published
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// QA: gameplay encode must use the same graph owner and pipeline revision.
    pub(crate) fn active_owner_matches_targets(&self, targets: &ProFrameTargets) -> bool {
        std::sync::Arc::ptr_eq(&self.owner, &targets.owner) && targets.revision == self.revision
    }
    pub fn create_targets(
        &self,
        device: &wgpu::Device,
        scene: &wgpu::Texture,
        focus: &wgpu::Texture,
    ) -> Result<ProFrameTargets, String> {
        let (width, height) = (scene.width(), scene.height());
        let primary = self.trace.create_targets(device, width, height)?;
        let direct = self.direct.create_targets(device, &primary, 128)?;
        let fx = pro_resources::image_with_usage(
            device,
            "pro-frame-effects",
            width,
            height,
            wgpu::TextureFormat::Rgba16Float,
            wgpu::TextureUsages::RENDER_ATTACHMENT,
        )?;
        let base_atmosphere =
            self.atmosphere
                .bind(device, &primary, &[(9, direct.output()), (5, &fx)])?;
        let images = [(5, &fx), (6, scene), (7, focus)];
        let output = self.output.bind(device, &primary, &images)?;
        let dof = self
            .dof
            .as_ref()
            .map(|p| p.bind(device, &primary, &images))
            .transpose()?;
        let reflection = if let Some((glass_pass, specular_pass)) = &self.reflection {
            let glass = glass_pass
                .as_ref()
                .map(|p| {
                    p.create_targets_with_inputs(device, &primary, 128, &[(4, direct.output())])
                })
                .transpose()?;
            let glass_image = glass
                .as_ref()
                .map(|g| g.output())
                .unwrap_or(direct.output());
            let specular = specular_pass.create_targets_with_inputs(
                device,
                &primary,
                128,
                &[(4, direct.output()), (8, glass_image)],
            )?;
            let glossy = self
                .glossy
                .as_ref()
                .map(|p| {
                    p.create_targets_with_inputs(device, &primary, 128, &[(9, specular.output())])
                })
                .transpose()?;
            let indirect_image = if self.indirect.is_some() {
                Some(pro_resources::image(
                    device,
                    "pro-indirect",
                    width,
                    height,
                    wgpu::TextureFormat::Rgba16Float,
                )?)
            } else {
                None
            };
            let indirect_specular =
                if let (Some(pass), Some(image)) = (&self.indirect, &indirect_image) {
                    Some(pass.bind(device, &primary, &[(8, specular.output()), (9, image)])?)
                } else {
                    None
                };
            let indirect_glossy = if let (Some(pass), Some(image), Some(gloss)) =
                (&self.indirect, &indirect_image, &glossy)
            {
                Some(pass.bind(device, &primary, &[(8, gloss.output()), (9, image)])?)
            } else {
                None
            };
            let atmosphere_specular =
                self.atmosphere
                    .bind(device, &primary, &[(9, specular.output()), (5, &fx)])?;
            let atmosphere_glass = self.atmosphere
                .bind(device, &primary, &[(9, glass_image), (5, &fx)])?;
            let atmosphere_glossy = glossy
                .as_ref()
                .map(|g| {
                    self.atmosphere
                        .bind(device, &primary, &[(9, g.output()), (5, &fx)])
                })
                .transpose()?;
            let atmosphere_indirect = indirect_image
                .as_ref()
                .map(|i| self.atmosphere.bind(device, &primary, &[(9, i), (5, &fx)]))
                .transpose()?;
            Some(ReflectionTargets {
                glass,
                specular,
                glossy,
                _indirect_image: indirect_image,
                indirect_specular,
                indirect_glossy,
                atmosphere_specular,
                atmosphere_glass,
                atmosphere_glossy,
                atmosphere_indirect,
            })
        } else {
            None
        };
        let early_glass = self.early_glass.as_ref().map(|pass| {
            let glass = pass.create_targets_with_inputs(device, &primary, 128, &[(4, direct.output())])?;
            let atmosphere = self.atmosphere.bind(device, &primary, &[(9, glass.output()), (5, &fx)])?;
            Ok::<_, String>((glass, atmosphere))
        }).transpose()?;
        Ok(ProFrameTargets {
            owner: self.owner.clone(),
            primary,
            direct,
            _fx: fx,
            base_atmosphere,
            early_glass,
            output,
            dof,
            reflection,
            revision: self.revision,
            character: None,
            rigid: None,
            scene: scene.clone(),
            focus: focus.clone(),
            limb_roi_shot: false,
        })
    }
    pub fn encode(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &mut ProFrameTargets,
        options: FrameOptions,
    ) -> Result<(), String> {
        self.encode_with_character(device, encoder, view, targets, options, None)
    }

    pub fn encode_with_character(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &mut ProFrameTargets,
        options: FrameOptions,
        character: Option<CharacterComposition<'_>>,
    ) -> Result<(), String> {
        self.encode_profiled(device, encoder, view, targets, options, character, None)
    }

    pub fn encode_profiled(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &mut ProFrameTargets,
        options: FrameOptions,
        character: Option<CharacterComposition<'_>>,
        profile: Option<&super::frame_profile::FrameProfile>,
    ) -> Result<(), String> {
        self.encode_scene_profiled(
            device, encoder, view, targets, options, character, None, profile,
        )
    }
    pub fn encode_scene_profiled(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &mut ProFrameTargets,
        options: FrameOptions,
        character: Option<CharacterComposition<'_>>,
        rigid: Option<RigidComposition<'_>>,
        profile: Option<&super::frame_profile::FrameProfile>,
    ) -> Result<(), String> {
        self.encode_scene_fog_profiled(device,encoder,view,targets,options,character,rigid,None,profile)
    }
    pub fn encode_scene_fog_profiled(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &mut ProFrameTargets,
        options: FrameOptions,
        character: Option<CharacterComposition<'_>>,
        rigid: Option<RigidComposition<'_>>,
        fog: Option<(&mut super::local_fog::LocalFog, &[f32;32])>,
        profile: Option<&super::frame_profile::FrameProfile>,
    ) -> Result<(), String> {
        if !std::sync::Arc::ptr_eq(&self.owner, &targets.owner) || targets.revision != self.revision
        {
            return Err("Pro frame targets must match graph owner and pipeline revision".into());
        }
        let rigid_view = if let Some(rigid) = &rigid {
            if targets.rigid.is_none() {
                let (width, height) = targets.primary.dimensions();
                targets.rigid = Some(RigidCompositionTargets {
                    hit: pro_resources::image(
                        device,
                        "rigid-hit-copy",
                        width,
                        height,
                        wgpu::TextureFormat::Rgba32Float,
                    )?,
                    depth: device.create_texture(&wgpu::TextureDescriptor {
                        label: Some("rigid-depth"),
                        size: wgpu::Extent3d {
                            width,
                            height,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: wgpu::TextureFormat::Depth32Float,
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                        view_formats: &[],
                    }),
                });
            }
            Some(rigid.pass.capture(
                device,
                rigid.frame,
                rigid.color,
                rigid.sampler,
                &targets.rigid.as_ref().unwrap().hit,
            )?)
        } else {
            None
        };
        self.trace.encode(encoder, view, &targets.primary)?;
        if let Some(p) = profile {
            p.stamp(encoder, 1);
        }
        self.direct
            .encode(device, encoder, view, &mut targets.direct)?;
        if let Some(p) = profile {
            p.stamp(encoder, 2);
        }
        let mut atmosphere = &targets.base_atmosphere;
        let mut atmosphere_input = targets.direct.output();
        if let (Some(pass), Some((glass, bindings))) = (&self.early_glass, &mut targets.early_glass) {
            pass.encode_profiled(device, encoder, view, glass, profile)?;
            atmosphere = bindings;
            atmosphere_input = glass.output();
        }
        if let (Some((glass_pass, specular_pass)), Some(ref mut r)) =
            (&self.reflection, &mut targets.reflection)
        {
            if let (Some(pass), Some(target)) = (glass_pass, &mut r.glass) {
                pass.encode_profiled(device, encoder, view, target, profile)?;
            }
            if let Some(p) = profile {
                p.stamp(encoder, 3);
            }
            let use_specular = options.encode_specular(self.profile.capabilities().primary_water);
            if use_specular {
                specular_pass.encode(device, encoder, view, &mut r.specular)?;
            }
            if let Some(p) = profile {
                p.stamp(encoder, 4);
            }
            let glass_image = r.glass.as_ref().map(|g| g.output()).unwrap_or(targets.direct.output());
            atmosphere = if use_specular {
                atmosphere_input = r.specular.output();
                &r.atmosphere_specular
            } else {
                atmosphere_input = glass_image;
                &r.atmosphere_glass
            };
            let use_gloss = options.glossy && self.glossy.is_some() && r.glossy.is_some();
            if use_gloss {
                self.glossy.as_ref().unwrap().encode(
                    device,
                    encoder,
                    view,
                    r.glossy.as_mut().unwrap(),
                )?;
                atmosphere = r.atmosphere_glossy.as_ref().unwrap();
                atmosphere_input = r.glossy.as_ref().unwrap().output();
            }
            if let Some(p) = profile {
                p.stamp(encoder, 5);
            }
            if options.indirect {
                if let Some(pass) = &self.indirect {
                    let bindings = if use_gloss {
                        r.indirect_glossy.as_ref()
                    } else {
                        r.indirect_specular.as_ref()
                    }
                    .ok_or("Indirect image bindings missing")?;
                    pass.encode(encoder, view, bindings)?;
                    atmosphere = r.atmosphere_indirect.as_ref().unwrap();
                    atmosphere_input = r._indirect_image.as_ref().expect("indirect image");
                }
            }
            if let Some(p) = profile {
                p.stamp(encoder, 6);
            }
        } else if let Some(p) = profile {
            for i in 3..=6 {
                p.stamp(encoder, i);
            }
        }
        self.atmosphere.encode(encoder, view, atmosphere)?;
        #[cfg(target_os = "windows")]
        if targets.limb_roi_shot {
            super::earth_descent_capture::encode_fixed_limb_roi_pro_copies(
                encoder,
                &targets.primary.textures()[0],
                atmosphere_input,
                &targets._fx,
            )?;
            targets.limb_roi_shot = false;
        }
        if let (Some(rigid), Some(captured)) = (rigid, rigid_view) {
            let inputs = targets.rigid.as_ref().unwrap();
            let hit = &targets.primary.textures()[0];
            encoder.copy_texture_to_texture(
                hit.as_image_copy(),
                inputs.hit.as_image_copy(),
                hit.size(),
            );
            let rect = view.rectangle();
            rigid.pass.encode(
                encoder,
                &captured,
                super::rigid_pass::RigidTargets {
                    color: &targets._fx,
                    hit,
                    material: &targets.primary.textures()[2],
                    depth: &inputs.depth,
                },
                [rect.offset_x, 0, rect.width, rect.height],
                true,
            )?;
            if let Some((pass,frame))=rigid.plume {
                pass.encode(device,encoder,frame,&targets._fx,hit,
                    [rect.offset_x,0,rect.width,rect.height])?;
            }
        }
        if let Some(p) = profile {
            p.stamp(encoder, 7);
        }
        if let Some(character) = character {
            // Prepare the same log-focus and pre-optical scene color used by the
            // browser visor. Copy before raster; never sample our writable MRTs.
            self.output.encode(encoder, view, &targets.output)?;
            if targets.character.is_none() {
                let (width, height) = targets.primary.dimensions();
                targets.character = Some(CharacterTargets {
                    scene: pro_resources::image(
                        device,
                        "character-scene-copy",
                        width,
                        height,
                        wgpu::TextureFormat::Rgba16Float,
                    )?,
                    focus: pro_resources::image(
                        device,
                        "character-focus-copy",
                        width,
                        height,
                        wgpu::TextureFormat::Rgba16Float,
                    )?,
                    depth: device.create_texture(&wgpu::TextureDescriptor {
                        label: Some("character-depth"),
                        size: wgpu::Extent3d {
                            width,
                            height,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: wgpu::TextureFormat::Depth32Float,
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                        view_formats: &[],
                    }),
                });
            }
            let inputs = targets.character.as_ref().unwrap();
            encoder.copy_texture_to_texture(
                targets.scene.as_image_copy(),
                inputs.scene.as_image_copy(),
                targets.scene.size(),
            );
            encoder.copy_texture_to_texture(
                targets.focus.as_image_copy(),
                inputs.focus.as_image_copy(),
                targets.focus.size(),
            );
            let scene_view = inputs.scene.create_view(&Default::default());
            let focus_view = inputs.focus.create_view(&Default::default());
            let material = character.materials;
            let frame = character.pass.bind_frame(
                device,
                character.uniforms,
                [
                    &material.character_color_view,
                    &material.character_normal_view,
                    &material.character_metallic_view,
                    &material.character_roughness_view,
                ],
                &scene_view,
                &focus_view,
            )?;
            let fx_view = targets._fx.create_view(&Default::default());
            let depth_view = inputs.depth.create_view(&Default::default());
            let attachments = [
                &fx_view,
                &targets.primary.views()[0],
                &targets.primary.views()[2],
            ]
            .map(|view| {
                Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Load,
                        store: wgpu::StoreOp::Store,
                    },
                })
            });
            let mut raster = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("pro-character-composition"),
                color_attachments: &attachments,
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &depth_view,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            let rect = view.rectangle();
            raster.set_viewport(
                rect.offset_x as f32,
                0.,
                rect.width as f32,
                rect.height as f32,
                0.,
                1.,
            );
            raster.set_scissor_rect(rect.offset_x, 0, rect.width, rect.height);
            character.pass.draw(&mut raster, &frame);
        }
        if let Some(p) = profile {
            p.stamp(encoder, 8);
        }
        if let Some((fog,frame))=fog {
            fog.encode(device,encoder,&targets._fx,&targets.primary.textures()[0],frame)?;
        }
        if options.dof && self.dof.is_some() {
            self.dof.as_ref().unwrap().encode(
                encoder,
                view,
                targets.dof.as_ref().ok_or("DOF bindings missing")?,
            )?;
        } else {
            self.output.encode(encoder, view, &targets.output)?;
        }
        if let Some(p) = profile {
            p.stamp(encoder, 9);
        }
        Ok(())
    }
}

/// Opt-in Orbit fixed-frame A/B for header-indexed character shadow BVH (`cfg(test)` only).
#[cfg(test)]
pub(crate) mod indexed_shadow_bvh_orbit_qa {
    use super::{
        ImagePassKind, OptionalKind, OptionalPasses, ProFrameGraph, ProImagePass, ProTracePass,
        ProTransportPass, ShaderProfile, ShaderProgress, TransportKind,
    };
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};

    const MANIFEST_REL: &str = "qa/world-dry-relief-indexed-shadow-bvh-manifest.json";

    pub fn orbit_indexed_shadow_bvh_ab_selected() -> bool {
        std::env::var("AIR_ORBIT_INDEXED_SHADOW_BVH_AB").as_deref() == Ok("1")
    }

    pub fn qa_shader_root() -> Result<PathBuf, String> {
        let root = std::env::var_os("AIR_NATIVE_SHADER_QA_ROOT")
            .ok_or("Set AIR_NATIVE_SHADER_QA_ROOT to the indexed-bvh-orbit profile root")?;
        let path = PathBuf::from(root);
        if !path.join(MANIFEST_REL).is_file() {
            return Err(format!(
                "Missing {MANIFEST_REL} under AIR_NATIVE_SHADER_QA_ROOT ({path:?})"
            ));
        }
        Ok(path)
    }

    pub fn narrow_gate() -> bool {
        std::env::var("AIR_ORBIT_INDEXED_SHADOW_BVH_NARROW").as_deref() == Ok("1")
    }

    fn leak_wgsl(contents: String) -> &'static str {
        Box::leak(contents.into_boxed_str())
    }

    fn read_qa_wgsl(root: &Path, rel: &str) -> Result<String, String> {
        let path = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        std::fs::read_to_string(&path).map_err(|e| format!("read {path:?}: {e}"))
    }

    fn stage_overrides_for_graph(
        profile: ShaderProfile,
        root: &Path,
        manifest: &serde_json::Value,
        graph_id: &str,
        narrow: bool,
        bucket: &mut HashMap<String, &'static str>,
    ) -> Result<usize, String> {
        if narrow && graph_id != "direct" {
            return Ok(0);
        }
        let graphs = manifest["profile"]["graphs"]
            .as_array()
            .ok_or("manifest missing profile.graphs")?;
        let graph = graphs
            .iter()
            .find(|g| g["id"].as_str() == Some(graph_id))
            .ok_or_else(|| format!("manifest missing graph {graph_id}"))?;
        let baseline = profile.graph(graph_id)?;
        let stages = graph["stages"].as_array().ok_or("missing stages")?;
        let mut loaded = 0_usize;
        for stage in stages {
            let stage_id = stage["id"].as_str().ok_or("missing stage id")?;
            let qa_file = stage["file"].as_str().ok_or("missing qa stage file")?;
            let baseline_file = baseline["stages"]
                .as_array()
                .ok_or("missing baseline stages")?
                .iter()
                .find(|s| s["id"].as_str() == Some(stage_id))
                .and_then(|s| s["file"].as_str())
                .ok_or_else(|| format!("baseline missing stage {stage_id}"))?;
            let qa_source = read_qa_wgsl(root, qa_file)?;
            let base_source = profile.source(baseline_file)?;
            if qa_source == base_source {
                continue;
            }
            bucket.insert(stage_id.to_string(), leak_wgsl(qa_source));
            loaded += 1;
        }
        Ok(loaded)
    }

    pub fn collect_stage_overrides(
        profile: ShaderProfile,
        root: &Path,
        narrow: bool,
    ) -> Result<(HashMap<String, &'static str>, usize), String> {
        let manifest: serde_json::Value = serde_json::from_str(&read_qa_wgsl(root, MANIFEST_REL)?)
            .map_err(|e| format!("manifest json: {e}"))?;
        let mut overrides = HashMap::new();
        let mut total = 0_usize;
        for graph_id in ["direct", "glass", "specular", "glossy"] {
            total += stage_overrides_for_graph(profile, root, &manifest, graph_id, narrow, &mut overrides)?;
        }
        let trace_rel = manifest["profile"]["traceFile"]
            .as_str()
            .ok_or("missing profile.traceFile")?;
        let qa_trace = read_qa_wgsl(root, trace_rel)?;
        let base_trace = profile.trace_source()?;
        if qa_trace != base_trace {
            overrides.insert("__trace__".into(), leak_wgsl(qa_trace));
            total += 1;
        }
        for pass_id in ["atmosphere", "output"] {
            if narrow {
                continue;
            }
            let passes = manifest["profile"]["passes"]
                .as_array()
                .ok_or("missing passes")?;
            let pass = passes
                .iter()
                .find(|p| p["id"].as_str() == Some(pass_id))
                .ok_or_else(|| format!("manifest missing pass {pass_id}"))?;
            let qa_file = pass["file"].as_str().ok_or("missing pass file")?;
            let qa_source = read_qa_wgsl(root, qa_file)?;
            let baseline_pass = profile.atomic_pass(pass_id)?;
            let base_file = baseline_pass["file"]
                .as_str()
                .ok_or("missing baseline pass file")?;
            let base_source = profile.source(base_file)?;
            if qa_source != base_source {
                overrides.insert(format!("__pass_{pass_id}__"), leak_wgsl(qa_source));
                total += 1;
            }
        }
        Ok((overrides, total))
    }

    fn transport_override_slice<'a>(
        overrides: &'a HashMap<String, &'static str>,
        kind: TransportKind,
    ) -> Vec<(&'a str, &'static str)> {
        let graph_id = kind.id();
        let graph_stages: Vec<String> = ShaderProfile::WorldDryRelief
            .graph(graph_id)
            .ok()
            .and_then(|g| g["stages"].as_array().cloned())
            .map(|stages| {
                stages
                    .iter()
                    .filter_map(|s| s["id"].as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        graph_stages
            .iter()
            .filter_map(|id| overrides.get_key_value(id).map(|(key, src)| (key.as_str(), *src)))
            .collect()
    }

    pub async fn compile_indexed_shadow_candidate_graph(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
        overrides: &HashMap<String, &'static str>,
    ) -> Result<ProFrameGraph, String> {
        let trace_source = overrides
            .get("__trace__")
            .copied()
            .unwrap_or_else(|| profile.trace_source().expect("trace source"));
        let mut graph = ProFrameGraph::new_for_indexed_shadow_qa_overrides(
            device,
            profile,
            progress,
            trace_source,
            &transport_override_slice(overrides, TransportKind::Direct),
            overrides.get("__pass_atmosphere__").copied(),
            overrides.get("__pass_output__").copied(),
        )
        .await?;
        graph.attach(
            compile_indexed_shadow_reflections(device, profile, progress, overrides, narrow_gate())
                .await?,
        );
        Ok(graph)
    }

    pub async fn compile_indexed_shadow_reflections(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
        overrides: &HashMap<String, &'static str>,
        narrow: bool,
    ) -> Result<OptionalPasses, String> {
        if narrow {
            return OptionalPasses::compile(device, profile, OptionalKind::Reflections, progress).await;
        }
        let glass = if profile.primary_transmission() {
            Some(
                ProTransportPass::new_for_qa_transport_overrides(
                    device,
                    profile,
                    TransportKind::Glass,
                    progress,
                    &transport_override_slice(overrides, TransportKind::Glass),
                )
                .await?,
            )
        } else {
            None
        };
        let specular = ProTransportPass::new_for_qa_transport_overrides(
            device,
            profile,
            TransportKind::Specular,
            progress,
            &transport_override_slice(overrides, TransportKind::Specular),
        )
        .await?;
        Ok(OptionalPasses::Reflections { glass, specular })
    }
}
