//! Creates every exported staged compute pipeline on the selected real backend.
//! No scene resources, dispatches, rendered image or performance acceptance.

use std::{error::Error, path::Path, time::Instant};

const USAGE: &str = "\
Usage: staged-compile-probe [vulkan|dx12] [direct|glass|specular|glossy] \
[--compiler fxc|dxc] [--dxc-dir DIR] [--stage STAGE]

Legacy positional args match the first two tokens only. \
DX12 defaults to FXC (wgpu InstanceDescriptor default) when --compiler is omitted. \
Explicit --compiler dxc requires AIR_DXC_DIRECTORY or --dxc-dir with both \
dxcompiler.dll and dxil.dll; wgpu loads each DLL separately and does not fall back to FXC.";

#[derive(Clone, Debug)]
struct CompilerReport {
    label: String,
    hlsl_profile: String,
}

#[derive(Default)]
struct Cli {
    backend: Option<String>,
    graph: Option<String>,
    compiler: Option<String>,
    dxc_dir: Option<String>,
    stage: Option<String>,
}

fn parse_cli(args: Vec<String>) -> Result<Cli, String> {
    let mut cli = Cli::default();
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].as_str();
        match arg {
            "--compiler" => {
                i += 1;
                cli.compiler = Some(
                    args.get(i)
                        .ok_or("missing value for --compiler (fxc|dxc)")?
                        .clone(),
                );
                i += 1;
            }
            "--dxc-dir" => {
                i += 1;
                cli.dxc_dir = Some(
                    args.get(i)
                        .ok_or("missing value for --dxc-dir")?
                        .clone(),
                );
                i += 1;
            }
            "--stage" => {
                i += 1;
                cli.stage = Some(
                    args.get(i).ok_or("missing value for --stage")?.clone(),
                );
                i += 1;
            }
            "vulkan" | "dx12" if cli.backend.is_none() => {
                cli.backend = Some(arg.to_string());
                i += 1;
            }
            "direct" | "glass" | "specular" | "glossy" if cli.graph.is_none() => {
                cli.graph = Some(arg.to_string());
                i += 1;
            }
            other if other.starts_with('-') => {
                return Err(format!("unknown option {other}"));
            }
            other => return Err(format!("unexpected argument {other}")),
        }
    }
    Ok(cli)
}

fn dxc_directory(cli: &Cli) -> Result<Option<std::path::PathBuf>, String> {
    if let Some(dir) = &cli.dxc_dir {
        let path = std::path::PathBuf::from(dir);
        if !path.is_absolute() {
            return Err(format!(
                "--dxc-dir must be absolute; got {}",
                path.display()
            ));
        }
        return Ok(Some(path));
    }
    Ok(std::env::var_os("AIR_DXC_DIRECTORY").map(std::path::PathBuf::from))
}

fn require_dxc_pair(directory: &Path) -> Result<(String, String), String> {
    let compiler = directory.join("dxcompiler.dll");
    let validator = directory.join("dxil.dll");
    for path in [&compiler, &validator] {
        match std::fs::metadata(path) {
            Ok(meta) if meta.is_file() => {}
            Ok(_) => {
                return Err(format!(
                    "DXC path '{}' exists but is not a regular file",
                    path.display()
                ));
            }
            Err(err) => {
                return Err(format!("DXC library '{}' missing: {err}", path.display()));
            }
        }
    }
    let compiler = compiler
        .canonicalize()
        .map_err(|e| format!("canonicalize {}: {e}", compiler.display()))?;
    let validator = validator
        .canonicalize()
        .map_err(|e| format!("canonicalize {}: {e}", validator.display()))?;
    Ok((
        compiler.to_string_lossy().into_owned(),
        validator.to_string_lossy().into_owned(),
    ))
}

fn configure_dx12_compiler(
    descriptor: &mut wgpu::InstanceDescriptor,
    cli: &Cli,
) -> Result<CompilerReport, String> {
    let choice = cli
        .compiler
        .as_deref()
        .map(str::to_ascii_lowercase);
    match choice.as_deref() {
        None => Ok(CompilerReport {
            label: "FXC (wgpu default; no --compiler)".into(),
            hlsl_profile: "SM5.1".into(),
        }),
        Some("fxc") => {
            descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::Fxc;
            Ok(CompilerReport {
                label: "FXC (explicit --compiler fxc)".into(),
                hlsl_profile: "SM5.1".into(),
            })
        }
        Some("dxc") => {
            let directory = dxc_directory(cli)?
                .ok_or(
                    "explicit DXC requires --dxc-dir or AIR_DXC_DIRECTORY; \
                     no silent FXC fallback",
                )?;
            let (dxc_path, dxil_path) = require_dxc_pair(&directory)?;
            descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
                dxc_path: dxc_path.clone(),
                dxil_path: dxil_path.clone(),
            };
            Ok(CompilerReport {
                label: format!("DynamicDxc dxc={dxc_path}; dxil={dxil_path}"),
                hlsl_profile: "SM6.0+ (highest supported; requires DXC)".into(),
            })
        }
        Some(other) => Err(format!("unknown --compiler {other}; use fxc or dxc")),
    }
}

