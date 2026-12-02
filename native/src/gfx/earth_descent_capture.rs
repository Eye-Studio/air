//! Opt-in Windows Earth BMNG descent presentation readback.
//! Requires `AIR_NATIVE_BMNG_DESCENT_QA=1` and `AIR_NATIVE_BMNG_DESCENT_CAPTURE=1`.
//! Default: before/after PNG pairs on indexed level publication (z3–z7).
//! Fixed oblique one-shot (`AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON=1` with oblique QA) copies the
//! swapchain each present but writes one PNG after a bounded warmup, independent of publication.
//! Optional pro ROI on that shot: limb (`AIR_NATIVE_BMNG_DESCENT_FIXED_LIMB_ROI=1`) or coast
//! alternate (`AIR_NATIVE_BMNG_DESCENT_FIXED_COAST_ROI=1`); same buffers, encode hook, and report path.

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
/// Live PNG space (800km fixed-horizon witness); mapped to render resolution per shot.
const LIMB_ROI_PNG_X0: u32 = 470;
const LIMB_ROI_PNG_X1: u32 = 580;
const LIMB_ROI_PNG_Y0: u32 = 390;
const LIMB_ROI_PNG_Y1: u32 = 411;
const LIMB_ROI_PAD: u32 = 2;
const LIMB_PEAKS_PNG: [(u32, u32); 4] = [(502, 403), (517, 401), (534, 399), (552, 397)];
/// Observed coastline on 1280×800 fixed-horizon witness PNGs (QA alternate preset).
const COAST_ROI_PNG_X0: u32 = 900;
const COAST_ROI_PNG_X1: u32 = 935;
const COAST_ROI_PNG_Y0: u32 = 456;
const COAST_ROI_PNG_Y1: u32 = 474;
const COAST_ROI_PAD: u32 = 2;
const COAST_INTERIOR_SAMPLE_STEP_X: u32 = 6;
const COAST_INTERIOR_SAMPLE_STEP_Y: u32 = 4;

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

fn fixed_warmup_ray_frame_limit() -> u64 {
    std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_WARMUP_PRESENTS")
        .ok()
        .and_then(|raw| raw.parse::<u64>().ok())
        .filter(|&n| n > 0)
        .or_else(|| {
            std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_WARMUP_RAY_FRAMES")
                .ok()
                .and_then(|raw| raw.parse::<u64>().ok())
                .filter(|&n| n > 0)
        })
        .unwrap_or(DEFAULT_FIXED_WARMUP_PRESENTS)
}

pub fn fixed_limb_roi_qa_requested() -> bool {
    fixed_horizon_shot_requested()
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_LIMB_ROI").as_deref() == Ok("1")
}

pub fn fixed_coast_roi_qa_requested() -> bool {
    fixed_horizon_shot_requested()
        && std::env::var("AIR_NATIVE_BMNG_DESCENT_FIXED_COAST_ROI").as_deref() == Ok("1")
}

