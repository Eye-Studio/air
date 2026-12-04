use std::collections::HashMap;
use std::path::{Path, PathBuf};

use image::GenericImageView;
#[cfg(test)]
#[path = "texture_upload_gpu_tests.rs"]
mod gpu_tests;
#[path = "mipmap.rs"]
pub mod mipmap;
#[path = "orbit_world_texture_derivative.rs"]
pub(crate) mod orbit_world_texture_derivative;

pub struct DecodedImage {
    pub pixels: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

pub struct DecodedSceneTextures {
    pub ground: DecodedImage,
    pub night: DecodedImage,
    pub lab_floor: DecodedImage,
    pub lab_wall: DecodedImage,
    pub lab_ceiling: DecodedImage,
    pub char_color: DecodedImage,
    pub char_normal: DecodedImage,
    pub char_metallic: DecodedImage,
    pub char_roughness: DecodedImage,
}

/// Explicit scene asset demand; argument ordering must not select another scene's materials.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SceneTextureRequirements {
    pub world: bool,
    pub lab_materials: bool,
    pub character: bool,
}
impl SceneTextureRequirements {
    pub const WORLD: Self = Self {
        world: true,
        lab_materials: false,
        character: true,
    };
    pub const LAB: Self = Self {
        world: false,
        lab_materials: true,
        character: true,
    };
    pub const CHARACTER_ONLY: Self = Self {
        world: false,
        lab_materials: false,
        character: true,
    };
    pub const ALL: Self = Self {
        world: true,
        lab_materials: true,
        character: true,
    };
    pub const WORLD_ONLY: Self = Self {
        world: true,
        lab_materials: false,
        character: false,
    };
    pub const NONE: Self = Self {
        world: false,
        lab_materials: false,
        character: false,
    };
}

#[cfg(test)]
mod scene_texture_demand_tests {
    use super::*;

    fn assert_family_demand(decoded: &DecodedSceneTextures, request: SceneTextureRequirements) {
        assert_eq!(decoded.ground.width > 1, request.world);
        assert_eq!(decoded.night.width > 1, request.world);
        for material in [&decoded.lab_floor, &decoded.lab_wall, &decoded.lab_ceiling] {
            assert_eq!(material.width > 1, request.lab_materials);
        }
        assert_eq!(decoded.needs_lab_mipmaps(), request.lab_materials);
        for image in [
            &decoded.char_color,
            &decoded.char_normal,
            &decoded.char_metallic,
            &decoded.char_roughness,
        ] {
            assert_eq!(image.width > 1, request.character);
            if !request.character {
                assert_eq!((image.width, image.height), (1, 1));
            }
        }
        if !request.character {
            assert_eq!(decoded.char_color.pixels, [140, 140, 140, 255]);
            assert_eq!(decoded.char_normal.pixels, [128, 128, 255, 255]);
            assert_eq!(decoded.char_metallic.pixels, [0, 0, 0, 255]);
            assert_eq!(decoded.char_roughness.pixels, [200, 200, 200, 255]);
        }
    }

    #[test]
    fn scene_texture_requirements_load_only_the_requested_material_families() {
        for request in [
            SceneTextureRequirements::WORLD,
            SceneTextureRequirements::LAB,
            SceneTextureRequirements::CHARACTER_ONLY,
            SceneTextureRequirements::ALL,
            SceneTextureRequirements::WORLD_ONLY,
        ] {
            let decoded =
                DecodedSceneTextures::load_for_scene(&project_root(), 32, request).unwrap();
            assert_family_demand(&decoded, request);
        }
    }

    #[test]
    fn scene_texture_requirements_none_skips_all_asset_io() {
        let missing = std::env::temp_dir().join(format!(
            "air-missing-texture-root-{}",
            std::process::id()
        ));
        assert!(!missing.exists());
        let decoded =
            DecodedSceneTextures::load_for_scene(&missing, 32, SceneTextureRequirements::NONE)
                .unwrap();
        assert_family_demand(&decoded, SceneTextureRequirements::NONE);
    }
}

