//! Shared local extinction and solar single-scattering compose, before optics.
//! No integral is implemented here. Caller packs the F64-relative ellipsoid
//! frame and submits encoders in encoding order on this device's queue.
use wgpu::util::DeviceExt;
use crate::{camera::Camera, scene::{forest_authoring::ForestAsset, ActiveScene}};
use super::uniforms::FrameState;
#[cfg(test)]
#[path = "local_fog_gpu_tests.rs"]
mod gpu_tests;

/// Browser-equivalent host packet, including its framebuffer-Y convention.
/// The scene body and forest anchor are F64 positions, never GPU world floats.
pub(crate) fn pack_forest_frame(
    forest: &ForestAsset, camera: &Camera, scene: &ActiveScene,
    lighting: &FrameState, width: u32, height: u32,
) -> Result<[f32;32], String> {
    let eye = camera.pos.sub(scene.body_center_world());
    let basis = camera.basis_for_scene(scene);
    let xyz = |p: crate::math::Vec3| [p.x,p.y,p.z];
    pack_relative_frame(forest,xyz(eye),[xyz(basis.forward),xyz(basis.right),xyz(basis.up)],lighting,width,height)
}

fn pack_relative_frame(
    forest: &ForestAsset, eye: [f64;3], directions: [[f64;3];3],
    lighting: &FrameState, width: u32, height: u32,
) -> Result<[f32;32], String> {
    let fog=&forest.fog;
    if width==0 || height==0 || width>16384 || height>16384
        || !eye.into_iter().chain(forest.anchor_body_relative).chain(fog.center)
            .chain(directions.into_iter().flatten()).all(f64::is_finite)
        || !lighting.fov.is_finite() || lighting.fov<=0. || lighting.fov>=180.
        || !lighting.enable_sun.is_finite() || !lighting.sun_intensity.is_finite()
        || !lighting.sun_dir.iter().all(|v| v.is_finite())
        || !fog.core_radius.is_finite() || fog.core_radius<0. || (fog.core_radius as f32)>=1.
        || !fog.extinction.is_finite() || fog.extinction<0.
        || !fog.radii.iter().all(|r| r.is_finite() && (*r as f32).is_normal() && *r>0.)
    { return Err("Invalid forest fog camera/frame".into()); }
    for i in 0..3 { for j in 0..3 {
        let dot: f64=(0..3).map(|k| fog.axes[i][k]*fog.axes[j][k]).sum();
        if !dot.is_finite() || (dot-if i==j {1.} else {0.}).abs()>1e-8 {
            return Err("Forest fog requires orthonormal axes".into());
        }
    }}
    if directions.iter().any(|d| (d.iter().map(|v| v*v).sum::<f64>()-1.).abs()>1e-6) {
        return Err("Forest fog requires unit camera directions".into());
    }
    // Subtract sequentially before the sole F32 conversion; forming a huge
    // absolute fog centre first can erase its small anchor-relative offset.
    let delta=std::array::from_fn::<_,3,_>(|i| (eye[i]-forest.anchor_body_relative[i])-fog.center[i]);
    let project=|v:[f64;3]| std::array::from_fn::<_,3,_>(|i|
        ((0..3).map(|k| fog.axes[i][k]*v[k]).sum::<f64>()/fog.radii[i]) as f32);
    let mut frame=[0.;32];
    for (i,v) in [0,0,width,height].into_iter().enumerate() { frame[i]=f32::from_bits(v); }
    frame[4..7].copy_from_slice(&project(delta));
    for (i,d) in directions.into_iter().enumerate() { frame[8+4*i..11+4*i].copy_from_slice(&project(d)); }
    frame[20..24].copy_from_slice(&[
        ((lighting.fov as f64).to_radians()*0.5).tan() as f32,
        fog.core_radius as f32,fog.extinction as f32,1e7,
    ]);
    if lighting.enable_sun>0.5 {
        let length=lighting.sun_dir.iter().map(|v| (*v as f64).powi(2)).sum::<f64>().sqrt();
        if length<1e-8 || lighting.sun_intensity<0. {return Err("Invalid forest solar input".into());}
        let direction=std::array::from_fn::<_,3,_>(|i|lighting.sun_dir[i] as f64/length);
        for (i,axis) in directions.iter().enumerate() {
            frame[11+i*4]=(0..3).map(|k|axis[k]*direction[k]).sum::<f64>() as f32;
        }
        frame[27]=(0..3).map(|k|fog.axes[1][k]*direction[k]).sum::<f64>() as f32;
        frame[28..31].copy_from_slice(&project(direction));frame[31]=lighting.sun_intensity;
    }
    if !frame.iter().all(|v| v.is_finite()) || frame[22]<0. || frame[20]<=0. {
        return Err("Nonfinite or overflowing forest fog packet".into());
    }
    Ok(frame)
}

