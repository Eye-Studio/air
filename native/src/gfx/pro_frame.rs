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
    Glass,
    Specular,
    Glossy,
    Indirect,
    Dof,
}
pub enum OptionalPasses {
    Glass(ProTransportPass),
    Specular(ProTransportPass),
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
            OptionalKind::Glass => Self::Glass(
                ProTransportPass::new_reporting(device, profile, TransportKind::Glass, progress)
                    .await?,
            ),
            OptionalKind::Specular => Self::Specular(
                ProTransportPass::new_reporting(device, profile, TransportKind::Specular, progress)
                    .await?,
            ),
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

pub fn next_optional_kind(
    world: bool,
    reflections: bool,
    options: FrameOptions,
    has: impl Fn(OptionalKind) -> bool,
    failed: impl Fn(OptionalKind) -> bool,
) -> Option<OptionalKind> {
    [
        (OptionalKind::Glass, world),
        (
            OptionalKind::Specular,
            reflections && (!world || has(OptionalKind::Glass)),
        ),
        (
            OptionalKind::Glossy,
            options.glossy && has(OptionalKind::Specular),
        ),
        (
            OptionalKind::Indirect,
            options.indirect && has(OptionalKind::Specular),
        ),
        (OptionalKind::Dof, options.dof),
    ]
    .into_iter()
    .find_map(|(kind, needed)| (needed && !has(kind) && !failed(kind)).then_some(kind))
}

#[cfg(test)]
mod publication_tests {
    use super::*;
    #[test]
    fn glass_publishes_before_specular_and_failed_specular_does_not_block_dof() {
        let options = FrameOptions {
            glossy: true,
            indirect: true,
            dof: true,
        };
        assert_eq!(
            next_optional_kind(true, true, options, |_| false, |_| false),
            Some(OptionalKind::Glass)
        );
        let glass_ready = |kind| kind == OptionalKind::Glass;
        assert_eq!(
            next_optional_kind(true, true, options, glass_ready, |_| false),
            Some(OptionalKind::Specular)
        );
        assert_eq!(
            next_optional_kind(true, true, options, glass_ready, |kind| kind
                == OptionalKind::Specular),
            Some(OptionalKind::Dof)
        );
    }
    #[test]
    fn world_glass_survives_reflections_off_and_failed_glass_is_not_retried() {
        assert_eq!(
            next_optional_kind(true, false, FrameOptions::default(), |_| false, |_| false),
            Some(OptionalKind::Glass)
        );
        assert_eq!(
            next_optional_kind(
                true,
                true,
                FrameOptions::default(),
                |_| false,
                |kind| kind == OptionalKind::Glass
            ),
            None
        );
    }
    #[test]
    fn lab_skips_glass_and_dependent_features_wait_for_specular() {
        let options = FrameOptions {
            glossy: true,
            indirect: true,
            dof: false,
        };
        assert_eq!(
            next_optional_kind(false, true, options, |_| false, |_| false),
            Some(OptionalKind::Specular)
        );
        assert_eq!(
            next_optional_kind(false, false, options, |_| false, |_| false),
            None
        );
        assert_eq!(
            next_optional_kind(
                false,
                true,
                options,
                |kind| kind == OptionalKind::Specular,
                |_| false
            ),
            Some(OptionalKind::Glossy)
        );
    }
    #[test]
    fn glass_progress_is_not_a_specular_readiness_claim() {
        let progress = ShaderProgress::default();
        ProFrameGraph::queue_progress(
            ShaderProfile::WorldDry,
            Some(OptionalKind::Glass),
            &progress,
        )
        .unwrap();
        assert!(!progress.rows().is_empty());
        assert!(progress
            .rows()
            .iter()
            .all(|row| row.id.starts_with("glass") && row.state == "waiting"));
        ProFrameGraph::queue_progress(
            ShaderProfile::WorldDry,
            Some(OptionalKind::Specular),
            &progress,
        )
        .unwrap();
        assert!(progress
            .rows()
            .iter()
            .any(|row| row.id == "specularPrepare"));
    }
}
pub struct ProFrameGraph {
    owner: std::sync::Arc<()>,
    pub profile: ShaderProfile,
    pub trace: ProTracePass,
    direct: ProTransportPass,
    atmosphere: ProImagePass,
    output: ProImagePass,
    glass: Option<ProTransportPass>,
    specular: Option<ProTransportPass>,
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
    glass: Option<ProTransportTargets>,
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
    pub plume: Option<(
        &'a super::rocket_plume::PlumePass,
        &'a super::rocket_plume::PlumeFrame,
    )>,
}
struct RigidCompositionTargets {
    hit: wgpu::Texture,
    depth: wgpu::Texture,
}
struct ReflectionTargets {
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
            glass: None,
            specular: None,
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
            Some(OptionalKind::Glass) => vec!["glass"],
            Some(OptionalKind::Specular) => vec!["specular"],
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
            OptionalKind::Glass => self.glass.is_some(),
            OptionalKind::Specular => self.specular.is_some(),
            OptionalKind::Glossy => self.glossy.is_some(),
            OptionalKind::Indirect => self.indirect.is_some(),
            OptionalKind::Dof => self.dof.is_some(),
        }
    }
    pub fn attach(&mut self, passes: OptionalPasses) {
        match passes {
            OptionalPasses::Glass(p) => self.glass = Some(p),
            OptionalPasses::Specular(p) => self.specular = Some(p),
            OptionalPasses::Glossy(p) => self.glossy = Some(p),
            OptionalPasses::Indirect(p) => self.indirect = Some(p),
            OptionalPasses::Dof(p) => self.dof = Some(p),
        };
        self.revision += 1;
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }
    pub fn publication_owner(&self) -> std::sync::Arc<()> {
        self.owner.clone()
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
        let glass = self
            .glass
            .as_ref()
            .map(|p| p.create_targets_with_inputs(device, &primary, 128, &[(4, direct.output())]))
            .transpose()?;
        let glass_image = glass
            .as_ref()
            .map(|g| g.output())
            .unwrap_or(direct.output());
        let base_atmosphere =
            self.atmosphere
                .bind(device, &primary, &[(9, glass_image), (5, &fx)])?;
        let images = [(5, &fx), (6, scene), (7, focus)];
        let output = self.output.bind(device, &primary, &images)?;
        let dof = self
            .dof
            .as_ref()
            .map(|p| p.bind(device, &primary, &images))
            .transpose()?;
        let reflection = if let Some(specular_pass) = &self.specular {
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
            glass,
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
        if let (Some(pass), Some(target)) = (&self.glass, &mut targets.glass) {
            pass.encode_profiled(device, encoder, view, target, profile)?;
        }
        if let Some(p) = profile {
            p.stamp(encoder, 3);
        }
        if let (Some(specular_pass), Some(ref mut r)) = (&self.specular, &mut targets.reflection) {
            specular_pass.encode(device, encoder, view, &mut r.specular)?;
            if let Some(p) = profile {
                p.stamp(encoder, 4);
            }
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
            for i in 4..=6 {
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
            if let Some((pass, frame)) = rigid.plume {
                pass.encode(
                    device,
                    encoder,
                    frame,
                    &targets._fx,
                    hit,
                    [rect.offset_x, 0, rect.width, rect.height],
                )?;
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
