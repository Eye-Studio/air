//! Opt-in Windows Earth BMNG descent presentation readback.
//! Requires `AIR_NATIVE_BMNG_DESCENT_QA=1` and `AIR_NATIVE_BMNG_DESCENT_CAPTURE=1`.
//! Default: before/after PNG pairs on indexed level publication (z3–z7).
//! Fixed oblique one-shot (`AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON=1` with oblique QA) copies the
//! swapchain each present but writes one PNG after a bounded warmup, independent of publication.

use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver};
use std::time::{SystemTime, UNIX_EPOCH};

use super::indexed_bmng_imagery_residency_host::BmngLevelPublicationWitness;
use super::pro_trace::overview_cell_runtime_trace_radial_positive_return_arm_selected;

const MAX_LEVEL_PAIRS: usize = 5;
const READBACK_RING_LEN: usize = 2;
const COPY_BYTES_PER_ROW_ALIGNMENT: u32 = 256;
const PRESENTATION_BASE: wgpu::TextureUsages = wgpu::TextureUsages::RENDER_ATTACHMENT;
/// Nominal z3 timing on the 35 s descent schedule (Vulkan witness +9 s from ray readiness).
const DESCENT_DURATION_SECS: f64 = 35.0;
const Z3_NOMINAL_ELAPSED_SECS: f64 = 9.0;
const DEFAULT_FIXED_WARMUP_PRESENTS: u64 = 120;

pub fn fixed_horizon_shot_requested() -> bool {
    requested()
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON").as_deref() == Ok("1")
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_OBLIQUE").as_deref() == Ok("1")
}

pub fn nominal_z3_altitude_m() -> f64 {
    altitude_m_at_descent_elapsed_secs(Z3_NOMINAL_ELAPSED_SECS)
}

pub fn resolved_fixed_altitude_m() -> f64 {
    if let Ok(raw) = std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_ALTITUDE_M") {
        if let Ok(value) = raw.parse::<f64>() {
            if value.is_finite() && value > 0.0 {
                return value;
            }
        }
    }
    nominal_z3_altitude_m()
}

fn altitude_m_at_descent_elapsed_secs(elapsed_secs: f64) -> f64 {
    let t = (elapsed_secs / DESCENT_DURATION_SECS).clamp(0.0, 1.0);
    40_000_000_f64 * (10.0_f64 / 40_000_000_f64).powf(t)
}

fn fixed_warmup_present_limit() -> u64 {
    std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_WARMUP_PRESENTS")
        .ok()
        .and_then(|raw| raw.parse::<u64>().ok())
        .filter(|&n| n > 0)
        .unwrap_or(DEFAULT_FIXED_WARMUP_PRESENTS)
}

fn indexed_bmng_env_enabled() -> bool {
    std::env::var("AIR_NATIVE_INDEXED_BMNG_IMAGERY").as_deref() == Ok("1")
}

pub(super) fn fixed_one_shot_ready(
    fixed_mode: bool,
    shot_written: bool,
    present_serial: u64,
    warmup_presents: u64,
) -> bool {
    fixed_mode && !shot_written && present_serial >= warmup_presents
}

fn aligned_copy_bytes_per_row(width: u32, format: wgpu::TextureFormat) -> u32 {
    let block = format.block_copy_size(None).unwrap_or(4);
    let cols = format.block_dimensions().0;
    let width_blocks = width.div_ceil(cols);
    let row_bytes = width_blocks * block;
    row_bytes.div_ceil(COPY_BYTES_PER_ROW_ALIGNMENT) * COPY_BYTES_PER_ROW_ALIGNMENT
}

pub fn requested() -> bool {
    cfg!(target_os = "windows")
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_QA").as_deref() == Ok("1")
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_CAPTURE").as_deref() == Ok("1")
}

pub(crate) fn presentation_surface_usage_for_policy(
    capture_requested: bool,
    caps_usages: wgpu::TextureUsages,
) -> wgpu::TextureUsages {
    let mut usage = PRESENTATION_BASE;
    if capture_requested && caps_usages.contains(wgpu::TextureUsages::COPY_SRC) {
        usage |= wgpu::TextureUsages::COPY_SRC;
    }
    usage
}

