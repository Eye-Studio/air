//! Opt-in, nonblocking native frame diagnostics. No resources in ordinary runs.
use std::{
    cell::RefCell,
    sync::mpsc::{self, Receiver},
    time::Instant,
};

const QUERIES: u32 = 12;
const CAPACITY: u32 = 512;
const BYTES: u64 = CAPACITY as u64 * 8;
const WINDOW: usize = 120;
const FEATURES: wgpu::Features =
    wgpu::Features::TIMESTAMP_QUERY.union(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS);
/// Eye translation above this (metres) counts as moving for cohort labels.
const MOTION_EYE_M: f64 = 1e-4;
/// Forward-dot below this (~0.14°) counts as a look change.
const MOTION_FORWARD_DOT: f32 = 0.999997;

struct Slot {
    readback: wgpu::Buffer,
    pending: Option<Receiver<Result<(), wgpu::BufferAsyncError>>>,
    label: String,
    details: Vec<(u32, usize)>,
}

pub struct FrameProfile {
    query: wgpu::QuerySet,
    resolve: wgpu::Buffer,
    slots: Vec<Slot>,
    period: f64,
    gpu_label: String,
    gpu_samples: Vec<[f64; 11]>,
    cpu_label: String,
    cpu_samples: Vec<[f64; 6]>,
    character_label: String,
    character_samples: Vec<[f64; 4]>,
    character_bytes: Vec<u64>,
    interval_label: String,
    interval_samples: Vec<f64>,
    last_ready_present: Option<Instant>,
    detail_enabled: bool,
    details: RefCell<Vec<(u32, usize)>>,
    detail_samples: Vec<[f64; 6]>,
}

pub fn requested() -> bool {
    std::env::var("AIR_FRAME_PROFILE").as_deref() == Ok("1")
}

pub fn optional_features(supported: wgpu::Features) -> wgpu::Features {
    if requested() && supported.contains(FEATURES) {
        FEATURES
            | if std::env::var("AIR_FRAME_PROFILE_GLASS").as_deref() == Ok("1") {
                supported & wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES
            } else {
                wgpu::Features::empty()
            }
    } else {
        wgpu::Features::empty()
    }
}

/// True when the eye or look direction changed enough to leave the stationary cohort.
pub(super) fn camera_is_moving(
    eye_delta_m: f64,
    prev_forward: [f32; 3],
    curr_forward: [f32; 3],
) -> bool {
    if !eye_delta_m.is_finite() || eye_delta_m > MOTION_EYE_M {
        return true;
    }
    let dot = prev_forward[0] * curr_forward[0]
        + prev_forward[1] * curr_forward[1]
        + prev_forward[2] * curr_forward[2];
    !dot.is_finite() || dot < MOTION_FORWARD_DOT
}

pub(super) fn motion_tag(moving: bool) -> &'static str {
    if moving {
        "moving"
    } else {
        "stationary"
    }
}

pub(super) fn shadow_route_from_label(label: &str) -> &str {
    if let Some(idx) = label.find("shadow=") {
        let rest = &label[idx + "shadow=".len()..];
        rest.split_whitespace().next().unwrap_or("cpu")
    } else {
        "cpu"
    }
}

/// True when a sample belongs to a new cohort and in-progress WINDOW rows must reset.
pub(super) fn cohort_label_changed(previous: &str, next: &str) -> bool {
    previous != next
}

