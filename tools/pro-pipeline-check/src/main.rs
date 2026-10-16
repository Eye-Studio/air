//! Compile one exported browser Pro module with its captured production layouts.
//! No dispatch, resource data, image or FPS acceptance is provided here.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{num::NonZeroU64, path::Path, time::Instant};

fn number(value: &Value) -> u32 {
    u32::try_from(value.as_u64().expect("unsigned integer required")).unwrap()
}

fn string_or<'a>(value: &'a Value, key: &str, default: &'a str) -> &'a str {
    match value.get(key) {
        None => default,
        Some(field) => field.as_str().expect("descriptor string required"),
    }
}

fn bool_or(value: &Value, key: &str, default: bool) -> bool {
    match value.get(key) {
        None => default,
        Some(field) => field.as_bool().expect("descriptor boolean required"),
    }
}

fn entry(value: &Value) -> wgpu::BindGroupLayoutEntry {
    let binding_kinds = ["buffer", "storageTexture", "texture", "sampler"];
    let kinds: Vec<_> = binding_kinds
        .iter()
        .filter_map(|key| value.get(*key))
        .collect();
    assert_eq!(kinds.len(), 1, "one binding resource descriptor required");
    assert!(
        kinds[0].is_object(),
        "binding resource descriptor object required"
    );
    assert_eq!(
        number(&value["visibility"]),
        4,
        "compute visibility required"
    );
    let ty = if let Some(buffer) = value.get("buffer") {
        wgpu::BindingType::Buffer {
            ty: match string_or(buffer, "type", "uniform") {
                "uniform" => wgpu::BufferBindingType::Uniform,
                "storage" => wgpu::BufferBindingType::Storage { read_only: false },
                "read-only-storage" => wgpu::BufferBindingType::Storage { read_only: true },
                other => panic!("unsupported buffer type {other}"),
            },
            has_dynamic_offset: bool_or(buffer, "hasDynamicOffset", false),
            min_binding_size: NonZeroU64::new(match buffer.get("minBindingSize") {
                None => 0,
                Some(field) => field.as_u64().expect("descriptor unsigned size required"),
            }),
        }
    } else if let Some(texture) = value.get("storageTexture") {
        assert_eq!(string_or(texture, "viewDimension", "2d"), "2d");
        wgpu::BindingType::StorageTexture {
            access: match string_or(texture, "access", "write-only") {
                "read-only" => wgpu::StorageTextureAccess::ReadOnly,
                "write-only" => wgpu::StorageTextureAccess::WriteOnly,
                "read-write" => wgpu::StorageTextureAccess::ReadWrite,
                other => panic!("unsupported storage access {other}"),
            },
            format: match texture["format"].as_str().unwrap() {
                "rgba16float" => wgpu::TextureFormat::Rgba16Float,
                "rgba32float" => wgpu::TextureFormat::Rgba32Float,
                other => panic!("unsupported storage format {other}"),
            },
            view_dimension: wgpu::TextureViewDimension::D2,
        }
    } else if let Some(texture) = value.get("texture") {
        assert_eq!(string_or(texture, "sampleType", "float"), "float");
        assert_eq!(
            string_or(texture, "viewDimension", "2d"),
            "2d",
            "unsupported sampled texture dimension"
        );
        assert!(
            !bool_or(texture, "multisampled", false),
            "unsupported multisampled texture"
        );
        wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        }
    } else if let Some(sampler) = value.get("sampler") {
        assert_eq!(
            string_or(sampler, "type", "filtering"),
            "filtering",
            "unsupported sampler descriptor"
        );
        wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)
    } else {
        panic!("unsupported binding descriptor {value}");
    };
    wgpu::BindGroupLayoutEntry {
        binding: number(&value["binding"]),
        visibility: wgpu::ShaderStages::COMPUTE,
        ty,
        count: None,
    }
}

fn main() {
    pollster::block_on(run());
}