pub struct LocalFog {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    scratch: Option<wgpu::Texture>,
}

#[derive(Clone, Copy)]
struct Target {
    size: wgpu::Extent3d,
    format: wgpu::TextureFormat,
    usage: wgpu::TextureUsages,
    dimension: wgpu::TextureDimension,
    samples: u32,
    mips: u32,
}
impl Target {
    fn of(texture: &wgpu::Texture) -> Self {
        Self {
            size: texture.size(), format: texture.format(), usage: texture.usage(),
            dimension: texture.dimension(), samples: texture.sample_count(),
            mips: texture.mip_level_count(),
        }
    }
}

fn validate(
    color: Target, depth: Target, frame: &[f32; 32],
    max_dimension: u32, max_workgroups: u32,
) -> Result<(), String> {
    let size = color.size;
    if size.width == 0 || size.height == 0
        || size.width > max_dimension || size.height > max_dimension
        || size.width.div_ceil(8) > max_workgroups || size.height.div_ceil(8) > max_workgroups
        || color.format != wgpu::TextureFormat::Rgba16Float
        || depth.format != wgpu::TextureFormat::Rgba32Float
        || !color.usage.contains(wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST)
        || !depth.usage.contains(wgpu::TextureUsages::TEXTURE_BINDING)
        || [color, depth].into_iter().any(|t| t.size != size
            || t.size.depth_or_array_layers != 1 || t.samples != 1 || t.mips != 1
            || t.dimension != wgpu::TextureDimension::D2)
    {
        return Err("Local fog requires matching mono single-mip HDR/metric textures and usages".into());
    }
    // The first vec4 is bit-packed u32, not numeric f32 pixel dimensions.
    let rect = std::array::from_fn::<_, 4, _>(|i| frame[i].to_bits());
    if rect != [0, 0, size.width, size.height]
        || !frame.iter().all(|x| x.is_finite())
        || frame[20] <= 0. // tan(fov/2)
        || !(0. ..1.).contains(&frame[21]) // core radius
        || frame[22] < 0. // extinction, inverse metres
        || frame[23] <= 0. // metric miss distance
        || frame[24..27].iter().any(|x| *x < 0.)
    {
        return Err("Local fog requires finite128B frame and exact full-view rectangle/optics".into());
    }
    Ok(())
}

