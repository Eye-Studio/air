//! Resource contracts exported by the browser RHI, shared by native Pro passes.
use super::pro_trace::ProTraceTargets;
#[cfg(test)]
#[path = "pro_resources_gpu_tests.rs"]
mod gpu_tests;

#[derive(Clone, Debug)]
pub struct ImageBinding {
    pub binding: u32,
    pub format: wgpu::TextureFormat,
    pub access: wgpu::StorageTextureAccess,
}
pub fn image_bindings(pass: &str) -> Result<Vec<ImageBinding>, String> {
    let json: serde_json::Value = serde_json::from_str(include_str!(
        concat!(env!("OUT_DIR"), "/air-shaders/ray-resource-contract.json")
    ))
    .map_err(|e| e.to_string())?;
    if json["schemaVersion"] != 1 || json["sceneGroup"] != 0 || json["targetGroup"] != 1 {
        return Err("Unsupported Pro image contract".into());
    }
    let layout = json["passLayouts"][pass]
        .as_str()
        .ok_or("Missing Pro pass layout")?;
    let mut out = Vec::new();
    for item in json["layouts"][layout]
        .as_array()
        .ok_or("Missing Pro image layout")?
    {
        let binding = item["binding"]
            .as_u64()
            .and_then(|b| u32::try_from(b).ok())
            .ok_or("Invalid image binding")?;
        if out.iter().any(|b: &ImageBinding| b.binding == binding) {
            return Err("Duplicate image binding".into());
        }
        let texture = &item["storageTexture"];
        let format = match texture["format"].as_str() {
            Some("rgba16float") => wgpu::TextureFormat::Rgba16Float,
            Some("rgba32float") => wgpu::TextureFormat::Rgba32Float,
            _ => return Err("Unsupported Pro image format".into()),
        };
        let access = match texture["access"].as_str() {
            Some("read-only") => wgpu::StorageTextureAccess::ReadOnly,
            Some("write-only") => wgpu::StorageTextureAccess::WriteOnly,
            _ => return Err("Unsupported Pro image access".into()),
        };
        if texture["viewDimension"] != "2d" {
            return Err("Unsupported Pro image dimension".into());
        }
        out.push(ImageBinding {
            binding,
            format,
            access,
        });
    }
    if out.is_empty() {
        return Err("Empty Pro image contract".into());
    }
    Ok(out)
}
pub fn layout_entries(specs: &[ImageBinding]) -> Vec<wgpu::BindGroupLayoutEntry> {
    specs
        .iter()
        .map(|s| wgpu::BindGroupLayoutEntry {
            binding: s.binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::StorageTexture {
                access: s.access,
                format: s.format,
                view_dimension: wgpu::TextureViewDimension::D2,
            },
            count: None,
        })
        .collect()
}
pub fn image(
    device: &wgpu::Device,
    label: &str,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> Result<wgpu::Texture, String> {
    image_with_usage(
        device,
        label,
        width,
        height,
        format,
        wgpu::TextureUsages::empty(),
    )
}

pub fn image_with_usage(
    device: &wgpu::Device,
    label: &str,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
    extra: wgpu::TextureUsages,
) -> Result<wgpu::Texture, String> {
    if width == 0
        || height == 0
        || width > device.limits().max_texture_dimension_2d
        || height > device.limits().max_texture_dimension_2d
    {
        return Err("Invalid Pro image dimensions".into());
    }
    Ok(device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::STORAGE_BINDING
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC
            | wgpu::TextureUsages::COPY_DST
            | extra,
        view_formats: &[],
    }))
}
pub fn bind_images(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    specs: &[ImageBinding],
    primary: &ProTraceTargets,
    extra: &[(u32, &wgpu::Texture)],
) -> Result<wgpu::BindGroup, String> {
    let (width, height) = primary.dimensions();
    if extra.len() != specs.iter().filter(|s| s.binding >= 4).count() {
        return Err("Pro extra image binding count differs from contract".into());
    }
    for (i, (binding, _)) in extra.iter().enumerate() {
        if *binding < 4 || extra[..i].iter().any(|(b, _)| b == binding) {
            return Err("Duplicate/reserved Pro extra image".into());
        }
    }
    let mut textures = Vec::new();
    for spec in specs {
        let texture = if spec.binding < 4 {
            primary
                .textures()
                .get(spec.binding as usize)
                .ok_or("Missing primary image")?
        } else {
            extra
                .iter()
                .find(|(b, _)| *b == spec.binding)
                .ok_or("Missing Pro image")?
                .1
        };
        if texture.width() != width
            || texture.height() != height
            || texture.depth_or_array_layers() != 1
            || texture.dimension() != wgpu::TextureDimension::D2
            || texture.sample_count() != 1
            || texture.format() != spec.format
            || !texture
                .usage()
                .contains(wgpu::TextureUsages::STORAGE_BINDING)
        {
            return Err(format!(
                "Pro image {} shape/format/usage mismatch",
                spec.binding
            ));
        }
        for (prior, previous) in textures.iter().enumerate() {
            if *previous == texture
                && (spec.access != wgpu::StorageTextureAccess::ReadOnly
                    || specs[prior].access != wgpu::StorageTextureAccess::ReadOnly)
            {
                return Err("Aliased Pro input/output image".into());
            }
        }
        textures.push(texture);
    }
    let views = textures
        .iter()
        .map(|t| {
            t.create_view(&wgpu::TextureViewDescriptor {
                base_mip_level: 0,
                mip_level_count: Some(1),
                base_array_layer: 0,
                array_layer_count: Some(1),
                dimension: Some(wgpu::TextureViewDimension::D2),
                ..Default::default()
            })
        })
        .collect::<Vec<_>>();
    let entries = specs
        .iter()
        .zip(&views)
        .map(|(s, v)| wgpu::BindGroupEntry {
            binding: s.binding,
            resource: wgpu::BindingResource::TextureView(v),
        })
        .collect::<Vec<_>>();
    Ok(device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("pro-images"),
        layout,
        entries: &entries,
    }))
}