pub fn presentation_surface_usage(caps_usages: wgpu::TextureUsages) -> wgpu::TextureUsages {
    presentation_surface_usage_for_policy(requested(), caps_usages)
}

pub fn capture_admitted(configured_usage: wgpu::TextureUsages) -> bool {
    requested() && configured_usage.contains(wgpu::TextureUsages::COPY_SRC)
}

fn trace_arm_label() -> &'static str {
    if overview_cell_runtime_trace_radial_positive_return_arm_selected() {
        "radial-positive-return"
    } else if std::env::var("AIR_NATIVE_OVERVIEW_CELL_TRACE").as_deref() == Ok("1") {
        "cell-step"
    } else {
        "production"
    }
}

fn resolve_output_dir() -> Result<PathBuf, String> {
    let parent = std::env::var_os("AIR_NATIVE_BMNG_DESCENT_CAPTURE_DIR")
        .ok_or("AIR_NATIVE_BMNG_DESCENT_CAPTURE_DIR must be set to an absolute directory")?;
    let parent = PathBuf::from(parent);
    if !parent.is_absolute() {
        return Err("AIR_NATIVE_BMNG_DESCENT_CAPTURE_DIR must be absolute".into());
    }
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let dir = parent.join(format!("earth-bmng-descent-capture-{ms}"));
    if dir.exists() {
        return Err(format!(
            "refusing to write into existing capture directory {}",
            dir.display()
        ));
    }
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

#[derive(Clone, Debug)]
struct MappedFrame {
    present_serial: u64,
    wall_ms: u128,
    rgba: Vec<u8>,
}

struct InFlightReadback {
    present_serial: u64,
    wall_ms: u128,
    rx: Receiver<Result<(), wgpu::BufferAsyncError>>,
}

struct ReadbackSlot {
    buffer: wgpu::Buffer,
    map_pending: Option<InFlightReadback>,
}

fn make_readback_buffer(device: &wgpu::Device, size: u64, index: usize) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(&format!("earth-bmng-descent-capture-readback-{index}")),
        size,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    })
}

pub struct EarthDescentCapture {
    output_dir: PathBuf,
    trace_arm: String,
    format: wgpu::TextureFormat,
    width: u32,
    height: u32,
    bytes_per_row: u32,
    buffer_bytes: u64,
    readback_slots: [ReadbackSlot; READBACK_RING_LEN],
    copy_slot: usize,
    prior_presented: Option<MappedFrame>,
    pairs_written: usize,
    present_serial: u64,
    pending_level: Option<(BmngLevelPublicationWitness, u64)>,
    finished: bool,
    fixed_shot_mode: bool,
    fixed_warmup_presents: u64,
    fixed_altitude_m: f64,
    fixed_shot_written: bool,
    last_publication_witness: Option<BmngLevelPublicationWitness>,
}

impl EarthDescentCapture {
    pub fn new(
        device: &wgpu::Device,
        format: wgpu::TextureFormat,
        width: u32,
        height: u32,
    ) -> Result<Self, String> {
        let output_dir = resolve_output_dir()?;
        let bytes_per_row = aligned_copy_bytes_per_row(width, format);
        let buffer_bytes = (bytes_per_row as u64) * (height as u64);
        let readback_slots = std::array::from_fn(|index| ReadbackSlot {
            buffer: make_readback_buffer(device, buffer_bytes, index),
            map_pending: None,
        });
        let fixed_shot_mode = fixed_horizon_shot_requested();
        let fixed_warmup_presents = fixed_warmup_present_limit();
        let fixed_altitude_m = resolved_fixed_altitude_m();
        if fixed_shot_mode {
            log::info!(
                "Earth BMNG fixed-horizon oblique capture: dir={} altitude_m={fixed_altitude_m:.3} warmup_presents={fixed_warmup_presents} trace_arm={} readback_ring={READBACK_RING_LEN}",
                output_dir.display(),
                trace_arm_label()
            );
        } else {
            log::info!(
                "Earth BMNG descent capture: dir={} format={format:?} size={width}x{height} bytes_per_row={bytes_per_row} trace_arm={} readback_ring={READBACK_RING_LEN}",
                output_dir.display(),
                trace_arm_label()
            );
        }
        Ok(Self {
            output_dir,
            trace_arm: trace_arm_label().to_owned(),
            format,
            width,
            height,
            bytes_per_row,
            buffer_bytes,
            readback_slots,
            copy_slot: 0,
            prior_presented: None,
            pairs_written: 0,
            present_serial: 0,
            pending_level: None,
            finished: false,
            fixed_shot_mode,
            fixed_warmup_presents,
            fixed_altitude_m,
            fixed_shot_written: false,
            last_publication_witness: None,
        })
    }

