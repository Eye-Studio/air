//! Opt-in, nonblocking native frame diagnostics. No resources in ordinary runs.
use std::{
    cell::RefCell,
    sync::mpsc::{self, Receiver},
};

const QUERIES: u32 = 12;
const CAPACITY: u32 = 512;
const BYTES: u64 = CAPACITY as u64 * 8;
const WINDOW: usize = 120;
const FEATURES: wgpu::Features =
    wgpu::Features::TIMESTAMP_QUERY.union(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS);

struct Slot {
    readback: wgpu::Buffer,
    pending: Option<Receiver<Result<(), wgpu::BufferAsyncError>>>,
    label: String,
    details: Vec<(u32, usize)>,
}

struct GpuProfiling {
    query: wgpu::QuerySet,
    resolve: wgpu::Buffer,
    slots: Vec<Slot>,
    period: f64,
    gpu_label: String,
    gpu_samples: Vec<[f64; 11]>,
    detail_enabled: bool,
    details: RefCell<Vec<(u32, usize)>>,
    detail_samples: Vec<[f64; 6]>,
}

const PREPARE_CPU: usize = 6;
const CHARACTER_CPU: usize = 4;

pub struct FrameProfile {
    gpu: Option<GpuProfiling>,
    cpu_label: String,
    cpu_samples: Vec<[f64; 6]>,
    prepare_label: String,
    prepare_samples: Vec<[f64; PREPARE_CPU]>,
    character_label: String,
    character_samples: Vec<[f64; CHARACTER_CPU]>,
    previous_present: Option<std::time::Instant>,
    present_intervals_ms: Vec<f64>,
}

/// Android compile-time frame profile: subdivide `prepare_gameplay_frame` without extra host timers.
pub fn android_prepare_breakdown_active() -> bool {
    cfg!(all(target_os = "android", feature = "android-frame-profile")) && requested()
}

pub fn android_character_breakdown_active() -> bool {
    android_prepare_breakdown_active()
}

/// Per-tile Glass stage opt-in: desktop `AIR_FRAME_PROFILE_GLASS=1` only; Android
/// debug `android-frame-profile` (NativeActivity does not inherit adb shell env).
pub fn glass_stage_timestamps_env_active() -> bool {
    if cfg!(target_os = "android") {
        cfg!(feature = "android-frame-profile")
    } else {
        std::env::var("AIR_FRAME_PROFILE_GLASS").as_deref() == Ok("1")
    }
}

/// Base frame profile plus glass env; does not imply inside-pass adapter support.
pub fn glass_stage_timestamps_requested() -> bool {
    requested() && glass_stage_timestamps_env_active()
}

/// Android debug APK (`android-frame-profile`); desktop uses env gate via `requested` + glass env.
pub fn android_glass_stage_timestamps_active() -> bool {
    android_prepare_breakdown_active() && glass_stage_timestamps_env_active()
}

pub fn inside_pass_timestamps_admitted(device_features: wgpu::Features) -> bool {
    device_features.contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES)
}

macro_rules! breakdown_clock {
    ($name:ident, $slots:expr) => {
        pub(super) struct $name {
            last: std::time::Instant,
            out: [f64; $slots],
            index: usize,
        }

        impl $name {
            pub fn start() -> Self {
                let t0 = std::time::Instant::now();
                Self {
                    last: t0,
                    out: [0.; $slots],
                    index: 0,
                }
            }

            pub fn mark(&mut self) {
                if self.index >= $slots {
                    return;
                }
                let now = std::time::Instant::now();
                self.out[self.index] = (now - self.last).as_secs_f64() * 1000.;
                self.index += 1;
                self.last = now;
            }

            pub fn finish(mut self) -> [f64; $slots] {
                if self.index < $slots {
                    self.mark();
                }
                self.out
            }
        }
    };
}

breakdown_clock!(PrepareBreakdownClock, PREPARE_CPU);
breakdown_clock!(CharacterPrepareBreakdownClock, CHARACTER_CPU);

#[cfg(test)]
mod breakdown_clock_tests {
    use super::{CharacterPrepareBreakdownClock, PrepareBreakdownClock, CHARACTER_CPU, PREPARE_CPU};

    #[test]
    fn prepare_breakdown_clock_records_six_segments() {
        let mut clock = PrepareBreakdownClock::start();
        for _ in 0..PREPARE_CPU.saturating_sub(1) {
            clock.mark();
        }
        let out = clock.finish();
        assert_eq!(out.len(), PREPARE_CPU);
        assert!(out.iter().all(|v| v.is_finite() && *v >= 0.));
    }