fn stage_matches(
    file: &str,
    stage_id: Option<&str>,
    selector: &str,
) -> bool {
    if file == selector
        || file == format!("ray-staged/{selector}")
        || file.ends_with(&format!("/{selector}"))
    {
        return true;
    }
    let basename = file.rsplit('/').next().unwrap_or(file);
    if basename == selector || basename.strip_suffix(".wgsl") == Some(selector) {
        return true;
    }
    stage_id.is_some_and(|id| id == selector)
}

fn main() -> Result<(), Box<dyn Error>> {
    let cli = parse_cli(std::env::args().skip(1).collect())
        .map_err(|e| format!("{e}\n{USAGE}"))?;
    let backend = match cli.backend.as_deref() {
        None | Some("vulkan") => wgpu::Backends::VULKAN,
        Some("dx12") => wgpu::Backends::DX12,
        Some(other) => {
            return Err(format!("unknown backend {other}\n{USAGE}").into());
        }
    };
    let selected_graph = cli.graph.as_deref();
    let mut instance_descriptor = wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    };
    let compiler_report = if backend.contains(wgpu::Backends::DX12) {
        configure_dx12_compiler(&mut instance_descriptor, &cli)?
    } else {
        CompilerReport {
            label: "n/a (Vulkan WGSL via Naga/SPIR-V)".into(),
            hlsl_profile: "n/a".into(),
        }
    };
    let instance = wgpu::Instance::new(&instance_descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or_else(|| {
        if cli.compiler.as_deref().is_some_and(|c| c.eq_ignore_ascii_case("dxc")) {
            "No adapter for selected backend (DXC DLL load or DX12 init may have failed; \
             both dxcompiler.dll and dxil.dll must load from the paths above)"
        } else {
            "No adapter for selected backend"
        }
    })?;
    let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    if !adapter.features().contains(features) {
        return Err(
            "Adapter does not expose the storage-texture features required by the staged graph"
                .into(),
        );
    }
    let info = adapter.get_info();
    println!(
        "backend={:?} adapter={} source=WGSL shader_profile=staged-manifest compiler={} hlsl_profile={}",
        info.backend, info.name, compiler_report.label, compiler_report.hlsl_profile
    );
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
    let catalog: serde_json::Value = serde_json::from_str(include_str!(
        "../../shaders/generated/ray-staged-manifest.json"
    ))?;
    let generated = Path::new(env!("CARGO_MANIFEST_DIR")).join("shaders/generated");
    let mut count = 0;
    for graph in catalog["graphs"]
        .as_array()
        .ok_or("Missing staged graphs")?
    {
        let graph_id = graph["id"].as_str().ok_or("Missing graph id")?;
        if selected_graph.is_some_and(|name| graph_id != name) {
            continue;
        }
        let stage_order = graph["stageOrder"].as_array();
        for (index, stage) in graph["stages"]
            .as_array()
            .ok_or("Missing graph stages")?
            .iter()
            .enumerate()
        {
            let file = stage["file"].as_str().ok_or("Missing stage file")?;
            let entry = stage["entryPoint"].as_str().ok_or("Missing stage entry")?;
            let stage_id = stage_order
                .and_then(|order| order.get(index))
                .and_then(|v| v.as_str());
            if let Some(selector) = cli.stage.as_deref() {
                if !stage_matches(file, stage_id, selector) {
                    continue;
                }
            }
            let source = std::fs::read_to_string(generated.join(file))?;
            device.push_error_scope(wgpu::ErrorFilter::Validation);
            let started = Instant::now();
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(file),
                source: wgpu::ShaderSource::Wgsl(source.into()),
            });
            let _pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(file),
                layout: None,
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            });
            device.poll(wgpu::Maintain::Wait);
            if let Some(error) = pollster::block_on(device.pop_error_scope()) {
                return Err(format!("{file}: {error}").into());
            }
            let ms = started.elapsed().as_secs_f64() * 1000.0;
            println!(
                "PASS graph={graph_id} stage={} source={file} entry={entry} compiler={} hlsl_profile={} ms={ms:.1}",
                stage_id.unwrap_or("?"),
                compiler_report.label,
                compiler_report.hlsl_profile
            );
            count += 1;
        }
    }
    if count == 0 {
        return Err(if cli.stage.is_some() {
            "No matching staged pipelines for --stage selector".into()
        } else if selected_graph.is_some() {
            "No matching staged pipelines".into()
        } else {
            "No matching staged pipelines".into()
        });
    }
    println!("PASS {count} actual native compute pipelines; no dispatch/image/FPS claim");
    Ok(())
}