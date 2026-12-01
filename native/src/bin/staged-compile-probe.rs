//! Creates every exported staged compute pipeline on the selected real backend.
//! No scene resources, dispatches, rendered image or performance acceptance.

use std::{error::Error, path::Path, time::Instant};

#[path = "../gfx/dxc_discovery.rs"]
mod dxc_discovery;
#[path = "../gfx/instance.rs"]
mod instance;

fn main() -> Result<(), Box<dyn Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let backend = match args.first().map(String::as_str) {
        None | Some("vulkan") => wgpu::Backends::VULKAN,
        Some("dx12") => wgpu::Backends::DX12,
        _ => {
            return Err(
                "Usage: staged-compile-probe [vulkan|dx12] [direct|glass|specular|glossy]".into(),
            )
        }
    };
    let selected_graph = args.get(1).map(String::as_str);
    let single_file = selected_graph == Some("--file") && args.len() == 4;
    if !single_file && (args.len() > 2
        || selected_graph
            .is_some_and(|name| !["direct", "glass", "specular", "glossy"].contains(&name)))
    {
        return Err(
            "Usage: staged-compile-probe [vulkan|dx12] [direct|glass|specular|glossy] or <backend> --file <wgsl> <entry>".into(),
        );
    }
    let setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })?;
    if let Some(note) = setup.compiler_note {
        println!("compiler={note} legacy_fallback={}", setup.legacy_fallback);
    }
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("No adapter for selected backend")?;
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    if !adapter.features().contains(features) {
        return Err(
            "Adapter does not expose the storage-texture features required by the staged graph"
                .into(),
        );
    }
    let info = adapter.get_info();
    println!("backend={:?} adapter={}", info.backend, info.name);
    let (device, _) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("staged-compile-probe"),
            required_features: features,
            // This diagnostic admits the adapter's limits; it is not a portable
            // production minimum-capability policy or an allocation request.
            required_limits: adapter.limits(),
            memory_hints: wgpu::MemoryHints::Performance,
        },
        None,
    ))?;
    let compile = |file: &Path, entry: &str| -> Result<(), Box<dyn Error>> {
        let label = file.to_string_lossy();
        let source = std::fs::read_to_string(file)?;
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let started = Instant::now();
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(&label),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let _pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(&label),
            layout: None,
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        });
        device.poll(wgpu::Maintain::Wait);
        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            return Err(format!("{label}: {error}").into());
        }
        println!("PASS {label} entry={entry} ms={:.1}", started.elapsed().as_secs_f64() * 1000.0);
        Ok(())
    };
    if single_file {
        return compile(Path::new(&args[2]), &args[3]);
    }
    let catalog: serde_json::Value = serde_json::from_str(include_str!(
        "../../shaders/generated/ray-staged-manifest.json"
    ))?;
    let generated = Path::new(env!("CARGO_MANIFEST_DIR")).join("shaders/generated");
    let mut count = 0;
    for graph in catalog["graphs"]
        .as_array()
        .ok_or("Missing staged graphs")?
    {
        if selected_graph.is_some_and(|name| graph["id"].as_str() != Some(name)) {
            continue;
        }
        for stage in graph["stages"].as_array().ok_or("Missing graph stages")? {
            let file = stage["file"].as_str().ok_or("Missing stage file")?;
            let entry = stage["entryPoint"].as_str().ok_or("Missing stage entry")?;
            compile(&generated.join(file), entry)?;
            count += 1;
        }
    }
    if count == 0 {
        return Err("No matching staged pipelines".into());
    }
    println!("PASS {count} actual native compute pipelines; no dispatch/image/FPS claim");
    Ok(())
}