    #[test]
    fn character_breakdown_clock_records_four_segments() {
        let mut clock = CharacterPrepareBreakdownClock::start();
        for _ in 0..CHARACTER_CPU.saturating_sub(1) {
            clock.mark();
        }
        let out = clock.finish();
        assert_eq!(out.len(), CHARACTER_CPU);
        assert!(out.iter().all(|v| v.is_finite() && *v >= 0.));
    }
}

/// Desktop activation gate (`AIR_FRAME_PROFILE=1` only).
pub fn desktop_env_active(value: std::result::Result<String, std::env::VarError>) -> bool {
    value.as_deref() == Ok("1")
}

pub fn requested() -> bool {
    if cfg!(target_os = "android") {
        cfg!(feature = "android-frame-profile")
    } else {
        desktop_env_active(std::env::var("AIR_FRAME_PROFILE"))
    }
}

pub fn gpu_timestamps_admitted(device_features: wgpu::Features) -> bool {
    device_features.contains(FEATURES)
}

pub fn optional_features(supported: wgpu::Features) -> wgpu::Features {
    if requested() && gpu_timestamps_admitted(supported) {
        FEATURES
            | if glass_stage_timestamps_env_active() {
                supported & wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES
            } else {
                wgpu::Features::empty()
            }
    } else {
        wgpu::Features::empty()
    }
}

impl FrameProfile {
    pub fn gpu_timestamps_enabled(&self) -> bool {
        self.gpu.is_some()
    }

    pub fn glass_stage_detail_enabled(&self) -> bool {
        self.gpu
            .as_ref()
            .is_some_and(|gpu| gpu.detail_enabled)
    }

    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Option<Self> {
        if !requested() {
            return None;
        }
        Self::create(device, queue, false)
    }

    /// Opt-in QA owner for matched fixed-frame A/B totals. Ignores `AIR_FRAME_PROFILE`;
    /// ordinary windowed profiling still goes through `new` / `requested`.
    pub(crate) fn new_for_opt_in_qa(device: &wgpu::Device, queue: &wgpu::Queue) -> Option<Self> {
        Self::create(device, queue, true)
    }

    fn create(device: &wgpu::Device, queue: &wgpu::Queue, require_gpu: bool) -> Option<Self> {
        let gpu = if gpu_timestamps_admitted(device.features()) {
            Some(Self::create_gpu(device, queue)?)
        } else if require_gpu {
            return None;
        } else {
            None
        };
        Some(Self {
            gpu,
            cpu_label: String::new(),
            cpu_samples: Vec::new(),
            prepare_label: String::new(),
            prepare_samples: Vec::new(),
            character_label: String::new(),
            character_samples: Vec::new(),
            previous_present: None,
            present_intervals_ms: Vec::with_capacity(WINDOW),
        })
    }

