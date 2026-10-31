//! Bounded headless Vulkan buffer diagnostic. No surfaces or FPS claims.
//! Supplied WGSL is trusted diagnostic code, not a sandbox: a host timeout cannot
//! preempt an already submitted infinite/long-running shader or driver compile.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    future::Future,
    io::{Read, Write},
    panic::{catch_unwind, AssertUnwindSafe},
    path::{Component, Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    task::{Context, Poll, Wake, Waker},
    time::{Duration, Instant},
};

const MIB: u64 = 1024 * 1024;
const MAX_TOTAL: u64 = 128 * MIB;
const MAX_OUTPUT: u64 = 16 * MIB;
const POISON: u32 = 0xa5a5a5a5;
const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Fixture {
    schema: u32,
    entry_point: String,
    code: String,
    #[serde(default, deserialize_with = "comparison_code")]
    comparison_code: Option<String>,
    buffers: Vec<BufferSpec>,
    groups: Vec<Vec<Binding>>,
    dispatch: [u32; 3],
    output: String,
    output_bytes: u64,
    completion: Completion,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind { Uniform, Storage }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BufferSpec { id: String, path: Option<String>, size: Option<u64>, kind: Kind }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Binding { binding: u32, buffer: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Completion { stride_words: u32, offset_words: u32, value: u32 }
fn comparison_code<'de, D: serde::Deserializer<'de>>(value: D) -> Result<Option<String>, D::Error> {
    String::deserialize(value).map(Some)
}
struct Input { id: String, kind: Kind, bytes: Vec<u8>, path: Option<PathBuf> }
struct Prepared { fixture: Fixture, inputs: Vec<Input>, output_index: usize }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    schema: u32,
    status: &'static str,
    scope: &'static str,
    adapter: Option<Value>,
    compile_millis: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    comparison_compile_millis: Option<f64>,
    words: Vec<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    comparison_words: Option<Vec<u32>>,
    completion_records: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    timing: Option<Timing>,
    errors: Vec<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Timing {
    scope: &'static str,
    batch: u32,
    samples: u32,
    warmup: u32,
    raw_ms: [Vec<f64>; 2],
    raw_ms_unit: &'static str,
    median_per_dispatch_ms: [f64; 2],
    order: Vec<[usize; 2]>,
    timestamp_period_ns: f64,
}
impl Report {
    fn new() -> Self {
        Self { schema: 1, status: "FAIL", adapter: None, compile_millis: None,
            comparison_compile_millis: None, comparison_words: None, timing: None,
            words: Vec::new(), completion_records: 0, errors: Vec::new(),
            scope: "One headless Vulkan buffer fixture dispatch. compileMillis is host pipeline-creation wall time, NOT GPU execution timing, FPS, scene or native-renderer acceptance." }
    }
}
fn bounded_file(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| format!("Open {}: {e}", path.display()))?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > limit { return Err("File type/byte budget".into()); }
    let expected = meta.len();
    let mut bytes = Vec::with_capacity(expected as usize);
    file.take(limit + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() as u64 != expected { return Err("File changed or exceeded byte budget".into()); }
    Ok(bytes)
}
fn local_path(directory: &Path, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.len() > 4096 || name.contains(':')
        || !Path::new(name).components().all(|c| matches!(c, Component::Normal(_))) {
        return Err("Buffer path must be relative without parent/root/prefix components".into());
    }
    let path = directory.join(name).canonicalize().map_err(|e| format!("Buffer path: {e}"))?;
    if !path.starts_with(directory) || !path.is_file() { return Err("Buffer final path escapes fixture directory or is not a file".into()); }
    Ok(path)
}
fn prepare(path: &Path) -> Result<Prepared, String> {
    let fixture: Fixture = serde_json::from_slice(&bounded_file(path, 32 * MIB)?)
        .map_err(|e| format!("Fixture JSON: {e}"))?;
    if fixture.schema != 1 || fixture.code.is_empty() || fixture.code.len() > (2 * MIB) as usize
        || fixture.entry_point.is_empty() || fixture.entry_point.len() > 128
        || !fixture.entry_point.bytes().enumerate().all(|(i, c)| c == b'_' || c.is_ascii_alphabetic() || i > 0 && c.is_ascii_digit()) {
        return Err("Fixture schema/shader/entryPoint".into());
    }
    if fixture.comparison_code.as_ref().is_some_and(|code| code.is_empty() || code.len() > (2 * MIB) as usize) {
        return Err("Comparison shader byte budget".into());
    }
    if fixture.buffers.is_empty() || fixture.buffers.len() > 16 || fixture.groups.is_empty() || fixture.groups.len() > 4 {
        return Err("Buffer/group count budget".into());
    }
    let groups = fixture.dispatch.iter().try_fold(1u64, |n, &v| {
        if v == 0 || v > 65535 { None } else { n.checked_mul(v as u64) }
    }).ok_or("Dispatch extent")?;
    if groups > 1_048_576 { return Err("Dispatch exceeds 1048576 total workgroups".into()); }
    if fixture.output_bytes == 0 || fixture.output_bytes > MAX_OUTPUT || fixture.output_bytes % 4 != 0 {
        return Err("Output byte budget/alignment".into());
    }
    let words = fixture.output_bytes / 4;
    let c = &fixture.completion;
    if c.stride_words == 0 || c.offset_words >= c.stride_words || words % u64::from(c.stride_words) != 0
        || c.value == POISON { return Err("Completion stride/offset/poison contract".into()); }
    let directory = path.parent().ok_or("Fixture directory")?;
    let mut inputs = Vec::new();
    let mut ids = BTreeMap::new();
    let mut total = fixture.output_bytes + if fixture.comparison_code.is_some() { 64 } else { 0 };
    // Include internal numeric readback and the two 32B timestamp buffers.
    for spec in &fixture.buffers {
        if spec.id.is_empty() || spec.id.len() > 128 || spec.id.chars().any(char::is_control)
            || ids.contains_key(&spec.id) || spec.path.is_some() == spec.size.is_some() {
            return Err("Buffer ID or exclusive path/size required".into());
        }
        let path = spec.path.as_deref().map(|p| local_path(directory, p)).transpose()?;
        let size = if let Some(p) = &path { fs::metadata(p).map_err(|e| e.to_string())?.len() }
            else { spec.size.ok_or("Buffer size")? };
        if size == 0 || size % 4 != 0 || size > MAX_TOTAL || matches!(spec.kind, Kind::Uniform) && size > 64 * 1024 {
            return Err("Buffer byte budget/alignment".into());
        }
        total = total.checked_add(size).filter(|n| *n <= MAX_TOTAL).ok_or("Total buffers/readback exceed 128MiB")?;
        let bytes = if let Some(p) = &path { bounded_file(p, size)? } else { vec![0xa5; size as usize] };
        ids.insert(spec.id.clone(), inputs.len());
        inputs.push(Input { id: spec.id.clone(), kind: spec.kind, bytes, path });
    }
    let output_index = *ids.get(&fixture.output).ok_or("Unknown output buffer")?;
    if !matches!(inputs[output_index].kind, Kind::Storage) || inputs[output_index].path.is_some()
        || fixture.output_bytes > inputs[output_index].bytes.len() as u64 {
        return Err("Output must be a size-only storage buffer covering outputBytes".into());
    }
    let mut output_bound = false;
    for group in &fixture.groups {
        if group.len() > 64 { return Err("Group entry budget".into()); }
        let mut seen = BTreeSet::new();
        for binding in group {
            if binding.binding >= 1000 || !seen.insert(binding.binding) || !ids.contains_key(&binding.buffer) {
                return Err("Duplicate/out-of-range binding or unknown buffer".into());
            }
            output_bound |= binding.buffer == fixture.output;
        }
    }
    if !output_bound { return Err("Output buffer must be bound".into()); }
    Ok(Prepared { fixture, inputs, output_index })
}

struct NoopWake;
impl Wake for NoopWake { fn wake(self: Arc<Self>) {} }
fn poll_future<F: Future>(device: &wgpu::Device, future: F) -> Result<F::Output, String> {
    let mut future = std::pin::pin!(future);
    let waker = Waker::from(Arc::new(NoopWake));
    let mut context = Context::from_waker(&waker);
    let start = Instant::now();
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) { return Ok(value); }
        if start.elapsed() >= TIMEOUT { return Err("GPU error-scope timeout".into()); }
        device.poll(wgpu::Maintain::Poll);
        std::thread::sleep(Duration::from_millis(2));
    }
}
struct DeviceCleanup<'a>(&'a wgpu::Device);
impl Drop for DeviceCleanup<'_> { fn drop(&mut self) { self.0.destroy(); } }
#[derive(Default)]
struct Resources {
    buffers: Vec<wgpu::Buffer>, readback: Option<wgpu::Buffer>, readback_mapped: bool,
    queries: Option<wgpu::QuerySet>, timing_resolve: Option<wgpu::Buffer>,
    timing_readback: Option<wgpu::Buffer>, timing_mapped: bool,
}
impl Drop for Resources {
    fn drop(&mut self) {
        if let Some(buffer) = self.readback.take() {
            if self.readback_mapped { buffer.unmap(); }
            buffer.destroy();
        }
        for buffer in &self.buffers { buffer.destroy(); }
        if let Some(buffer) = self.timing_readback.take() {
            if self.timing_mapped { buffer.unmap(); }
            buffer.destroy();
        }
        if let Some(buffer) = self.timing_resolve.take() { buffer.destroy(); }
        // Native wgpu24 QuerySet releases its resource through Drop.
        drop(self.queries.take());
    }
}
fn map_bytes(device: &wgpu::Device, buffer: &wgpu::Buffer, mapped: &mut bool) -> Result<Vec<u8>, String> {
    let (tx, rx) = mpsc::sync_channel(1);
    buffer.slice(..).map_async(wgpu::MapMode::Read, move |result| { let _ = tx.send(result); });
    let start = Instant::now();
    loop {
        device.poll(wgpu::Maintain::Poll);
        match rx.try_recv() {
            Ok(result) => { result.map_err(|e| format!("Readback map: {e}"))?; break; }
            Err(mpsc::TryRecvError::Disconnected) => return Err("Readback callback disconnected".into()),
            Err(mpsc::TryRecvError::Empty) => {}
        }
        if start.elapsed() >= TIMEOUT { return Err("Readback timed out after 15s".into()); }
        std::thread::sleep(Duration::from_millis(2));
    }
    *mapped = true;
    let view = buffer.slice(..).get_mapped_range();
    let bytes = view.to_vec();
    drop(view); buffer.unmap(); *mapped = false;
    Ok(bytes)
}
fn check_completion(words: &[u32], completion: &Completion, arm: usize) -> Result<(), String> {
    for (index, row) in words.chunks_exact(completion.stride_words as usize).enumerate() {
        if row[completion.offset_words as usize] != completion.value {
            return Err(format!("Completion marker mismatch at arm {arm} record {index}"));
        }
    }
    Ok(())
}
fn panic_message(value: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = value.downcast_ref::<String>() { s.clone() }
    else if let Some(s) = value.downcast_ref::<&str>() { s.to_string() }
    else { "GPU operation panicked".into() }
}
fn execute(prepared: &Prepared, report: &mut Report) -> Result<(), String> {
    let fixture = &prepared.fixture;
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: wgpu::Backends::VULKAN, ..Default::default() });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance, compatible_surface: None, force_fallback_adapter: false,
    })).ok_or("No Vulkan adapter")?;
    let info = adapter.get_info();
    report.adapter = Some(json!({ "name": info.name, "vendor": info.vendor, "device": info.device,
        "backend": format!("{:?}", info.backend), "deviceType": format!("{:?}", info.device_type),
        "driver": info.driver, "driverInfo": info.driver_info }));
    let available = adapter.limits();
    let paired = fixture.comparison_code.is_some();
    if paired {
        report.scope = "Two numeric completion checks plus paired isolated query-kernel GPU timestamps. Words/comparisonWords are NOT automatically an equivalence oracle; compileMillis/comparisonCompileMillis are host compilation wall time. Not scene frame time or FPS.";
    }
    let features = if paired { wgpu::Features::TIMESTAMP_QUERY } else { wgpu::Features::empty() };
    if !adapter.features().contains(features) { return Err("Paired fixture requires timestamp-query; no wall-clock substitute".into()); }
    let mut limits = wgpu::Limits::default();
    let mut storage = 0u32; let mut uniforms = 0u32;
    for group in &fixture.groups { for binding in group {
        let input = prepared.inputs.iter().find(|v| v.id == binding.buffer).ok_or("Unknown binding")?;
        match input.kind { Kind::Uniform => uniforms += 1, Kind::Storage => storage += 1 }
    } }
    limits.max_storage_buffers_per_shader_stage = limits.max_storage_buffers_per_shader_stage.max(storage);
    limits.max_uniform_buffers_per_shader_stage = limits.max_uniform_buffers_per_shader_stage.max(uniforms);
    if limits.max_storage_buffers_per_shader_stage > available.max_storage_buffers_per_shader_stage
        || limits.max_uniform_buffers_per_shader_stage > available.max_uniform_buffers_per_shader_stage
        || fixture.groups.len() as u32 > available.max_bind_groups {
        return Err("Adapter binding limits insufficient".into());
    }
    for input in &prepared.inputs {
        let size = input.bytes.len() as u64;
        let binding_limit = match input.kind { Kind::Uniform => available.max_uniform_buffer_binding_size,
            Kind::Storage => available.max_storage_buffer_binding_size };
        if size > available.max_buffer_size || size > u64::from(binding_limit) { return Err("Adapter buffer limits insufficient".into()); }
    }
    if fixture.dispatch.iter().any(|v| *v > available.max_compute_workgroups_per_dimension) { return Err("Adapter dispatch limit".into()); }
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("gpu-buffer-fixture"), required_features: features, required_limits: limits,
        memory_hints: wgpu::MemoryHints::MemoryUsage,
    }, None)).map_err(|e| format!("Request device: {e}"))?;
    let _device_cleanup = DeviceCleanup(&device);
    let uncaptured = Arc::new(Mutex::new(Vec::<String>::new()));
    let errors = Arc::clone(&uncaptured);
    device.on_uncaptured_error(Box::new(move |error| {
        if let Ok(mut list) = errors.lock() { if list.len() < 64 { list.push(error.to_string()); } }
    }));
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    device.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
    device.push_error_scope(wgpu::ErrorFilter::Internal);
    let mut resources = Resources::default();
    let result = catch_unwind(AssertUnwindSafe(|| -> Result<(), String> {
        for input in &prepared.inputs {
            let kind = match input.kind { Kind::Uniform => wgpu::BufferUsages::UNIFORM, Kind::Storage => wgpu::BufferUsages::STORAGE };
            let buffer = device.create_buffer(&wgpu::BufferDescriptor { label: Some(&input.id), size: input.bytes.len() as u64,
                usage: kind | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            queue.write_buffer(&buffer, 0, &input.bytes); resources.buffers.push(buffer);
        }
        resources.readback = Some(device.create_buffer(&wgpu::BufferDescriptor { label: Some("fixture-readback"), size: fixture.output_bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }));
        let readback = resources.readback.as_ref().ok_or("Missing readback")?;
        let mut pipelines = Vec::new();
        let mut bindings = Vec::new();
        for (arm, code) in std::iter::once(fixture.code.as_str()).chain(fixture.comparison_code.as_deref()).enumerate() {
            let start = Instant::now();
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("fixture-shader"), source: wgpu::ShaderSource::Wgsl(code.into()) });
            let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some("fixture-pipeline"), layout: None,
                module: &module, entry_point: Some(&fixture.entry_point), compilation_options: Default::default(), cache: None });
            let millis = start.elapsed().as_secs_f64() * 1000.0;
            if arm == 0 { report.compile_millis = Some(millis); } else { report.comparison_compile_millis = Some(millis); }
            let mut groups = Vec::new();
            for (index, group) in fixture.groups.iter().enumerate() {
                let layout = pipeline.get_bind_group_layout(index as u32);
                let entries = group.iter().map(|binding| {
                    let index = prepared.inputs.iter().position(|v| v.id == binding.buffer).expect("validated buffer");
                    wgpu::BindGroupEntry { binding: binding.binding, resource: resources.buffers[index].as_entire_binding() }
                }).collect::<Vec<_>>();
                groups.push(device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("fixture-group"), layout: &layout, entries: &entries }));
            }
            pipelines.push(pipeline); bindings.push(groups);
        }
        let output = &resources.buffers[prepared.output_index];
        let poison = vec![0xa5; fixture.output_bytes as usize];
        for arm in 0..pipelines.len() {
            // Independent queue writes survive an omitted/invalid sampled encoder.
            queue.write_buffer(output, 0, &poison); queue.write_buffer(readback, 0, &poison);
            let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("fixture-numeric") });
            {
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("fixture-numeric"), timestamp_writes: None });
                pass.set_pipeline(&pipelines[arm]);
                for (index, group) in bindings[arm].iter().enumerate() { pass.set_bind_group(index as u32, group, &[]); }
                pass.dispatch_workgroups(fixture.dispatch[0], fixture.dispatch[1], fixture.dispatch[2]);
            }
            encoder.copy_buffer_to_buffer(output, 0, readback, 0, fixture.output_bytes);
            queue.submit([encoder.finish()]);
            let bytes = map_bytes(&device, readback, &mut resources.readback_mapped)?;
            let words = bytes.chunks_exact(4).map(|v| u32::from_le_bytes([v[0], v[1], v[2], v[3]])).collect::<Vec<_>>();
            if arm == 0 {
                report.completion_records = words.len() / fixture.completion.stride_words as usize;
                report.words = words; check_completion(&report.words, &fixture.completion, arm)?;
            } else {
                report.comparison_words = Some(words);
                check_completion(report.comparison_words.as_ref().expect("comparison words"), &fixture.completion, arm)?;
            }
        }
        if paired {
            let period = f64::from(queue.get_timestamp_period());
            if !period.is_finite() || period <= 0.0 { return Err("Invalid GPU timestamp period".into()); }
            resources.queries = Some(device.create_query_set(&wgpu::QuerySetDescriptor { label: Some("fixture-timestamps"), ty: wgpu::QueryType::Timestamp, count: 4 }));
            resources.timing_resolve = Some(device.create_buffer(&wgpu::BufferDescriptor { label: Some("fixture-timestamp-resolve"), size: 32,
                usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false }));
            resources.timing_readback = Some(device.create_buffer(&wgpu::BufferDescriptor { label: Some("fixture-timestamp-readback"), size: 32,
                usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }));
            let queries = resources.queries.as_ref().ok_or("Timestamp query resource")?;
            let resolve = resources.timing_resolve.as_ref().ok_or("Timestamp resolve resource")?;
            let read = resources.timing_readback.as_ref().ok_or("Timestamp readback resource")?;
            let mut raw_ms = [Vec::new(), Vec::new()]; let mut order = Vec::new();
            for trial in 0..20 {
                let arms = if trial % 2 == 0 { [0, 1] } else { [1, 0] };
                queue.write_buffer(read, 0, &[0xa5; 32]);
                let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("fixture-pair") });
                for &arm in &arms {
                    let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("fixture-eight-dispatch-batch"),
                        timestamp_writes: Some(wgpu::ComputePassTimestampWrites { query_set: queries,
                            beginning_of_pass_write_index: Some(arm as u32 * 2), end_of_pass_write_index: Some(arm as u32 * 2 + 1) }) });
                    pass.set_pipeline(&pipelines[arm]);
                    for (index, group) in bindings[arm].iter().enumerate() { pass.set_bind_group(index as u32, group, &[]); }
                    for _ in 0..8 { pass.dispatch_workgroups(fixture.dispatch[0], fixture.dispatch[1], fixture.dispatch[2]); }
                }
                encoder.resolve_query_set(queries, 0..4, resolve, 0);
                encoder.copy_buffer_to_buffer(resolve, 0, read, 0, 32);
                queue.submit([encoder.finish()]);
                let bytes = map_bytes(&device, read, &mut resources.timing_mapped)?;
                let stamps = bytes.chunks_exact(8).map(|v| u64::from_le_bytes(v.try_into().expect("8B timestamp"))).collect::<Vec<_>>();
                if stamps.len() != 4 || stamps[1] <= stamps[0] || stamps[3] <= stamps[2]
                    || stamps[arms[0] * 2 + 1] > stamps[arms[1] * 2] { return Err("Invalid ordered GPU timestamps".into()); }
                for arm in 0..2 {
                    let ms = (stamps[arm * 2 + 1] - stamps[arm * 2]) as f64 * period / 1e6;
                    if !ms.is_finite() || ms <= 0.0 { return Err("Nonpositive/nonfinite GPU timestamp duration".into()); }
                    if trial >= 4 { raw_ms[arm].push(ms); }
                }
                if trial >= 4 { order.push(arms); }
            }
            if raw_ms.iter().any(|v| v.len() != 16) || order.len() != 16 { return Err("Incomplete paired timing samples".into()); }
            let mut median = [0.0; 2];
            for arm in 0..2 {
                let mut sorted = raw_ms[arm].clone(); sorted.sort_by(f64::total_cmp);
                median[arm] = (sorted[7] + sorted[8]) / 2.0 / 8.0;
            }
            report.timing = Some(Timing { scope: "Isolated supplied query-kernel GPU timestamps, NOT frame time or FPS. Fixture author owns source instrumentation policy. Repeated dispatch assumes input buffers are unchanged and private state resets per invocation.",
                batch: 8, samples: 16, warmup: 4, raw_ms, raw_ms_unit: "milliseconds per eight-dispatch batch",
                median_per_dispatch_ms: median, order, timestamp_period_ns: period });
        }
        Ok(())
    })).map_err(panic_message).and_then(|v| v);
    // Always collect scopes, including failed compilation/encoding/mapping.
    for _ in 0..3 {
        match poll_future(&device, device.pop_error_scope()) {
            Ok(Some(error)) => report.errors.push(error.to_string()),
            Ok(None) => {}, Err(error) => report.errors.push(error),
        }
    }
    drop(resources);
    device.poll(wgpu::Maintain::Poll);
    device.destroy();
    if let Ok(list) = uncaptured.lock() { report.errors.extend(list.iter().cloned()); }
    result?;
    if !report.errors.is_empty() { return Err("GPU validation/uncaptured errors".into()); }
    Ok(())
}

