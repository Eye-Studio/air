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
use std::sync::Arc;

use super::{
    pro_image_pass::{ImagePassKind, ProImageBindings, ProImagePass},
    pro_resources,
    pro_trace::{ProTracePass, ProTraceTargets, ProTraceView},
    pro_transport::{ProTransportPass, ProTransportTargets, TransportKind},
    shader_profile::ShaderProfile,
    shader_progress::{ProgressiveLaunchEnv, ProgressiveLaunchPolicy, ShaderProgress},
    uniforms::FrameState,
};
use crate::scene::GameSceneKind;

/// Whether optional reflection warmup should compile primary Glass stages.
pub fn compile_primary_glass_admission(
    transmission_admission_qa: bool,
    scene_kind: GameSceneKind,
    profile: ShaderProfile,
    authored_primary_transmission: bool,
) -> bool {
    if transmission_admission_qa
        && scene_kind == GameSceneKind::Rocket
        && profile == ShaderProfile::WorldDry
        && !authored_primary_transmission
    {
        return false;
    }
    profile.primary_transmission()
}

/// Optional Reflections warmup demand; QA ordinary Rocket skips when specular has no demand.
pub fn reflection_optional_demand(
    options: FrameOptions,
    profile: ShaderProfile,
    transmission_admission_qa: bool,
    admit_primary_glass: bool,
) -> bool {
    if transmission_admission_qa
        && profile == ShaderProfile::WorldDry
        && !admit_primary_glass
    {
        return options.encode_specular(profile.capabilities().primary_water);
    }
    options.needs_reflection_pipelines(profile)
}

/// Immutable optional-warmup admission captured when a reflection worker is scheduled.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OptionalAdmissionToken {
    pub admit_primary_glass: bool,
    pub epoch: u64,
}

pub fn optional_admission_token(admit_primary_glass: bool, epoch: u64) -> OptionalAdmissionToken {
    OptionalAdmissionToken {
        admit_primary_glass,
        epoch,
    }
}

pub fn optional_admission_accepts(
    job: OptionalAdmissionToken,
    current_admit_primary_glass: bool,
    current_epoch: u64,
) -> bool {
    job.admit_primary_glass == current_admit_primary_glass && job.epoch == current_epoch
}

#[cfg(test)]
mod optional_admission_lifecycle_tests {
    use super::*;

    #[derive(Debug, Default)]
    struct Slot {
        inflight: Option<OptionalAdmissionToken>,
        current_admit: bool,
        epoch: u64,
    }

    impl Slot {
        fn on_admission_change(&mut self, admit: bool) {
            if self.current_admit != admit {
                self.epoch = self.epoch.wrapping_add(1);
                self.current_admit = admit;
            }
        }

        fn schedule_if_empty(&mut self) -> bool {
            if self.inflight.is_some() {
                return false;
            }
            self.inflight = Some(optional_admission_token(self.current_admit, self.epoch));
            true
        }

        fn poll_terminal(&mut self, job: OptionalAdmissionToken) -> Option<bool> {
            let inflight = self.inflight?;
            if inflight != job {
                return None;
            }
            self.inflight = None;
            Some(optional_admission_accepts(
                job,
                self.current_admit,
                self.epoch,
            ))
        }
    }

    #[test]
    fn occupied_slot_blocks_further_optional_workers() {
        let mut slot = Slot::default();
        assert!(slot.schedule_if_empty());
        assert!(!slot.schedule_if_empty());
    }

    #[test]
    fn stale_aba_replay_discards_matching_admit_after_epoch_advances() {
        let mut slot = Slot {
            current_admit: true,
            ..Default::default()
        };
        assert!(slot.schedule_if_empty());
        let job = slot.inflight.unwrap();
        slot.on_admission_change(false);
        slot.on_admission_change(true);
        assert_eq!(slot.current_admit, true);
        assert_eq!(job.admit_primary_glass, true);
        assert_ne!(job.epoch, slot.epoch);
        assert!(!slot.schedule_if_empty());
        let accepted = slot.poll_terminal(job).unwrap();
        assert!(!accepted);
        assert!(slot.schedule_if_empty());
    }