    pub fn output_dir(&self) -> &Path {
        &self.output_dir
    }

    /// Poll completed maps every present frame; blocks only when the active copy slot is still mapped.
    pub fn begin_present_frame(&mut self, device: &wgpu::Device) -> u64 {
        self.drain_all_slots(device, false);
        self.present_serial = self.present_serial.saturating_add(1);
        self.present_serial
    }

    pub fn note_level_publication(&mut self, witness: BmngLevelPublicationWitness, present_serial: u64) {
        if self.fixed_shot_mode {
            self.last_publication_witness = Some(witness.clone());
            log::info!(
                "Earth BMNG fixed-horizon capture: level publication observed zoom={} window={} frame={} (no pair)",
                witness.zoom,
                witness.window_key,
                present_serial
            );
            return;
        }
        if self.finished || self.pairs_written >= MAX_LEVEL_PAIRS {
            return;
        }
        log::info!(
            "Earth BMNG descent capture: level publication queued zoom={} window={} frame={}",
            witness.zoom,
            witness.window_key,
            present_serial
        );
        self.pending_level = Some((witness, present_serial));
    }

    pub fn encode_swapchain_copy(
        &mut self,
        encoder: &mut wgpu::CommandEncoder,
        texture: &wgpu::Texture,
        device: &wgpu::Device,
    ) -> bool {
        if self.finished
            || (!self.fixed_shot_mode && self.pairs_written >= MAX_LEVEL_PAIRS)
            || (self.fixed_shot_mode && self.fixed_shot_written)
        {
            return false;
        }
        if texture.format() != self.format
            || texture.width() != self.width
            || texture.height() != self.height
        {
            log::warn!(
                "Earth BMNG descent capture: swapchain extent/format mismatch; readback skipped"
            );
            return false;
        }
        let usage = texture.usage();
        if !usage.contains(wgpu::TextureUsages::COPY_SRC) {
            log::error!(
                "Earth BMNG descent capture: swapchain lacks COPY_SRC (usage={usage:?}); cannot read rendered output"
            );
            self.finished = true;
            return false;
        }
        if !self.ensure_copy_slot_unmapped(device) {
            log::warn!(
                "Earth BMNG descent capture: readback slot still mapped after wait; skipping copy for frame {}",
                self.present_serial
            );
            return false;
        }
        let buffer = &self.readback_slots[self.copy_slot].buffer;
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(self.bytes_per_row),
                    rows_per_image: Some(self.height),
                },
            },
            wgpu::Extent3d {
                width: self.width,
                height: self.height,
                depth_or_array_layers: 1,
            },
        );
        true
    }

    pub fn submitted_frame(&mut self, device: &wgpu::Device, copied: bool, present_serial: u64) {
        if !copied || self.finished {
            return;
        }
        let slot_index = self.copy_slot;
        if self.readback_slots[slot_index].map_pending.is_some() {
            log::warn!(
                "Earth BMNG descent capture: copy slot {slot_index} already has pending map at submit frame {present_serial}"
            );
            return;
        }
        let wall_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let (tx, rx) = mpsc::channel();
        self.readback_slots[slot_index]
            .buffer
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                let _ = tx.send(result);
            });
        self.readback_slots[slot_index].map_pending = Some(InFlightReadback {
            present_serial,
            wall_ms,
            rx,
        });
        self.copy_slot = (self.copy_slot + 1) % READBACK_RING_LEN;
        device.poll(wgpu::Maintain::Poll);
        self.drain_all_slots(device, false);
    }

    fn ensure_copy_slot_unmapped(&mut self, device: &wgpu::Device) -> bool {
        if self.readback_slots[self.copy_slot].map_pending.is_none() {
            return true;
        }
        self.drain_slot(device, self.copy_slot, true);
        self.readback_slots[self.copy_slot].map_pending.is_none()
    }

    fn drain_all_slots(&mut self, device: &wgpu::Device, blocking: bool) {
        for index in 0..READBACK_RING_LEN {
            self.drain_slot(device, index, blocking);
        }
    }

    fn drain_slot(&mut self, device: &wgpu::Device, slot_index: usize, blocking: bool) {
        loop {
            device.poll(if blocking {
                wgpu::Maintain::Wait
            } else {
                wgpu::Maintain::Poll
            });
            let Some(in_flight) = self.readback_slots[slot_index].map_pending.take() else {
                return;
            };
            match in_flight.rx.try_recv() {
                Ok(Ok(())) => {
                    let frame = {
                        let mapped = self.readback_slots[slot_index]
                            .buffer
                            .slice(..)
                            .get_mapped_range();
                        let rgba =
                            bgra_to_rgba(&mapped, self.width, self.height, self.bytes_per_row);
                        MappedFrame {
                            present_serial: in_flight.present_serial,
                            wall_ms: in_flight.wall_ms,
                            rgba,
                        }
                    };
                    self.readback_slots[slot_index].buffer.unmap();
                    self.ingest_mapped_frame(frame);
                    return;
                }
                Ok(Err(error)) => {
                    log::warn!("Earth BMNG descent capture: map failed: {error:?}");
                    return;
                }
                Err(mpsc::TryRecvError::Empty) => {
                    if blocking {
                        continue;
                    }
                    self.readback_slots[slot_index].map_pending = Some(in_flight);
                    return;
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    log::warn!("Earth BMNG descent capture: map callback disconnected");
                    return;
                }
            }
        }
    }

    fn ingest_mapped_frame(&mut self, frame: MappedFrame) {
        if self.fixed_shot_mode {
            if fixed_one_shot_ready(
                true,
                self.fixed_shot_written,
                frame.present_serial,
                self.fixed_warmup_presents,
            ) {
                self.write_fixed_horizon_shot(frame);
            }
            return;
        }
        if let Some((witness, publication_serial)) = self.pending_level.take() {
            if publication_serial == frame.present_serial {
                if let Some(before) = self.prior_presented.take() {
                    let after = MappedFrame {
                        present_serial: frame.present_serial,
                        wall_ms: frame.wall_ms,
                        rgba: frame.rgba.clone(),
                    };
                    self.write_pair(before, after, &witness);
                } else {
                    log::warn!(
                        "Earth BMNG descent capture: missing prior frame for zoom={}",
                        witness.zoom
                    );
                }
            } else {
                self.pending_level = Some((witness, publication_serial));
            }
        }
        self.prior_presented = Some(frame);
    }

    fn write_fixed_horizon_shot(&mut self, frame: MappedFrame) {
        if self.fixed_shot_written {
            return;
        }
        let path = self
            .output_dir
            .join(format!("fixed_horizon_oblique_f{}.png", frame.present_serial));
        if let Err(error) = write_png(&path, self.width, self.height, &frame.rgba) {
            log::warn!("Earth BMNG fixed-horizon capture: png: {error}");
            return;
        }
        let bmng_env = indexed_bmng_env_enabled();
        let publication_zoom = self
            .last_publication_witness
            .as_ref()
            .map(|w| w.zoom);
        let publication_window = self
            .last_publication_witness
            .as_ref()
            .map(|w| w.window_key.as_str())
            .unwrap_or("");
        let manifest = self.output_dir.join("fixed_horizon.jsonl");
        let line = format!(
            "{{\"mode\":\"fixed_horizon_oblique\",\"present_serial\":{},\"wall_ms\":{},\"altitude_m\":{:.6},\"bmng_indexed_env\":{},\"bmng_publication_zoom\":{},\"bmng_publication_window\":\"{}\",\"warmup_presents\":{},\"trace_arm\":\"{}\",\"png\":\"{}\",\"swapchain_format\":\"{:?}\",\"queue_order\":\"render+ui_then_copy_same_submit\"}}\n",
            frame.present_serial,
            frame.wall_ms,
            self.fixed_altitude_m,
            bmng_env,
            publication_zoom
                .map(|z| z.to_string())
                .unwrap_or_else(|| "null".into()),
            publication_window,
            self.fixed_warmup_presents,
            self.trace_arm,
            path.file_name().and_then(|s| s.to_str()).unwrap_or(""),
            self.format,
        );
        if let Err(error) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&manifest)
            .and_then(|mut file| std::io::Write::write_all(&mut file, line.as_bytes()))
        {
            log::warn!("Earth BMNG fixed-horizon capture: manifest: {error}");
        }
        self.fixed_shot_written = true;
        self.finished = true;
        log::info!(
            "Earth BMNG fixed-horizon capture: wrote one-shot png serial={} altitude_m={:.3} bmng_indexed_env={bmng_env} publication_zoom={publication_zoom:?}; capture stopped",
            frame.present_serial,
            self.fixed_altitude_m
        );
    }

    fn write_pair(&mut self, before: MappedFrame, after: MappedFrame, witness: &BmngLevelPublicationWitness) {
        if self.pairs_written >= MAX_LEVEL_PAIRS {
            return;
        }
        let idx = self.pairs_written;
        let stem = format!("z{}_{:02}", witness.zoom, idx);
        let before_path =
            self.output_dir
                .join(format!("{stem}_before_f{}.png", before.present_serial));
        let after_path =
            self.output_dir
                .join(format!("{stem}_after_f{}.png", after.present_serial));
        if let Err(error) = write_png(&before_path, self.width, self.height, &before.rgba) {
            log::warn!("Earth BMNG descent capture: before png: {error}");
            return;
        }
        if let Err(error) = write_png(&after_path, self.width, self.height, &after.rgba) {
            log::warn!("Earth BMNG descent capture: after png: {error}");
            return;
        }
        let manifest = self.output_dir.join("pairs.jsonl");
        let line = format!(
            "{{\"pair_index\":{idx},\"zoom\":{},\"window_key\":\"{}\",\"trace_arm\":\"{}\",\"upload_submit_ms\":{:.3},\"before_frame\":{},\"before_wall_ms\":{},\"after_frame\":{},\"after_wall_ms\":{},\"before_png\":\"{}\",\"after_png\":\"{}\",\"swapchain_format\":\"{:?}\",\"queue_order\":\"render+ui_then_copy_same_submit\"}}\n",
            witness.zoom,
            witness.window_key,
            self.trace_arm,
            witness.upload_submit_ms,
            before.present_serial,
            before.wall_ms,
            after.present_serial,
            after.wall_ms,
            before_path.file_name().and_then(|s| s.to_str()).unwrap_or(""),
            after_path.file_name().and_then(|s| s.to_str()).unwrap_or(""),
            self.format,
        );
        if let Err(error) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&manifest)
            .and_then(|mut file| std::io::Write::write_all(&mut file, line.as_bytes()))
        {
            log::warn!("Earth BMNG descent capture: manifest: {error}");
        }
        self.pairs_written += 1;
        log::info!(
            "Earth BMNG descent capture: wrote pair {}/{} zoom={} before_f{} after_f{}",
            self.pairs_written,
            MAX_LEVEL_PAIRS,
            witness.zoom,
            before.present_serial,
            after.present_serial
        );
        if self.pairs_written >= MAX_LEVEL_PAIRS {
            self.finished = true;
            log::info!(
                "Earth BMNG descent capture: reached bounded pair limit; capture disabled"
            );
        }
    }

    pub fn resize(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        if width == self.width && height == self.height {
            return;
        }
        self.drain_all_slots(device, true);
        self.width = width;
        self.height = height;
        self.bytes_per_row = aligned_copy_bytes_per_row(width, self.format);
        self.buffer_bytes = (self.bytes_per_row as u64) * (height as u64);
        for (index, slot) in self.readback_slots.iter_mut().enumerate() {
            slot.buffer = make_readback_buffer(device, self.buffer_bytes, index);
            slot.map_pending = None;
        }
        self.copy_slot = 0;
        self.prior_presented = None;
        log::info!("Earth BMNG descent capture: resized readback to {width}x{height}");
    }
}