    fn create_gpu(device: &wgpu::Device, queue: &wgpu::Queue) -> Option<GpuProfiling> {
        let query = device.create_query_set(&wgpu::QuerySetDescriptor {
            label: Some("frame-profile"),
            ty: wgpu::QueryType::Timestamp,
            count: CAPACITY,
        });
        let resolve = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("frame-profile-resolve"),
            size: BYTES,
            usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let slots = (0..3)
            .map(|_| Slot {
                readback: device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("frame-profile-readback"),
                    size: BYTES,
                    usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                }),
                pending: None,
                label: String::new(),
                details: Vec::new(),
            })
            .collect();
        let detail_requested = glass_stage_timestamps_env_active();
        let detail_enabled =
            detail_requested && inside_pass_timestamps_admitted(device.features());
        if detail_requested && !detail_enabled {
            log::info!(
                "frame-profile glass-stages opted-in but inside-pass timestamps unavailable; stage sums disabled"
            );
        } else if android_glass_stage_timestamps_active() && detail_enabled {
            log::info!("frame-profile glass-stages active (Android android-frame-profile)");
        }
        Some(GpuProfiling {
            query,
            resolve,
            slots,
            period: queue.get_timestamp_period() as f64,
            gpu_label: String::new(),
            gpu_samples: Vec::new(),
            detail_enabled,
            details: RefCell::new(Vec::new()),
            detail_samples: Vec::new(),
        })
    }

    /// Blocking map of one submitted slot for QA A/B stage totals. Ordinary frames keep
    /// the nonblocking `begin` / WINDOW path and never call this.
    pub(crate) fn take_submitted_intervals(
        &mut self,
        device: &wgpu::Device,
        slot: usize,
    ) -> Option<[f64; 11]> {
        let gpu = self.gpu.as_mut()?;
        device.poll(wgpu::Maintain::Wait);
        let slot = gpu.slots.get_mut(slot)?;
        let receiver = slot.pending.take()?;
        receiver
            .recv_timeout(std::time::Duration::from_secs(30))
            .ok()?
            .ok()?;
        let values: Vec<u64> = slot
            .readback
            .slice(..)
            .get_mapped_range()
            .chunks_exact(8)
            .map(|b| u64::from_ne_bytes(b.try_into().unwrap()))
            .collect();
        slot.readback.unmap();
        timestamp_intervals(&values[..QUERIES as usize], gpu.period)
    }

    pub fn begin(&mut self, device: &wgpu::Device) -> Option<usize> {
        let gpu = self.gpu.as_mut()?;
        device.poll(wgpu::Maintain::Poll);
        let mut ready = Vec::new();
        for slot in &mut gpu.slots {
            let Some(receiver) = &slot.pending else {
                continue;
            };
            match receiver.try_recv() {
                Ok(result) => {
                    if result.is_ok() {
                        let values: Vec<u64> = slot
                            .readback
                            .slice(..)
                            .get_mapped_range()
                            .chunks_exact(8)
                            .map(|b| u64::from_ne_bytes(b.try_into().unwrap()))
                            .collect();
                        if let Some(ms) =
                            timestamp_intervals(&values[..QUERIES as usize], gpu.period)
                        {
                            ready.push((
                                slot.label.clone(),
                                ms,
                                detail_intervals(&values, &slot.details, gpu.period),
                            ));
                        }
                        slot.readback.unmap();
                    } else {
                        log::warn!("frame-profile map failed: {result:?}");
                    }
                    slot.pending = None;
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    log::warn!("frame-profile callback disconnected");
                    slot.pending = None;
                }
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }
        for (label, values, details) in ready {
            if gpu.gpu_label != label {
                gpu.gpu_label = label;
                gpu.gpu_samples.clear();
                gpu.detail_samples.clear();
            }
            gpu.gpu_samples.push(values);
            if let Some(values) = details {
                gpu.detail_samples.push(values);
            }
            if gpu.gpu_samples.len() == WINDOW {
                log::info!(
                    "frame-profile GPU {} n={} trace/direct/glass/specular/glossy/indirect/atmosphere/character/output/post/ui median-ms={:?}",
                    gpu.gpu_label,
                    WINDOW,
                    medians(&gpu.gpu_samples)
                );
                gpu.gpu_samples.clear();
            }
            if gpu.detail_samples.len() == WINDOW {
                log::info!("frame-profile glass-stages {} n={} prepare/expand/lighting/sky/solar/compose summed-tile-median-ms={:?}",
                    gpu.gpu_label, WINDOW, medians(&gpu.detail_samples));
                gpu.detail_samples.clear();
            }
        }
        gpu.details.borrow_mut().clear();
        gpu.slots.iter().position(|slot| slot.pending.is_none())
    }

    pub fn glass_pair(&self, stage_id: &str) -> Option<(&wgpu::QuerySet, u32)> {
        let gpu = self.gpu.as_ref()?;
        let stage = glass_stage_slot(stage_id)?;
        if !gpu.detail_enabled {
            return None;
        }
        let mut details = gpu.details.borrow_mut();
        let start = QUERIES + details.len() as u32 * 2;
        if start + 1 >= CAPACITY {
            return None;
        }
        details.push((start, stage));
        Some((&gpu.query, start))
    }

    pub fn glass_admits(&self, tiles: usize, stages: usize) -> bool {
        let Some(gpu) = self.gpu.as_ref() else {
            return false;
        };
        gpu.detail_enabled
            && tiles
                .checked_mul(stages)
                .and_then(|n| n.checked_mul(2))
                .and_then(|n| n.checked_add(QUERIES as usize))
                .is_some_and(|n| n <= CAPACITY as usize)
            && gpu.details.borrow().is_empty()
    }

    pub fn stamp(&self, encoder: &mut wgpu::CommandEncoder, index: u32) {
        if let Some(gpu) = self.gpu.as_ref() {
            encoder.write_timestamp(&gpu.query, index);
        }
    }

    pub fn resolve(&self, encoder: &mut wgpu::CommandEncoder, slot: usize) {
        let Some(gpu) = self.gpu.as_ref() else {
            return;
        };
        let count = QUERIES + gpu.details.borrow().len() as u32 * 2;
        encoder.resolve_query_set(&gpu.query, 0..count, &gpu.resolve, 0);
        encoder.copy_buffer_to_buffer(&gpu.resolve, 0, &gpu.slots[slot].readback, 0, BYTES);
    }

    pub fn submitted(&mut self, slot: usize, label: &str) {
        let Some(gpu) = self.gpu.as_mut() else {
            return;
        };
        let slot = &mut gpu.slots[slot];
        let (tx, rx) = mpsc::channel();
        slot.label = label.to_owned();
        slot.details = gpu.details.borrow().clone();
        slot.pending = Some(rx);
        slot.readback
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                let _ = tx.send(result);
            });
    }

    pub fn idle_present(&mut self) {
        self.previous_present = None;
        self.present_intervals_ms.clear();
    }

    pub fn cpu(&mut self, label: &str, values: [f64; 6], bmng_bounds_changed: bool) {
        if self.cpu_label != label {
            self.cpu_label = label.to_owned();
            self.cpu_samples.clear();
            self.idle_present();
        }
        let now = std::time::Instant::now();
        if let Some(previous) = self.previous_present.replace(now) {
            let interval_ms = (now - previous).as_secs_f64() * 1000.0;
            self.present_intervals_ms.push(interval_ms);
            if bmng_bounds_changed {
                log::info!("frame-profile BMNG transition {label} present-interval-ms={interval_ms:.3}");
            }
        }
        if self.present_intervals_ms.len() == WINDOW {
            let samples = &mut self.present_intervals_ms;
            samples.sort_by(f64::total_cmp);
            let median = (samples[(WINDOW - 1) / 2] + samples[WINDOW / 2]) * 0.5;
            let p95 = samples[(WINDOW * 95).div_ceil(100) - 1];
            log::info!("frame-profile present-cadence {label} n={WINDOW} median-ms={median:.3} p95-ms={p95:.3}");
            samples.clear();
        }
        self.cpu_samples.push(values);
        if self.cpu_samples.len() == WINDOW {
            log::info!("frame-profile CPU {} n={} prepare/character/acquire/encode/submit/present median-ms={:?}",
                label, WINDOW, medians(&self.cpu_samples));
            self.cpu_samples.clear();
        }
    }

    pub fn prepare_cpu(&mut self, label: &str, values: [f64; PREPARE_CPU]) {
        if self.prepare_label != label {
            self.prepare_label = label.to_owned();
            self.prepare_samples.clear();
        }
        self.prepare_samples.push(values);
        if self.prepare_samples.len() == WINDOW {
            log::info!(
                "frame-profile CPU-prepare {label} n={WINDOW} settings/scene/remaining/character/world/profile median-ms={:?}",
                medians(&self.prepare_samples)
            );
            self.prepare_samples.clear();
        }
    }

    pub fn character_cpu(&mut self, label: &str, values: [f64; CHARACTER_CPU]) {
        if self.character_label != label {
            self.character_label = label.to_owned();
            self.character_samples.clear();
        }
        self.character_samples.push(values);
        if self.character_samples.len() == WINDOW {
            log::info!(
                "frame-profile CPU-character {label} n={WINDOW} pose/skin/refit/upload median-ms={:?}",
                medians(&self.character_samples)
            );
            self.character_samples.clear();
        }
    }
}