impl DecodedSceneTextures {
    pub fn needs_lab_mipmaps(&self) -> bool {
        [&self.lab_floor, &self.lab_wall, &self.lab_ceiling]
            .iter()
            .any(|image| image.width > 1 || image.height > 1)
    }
    pub fn load_from_disk(project_root: &Path, max_texture_dim: u32) -> Result<Self, String> {
        Self::load_for_scene(project_root, max_texture_dim, SceneTextureRequirements::ALL)
    }
    pub fn load_for_scene(
        project_root: &Path,
        max_texture_dim: u32,
        requirements: SceneTextureRequirements,
    ) -> Result<Self, String> {
        Self::load_for_scene_inner(
            project_root,
            max_texture_dim,
            requirements,
            OrbitWorldLoadMode::AuthoredJpegOnly,
        )
        .map(|(decoded, _)| decoded)
    }

    /// Native Orbit practical warmup only; ignored when the env directory is unset or pins fail.
    pub(crate) fn load_for_scene_orbit_derivative_ab(
        project_root: &Path,
        max_texture_dim: u32,
        requirements: SceneTextureRequirements,
    ) -> Result<Self, String> {
        Self::load_for_scene_inner(
            project_root,
            max_texture_dim,
            requirements,
            OrbitWorldLoadMode::DerivativePreferJpegFallback,
        )
        .map(|(decoded, _)| decoded)
    }

    /// QA-only: production derivative resolver + decode, but Miss rejects instead of JPEG fallback.
    /// Ordinary runtime/warmup still uses [`Self::load_for_scene_orbit_derivative_ab`].
    pub(crate) fn load_for_scene_orbit_derivative_require_hits(
        project_root: &Path,
        derivative_dir: &Path,
        max_texture_dim: u32,
        requirements: SceneTextureRequirements,
    ) -> Result<(Self, OrbitWorldLoadProof), String> {
        if !requirements.world {
            return Err("orbit derivative require-hits needs world textures".into());
        }
        let (decoded, proof) = Self::load_for_scene_inner(
            project_root,
            max_texture_dim,
            requirements,
            OrbitWorldLoadMode::DerivativeRequireHits { derivative_dir },
        )?;
        let proof = proof.ok_or_else(|| "missing orbit derivative proof".to_string())?;
        Ok((decoded, proof))
    }

