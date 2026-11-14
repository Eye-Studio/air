//! OFF diagnostic: count one compact256 frame, without reading full scratch back.
//! Caller validates the typed ABI and orders each count after Compose, before
//! scratch reuse. `poll` must first run only after that encoder was submitted.
use super::transport_tile_plan::TransportTile;
use std::{num::NonZeroU64, sync::mpsc};
use wgpu::util::DeviceExt;

const MAX_TILES: usize = 64;
const COUNTER_BYTES: u64 = 2048;
const COUNTERS: usize = 5;
const PARAM_BYTES: u64 = 32;
const SOURCE: &str = r#"
struct Params { rect: vec4u, recordInfo: vec4u, }
@group(0) @binding(0) var<storage,read> scratch: array<u32>;
@group(0) @binding(1) var<storage,read_write> counts: array<atomic<u32>>;
@group(0) @binding(2) var<uniform> p: Params;
var<workgroup> pixels: array<u32,64>;
var<workgroup> stats: array<vec4u,64>;
fn nonfinite(bits:u32)->bool { return (bits & 0x7f800000u) == 0x7f800000u; }
@compute @workgroup_size(64)
fn countMain(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_index) lane:u32) {
  var pixel = 0u;
  var value = vec4u(0u);
  let n = p.rect.z * p.rect.w;
  if (gid.x < n) {
    pixel = 1u;
    // Tile-local records are tightly packed at extent.x, even on partial tiles.
    let x = gid.x % p.rect.z;
    let y = gid.x / p.rect.z;
    let base = (y * p.rect.z + x) * p.recordInfo.x;
    let isBits = scratch[base];
    let applyBits = scratch[base + p.recordInfo.y];
    var invalid = nonfinite(isBits) || nonfinite(applyBits);
    // Match the actual early-return complement, including NaN headers.
    if (!(bitcast<f32>(isBits) < 0.5 || bitcast<f32>(applyBits) < 0.5)) {
      value.x = 1u;
      let hitBits = scratch[base + p.recordInfo.z];
      if (nonfinite(hitBits)) { invalid = true; }
      else if (bitcast<f32>(hitBits) < 0.0) { value.y = 1u; }
      else { value.z = 1u; }
    }
    if (invalid) { value.w = 1u; }
  }
  pixels[lane] = pixel;
  stats[lane] = value;
  workgroupBarrier();
  var step = 32u;
  loop {
    if (lane < step) {
      pixels[lane] += pixels[lane + step];
      stats[lane] += stats[lane + step];
    }
    workgroupBarrier();
    if (step == 1u) { break; }
    step /= 2u;
  }
  if (lane == 0u) {
    let counterBase = p.recordInfo.w;
    atomicAdd(&counts[counterBase], pixels[0]);
    atomicAdd(&counts[counterBase+1u], stats[0].x);
    atomicAdd(&counts[counterBase+2u], stats[0].y);
    atomicAdd(&counts[counterBase+3u], stats[0].z);
    atomicAdd(&counts[counterBase+4u], stats[0].w);
  }
}
"#;

