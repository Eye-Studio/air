//! Static rigid asset ownership; late Pro transport uses the shared browser shader.
use super::{
    rigid_pass::RigidPass,
    textures::mipmap::{mip_level_count, MipmapPass},
    uniforms::FrameState,
};
use air_physics::rocket_plume::{shade_smoke_particles_in_air, PlumeLight, SmokeAtmosphere};
use crate::{
    camera::Camera,
    math::Vec3,
    scene::{
        rigid_asset::RigidMeshAsset,
        rocket_authoring::{Render, RocketFrame},
        ActiveScene,
    },
};

fn body_relative_plume_lights(pose: &RocketFrame) -> Vec<PlumeLight> {
    let com = [pose.state[1], pose.state[2], pose.state[3]];
    pose.plume_lights
        .iter()
        .map(|light| PlumeLight {
            p0: [
                light.p0[0] + com[0],
                light.p0[1] + com[1],
                light.p0[2] + com[2],
            ],
            p1: [
                light.p1[0] + com[0],
                light.p1[1] + com[1],
                light.p1[2] + com[2],
            ],
            radius: light.radius,
            emission: light.emission,
            color: light.color,
        })
        .collect()
}

fn smoke_atmosphere_from_frame(lighting: &FrameState) -> Option<SmokeAtmosphere> {
    if lighting.enable_atmosphere > 0.5 {
        Some(SmokeAtmosphere {
            thickness_scale: lighting.atmosphere_thickness as f64,
            density: lighting.atmosphere_density as f64,
        })
    } else {
        None
    }
}

fn plume_sun_frame(lighting: &FrameState) -> ([f64; 3], f64) {
    let sun = Vec3::new(
        lighting.sun_dir[0] as f64,
        lighting.sun_dir[1] as f64,
        lighting.sun_dir[2] as f64,
    )
    .normalize();
    let intensity = if lighting.enable_sun > 0.5 {
        lighting.sun_intensity as f64
    } else {
        0.
    };
    ([sun.x, sun.y, sun.z], intensity)
}

fn rocket_ambient(lighting: &FrameState, radial_dot_sun: f64) -> [f32; 4] {
    let scale = if lighting.enable_sun > 0.5 && lighting.enable_atmosphere > 0.5 {
        let t = ((radial_dot_sun + 0.1) / 0.3).clamp(0., 1.);
        let daylight = (t * t * (3. - 2. * t)) as f32;
        (lighting.sun_intensity / 36.).clamp(0., 1.)
            * lighting.atmosphere_density.clamp(0., 1.)
            * daylight
    } else {
        0.
    };
    [0.012 * scale, 0.015 * scale, 0.02 * scale, 0.]
}

fn validate_rgba(width: u32, height: u32, bytes: usize, limit: u32, pivot: [f64; 3]) -> Result<(), String> {
    let expected = (width as usize).checked_mul(height as usize).and_then(|n| n.checked_mul(4));
    if width == 0 || height == 0 || width > limit || height > limit
        || width.checked_mul(4).is_none() || expected != Some(bytes)
        || !pivot.iter().all(|v| v.is_finite()) {
        return Err("Invalid rigid RGBA dimensions, bytes or pivot".into());
    }
    Ok(())
}

