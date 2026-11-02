//! Bounded headless Vulkan buffer/texture diagnostic. No surfaces or FPS claims.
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
const MAX_TEXTURE_DIMENSION: u32 = 16384;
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
    #[serde(default)]
    textures: Vec<TextureSpec>,
    groups: Vec<Vec<Binding>>,
    #[serde(default, deserialize_with = "comparison_groups")]
    comparison_groups: Option<Vec<Vec<Binding>>>,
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
struct TextureSpec { id: String, path: String, width: u32, height: u32, format: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Binding {
    binding: u32,
    #[serde(default, deserialize_with = "binding_id")]
    buffer: Option<String>,
    #[serde(default, deserialize_with = "binding_id")]
    texture: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Completion { stride_words: u32, offset_words: u32, value: u32 }
fn comparison_code<'de, D: serde::Deserializer<'de>>(value: D) -> Result<Option<String>, D::Error> {
    String::deserialize(value).map(Some)
}
fn binding_id<'de, D: serde::Deserializer<'de>>(value: D) -> Result<Option<String>, D::Error> {
    String::deserialize(value).map(Some)
}
fn comparison_groups<'de, D: serde::Deserializer<'de>>(value: D) -> Result<Option<Vec<Vec<Binding>>>, D::Error> {
    Vec::<Vec<Binding>>::deserialize(value).map(Some)
}
impl Fixture {
    fn groups_for_arm(&self, arm: usize) -> &[Vec<Binding>] {
        if arm == 1 { self.comparison_groups.as_deref().unwrap_or(&self.groups) } else { &self.groups }
    }
}
enum BindingSource<'a> { Buffer(&'a str), Texture(&'a str) }
impl Binding {
    fn source(&self) -> Result<BindingSource<'_>, String> {
        match (&self.buffer, &self.texture) {
            (Some(id), None) => Ok(BindingSource::Buffer(id)),
            (None, Some(id)) => Ok(BindingSource::Texture(id)),
            _ => Err("Binding requires exactly one buffer or texture ID".into()),
        }
    }
}
struct Input { id: String, kind: Kind, bytes: Vec<u8>, path: Option<PathBuf> }
struct TextureInput { id: String, width: u32, height: u32, bytes: Vec<u8>, path: PathBuf }
struct Prepared { fixture: Fixture, inputs: Vec<Input>, textures: Vec<TextureInput>, output_index: usize }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TextureProof { id: String, width: u32, height: u32, input_bytes: u64, roundtrip_mismatches: u64 }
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
    #[serde(skip_serializing_if = "Vec::is_empty")]
    texture_proofs: Vec<TextureProof>,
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
            words: Vec::new(), completion_records: 0, errors: Vec::new(), texture_proofs: Vec::new(),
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
fn texture_shape(spec: &TextureSpec) -> Result<(u64, u32, u64), String> {
    if spec.format != "r32float" || spec.width == 0 || spec.height == 0
        || spec.width > MAX_TEXTURE_DIMENSION || spec.height > MAX_TEXTURE_DIMENSION {
        return Err("Texture format/dimension budget".into());
    }
    let row = u64::from(spec.width) * 4;
    let bytes = row.checked_mul(u64::from(spec.height)).ok_or("Texture byte overflow")?;
    let padded_row = row.div_ceil(256) * 256;
    let readback = padded_row.checked_mul(u64::from(spec.height)).ok_or("Texture readback overflow")?;
    if bytes > MAX_TOTAL || readback > MAX_TOTAL { return Err("Texture byte budget".into()); }
    Ok((bytes, padded_row as u32, readback))
}
fn add_budget(total: u64, bytes: u64) -> Result<u64, String> {
    total.checked_add(bytes).filter(|n| *n <= MAX_TOTAL).ok_or("Total buffers/textures/readback exceed 128MiB".into())
}
fn texture_path(directory: &Path, name: &str) -> Result<PathBuf, String> {
    // Texture inputs deliberately use a single basename, not a directory path.
    if name.is_empty() || name.contains('/') || name.contains('\\') || Path::new(name).components().count() != 1 {
        return Err("Texture path must be a local basename".into());
    }
    local_path(directory, name)
}
fn validate_groups(groups: &[Vec<Binding>], buffers: &BTreeMap<String, usize>,
    textures: &BTreeSet<String>, output: &str) -> Result<(), String> {
    if groups.is_empty() || groups.len() > 4 { return Err("Group count budget".into()); }
    let mut output_bound = false;
    for group in groups {
        if group.len() > 64 { return Err("Group entry budget".into()); }
        let mut seen = BTreeSet::new();
        for binding in group {
            if binding.binding >= 1000 || !seen.insert(binding.binding) {
                return Err("Duplicate/out-of-range binding".into());
            }
            match binding.source()? {
                BindingSource::Buffer(id) => {
                    if !buffers.contains_key(id) { return Err("Unknown buffer binding".into()); }
                    output_bound |= id == output;
                }
                BindingSource::Texture(id) => {
                    if !textures.contains(id) { return Err("Unknown texture binding".into()); }
                }
            }
        }
    }
    if !output_bound { return Err("Output buffer must be bound in each arm".into()); }
    Ok(())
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
    if fixture.comparison_groups.is_some() && fixture.comparison_code.is_none() {
        return Err("comparisonGroups requires comparisonCode".into());
    }
    if fixture.textures.len() > 16 { return Err("Texture count budget".into()); }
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
    let mut textures = Vec::new();
    let mut texture_ids = BTreeSet::new();
    let mut largest_readback = 0;
    for spec in &fixture.textures {
        if spec.id.is_empty() || spec.id.len() > 128 || spec.id.chars().any(char::is_control)
            || ids.contains_key(&spec.id) || !texture_ids.insert(spec.id.clone()) {
            return Err("Texture ID duplicate/invalid or buffer ID collision".into());
        }
        let (bytes, _, readback) = texture_shape(spec)?;
        total = add_budget(total, bytes)?;
        largest_readback = largest_readback.max(readback);
        add_budget(total, largest_readback)?;
        let path = texture_path(directory, &spec.path)?;
        let data = bounded_file(&path, bytes)?;
        if data.len() as u64 != bytes { return Err("Texture input must be exactly width*height*4 bytes".into()); }
        textures.push(TextureInput { id: spec.id.clone(), width: spec.width, height: spec.height, bytes: data, path });
    }
    validate_groups(&fixture.groups, &ids, &texture_ids, &fixture.output)?;
    if let Some(groups) = &fixture.comparison_groups { validate_groups(groups, &ids, &texture_ids, &fixture.output)?; }
    Ok(Prepared { fixture, inputs, textures, output_index })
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
    textures: Vec<wgpu::Texture>, texture_readback: Option<wgpu::Buffer>, texture_mapped: bool,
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
        if let Some(buffer) = self.texture_readback.take() {
            if self.texture_mapped { buffer.unmap(); }
            buffer.destroy();
        }
        for texture in &self.textures { texture.destroy(); }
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
fn texture_readback_shape(input: &TextureInput) -> (u32, u64) {
    let row = (input.width * 4).div_ceil(256) * 256;
    (row, u64::from(row) * u64::from(input.height))
}
fn texture_poison(input: &TextureInput, row: u32) -> Vec<u8> {
    let mut poison = vec![0xa5; row as usize * input.height as usize];
    let pixel_row = input.width as usize * 4;
    for y in 0..input.height as usize {
        for x in 0..pixel_row {
            // Every live byte differs from its input, including arbitrary NaN bits.
            poison[y * row as usize + x] = !input.bytes[y * pixel_row + x];
        }
    }
    poison
}
fn texture_mismatches(input: &TextureInput, bytes: &[u8], row: u32) -> Result<u64, String> {
    let pixel_row = input.width as usize * 4;
    if (row as usize) < pixel_row || bytes.len() != row as usize * input.height as usize
        || input.bytes.len() != pixel_row * input.height as usize {
        return Err("Texture roundtrip readback shape".into());
    }
    let mut mismatches = 0;
    for y in 0..input.height as usize {
        mismatches += bytes[y * row as usize..y * row as usize + pixel_row].iter()
            .zip(&input.bytes[y * pixel_row..(y + 1) * pixel_row]).filter(|(a, b)| a != b).count() as u64;
    }
    Ok(mismatches)
}
fn prove_texture(device: &wgpu::Device, queue: &wgpu::Queue, input: &TextureInput,
    texture: &wgpu::Texture, readback: &mut Option<wgpu::Buffer>, mapped: &mut bool) -> Result<TextureProof, String> {
    let (row, size) = texture_readback_shape(input);
    *readback = Some(device.create_buffer(&wgpu::BufferDescriptor { label: Some("fixture-texture-roundtrip"), size,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }));
    let buffer = readback.as_ref().ok_or("Missing texture readback")?;
    // Queue poisoning is independent of the encoder whose copy is being proved.
    queue.write_buffer(buffer, 0, &texture_poison(input, row));
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("fixture-texture-proof") });
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo { texture, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
        wgpu::TexelCopyBufferInfo { buffer, layout: wgpu::TexelCopyBufferLayout {
            offset: 0, bytes_per_row: Some(row), rows_per_image: Some(input.height) } },
        wgpu::Extent3d { width: input.width, height: input.height, depth_or_array_layers: 1 });
    queue.submit([encoder.finish()]);
    let bytes = map_bytes(device, buffer, mapped)?;
    let roundtrip_mismatches = texture_mismatches(input, &bytes, row)?;
    if let Some(buffer) = readback.take() { buffer.destroy(); }
    Ok(TextureProof { id: input.id.clone(), width: input.width, height: input.height,
        input_bytes: input.bytes.len() as u64, roundtrip_mismatches })
}
fn texture_fixture_layouts(prepared: &Prepared, code: &str, groups: &[Vec<Binding>])
    -> Result<Vec<Vec<wgpu::BindGroupLayoutEntry>>, String> {
    let module = naga::front::wgsl::parse_str(code).map_err(|e| e.emit_to_string(code))?;
    let mut result = Vec::new();
    for (group_index, bindings) in groups.iter().enumerate() {
        let mut entries = Vec::new();
        for binding in bindings {
            let globals = module.global_variables.iter().filter(|(_, var)| var.binding.as_ref().is_some_and(|b|
                b.group == group_index as u32 && b.binding == binding.binding)).collect::<Vec<_>>();
            if globals.len() != 1 { return Err("Texture fixture requires one shader declaration per bound group/binding".into()); }
            let (_, global) = globals[0];
            let ty = match binding.source()? {
                BindingSource::Buffer(id) => {
                    let input = prepared.inputs.iter().find(|v| v.id == id).ok_or("Unknown buffer layout ID")?;
                    let buffer_type = match (input.kind, global.space) {
                        (Kind::Uniform, naga::AddressSpace::Uniform) => wgpu::BufferBindingType::Uniform,
                        (Kind::Storage, naga::AddressSpace::Storage { access }) =>
                            wgpu::BufferBindingType::Storage { read_only: !access.contains(naga::StorageAccess::STORE) },
                        _ => return Err("Fixture buffer kind differs from shader address space".into()),
                    };
                    wgpu::BindingType::Buffer { ty: buffer_type, has_dynamic_offset: false, min_binding_size: None }
                }
                BindingSource::Texture(_) => {
                    if global.space != naga::AddressSpace::Handle || !matches!(module.types[global.ty].inner,
                        naga::TypeInner::Image { dim: naga::ImageDimension::D2, arrayed: false,
                            class: naga::ImageClass::Sampled { kind: naga::ScalarKind::Float, multi: false } }) {
                        return Err("Texture fixture requires a sampled non-multisampled 2D float declaration".into());
                    }
                    wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }
                }
            };
            // There is intentionally no sampler binding kind. Reachable sampling
            // cannot satisfy this load-only, non-filterable explicit contract.
            entries.push(wgpu::BindGroupLayoutEntry { binding: binding.binding,
                visibility: wgpu::ShaderStages::COMPUTE, ty, count: None });
        }
        result.push(entries);
    }
    Ok(result)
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
    let mut storage = 0u32; let mut uniforms = 0u32; let mut sampled = 0u32; let mut group_count = 0;
    for arm in 0..if paired { 2 } else { 1 } {
        let groups = fixture.groups_for_arm(arm);
        group_count = group_count.max(groups.len() as u32);
        let (mut arm_storage, mut arm_uniforms, mut arm_sampled) = (0u32, 0u32, 0u32);
        for group in groups { for binding in group {
            match binding.source()? {
                BindingSource::Buffer(id) => {
                    let input = prepared.inputs.iter().find(|v| v.id == id).ok_or("Unknown binding")?;
                    match input.kind { Kind::Uniform => arm_uniforms += 1, Kind::Storage => arm_storage += 1 }
                }
                BindingSource::Texture(_) => arm_sampled += 1,
            }
        } }
        storage = storage.max(arm_storage); uniforms = uniforms.max(arm_uniforms); sampled = sampled.max(arm_sampled);
    }
    limits.max_storage_buffers_per_shader_stage = limits.max_storage_buffers_per_shader_stage.max(storage);
    limits.max_uniform_buffers_per_shader_stage = limits.max_uniform_buffers_per_shader_stage.max(uniforms);
    limits.max_sampled_textures_per_shader_stage = limits.max_sampled_textures_per_shader_stage.max(sampled);
    if limits.max_storage_buffers_per_shader_stage > available.max_storage_buffers_per_shader_stage
        || limits.max_uniform_buffers_per_shader_stage > available.max_uniform_buffers_per_shader_stage
        || limits.max_sampled_textures_per_shader_stage > available.max_sampled_textures_per_shader_stage
        || group_count > available.max_bind_groups {
        return Err("Adapter binding limits insufficient".into());
    }
    for input in &prepared.inputs {
        let size = input.bytes.len() as u64;
        let binding_limit = match input.kind { Kind::Uniform => available.max_uniform_buffer_binding_size,
            Kind::Storage => available.max_storage_buffer_binding_size };
        if size > available.max_buffer_size || size > u64::from(binding_limit) { return Err("Adapter buffer limits insufficient".into()); }
    }
    let texture_usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC;
    if !prepared.textures.is_empty() && !adapter.get_texture_format_features(wgpu::TextureFormat::R32Float).allowed_usages.contains(texture_usage) {
        return Err("Adapter r32float sampled/copy support insufficient".into());
    }
    for input in &prepared.textures {
        let dimension = input.width.max(input.height);
        limits.max_texture_dimension_2d = limits.max_texture_dimension_2d.max(dimension);
        if dimension > available.max_texture_dimension_2d || texture_readback_shape(input).1 > available.max_buffer_size {
            return Err("Adapter texture/readback limits insufficient".into());
        }
    }
    if fixture.dispatch.iter().any(|v| *v > available.max_compute_workgroups_per_dimension) { return Err("Adapter dispatch limit".into()); }
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("gpu-texture-fixture"), required_features: features, required_limits: limits,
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
        // Raw transfers and independently poisoned proofs finish before either
        // pipeline's compile clock or any numeric/timestamp measurement starts.
        for input in &prepared.textures {
            let texture = device.create_texture(&wgpu::TextureDescriptor { label: Some(&input.id),
                size: wgpu::Extent3d { width: input.width, height: input.height, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R32Float, usage: texture_usage, view_formats: &[] });
            resources.textures.push(texture);
            let texture = resources.textures.last().ok_or("Missing texture input")?;
            queue.write_texture(
                wgpu::TexelCopyTextureInfo { texture, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                &input.bytes, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(input.width * 4), rows_per_image: Some(input.height) },
                wgpu::Extent3d { width: input.width, height: input.height, depth_or_array_layers: 1 });
            let proof = prove_texture(&device, &queue, input, texture, &mut resources.texture_readback, &mut resources.texture_mapped)?;
            let mismatch = proof.roundtrip_mismatches != 0;
            report.texture_proofs.push(proof);
            if mismatch { return Err(format!("Texture roundtrip byte mismatch: {}", input.id)); }
        }
        let texture_views = resources.textures.iter().map(|t| t.create_view(&wgpu::TextureViewDescriptor::default())).collect::<Vec<_>>();
        resources.readback = Some(device.create_buffer(&wgpu::BufferDescriptor { label: Some("fixture-readback"), size: fixture.output_bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }));
        let readback = resources.readback.as_ref().ok_or("Missing readback")?;
        let mut pipelines = Vec::new();
        let mut bindings = Vec::new();
        for (arm, code) in std::iter::once(fixture.code.as_str()).chain(fixture.comparison_code.as_deref()).enumerate() {
            let start = Instant::now();
            let explicit_layouts = if prepared.textures.is_empty() { None } else {
                let entries = texture_fixture_layouts(prepared, code, fixture.groups_for_arm(arm))?;
                Some(entries.iter().map(|entries| device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                    label: Some("fixture-unfilterable-layout"), entries })).collect::<Vec<_>>())
            };
            let pipeline_layout = explicit_layouts.as_ref().map(|layouts| {
                let refs = layouts.iter().collect::<Vec<_>>();
                device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("fixture-texture-pipeline-layout"), bind_group_layouts: &refs, push_constant_ranges: &[] })
            });
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("fixture-shader"), source: wgpu::ShaderSource::Wgsl(code.into()) });
            let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some("fixture-pipeline"), layout: pipeline_layout.as_ref(),
                module: &module, entry_point: Some(&fixture.entry_point), compilation_options: Default::default(), cache: None });
            let millis = start.elapsed().as_secs_f64() * 1000.0;
            if arm == 0 { report.compile_millis = Some(millis); } else { report.comparison_compile_millis = Some(millis); }
            let mut groups = Vec::new();
            for (index, group) in fixture.groups_for_arm(arm).iter().enumerate() {
                let layout = pipeline.get_bind_group_layout(index as u32);
                let entries = group.iter().map(|binding| {
                    let resource = match binding.source().expect("validated binding") {
                        BindingSource::Buffer(id) => {
                            let index = prepared.inputs.iter().position(|v| v.id == id).expect("validated buffer");
                            resources.buffers[index].as_entire_binding()
                        }
                        BindingSource::Texture(id) => {
                            let index = prepared.textures.iter().position(|v| v.id == id).expect("validated texture");
                            wgpu::BindingResource::TextureView(&texture_views[index])
                        }
                    };
                    wgpu::BindGroupEntry { binding: binding.binding, resource }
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
    if args.len() != 2 { eprintln!("Usage: gpu-texture-fixture <fixture.json> <report.json>"); std::process::exit(2); }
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
            if prepared.textures.iter().any(|i| i.path == report_target) {
                return Err("Report cannot overwrite an input texture".into());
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);
    struct Directory(PathBuf);
    impl Directory {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("air-texture-fixture-{}-{}",
                std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&path).expect("isolated test directory");
            Self(path.canonicalize().unwrap())
        }
        fn prepare(&self, fixture: &Value) -> Result<Prepared, String> {
            let path = self.0.join("fixture.json");
            fs::write(&path, serde_json::to_vec(fixture).unwrap()).unwrap();
            prepare(&path)
        }
    }
    impl Drop for Directory { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
    fn baseline() -> Value {
        json!({"schema":1,"entryPoint":"main","code":"@compute @workgroup_size(1) fn main() {}",
            "buffers":[{"id":"result","size":4,"kind":"storage"}],
            "groups":[[{"binding":0,"buffer":"result"}]],"dispatch":[1,1,1],
            "output":"result","outputBytes":4,"completion":{"strideWords":1,"offsetWords":0,"value":7}})
    }
    fn descriptor() -> Value {
        json!({"id":"words","path":"words.bin","width":3,"height":2,"format":"r32float"})
    }
    fn with_texture(directory: &Directory) -> Value {
        fs::write(directory.0.join("words.bin"), (0..24).collect::<Vec<u8>>()).unwrap();
        let mut value = baseline(); value["textures"] = json!([descriptor()]); value
    }

    #[test]
    fn legacy_json_defaults_and_strict_descriptors() {
        let directory = Directory::new();
        let prepared = directory.prepare(&baseline()).unwrap();
        assert!(prepared.textures.is_empty()); assert!(prepared.fixture.comparison_groups.is_none());
        assert_eq!(prepared.fixture.groups_for_arm(1).len(), 1);
        for bad in [json!({"binding":0}), json!({"binding":0,"buffer":"result","texture":"words"})] {
            let binding: Binding = serde_json::from_value(bad).unwrap(); assert!(binding.source().is_err());
        }
        for bad in [json!({"binding":0,"buffer":null}), json!({"binding":0,"texture":false}),
            json!({"binding":0,"buffer":"result","sampler":"x"})] {
            assert!(serde_json::from_value::<Binding>(bad).is_err());
        }
        for (key, value) in [("extra", json!(1)), ("width", json!(-1)), ("height", json!(1.5)), ("format", json!(null))] {
            let mut spec = descriptor(); spec[key] = value;
            assert!(serde_json::from_value::<TextureSpec>(spec).is_err());
        }
    }

    #[test]
    fn texture_shape_and_combined_budget_include_row_padding() {
        let mut spec: TextureSpec = serde_json::from_value(descriptor()).unwrap();
        assert_eq!(texture_shape(&spec).unwrap(), (24, 256, 512));
        for (w, h) in [(0, 2), (3, 0), (u32::MAX, 1), (16384, 16384)] {
            spec.width = w; spec.height = h; assert!(texture_shape(&spec).is_err());
        }
        spec.width = 3; spec.height = 2; spec.format = "rgba32float".into();
        assert!(texture_shape(&spec).is_err());
        assert_eq!(add_budget(MAX_TOTAL - 512, 512).unwrap(), MAX_TOTAL);
        assert!(add_budget(MAX_TOTAL - 511, 512).is_err());
        assert!(add_budget(u64::MAX, 1).is_err());
        let directory = Directory::new(); let mut value = with_texture(&directory);
        // A texture plus its padded proof must fit alongside output/readback.
        value["buffers"][0]["size"] = json!(MAX_TOTAL - 4 - 24);
        let error = match directory.prepare(&value) { Err(e) => e, Ok(_) => panic!("proof budget accepted") };
        assert!(error.contains("128MiB"));
    }

    #[test]
    fn independent_arm_groups_preserve_untextured_baseline_and_default_legacy_groups() {
        let directory = Directory::new(); let mut value = with_texture(&directory);
        value["comparisonCode"] = json!("@compute @workgroup_size(1) fn main() {}");
        let default = directory.prepare(&value).unwrap();
        assert!(std::ptr::eq(default.fixture.groups_for_arm(0), default.fixture.groups_for_arm(1)));
        value["comparisonGroups"] = json!([[{"binding":0,"buffer":"result"},{"binding":19,"texture":"words"}]]);
        let paired = directory.prepare(&value).unwrap();
        assert_eq!(paired.fixture.groups_for_arm(0)[0].len(), 1);
        assert_eq!(paired.fixture.groups_for_arm(1)[0].len(), 2);
        assert_eq!(paired.textures[0].bytes, (0..24).collect::<Vec<u8>>());
        value.as_object_mut().unwrap().remove("comparisonCode");
        assert!(directory.prepare(&value).is_err());
        value["comparisonCode"] = json!("x"); value["comparisonGroups"] = json!([[{"binding":19,"texture":"words"}]]);
        assert!(directory.prepare(&value).is_err());
        value["comparisonGroups"] = Value::Null; assert!(directory.prepare(&value).is_err());
    }

    #[test]
    fn malformed_paths_ids_bytes_and_group_references_fail_before_driver_use() {
        let directory = Directory::new(); let original = with_texture(&directory);
        for path in ["../words.bin", "nested/words.bin", "nested\\words.bin", "/words.bin", "C:words.bin", ".", ""] {
            let mut value = original.clone(); value["textures"][0]["path"] = json!(path);
            assert!(directory.prepare(&value).is_err(), "accepted path {path}");
        }
        for id in ["result", "", "bad\n"] {
            let mut value = original.clone(); value["textures"][0]["id"] = json!(id);
            assert!(directory.prepare(&value).is_err());
        }
        let mut duplicate = original.clone(); duplicate["textures"] = json!([descriptor(), descriptor()]);
        assert!(directory.prepare(&duplicate).is_err());
        for bytes in [vec![0; 23], vec![0; 25]] {
            fs::write(directory.0.join("words.bin"), bytes).unwrap(); assert!(directory.prepare(&original).is_err());
        }
        fs::write(directory.0.join("words.bin"), [0; 24]).unwrap();
        for group in [json!([{"binding":0,"buffer":"unknown"}]),
            json!([{"binding":0,"texture":"unknown"},{"binding":1,"buffer":"result"}]),
            json!([{"binding":0,"buffer":"result"},{"binding":0,"texture":"words"}]),
            json!([{"binding":1000,"buffer":"result"}]),
            json!([{"binding":0,"buffer":"result","texture":"words"}])] {
            let mut value = original.clone(); value["groups"] = json!([group]);
            assert!(directory.prepare(&value).is_err());
        }
    }

    #[test]
    fn padded_roundtrip_compares_every_live_byte_and_detects_an_omitted_copy() {
        let input = TextureInput { id: "bits".into(), width: 3, height: 2,
            bytes: [0u32, 0x7fc01111, 0xff800000, 0xa5a5a5a5, 0xffffffff, 1].iter()
                .flat_map(|v| v.to_le_bytes()).collect(), path: PathBuf::from("bits.bin") };
        let (row, size) = texture_readback_shape(&input);
        assert_eq!((row, size), (256, 512));
        let mut read = texture_poison(&input, row);
        assert_eq!(texture_mismatches(&input, &read, row).unwrap(), 24);
        for y in 0..2 { read[y * 256..y * 256 + 12].copy_from_slice(&input.bytes[y * 12..(y + 1) * 12]); }
        read[12..256].fill(0xff); read[268..].fill(0);
        assert_eq!(texture_mismatches(&input, &read, row).unwrap(), 0);
        read[267] ^= 1; assert_eq!(texture_mismatches(&input, &read, row).unwrap(), 1);
        assert!(texture_mismatches(&input, &read[..511], row).is_err());
    }

    #[test]
    fn naga_layouts_keep_each_arms_buffer_access_and_unfilterable_d2_texture_type() {
        let directory = Directory::new(); let mut value = with_texture(&directory);
        value["buffers"].as_array_mut().unwrap().push(json!({"id":"input","size":4,"kind":"storage"}));
        value["groups"] = json!([[{"binding":0,"buffer":"result"},{"binding":1,"buffer":"input"}]]);
        value["comparisonCode"] = json!("unused");
        value["comparisonGroups"] = json!([[{"binding":0,"buffer":"result"},{"binding":1,"buffer":"input"},{"binding":19,"texture":"words"}]]);
        let prepared = directory.prepare(&value).unwrap();
        let base = "@group(0) @binding(0) var<storage,read_write> result: array<u32>;\n@group(0) @binding(1) var<storage,read> input: array<u32>;";
        let candidate = format!("{base}\n@group(0) @binding(19) var words: texture_2d<f32>;");
        let original = texture_fixture_layouts(&prepared, base, prepared.fixture.groups_for_arm(0)).unwrap();
        let changed = texture_fixture_layouts(&prepared, &candidate, prepared.fixture.groups_for_arm(1)).unwrap();
        assert_eq!(original[0].len(), 2); assert_eq!(changed[0].len(), 3);
        assert!(matches!(changed[0][0].ty, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, .. }));
        assert!(matches!(changed[0][1].ty, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, .. }));
        assert!(matches!(changed[0][2].ty, wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: false },
            view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }));
        let wrong = candidate.replace("texture_2d<f32>", "texture_2d_array<f32>");
        assert!(texture_fixture_layouts(&prepared, &wrong, prepared.fixture.groups_for_arm(1)).is_err());
        let wrong = candidate.replace("var<storage,read> input", "var<uniform> input");
        assert!(texture_fixture_layouts(&prepared, &wrong, prepared.fixture.groups_for_arm(1)).is_err());
    }
}