impl LocalFog {
    pub async fn new(device: &wgpu::Device) -> Result<Self, String> {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shared-local-fog-compose"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("../../shaders/generated/local-fog-compose.wgsl").into(),
            ),
        });
        let visibility = wgpu::ShaderStages::COMPUTE;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("local-fog-compose"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0, visibility,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false,
                        min_binding_size: std::num::NonZeroU64::new(128),
                    }, count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1, visibility,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2, multisampled: false,
                    }, count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2, visibility,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2, multisampled: false,
                    }, count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3, visibility,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: wgpu::TextureFormat::Rgba16Float,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    }, count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("local-fog-compose"), bind_group_layouts: &[&layout],
            push_constant_ranges: &[],
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("local-fog-compose"), layout: Some(&pipeline_layout),
            module: &module, entry_point: Some("localFogComposeMain"),
            compilation_options: Default::default(), cache: None,
        });
        if let Some(error) = device.pop_error_scope().await {
            return Err(format!("Local fog pipeline: {error}"));
        }
        Ok(Self { pipeline, layout, scratch: None })
    }

    /// Immutable UBO for every encode. Command buffers retain views/buffers and
    /// replaced scratch textures: never explicitly destroy a pending resource.
    /// This Result covers CPU admission, not submission/device validation.
    pub fn encode(
        &mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder,
        color: &wgpu::Texture, metric_depth: &wgpu::Texture, frame: &[f32; 32],
    ) -> Result<(), String> {
        let limits = device.limits();
        validate(Target::of(color), Target::of(metric_depth), frame,
            limits.max_texture_dimension_2d, limits.max_compute_workgroups_per_dimension)?;
        if color == metric_depth {
            return Err("Local fog HDR and metric depth must be distinct".into());
        }
        let size = color.size();
        if self.scratch.as_ref().is_none_or(|t| t.size() != size) {
            self.scratch = Some(device.create_texture(&wgpu::TextureDescriptor {
                label: Some("local-fog-scratch"), size, mip_level_count: 1,
                sample_count: 1, dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba16Float,
                usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            }));
        }
        let scratch = self.scratch.as_ref().unwrap();
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("local-fog-frame"), contents: bytemuck::cast_slice(frame),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let image_view = color.create_view(&Default::default());
        let depth_view = metric_depth.create_view(&Default::default());
        let output_view = scratch.create_view(&Default::default());
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("local-fog-frame"), layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&image_view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&depth_view) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&output_view) },
            ],
        });
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("local-fog-compose"), timestamp_writes: None,
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(size.width.div_ceil(8), size.height.div_ceil(8), 1);
        }
        encoder.copy_texture_to_texture(scratch.as_image_copy(), color.as_image_copy(), size);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forest_packet_keeps_submetre_offsets_before_f32_and_matches_sky_policy() {
        let mut forest=ForestAsset::shared().unwrap();
        forest.anchor_body_relative=[1e12,-1e12,1e12];
        forest.fog.center=[0.125,0.25,-0.5];forest.fog.radii=[250.,40.,250.];
        forest.fog.axes=[[1.,0.,0.],[0.,1.,0.],[0.,0.,1.]];
        let directions=[[0.,0.,1.],[1.,0.,0.],[0.,1.,0.]];
        let mut lighting=FrameState::default();lighting.fov=80.;lighting.enable_sun=1.;
        lighting.sun_intensity=36.;lighting.sun_dir=[0.,1.,0.];
        let eye=[1e12+0.375,-1e12+2.25,1e12-0.25];
        let f=pack_relative_frame(&forest,eye,directions,&lighting,512,320).unwrap();
        assert_eq!(f[..4].iter().map(|v|v.to_bits()).collect::<Vec<_>>(),vec![0,0,512,320]);
        assert_eq!(&f[4..7],&[0.001,0.05,0.001]);
        assert_eq!(&f[8..11],&[0.,0.,0.004]);assert_eq!(&f[12..15],&[0.004,0.,0.]);
        assert_eq!(&f[24..27],&[0.,0.,0.]);
        assert_eq!(&f[28..32],&[0.,0.025,0.,36.]);
        assert_eq!((f[11],f[15],f[19],f[27]),(0.,0.,1.,1.));
        lighting.enable_sun=0.;let off=pack_relative_frame(&forest,eye,directions,&lighting,512,320).unwrap();
        assert_eq!(&off[24..32],&[0.;8]);
        lighting.enable_sun=1.;lighting.sun_dir=[0.,-1.,0.];
        let night=pack_relative_frame(&forest,eye,directions,&lighting,512,320).unwrap();
        assert_eq!(&night[24..27],&[0.,0.,0.]);
        assert_eq!((night[19],night[27]),(-1.,-1.));
        forest.fog.core_radius=f32::from_bits(0x3f7fffff) as f64;
        assert!(pack_relative_frame(&forest,eye,directions,&lighting,16384,1).is_ok());
        forest.fog.radii[0]=1e-300;
        assert!(pack_relative_frame(&forest,eye,directions,&lighting,512,320).is_err());
    }
    #[test]
    fn public_packer_preserves_world_translation_and_rejects_bad_frame_edges() {
        let forest=ForestAsset::shared().unwrap();let mut scene=ActiveScene::new(crate::scene::GameSceneKind::Forest);
        let mut camera=scene.default_camera();let lighting=FrameState::default();
        let a=pack_forest_frame(&forest,&camera,&scene,&lighting,512,320).unwrap();
        let shift=crate::math::Vec3::new(1e9,-1e9,1e9);camera.pos=camera.pos.add(shift);
        if let ActiveScene::Planet(s)=&mut scene {s.body_center=s.body_center.add(shift);}
        let b=pack_forest_frame(&forest,&camera,&scene,&lighting,512,320).unwrap();
        for i in 4..32 {assert!((a[i]-b[i]).abs()<2e-6,"lane {i}");}
        for (w,h) in [(0,320),(512,0),(16385,320)] {assert!(pack_forest_frame(&forest,&camera,&scene,&lighting,w,h).is_err());}
        let mut bad=lighting;bad.fov=180.;assert!(pack_forest_frame(&forest,&camera,&scene,&bad,512,320).is_err());
    }
    fn fixture() -> (Target, Target, [f32;32]) {
        let color = Target {
            size: wgpu::Extent3d { width: 512, height: 320, depth_or_array_layers: 1 },
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            dimension: wgpu::TextureDimension::D2, samples: 1, mips: 1,
        };
        let depth = Target { format: wgpu::TextureFormat::Rgba32Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING, ..color };
        let mut frame = [0.;32];
        for (i,v) in [0,0,512,320].into_iter().enumerate() { frame[i]=f32::from_bits(v); }
        frame[8]=1.; frame[13]=1.; frame[18]=1.;
        frame[20..24].copy_from_slice(&[0.8,0.7,0.046,1e7]);
        frame[24..27].copy_from_slice(&[0.10,0.13,0.15]);
        (color,depth,frame)
    }
    #[test]
    fn packed_full_view_and_physical_controls_admit() {
        let (c,d,f)=fixture();assert!(validate(c,d,&f,8192,65535).is_ok());
        assert_ne!(f[2],512.);assert_eq!(f[2].to_bits(),512);
        let mut zero=f;zero[22]=0.;assert!(validate(c,d,&zero,8192,65535).is_ok());
    }
    #[test]
    fn malformed_frames_reject_without_gpu_objects() {
        let (c,d,f)=fixture();
        for (i,value) in [(0,f32::from_bits(1)),(2,512.),(3,f32::from_bits(319)),
            (4,f32::NAN),(8,f32::INFINITY),(20,0.),(20,-1.),(21,1.),(21,-0.1),
            (22,-1.),(23,0.),(24,-0.1),(31,f32::NAN)] {
            let mut bad=f;bad[i]=value;assert!(validate(c,d,&bad,8192,65535).is_err(),"lane {i}");
        }
    }
    #[test]
    fn target_format_shape_usage_and_device_limits_reject() {
        let (c,d,f)=fixture();
        for bad in [Target { format:wgpu::TextureFormat::Rgba8Unorm,..c },
            Target { usage:wgpu::TextureUsages::TEXTURE_BINDING,..c },
            Target { usage:wgpu::TextureUsages::COPY_DST,..c },
            Target { samples:4,..c },Target { mips:2,..c },
            Target { dimension:wgpu::TextureDimension::D3,..c },
            Target { size:wgpu::Extent3d { depth_or_array_layers:2,..c.size },..c },
            Target { size:wgpu::Extent3d { width:0,..c.size },..c }] {
            assert!(validate(bad,d,&f,8192,65535).is_err());
        }
        assert!(validate(c,Target { format:wgpu::TextureFormat::Rgba16Float,..d },&f,8192,65535).is_err());
        assert!(validate(c,Target { usage:wgpu::TextureUsages::COPY_SRC,..d },&f,8192,65535).is_err());
        assert!(validate(c,Target { size:wgpu::Extent3d { width:511,..d.size },..d },&f,8192,65535).is_err());
        assert!(validate(c,d,&f,511,65535).is_err());
        assert!(validate(c,d,&f,8192,63).is_err());
    }
}