    fn load_for_scene_inner(
        project_root: &Path,
        max_texture_dim: u32,
        requirements: SceneTextureRequirements,
        orbit_mode: OrbitWorldLoadMode<'_>,
    ) -> Result<(Self, Option<OrbitWorldLoadProof>), String> {
        let assets = project_root.join("assets");
        let SceneTextureRequirements {
            world,
            lab_materials,
            character,
        } = requirements;
        let lab = assets.join("lab");
        let [char_color, char_normal, char_metallic, char_roughness] = if character {
            load_character_images(project_root, max_texture_dim)?
        } else {
            [
                solid_image([140, 140, 140, 255]),
                solid_image([128, 128, 255, 255]),
                solid_image([0, 0, 0, 255]),
                solid_image([200, 200, 200, 255]),
            ]
        };
        let (ground, night, proof) = if world {
            match orbit_mode {
                OrbitWorldLoadMode::AuthoredJpegOnly => {
                    let ground = load_orbit_world_ground(
                        project_root,
                        &assets,
                        None,
                        max_texture_dim,
                        [92, 88, 82, 255],
                    )?;
                    let night = load_orbit_world_night(
                        project_root,
                        &assets,
                        None,
                        max_texture_dim,
                        [0, 0, 0, 255],
                    )?;
                    (ground, night, None)
                }
                OrbitWorldLoadMode::DerivativePreferJpegFallback => {
                    let derivative_dir =
                        orbit_world_texture_derivative::resolve_derivative_dir(project_root);
                    let ground = load_orbit_world_ground(
                        project_root,
                        &assets,
                        derivative_dir.as_deref(),
                        max_texture_dim,
                        [92, 88, 82, 255],
                    )?;
                    let night = load_orbit_world_night(
                        project_root,
                        &assets,
                        derivative_dir.as_deref(),
                        max_texture_dim,
                        [0, 0, 0, 255],
                    )?;
                    (ground, night, None)
                }
                OrbitWorldLoadMode::DerivativeRequireHits { derivative_dir } => {
                    let (ground, ground_proof) = load_orbit_world_slot_required(
                        project_root,
                        derivative_dir,
                        "ground",
                        orbit_world_texture_derivative::ORBIT_WORLD_GROUND_SOURCE,
                        max_texture_dim,
                    )?;
                    let (night, night_proof) = load_orbit_world_slot_required(
                        project_root,
                        derivative_dir,
                        "night",
                        orbit_world_texture_derivative::ORBIT_WORLD_NIGHT_SOURCE,
                        max_texture_dim,
                    )?;
                    (
                        ground,
                        night,
                        Some(OrbitWorldLoadProof {
                            ground: ground_proof,
                            night: night_proof,
                        }),
                    )
                }
            }
        } else {
            (
                solid_image([0, 0, 0, 255]),
                solid_image([0, 0, 0, 255]),
                None,
            )
        };
        Ok((
            Self {
                ground,
                night,
                lab_floor: if lab_materials {
                    decode_image_path(
                        &lab.join("floor_smoked_oak.png"),
                        max_texture_dim,
                        [92, 88, 82, 255],
                    )?
                } else {
                    solid_image([0, 0, 0, 255])
                },
                lab_wall: if lab_materials {
                    decode_image_path(
                        &lab.join("wall_plaster.jpg"),
                        max_texture_dim,
                        [235, 235, 238, 255],
                    )?
                } else {
                    solid_image([0, 0, 0, 255])
                },
                lab_ceiling: if lab_materials {
                    decode_image_path(
                        &lab.join("wall_plaster.jpg"),
                        max_texture_dim,
                        [250, 250, 252, 255],
                    )?
                } else {
                    solid_image([0, 0, 0, 255])
                },
                char_color,
                char_normal,
                char_metallic,
                char_roughness,
            },
            proof,
        ))
    }

    pub fn upload(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        mipmaps: Option<&mipmap::MipmapPass>,
    ) -> Result<SceneTextures, String> {
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("scene-sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Linear,
            anisotropy_clamp: 8,
            ..Default::default()
        });

        let ground = upload_rgba_format(
            device,
            queue,
            &self.ground.pixels,
            self.ground.width,
            self.ground.height,
            1,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        );
        let night = upload_decoded(device, queue, &self.night);
        let lab_image = |image: &DecodedImage| -> Result<wgpu::Texture, String> {
            let levels = if mipmaps.is_some() {
                mipmap::mip_level_count(image.width, image.height)?
            } else {
                1
            };
            Ok(upload_rgba_levels(
                device,
                queue,
                &image.pixels,
                image.width,
                image.height,
                levels,
            ))
        };
        let lab_floor = lab_image(&self.lab_floor)?;
        let lab_wall = lab_image(&self.lab_wall)?;
        let lab_ceiling = lab_image(&self.lab_ceiling)?;
        log::info!(
            "Lab material mip levels: floor={} wall={} ceiling={}",
            lab_floor.mip_level_count(),
            lab_wall.mip_level_count(),
            lab_ceiling.mip_level_count()
        );
        if let Some(pass) = mipmaps {
            let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("lab-material-mipmaps"),
            });
            for texture in [&lab_floor, &lab_wall, &lab_ceiling] {
                pass.encode(device, &mut encoder, texture)?;
            }
            queue.submit([encoder.finish()]);
        }
        let char_color = upload_rgba_format(
            device,
            queue,
            &self.char_color.pixels,
            self.char_color.width,
            self.char_color.height,
            1,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        );
        let char_normal = upload_decoded(device, queue, &self.char_normal);
        let char_metallic = upload_decoded(device, queue, &self.char_metallic);
        let char_roughness = upload_decoded(device, queue, &self.char_roughness);
        let terrain = create_terrain_texture(device, queue);

        let ground_view = ground.create_view(&wgpu::TextureViewDescriptor::default());
        let night_view = night.create_view(&wgpu::TextureViewDescriptor::default());
        let terrain_view = terrain.create_view(&wgpu::TextureViewDescriptor::default());
        let lab_floor_view = lab_floor.create_view(&wgpu::TextureViewDescriptor::default());
        let lab_wall_view = lab_wall.create_view(&wgpu::TextureViewDescriptor::default());
        let lab_ceiling_view = lab_ceiling.create_view(&wgpu::TextureViewDescriptor::default());
        let character_color_view = char_color.create_view(&wgpu::TextureViewDescriptor::default());
        let character_normal_view =
            char_normal.create_view(&wgpu::TextureViewDescriptor::default());
        let character_metallic_view =
            char_metallic.create_view(&wgpu::TextureViewDescriptor::default());
        let character_roughness_view =
            char_roughness.create_view(&wgpu::TextureViewDescriptor::default());

        Ok(SceneTextures {
            sampler,
            ground_view,
            night_view,
            terrain_view,
            lab_floor_view,
            lab_wall_view,
            lab_ceiling_view,
            character_color_view,
            character_normal_view,
            character_metallic_view,
            character_roughness_view,
            _owned: vec![
                ground,
                night,
                lab_floor,
                lab_wall,
                lab_ceiling,
                char_color,
                char_normal,
                char_metallic,
                char_roughness,
                terrain,
            ],
        })
    }
}

