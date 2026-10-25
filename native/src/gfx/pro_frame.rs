//! Native execution of the shared Pro graph; optional passes publish only when ready.
#[cfg(test)]
#[path = "pro_frame_gpu_tests.rs"]
mod gpu_tests;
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
        Ok(match kind {
            OptionalKind::Reflections => Self::Reflections {
                glass: if profile.capabilities().world_geometry {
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
    pub glossy: bool,
    pub indirect: bool,
    pub dof: bool,
}
impl FrameOptions {
    pub fn from_frame(f: &FrameState) -> Self {
        Self {
            glossy: !(f.enable_reflections < 0.5 || f.reflection_blur_method < 0.5),
            indirect: f.render_solver_mode > 0.5 && (f.line_light_count + 0.5) < 1.0,
            dof: f.dof_mode > 0.5 && f.aperture > 0.0001,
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
    glossy: Option<ProTransportPass>,
    indirect: Option<ProImagePass>,
    dof: Option<ProImagePass>,
    revision: u64,
}
pub struct ProFrameTargets {
    owner: std::sync::Arc<()>,
    pub primary: ProTraceTargets,
    direct: ProTransportTargets,
    _fx: wgpu::Texture,
    base_atmosphere: ProImageBindings,
    output: ProImageBindings,
    dof: Option<ProImageBindings>,
    reflection: Option<ReflectionTargets>,
    pub revision: u64,
}
struct ReflectionTargets {
    glass: Option<ProTransportTargets>,
    specular: ProTransportTargets,
    glossy: Option<ProTransportTargets>,
    _indirect_image: Option<wgpu::Texture>,
    indirect_specular: Option<ProImageBindings>,
    indirect_glossy: Option<ProImageBindings>,
    atmosphere_specular: ProImageBindings,
    atmosphere_glossy: Option<ProImageBindings>,
    atmosphere_indirect: Option<ProImageBindings>,
}
impl ProFrameGraph {
    pub async fn new(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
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
            owner: std::sync::Arc::new(()),
            profile,
            trace,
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
    ) -> Result<(), String> {
        let graphs = match kind {
            None => vec!["direct"],
            Some(OptionalKind::Reflections) => {
                if profile.capabilities().world_geometry {
                    vec!["glass", "specular"]
                } else {
                    vec!["specular"]
                }
            }
            Some(OptionalKind::Glossy) => vec!["glossy"],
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
        let primary = self.trace.create_targets(device, width, height)?;
        let direct = self.direct.create_targets(device, &primary, 128)?;
        let fx = pro_resources::image(
            device,
            "pro-frame-effects",
            width,
            height,
            wgpu::TextureFormat::Rgba16Float,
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
        if !std::sync::Arc::ptr_eq(&self.owner, &targets.owner) || targets.revision != self.revision
        {
            return Err("Pro frame targets must match graph owner and pipeline revision".into());
        }
        self.trace.encode(encoder, view, &targets.primary)?;
        self.direct
            .encode(device, encoder, view, &mut targets.direct)?;
        let mut atmosphere = &targets.base_atmosphere;
        if let (Some((glass_pass, specular_pass)), Some(ref mut r)) =
            (&self.reflection, &mut targets.reflection)
        {
            if let (Some(pass), Some(target)) = (glass_pass, &mut r.glass) {
                pass.encode(device, encoder, view, target)?;
            }
            specular_pass.encode(device, encoder, view, &mut r.specular)?;
            atmosphere = &r.atmosphere_specular;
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
        }
        self.atmosphere.encode(encoder, view, atmosphere)?;
        if options.dof && self.dof.is_some() {
            self.dof.as_ref().unwrap().encode(
                encoder,
                view,
                targets.dof.as_ref().ok_or("DOF bindings missing")?,
            )?;
        } else {
            self.output.encode(encoder, view, &targets.output)?;
        }
        Ok(())
    }
}
