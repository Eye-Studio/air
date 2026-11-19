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
        // Production static frame path never consults visibility companions / drawRanges.
        let (vp, model) = super::NativeRigid::static_frame_matrices(&base);
        assert!(vp.iter().all(|v| v.is_finite()) && model.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn qa_hierarchy_color_ranges_cover_flat_oracle_on_toy_companion() {
        use crate::scene::forest_authoring::{
            forest_visible_ranges_cover, ForestVisibilityCompanion, FOREST_VISIBLE_MAX_RANGES,
        };
        let companion = ForestVisibilityCompanion::parse(
            &serde_json::json!({
                "schema_version": 1,
                "source": "engine/render/forest-visible-ranges.mjs",
                "bounds_mode": "authored",
                "culling_active": false,
                "index_count": 18,
                "unit_count": 2,
                "max_leaf_units": 1,
                "units": [
                    {"kind":"tree","first_index":0,"index_count":9,"bounds_min":[0.0,0.0,0.0],"bounds_max":[1.0,2.0,1.0]},
                    {"kind":"grass","first_index":9,"index_count":9,"bounds_min":[1.0,0.0,0.0],"bounds_max":[2.0,1.0,1.0]}
                ],
                "hierarchy": {
                    "root": 0, "node_count": 3, "leaf_count": 2, "order": [0, 1],
                    "min_x": [0.0, 0.0, 1.0], "min_y": [0.0, 0.0, 0.0], "min_z": [0.0, 0.0, 0.0],
                    "max_x": [2.0, 1.0, 2.0], "max_y": [2.0, 2.0, 1.0], "max_z": [1.0, 1.0, 1.0],
                    "left": [1, -1, -1], "right": [2, -1, -1], "first": [0, 0, 1], "count": [2, 1, 1],
                    "bake_ms": 0.01
                }
            })
            .to_string(),
        )
        .unwrap();
        let mut frame = [0f32; 104];
        frame[0] = 1.;
        frame[5] = 1.;
        frame[10] = 0.1;
        frame[14] = 0.5;
        frame[15] = 1.;
        frame[16] = 1.;
        frame[21] = 1.;
        frame[26] = 1.;
        frame[31] = 1.;
        let mut scratch = companion.create_scratch();
        let selected = super::NativeRigid::qa_hierarchy_color_ranges(
            &companion,
            &frame,
            FOREST_VISIBLE_MAX_RANGES,
            Some(&mut scratch),
        )
        .unwrap();
        let (vp, model) = super::NativeRigid::static_frame_matrices(&frame);
        let flat = companion.select_flat(&vp, &model, FOREST_VISIBLE_MAX_RANGES).unwrap();
        assert!(forest_visible_ranges_cover(&flat, &selected));
        assert_eq!(flat.ranges, selected.ranges);
        assert!(!super::NativeRigid::qa_ranges_to_rigid(&selected).is_empty() || selected.ranges.is_empty());
        assert_eq!(companion.full_index_range().index_count, 18);
    }
    #[test]
    fn forest_hierarchy_color_qa_reuses_scratch_and_keeps_full_shadow_span() {
        use crate::scene::{ActiveScene, GameSceneKind};
        use crate::gfx::uniforms::FrameState;
        let forest = crate::scene::forest_authoring::ForestAsset::shared().unwrap();
        let mut qa = super::ForestHierarchyColorQa::from_shared().unwrap();
        assert_eq!(qa.shadow_index_count(), forest.mesh.indices.len() as u32);
        let scene = ActiveScene::new(GameSceneKind::Forest);
        let camera = scene.default_camera();
        let lighting = FrameState {
            fov: 60.,
            enable_sun: 1.,
            sun_dir: [0., 1., 0.],
            sun_intensity: 36.,
            ..Default::default()
        };
        let frame = super::test_static_forest_frame(&forest, &camera, &scene, &lighting, 512, 320)
            .unwrap();
        let a = qa.select_for_frame(&frame).unwrap().to_vec();
        let b = qa.select_for_frame(&frame).unwrap().to_vec();
        assert_eq!(a, b);
        assert_eq!(qa.shadow_index_count(), forest.mesh.indices.len() as u32);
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

    /// Extract column-major vp/model from a static rigid frame (words 0..16 / 16..32).
    pub fn static_frame_matrices(frame: &[f32; 104]) -> ([f32; 16], [f32; 16]) {
        let mut vp = [0f32; 16];
        let mut model = [0f32; 16];
        vp.copy_from_slice(&frame[..16]);
        model.copy_from_slice(&frame[16..32]);
        (vp, model)
    }

    /// QA-only hierarchy color ranges from the shared baked companion + rigid frame.
    /// Does not alter `prepare_static`, production settings, or shadow submissions.
    pub fn qa_hierarchy_color_ranges(
        companion: &crate::scene::forest_authoring::ForestVisibilityCompanion,
        frame: &[f32; 104],
        max_ranges: usize,
        scratch: Option<&mut crate::scene::forest_authoring::ForestVisibilityScratch>,
    ) -> Result<crate::scene::forest_authoring::ForestVisibilitySelection, String> {
        if companion.index_count == 0 {
            return Err("Forest visibility companion index_count required".into());
        }
        let (vp, model) = Self::static_frame_matrices(frame);
        let flat = companion.select_flat(&vp, &model, max_ranges)?;
        let hier = companion.select_hierarchical(&vp, &model, max_ranges, scratch)?;
        if !crate::scene::forest_authoring::forest_visible_ranges_cover(&flat, &hier) {
            return Err("Hierarchy selection must cover flat oracle ranges".into());
        }
        Ok(hier)
    }

    pub fn qa_ranges_to_rigid(
        selection: &crate::scene::forest_authoring::ForestVisibilitySelection,
    ) -> Vec<super::rigid_pass::RigidDrawRange> {
        selection
            .ranges
            .iter()
            .map(|r| super::rigid_pass::RigidDrawRange {
                first_index: r.first_index,
                index_count: r.index_count,
            })
            .collect()
    }
}

/// Opt-in forest Pro-frame color ranges. Loaded once; scratch reused per camera.
/// Shadow casters stay on the full companion index span / mesh index buffer.
pub struct ForestHierarchyColorQa {
    companion: crate::scene::forest_authoring::ForestVisibilityCompanion,
    scratch: crate::scene::forest_authoring::ForestVisibilityScratch,
    ranges: Vec<super::rigid_pass::RigidDrawRange>,
    last_fallback: bool,
}

impl ForestHierarchyColorQa {
    pub fn from_shared() -> Result<Self, String> {
        let companion = crate::scene::forest_authoring::ForestVisibilityCompanion::shared()?;
        let scratch = companion.create_scratch();
        Ok(Self {
            companion,
            scratch,
            ranges: Vec::new(),
            last_fallback: false,
        })
    }

    pub fn shadow_index_count(&self) -> u32 {
        self.companion.full_index_range().index_count
    }

    pub fn last_fallback(&self) -> bool {
        self.last_fallback
    }

    pub fn ranges(&self) -> &[super::rigid_pass::RigidDrawRange] {
        &self.ranges
    }

    /// Validate per-camera vp/model from the rigid frame; reuse scratch; pack ranges.
    pub fn select_for_frame(&mut self, frame: &[f32; 104]) -> Result<&[super::rigid_pass::RigidDrawRange], String> {
        let selected = NativeRigid::qa_hierarchy_color_ranges(
            &self.companion,
            frame,
            crate::scene::forest_authoring::FOREST_VISIBLE_MAX_RANGES,
            Some(&mut self.scratch),
        )?;
        self.last_fallback = selected.fallback;
        self.ranges = NativeRigid::qa_ranges_to_rigid(&selected);
        Ok(&self.ranges)
    }
}

#[cfg(test)]
pub(crate) fn test_static_forest_frame(
    forest: &crate::scene::forest_authoring::ForestAsset,
    camera: &Camera,
    scene: &ActiveScene,
    lighting: &FrameState,
    width: u32,
    height: u32,
) -> Result<[f32; 104], String> {
    NativeRigid::static_frame(None, forest, camera, scene, lighting, width, height, true)
}

impl NativeRigid {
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
