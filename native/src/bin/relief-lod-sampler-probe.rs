//! Fixture-only headless Vulkan readback probe; no application integration.
use serde_json::{json, Value};
use std::{
    fs::File,
    io::Read,
    path::{Component, Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    time::Instant,
};
use wgpu::util::DeviceExt;

type ProbeResult<T> = Result<T, String>;
const MAX_ERRORS: usize = 16;

fn bounded(message: impl AsRef<str>) -> String {
    message.as_ref().chars().take(1000).collect()
}

fn read_bounded(path: &Path, limit: usize) -> ProbeResult<Vec<u8>> {
    let file = File::open(path).map_err(|e| bounded(format!("open input: {e}")))?;
    if file.metadata().map_err(|e| e.to_string())?.len() > limit as u64 {
        return Err(format!("input exceeds {limit} bytes"));
    }
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > limit {
        return Err(format!("input exceeds {limit} bytes"));
    }
    Ok(bytes)
}

fn referenced(parent: &Path, fixture: &Value, key: &str) -> ProbeResult<PathBuf> {
    let name = fixture[key]
        .as_str()
        .ok_or_else(|| format!("missing {key}"))?;
    let path = Path::new(name);
    if name.is_empty()
        || path.is_absolute()
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
        || name.contains(':')
    {
        return Err(format!(
            "{key} must be a relative path without parent escapes"
        ));
    }
    let resolved = parent
        .join(path)
        .canonicalize()
        .map_err(|e| bounded(format!("{key}: {e}")))?;
    // Canonical containment also rejects symlinks/junctions that leave the fixture directory.
    if !resolved.starts_with(parent) || !resolved.is_file() {
        return Err(format!("{key} escapes fixture parent or is not a file"));
    }
    Ok(resolved)
}

struct Expected {
    height: f64,
    valid: f32,
    tolerance: f64,
}

fn number(value: &Value, key: &str) -> ProbeResult<f64> {
    value[key]
        .as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| format!("{key} must be finite numeric"))
}

fn validate_abi(module: &naga::Module, float_packet: bool) -> ProbeResult<()> {
    let mut seen = [false; 3];
    for (_, global) in module.global_variables.iter() {
        let Some(binding) = &global.binding else {
            continue;
        };
        if binding.group != 0 || binding.binding > 2 {
            return Err("shader resources must be exactly group 0 bindings 0..2".into());
        }
        let index = binding.binding as usize;
        let access = if index == 2 {
            naga::StorageAccess::LOAD | naga::StorageAccess::STORE
        } else {
            naga::StorageAccess::LOAD
        };
        if global.space != (naga::AddressSpace::Storage { access }) || seen[index] {
            return Err("shader storage access or duplicate binding violates ABI".into());
        }
        let naga::TypeInner::Array {
            base,
            size: naga::ArraySize::Dynamic,
            stride,
        } = &module.types[global.ty].inner
        else {
            return Err("shader bindings must be runtime-sized arrays".into());
        };
        let expected = if index == 0 {
            naga::TypeInner::Scalar(naga::Scalar {
                kind: if float_packet {
                    naga::ScalarKind::Float
                } else {
                    naga::ScalarKind::Uint
                },
                width: 4,
            })
        } else {
            naga::TypeInner::Vector {
                size: naga::VectorSize::Bi,
                scalar: naga::Scalar {
                    kind: naga::ScalarKind::Float,
                    width: 4,
                },
            }
        };
        if module.types[*base].inner != expected || *stride != if index == 0 { 4 } else { 8 } {
            return Err(
                "binding 0 scalar type must match fixture schema; bindings 1/2 array<vec2f>".into(),
            );
        }
        seen[index] = true;
    }
    if seen != [true; 3] {
        return Err("missing shader ABI binding".into());
    }
    Ok(())
}

fn check_scope(device: &wgpu::Device) -> ProbeResult<()> {
    match pollster::block_on(device.pop_error_scope()) {
        Some(e) => Err(bounded(format!("GPU validation: {e}"))),
        None => Ok(()),
    }
}

struct OwnedGpu {
    device: wgpu::Device,
    buffers: Vec<wgpu::Buffer>,
}

impl Drop for OwnedGpu {
    fn drop(&mut self) {
        for buffer in &self.buffers {
            buffer.unmap();
            buffer.destroy();
        }
        self.device.destroy();
    }
}