fn bgra_to_rgba(mapped: &[u8], width: u32, height: u32, bytes_per_row: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity((width * height * 4) as usize);
    for row in 0..height {
        let start = (row * bytes_per_row) as usize;
        let row_bytes = mapped[start..start + (width * 4) as usize].chunks_exact(4);
        for px in row_bytes {
            out.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
        }
    }
    out
}

fn write_png(path: &Path, width: u32, height: u32, rgba: &[u8]) -> Result<(), String> {
    let image = image::RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or_else(|| "invalid RGBA dimensions".to_string())?;
    image.save(path).map_err(|error| error.to_string())
}

/// Publication frame must match the mapped present serial exactly (not an adjacent frame).
pub(super) fn publication_frame_matches_mapped(
    publication_serial: u64,
    mapped_serial: u64,
) -> bool {
    publication_serial == mapped_serial
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_requires_windows_and_both_env_flags() {
        if !cfg!(target_os = "windows") {
            assert!(!requested());
            return;
        }
        if std::env::var("AIR_NATIVE_BMNG_DESCENT_QA").is_err()
            && std::env::var("AIR_NATIVE_BMNG_DESCENT_CAPTURE").is_err()
        {
            assert!(!requested());
        }
    }

    #[test]
    fn presentation_usage_intersects_caps_before_copy_src() {
        let caps_render_only = wgpu::TextureUsages::RENDER_ATTACHMENT;
        assert_eq!(
            presentation_surface_usage_for_policy(true, caps_render_only),
            wgpu::TextureUsages::RENDER_ATTACHMENT
        );
        let caps_with_copy = caps_render_only | wgpu::TextureUsages::COPY_SRC;
        assert_eq!(
            presentation_surface_usage_for_policy(true, caps_with_copy),
            caps_with_copy
        );
        assert_eq!(
            presentation_surface_usage_for_policy(false, caps_with_copy),
            wgpu::TextureUsages::RENDER_ATTACHMENT
        );
    }

    #[test]
    fn capture_admitted_requires_configured_copy_src() {
        assert!(!capture_admitted(wgpu::TextureUsages::RENDER_ATTACHMENT));
        assert!(capture_admitted(
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC
        ) == requested());
    }

    #[test]
    fn publication_serial_exact_match_only() {
        assert!(publication_frame_matches_mapped(12, 12));
        assert!(!publication_frame_matches_mapped(11, 12));
        assert!(!publication_frame_matches_mapped(13, 12));
    }

    #[test]
    fn copy_slot_ring_advances() {
        let mut slot = 0usize;
        for expected in [1, 0, 1, 0] {
            slot = (slot + 1) % READBACK_RING_LEN;
            assert_eq!(slot, expected);
        }
    }

    #[test]
    fn aligned_row_padding_bgra8() {
        let row = aligned_copy_bytes_per_row(640, wgpu::TextureFormat::Bgra8Unorm);
        assert_eq!(row % COPY_BYTES_PER_ROW_ALIGNMENT, 0);
        assert!(row >= 640 * 4);
    }

    #[test]
    fn nominal_z3_altitude_matches_35s_schedule_at_nine_seconds() {
        let alt = nominal_z3_altitude_m();
        assert!(alt > 100_000.0 && alt < 2_000_000.0);
        let t = Z3_NOMINAL_ELAPSED_SECS / DESCENT_DURATION_SECS;
        let expected = 40_000_000_f64 * (10.0_f64 / 40_000_000_f64).powf(t);
        assert!((alt - expected).abs() < 1.0);
    }

    #[test]
    fn fixed_one_shot_waits_for_warmup_then_allows_single_write() {
        assert!(!fixed_one_shot_ready(true, false, 119, 120));
        assert!(fixed_one_shot_ready(true, false, 120, 120));
        assert!(!fixed_one_shot_ready(true, true, 200, 120));
        assert!(!fixed_one_shot_ready(false, false, 200, 120));
    }
}