#[cfg(test)]
mod upload_tests {
    use super::{validate_rgba, AtlasSampling};
    #[test]
    fn rocket_ambient_tracks_daylight_without_night_fill() {
        let lighting = super::FrameState {
            enable_sun: 1., enable_atmosphere: 1.,
            sun_intensity: 36., atmosphere_density: 1.,
            ..Default::default()
        };
        for height in [-1., -0.2, -0.1] {
            assert_eq!(super::rocket_ambient(&lighting, height), [0.; 4]);
        }
        for height in [0.2, 0.5, 1.] {
            assert_eq!(super::rocket_ambient(&lighting, height), [0.012, 0.015, 0.02, 0.]);
        }
        for (height, daylight) in [(-0.025, 0.15625), (0.05, 0.5), (0.125, 0.84375)] {
            let actual = super::rocket_ambient(&lighting, height);
            for (value, base) in actual.into_iter().zip([0.012, 0.015, 0.02, 0.]) {
                assert!((value - base * daylight).abs() < 1e-8);
            }
        }
    }
    #[test]
    fn rocket_ambient_gates_and_clamps_sun_and_atmosphere() {
        for (sun, atmosphere, intensity, density, scale) in [
            (0., 1., 36., 1., 0.),
            (1., 0., 36., 1., 0.),
            (1., 1., 0., 1., 0.),
            (1., 1., -36., 1., 0.),
            (1., 1., 36., 0., 0.),
            (1., 1., 36., -1., 0.),
            (1., 1., 18., 0.5, 0.25),
            (1., 1., 72., 2., 1.),
        ] {
            let lighting = super::FrameState {
                enable_sun: sun, enable_atmosphere: atmosphere,
                sun_intensity: intensity, atmosphere_density: density,
                ..Default::default()
            };
            assert_eq!(super::rocket_ambient(&lighting, 1.),
                [0.012 * scale, 0.015 * scale, 0.02 * scale, 0.]);
        }
    }
    #[test]
    fn static_frame_preserves_local_precision_and_only_presented_matching_history() {
        use crate::{scene::{ActiveScene,GameSceneKind},math::Vec3,gfx::uniforms::FrameState};
        let mut scene=ActiveScene::new(GameSceneKind::Forest);
        let forest=crate::scene::forest_authoring::ForestAsset::shared().unwrap();
        let mut camera=scene.default_camera();
        let lighting=FrameState{fov:60.,enable_sun:1.,sun_dir:[0.,1.,0.],sun_intensity:36.,..Default::default()};
        let base=super::NativeRigid::static_frame(None,&forest,&camera,&scene,&lighting,512,320,false).unwrap();
        let shift=Vec3::new(1e9,-1e9,1e9);camera.pos=camera.pos.add(shift);
        if let ActiveScene::Planet(p)=&mut scene {p.body_center=p.body_center.add(shift);p.render_origin=p.render_origin.add(shift);}
        let translated=super::NativeRigid::static_frame(None,&forest,&camera,&scene,&lighting,512,320,false).unwrap();
        for (a,b) in base.iter().zip(translated) {assert!((a-b).abs()<1e-5,"{a} vs {b}");}
        camera.pos=camera.pos.add(Vec3::new(0.1,0.,0.));
        let next=super::NativeRigid::static_frame(Some(&base),&forest,&camera,&scene,&lighting,512,320,false).unwrap();
        assert_eq!(&next[80..96],&base[16..32]);assert_eq!(next[98],1.);
        assert_ne!(&next[16..32],&base[16..32]);
        for (width,reset) in [(513,false),(512,true)] {
            let fresh=super::NativeRigid::static_frame(Some(&base),&forest,&camera,&scene,&lighting,width,320,reset).unwrap();
            assert_eq!(fresh[98],0.);assert_eq!(&fresh[80..96],&fresh[16..32]);
        }
        assert!(super::NativeRigid::static_frame(None,&forest,&camera,&scene,&lighting,0,320,false).is_err());
    }
    #[test]
    fn palette_does_not_blend_neighbors_or_wrap_while_rocket_preserves_anisotropy() {
        let palette = AtlasSampling::PaletteNearest.sampler();
        assert_eq!(palette.mag_filter, wgpu::FilterMode::Nearest);
        assert_eq!(palette.min_filter, wgpu::FilterMode::Nearest);
        assert_eq!(palette.mipmap_filter, wgpu::FilterMode::Nearest);
        assert_eq!(palette.address_mode_u, wgpu::AddressMode::ClampToEdge);
        assert_eq!(palette.address_mode_v, wgpu::AddressMode::ClampToEdge);
        assert_eq!(palette.anisotropy_clamp, 1);
        let rocket = AtlasSampling::MipmappedRepeat.sampler();
        assert_eq!(rocket.mag_filter, wgpu::FilterMode::Linear);
        assert_eq!(rocket.min_filter, wgpu::FilterMode::Linear);
        assert_eq!(rocket.mipmap_filter, wgpu::FilterMode::Linear);
        assert_eq!(rocket.address_mode_u, wgpu::AddressMode::Repeat);
        assert_eq!(rocket.address_mode_v, wgpu::AddressMode::Repeat);
        assert_eq!(rocket.anisotropy_clamp, 8);
    }
    #[test]
    fn prepare_plume_cutoff_smoke_stays_opaque_with_dark_radiance_and_single_eye_subtract() {
        use crate::camera::Camera;
        use crate::scene::{rocket_authoring::RocketFrame, ActiveScene, GameSceneKind};
        use air_physics::rocket_plume::PlumeParticle;
        let scene = ActiveScene::new(GameSceneKind::Rocket);
        let radius = scene.gravity_body_radius_f64();
        let camera = Camera::at_planet_spawn(scene.render_origin());
        let eye = camera.pos.sub(scene.body_center_world());
        let lighting = super::FrameState {
            enable_sun: 0.,
            enable_atmosphere: 1.,
            atmosphere_density: 1.,
            atmosphere_thickness: 1.,
            sun_dir: [0., -1., 0.],
            sun_intensity: 36.,
            fov: 60.,
            ..Default::default()
        };
        let body = [0., radius + 8., 0.];
        let pose = RocketFrame {
            state: [1., body[0], body[1], body[2], 0., 0., 0., 0., 1., 0., 0., 0., 0., 0., 1., 0., 0., 0., 0., 0.],
            columns: [[1., 0., 0.], [0., 1., 0.], [0., 0., -1.]],
            seconds: 1.,
            fuel_kg: 1.,
            plume_particles: vec![PlumeParticle {
                position: body,
                radius: 2.,
                color: [0.55, 0.58, 0.62],
                opacity: 0.85,
                smoke: true,
            }],
            plume_lights: Vec::new(),
        };
        let mut rigid = [0f32; 104];
        rigid[0] = 1.;
        rigid[5] = 1.;
        rigid[10] = 1.;
        rigid[15] = 1.;
        let frame =
            super::NativeRigid::prepare_plume(&pose, &camera, &scene, &lighting, &rigid).unwrap();
        assert_eq!(frame.particles.len(), 1);
        let row = &frame.particles[0];
        assert_eq!(row[7], 0.85);
        assert!(row[4].abs() < 1e-6 && row[5].abs() < 1e-6 && row[6].abs() < 1e-6);
        let expected = [
            (body[0] - eye.x) as f32,
            (body[1] - eye.y) as f32,
            (body[2] - eye.z) as f32,
        ];
        assert_eq!(&row[..3], &expected);
    }