pub(super) fn glass_stage_slot(id: &str) -> Option<usize> {
    match id {
        "glassPrepare" => Some(0),
        "glassExpand" => Some(1),
        "glassLighting" => Some(2),
        "glassSkyLighting" => Some(3),
        "glassSolarLighting" => Some(4),
        "glassCompose" => Some(5),
        _ => None,
    }
}

fn detail_intervals(values: &[u64], details: &[(u32, usize)], period: f64) -> Option<[f64; 6]> {
    if details.is_empty() || !period.is_finite() || period <= 0. {
        return None;
    }
    let mut sums = [0.; 6];
    for &(start, stage) in details {
        let pair = values.get(start as usize..start as usize + 2)?;
        if stage >= 6 || pair[1] < pair[0] {
            return None;
        }
        sums[stage] += (pair[1] - pair[0]) as f64 * period / 1e6;
    }
    Some(sums)
}

fn timestamp_intervals(values: &[u64], period_ns: f64) -> Option<[f64; 11]> {
    if values.len() != QUERIES as usize
        || !period_ns.is_finite()
        || period_ns <= 0.
        || values.windows(2).any(|pair| pair[1] < pair[0])
    {
        return None;
    }
    Some(std::array::from_fn(|i| {
        (values[i + 1] - values[i]) as f64 * period_ns / 1e6
    }))
}