type Pending = mpsc::Receiver<Result<(), wgpu::BufferAsyncError>>;
pub(super) struct DensityProbe {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    counters: wgpu::Buffer,
    readback: wgpu::Buffer,
    parameters: Option<wgpu::Buffer>,
    group: Option<wgpu::BindGroup>,
    tiles: Vec<TransportTile>,
    size: [u32; 2],
    slot_stride: u32,
    eligible: u32,
    sampled: bool,
    encoding: bool,
    next_tile: usize,
    awaiting_submit: bool,
    pending: Option<Pending>,
}
impl DensityProbe {
    pub(super) async fn new(device: &wgpu::Device, stride: u64) -> Result<Self, String> {
        if stride != 256 { return Err("Density probe requires exact compact256 ABI".into()); }
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let storage = |binding, read_only| wgpu::BindGroupLayoutEntry {
            binding, visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only },
                has_dynamic_offset: false, min_binding_size: None }, count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("density-layout"), entries: &[storage(0, true), storage(1, false),
                wgpu::BindGroupLayoutEntry { binding: 2, visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: true, min_binding_size: NonZeroU64::new(PARAM_BYTES) }, count: None }],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("density-pipeline-layout"), bind_group_layouts: &[&layout], push_constant_ranges: &[],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("density-counter"), source: wgpu::ShaderSource::Wgsl(SOURCE.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("density-counter"), layout: Some(&pipeline_layout), module: &module,
            entry_point: Some("countMain"), compilation_options: Default::default(), cache: None,
        });
        let counters = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("density-counters"), size: COUNTER_BYTES,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("density-readback"), size: COUNTER_BYTES,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        if let Some(error) = device.pop_error_scope().await { return Err(format!("Density pipeline: {error}")); }
        Ok(Self { pipeline, layout, counters, readback, parameters: None, group: None,
            tiles: Vec::new(), size: [0; 2], slot_stride: 0, eligible: 0, sampled: false,
            encoding: false, next_tile: 0, awaiting_submit: false, pending: None })
    }

    pub(super) fn begin_frame(&mut self, device: &wgpu::Device, width: u32, height: u32,
        tiles: &[TransportTile], alignment: u32, scratch: &wgpu::Buffer) -> Result<bool, String> {
        if self.sampled { return Ok(false); }
        validate_tiles(width, height, tiles, scratch.size())?;
        if !alignment.is_power_of_two() || alignment < device.limits().min_uniform_buffer_offset_alignment {
            return Err("Density uniform alignment mismatch".into());
        }
        let slot_stride = alignment.max(PARAM_BYTES as u32);
        self.eligible += 1;
        if self.eligible < 30 { return Ok(false); }
        let bytes_len = u64::from(slot_stride).checked_mul(tiles.len() as u64).ok_or("Density parameters overflow")?;
        if bytes_len > device.limits().max_buffer_size || bytes_len > u64::from(u32::MAX) {
            return Err("Density parameters exceed buffer limits".into());
        }
        let mut bytes = vec![0u8; bytes_len as usize];
        for (i, tile) in tiles.iter().enumerate() {
            let words = [tile.origin[0], tile.origin[1], tile.extent[0], tile.extent[1],
                64, 4, 28, (i * COUNTERS) as u32];
            let start = i * slot_stride as usize;
            for (j, word) in words.iter().enumerate() {
                bytes[start + j * 4..start + j * 4 + 4].copy_from_slice(&word.to_le_bytes());
            }
        }
        let parameters = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("density-tile-parameters"), contents: &bytes, usage: wgpu::BufferUsages::UNIFORM,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("density-group"), layout: &self.layout, entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: scratch.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.counters.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                    buffer: &parameters, offset: 0, size: NonZeroU64::new(PARAM_BYTES) }) },
            ],
        });
        self.parameters = Some(parameters); self.group = Some(group);
        self.tiles = tiles.to_vec(); self.size = [width, height]; self.slot_stride = slot_stride;
        self.next_tile = 0; self.encoding = true; self.sampled = true;
        Ok(true)
    }

    pub(super) fn encode_tile(&mut self, encoder: &mut wgpu::CommandEncoder, index: usize) -> Result<(), String> {
        if !self.encoding || index != self.next_tile || index >= self.tiles.len() {
            return Err("Density tiles must be encoded once in plan order".into());
        }
        if index == 0 { encoder.clear_buffer(&self.counters, 0, None); }
        let tile = &self.tiles[index];
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("specular-density-after-compose"), timestamp_writes: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, self.group.as_ref().ok_or("Missing density group")?,
            &[(index as u32) * self.slot_stride]);
        pass.dispatch_workgroups((tile.extent[0] * tile.extent[1]).div_ceil(64), 1, 1);
        drop(pass);
        self.next_tile += 1;
        Ok(())
    }

    pub(super) fn finish_frame(&mut self, encoder: &mut wgpu::CommandEncoder) -> Result<(), String> {
        if !self.encoding || self.next_tile != self.tiles.len() {
            return Err("Incomplete density frame; refusing partial readback".into());
        }
        encoder.copy_buffer_to_buffer(&self.counters, 0, &self.readback, 0, COUNTER_BYTES);
        self.encoding = false; self.awaiting_submit = true;
        Ok(())
    }

    /// Call in a later encode, after the finish_frame encoder was submitted.
    /// Never submits commands and never waits for the device.
    pub(super) fn poll(&mut self, device: &wgpu::Device) {
        if self.awaiting_submit {
            let (tx, rx) = mpsc::channel();
            self.readback.slice(..).map_async(wgpu::MapMode::Read, move |result| { let _ = tx.send(result); });
            self.pending = Some(rx); self.awaiting_submit = false;
        }
        if self.pending.is_none() { return; }
        device.poll(wgpu::Maintain::Poll);
        let ready = match self.pending.as_ref().unwrap().try_recv() {
            Ok(result) => Some(result.map_err(|error| format!("{error:?}"))),
            Err(mpsc::TryRecvError::Empty) => None,
            Err(mpsc::TryRecvError::Disconnected) => Some(Err("map callback disconnected".into())),
        };
        let Some(result) = ready else { return; };
        self.pending = None;
        if let Err(error) = result { log::warn!("specular-density readback failed: {error}"); return; }
        let mapped = self.readback.slice(..).get_mapped_range();
        let mut totals = [0u64; COUNTERS];
        for (i, tile) in self.tiles.iter().enumerate() {
            let values: [u32; COUNTERS] = std::array::from_fn(|j| {
                let start = (i * COUNTERS + j) * 4;
                u32::from_le_bytes(mapped[start..start + 4].try_into().unwrap())
            });
            for j in 0..COUNTERS { totals[j] += u64::from(values[j]); }
            log::info!("specular-density tile={} origin={:?} extent={:?} pixels/active/sky/hit/invalid-nonfinite={:?}",
                i, tile.origin, tile.extent, values);
        }
        drop(mapped); self.readback.unmap();
        log::info!("specular-density frame={}x{} eligible=30 tiles={} stride=256 offsets=0/16/112 pixels/active/sky/hit/invalid-nonfinite={:?}",
            self.size[0], self.size[1], self.tiles.len(), totals);
    }
}

