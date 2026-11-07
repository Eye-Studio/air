//! Shared captured-resource construction; admission remains in capture_io.
use crate::capture_io::Capture;
use serde_json::Value;
use std::{collections::HashMap, error::Error, num::NonZeroU64};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

pub(crate) fn n(v: &Value) -> Result<u32> {
    Ok(u32::try_from(v.as_u64().ok_or("Expected u32")?)?)
}
pub(crate) fn s(v: &Value) -> Result<&str> {
    v.as_str().ok_or_else(|| "Expected string".into())
}
pub(crate) fn format(v: &Value) -> Result<wgpu::TextureFormat> {
    Ok(match s(v)? {
        "rgba8unorm" => wgpu::TextureFormat::Rgba8Unorm,
        "rgba8unorm-srgb" => wgpu::TextureFormat::Rgba8UnormSrgb,
        "rgba16float" => wgpu::TextureFormat::Rgba16Float,
        "rgba32float" => wgpu::TextureFormat::Rgba32Float,
        "r32float" => wgpu::TextureFormat::R32Float,
        _ => return Err("Unsupported captured texture format".into()),
    })
}
pub(crate) fn texel_bytes(v: &Value) -> Result<u32> {
    Ok(match s(v)? {
        "rgba16float" => 8,
        "rgba32float" => 16,
        _ => 4,
    })
}
pub(crate) fn layout_entry(v: &Value) -> Result<wgpu::BindGroupLayoutEntry> {
    let ty = if v.get("buffer").is_some() {
        let b = &v["buffer"];
        wgpu::BindingType::Buffer {
            ty: match b["type"].as_str().unwrap_or("uniform") {
                "uniform" => wgpu::BufferBindingType::Uniform,
                "storage" => wgpu::BufferBindingType::Storage { read_only: false },
                "read-only-storage" => wgpu::BufferBindingType::Storage { read_only: true },
                _ => return Err("Unknown buffer layout".into()),
            },
            has_dynamic_offset: b["hasDynamicOffset"].as_bool().unwrap_or(false),
            min_binding_size: NonZeroU64::new(b["minBindingSize"].as_u64().unwrap_or(0)),
        }
    } else if v.get("storageTexture").is_some() {
        let t = &v["storageTexture"];
        if t["viewDimension"].as_str().unwrap_or("2d") != "2d" {
            return Err("Only 2d storage supported".into());
        }
        wgpu::BindingType::StorageTexture {
            format: format(&t["format"])?,
            view_dimension: wgpu::TextureViewDimension::D2,
            access: match t["access"].as_str().unwrap_or("write-only") {
                "write-only" => wgpu::StorageTextureAccess::WriteOnly,
                "read-only" => wgpu::StorageTextureAccess::ReadOnly,
                "read-write" => wgpu::StorageTextureAccess::ReadWrite,
                _ => return Err("Unknown storage access".into()),
            },
        }
    } else if v.get("texture").is_some() {
        let t = &v["texture"];
        if t["viewDimension"].as_str().unwrap_or("2d") != "2d" {
            return Err("Only 2d sampled views supported".into());
        }
        wgpu::BindingType::Texture {
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: t["multisampled"].as_bool().unwrap_or(false),
            sample_type: match t["sampleType"].as_str().unwrap_or("float") {
                "float" => wgpu::TextureSampleType::Float { filterable: true },
                "unfilterable-float" => wgpu::TextureSampleType::Float { filterable: false },
                _ => return Err("Unsupported sample type".into()),
            },
        }
    } else if v.get("sampler").is_some() {
        wgpu::BindingType::Sampler(match v["sampler"]["type"].as_str().unwrap_or("filtering") {
            "filtering" => wgpu::SamplerBindingType::Filtering,
            "non-filtering" => wgpu::SamplerBindingType::NonFiltering,
            _ => return Err("Comparison sampler unsupported by replay".into()),
        })
    } else {
        return Err("Unknown captured layout entry".into());
    };
    Ok(wgpu::BindGroupLayoutEntry {
        binding: n(&v["binding"])?,
        visibility: wgpu::ShaderStages::from_bits(n(&v["visibility"])?)
            .ok_or("Unknown visibility")?,
        ty,
        count: None,
    })
}
pub(crate) enum Resource {
    Buffer(wgpu::Buffer),
    Texture(wgpu::Texture, wgpu::TextureView),
    Sampler(wgpu::Sampler),
}
pub(crate) fn make_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    descriptor: &Value,
    group: usize,
    resources: &HashMap<String, Resource>,
) -> Result<wgpu::BindGroup> {
    let mut entries = Vec::new();
    for entry in descriptor["entries"]
        .as_array()
        .ok_or("Missing layout entries")?
    {
        let binding = n(&entry["binding"])?;
        let id = format!("group{group}:{binding}");
        let resource = match resources.get(&id).ok_or("Missing GPU resource")? {
            Resource::Buffer(buffer) => wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                buffer,
                offset: 0,
                size: if id == "group2:1" {
                    NonZeroU64::new(16)
                } else {
                    None
                },
            }),
            Resource::Texture(_, view) => wgpu::BindingResource::TextureView(view),
            Resource::Sampler(sampler) => wgpu::BindingResource::Sampler(sampler),
        };
        entries.push(wgpu::BindGroupEntry { binding, resource });
    }
    Ok(device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("captured-bind-group"),
        layout,
        entries: &entries,
    }))
}
pub(crate) fn restore(
    c: &Capture,
    queue: &wgpu::Queue,
    resources: &HashMap<String, Resource>,
) -> Result<()> {
    for r in c.metadata["inputs"].as_array().ok_or("Missing inputs")? {
        let id = s(&r["id"])?;
        for part in r["parts"].as_array().ok_or("Missing parts")? {
            let bytes = c.part_bytes(part)?;
            match resources.get(id).ok_or("Missing restore resource")? {
                Resource::Buffer(buffer) => queue.write_buffer(buffer, 0, bytes),
                Resource::Texture(texture, _) => queue.write_texture(
                    wgpu::TexelCopyTextureInfo {
                        texture,
                        mip_level: n(&part["mip"])?,
                        origin: wgpu::Origin3d {
                            x: 0,
                            y: 0,
                            z: n(&part["layer"])?,
                        },
                        aspect: wgpu::TextureAspect::All,
                    },
                    bytes,
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(
                            n(&part["width"])? * texel_bytes(&r["descriptor"]["format"])?,
                        ),
                        rows_per_image: Some(n(&part["height"])?),
                    },
                    wgpu::Extent3d {
                        width: n(&part["width"])?,
                        height: n(&part["height"])?,
                        depth_or_array_layers: 1,
                    },
                ),
                _ => return Err("Sampler in byte inputs".into()),
            }
        }
    }
    Ok(())
}
pub(crate) fn create_resources(
    device: &wgpu::Device,
    c: &crate::capture_io::Capture,
    copy_transport_src: bool,
) -> Result<HashMap<String, Resource>> {
    let mut resources = HashMap::new();
    for r in c.metadata["inputs"]
        .as_array()
        .unwrap()
        .iter()
        .chain(c.metadata["output"].as_array().unwrap())
    {
        let d = &r["descriptor"];
        let id = s(&r["id"])?;
        let resource = if d["kind"] == "buffer" {
            if d["offset"] != 0 {
                return Err("Replay buffer subranges are not implemented".into());
            }
            let usage = if id == "group0:0" || id == "group2:1" {
                wgpu::BufferUsages::UNIFORM
            } else {
                wgpu::BufferUsages::STORAGE
            };
            Resource::Buffer(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(id),
                size: d["size"].as_u64().ok_or("Buffer size")?,
                usage: usage
                    | wgpu::BufferUsages::COPY_DST
                    | if copy_transport_src && id == "group2:0" {
                        wgpu::BufferUsages::COPY_SRC
                    } else {
                        wgpu::BufferUsages::empty()
                    },
                mapped_at_creation: false,
            }))
        } else {
            let usage = if id.starts_with("group0:") {
                wgpu::TextureUsages::TEXTURE_BINDING
            } else {
                wgpu::TextureUsages::STORAGE_BINDING
            };
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(id),
                size: wgpu::Extent3d {
                    width: n(&d["width"])?,
                    height: n(&d["height"])?,
                    depth_or_array_layers: n(&d["layers"])?,
                },
                mip_level_count: n(&d["mipLevelCount"])?,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: format(&d["format"])?,
                usage: usage | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            Resource::Texture(texture, view)
        };
        resources.insert(id.to_string(), resource);
    }
    let sampler = &c.metadata["sampler"]["descriptor"];
    if sampler.get("compare").is_some() {
        return Err("Comparison sampler not supported".into());
    }
    let address = |key| -> Result<_> {
        Ok(match sampler[key].as_str().unwrap_or("clamp-to-edge") {
            "repeat" => wgpu::AddressMode::Repeat,
            "clamp-to-edge" => wgpu::AddressMode::ClampToEdge,
            "mirror-repeat" => wgpu::AddressMode::MirrorRepeat,
            _ => return Err("Unknown sampler address".into()),
        })
    };
    let filter = |key| -> Result<_> {
        Ok(match sampler[key].as_str().unwrap_or("nearest") {
            "linear" => wgpu::FilterMode::Linear,
            "nearest" => wgpu::FilterMode::Nearest,
            _ => return Err("Unknown sampler filter".into()),
        })
    };
    resources.insert(
        "group0:2".into(),
        Resource::Sampler(device.create_sampler(&wgpu::SamplerDescriptor {
            address_mode_u: address("addressModeU")?,
            address_mode_v: address("addressModeV")?,
            address_mode_w: address("addressModeW")?,
            mag_filter: filter("magFilter")?,
            min_filter: filter("minFilter")?,
            mipmap_filter: filter("mipmapFilter")?,
            lod_min_clamp: sampler["lodMinClamp"].as_f64().unwrap_or(0.0) as f32,
            lod_max_clamp: sampler["lodMaxClamp"].as_f64().unwrap_or(32.0) as f32,
            anisotropy_clamp: sampler["maxAnisotropy"].as_u64().unwrap_or(1).try_into()?,
            ..Default::default()
        })),
    );
    Ok(resources)
}