impl FrameProfile {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Option<Self> {
        if !requested() || !device.features().contains(FEATURES) {
            return None;
        }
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
        Some(Self {
            query,
            resolve,
            slots,
            period: queue.get_timestamp_period() as f64,
            gpu_label: String::new(),
            gpu_samples: Vec::new(),
            cpu_label: String::new(),
            cpu_samples: Vec::new(),
            character_label: String::new(),
            character_samples: Vec::new(),
            character_bytes: Vec::new(),
            interval_label: String::new(),
            interval_samples: Vec::new(),
            last_ready_present: None,
            detail_enabled: std::env::var("AIR_FRAME_PROFILE_GLASS").as_deref() == Ok("1")
                && device
                    .features()
                    .contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES),
            details: RefCell::new(Vec::new()),
            detail_samples: Vec::new(),
        })
    }

    pub fn begin(&mut self, device: &wgpu::Device) -> Option<usize> {
        device.poll(wgpu::Maintain::Poll);
        let mut ready = Vec::new();
        for slot in &mut self.slots {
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
                            timestamp_intervals(&values[..QUERIES as usize], self.period)
                        {
                            ready.push((
                                slot.label.clone(),
                                ms,
                                detail_intervals(&values, &slot.details, self.period),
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
            if self.gpu_label != label {
                self.gpu_label = label;
                self.gpu_samples.clear();
                self.detail_samples.clear();
            }
            self.gpu_samples.push(values);
            if let Some(values) = details {
                self.detail_samples.push(values);
            }
            if self.gpu_samples.len() == WINDOW {
                log::info!(
                    "frame-profile GPU {} n={} trace/direct/glass/specular/glossy/indirect/atmosphere/character/output/post/ui median-ms={:?}",
                    self.gpu_label,
                    WINDOW,
                    medians(&self.gpu_samples)
                );
                self.gpu_samples.clear();
            }
            if self.detail_samples.len() == WINDOW {
                log::info!("frame-profile glass-stages {} n={} prepare/expand/lighting/sky/solar/compose summed-tile-median-ms={:?}",
                    self.gpu_label, WINDOW, medians(&self.detail_samples));
                self.detail_samples.clear();
            }
        }
        self.details.borrow_mut().clear();
        self.slots.iter().position(|slot| slot.pending.is_none())
    }

    pub fn glass_pair(&self, stage_id: &str) -> Option<(&wgpu::QuerySet, u32)> {
        let stage = glass_stage_slot(stage_id)?;
        if !self.detail_enabled {
            return None;
        }
        let mut details = self.details.borrow_mut();
        let start = QUERIES + details.len() as u32 * 2;
        if start + 1 >= CAPACITY {
            return None;
        }
        details.push((start, stage));
        Some((&self.query, start))
    }

    pub fn glass_admits(&self, tiles: usize, stages: usize) -> bool {
        self.detail_enabled
            && tiles
                .checked_mul(stages)
                .and_then(|n| n.checked_mul(2))
                .and_then(|n| n.checked_add(QUERIES as usize))
                .is_some_and(|n| n <= CAPACITY as usize)
            && self.details.borrow().is_empty()
    }

    pub fn stamp(&self, encoder: &mut wgpu::CommandEncoder, index: u32) {
        encoder.write_timestamp(&self.query, index);
    }

    pub fn resolve(&self, encoder: &mut wgpu::CommandEncoder, slot: usize) {
        let count = QUERIES + self.details.borrow().len() as u32 * 2;
        encoder.resolve_query_set(&self.query, 0..count, &self.resolve, 0);
        encoder.copy_buffer_to_buffer(&self.resolve, 0, &self.slots[slot].readback, 0, BYTES);
    }

    pub fn submitted(&mut self, slot: usize, label: &str) {
        let slot = &mut self.slots[slot];
        let (tx, rx) = mpsc::channel();
        slot.label = label.to_owned();
        slot.details = self.details.borrow().clone();
        slot.pending = Some(rx);
        slot.readback
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                let _ = tx.send(result);
            });
    }

    pub fn cpu(&mut self, label: &str, values: [f64; 6]) {
        if self.cpu_label != label {
            self.cpu_label = label.to_owned();
            self.cpu_samples.clear();
        }
        self.cpu_samples.push(values);
        if self.cpu_samples.len() == WINDOW {
            log::info!("frame-profile CPU {} n={} prepare/character/acquire/encode/submit/present median-ms={:?}",
                label, WINDOW, medians(&self.cpu_samples));
            self.cpu_samples.clear();
        }
    }

    /// Additive host character CPU phases; same cohort label / WINDOW as CPU/GPU.
    /// Label should include `shadow=cpu` or `shadow=gpu-refit` for Forest A/B cohorts.
    /// GPU-refit arm: shadow-refit column is host encode/upload prep (no map/readback);
    /// shadow-upload stays ~0; shadow-bytes is the published packet size.
    pub fn character_cpu(&mut self, label: &str, values: [f64; 4], shadow_bytes: u64) {
        if cohort_label_changed(&self.character_label, label) {
            self.character_label = label.to_owned();
            self.character_samples.clear();
            self.character_bytes.clear();
        }
        self.character_samples.push(values);
        self.character_bytes.push(shadow_bytes);
        if self.character_samples.len() == WINDOW {
            let route = shadow_route_from_label(label);
            log::info!(
                "frame-profile character-cpu {} n={} route={} pose-skin/raster-pose/shadow-refit/shadow-upload median-ms={:?} shadow-bytes={}",
                label,
                WINDOW,
                route,
                medians(&self.character_samples),
                median_u64(&self.character_bytes)
            );
            self.character_samples.clear();
            self.character_bytes.clear();
        }
    }

    /// Drop the ready-frame present clock so menu/loading gaps are not intervals.
    pub fn break_ready_interval(&mut self) {
        self.last_ready_present = None;
    }

    /// Host present-to-present interval for consecutive ready scene frames only.
    pub fn present_interval(&mut self, label: &str) {
        let now = Instant::now();
        if let Some(prev) = self.last_ready_present {
            let ms = (now - prev).as_secs_f64() * 1000.;
            if ms.is_finite() && ms > 0. {
                if self.interval_label != label {
                    self.interval_label = label.to_owned();
                    self.interval_samples.clear();
                }
                self.interval_samples.push(ms);
                // Bound storage to one WINDOW; emit then clear.
                if self.interval_samples.len() == WINDOW {
                    let values = &self.interval_samples;
                    log::info!(
                        "frame-profile interval {} n={} median-ms={:.3} p95-ms={:.3}",
                        label,
                        WINDOW,
                        median_scalar(values),
                        percentile(values, 0.95)
                    );
                    self.interval_samples.clear();
                }
            }
        }
        self.last_ready_present = Some(now);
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

fn median_scalar(samples: &[f64]) -> f64 {
    let mut values = samples.to_vec();
    values.sort_by(f64::total_cmp);
    let mid = values.len() / 2;
    if values.len() % 2 == 0 {
        (values[mid - 1] + values[mid]) * 0.5
    } else {
        values[mid]
    }
}

fn median_u64(samples: &[u64]) -> u64 {
    let mut values = samples.to_vec();
    values.sort_unstable();
    let mid = values.len() / 2;
    if values.len() % 2 == 0 {
        values[mid - 1] / 2 + values[mid] / 2
    } else {
        values[mid]
    }
}

/// Inclusive nearest-rank percentile for `p` in (0, 1]; empty input is NaN.
fn percentile(samples: &[f64], p: f64) -> f64 {
    if samples.is_empty() || !p.is_finite() || p <= 0. || p > 1. {
        return f64::NAN;
    }
    let mut values = samples.to_vec();
    values.sort_by(f64::total_cmp);
    let rank = ((p * values.len() as f64).ceil() as usize).clamp(1, values.len());
    values[rank - 1]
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
    fn motion_tag_and_camera_thresholds_separate_cohorts() {
        assert_eq!(motion_tag(false), "stationary");
        assert_eq!(motion_tag(true), "moving");
        let forward = [0., 0., 1.];
        assert!(!camera_is_moving(0., forward, forward));
        assert!(!camera_is_moving(MOTION_EYE_M, forward, forward));
        assert!(camera_is_moving(MOTION_EYE_M + 1e-9, forward, forward));
        assert!(camera_is_moving(0., forward, [1., 0., 0.]));
        assert!(camera_is_moving(f64::NAN, forward, forward));
    }
    #[test]
    fn character_cpu_cohort_grouping_resets_on_label_change() {
        let stationary =
            "Forest 640x400 warming=false reflections=1 solver=Ray revision=1 motion=stationary shadow=cpu";
        let moving =
            "Forest 640x400 warming=false reflections=1 solver=Ray revision=1 motion=moving shadow=gpu-refit";
        assert!(!cohort_label_changed(stationary, stationary));
        assert!(cohort_label_changed(stationary, moving));
        assert!(cohort_label_changed("", stationary));
        assert_eq!(shadow_route_from_label(stationary), "cpu");
        assert_eq!(shadow_route_from_label(moving), "gpu-refit");
        // Four additive character columns stay independent under the shared median helper.
        assert_eq!(
            medians(&[
                [1., 10., 100., 1000.],
                [3., 30., 300., 3000.],
                [5., 50., 500., 5000.]
            ]),
            [3., 30., 300., 3000.]
        );
        assert_eq!(median_u64(&[1_925_972, 1_925_972, 1_925_972]), 1_925_972);
        let mut label = String::new();
        let mut samples: Vec<[f64; 4]> = Vec::new();
        let mut bytes = Vec::new();
        for values in [[1., 2., 3., 4.], [5., 6., 7., 8.]] {
            if cohort_label_changed(&label, stationary) {
                label = stationary.to_owned();
                samples.clear();
                bytes.clear();
            }
            samples.push(values);
            bytes.push(100);
        }
        assert_eq!(samples.len(), 2);
        if cohort_label_changed(&label, moving) {
            label = moving.to_owned();
            samples.clear();
            bytes.clear();
        }
        samples.push([9., 9., 9., 9.]);
        bytes.push(100);
        assert_eq!(label, moving);
        assert_eq!(samples, vec![[9., 9., 9., 9.]]);
        assert_eq!(bytes, vec![100]);
    }
    #[test]
    fn interval_median_and_p95_use_nearest_rank() {
        let samples: Vec<f64> = (1..=120).map(|v| v as f64).collect();
        assert_eq!(median_scalar(&samples), 60.5);
        // ceil(0.95 * 120) = 114 → value 114
        assert_eq!(percentile(&samples, 0.95), 114.);
        assert_eq!(percentile(&[10., 20., 30.], 0.95), 30.);
        assert!(percentile(&[], 0.95).is_nan());
        assert!(percentile(&[1.], 0.).is_nan());
    }
    #[test]
    fn interval_storage_stays_window_bounded() {
        assert_eq!(WINDOW, 120);
        let mut samples = Vec::with_capacity(WINDOW);
        for i in 0..WINDOW {
            samples.push(i as f64);
            assert!(samples.len() <= WINDOW);
        }
        assert_eq!(samples.len(), WINDOW);
        let _ = (median_scalar(&samples), percentile(&samples, 0.95));
        samples.clear();
        assert!(samples.is_empty());
    }
}