async fn run() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(
        args.len(),
        4,
        "air-pro-pipeline-check <capture-directory> <module-label> <vulkan>"
    );
    assert_eq!(args[3], "vulkan", "explicit supported backend required");
    let root = Path::new(&args[1]);
    let manifest: Value =
        serde_json::from_slice(&std::fs::read(root.join("manifest.json")).unwrap()).unwrap();
    let matches: Vec<_> = manifest["shaders"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|shader| shader["label"] == args[2])
        .collect();
    assert_eq!(matches.len(), 1, "exactly one selected module required");
    let selected = matches[0];
    let file = selected["file"].as_str().unwrap();
    assert_eq!(
        Path::new(file).file_name().unwrap().to_str().unwrap(),
        file,
        "plain file name required"
    );
    let source = std::fs::read_to_string(root.join(file)).unwrap();
    verify_source(&source, selected);
    println!(
        "source={} label={} verified_sha256={} actual_crc32={:08x}",
        manifest["sourceRoot"],
        args[2],
        selected["sha256"],
        crc32fast::hash(source.as_bytes())
    );
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            ..Default::default()
        })
        .await
        .expect("Vulkan adapter");
    println!("adapter={:?}", adapter.get_info());
    let (device, _queue) = adapter
        .request_device(
            &wgpu::DeviceDescriptor {
                required_features: wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES,
                required_limits: wgpu::Limits {
                    max_storage_textures_per_shader_stage: 8,
                    ..Default::default()
                },
                ..Default::default()
            },
            None,
        )
        .await
        .unwrap();
    let groups: Vec<_> = selected["bindGroupLayouts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|group| {
            let entries: Vec<_> = group["entries"]
                .as_array()
                .unwrap()
                .iter()
                .map(entry)
                .collect();
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: None,
                entries: &entries,
            })
        })
        .collect();
    let references: Vec<_> = groups.iter().collect();
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None,
        bind_group_layouts: &references,
        push_constant_ranges: &[],
    });
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let start = Instant::now();
    println!("phase=module begin");
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(&args[2]),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let module_ms = start.elapsed().as_secs_f64() * 1000.0;
    if let Some(error) = device.pop_error_scope().await {
        panic!("module: {error}");
    }
    println!("phase=pipeline begin module_ms={module_ms:.3}");
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let start = Instant::now();
    let _pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(&args[2]),
        layout: Some(&layout),
        module: &module,
        entry_point: Some(selected["entryPoint"].as_str().unwrap()),
        compilation_options: Default::default(),
        cache: None,
    });
    let pipeline_ms = start.elapsed().as_secs_f64() * 1000.0;
    if let Some(error) = device.pop_error_scope().await {
        panic!("pipeline: {error}");
    }
    println!("PASS label={} module_ms={module_ms:.3} pipeline_ms={pipeline_ms:.3}; compile/layout only, no dispatch/image/FPS", args[2]);
}

fn verify_source(source: &str, selected: &Value) {
    assert_eq!(source.len() as u64, selected["bytes"].as_u64().unwrap());
    assert_eq!(
        format!("{:x}", Sha256::digest(source.as_bytes())),
        selected["sha256"].as_str().unwrap(),
        "source SHA-256 mismatch"
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn malformed_explicit_fields_are_not_defaulted() {
        for binding in [
            json!({"texture":{"multisampled":1}}),
            json!({"texture":false}),
            json!({"texture":{"sampleType":null}}),
            json!({"storageTexture":{"format":"rgba16float","access":4}}),
            json!({"sampler":{"type":false}}),
            json!({"buffer":{"hasDynamicOffset":"false"}}),
            json!({"buffer":{"minBindingSize":-1}}),
        ] {
            let mut descriptor = binding;
            descriptor["visibility"] = json!(4);
            descriptor["binding"] = json!(0);
            assert!(std::panic::catch_unwind(|| entry(&descriptor)).is_err());
        }
    }

    #[test]
    fn same_length_tampering_rejected() {
        let metadata = json!({"bytes":3,"sha256":format!("{:x}",Sha256::digest(b"abc"))});
        verify_source("abc", &metadata);
        assert!(std::panic::catch_unwind(|| verify_source("abd", &metadata)).is_err());
    }

    #[test]
    fn texture_defaults_and_unsupported_dimensions() {
        let implicit = entry(&json!({"binding":0,"visibility":4,"texture":{}}));
        let explicit = entry(
            &json!({"binding":0,"visibility":4,"texture":{"sampleType":"float","viewDimension":"2d","multisampled":false}}),
        );
        assert_eq!(implicit, explicit);
        for texture in [
            json!({"viewDimension":"cube"}),
            json!({"multisampled":true}),
        ] {
            assert!(std::panic::catch_unwind(|| entry(
                &json!({"binding":0,"visibility":4,"texture":texture})
            ))
            .is_err());
        }
    }

    #[test]
    fn storage_and_sampler_defaults_match_explicit_descriptors() {
        assert_eq!(
            entry(&json!({"binding":0,"visibility":4,"sampler":{}})),
            entry(&json!({"binding":0,"visibility":4,"sampler":{"type":"filtering"}}))
        );
        assert_eq!(
            entry(&json!({"binding":0,"visibility":4,"storageTexture":{"format":"rgba16float"}})),
            entry(
                &json!({"binding":0,"visibility":4,"storageTexture":{"format":"rgba16float","access":"write-only","viewDimension":"2d"}})
            )
        );
    }
}