fn validate_tiles(width: u32, height: u32, tiles: &[TransportTile], scratch_bytes: u64) -> Result<(), String> {
    let area = width.checked_mul(height).filter(|value| *value > 0).ok_or("Invalid density dimensions")?;
    if tiles.is_empty() || tiles.len() > MAX_TILES { return Err("Density probe admits 1..=64 tiles".into()); }
    let mut sum = 0u64;
    for (i, tile) in tiles.iter().enumerate() {
        let [w, h] = tile.extent;
        if w == 0 || h == 0 || tile.origin[0].checked_add(w).is_none_or(|end| end > width)
            || tile.origin[1].checked_add(h).is_none_or(|end| end > height) {
            return Err("Density tile outside captured view".into());
        }
        let bytes = u64::from(w) * u64::from(h) * 256;
        if bytes > scratch_bytes { return Err("Density scratch is smaller than tight tile records".into()); }
        sum += u64::from(w) * u64::from(h);
        for other in &tiles[..i] {
            if tile.origin[0] < other.origin[0] + other.extent[0]
                && other.origin[0] < tile.origin[0] + w
                && tile.origin[1] < other.origin[1] + other.extent[1]
                && other.origin[1] < tile.origin[1] + h {
                return Err("Overlapping density tiles".into());
            }
        }
    }
    if sum != u64::from(area) { return Err("Density plan does not cover the captured view".into()); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn admission_rejects_incomplete_overlap_and_undersized_scratch() {
        let tile = TransportTile { origin: [0, 0], extent: [3, 2], dynamic_offset: 0 };
        assert!(validate_tiles(3, 2, &[tile.clone()], 6 * 256).is_ok());
        assert!(validate_tiles(3, 2, &[tile.clone()], 5 * 256).is_err());
        assert!(validate_tiles(4, 2, &[tile.clone()], 6 * 256).is_err());
        assert!(validate_tiles(3, 2, &[tile.clone(), tile], 6 * 256).is_err());
    }

    #[test]
    #[ignore = "Explicit density GPU acceptance; AIR_GPU_BACKEND=metal/vulkan"]
    fn native_specular_density_gpu() {
        let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
            Ok("vulkan") => wgpu::Backends::VULKAN,
            _ => wgpu::Backends::METAL,
        };
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: backend, ..Default::default() });
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions::default()))
            .expect("Density test adapter");
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("density-test"), required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default(), memory_hints: wgpu::MemoryHints::Performance,
        }, None)).unwrap();
        let mut data = vec![0xffu8; 8 * 256];
        let cases = [
            [1.0f32, 1.0, -1.0], [1.0, 1.0, 0.0], [0.0, 1.0, f32::NAN],
            [f32::NAN, 1.0, 2.0], [1.0, 1.0, f32::INFINITY], [1.0, 0.0, f32::NAN],
        ];
        for (i, words) in cases.iter().enumerate() {
            for (word, offset) in words.iter().zip([0, 16, 112]) {
                data[i * 256 + offset..i * 256 + offset + 4].copy_from_slice(&word.to_le_bytes());
            }
        }
        let scratch = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("density-tight3x2-poisoned-tail"), contents: &data, usage: wgpu::BufferUsages::STORAGE,
        });
        let mut probe = pollster::block_on(DensityProbe::new(&device, 256)).unwrap();
        let tiles = [TransportTile { origin: [0, 0], extent: [3, 2], dynamic_offset: 0 }];
        for _ in 0..29 {
            assert!(!probe.begin_frame(&device, 3, 2, &tiles,
                device.limits().min_uniform_buffer_offset_alignment, &scratch).unwrap());
        }
        assert!(probe.begin_frame(&device, 3, 2, &tiles,
            device.limits().min_uniform_buffer_offset_alignment, &scratch).unwrap());
        let mut encoder = device.create_command_encoder(&Default::default());
        probe.encode_tile(&mut encoder, 0).unwrap();
        probe.finish_frame(&mut encoder).unwrap();
        queue.submit([encoder.finish()]);
        // Test-only observation starts map in a later encode, just like the host;
        // it waits by repeatedly polling, never Maintain::Wait or queue fencing.
        let (tx, rx) = mpsc::channel();
        probe.readback.slice(..).map_async(wgpu::MapMode::Read, move |result| { tx.send(result).unwrap(); });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            device.poll(wgpu::Maintain::Poll);
            match rx.try_recv() {
                Ok(result) => { result.unwrap(); break; }
                Err(mpsc::TryRecvError::Empty) => {
                    assert!(std::time::Instant::now() < deadline, "Density test map deadline");
                    std::thread::yield_now();
                }
                Err(error) => panic!("Density test map disconnected: {error}"),
            }
        }
        let mapped = probe.readback.slice(..).get_mapped_range();
        let got: [u32; COUNTERS] = std::array::from_fn(|i|
            u32::from_le_bytes(mapped[i * 4..i * 4 + 4].try_into().unwrap()));
        assert_eq!(got, [6, 4, 1, 2, 2]);
        assert!(mapped[COUNTERS * 4..].iter().all(|byte| *byte == 0));
        drop(mapped); probe.readback.unmap();
        assert!(!probe.begin_frame(&device, 3, 2, &tiles,
            device.limits().min_uniform_buffer_offset_alignment, &scratch).unwrap());
        println!("Density tight3x2: {got:?}; poisoned tail ignored; one sample after 30 encodes");
    }
}
