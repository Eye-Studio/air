//! Shared non-tiled compute passes, with exact browser RHI image contracts.
use super::shader_progress::ShaderProgress;
use super::{
    pipelines::create_scene_bind_group_layout_with_relief,
    pro_resources::{self, ImageBinding},
    pro_trace::{ProTraceTargets, ProTraceView},
    shader_profile::ShaderProfile,
};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImagePassKind {
    Resolve,
    Indirect,
    Atmosphere,
    Output,
    OutputDof,
}
impl ImagePassKind {
    pub fn id(self) -> &'static str {
        match self {
            Self::Resolve => "resolve",
            Self::Indirect => "indirect",
            Self::Atmosphere => "atmosphere",
            Self::Output => "output",
            Self::OutputDof => "outputDof",
        }
    }
}
pub struct ProImagePass {
    owner: Arc<()>,
    profile: ShaderProfile,
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    specs: Vec<ImageBinding>,
}
pub struct ProImageBindings {
    owner: Arc<()>,
    group: wgpu::BindGroup,
    width: u32,
    height: u32,
}
impl ProImagePass {
    pub async fn new(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: ImagePassKind,
    ) -> Result<Self, String> {
        Self::new_reporting(device, profile, kind, &ShaderProgress::default()).await
    }
    pub async fn new_reporting(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: ImagePassKind,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_reporting_with_source(device, profile, kind, progress, None).await
    }

    /// Progressive boot atmosphere replacement with canonical shipping module (layout identity preserved).
    pub async fn compile_canonical_atmosphere_reporting(
        device: &wgpu::Device,
        profile: ShaderProfile,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_reporting(device, profile, ImagePassKind::Atmosphere, progress).await
    }

    /// Opt-in QA only: production bindings with an alternate atmosphere module.
    #[cfg(test)]
    pub async fn new_for_qa_atmosphere_wgsl(
        device: &wgpu::Device,
        profile: ShaderProfile,
        source: &'static str,
        progress: &ShaderProgress,
    ) -> Result<Self, String> {
        Self::new_reporting_with_source(
            device,
            profile,
            ImagePassKind::Atmosphere,
            progress,
            Some(source),
        )
        .await
    }

    pub(crate) async fn new_reporting_with_source(
        device: &wgpu::Device,
        profile: ShaderProfile,
        kind: ImagePassKind,
        progress: &ShaderProgress,
        override_source: Option<&'static str>,
    ) -> Result<Self, String> {
        let meta = profile.atomic_pass(kind.id())?;
        let source = match override_source {
            Some(source) => source,
            None => profile.source(meta["file"].as_str().ok_or("Missing image pass source")?)?,
        };
        let entry = meta["entryPoint"]
            .as_str()
            .ok_or("Missing image pass entry")?;
        let specs = pro_resources::image_bindings(kind.id())?;
        if !device
            .features()
            .contains(wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES)
            || device.limits().max_storage_textures_per_shader_stage < specs.len() as u32
        {
            return Err("Device cannot bind shared Pro images".into());
        }
        let start = std::time::Instant::now();
        progress.start(kind.id());
        log::info!("compiling {} profile={}", kind.id(), profile.id());
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let scene = create_scene_bind_group_layout_with_relief(
            device,
            wgpu::ShaderStages::COMPUTE,
            profile.capabilities().global_relief,
        );
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some(kind.id()),
            entries: &pro_resources::layout_entries(&specs),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some(kind.id()),
            bind_group_layouts: &[&scene, &layout],
            push_constant_ranges: &[],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(kind.id()),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(kind.id()),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        });
        if let Some(error) = device.pop_error_scope().await {
            progress.failed(kind.id());
            return Err(format!("{}: {error}", kind.id()));
        }
        progress.ready(kind.id());
        log::info!(
            "ready {} ({:.0}ms)",
            kind.id(),
            start.elapsed().as_secs_f64() * 1000.0
        );
        Ok(Self {
            owner: Arc::new(()),
            profile,
            pipeline,
            layout,
            specs,
        })
    }
    pub fn bind(
        &self,
        device: &wgpu::Device,
        primary: &ProTraceTargets,
        images: &[(u32, &wgpu::Texture)],
    ) -> Result<ProImageBindings, String> {
        let group = pro_resources::bind_images(device, &self.layout, &self.specs, primary, images)?;
        let (width, height) = primary.dimensions();
        Ok(ProImageBindings {
            owner: self.owner.clone(),
            group,
            width,
            height,
        })
    }
    pub fn encode(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProTraceView,
        bindings: &ProImageBindings,
    ) -> Result<(), String> {
        if !Arc::ptr_eq(&self.owner, &bindings.owner) {
            return Err("Image bindings belong to another pass owner".into());
        }
        self.profile.validate(view.requirements())?;
        if !self.profile.capabilities().primary_water && view.water_mutable() {
            return Err("Water-free image pass requires a water-free scene owner".into());
        }
        let rect = view.rectangle();
        rect.validate(bindings.width, bindings.height)?;
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("pro-image-pass"),
            timestamp_writes: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, view.scene_bind_group(), &[]);
        pass.set_bind_group(1, &bindings.group, &[]);
        pass.dispatch_workgroups(rect.width.div_ceil(8), rect.height.div_ceil(8), 1);
        Ok(())
    }
}