fn fixed_pro_roi_qa_requested() -> bool {
    fixed_limb_roi_qa_requested() || fixed_coast_roi_qa_requested()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FixedProRoiPreset {
    Limb,
    Coast,
}

fn active_fixed_pro_roi_preset() -> Option<FixedProRoiPreset> {
    if fixed_coast_roi_qa_requested() {
        Some(FixedProRoiPreset::Coast)
    } else if fixed_limb_roi_qa_requested() {
        Some(FixedProRoiPreset::Limb)
    } else {
        None
    }
}

fn indexed_bmng_env_enabled() -> bool {
    std::env::var("AIR_NATIVE_INDEXED_BMNG_IMAGERY").as_deref() == Ok("1")
}

pub(super) fn fixed_one_shot_ready(
    fixed_mode: bool,
    shot_written: bool,
    ray_ready_drawn_frames: u64,
    warmup_ray_frames: u64,
) -> bool {
    fixed_mode && !shot_written && ray_ready_drawn_frames >= warmup_ray_frames
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct LimbRoiRenderRect {
    pub origin_x: u32,
    pub origin_y: u32,
    pub width: u32,
    pub height: u32,
    pub png_width: u32,
    pub png_height: u32,
    pub render_width: u32,
    pub render_height: u32,
    pub preset: FixedProRoiPreset,
}

fn map_png_span_to_render(
    lo: u32,
    hi: u32,
    pad: u32,
    png_extent: u32,
    render_extent: u32,
) -> (u32, u32) {
    let png_lo = lo.saturating_sub(pad);
    let png_hi = hi.saturating_add(pad);
    let scale = render_extent as f64 / png_extent.max(1) as f64;
    let render_lo = (png_lo as f64 * scale).floor() as u32;
    let render_hi = ((png_hi as f64 + 1.0) * scale).ceil() as u32;
    let origin = render_lo.min(render_extent.saturating_sub(1));
    let end = render_hi.min(render_extent);
    (origin, end.saturating_sub(origin).max(1))
}

fn roi_png_span(preset: FixedProRoiPreset) -> (u32, u32, u32, u32, u32) {
    match preset {
        FixedProRoiPreset::Limb => (
            LIMB_ROI_PNG_X0,
            LIMB_ROI_PNG_X1,
            LIMB_ROI_PNG_Y0,
            LIMB_ROI_PNG_Y1,
            LIMB_ROI_PAD,
        ),
        FixedProRoiPreset::Coast => (
            COAST_ROI_PNG_X0,
            COAST_ROI_PNG_X1,
            COAST_ROI_PNG_Y0,
            COAST_ROI_PNG_Y1,
            COAST_ROI_PAD,
        ),
    }
}

pub(crate) fn limb_roi_render_rect(
    png_width: u32,
    png_height: u32,
    render_width: u32,
    render_height: u32,
) -> LimbRoiRenderRect {
    pro_roi_render_rect(
        FixedProRoiPreset::Limb,
        png_width,
        png_height,
        render_width,
        render_height,
    )
}

pub(crate) fn pro_roi_render_rect(
    preset: FixedProRoiPreset,
    png_width: u32,
    png_height: u32,
    render_width: u32,
    render_height: u32,
) -> LimbRoiRenderRect {
    let (x0, x1, y0, y1, pad) = roi_png_span(preset);
    let (origin_x, width) = map_png_span_to_render(x0, x1, pad, png_width, render_width);
    let (origin_y, height) = map_png_span_to_render(y0, y1, pad, png_height, render_height);
    LimbRoiRenderRect {
        origin_x,
        origin_y,
        width,
        height,
        png_width,
        png_height,
        render_width,
        render_height,
        preset,
    }
}

fn coast_interior_png_samples(x0: u32, x1: u32, y0: u32, y1: u32) -> Vec<(u32, u32)> {
    let inner_x0 = x0.saturating_add(1);
    let inner_x1 = x1.saturating_sub(1);
    let inner_y0 = y0.saturating_add(1);
    let inner_y1 = y1.saturating_sub(1);
    if inner_x0 > inner_x1 || inner_y0 > inner_y1 {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut y = inner_y0;
    while y <= inner_y1 {
        let mut x = inner_x0;
        while x <= inner_x1 {
            out.push((x, y));
            x = x.saturating_add(COAST_INTERIOR_SAMPLE_STEP_X);
        }
        y = y.saturating_add(COAST_INTERIOR_SAMPLE_STEP_Y);
    }
    out
}

fn pro_roi_png_samples(preset: FixedProRoiPreset) -> Vec<(u32, u32)> {
    match preset {
        FixedProRoiPreset::Limb => LIMB_PEAKS_PNG.to_vec(),
        FixedProRoiPreset::Coast => coast_interior_png_samples(
            COAST_ROI_PNG_X0,
            COAST_ROI_PNG_X1,
            COAST_ROI_PNG_Y0,
            COAST_ROI_PNG_Y1,
        ),
    }
}

fn pro_roi_manifest_basename(preset: FixedProRoiPreset) -> &'static str {
    match preset {
        FixedProRoiPreset::Limb => "fixed_horizon_limb_roi.jsonl",
        FixedProRoiPreset::Coast => "fixed_horizon_coast_roi.jsonl",
    }
}

fn pro_roi_preset_label(preset: FixedProRoiPreset) -> &'static str {
    match preset {
        FixedProRoiPreset::Limb => "limb",
        FixedProRoiPreset::Coast => "coast",
    }
}

fn png_peak_to_render(png_xy: (u32, u32), rect: &LimbRoiRenderRect) -> (u32, u32) {
    let scale_x = rect.render_width as f64 / rect.png_width.max(1) as f64;
    let scale_y = rect.render_height as f64 / rect.png_height.max(1) as f64;
    let x = (png_xy.0 as f64 * scale_x).round() as u32;
    let y = (png_xy.1 as f64 * scale_y).round() as u32;
    (x, y)
}

struct LimbRoiBuffers {
    hit0: wgpu::Buffer,
    hit0_bytes_per_row: u32,
    atmos_in: wgpu::Buffer,
    atmos_in_bytes_per_row: u32,
    atmos_out: wgpu::Buffer,
    atmos_out_bytes_per_row: u32,
    buffer_bytes: u64,
    rect: LimbRoiRenderRect,
}

pub(crate) struct LimbRoiEncodeCtx {
    rect: LimbRoiRenderRect,
    buffers: std::sync::Arc<LimbRoiBuffers>,
}

thread_local! {
    static LIMB_ROI_ENCODE: std::cell::RefCell<Option<LimbRoiEncodeCtx>> =
        const { std::cell::RefCell::new(None) };
}

pub(crate) fn stage_limb_roi_encode(ctx: LimbRoiEncodeCtx) {
    LIMB_ROI_ENCODE.with(|cell| {
        *cell.borrow_mut() = Some(ctx);
    });
}

fn copy_src_admitted(texture: &wgpu::Texture) -> bool {
    texture
        .usage()
        .contains(wgpu::TextureUsages::COPY_SRC)
}

fn encode_roi_copy(
    encoder: &mut wgpu::CommandEncoder,
    texture: &wgpu::Texture,
    buffer: &wgpu::Buffer,
    bytes_per_row: u32,
    rect: &LimbRoiRenderRect,
    label: &str,
) -> Result<(), String> {
    if !copy_src_admitted(texture) {
        return Err(format!("{label} lacks COPY_SRC"));
    }
    if texture.format() == wgpu::TextureFormat::Rgba32Float
        && texture.width() >= rect.origin_x + rect.width
        && texture.height() >= rect.origin_y + rect.height
    {
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d {
                    x: rect.origin_x,
                    y: rect.origin_y,
                    z: 0,
                },
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(bytes_per_row),
                    rows_per_image: Some(rect.height),
                },
            },
            wgpu::Extent3d {
                width: rect.width,
                height: rect.height,
                depth_or_array_layers: 1,
            },
        );
        return Ok(());
    }
    if texture.format() == wgpu::TextureFormat::Rgba16Float
        && texture.width() >= rect.origin_x + rect.width
        && texture.height() >= rect.origin_y + rect.height
    {
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d {
                    x: rect.origin_x,
                    y: rect.origin_y,
                    z: 0,
                },
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(bytes_per_row),
                    rows_per_image: Some(rect.height),
                },
            },
            wgpu::Extent3d {
                width: rect.width,
                height: rect.height,
                depth_or_array_layers: 1,
            },
        );
        return Ok(());
    }
    Err(format!(
        "{label}: unsupported format {:?} or ROI exceeds texture",
        texture.format()
    ))
}

