//! Static rigid asset ownership; late Pro transport uses the shared browser shader.
use super::{
    rigid_pass::RigidPass,
    textures::mipmap::{mip_level_count, MipmapPass},
    uniforms::FrameState,
};
use crate::{
    camera::Camera,
    math::Vec3,
    scene::{
        rigid_asset::RigidMeshAsset,
        rocket_authoring::{Render, RocketFrame},
        ActiveScene,
    },
};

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

#[cfg(test)]
mod upload_tests {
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
}
pub struct NativeRigid {
    pub pass: RigidPass,
    pub plume: super::rocket_plume::PlumePass,
    pub color: wgpu::TextureView,
    pub sampler: wgpu::Sampler,
    _texture: wgpu::Texture,
    pivot: [f64; 3],
    previous: Option<[f32; 104]>,
}
impl NativeRigid {
    pub async fn load(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        spec: &Render,
        progress: &super::shader_progress::ShaderProgress,
    ) -> Result<Self, String> {
        let assets = crate::platform::assets::discover()?;
        let mesh = RigidMeshAsset::load(&assets.resolve(&spec.mesh)?)?;
        let pass = RigidPass::new(device, &mesh).await?;
        progress.start("rocketPlume");
        let plume = match super::rocket_plume::PlumePass::new(device).await {
            Ok(pass) => {progress.ready("rocketPlume");pass},
            Err(error) => {progress.failed("rocketPlume");return Err(error)},
        };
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
        let format = wgpu::TextureFormat::Rgba8UnormSrgb;
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("authored-rigid-atlas"),
            size: wgpu::Extent3d {
                width: pixels.width(),
                height: pixels.height(),
                depth_or_array_layers: 1,
            },
            mip_level_count: mip_level_count(pixels.width(), pixels.height())?,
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
            &pixels,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(pixels.width() * 4),
                rows_per_image: Some(pixels.height()),
            },
            texture.size(),
        );
        let mipmaps = MipmapPass::new_with_format(device, format).await?;
        let mut encoder = device.create_command_encoder(&Default::default());
        mipmaps.encode(device, &mut encoder, &texture)?;
        queue.submit([encoder.finish()]);
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("rigid-atlas-anisotropic"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            anisotropy_clamp: 8,
            ..Default::default()
        });
        Ok(Self {
            pass,
            plume,
            color: texture.create_view(&Default::default()),
            sampler,
            _texture: texture,
            pivot: spec.pivot,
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
    pub fn prepare_plume(
        &self,
        pose: &RocketFrame,
        camera: &Camera,
        scene: &ActiveScene,
        rigid_frame: &[f32; 104],
    ) -> Result<super::rocket_plume::PlumeFrame, String> {
        let basis = camera.basis_for_scene(scene);
        let eye = camera.pos.sub(scene.body_center_world());
        let origin = [eye.x, eye.y, eye.z];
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
        for p in &pose.plume_particles {
            let relative = std::array::from_fn::<_, 3, _>(|i| p.position[i] - origin[i]);
            // Out-of-view distant emitters must not overflow the local render packet.
            if relative.iter().any(|v| v.abs() > 1e7) {
                continue;
            }
            let mut row = [0f32; 12];
            for i in 0..3 {
                row[i] = relative[i] as f32;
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