fn medians<const N: usize>(samples: &[[f64; N]]) -> [f64; N] {
    std::array::from_fn(|column| {
        let mut values: Vec<_> = samples.iter().map(|row| row[column]).collect();
        values.sort_by(f64::total_cmp);
        let mid = values.len() / 2;
        if values.len() % 2 == 0 {
            (values[mid - 1] + values[mid]) * 0.5
        } else {
            values[mid]
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn timestamp_delta_precedes_float_conversion() {
        let start = 1u64 << 60;
        let values: Vec<_> = (0..QUERIES).map(|i| start + i as u64 * 10).collect();
        assert_eq!(timestamp_intervals(&values, 1000.), Some([0.01; 11]));
        let mut reversed = values.clone();
        reversed[6] = start;
        assert_eq!(timestamp_intervals(&reversed, 1.), None);
        assert_eq!(timestamp_intervals(&[0, 1, 2], 1.), None);
        assert_eq!(timestamp_intervals(&values, f64::NAN), None);
        assert_eq!(timestamp_intervals(&values, 0.), None);
    }
    #[test]
    fn medians_keep_groups_separate() {
        assert_eq!(
            medians(&[[1., 100.], [2., 1.], [9., 3.], [4., 6.]]),
            [3., 4.5]
        );
    }
    #[test]
    fn detailed_timestamps_sum_disjoint_tiles_by_stage() {
        assert_eq!(
            detail_intervals(
                &[100, 110, 200, 220, 300, 330],
                &[(0, 0), (2, 1), (4, 0)],
                1000.
            ),
            Some([0.04, 0.02, 0., 0., 0., 0.])
        );
        assert_eq!(detail_intervals(&[2, 1], &[(0, 0)], 1.), None);
        assert_eq!(detail_intervals(&[1, 2], &[(1, 0)], 1.), None);
        assert_eq!(detail_intervals(&[1, 2], &[(0, 6)], 1.), None);
    }
    #[test]
    fn glass_profile_slots_do_not_shift_when_sky_is_inserted() {
        for (index, id) in [
            "glassPrepare",
            "glassExpand",
            "glassLighting",
            "glassSkyLighting",
            "glassSolarLighting",
            "glassCompose",
        ]
        .iter()
        .enumerate()
        {
            assert_eq!(glass_stage_slot(id), Some(index));
        }
        assert_eq!(glass_stage_slot("unknown"), None);
        assert_eq!(
            detail_intervals(&[1, 2, 3, 5], &[(0, 3), (2, 4)], 1e6),
            Some([0., 0., 0., 1., 2., 0.])
        );
    }
    #[test]
    fn desktop_env_activation_is_exact_opt_in() {
        use std::env::VarError;
        assert!(!desktop_env_active(Ok("0".into())));
        assert!(!desktop_env_active(Ok("".into())));
        assert!(!desktop_env_active(Ok("true".into())));
        assert!(!desktop_env_active(Err(VarError::NotPresent)));
        assert!(desktop_env_active(Ok("1".into())));
    }
    #[test]
    fn gpu_timestamp_admission_requires_both_features() {
        assert!(gpu_timestamps_admitted(FEATURES));
        assert!(!gpu_timestamps_admitted(wgpu::Features::TIMESTAMP_QUERY));
        assert!(!gpu_timestamps_admitted(wgpu::Features::empty()));
    }
    #[test]
    #[cfg(not(target_os = "android"))]
    fn glass_stage_env_gate_is_exact_one() {
        let v = std::env::var("AIR_FRAME_PROFILE_GLASS");
        assert_eq!(glass_stage_timestamps_env_active(), v.as_deref() == Ok("1"));
    }
    #[test]
    #[cfg(target_os = "android")]
    fn glass_stage_android_gate_matches_debug_feature() {
        assert_eq!(glass_stage_timestamps_env_active(), cfg!(feature = "android-frame-profile"));
    }
    #[test]
    fn inside_pass_admission_is_separate_from_encoder_timestamps() {
        assert!(inside_pass_timestamps_admitted(wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES));
        assert!(!inside_pass_timestamps_admitted(FEATURES));
    }
}