    #[test]
    fn atlas_admission_checks_dimensions_exact_bytes_and_pivot_before_gpu_work() {
        assert!(validate_rgba(8, 1, 32, 8192, [0.;3]).is_ok());
        for (w,h,n) in [(0,1,0),(8,0,0),(8,1,31),(8,1,33),(8193,1,32772),(u32::MAX,1,4)] {
            assert!(validate_rgba(w,h,n,8192,[0.;3]).is_err());
        }
        assert!(validate_rgba(8,1,32,8192,[f64::NAN,0.,0.]).is_err());
    }
}
pub struct NativeRigid {
    pub pass: RigidPass,
    pub color: wgpu::TextureView,
    pub sampler: wgpu::Sampler,
    _texture: wgpu::Texture,
    pivot: [f64; 3],
    previous: Option<[f32; 104]>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AtlasSampling {
    MipmappedRepeat,
    PaletteNearest,
}
impl AtlasSampling {
    fn sampler(self) -> wgpu::SamplerDescriptor<'static> {
        let mipmapped = self == Self::MipmappedRepeat;
        let filter = if mipmapped { wgpu::FilterMode::Linear } else { wgpu::FilterMode::Nearest };
        let address = if mipmapped { wgpu::AddressMode::Repeat } else { wgpu::AddressMode::ClampToEdge };
        wgpu::SamplerDescriptor {
            label: Some("rigid-atlas-sampler"),
            mag_filter: filter, min_filter: filter, mipmap_filter: filter,
            address_mode_u: address, address_mode_v: address,
            anisotropy_clamp: if mipmapped { 8 } else { 1 },
            ..Default::default()
        }
    }
}
impl NativeRigid {
    pub async fn load(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        spec: &Render,
    ) -> Result<Self, String> {
        let assets = crate::platform::assets::discover()?;
        let mesh = RigidMeshAsset::load(&assets.resolve(&spec.mesh)?)?;
        let mut pixels = image::open(assets.resolve(&spec.texture)?)
            .map_err(|e| e.to_string())?
            .into_rgba8();
        if pixels.width() > device.limits().max_texture_dimension_2d
            || pixels.height() > device.limits().max_texture_dimension_2d
        {
            return Err("Rigid texture exceeds device limits".into());
        }
        if spec.flip_y {
            image::imageops::flip_vertical_in_place(&mut pixels);
        }
        Self::from_rgba(device, queue, &mesh, pixels.width(), pixels.height(), &pixels, spec.pivot, AtlasSampling::MipmappedRepeat).await
    }

