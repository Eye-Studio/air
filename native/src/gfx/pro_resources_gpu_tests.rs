use super::*;
use crate::gfx::{pro_trace::ProTracePass, shader_profile::ShaderProfile};

fn check_binding(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    specs: &[ImageBinding],
    primary: &ProTraceTargets,
    extra: &[(u32, &wgpu::Texture)],
    label: &str,
    expected_error: Option<&str>,
) {
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let result: Result<wgpu::BindGroup, String> =
        bind_images(device, layout, specs, primary, extra);
    let gpu_error = pollster::block_on(device.pop_error_scope());
    assert!(gpu_error.is_none(), "{label}: WGPU error {gpu_error:?}");
    match expected_error {
        None => {
            let _group: wgpu::BindGroup = result.unwrap_or_else(|error| panic!("{label}: {error}"));
        }
        Some(expected) => match result {
            Ok(_) => panic!("{label}: invalid images admitted"),
            Err(error) => assert!(
                error.contains(expected),
                "{label}: expected {expected:?}, got {error:?}"
            ),
        },
    }
}

#[test]
#[ignore = "Explicit native GPU admission; run with AIR_GPU_BACKEND=vulkan or dx12"]
fn native_pro_images_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("Requested GPU backend has no adapter");
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    let limits = wgpu::Limits {
        max_storage_textures_per_shader_stage: 7,
        ..Default::default()
    };
    assert!(adapter.features().contains(features));
    assert!(limits.check_limits(&adapter.limits()));
    println!("Pro image admission adapter: {:?}", adapter.get_info());
    let (device, _queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: limits,
            ..Default::default()
        },
        None,
    ))
    .expect("GPU device creation failed");
    let trace = pollster::block_on(ProTracePass::new_for_profile(&device, ShaderProfile::Lab))
        .expect("Lab trace pipeline creation failed");

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let primary = trace.create_targets(&device, 13, 9).unwrap();
    assert_eq!(primary.dimensions(), (13, 9));
    assert_eq!(primary.textures().len(), 4);
    let specs = image_bindings("specular").unwrap();
    assert_eq!(
        specs.iter().map(|spec| spec.binding).collect::<Vec<_>>(),
        [0, 1, 2, 3, 4, 8, 9]
    );
    for spec in &specs[4..] {
        assert_eq!(spec.format, wgpu::TextureFormat::Rgba16Float);
        assert_eq!(
            spec.access,
            if spec.binding == 9 {
                wgpu::StorageTextureAccess::WriteOnly
            } else {
                wgpu::StorageTextureAccess::ReadOnly
            }
        );
    }
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("specular-image-admission-fixture"),
        entries: &layout_entries(&specs),
    });
    let read_a = image(&device, "read-a", 13, 9, wgpu::TextureFormat::Rgba16Float).unwrap();
    let read_b = image(&device, "read-b", 13, 9, wgpu::TextureFormat::Rgba16Float).unwrap();
    let output = image(&device, "output", 13, 9, wgpu::TextureFormat::Rgba16Float).unwrap();
    let wrong_format = image(
        &device,
        "wrong-format",
        13,
        9,
        wgpu::TextureFormat::Rgba32Float,
    )
    .unwrap();
    let wrong_size = image(
        &device,
        "wrong-size",
        12,
        9,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mip_two = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("two-mip-read-input"),
        size: wgpu::Extent3d {
            width: 13,
            height: 9,
            depth_or_array_layers: 1,
        },
        mip_level_count: 2,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::STORAGE_BINDING,
        view_formats: &[],
    });
    let setup_error = pollster::block_on(device.pop_error_scope());
    assert!(setup_error.is_none(), "Fixture setup: {setup_error:?}");

    // Clone preserves GPU resource identity; equal descriptors alone do not.
    let read_alias: wgpu::Texture = read_a.clone();
    let write_alias: wgpu::Texture = read_b.clone();
    assert_eq!(read_a, read_alias);
    assert_eq!(read_b, write_alias);
    assert_ne!(read_a, read_b);
    assert_ne!(read_b, output);
    assert_eq!(mip_two.mip_level_count(), 2);
    let cases: &[(&str, &[(u32, &wgpu::Texture)], Option<&str>)] = &[
        ("normal", &[(4, &read_a), (8, &read_b), (9, &output)], None),
        (
            "read/read alias",
            &[(4, &read_a), (8, &read_alias), (9, &output)],
            None,
        ),
        (
            "two-mip input uses mip zero only",
            &[(4, &mip_two), (8, &read_b), (9, &output)],
            None,
        ),
        (
            "missing extra",
            &[(4, &read_a), (8, &read_b)],
            Some("binding count differs"),
        ),
        (
            "duplicate extra",
            &[(4, &read_a), (4, &read_b), (9, &output)],
            Some("Duplicate/reserved"),
        ),
        (
            "wrong format",
            &[(4, &wrong_format), (8, &read_b), (9, &output)],
            Some("shape/format/usage mismatch"),
        ),
        (
            "wrong size",
            &[(4, &read_a), (8, &wrong_size), (9, &output)],
            Some("shape/format/usage mismatch"),
        ),
        (
            "wrong output format",
            &[(4, &read_a), (8, &read_b), (9, &wrong_format)],
            Some("shape/format/usage mismatch"),
        ),
        (
            "wrong output size",
            &[(4, &read_a), (8, &read_b), (9, &wrong_size)],
            Some("shape/format/usage mismatch"),
        ),
        (
            "read/write alias",
            &[(4, &read_a), (8, &read_b), (9, &write_alias)],
            Some("Aliased Pro input/output"),
        ),
    ];
    for (label, extra, expected_error) in cases {
        check_binding(
            &device,
            &layout,
            &specs,
            &primary,
            extra,
            label,
            *expected_error,
        );
        println!("Pro image admission passed: {label}");
    }
}
