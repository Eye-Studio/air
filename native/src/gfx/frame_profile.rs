//! Opt-in, nonblocking native frame diagnostics. No resources in ordinary runs.
use std::{
    cell::RefCell,
    sync::mpsc::{self, Receiver},
};

const QUERIES: u32 = 12;
#[cfg(not(all(test, feature = "native-jolt")))]
const CAPACITY: u32 = 512;
#[cfg(all(test, feature = "native-jolt"))]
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
    direct_detail: bool,
    details: RefCell<Vec<(u32, usize)>>,
    detail_samples: Vec<[f64; 6]>,
}

pub fn requested() -> bool {
    std::env::var("AIR_FRAME_PROFILE").as_deref() == Ok("1")
}

fn direct_detail_requested() -> bool {
    std::env::var("AIR_FRAME_PROFILE_DIRECT").as_deref() == Ok("1")
}

pub fn optional_features(supported: wgpu::Features) -> wgpu::Features {
    if requested() && supported.contains(FEATURES) {
        FEATURES
            | if direct_detail_requested()
                || std::env::var("AIR_FRAME_PROFILE_GLASS").as_deref() == Ok("1")
            {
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
            detail_enabled: (direct_detail_requested()
                || std::env::var("AIR_FRAME_PROFILE_GLASS").as_deref() == Ok("1"))
                && device
                    .features()
                    .contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES),
            direct_detail: direct_detail_requested(),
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
                if self.direct_detail {
                    log::info!("frame-profile direct-stages {} n={} prepare/local/solar-visibility/solar-lighting/compose summed-tile-median-ms={:?}",
                        self.gpu_label, WINDOW, &medians(&self.detail_samples)[..5]);
                } else {
                    log::info!("frame-profile glass-stages {} n={} prepare/expand/lighting/sky/solar/compose summed-tile-median-ms={:?}",
                        self.gpu_label, WINDOW, medians(&self.detail_samples));
                }
                self.detail_samples.clear();
            }
        }
        self.details.borrow_mut().clear();
        self.slots.iter().position(|slot| slot.pending.is_none())
    }

    pub fn detail_stage_slot(&self, stage_id: &str) -> Option<usize> {
        if self.direct_detail {
            match stage_id {
                "directPrepare" => Some(0),
                "directLighting" => Some(1),
                "directSolarVisibility" => Some(2),
                "directSolarLighting" => Some(3),
                "directCompose" => Some(4),
                _ => None,
            }
        } else {
            glass_stage_slot(stage_id)
        }
    }

    pub fn detail_pair(&self, stage_id: &str) -> Option<(&wgpu::QuerySet, u32)> {
        let stage = self.detail_stage_slot(stage_id)?;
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

    pub fn detail_admits(&self, tiles: usize, stages: usize) -> bool {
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

    #[cfg(all(test, feature = "native-jolt"))]
    pub(crate) fn direct_stage_detail_enabled(&self) -> bool {
        self.detail_enabled && self.direct_detail
    }

    #[cfg(all(test, feature = "native-jolt"))]
    pub(crate) fn begin_raw_gpu_intervals(&self) -> Option<usize> {
        self.details.borrow_mut().clear();
        self.slots.iter().position(|slot| slot.pending.is_none())
    }

    /// Nonblocking read of one completed GPU interval batch (pass intervals + optional direct stages).
    #[cfg(all(test, feature = "native-jolt"))]
    pub(crate) fn poll_ready_gpu_intervals(
        &mut self,
        device: &wgpu::Device,
    ) -> Option<([f64; 11], Option<[f64; 6]>)> {
        device.poll(wgpu::Maintain::Poll);
        for slot in &mut self.slots {
            let Some(receiver) = &slot.pending else {
                continue;
            };
            let Ok(result) = receiver.try_recv() else {
                continue;
            };
            let pass_ms = if result.is_ok() {
                let values: Vec<u64> = slot
                    .readback
                    .slice(..)
                    .get_mapped_range()
                    .chunks_exact(8)
                    .map(|b| u64::from_ne_bytes(b.try_into().unwrap()))
                    .collect();
                slot.readback.unmap();
                let pass = timestamp_intervals(&values[..QUERIES as usize], self.period);
                let stages = detail_intervals(&values, &slot.details, self.period);
                pass.map(|ms| (ms, stages))
            } else {
                log::warn!("frame-profile map failed: {result:?}");
                None
            };
            slot.pending = None;
            return pass_ms;
        }
        None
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
}