pub(crate) fn encode_fixed_limb_roi_pro_copies(
    encoder: &mut wgpu::CommandEncoder,
    hit0: &wgpu::Texture,
    atmos_in: &wgpu::Texture,
    atmos_out: &wgpu::Texture,
) -> Result<(), String> {
    LIMB_ROI_ENCODE.with(|cell| {
        let Some(ctx) = cell.borrow_mut().take() else {
            return Ok(());
        };
        let b = &ctx.buffers;
        encode_roi_copy(
            encoder,
            hit0,
            &b.hit0,
            b.hit0_bytes_per_row,
            &ctx.rect,
            "gbufHit0",
        )?;
        encode_roi_copy(
            encoder,
            atmos_in,
            &b.atmos_in,
            b.atmos_in_bytes_per_row,
            &ctx.rect,
            "atmosphere-input",
        )?;
        encode_roi_copy(
            encoder,
            atmos_out,
            &b.atmos_out,
            b.atmos_out_bytes_per_row,
            &ctx.rect,
            "atmosphere-output",
        )?;
        Ok(())
    })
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
    fixed_warmup_ray_frames: u64,
    fixed_altitude_m: f64,
    fixed_shot_written: bool,
    last_publication_witness: Option<BmngLevelPublicationWitness>,
    ray_ready_drawn_frames: u64,
    shot_armed_this_present: bool,
    fixed_shot_latched: bool,
    shot_retry_armed: bool,
    limb_roi: Option<std::sync::Arc<LimbRoiBuffers>>,
    pending_limb_roi_after_shot: bool,
    shot_pending_serial: Option<u64>,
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
        let fixed_warmup_ray_frames = fixed_warmup_ray_frame_limit();
        let fixed_altitude_m = resolved_fixed_altitude_m();
        if fixed_shot_mode {
            log::info!(
                "Earth BMNG fixed-horizon oblique capture: dir={} altitude_m={fixed_altitude_m:.3} warmup_ray_frames={fixed_warmup_ray_frames} limb_roi={} trace_arm={} readback_ring={READBACK_RING_LEN}",
                output_dir.display(),
                active_fixed_pro_roi_preset()
                    .map(pro_roi_preset_label)
                    .unwrap_or("off"),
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
            fixed_warmup_ray_frames,
            fixed_altitude_m,
            fixed_shot_written: false,
            last_publication_witness: None,
            ray_ready_drawn_frames: 0,
            shot_armed_this_present: false,
            fixed_shot_latched: false,
            shot_retry_armed: false,
            limb_roi: None,
            pending_limb_roi_after_shot: false,
            shot_pending_serial: None,
        })
    }

    pub fn output_dir(&self) -> &Path {
        &self.output_dir
    }

    /// Poll completed maps every present frame; blocks only when the active copy slot is still mapped.
    pub fn begin_present_frame(&mut self, device: &wgpu::Device) -> u64 {
        self.drain_all_slots(device, false);
        self.shot_armed_this_present = false;
        self.present_serial = self.present_serial.saturating_add(1);
        self.present_serial
    }

    fn swapchain_readback_in_flight(&self) -> bool {
        self.shot_pending_serial.is_some()
            || self
                .readback_slots
                .iter()
                .any(|slot| slot.map_pending.is_some())
    }

    /// Count only Planet game-scene draws after rays are ready (not loading/menu presents).
    pub fn note_ray_ready_drawn_frame(&mut self, drawn: bool) {
        if !self.fixed_shot_mode || self.fixed_shot_written || !drawn {
            return;
        }
        if self.swapchain_readback_in_flight() {
            return;
        }
        self.ray_ready_drawn_frames = self.ray_ready_drawn_frames.saturating_add(1);
        if !fixed_one_shot_ready(
            true,
            self.fixed_shot_written,
            self.ray_ready_drawn_frames,
            self.fixed_warmup_ray_frames,
        ) {
            return;
        }
        if self.shot_retry_armed {
            self.shot_armed_this_present = true;
            self.shot_retry_armed = false;
            log::info!(
                "Earth BMNG fixed-horizon capture: shot retry armed ray_ready_frames={} present_serial={}",
                self.ray_ready_drawn_frames,
                self.present_serial
            );
            return;
        }
        if self.fixed_shot_latched {
            return;
        }
        self.fixed_shot_latched = true;
        self.shot_armed_this_present = true;
        log::info!(
            "Earth BMNG fixed-horizon capture: first shot armed ray_ready_frames={} present_serial={}",
            self.ray_ready_drawn_frames,
            self.present_serial
        );
    }

    pub fn shot_armed_this_present(&self) -> bool {
        self.shot_armed_this_present
    }

    pub fn should_stage_limb_roi_pro_copy(
        &self,
        descent_capture_serial: Option<u64>,
        png_width: u32,
        png_height: u32,
        render_width: u32,
        render_height: u32,
    ) -> bool {
        descent_capture_serial.is_some()
            && self.shot_armed_this_present
            && self.shot_pending_serial.is_none()
            && fixed_pro_roi_qa_requested()
            && png_width > 0
            && png_height > 0
            && render_width > 0
            && render_height > 0
    }

    fn ensure_limb_roi_buffers(
        &mut self,
        device: &wgpu::Device,
        rect: LimbRoiRenderRect,
    ) -> std::sync::Arc<LimbRoiBuffers> {
        let row32 = aligned_copy_bytes_per_row(rect.width, wgpu::TextureFormat::Rgba32Float);
        let row16 = aligned_copy_bytes_per_row(rect.width, wgpu::TextureFormat::Rgba16Float);
        let make = |index: usize, row: u32| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(&format!("earth-bmng-limb-roi-readback-{index}")),
                size: (row as u64) * (rect.height as u64),
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            })
        };
        if let Some(existing) = self.limb_roi.as_ref() {
            if existing.rect.width == rect.width
                && existing.rect.height == rect.height
                && existing.rect.render_width == rect.render_width
                && existing.rect.preset == rect.preset
            {
                return existing.clone();
            }
        }
        let buffers = LimbRoiBuffers {
            hit0: make(0, row32),
            hit0_bytes_per_row: row32,
            atmos_in: make(1, row16),
            atmos_in_bytes_per_row: row16,
            atmos_out: make(2, row16),
            atmos_out_bytes_per_row: row16,
            buffer_bytes: (row32 as u64) * (rect.height as u64),
            rect,
        };
        let arc = std::sync::Arc::new(buffers);
        self.limb_roi = Some(arc.clone());
        arc
    }

    pub fn stage_limb_roi_pro_copy(
        &mut self,
        device: &wgpu::Device,
        descent_capture_serial: Option<u64>,
        png_width: u32,
        png_height: u32,
        render_width: u32,
        render_height: u32,
    ) -> bool {
        if !self.should_stage_limb_roi_pro_copy(
            descent_capture_serial,
            png_width,
            png_height,
            render_width,
            render_height,
        ) {
            return false;
        }
        let Some(preset) = active_fixed_pro_roi_preset() else {
            return false;
        };
        let rect = pro_roi_render_rect(preset, png_width, png_height, render_width, render_height);
        let buffers = self.ensure_limb_roi_buffers(device, rect);
        stage_limb_roi_encode(LimbRoiEncodeCtx { rect, buffers });
        self.pending_limb_roi_after_shot = true;
        true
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
        if self.fixed_shot_mode && !self.shot_armed_this_present {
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
        if copied && self.shot_armed_this_present {
            if self.shot_pending_serial.is_none() {
                self.shot_pending_serial = Some(present_serial);
                log::info!(
                    "Earth BMNG fixed-horizon capture: first shot submitted present_serial={present_serial}"
                );
            } else {
                log::warn!(
                    "Earth BMNG fixed-horizon capture: duplicate submit ignored; pending_serial={:?}",
                    self.shot_pending_serial
                );
                return;
            }
        }
        if self.fixed_shot_mode && self.shot_armed_this_present && !copied {
            self.shot_retry_armed = true;
            return;
        }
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
                    self.ingest_mapped_frame(device, frame);
                    return;
                }
                Ok(Err(error)) => {
                    log::warn!("Earth BMNG descent capture: map failed: {error:?}");
                    if self.fixed_shot_mode
                        && self.shot_pending_serial == Some(in_flight.present_serial)
                    {
                        self.shot_pending_serial = None;
                        self.shot_retry_armed = true;
                    }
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
                    if self.fixed_shot_mode
                        && self.shot_pending_serial == Some(in_flight.present_serial)
                    {
                        self.shot_pending_serial = None;
                        self.shot_retry_armed = true;
                    }
                    return;
                }
            }
        }
    }

    fn ingest_mapped_frame(&mut self, device: &wgpu::Device, frame: MappedFrame) {
        if self.fixed_shot_mode {
            if self.shot_pending_serial == Some(frame.present_serial) {
                self.write_fixed_horizon_shot(device, frame);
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

    fn write_fixed_horizon_shot(&mut self, device: &wgpu::Device, frame: MappedFrame) {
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
            "{{\"mode\":\"fixed_horizon_oblique\",\"present_serial\":{},\"ray_ready_drawn_frames\":{},\"wall_ms\":{},\"altitude_m\":{:.6},\"bmng_indexed_env\":{},\"bmng_publication_zoom\":{},\"bmng_publication_window\":\"{}\",\"warmup_ray_frames\":{},\"trace_arm\":\"{}\",\"png\":\"{}\",\"swapchain_format\":\"{:?}\",\"queue_order\":\"render+ui_then_copy_same_submit\"}}\n",
            frame.present_serial,
            self.ray_ready_drawn_frames,
            frame.wall_ms,
            self.fixed_altitude_m,
            bmng_env,
            publication_zoom
                .map(|z| z.to_string())
                .unwrap_or_else(|| "null".into()),
            publication_window,
            self.fixed_warmup_ray_frames,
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
        if self.pending_limb_roi_after_shot {
            if let Err(error) = self.write_limb_roi_report(device, frame.present_serial) {
                log::warn!("Earth BMNG fixed-horizon limb ROI: {error}");
            }
            self.pending_limb_roi_after_shot = false;
        }
        self.shot_pending_serial = None;
        self.fixed_shot_written = true;
        self.finished = true;
        log::info!(
            "Earth BMNG fixed-horizon capture: wrote one-shot png serial={} ray_ready_frames={} altitude_m={:.3} bmng_indexed_env={bmng_env} publication_zoom={publication_zoom:?}; capture stopped",
            frame.present_serial,
            self.ray_ready_drawn_frames,
            self.fixed_altitude_m
        );
    }

    fn write_limb_roi_report(&mut self, device: &wgpu::Device, present_serial: u64) -> Result<(), String> {
        let Some(buffers) = self.limb_roi.clone() else {
            return Err("limb ROI buffers missing".into());
        };
        let rect = buffers.rect;
        let hit_bytes = blocking_map_buffer(device, &buffers.hit0)?;
        let in_bytes = blocking_map_buffer(device, &buffers.atmos_in)?;
        let out_bytes = blocking_map_buffer(device, &buffers.atmos_out)?;
        let preset = rect.preset;
        let sample_pngs = pro_roi_png_samples(preset);
        let mut peaks_json = String::new();
        for (i, peak) in sample_pngs.iter().enumerate() {
            let (rx, ry) = png_peak_to_render(*peak, &rect);
            let lx = rx.saturating_sub(rect.origin_x);
            let ly = ry.saturating_sub(rect.origin_y);
            if lx >= rect.width || ly >= rect.height {
                continue;
            }
            let h = sample_roi_rgba32f(&hit_bytes, buffers.hit0_bytes_per_row, lx, ly);
            let depth_sign = if h[3] > 0.0 {
                1
            } else if h[3] < 0.0 {
                -1
            } else {
                0
            };
            let ai = sample_roi_rgba16f(&in_bytes, buffers.atmos_in_bytes_per_row, lx, ly);
            let ao = sample_roi_rgba16f(&out_bytes, buffers.atmos_out_bytes_per_row, lx, ly);
            let lum = |c: [f32; 4]| 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            if i > 0 {
                peaks_json.push(',');
            }
            match preset {
                FixedProRoiPreset::Limb => peaks_json.push_str(&format!(
                    "{{\"png\":[{},{}],\"render\":[{},{}],\"hit0_w_sign\":{depth_sign},\"hit0_w\":{:.6e},\"atmos_in_rgb\":[{:.6e},{:.6e},{:.6e}],\"atmos_out_rgb\":[{:.6e},{:.6e},{:.6e}],\"luma_in\":{:.6e},\"luma_out\":{:.6e}}}",
                    peak.0,
                    peak.1,
                    rx,
                    ry,
                    h[3],
                    ai[0],
                    ai[1],
                    ai[2],
                    ao[0],
                    ao[1],
                    ao[2],
                    lum(ai),
                    lum(ao),
                )),
                FixedProRoiPreset::Coast => peaks_json.push_str(&format!(
                    "{{\"png\":[{},{}],\"render\":[{},{}],\"hit0_w_sign\":{depth_sign},\"hit0_w\":{:.6e},\"depth_z\":{:.6e},\"atmos_in_rgb\":[{:.6e},{:.6e},{:.6e}],\"atmos_in_a\":{:.6e},\"atmos_out_rgb\":[{:.6e},{:.6e},{:.6e}],\"atmos_out_a\":{:.6e},\"luma_in\":{:.6e},\"luma_out\":{:.6e}}}",
                    peak.0,
                    peak.1,
                    rx,
                    ry,
                    h[3],
                    h[2],
                    ai[0],
                    ai[1],
                    ai[2],
                    ai[3],
                    ao[0],
                    ao[1],
                    ao[2],
                    ao[3],
                    lum(ai),
                    lum(ao),
                )),
            }
        }
        let manifest = self.output_dir.join(pro_roi_manifest_basename(preset));
        let line = match preset {
            FixedProRoiPreset::Limb => format!(
                "{{\"present_serial\":{present_serial},\"ray_ready_drawn_frames\":{},\"png_size\":[{},{}],\"render_size\":[{},{}],\"roi_render_origin\":[{},{}],\"roi_render_size\":[{},{}],\"formats\":{{\"hit0\":\"Rgba32Float\",\"atmos\":\"Rgba16Float\"}},\"samples\":[{peaks_json}],\"queue_order\":\"pro_atmosphere_then_copy_same_submit\"}}\n",
                self.ray_ready_drawn_frames,
                rect.png_width,
                rect.png_height,
                rect.render_width,
                rect.render_height,
                rect.origin_x,
                rect.origin_y,
                rect.width,
                rect.height,
            ),
            FixedProRoiPreset::Coast => format!(
                "{{\"preset\":\"coast\",\"present_serial\":{present_serial},\"ray_ready_drawn_frames\":{},\"png_size\":[{},{}],\"render_size\":[{},{}],\"roi_render_origin\":[{},{}],\"roi_render_size\":[{},{}],\"png_roi\":[{}, {}, {}, {}],\"formats\":{{\"hit0\":\"Rgba32Float\",\"atmos\":\"Rgba16Float\"}},\"samples\":[{peaks_json}],\"queue_order\":\"pro_atmosphere_then_copy_same_submit\"}}\n",
                self.ray_ready_drawn_frames,
                rect.png_width,
                rect.png_height,
                rect.render_width,
                rect.render_height,
                rect.origin_x,
                rect.origin_y,
                rect.width,
                rect.height,
                COAST_ROI_PNG_X0,
                COAST_ROI_PNG_X1,
                COAST_ROI_PNG_Y0,
                COAST_ROI_PNG_Y1,
            ),
        };
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&manifest)
            .and_then(|mut file| std::io::Write::write_all(&mut file, line.as_bytes()))
            .map_err(|error| error.to_string())?;
        Ok(())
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

fn half_bits_to_f32(word: u16) -> f32 {
    let sign = if word & 0x8000 == 0 { 1.0 } else { -1.0 };
    let exponent = (word >> 10) & 31;
    let fraction = word & 1023;
    match exponent {
        0 => sign * f32::from(fraction) * 2.0_f32.powi(-24),
        31 => {
            if fraction == 0 {
                sign * f32::INFINITY
            } else {
                f32::NAN
            }
        }
        _ => {
            sign * (1.0 + f32::from(fraction) / 1024.0)
                * 2.0_f32.powi(i32::from(exponent) - 15)
        }
    }
}

fn sample_roi_rgba32f(mapped: &[u8], bytes_per_row: u32, x: u32, y: u32) -> [f32; 4] {
    let off = (y * bytes_per_row + x * 16) as usize;
    std::array::from_fn(|c| {
        let start = off + c * 4;
        f32::from_le_bytes(mapped[start..start + 4].try_into().unwrap())
    })
}

fn sample_roi_rgba16f(mapped: &[u8], bytes_per_row: u32, x: u32, y: u32) -> [f32; 4] {
    let off = (y * bytes_per_row + x * 8) as usize;
    std::array::from_fn(|c| {
        let start = off + c * 2;
        half_bits_to_f32(u16::from_le_bytes(mapped[start..start + 2].try_into().unwrap()))
    })
}

fn blocking_map_buffer(device: &wgpu::Device, buffer: &wgpu::Buffer) -> Result<Vec<u8>, String> {
    let (tx, rx) = mpsc::channel();
    buffer.slice(..).map_async(wgpu::MapMode::Read, move |result| {
        let _ = tx.send(result);
    });
    loop {
        device.poll(wgpu::Maintain::Wait);
        match rx.try_recv() {
            Ok(Ok(())) => {
                let mapped = buffer.slice(..).get_mapped_range();
                let bytes = mapped.to_vec();
                drop(mapped);
                buffer.unmap();
                return Ok(bytes);
            }
            Ok(Err(error)) => return Err(format!("buffer map failed: {error:?}")),
            Err(mpsc::TryRecvError::Empty) => continue,
            Err(mpsc::TryRecvError::Disconnected) => {
                return Err("buffer map callback disconnected".into());
            }
        }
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

    #[test]
    fn limb_roi_maps_png_region_with_padding_to_render() {
        let rect = limb_roi_render_rect(800, 450, 640, 400);
        assert_eq!(rect.preset, FixedProRoiPreset::Limb);
        assert!(rect.width >= 90 && rect.height >= 18);
        let (x, y) = png_peak_to_render(LIMB_PEAKS_PNG[0], &rect);
        let scale_x = 640.0 / 800.0;
        let scale_y = 400.0 / 450.0;
        assert!((x as f64 - 502.0 * scale_x).abs() < 1.5);
        assert!((y as f64 - 403.0 * scale_y).abs() < 1.5);
    }

    #[test]
    fn coast_roi_maps_1280x800_png_span_with_interior_samples() {
        let rect = pro_roi_render_rect(FixedProRoiPreset::Coast, 1280, 800, 1280, 800);
        assert_eq!(rect.preset, FixedProRoiPreset::Coast);
        assert!(rect.width >= 36 && rect.height >= 19);
        let samples = coast_interior_png_samples(
            COAST_ROI_PNG_X0,
            COAST_ROI_PNG_X1,
            COAST_ROI_PNG_Y0,
            COAST_ROI_PNG_Y1,
        );
        assert!(!samples.is_empty());
        assert!(samples.iter().all(|(x, y)| {
            *x > COAST_ROI_PNG_X0
                && *x < COAST_ROI_PNG_X1
                && *y > COAST_ROI_PNG_Y0
                && *y < COAST_ROI_PNG_Y1
        }));
        let (rx, ry) = png_peak_to_render(samples[0], &rect);
        assert!(rx >= rect.origin_x && ry >= rect.origin_y);
        assert!(rx < rect.origin_x + rect.width && ry < rect.origin_y + rect.height);
    }

    #[test]
    fn coast_interior_samples_cover_adjacent_pixels_on_witness_res() {
        let samples = pro_roi_png_samples(FixedProRoiPreset::Coast);
        assert!(samples.len() >= 8);
        assert!(samples.contains(&(901, 457)));
    }

    #[test]
    fn pro_roi_preset_manifest_names_distinct() {
        assert_ne!(
            pro_roi_manifest_basename(FixedProRoiPreset::Limb),
            pro_roi_manifest_basename(FixedProRoiPreset::Coast)
        );
    }

    #[derive(Default)]
    struct FixedShotPinHarness {
        ray_frames: u64,
        latched: bool,
        pending: Option<u64>,
        armed: bool,
        retry: bool,
        in_flight_map: bool,
    }

    impl FixedShotPinHarness {
        fn begin_frame(&mut self) {
            self.armed = false;
        }

        fn note_planet_draw(&mut self, warmup: u64) {
            if self.pending.is_some() || self.in_flight_map {
                return;
            }
            self.ray_frames = self.ray_frames.saturating_add(1);
            if !fixed_one_shot_ready(true, false, self.ray_frames, warmup) {
                return;
            }
            if self.retry {
                self.armed = true;
                self.retry = false;
                return;
            }
            if self.latched {
                return;
            }
            self.latched = true;
            self.armed = true;
        }

        fn submit_copy(&mut self, serial: u64) {
            if self.armed && self.pending.is_none() {
                self.pending = Some(serial);
                self.in_flight_map = true;
            }
        }
    }

    #[test]
    fn fixed_shot_pins_serial_across_two_frame_map_latency() {
        let warmup = 2u64;
        let mut h = FixedShotPinHarness::default();
        h.begin_frame();
        h.note_planet_draw(warmup);
        h.begin_frame();
        h.note_planet_draw(warmup);
        assert!(h.armed);
        h.submit_copy(10);
        assert_eq!(h.pending, Some(10));
        h.begin_frame();
        h.note_planet_draw(warmup);
        assert!(!h.armed, "must not re-arm while map pending");
        assert_eq!(h.pending, Some(10));
    }
}