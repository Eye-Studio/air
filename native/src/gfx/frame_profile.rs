//! Opt-in, nonblocking native frame diagnostics. No resources in ordinary runs.
use std::{
    cell::RefCell,
    sync::mpsc::{self, Receiver},
};

const QUERIES: u32 = 12;
const CAPACITY: u32 = 1024;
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

pub struct FrameProfile {
    query: wgpu::QuerySet,
    resolve: wgpu::Buffer,
    slots: Vec<Slot>,
    period: f64,
    gpu_label: String,
    gpu_samples: Vec<[f64; 11]>,
    cpu_label: String,
    cpu_samples: Vec<[f64; 6]>,
    detail_enabled: bool,
    detail_specular: bool,
    details: RefCell<Vec<(u32, usize)>>,
    detail_samples: Vec<[f64; 6]>,
}

pub fn requested() -> bool {
    std::env::var("AIR_FRAME_PROFILE").as_deref() == Ok("1")
        || (cfg!(target_os = "android") && option_env!("AIR_ANDROID_FRAME_PROFILE") == Some("1"))
}

fn specular_details_requested() -> bool {
    std::env::var("AIR_FRAME_PROFILE_SPECULAR").as_deref() == Ok("1")
        || (cfg!(target_os = "android") && option_env!("AIR_ANDROID_FRAME_PROFILE_SPECULAR") == Some("1"))
}

/// Compile opt-in for Android Lab diagnostic shadows-off during stage profiling.
/// Never default-on; absent env leaves ordinary FLAGS0.y / FLAGS1.z alone.
pub fn android_lab_profile_shadows_off_compile_opt_in() -> bool {
    cfg!(target_os = "android")
        && option_env!("AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF") == Some("1")
        && requested()
        && specular_details_requested()
}

/// Effective FLAGS0.y / FLAGS1.z for Lab profile receipts.
/// Force both OFF only when Lab + active stage profiling + compile opt-in.
/// Does not mutate Settings; callers apply the result to the current frame only.
pub fn effective_lab_profile_shadow_bits(
    lab: bool,
    stage_profiling_active: bool,
    compile_opt_in: bool,
    enable_shadows: f32,
    enable_reflection_shadows: f32,
) -> (f32, f32) {
    if lab && stage_profiling_active && compile_opt_in {
        (0.0, 0.0)
    } else {
        (enable_shadows, enable_reflection_shadows)
    }
}

pub fn optional_features(supported: wgpu::Features) -> wgpu::Features {
    if requested() && supported.contains(FEATURES) {
        FEATURES
            | if (std::env::var("AIR_FRAME_PROFILE_GLASS").as_deref() == Ok("1") || specular_details_requested()) {
                supported & wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES
            } else {
                wgpu::Features::empty()
            }
    } else {
        wgpu::Features::empty()
    }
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
            detail_specular: specular_details_requested(),
            detail_enabled: (std::env::var("AIR_FRAME_PROFILE_GLASS").as_deref() == Ok("1") || specular_details_requested())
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
                log::info!("frame-profile {}-stages {} n={} prepare/expand/lighting/sky/solar/compose summed-tile-median-ms={:?}",
                    if self.detail_specular { "specular" } else { "glass" }, self.gpu_label, WINDOW, medians(&self.detail_samples));
                self.detail_samples.clear();
            }
        }
        self.details.borrow_mut().clear();
        self.slots.iter().position(|slot| slot.pending.is_none())
    }

    pub fn details_for_specular(&self, specular: bool) -> bool { self.detail_specular == specular }

    /// Specular stage timestamps are armed (compile + device features).
    pub fn stage_profiling_active(&self) -> bool {
        self.detail_enabled && self.detail_specular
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
}

pub(super) fn glass_stage_slot(id: &str) -> Option<usize> {
    match id {
        "glassPrepare" | "specularPrepare" => Some(0),
        "glassExpand" | "specularExpand" => Some(1),
        "glassLighting" | "specularLighting" => Some(2),
        "glassSkyLighting" => Some(3),
        "glassSolarLighting" | "specularSolarLighting" => Some(4),
        "glassCompose" | "specularCompose" => Some(5),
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
        || values.first() == values.last()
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
        assert_eq!(timestamp_intervals(&[0; QUERIES as usize], 1.), None);
        assert_eq!(timestamp_intervals(&[100; QUERIES as usize], 1.), None);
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
        for (id, index) in [("specularPrepare", 0), ("specularExpand", 1),
            ("specularLighting", 2), ("specularSolarLighting", 4), ("specularCompose", 5)] {
            assert_eq!(glass_stage_slot(id), Some(index));
        }
        assert_eq!(glass_stage_slot("unknown"), None);
        assert_eq!(
            detail_intervals(&[1, 2, 3, 5], &[(0, 3), (2, 4)], 1e6),
            Some([0., 0., 0., 1., 2., 0.])
        );
    }

    #[test]
    fn lab_profile_shadow_bits_default_and_gates() {
        // Default / reference: ordinary flags unchanged.
        assert_eq!(
            effective_lab_profile_shadow_bits(true, true, false, 1.0, 1.0),
            (1.0, 1.0)
        );
        assert_eq!(
            effective_lab_profile_shadow_bits(true, true, false, 0.0, 1.0),
            (0.0, 1.0)
        );
        // Outside Lab: even with opt-in + profiling, leave packed bits alone.
        assert_eq!(
            effective_lab_profile_shadow_bits(false, true, true, 1.0, 1.0),
            (1.0, 1.0)
        );
        // Unprofiled: Lab + compile opt-in without stage profiling → unchanged.
        assert_eq!(
            effective_lab_profile_shadow_bits(true, false, true, 1.0, 1.0),
            (1.0, 1.0)
        );
        // Diagnostic: Lab + stage profiling + compile opt-in → both OFF together.
        assert_eq!(
            effective_lab_profile_shadow_bits(true, true, true, 1.0, 1.0),
            (0.0, 0.0)
        );
        assert_eq!(
            effective_lab_profile_shadow_bits(true, true, true, 0.0, 0.0),
            (0.0, 0.0)
        );
        // Host builds never compile-opt-in (Android-only option_env gate).
        #[cfg(not(target_os = "android"))]
        assert!(!android_lab_profile_shadows_off_compile_opt_in());
    }
}