    #[test]
    fn single_admission_flip_discards_then_frees_slot_on_terminal_poll() {
        let mut slot = Slot {
            current_admit: true,
            ..Default::default()
        };
        assert!(slot.schedule_if_empty());
        let job = slot.inflight.unwrap();
        slot.on_admission_change(false);
        assert!(!slot.schedule_if_empty());
        let accepted = slot.poll_terminal(job).unwrap();
        assert!(!accepted);
        assert!(slot.schedule_if_empty());
    }
}

/// Request-scoped preview pipelines compiled before Direct/Atmosphere on the warmup worker.
pub struct ProPreviewLaunch {
    pub profile: ShaderProfile,
    pub owner: Arc<()>,
    pub trace: ProTracePass,
    pub preview: ProImagePass,
    pub output: ProImagePass,
}

/// Separate Pro targets for trace → preview → output (no Direct/Atmosphere contamination).
pub struct ProPreviewTargets {
    owner: Arc<()>,
    primary: ProTraceTargets,
    fx: wgpu::Texture,
    preview: ProImageBindings,
    output: ProImageBindings,
}

impl ProPreviewLaunch {
    pub fn create_preview_targets(
        &self,
        device: &wgpu::Device,
        scene: &wgpu::Texture,
        focus: &wgpu::Texture,
    ) -> Result<ProPreviewTargets, String> {
        let (width, height) = (scene.width(), scene.height());
        let primary = self.trace.create_targets(device, width, height)?;
        let fx = pro_resources::image_with_usage(
            device,
            "pro-preview-effects",
            width,
            height,
            wgpu::TextureFormat::Rgba16Float,
            wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        )?;
        let lit_placeholder = &primary.textures()[3];
        let preview = self
            .preview
            .bind(device, &primary, &[(4, lit_placeholder), (5, &fx)])?;
        let output = self
            .output
            .bind(device, &primary, &[(5, &fx), (6, scene), (7, focus)])?;
        Ok(ProPreviewTargets {
            owner: self.owner.clone(),
            primary,
            fx,
            preview,
            output,
        })
    }

