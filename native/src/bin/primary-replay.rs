//! Isolated current Primary over retained scene bytes, not an ordinary frame/FPS.
#[path = "primary-replay/batch.rs"]
mod batch;
#[path = "specular-replay/capture_io.rs"]
mod capture_io;
#[path = "../gfx/dxc_discovery.rs"]
mod dxc_discovery;
#[path = "../gfx/instance.rs"]
mod instance;
#[path = "specular-replay/resources.rs"]
mod resources;

use resources::{create_resources, layout_entry, make_group, restore};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    error::Error,
    fs,
    io::Write,
    path::Path,
    sync::{Arc, Mutex},
    time::Instant,
};
type Result<T> = std::result::Result<T, Box<dyn Error>>;
const CAPTURE: &str = "bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b";
const SOURCE: &str = "cfd6712d96424c3a52543adaab33dbb6ba498e6f17d781de07f30f1d02ee6b78";
const REGIONAL_SOURCE: &str = "d6222739fed970f2fff875b4d043067bf8144ed882a3183b14977cdfa37c1c2f";
const WIDTH: u32 = 788;
const HEIGHT: u32 = 559;
const DRAWS: usize = 8;

fn require(ok: bool, message: &str) -> Result<()> {
    if !ok {
        return Err(message.into());
    }
    Ok(())
}
fn save(path: &Path, bytes: &[u8]) -> Result<()> {
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?
        .write_all(bytes)?;
    Ok(())
}
fn interval_ms(begin: u64, end: u64, period: f32) -> Result<Option<f64>> {
    require(
        end >= begin && period.is_finite() && period > 0.0,
        "Invalid GPU clock interval",
    )?;
    Ok((end > begin).then(|| (end - begin) as f64 * period as f64 / 1e6))
}
struct Target {
    texture: wgpu::Texture,
    view: wgpu::TextureView,
    row: u32,
    offset: u64,
    bpp: u32,
}
fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    require(
        args.len() == 4 || args.len() == 6 && args[4] == "--batch",
        "Usage: primary-replay CAPTURE STAGE_JSON EMPTY_OUTPUT vulkan|dx12 [--batch CAMERA_PLAN]",
    )?;
    let output = Path::new(&args[2]);
    require(
        output.is_dir() && output.read_dir()?.next().is_none(),
        "Fresh empty artifact directory required",
    )?;
    let capture = capture_io::load(Path::new(&args[0]))?;
    require(capture.sha256 == CAPTURE, "Exact retained capture required")?;
    let batch_plan = if args.len() == 6 {
        require(
            fs::metadata(&args[5])?.len() <= 64 * 1024,
            "Bounded camera plan required",
        )?;
        let plan: Value = serde_json::from_slice(&fs::read(&args[5])?)?;
        Some(batch::validate_plan(&capture, &plan)?)
    } else {
        None
    };
    require(
        fs::metadata(&args[1])?.len() <= 2 * 1024 * 1024,
        "Bounded stage file required",
    )?;
    let stage: Value = serde_json::from_slice(&fs::read(&args[1])?)?;
    require(
        stage["schemaVersion"] == 1
            && stage["kind"] == "isolated-primary-from-retained-scene"
            && stage["captureSha256"] == CAPTURE
            && stage["ordinaryFrame"] == false
            && stage["historicalGBufferIsOracle"] == false
            && stage["performanceAccepted"] == false,
        "Explicit isolated diagnostic contract required",
    )?;
    let code = stage["code"].as_str().ok_or("Missing source")?;
    let selected_source = if stage["sourceVariant"].is_null() {
        SOURCE
    } else if stage["sourceVariant"] == "primary-regional-parent-elision"
        && stage["qaOnly"] == true
        && stage["baseSourceSha256"] == SOURCE
        && batch_plan.is_some()
        && stage["candidateAdmission"]["performanceAccepted"] == false
    {
        REGIONAL_SOURCE
    } else {
        return Err("Unadmitted Primary source variant".into());
    };
    require(
        format!("{:x}", Sha256::digest(code.as_bytes())) == selected_source
            && stage["sourceSha256"] == selected_source,
        "Exact current Primary source required",
    )?;
    require(
        stage["entryPoint"] == "traceMain"
            && stage["dispatch"] == json!([99, 70, 1])
            && stage["width"] == WIDTH
            && stage["height"] == HEIGHT,
        "Whole retained mono view required",
    )?;
    require(
        stage["bindGroups"][0] == capture.metadata["manifest"]["stages"][0]["bindGroups"][0],
        "Captured scene ABI required",
    )?;
    let formats = ["rgba32float", "rgba16float", "rgba16float", "rgba16float"];
    let entries: Vec<_> = formats.iter().enumerate().map(|(binding, format)| json!({
        "binding":binding,"visibility":4,"storageTexture":{"access":"write-only","format":format,"viewDimension":"2d"}
    })).collect();
    require(
        stage["bindGroups"].as_array().is_some_and(|g| g.len() == 2)
            && stage["bindGroups"][1] == json!({"entries":entries}),
        "Independent four-output ABI required",
    )?;
    let module = naga::front::wgsl::parse_str(code)?;
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&module)?;
    require(
        module.entry_points.len() == 1
            && module.entry_points[0].name == "traceMain"
            && module.entry_points[0].workgroup_size == [8, 8, 1],
        "Literal Primary entry required",
    )?;
    let backend = match args[3].as_str() {
        "vulkan" => wgpu::Backends::VULKAN,
        "dx12" => wgpu::Backends::DX12,
        _ => return Err("Unknown backend".into()),
    };
    let mut setup = instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })?;
    setup.descriptor.flags.remove(wgpu::InstanceFlags::DEBUG);
    setup
        .descriptor
        .flags
        .insert(wgpu::InstanceFlags::VALIDATION);
    require(
        !setup.legacy_fallback,
        "No legacy compiler fallback permitted",
    )?;
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("Hardware adapter missing")?;
    let info = adapter.get_info();
    require(
        info.device_type != wgpu::DeviceType::Cpu,
        "Hardware adapter required",
    )?;
    let features =
        wgpu::Features::TIMESTAMP_QUERY | wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
    require(
        adapter.features().contains(features),
        "Hardware timestamps and storage formats required",
    )?;
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("isolated-retained-primary"),
            required_features: features,
            required_limits: adapter.limits(),
            memory_hints: Default::default(),
        },
        None,
    ))?;
    let errors: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let uncaptured = errors.clone();
    device.on_uncaptured_error(Box::new(move |error| {
        uncaptured.lock().unwrap().push(error.to_string())
    }));
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let captured = create_resources(&device, &capture, false)?;
    restore(&capture, &queue, &captured)?;
    let layout = |index: usize| -> Result<_> {
        Ok(
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("isolated-primary-layout"),
                entries: &stage["bindGroups"][index]["entries"]
                    .as_array()
                    .ok_or("Missing layout")?
                    .iter()
                    .map(layout_entry)
                    .collect::<Result<Vec<_>>>()?,
            }),
        )
    };
    let scene_layout = layout(0)?;
    let targets_layout = layout(1)?;
    let scene = make_group(
        &device,
        &scene_layout,
        &stage["bindGroups"][0],
        0,
        &captured,
    )?;
    let mut size = 0;
    let mut targets = Vec::new();
    for (i, format) in [
        wgpu::TextureFormat::Rgba32Float,
        wgpu::TextureFormat::Rgba16Float,
        wgpu::TextureFormat::Rgba16Float,
        wgpu::TextureFormat::Rgba16Float,
    ]
    .into_iter()
    .enumerate()
    {
        let bpp = if i == 0 { 16 } else { 8 };
        let row = (WIDTH * bpp).div_ceil(256) * 256;
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("independent-primary-output"),
            size: wgpu::Extent3d {
                width: WIDTH,
                height: HEIGHT,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::STORAGE_BINDING
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let view = texture.create_view(&Default::default());
        targets.push(Target {
            texture,
            view,
            row,
            offset: size,
            bpp,
        });
        size += row as u64 * HEIGHT as u64;
    }
    let target_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("independent-primary-outputs"),
        layout: &targets_layout,
        entries: &targets
            .iter()
            .enumerate()
            .map(|(binding, t)| wgpu::BindGroupEntry {
                binding: binding as u32,
                resource: wgpu::BindingResource::TextureView(&t.view),
            })
            .collect::<Vec<_>>(),
    });
    let started = Instant::now();
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("current-primary-source"),
        source: wgpu::ShaderSource::Wgsl(code.into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("current-primary-trace"),
        layout: Some(
            &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("isolated-primary-pipeline-layout"),
                bind_group_layouts: &[&scene_layout, &targets_layout],
                push_constant_ranges: &[],
            }),
        ),
        module: &shader,
        entry_point: Some("traceMain"),
        compilation_options: Default::default(),
        cache: None,
    });
    let compile_ms = started.elapsed().as_secs_f64() * 1000.0;
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.into());
    }
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    if let Some(plan) = batch_plan {
        let mut report = batch::run(
            batch::Context {
                device: &device,
                queue: &queue,
                pipeline: &pipeline,
                scene: &scene,
                outputs: &target_group,
                targets: &targets,
                captured: &captured,
                output,
                source_sha: selected_source,
            },
            &plan,
        )?;
        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            return Err(error.into());
        }
        require(
            errors.lock().unwrap().is_empty(),
            "Uncaptured batch device errors",
        )?;
        device.destroy();
        device.poll(wgpu::Maintain::Wait);
        report["adapter"] = json!(info.name);
        report["backend"] = json!(format!("{:?}", info.backend));
        report["compileMs"] = json!(compile_ms);
        save(
            &output.join("report.json"),
            serde_json::to_vec_pretty(&report)?.as_slice(),
        )?;
        println!("{report}");
        return Ok(());
    }
    let query = device.create_query_set(&wgpu::QuerySetDescriptor {
        label: Some("isolated-primary-timing"),
        ty: wgpu::QueryType::Timestamp,
        count: 2,
    });
    let resolved = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 16,
        usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: size + 16,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut observations = Vec::new();
    let mut first_hashes: Option<Vec<String>> = None;
    // Omission first, then eight complete whole-view dispatches. No tile schedule.
    for run in 0..=DRAWS {
        let omit = run == 0;
        for t in &targets {
            let word = if t.bpp == 16 {
                0x7fc00123u32.to_le_bytes().to_vec()
            } else {
                0x7e09u16.to_le_bytes().to_vec()
            };
            let poison: Vec<_> = word
                .iter()
                .copied()
                .cycle()
                .take((WIDTH * HEIGHT * t.bpp) as usize)
                .collect();
            queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &t.texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                &poison,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(WIDTH * t.bpp),
                    rows_per_image: Some(HEIGHT),
                },
                t.texture.size(),
            );
        }
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("whole-retained-primary"),
                timestamp_writes: Some(wgpu::ComputePassTimestampWrites {
                    query_set: &query,
                    beginning_of_pass_write_index: Some(0),
                    end_of_pass_write_index: Some(1),
                }),
            });
            if !omit {
                pass.set_pipeline(&pipeline);
                pass.set_bind_group(0, &scene, &[]);
                pass.set_bind_group(1, &target_group, &[]);
                pass.dispatch_workgroups(99, 70, 1);
            }
        }
        for t in &targets {
            encoder.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo {
                    texture: &t.texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                wgpu::TexelCopyBufferInfo {
                    buffer: &readback,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: t.offset,
                        bytes_per_row: Some(t.row),
                        rows_per_image: Some(HEIGHT),
                    },
                },
                t.texture.size(),
            );
        }
        encoder.resolve_query_set(&query, 0..2, &resolved, 0);
        encoder.copy_buffer_to_buffer(&resolved, 0, &readback, size, 16);
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        readback.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv()??;
        if let Some(error) = pollster::block_on(device.pop_error_scope()) {
            return Err(error.into());
        }
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mapped = readback.slice(..).get_mapped_range();
        let begin = u64::from_le_bytes(mapped[size as usize..size as usize + 8].try_into()?);
        let end = u64::from_le_bytes(mapped[size as usize + 8..size as usize + 16].try_into()?);
        let gpu_ms = interval_ms(begin, end, queue.get_timestamp_period())?;
        let mut hashes = Vec::new();
        let mut planes = Vec::new();
        for (i, t) in targets.iter().enumerate() {
            let mut bytes = Vec::with_capacity((WIDTH * HEIGHT * t.bpp) as usize);
            for y in 0..HEIGHT {
                let start = (t.offset + y as u64 * t.row as u64) as usize;
                bytes.extend_from_slice(&mapped[start..start + (WIDTH * t.bpp) as usize]);
            }
            let word_bytes = (t.bpp / 4) as usize;
            let nonfinite = bytes
                .chunks_exact(word_bytes)
                .filter(|word| {
                    if word_bytes == 4 {
                        u32::from_le_bytes((*word).try_into().unwrap()) & 0x7f800000 == 0x7f800000
                    } else {
                        u16::from_le_bytes((*word).try_into().unwrap()) & 0x7c00 == 0x7c00
                    }
                })
                .count();
            require(
                if omit {
                    nonfinite == WIDTH as usize * HEIGHT as usize * 4
                } else {
                    nonfinite == 0
                },
                "Primary coverage/nonfinite control failed",
            )?;
            let reference = capture.metadata["inputs"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["id"] == format!("group1:{i}"))
                .ok_or("Missing historical plane")?;
            let expected = capture.part_bytes(&reference["parts"][0])?;
            require(
                expected.len() == bytes.len(),
                "Historical comparison extent",
            )?;
            let mismatches = bytes
                .chunks_exact(word_bytes)
                .zip(expected.chunks_exact(word_bytes))
                .filter(|(a, b)| a != b)
                .count();
            let hash = format!("{:x}", Sha256::digest(&bytes));
            hashes.push(hash.clone());
            if run == DRAWS {
                save(&output.join(format!("primary-hit{i}.bin")), &bytes)?;
            }
            planes.push(json!({"plane":i,"sha256":hash,"nonfiniteWords":nonfinite,"historicalMismatchedWords":mismatches,"historicalIsOracle":false}));
        }
        if !omit {
            if let Some(first) = &first_hashes {
                require(first == &hashes, "Repeated Primary outputs changed")?;
            } else {
                first_hashes = Some(hashes);
            }
        }
        let row = json!({"run":run,"omitted":omit,"gpuTicks":(end-begin).to_string(),"gpuMs":gpu_ms,"planes":planes});
        println!("{row}");
        observations.push(row);
        drop(mapped);
        readback.unmap();
    }
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(error.into());
    }
    require(
        errors.lock().unwrap().is_empty(),
        "Uncaptured device errors",
    )?;
    device.destroy();
    device.poll(wgpu::Maintain::Wait);
    let unmeasurable = observations
        .iter()
        .skip(1)
        .filter(|r| r["gpuMs"].is_null())
        .count();
    let mut measured: Vec<_> = observations
        .iter()
        .skip(3)
        .filter_map(|r| r["gpuMs"].as_f64())
        .collect();
    measured.sort_by(f64::total_cmp);
    let median = if unmeasurable == 0 {
        Some((measured[2] + measured[3]) * 0.5)
    } else {
        None
    };
    let report = json!({"schemaVersion":1,"kind":"isolated-retained-primary-profile","captureSha256":CAPTURE,"sourceSha256":SOURCE,
        "backend":format!("{:?}",info.backend),"adapter":info.name,"compiler":setup.compiler_note,"compileMs":compile_ms,
        "frame":[WIDTH,HEIGHT],"dispatch":[99,70,1],"draws":DRAWS,"discardFirstDraws":2,"medianGpuMs":median,"unmeasurableDraws":unmeasurable,
        "timestampPeriodNs":queue.get_timestamp_period(),"observations":observations,"ordinaryFrame":false,"fps":Value::Null,"performanceAccepted":false,
        "scope":"Current compute trace only, no character raster overlay, shading, atmosphere composite, physics or presentation"});
    save(
        &output.join("report.json"),
        serde_json::to_vec_pretty(&report)?.as_slice(),
    )?;
    println!("{report}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn equal_timestamps_are_not_free_work() {
        assert_eq!(interval_ms(5, 5, 1.0).unwrap(), None);
        assert_eq!(interval_ms(5, 8, 1e6).unwrap(), Some(3.0));
        assert!(interval_ms(8, 5, 1.0).is_err());
        for period in [0.0, -1.0, f32::NAN, f32::INFINITY] {
            assert!(interval_ms(5, 8, period).is_err());
        }
    }
}