fn run(report: &mut Value) -> ProbeResult<()> {
    let input_start = Instant::now();
    let mut args = std::env::args_os().skip(1);
    let path = PathBuf::from(
        args.next()
            .ok_or("usage: relief-lod-sampler-probe <absolute fixture.json>")?,
    );
    if args.next().is_some() || !path.is_absolute() {
        return Err("exactly one absolute fixture path is required".into());
    }
    let path = path
        .canonicalize()
        .map_err(|e| bounded(format!("fixture: {e}")))?;
    let parent = path.parent().ok_or("fixture has no parent")?;
    let fixture: Value = serde_json::from_slice(&read_bounded(&path, 1024 * 1024)?)
        .map_err(|e| bounded(format!("fixture JSON: {e}")))?;
    let float_packet = fixture["schema"] == "air-fine-relief-lod-sampling-probe-v1"
        || fixture["schema"] == "air-relief-lod-advance-probe-v1";
    if !float_packet && fixture["schema"] != "air-relief-lod-sampler-probe-v1" {
        return Err("unsupported fixture schema".into());
    }
    let rows = fixture["expected"]
        .as_array()
        .ok_or("expected must be an array")?;
    if !(1..=4096).contains(&rows.len()) {
        return Err("expected count must be 1..4096".into());
    }
    let count = rows.len();
    report["count"] = json!(count);
    let expected = rows
        .iter()
        .map(|row| {
            let height = number(row, "height")?;
            let valid = number(row, "valid")?;
            let tolerance = number(row, "tolerance")?;
            if (valid != 0.0 && valid != 1.0) || tolerance < 0.0 || (valid == 0.0 && height != 0.0)
            {
                return Err(
                    "expected valid must be 0/1, tolerance nonnegative, invalid height zero".into(),
                );
            }
            Ok(Expected {
                height,
                valid: valid as f32,
                tolerance,
            })
        })
        .collect::<ProbeResult<Vec<_>>>()?;
    let shader = String::from_utf8(read_bounded(
        &referenced(parent, &fixture, "shaderFile")?,
        64 * 1024,
    )?)
    .map_err(|_| "shader must be UTF-8")?;
    let packet = read_bounded(
        &referenced(parent, &fixture, "packetFile")?,
        if float_packet {
            64 * 1024 * 1024
        } else {
            8 * 1024 * 1024
        },
    )?;
    let queries = read_bounded(&referenced(parent, &fixture, "queriesFile")?, 64 * 1024)?;
    if packet.is_empty() || packet.len() % 4 != 0 {
        return Err("packet must be nonempty with byte length divisible by four".into());
    }
    if queries.len() != count * 8 {
        return Err(
            "queries byte length must equal expected count * 8 (interleaved f32 UV)".into(),
        );
    }
    let module =
        naga::front::wgsl::parse_str(&shader).map_err(|e| bounded(e.emit_to_string(&shader)))?;
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::empty(),
    )
    .validate(&module)
    .map_err(|e| bounded(format!("Naga: {e}")))?;
    validate_abi(&module, float_packet)?;
    if !module.entry_points.iter().any(|e| {
        e.name == "cs" && e.stage == naga::ShaderStage::Compute && e.workgroup_size == [64, 1, 1]
    }) {
        return Err("shader must expose compute cs with workgroup_size(64,1,1)".into());
    }
    report["timingsMs"]["inputAndNaga"] = json!(input_start.elapsed().as_secs_f64() * 1000.0);

    let setup_start = Instant::now();
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        flags: wgpu::InstanceFlags::VALIDATION,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("no high-performance Vulkan adapter")?;
    let info = adapter.get_info();
    report["adapterInfo"] = json!({
        "name": bounded(&info.name), "vendor": info.vendor, "device": info.device,
        "deviceType": format!("{:?}", info.device_type), "backend": format!("{:?}", info.backend),
        "driver": bounded(&info.driver), "driverInfo": bounded(&info.driver_info)
    });
    if info.backend != wgpu::Backend::Vulkan
        || !matches!(
            info.device_type,
            wgpu::DeviceType::DiscreteGpu | wgpu::DeviceType::IntegratedGpu
        )
    {
        return Err("requires a hardware Vulkan GPU (no CPU/software/unknown adapter)".into());
    }
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("relief-lod-sampler-probe"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default(),
            memory_hints: wgpu::MemoryHints::MemoryUsage,
        },
        None,
    ))
    .map_err(|e| bounded(format!("request device: {e}")))?;
    let mut owned = OwnedGpu {
        device,
        buffers: Vec::new(),
    };
    let uncaptured = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink = Arc::clone(&uncaptured);
    owned.device.on_uncaptured_error(Box::new(move |e| {
        let mut errors = sink.lock().unwrap_or_else(|p| p.into_inner());
        if errors.len() < MAX_ERRORS {
            errors.push(bounded(e.to_string()));
        }
    }));
    let device = &owned.device;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let shader_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("fixture WGSL"),
        source: wgpu::ShaderSource::Wgsl(shader.into()),
    });
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("packet/query/output ABI"),
        entries: &[0, 1, 2].map(|binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage {
                    read_only: binding != 2,
                },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        }),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None,
        bind_group_layouts: &[&layout],
        push_constant_ranges: &[],
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("fixture cs"),
        layout: Some(&pipeline_layout),
        module: &shader_module,
        entry_point: Some("cs"),
        compilation_options: Default::default(),
        cache: None,
    });
    check_scope(device)?;
    report["timingsMs"]["adapterDeviceAndPipeline"] =
        json!(setup_start.elapsed().as_secs_f64() * 1000.0);

    device.push_error_scope(wgpu::ErrorFilter::Validation);
    for (label, contents, usage) in [
        ("packet", packet.as_slice(), wgpu::BufferUsages::STORAGE),
        ("queries", queries.as_slice(), wgpu::BufferUsages::STORAGE),
    ] {
        owned.buffers.push(
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some(label),
                contents,
                usage,
            }),
        );
    }
    // Both lanes must be overwritten; zero-initialized output could hide omitted work.
    let poison = vec![f32::NAN; count * 2];
    owned.buffers.push(
        device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("poisoned output"),
            contents: bytemuck::cast_slice(&poison),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        }),
    );
    let bytes = (count * 8) as u64;
    owned
        .buffers
        .push(device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        }));
    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &layout,
        entries: &[0, 1, 2].map(|binding| wgpu::BindGroupEntry {
            binding,
            resource: owned.buffers[binding as usize].as_entire_binding(),
        }),
    });
    check_scope(device)?;
    let dispatch_start = Instant::now();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bind_group, &[]);
        pass.dispatch_workgroups((count as u32).div_ceil(64), 1, 1);
    }
    encoder.copy_buffer_to_buffer(&owned.buffers[2], 0, &owned.buffers[3], 0, bytes);
    queue.submit(Some(encoder.finish()));
    let slice = owned.buffers[3].slice(..);
    let (tx, rx) = mpsc::sync_channel(1);
    slice.map_async(wgpu::MapMode::Read, move |result| {
        let _ = tx.send(result);
    });
    device.poll(wgpu::Maintain::Wait);
    let mapped = rx.recv().map_err(|e| e.to_string())?;
    check_scope(device)?;
    mapped.map_err(|e| bounded(format!("readback map: {e}")))?;
    report["timingsMs"]["dispatchCopyAndMap"] =
        json!(dispatch_start.elapsed().as_secs_f64() * 1000.0);
    let data = slice.get_mapped_range();
    let mut max_error = 0.0_f64;
    let mut mismatches = 0usize;
    let mut errors = Vec::new();
    for (index, (row, expected)) in data.chunks_exact(8).zip(&expected).enumerate() {
        let height = f32::from_le_bytes(row[0..4].try_into().unwrap());
        let valid = f32::from_le_bytes(row[4..8].try_into().unwrap());
        let error = (height as f64 - expected.height).abs();
        if error.is_finite() {
            max_error = max_error.max(error);
        }
        if !height.is_finite()
            || valid != expected.valid
            || !error.is_finite()
            || error > expected.tolerance
            || (expected.valid == 0.0 && height != 0.0)
        {
            mismatches += 1;
            if errors.len() < MAX_ERRORS {
                errors.push(json!({"index": index, "height": format!("{height:?}"),
                    "valid": format!("{valid:?}"), "expectedHeight": expected.height,
                    "expectedValid": expected.valid, "tolerance": expected.tolerance}));
            }
        }
    }
    drop(data);
    owned.buffers[3].unmap();
    let gpu_errors = uncaptured.lock().unwrap_or_else(|p| p.into_inner());
    for error in gpu_errors.iter() {
        if errors.len() < MAX_ERRORS {
            errors.push(json!({"gpu": error}));
        }
    }
    report["maxError"] = json!(max_error);
    report["mismatchCount"] = json!(mismatches);
    report["uncapturedErrorCount"] = json!(gpu_errors.len());
    report["errors"] = json!(errors);
    if mismatches != 0 || !gpu_errors.is_empty() {
        return Err("GPU readback comparison or uncaptured GPU error failed".into());
    }
    Ok(())
}

fn main() {
    let start = Instant::now();
    let mut report = json!({"schema": "air-relief-lod-sampler-probe-result-v1", "ok": false,
        "adapterInfo": null, "count": 0, "maxError": null, "errors": [],
        "timingKind": "host-wall-clock-ms-not-GPU-timestamps-or-FPS", "timingsMs": {}});
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&mut report)));
    let result = match outcome {
        Ok(result) => result,
        Err(_) => Err("probe panicked; GPU/device or host failure".into()),
    };
    if let Err(error) = &result {
        let errors = report["errors"].as_array_mut().unwrap();
        if errors.len() < MAX_ERRORS {
            errors.push(json!({"failure": bounded(error)}));
        }
    }
    report["ok"] = json!(result.is_ok());
    report["timingsMs"]["totalIncludingCleanup"] = json!(start.elapsed().as_secs_f64() * 1000.0);
    println!("{report}");
    if result.is_err() {
        std::process::exit(1);
    }
}