fn main() {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    if args.len() != 2 { eprintln!("Usage: gpu-buffer-fixture <fixture.json> <report.json>"); std::process::exit(2); }
    let fixture_path = PathBuf::from(&args[0]);
    let report_path = PathBuf::from(&args[1]);
    let mut report = Report::new();
    let result = (|| -> Result<(), String> {
        let fixture_path = fixture_path.canonicalize().map_err(|e| e.to_string())?;
        if report_path.canonicalize().ok().as_ref() == Some(&fixture_path) { return Err("Report cannot overwrite fixture".into()); }
        let prepared = prepare(&fixture_path)?;
        if let Ok(report_target) = report_path.canonicalize() {
            if prepared.inputs.iter().any(|i| i.path.as_ref() == Some(&report_target)) {
                return Err("Report cannot overwrite an input buffer".into());
            }
        }
        catch_unwind(AssertUnwindSafe(|| execute(&prepared, &mut report)))
            .map_err(panic_message).and_then(|value| value)
    })();
    if let Err(error) = result { report.errors.push(error); } else { report.status = "PASS"; }
    // Do not overwrite an input on a refused CLI path.
    if report.errors.iter().any(|e| e.starts_with("Report cannot overwrite")) {
        eprintln!("{}", report.errors.join("; ")); std::process::exit(2);
    }
    let written = File::create(&report_path).and_then(|mut file| {
        serde_json::to_writer(&mut file, &report).map_err(std::io::Error::other)?;
        file.write_all(b"\n")
    });
    if let Err(error) = written { eprintln!("Report write failed: {error}"); std::process::exit(2); }
    if report.status != "PASS" { eprintln!("{}", report.errors.join("; ")); std::process::exit(1); }
}