    /// Shared rigid upload, independent of rocket assets and plume pipelines.
    pub async fn from_rgba(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        mesh: &RigidMeshAsset,
        width: u32,
        height: u32,
        pixels: &[u8],
        pivot: [f64; 3],
        sampling: AtlasSampling,
    ) -> Result<Self, String> {
        validate_rgba(width, height, pixels.len(), device.limits().max_texture_dimension_2d, pivot)?;
        let pass = RigidPass::new(device, mesh).await?;
        let mipmapped = sampling == AtlasSampling::MipmappedRepeat;
        let format = wgpu::TextureFormat::Rgba8UnormSrgb;
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("authored-rigid-atlas"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: if mipmapped { mip_level_count(width, height)? } else { 1 },
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_DST
                | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        queue.write_texture(
            texture.as_image_copy(),
            pixels,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 4),
                rows_per_image: Some(height),
            },
            texture.size(),
        );
        if mipmapped {
            let mipmaps = MipmapPass::new_with_format(device, format).await?;
            let mut encoder = device.create_command_encoder(&Default::default());
            mipmaps.encode(device, &mut encoder, &texture)?;
            queue.submit([encoder.finish()]);
        }
        let sampler = device.create_sampler(&sampling.sampler());
        Ok(Self {
            pass,
            color: texture.create_view(&Default::default()),
            sampler,
            _texture: texture,
            pivot,
            previous: None,
        })
    }
    pub fn prepare(
        &self,
        pose: &RocketFrame,
        camera: &Camera,
        scene: &ActiveScene,
        lighting: &FrameState,
        width: u32,
        height: u32,
        reset: bool,
    ) -> Result<[f32; 104], String> {
        let vp = crate::character::frame::projection_with_far(
            camera.basis_for_scene(scene),
            lighting.fov as f64,
            width as f64 / height as f64,
            1e7,
        )?;
        let eye = camera.pos.sub(scene.body_center_world());
        let e = [eye.x, eye.y, eye.z];
        let mut model = [0f32; 16];
        for col in 0..3 {
            for axis in 0..3 {
                model[col * 4 + axis] = pose.columns[col][axis] as f32;
            }
        }
        for axis in 0..3 {
            model[12 + axis] = (pose.state[1 + axis]
                - e[axis]
                - (0..3)
                    .map(|col| pose.columns[col][axis] * self.pivot[col])
                    .sum::<f64>()) as f32;
        }
        model[15] = 1.;
        let sun = Vec3::new(
            lighting.sun_dir[0] as f64,
            lighting.sun_dir[1] as f64,
            lighting.sun_dir[2] as f64,
        )
        .normalize();
        let p = Vec3::new(pose.state[1], pose.state[2], pose.state[3]);
        let altitude = p.length() - scene.gravity_body_radius_f64();
        let b = p.dot(sun);
        let eclipsed =
            b < 0. && b * b >= altitude * (2. * scene.gravity_body_radius_f64() + altitude);
        let light = if lighting.enable_sun > 0.5 && !eclipsed {
            lighting.sun_intensity * 0.06
        } else {
            0.
        };
        let mut frame = [0f32; 104];
        frame[..16].copy_from_slice(&vp);
        frame[16..32].copy_from_slice(&model);
        frame[32..48].copy_from_slice(&model);
        frame[52..56].copy_from_slice(&[sun.x as f32, sun.y as f32, sun.z as f32, 0.65]);
        frame[56..60].copy_from_slice(&[light, light * 0.98, light * 0.94, 0.]);
        frame[60..64].copy_from_slice(&rocket_ambient(lighting, p.normalize().dot(sun)));
        let previous = self
            .previous
            .as_ref()
            .filter(|f| !reset && f[96] == width as f32 && f[97] == height as f32);
        frame[64..80].copy_from_slice(previous.map(|f| &f[..16]).unwrap_or(&vp));
        frame[80..96].copy_from_slice(previous.map(|f| &f[16..32]).unwrap_or(&model));
        frame[96..100].copy_from_slice(&[
            width as f32,
            height as f32,
            if previous.is_some() { 1. } else { 0. },
            0.,
        ]);
        if !frame.iter().all(|v| v.is_finite()) {
            return Err("Nonfinite rigid view".into());
        }
        Ok(frame)
    }
    pub fn prepare_static(
        &self, forest: &crate::scene::forest_authoring::ForestAsset,
        camera: &Camera, scene: &ActiveScene, lighting: &FrameState,
        width: u32, height: u32, reset: bool,
    ) -> Result<[f32;104],String> {
        Self::static_frame(self.previous.as_ref(),forest,camera,scene,lighting,width,height,reset)
    }
    fn static_frame(
        history: Option<&[f32;104]>, forest: &crate::scene::forest_authoring::ForestAsset,
        camera: &Camera, scene: &ActiveScene, lighting: &FrameState,
        width: u32, height: u32, reset: bool,
    ) -> Result<[f32;104],String> {
        if width==0 || height==0 {return Err("Static rigid viewport must be positive".into());}
        let vp=crate::character::frame::projection_with_far(camera.basis_for_scene(scene),lighting.fov as f64,width as f64/height as f64,1e7)?;
        let eye=camera.pos.sub(scene.body_center_world());
        let eye=[eye.x,eye.y,eye.z];
        let mut model=[0f32;16];
        for col in 0..3 { for axis in 0..3 { model[col*4+axis]=forest.axes[col][axis] as f32; } }
        for axis in 0..3 { model[12+axis]=(forest.anchor_body_relative[axis]-eye[axis]) as f32; }
        model[15]=1.;
        let sun=Vec3::new(lighting.sun_dir[0] as f64,lighting.sun_dir[1] as f64,lighting.sun_dir[2] as f64).normalize();
        let up=forest.axes[1];
        let height_sun=up[0]*sun.x+up[1]*sun.y+up[2]*sun.z;
        let sky=if lighting.enable_sun>0.5 {height_sun.max(0.) as f32} else {0.};
        let light=if lighting.enable_sun>0.5&&height_sun>0. {lighting.sun_intensity*0.06} else {0.};
        let mut frame=[0f32;104];
        frame[..16].copy_from_slice(&vp);
        frame[16..32].copy_from_slice(&model);frame[32..48].copy_from_slice(&model);
        frame[52..56].copy_from_slice(&[sun.x as f32,sun.y as f32,sun.z as f32,0.9]);
        frame[56..60].copy_from_slice(&[light,light*0.98,light*0.94,0.]);
        frame[60..64].copy_from_slice(&[0.012+sky*0.04,0.016+sky*0.05,0.02+sky*0.06,0.]);
        let previous=history.filter(|f|!reset&&f[96]==width as f32&&f[97]==height as f32);
        frame[64..80].copy_from_slice(previous.map(|f|&f[..16]).unwrap_or(&vp));
        frame[80..96].copy_from_slice(previous.map(|f|&f[16..32]).unwrap_or(&model));
        frame[96..100].copy_from_slice(&[width as f32,height as f32,if previous.is_some(){1.}else{0.},0.]);
        if !frame.iter().all(|x|x.is_finite()) {return Err("Nonfinite static rigid view".into());}
        Ok(frame)
    }
    pub fn prepare_plume(
        pose: &RocketFrame,
        camera: &Camera,
        scene: &ActiveScene,
        lighting: &FrameState,
        rigid_frame: &[f32; 104],
    ) -> Result<super::rocket_plume::PlumeFrame, String> {
        let basis = camera.basis_for_scene(scene);
        let eye = camera.pos.sub(scene.body_center_world());
        let eye_body = [eye.x, eye.y, eye.z];
        let particles = if pose.plume_particles.iter().any(|p| p.smoke) {
            let (sun, sun_intensity) = plume_sun_frame(lighting);
            shade_smoke_particles_in_air(
                &pose.plume_particles,
                &body_relative_plume_lights(pose),
                eye_body,
                scene.gravity_body_radius_f64(),
                sun,
                sun_intensity,
                smoke_atmosphere_from_frame(lighting),
            )?
        } else {
            pose.plume_particles
                .iter()
                .map(|p| {
                    let mut out = p.clone();
                    for axis in 0..3 {
                        out.position[axis] -= eye_body[axis];
                    }
                    out
                })
                .collect()
        };
        let mut frame = super::rocket_plume::PlumeFrame {
            camera: [0.; 24],
            particles: Vec::new(),
        };
        frame.camera[..16].copy_from_slice(&rigid_frame[..16]);
        frame.camera[16..19].copy_from_slice(&[
            basis.right.x as f32,
            basis.right.y as f32,
            basis.right.z as f32,
        ]);
        frame.camera[20..23].copy_from_slice(&[
            basis.up.x as f32,
            basis.up.y as f32,
            basis.up.z as f32,
        ]);
        let mut rows = Vec::new();
        for p in &particles {
            // Shared smoke shading already returns eye-relative centers.
            if p.position.iter().any(|v| v.abs() > 1e7) {
                continue;
            }
            let mut row = [0f32; 12];
            for i in 0..3 {
                row[i] = p.position[i] as f32;
                row[4 + i] = p.color[i] as f32;
            }
            row[3] = p.radius as f32;
            row[7] = p.opacity as f32;
            row[8] = if p.smoke { 1. } else { 0. };
            let vp = &frame.camera;
            let z = vp[2] * row[0] + vp[6] * row[1] + vp[10] * row[2] + vp[14];
            let w = vp[3] * row[0] + vp[7] * row[1] + vp[11] * row[2] + vp[15];
            rows.push((if w > 0. { z / w } else { f32::NEG_INFINITY }, row));
        }
        rows.sort_by(|a, b| b.0.total_cmp(&a.0));
        frame.particles = rows.into_iter().map(|(_, row)| row).collect();
        Ok(frame)
    }
    pub fn commit(&mut self, frame: [f32; 104]) {
        self.previous = Some(frame);
    }
}
