use std::path::{Path, PathBuf};

use image::GenericImageView;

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

impl DecodedSceneTextures {
    pub fn load_from_disk(project_root: &Path, max_texture_dim: u32) -> Result<Self, String> {
        Self::load_for_scene(project_root, max_texture_dim, true, true)
    }
    pub fn load_for_scene(
        project_root: &Path,
        max_texture_dim: u32,
        world: bool,
        lab_materials: bool,
    ) -> Result<Self, String> {
        let assets = project_root.join("assets");
        let lab = assets.join("lab");
        let char_dir = assets.join("character").join("textures");
        Ok(Self {
            ground: if world {
                decode_image_path(
                    &assets.join("earth_bmng_august_16384.jpg"),
                    max_texture_dim,
                    [92, 88, 82, 255],
                )?
            } else {
                solid_image([0, 0, 0, 255])
            },
            night: if world {
                decode_image_path(
                    &assets.join("earth_black_marble_8192.jpg"),
                    max_texture_dim,
                    [0, 0, 0, 255],
                )?
            } else {
                solid_image([0, 0, 0, 255])
            },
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
            char_color: decode_image_path(
                &char_dir.join("Color.png"),
                max_texture_dim,
                [140, 140, 140, 255],
            )?,
            char_normal: decode_image_path(
                &char_dir.join("Normal.png"),
                max_texture_dim,
                [128, 128, 255, 255],
            )?,
            char_metallic: decode_image_path(
                &char_dir.join("spacesuit_3d_model_metallic.PNG"),
                max_texture_dim,
                [0, 0, 0, 255],
            )?,
            char_roughness: decode_image_path(
                &char_dir.join("spacesuit_3d_model_roughness.PNG"),
                max_texture_dim,
                [200, 200, 200, 255],
            )?,
        })
    }

    pub fn upload(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> SceneTextures {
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

        let ground = upload_decoded(device, queue, &self.ground);
        let night = upload_decoded(device, queue, &self.night);
        let lab_floor = upload_decoded(device, queue, &self.lab_floor);
        let lab_wall = upload_decoded(device, queue, &self.lab_wall);
        let lab_ceiling = upload_decoded(device, queue, &self.lab_ceiling);
        let char_color = upload_decoded(device, queue, &self.char_color);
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

        SceneTextures {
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
        }
    }
}

fn solid_image(color: [u8; 4]) -> DecodedImage {
    DecodedImage {
        pixels: color.to_vec(),
        width: 1,
        height: 1,
    }
}

fn decode_image_path(path: &Path, max_dim: u32, fallback: [u8; 4]) -> Result<DecodedImage, String> {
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
            log::warn!("texture {:?} failed: {err}", path);
            Ok(DecodedImage {
                width: 1,
                height: 1,
                pixels: fallback.to_vec(),
            })
        }
    }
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

    pub fn load(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        project_root: &Path,
        max_texture_dim: u32,
    ) -> Self {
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

        let assets = project_root.join("assets");
        let lab = assets.join("lab");
        let mut owned = Vec::new();

        let ground = load_texture_from_path(
            device,
            queue,
            &assets.join("earth_bmng_august_16384.jpg"),
            max_texture_dim,
            [92, 88, 82, 255],
        );
        let night = load_texture_from_path(
            device,
            queue,
            &assets.join("earth_black_marble_8192.jpg"),
            max_texture_dim,
            [0, 0, 0, 255],
        );
        let lab_floor = load_texture_from_path(
            device,
            queue,
            &lab.join("floor_smoked_oak.png"),
            max_texture_dim,
            [92, 88, 82, 255],
        );
        let lab_wall = load_texture_from_path(
            device,
            queue,
            &lab.join("wall_plaster.jpg"),
            max_texture_dim,
            [235, 235, 238, 255],
        );
        let lab_ceiling = load_texture_from_path(
            device,
            queue,
            &lab.join("wall_plaster.jpg"),
            max_texture_dim,
            [250, 250, 252, 255],
        );
        let char_dir = assets.join("character").join("textures");
        let char_color = load_texture_from_path(
            device,
            queue,
            &char_dir.join("Color.png"),
            max_texture_dim,
            [140, 140, 140, 255],
        );
        let char_normal = load_texture_from_path(
            device,
            queue,
            &char_dir.join("Normal.png"),
            max_texture_dim,
            [128, 128, 255, 255],
        );
        let char_metallic = load_texture_from_path(
            device,
            queue,
            &char_dir.join("spacesuit_3d_model_metallic.PNG"),
            max_texture_dim,
            [0, 0, 0, 255],
        );
        let char_roughness = load_texture_from_path(
            device,
            queue,
            &char_dir.join("spacesuit_3d_model_roughness.PNG"),
            max_texture_dim,
            [200, 200, 200, 255],
        );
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

        owned.extend([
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
        ]);

        Self {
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
            _owned: owned,
        }
    }
}

fn load_texture_from_path(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    path: &Path,
    max_dim: u32,
    fallback: [u8; 4],
) -> wgpu::Texture {
    match image::open(path) {
        Ok(img) => {
            let (w, h) = img.dimensions();
            let scale = (max_dim as f32 / w.max(h) as f32).min(1.0);
            let nw = ((w as f32 * scale) as u32).max(1);
            let nh = ((h as f32 * scale) as u32).max(1);
            let resized = if scale < 1.0 {
                img.resize_exact(nw, nh, image::imageops::FilterType::Triangle)
            } else {
                img
            };
            let rgba = resized.to_rgba8();
            upload_rgba(device, queue, rgba.as_raw(), nw, nh)
        }
        Err(err) => {
            log::warn!("texture {:?} failed: {err}", path);
            create_solid_texture(device, queue, fallback)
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
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("scene-texture"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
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
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}