    pub fn encode_preview_launch(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        targets: &ProPreviewTargets,
    ) -> Result<(), String> {
        if !Arc::ptr_eq(&self.owner, &targets.owner) {
            return Err("Preview targets must match launch owner".into());
        }
        self.trace.encode(encoder, view, &targets.primary)?;
        self.preview.encode(encoder, view, &targets.preview)?;
        self.output.encode(encoder, view, &targets.output)?;
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OptionalKind {
    Reflections,
    Glossy,
    Indirect,
    Dof,
}
pub enum OptionalPasses {
    Reflections {
        glass: Option<ProTransportPass>,
        specular: ProTransportPass,
    },
    Glossy(ProTransportPass),
    Indirect(ProImagePass),
    Dof(ProImagePass),
}
impl OptionalPasses {
    pub async fn compile(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: OptionalKind,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::compile_with_admission(device, profile, kind, false, progress).await
    }

    pub async fn compile_with_admission(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: OptionalKind,
        admit_primary_glass: bool,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Ok(match kind {
            OptionalKind::Reflections => Self::Reflections {
                glass: if admit_primary_glass {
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
    fn encode_specular(self, primary_water: bool) -> bool {
        !self.skip_specular || primary_water || self.glossy || self.indirect
    }
    pub fn needs_reflection_pipelines(self, profile: ShaderProfile) -> bool {
        let caps = profile.capabilities();
        profile.primary_transmission() || self.encode_specular(caps.primary_water)
    }
}

#[cfg(test)]
pub(crate) fn optional_schedule_chain(
    options: FrameOptions,
    profile: ShaderProfile,
    graph_has: impl Fn(OptionalKind) -> bool,
    failed: &[OptionalKind],
) -> Option<OptionalKind> {
    let reflections = options.needs_reflection_pipelines(profile);
    [
        (OptionalKind::Reflections, reflections),
        (
            OptionalKind::Glossy,
            options.glossy && graph_has(OptionalKind::Reflections),
        ),
        (
            OptionalKind::Indirect,
            options.indirect && graph_has(OptionalKind::Reflections),
        ),
        (OptionalKind::Dof, options.dof),
    ]
    .into_iter()
    .find(|(kind, enabled)| {
        *enabled && !graph_has(*kind) && !failed.iter().any(|failed| failed == kind)
    })
    .map(|(kind, _)| kind)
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
        assert!(off.needs_reflection_pipelines(ShaderProfile::WorldDryRelief));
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
    fn preview_contract_uses_effects_layout_slot_five() {
        let bindings = pro_resources::image_bindings("preview").unwrap();
        assert_eq!(
            bindings.iter().map(|b| b.binding).collect::<Vec<_>>(),
            [0, 1, 2, 3, 4, 5]
        );
        assert_eq!(bindings.iter().filter(|b| b.binding == 5).count(), 1);
        let slot = |binding: u32| {
            bindings
                .iter()
                .find(|b| b.binding == binding)
                .unwrap_or_else(|| panic!("missing binding {binding}"))
        };
        assert_eq!(slot(0).format, wgpu::TextureFormat::Rgba32Float);
        assert_eq!(slot(0).access, wgpu::StorageTextureAccess::ReadOnly);
        for binding in 1..=4 {
            let spec = slot(binding);
            assert_eq!(spec.format, wgpu::TextureFormat::Rgba16Float, "{binding}");
            assert_eq!(
                spec.access,
                wgpu::StorageTextureAccess::ReadOnly,
                "{binding}"
            );
        }
        assert_eq!(slot(5).format, wgpu::TextureFormat::Rgba16Float);
        assert_eq!(slot(5).access, wgpu::StorageTextureAccess::WriteOnly);
    }

    #[test]
    fn progressive_queue_orders_preview_before_direct_stages() {
        let canonical = ShaderProgress::default();
        ProFrameGraph::queue_progress(
            ShaderProfile::WorldDry,
            None,
            &canonical,
            ProgressiveLaunchPolicy::DISABLED,
        )
        .unwrap();
        let ids = canonical.rows().into_iter().map(|r| r.id).collect::<Vec<_>>();
        assert!(!ids.iter().any(|id| id == "preview"));
        let output = ids.iter().position(|id| id == "output").unwrap();
        let direct = ids.iter().position(|id| id == "directPrepare").unwrap();
        assert!(direct < output);
        let progressive = ShaderProgress::default();
        let policy = ProgressiveLaunchPolicy::resolve(
            wgpu::Backend::Dx12,
            ShaderProfile::WorldDry,
            true,
            ProgressiveLaunchEnv::ForceOn,
        );
        ProFrameGraph::queue_progress(ShaderProfile::WorldDry, None, &progressive, policy)
            .unwrap();
        let ids = progressive
            .rows()
            .into_iter()
            .map(|r| r.id)
            .collect::<Vec<_>>();
        let preview = ids.iter().position(|id| id == "preview").unwrap();
        let output = ids.iter().position(|id| id == "output").unwrap();
        let direct = ids.iter().position(|id| id == "directPrepare").unwrap();
        assert!(preview < direct && output < direct);
        assert_eq!(ids.iter().filter(|id| *id == "output").count(), 1);
    }

    #[test]
    fn forest_reflection_progress_does_not_queue_unowned_glass() {
        let progress = ShaderProgress::default();
        ProFrameGraph::queue_progress(
            ShaderProfile::Forest,
            Some(OptionalKind::Reflections),
            &progress,
            ProgressiveLaunchPolicy::DISABLED,
        )
        .unwrap();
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
    owner: Arc<()>,
    pub profile: ShaderProfile,
    progressive_launch: Option<Arc<ProPreviewLaunch>>,
    trace: Option<ProTracePass>,
    preview: Option<ProImagePass>,
    direct: ProTransportPass,
    atmosphere: ProImagePass,
    output: ProImagePass,
    reflection: Option<(Option<ProTransportPass>, ProTransportPass)>,
    glossy: Option<ProTransportPass>,
    indirect: Option<ProImagePass>,
    dof: Option<ProImagePass>,
    revision: u64,
}
pub struct ProFrameTargets {
    owner: Arc<()>,
    pub primary: ProTraceTargets,
    direct: ProTransportTargets,
    _fx: wgpu::Texture,
    base_atmosphere: ProImageBindings,
    output: ProImageBindings,
    dof: Option<ProImageBindings>,
    reflection: Option<ReflectionTargets>,
    pub revision: u64,
    character: Option<CharacterTargets>,
    rigid: Option<RigidCompositionTargets>,
    scene: wgpu::Texture,
    focus: wgpu::Texture,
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
    pub fn trace(&self) -> &ProTracePass {
        self.progressive_launch
            .as_ref()
            .map(|launch| &launch.trace)
            .or_else(|| self.trace.as_ref())
            .expect("Pro graph missing trace pass")
    }

    async fn compile_trace(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
    ) -> Result<ProTracePass, String> {
        progress.check_cancelled()?;
        progress.start("trace");
        match ProTracePass::new_for_profile(device, profile).await {
            Ok(pass) => {
                progress.ready("trace");
                Ok(pass)
            }
            Err(error) => {
                progress.failed("trace");
                Err(error)
            }
        }
    }

    pub async fn compile_preview_launch(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
    ) -> Result<ProPreviewLaunch, String> {
        let owner = Arc::new(());
        let trace = Self::compile_trace(device, profile, progress).await?;
        let preview = ProImagePass::new_reporting_owned(
            device,
            profile,
            ImagePassKind::Preview,
            progress,
            owner.clone(),
        )
        .await
        .map_err(|error| {
            progress.failed("preview");
            error
        })?;
        let output = ProImagePass::new_reporting_owned(
            device,
            profile,
            ImagePassKind::Output,
            progress,
            owner.clone(),
        )
        .await
        .map_err(|error| {
            progress.failed("output");
            error
        })?;
        Ok(ProPreviewLaunch {
            profile,
            owner,
            trace,
            preview,
            output,
        })
    }

    pub async fn finish_progressive_launch(
        device: &wgpu::Device,
        preview: Arc<ProPreviewLaunch>,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        progress.check_cancelled()?;
        let direct = ProTransportPass::new_reporting(
            device,
            preview.profile,
            TransportKind::Direct,
            progress,
        )
        .await?;
        let atmosphere = ProImagePass::new_reporting_owned(
            device,
            preview.profile,
            ImagePassKind::Atmosphere,
            progress,
            preview.owner.clone(),
        )
        .await?;
        Ok(Self {
            owner: preview.owner.clone(),
            profile: preview.profile,
            progressive_launch: Some(preview.clone()),
            trace: None,
            preview: Some(preview.preview.clone()),
            direct,
            atmosphere,
            output: preview.output.clone(),
            reflection: None,
            glossy: None,
            indirect: None,
            dof: None,
            revision: 0,
        })
    }

    pub fn preview_launch(&self) -> Option<Arc<ProPreviewLaunch>> {
        self.progressive_launch.clone()
    }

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
        progress.check_cancelled()?;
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
        let direct =
            ProTransportPass::new_reporting(device, profile, TransportKind::Direct, progress)
                .await?;
        let atmosphere =
            ProImagePass::new_reporting(device, profile, ImagePassKind::Atmosphere, progress)
                .await?;
        let output =
            ProImagePass::new_reporting(device, profile, ImagePassKind::Output, progress).await?;
        Ok(Self {
            owner: Arc::new(()),
            profile,
            progressive_launch: None,
            trace: Some(trace),
            preview: None,
            direct,
            atmosphere,
            output,
            reflection: None,
            glossy: None,
            indirect: None,
            dof: None,
            revision: 0,
        })
    }
    pub fn queue_progress(
        profile: ShaderProfile,
        kind: Option<OptionalKind>,
        progress: &ShaderProgress,
        policy: ProgressiveLaunchPolicy,
    ) -> Result<(), String> {
        Self::queue_progress_with_admission(profile, kind, false, progress, policy)
    }

    pub fn queue_progress_with_admission(
        profile: ShaderProfile,
        kind: Option<OptionalKind>,
        admit_primary_glass: bool,
        progress: &ShaderProgress,
        policy: ProgressiveLaunchPolicy,
    ) -> Result<(), String> {
        let graphs = match kind {
            None => vec!["direct"],
            Some(OptionalKind::Reflections) => {
                if admit_primary_glass {
                    vec!["glass", "specular"]
                } else {
                    vec!["specular"]
                }
            }
            Some(OptionalKind::Glossy) => vec!["glossy"],
            _ => vec![],
        };
        let progressive = kind.is_none() && policy.compile_progressive_core;
        if kind.is_none() {
            for id in ["textures", "trace"] {
                progress.queue(id);
            }
            if progressive {
                for id in ["preview", "output"] {
                    progress.queue(id);
                }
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
                if !progressive {
                    progress.queue("output");
                }
            }
            Some(OptionalKind::Indirect) => progress.queue("indirect"),
            Some(OptionalKind::Dof) => progress.queue("outputDof"),
            _ => {}
        }
        Ok(())
    }
    pub fn has(&self, kind: OptionalKind) -> bool {
        match kind {
            OptionalKind::Reflections => self.reflection.is_some(),
            OptionalKind::Glossy => self.glossy.is_some(),
            OptionalKind::Indirect => self.indirect.is_some(),
            OptionalKind::Dof => self.dof.is_some(),
        }
    }
    pub fn attach(&mut self, passes: OptionalPasses) {
        match passes {
            OptionalPasses::Reflections { glass, specular } => {
                self.reflection = Some((glass, specular))
            }
            OptionalPasses::Glossy(p) => self.glossy = Some(p),
            OptionalPasses::Indirect(p) => self.indirect = Some(p),
            OptionalPasses::Dof(p) => self.dof = Some(p),
        };
        self.revision += 1;
    }
    pub fn clear_optional(&mut self, kind: OptionalKind) {
        match kind {
            OptionalKind::Reflections => self.reflection = None,
            OptionalKind::Glossy => self.glossy = None,
            OptionalKind::Indirect => self.indirect = None,
            OptionalKind::Dof => self.dof = None,
        }
        self.revision += 1;
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }
    pub fn create_targets(
        &self,
        device: &wgpu::Device,
        scene: &wgpu::Texture,
        focus: &wgpu::Texture,
    ) -> Result<ProFrameTargets, String> {
        let (width, height) = (scene.width(), scene.height());
        let primary = self.trace().create_targets(device, width, height)?;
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
        Ok(ProFrameTargets {
            owner: self.owner.clone(),
            primary,
            direct,
            _fx: fx,
            base_atmosphere,
            output,
            dof,
            reflection,
            revision: self.revision,
            character: None,
            rigid: None,
            scene: scene.clone(),
            focus: focus.clone(),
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
        self.trace().encode(encoder, view, &targets.primary)?;
        if let Some(p) = profile {
            p.stamp(encoder, 1);
        }
        self.direct
            .encode(device, encoder, view, &mut targets.direct)?;
        if let Some(p) = profile {
            p.stamp(encoder, 2);
        }
        let mut atmosphere = &targets.base_atmosphere;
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
            atmosphere = if use_specular { &r.atmosphere_specular } else { &r.atmosphere_glass };
            let use_gloss = options.glossy && self.glossy.is_some() && r.glossy.is_some();
            if use_gloss {
                self.glossy.as_ref().unwrap().encode(
                    device,
                    encoder,
                    view,
                    r.glossy.as_mut().unwrap(),
                )?;
                atmosphere = r.atmosphere_glossy.as_ref().unwrap();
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