fn solid_image(color: [u8; 4]) -> DecodedImage {
    DecodedImage {
        pixels: color.to_vec(),
        width: 1,
        height: 1,
    }
}

pub(crate) fn decode_image_path(path: &Path, max_dim: u32, fallback: [u8; 4]) -> Result<DecodedImage, String> {
    decode_image_path_impl(path, max_dim, fallback, true)
}

#[cfg(test)]
pub(crate) fn decode_image_path_for_tests(
    path: &Path,
    max_dim: u32,
    fallback: [u8; 4],
) -> Result<DecodedImage, String> {
    decode_image_path(path, max_dim, fallback)
}

fn load_orbit_world_ground(
    project_root: &Path,
    assets: &Path,
    derivative_dir: Option<&Path>,
    max_texture_dim: u32,
    fallback: [u8; 4],
) -> Result<DecodedImage, String> {
    load_orbit_world_slot(
        project_root,
        assets,
        derivative_dir,
        "ground",
        orbit_world_texture_derivative::ORBIT_WORLD_GROUND_SOURCE,
        "earth_bmng_august_16384.jpg",
        max_texture_dim,
        fallback,
    )
}

fn load_orbit_world_night(
    project_root: &Path,
    assets: &Path,
    derivative_dir: Option<&Path>,
    max_texture_dim: u32,
    fallback: [u8; 4],
) -> Result<DecodedImage, String> {
    load_orbit_world_slot(
        project_root,
        assets,
        derivative_dir,
        "night",
        orbit_world_texture_derivative::ORBIT_WORLD_NIGHT_SOURCE,
        "earth_black_marble_8192.jpg",
        max_texture_dim,
        fallback,
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OrbitWorldLoadMode<'a> {
    AuthoredJpegOnly,
    DerivativePreferJpegFallback,
    DerivativeRequireHits { derivative_dir: &'a Path },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OrbitWorldSlotProof {
    PackagePng,
    QaRgbaBin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct OrbitWorldLoadProof {
    pub ground: OrbitWorldSlotProof,
    pub night: OrbitWorldSlotProof,
}

impl OrbitWorldLoadProof {
    pub fn reject_unless_package_png(self) -> Result<(), String> {
        match (self.ground, self.night) {
            (OrbitWorldSlotProof::PackagePng, OrbitWorldSlotProof::PackagePng) => Ok(()),
            _ => Err(format!(
                "orbit derivative proof rejected fallback/non-png hits: ground={:?} night={:?}",
                self.ground, self.night
            )),
        }
    }
}

fn load_orbit_world_slot(
    project_root: &Path,
    assets: &Path,
    derivative_dir: Option<&Path>,
    slot: &str,
    source_rel: &str,
    jpeg_name: &str,
    max_texture_dim: u32,
    fallback: [u8; 4],
) -> Result<DecodedImage, String> {
    if let Some(dir) = derivative_dir {
        match orbit_world_texture_derivative::try_load_slot_from_derivative(
            dir,
            project_root,
            slot,
            source_rel,
            max_texture_dim,
        ) {
            orbit_world_texture_derivative::DerivativeLoadOutcome::Hit { image, .. } => {
                return Ok(image)
            }
            orbit_world_texture_derivative::DerivativeLoadOutcome::Miss(reason) => {
                log::warn!("orbit derivative {slot} fallback to JPEG: {reason}");
            }
        }
    }
    decode_image_path(&assets.join(jpeg_name), max_texture_dim, fallback)
}

fn load_orbit_world_slot_required(
    project_root: &Path,
    derivative_dir: &Path,
    slot: &str,
    source_rel: &str,
    max_texture_dim: u32,
) -> Result<(DecodedImage, OrbitWorldSlotProof), String> {
    match orbit_world_texture_derivative::try_load_slot_from_derivative(
        derivative_dir,
        project_root,
        slot,
        source_rel,
        max_texture_dim,
    ) {
        orbit_world_texture_derivative::DerivativeLoadOutcome::Hit { image, kind } => {
            let proof = match kind {
                orbit_world_texture_derivative::DerivativeHitKind::PackagePng => {
                    OrbitWorldSlotProof::PackagePng
                }
                orbit_world_texture_derivative::DerivativeHitKind::QaRgbaBin => {
                    OrbitWorldSlotProof::QaRgbaBin
                }
            };
            Ok((image, proof))
        }
        orbit_world_texture_derivative::DerivativeLoadOutcome::Miss(reason) => Err(format!(
            "orbit derivative {slot} required hit rejected JPEG fallback: {reason}"
        )),
    }
}

fn decode_image_path_impl(
    path: &Path,
    max_dim: u32,
    fallback: [u8; 4],
    allow_fallback: bool,
) -> Result<DecodedImage, String> {
    let start = std::time::Instant::now();
    match image::open(path) {
        Ok(img) => {
            let decode_time = start.elapsed();
            let (w, h) = img.dimensions();
            let scale = (max_dim as f32 / w.max(h) as f32).min(1.0);
            let nw = ((w as f32 * scale) as u32).max(1);
            let nh = ((h as f32 * scale) as u32).max(1);
            let resized = if scale < 1.0 {
                img.resize_exact(nw, nh, image::imageops::FilterType::Triangle)
            } else {
                img
            };
            let resize_time = start.elapsed() - decode_time;
            let rgba = resized.to_rgba8();
            log::info!(
                "texture {:?}: {}x{} -> {}x{}, decode={:.1}ms resize={:.1}ms rgba={:.1}ms",
                path.file_name().unwrap_or_default(),
                w,
                h,
                nw,
                nh,
                decode_time.as_secs_f64() * 1000.0,
                resize_time.as_secs_f64() * 1000.0,
                (start.elapsed() - decode_time - resize_time).as_secs_f64() * 1000.0
            );
            Ok(DecodedImage {
                width: nw,
                height: nh,
                pixels: rgba.into_raw(),
            })
        }
        Err(err) => {
            if !allow_fallback {
                return Err(format!("Character material {}: {err}", path.display()));
            }
            log::warn!("texture {:?} failed: {err}", path);
            Ok(DecodedImage {
                width: 1,
                height: 1,
                pixels: fallback.to_vec(),
            })
        }
    }
}

fn flip_decoded_image_rows(image: &mut DecodedImage) {
    let stride = image.width as usize * 4;
    for y in 0..image.height as usize / 2 {
        let opposite = image.height as usize - 1 - y;
        let (top, bottom) = image.pixels.split_at_mut(opposite * stride);
        top[y * stride..(y + 1) * stride].swap_with_slice(&mut bottom[..stride]);
    }
}

fn load_character_images(project_root: &Path, max_dim: u32) -> Result<[DecodedImage; 4], String> {
    let material: serde_json::Value = serde_json::from_str(include_str!(
        "../../../engine/character/material-textures.json"
    ))
    .map_err(|e| e.to_string())?;
    let directory = project_root.join("assets/character/textures");
    load_character_material_images(&directory, &material, max_dim, |path, max_dim| {
        decode_image_path_impl(path, max_dim, [0, 0, 0, 255], false)
    })
}

fn load_character_material_images(
    directory: &Path,
    material: &serde_json::Value,
    max_dim: u32,
    mut decode: impl FnMut(&Path, u32) -> Result<DecodedImage, String>,
) -> Result<[DecodedImage; 4], String> {
    let flip_y = material["flipY"]
        .as_bool()
        .ok_or("Character material flipY must be boolean")?;
    let mut slots: [Option<DecodedImage>; 4] = [None, None, None, None];
    let mut path_to_filled_slot: HashMap<PathBuf, usize> = HashMap::new();
    for (slot, key) in ["color", "normal", "metallic", "roughness"]
        .into_iter()
        .enumerate()
    {
        let name = material[key]
            .as_str()
            .ok_or("Missing character material path")?;
        let path = directory.join(name);
        if !path.is_file() {
            return Err(format!("Missing character material: {}", path.display()));
        }
        if let Some(&filled) = path_to_filled_slot.get(&path) {
            let source = slots[filled].as_ref().expect("filled slot");
            slots[slot] = Some(DecodedImage {
                width: source.width,
                height: source.height,
                pixels: source.pixels.clone(),
            });
            continue;
        }
        let mut image = decode(&path, max_dim)?;
        if flip_y {
            flip_decoded_image_rows(&mut image);
        }
        path_to_filled_slot.insert(path, slot);
        slots[slot] = Some(image);
    }
    Ok([
        slots[0].take().expect("color"),
        slots[1].take().expect("normal"),
        slots[2].take().expect("metallic"),
        slots[3].take().expect("roughness"),
    ])
}

fn upload_decoded(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    image: &DecodedImage,
) -> wgpu::Texture {
    upload_rgba(device, queue, &image.pixels, image.width, image.height)
}

pub struct SceneTextures {
    pub sampler: wgpu::Sampler,
    pub ground_view: wgpu::TextureView,
    pub night_view: wgpu::TextureView,
    pub terrain_view: wgpu::TextureView,
    pub lab_floor_view: wgpu::TextureView,
    pub lab_wall_view: wgpu::TextureView,
    pub lab_ceiling_view: wgpu::TextureView,
    pub character_color_view: wgpu::TextureView,
    pub character_normal_view: wgpu::TextureView,
    pub character_metallic_view: wgpu::TextureView,
    pub character_roughness_view: wgpu::TextureView,
    _owned: Vec<wgpu::Texture>,
}

impl SceneTextures {
    pub fn minimal(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("scene-sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Nearest,
            ..Default::default()
        });

        let gray = create_solid_texture(device, queue, [140, 140, 140, 255]);
        let normal = create_solid_texture(device, queue, [128, 128, 255, 255]);
        let black = create_solid_texture(device, queue, [0, 0, 0, 255]);
        let rough = create_solid_texture(device, queue, [200, 200, 200, 255]);
        let terrain = create_terrain_texture(device, queue);

        let view = || gray.create_view(&wgpu::TextureViewDescriptor::default());
        Self {
            sampler,
            ground_view: view(),
            night_view: view(),
            terrain_view: terrain.create_view(&wgpu::TextureViewDescriptor::default()),
            lab_floor_view: view(),
            lab_wall_view: view(),
            lab_ceiling_view: view(),
            character_color_view: gray.create_view(&wgpu::TextureViewDescriptor::default()),
            character_normal_view: normal.create_view(&wgpu::TextureViewDescriptor::default()),
            character_metallic_view: black.create_view(&wgpu::TextureViewDescriptor::default()),
            character_roughness_view: rough.create_view(&wgpu::TextureViewDescriptor::default()),
            _owned: vec![gray, normal, black, rough, terrain],
        }
    }
}

fn create_solid_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    rgba: [u8; 4],
) -> wgpu::Texture {
    upload_rgba(device, queue, &rgba, 1, 1)
}

fn create_terrain_texture(device: &wgpu::Device, queue: &wgpu::Queue) -> wgpu::Texture {
    let mut pixels = vec![0u8; 256 * 256 * 4];
    for i in 0..(256 * 256) {
        pixels[i * 4] = 128;
        pixels[i * 4 + 1] = 128;
        pixels[i * 4 + 2] = 255;
        pixels[i * 4 + 3] = 255;
    }
    upload_rgba(device, queue, &pixels, 256, 256)
}

fn upload_rgba(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    rgba: &[u8],
    width: u32,
    height: u32,
) -> wgpu::Texture {
    upload_rgba_levels(device, queue, rgba, width, height, 1)
}

fn upload_rgba_levels(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    rgba: &[u8],
    width: u32,
    height: u32,
    levels: u32,
) -> wgpu::Texture {
    upload_rgba_format(
        device,
        queue,
        rgba,
        width,
        height,
        levels,
        wgpu::TextureFormat::Rgba8Unorm,
    )
}

fn upload_rgba_format(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    rgba: &[u8],
    width: u32,
    height: u32,
    levels: u32,
    format: wgpu::TextureFormat,
) -> wgpu::Texture {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("scene-texture"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: levels,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_DST
            | wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        rgba,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(4 * width),
            rows_per_image: Some(height),
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    texture
}

pub fn project_root() -> PathBuf {
    resource_root().expect("native resource mount")
}

pub fn resource_root() -> Result<PathBuf, String> {
    Ok(crate::platform::assets::discover()?.root().to_path_buf())
}

#[cfg(test)]
mod character_material_tests {
    use super::*;
    #[test]
    fn corrupt_character_image_rejects_instead_of_placeholder() {
        let path =
            std::env::temp_dir().join(format!("air-corrupt-character-{}.png", std::process::id()));
        std::fs::write(&path, b"not a PNG").unwrap();
        let result = decode_image_path_impl(&path, 64, [0, 0, 0, 255], false);
        std::fs::remove_file(path).unwrap();
        assert!(
            result.is_err(),
            "Corrupt authored material must not become a black success"
        );
    }
    #[test]
    fn canonical_character_materials_match_browser_atlas_and_flip() {
        let root = project_root();
        let spec: serde_json::Value = serde_json::from_str(include_str!(
            "../../../engine/character/material-textures.json"
        ))
        .unwrap();
        let baked: serde_json::Value = serde_json::from_slice(
            &std::fs::read(root.join("assets/character/baked-v5/manifest.json")).unwrap(),
        )
        .unwrap();
        let images = load_character_images(&root, 64).unwrap();
        for (slot, key) in ["color", "normal", "metallic", "roughness"]
            .into_iter()
            .enumerate()
        {
            let name = spec[key].as_str().unwrap();
            assert!(baked["textures"][key].as_str().unwrap().ends_with(name));
            let original = image::open(root.join("assets/character/textures").join(name)).unwrap();
            let scale = (64.0 / original.width().max(original.height()) as f32).min(1.0);
            let w = ((original.width() as f32 * scale) as u32).max(1);
            let h = ((original.height() as f32 * scale) as u32).max(1);
            let mut expected = original
                .resize_exact(w, h, image::imageops::FilterType::Triangle)
                .to_rgba8();
            image::imageops::flip_vertical_in_place(&mut expected);
            assert_eq!((images[slot].width, images[slot].height), (w, h));
            assert_eq!(
                images[slot].pixels,
                expected.as_raw().as_slice(),
                "{key} atlas/UV mismatch"
            );
        }
        assert_eq!(baked["textures"]["flipY"], spec["flipY"]);
    }

    #[test]
    fn canonical_duplicate_material_path_decodes_once_per_distinct_file() {
        let root = project_root();
        let mut decode_calls = 0u32;
        let images = load_character_material_images(
            &root.join("assets/character/textures"),
            &serde_json::from_str(include_str!(
                "../../../engine/character/material-textures.json"
            ))
            .unwrap(),
            64,
            |path, max_dim| {
                decode_calls += 1;
                decode_image_path_impl(path, max_dim, [0, 0, 0, 255], false)
            },
        )
        .unwrap();
        assert_eq!(decode_calls, 3, "color/metallic share one metallic PNG");
        assert_eq!(images[0].pixels, images[2].pixels);
        assert_ne!(images[0].pixels.as_ptr(), images[2].pixels.as_ptr());
    }

    fn write_test_png(path: &Path, width: u32, height: u32, pixels: &[u8]) {
        image::save_buffer(path, pixels, width, height, image::ColorType::Rgba8).unwrap();
    }

    #[test]
    fn character_material_loader_distinct_paths_decode_each_once() {
        let dir = std::env::temp_dir().join(format!(
            "air-character-distinct-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        for (i, name) in ["a.png", "b.png", "c.png", "d.png"].iter().enumerate() {
            let mut px = vec![0u8; 4];
            px[0] = i as u8 + 1;
            px[3] = 255;
            write_test_png(&dir.join(name), 1, 1, &px);
        }
        let material = serde_json::json!({
            "color": "a.png",
            "normal": "b.png",
            "metallic": "c.png",
            "roughness": "d.png",
            "flipY": false
        });
        let mut decode_calls = 0u32;
        let images = load_character_material_images(&dir, &material, 32, |path, max_dim| {
            decode_calls += 1;
            decode_image_path_impl(path, max_dim, [0, 0, 0, 255], false)
        })
        .unwrap();
        assert_eq!(decode_calls, 4);
        assert_eq!(images[0].pixels[0], 1);
        assert_eq!(images[3].pixels[0], 4);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn character_material_loader_duplicate_path_clones_pixels_only() {
        let dir = std::env::temp_dir().join(format!(
            "air-character-dup-path-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        write_test_png(&dir.join("shared.png"), 1, 1, &[9, 8, 7, 255]);
        write_test_png(&dir.join("solo.png"), 1, 1, &[1, 2, 3, 255]);
        let material = serde_json::json!({
            "color": "shared.png",
            "normal": "solo.png",
            "metallic": "shared.png",
            "roughness": "solo.png",
            "flipY": false
        });
        let mut decode_calls = 0u32;
        let images = load_character_material_images(&dir, &material, 32, |path, max_dim| {
            decode_calls += 1;
            decode_image_path_impl(path, max_dim, [0, 0, 0, 255], false)
        })
        .unwrap();
        assert_eq!(decode_calls, 2);
        assert_eq!(images[0].pixels, images[2].pixels);
        assert_eq!(images[1].pixels, images[3].pixels);
        assert_ne!(images[0].pixels.as_ptr(), images[2].pixels.as_ptr());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn character_material_loader_missing_file_fails_before_decode() {
        let dir = std::env::temp_dir().join(format!(
            "air-character-missing-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        write_test_png(&dir.join("only.png"), 1, 1, &[1, 1, 1, 255]);
        let material = serde_json::json!({
            "color": "absent.png",
            "normal": "only.png",
            "metallic": "only.png",
            "roughness": "only.png",
            "flipY": false
        });
        let mut decode_calls = 0u32;
        let err = load_character_material_images(&dir, &material, 32, |path, max_dim| {
            decode_calls += 1;
            decode_image_path_impl(path, max_dim, [0, 0, 0, 255], false)
        })
        .err()
        .expect("missing character material must fail");
        assert!(err.contains("absent.png"));
        assert_eq!(decode_calls, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn flip_decoded_image_rows_handles_odd_height() {
        let mut image = DecodedImage {
            width: 2,
            height: 3,
            pixels: vec![
                1, 0, 0, 255, 2, 0, 0, 255, //
                3, 0, 0, 255, 4, 0, 0, 255, //
                5, 0, 0, 255, 6, 0, 0, 255, //
            ],
        };
        flip_decoded_image_rows(&mut image);
        assert_eq!(&image.pixels[0..4], &[5, 0, 0, 255]);
        assert_eq!(&image.pixels[4..8], &[6, 0, 0, 255]);
        assert_eq!(&image.pixels[8..12], &[3, 0, 0, 255]);
        assert_eq!(&image.pixels[12..16], &[4, 0, 0, 255]);
        assert_eq!(&image.pixels[16..20], &[1, 0, 0, 255]);
        assert_eq!(&image.pixels[20..24], &[2, 0, 0, 255]);
    }
}
