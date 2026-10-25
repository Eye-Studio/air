//! Opt-in, nonblocking native frame diagnostics. No resources in ordinary runs.
use std::sync::mpsc::{self, Receiver};

const QUERIES: u32 = 12;
const BYTES: u64 = QUERIES as u64 * 8;
const WINDOW: usize = 120;
const FEATURES: wgpu::Features =
    wgpu::Features::TIMESTAMP_QUERY.union(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS);

struct Slot {
    readback: wgpu::Buffer,
    pending: Option<Receiver<Result<(), wgpu::BufferAsyncError>>>,
    label: String,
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
}

pub fn requested() -> bool {
    std::env::var("AIR_FRAME_PROFILE").as_deref() == Ok("1")
}

pub fn optional_features(supported: wgpu::Features) -> wgpu::Features {
    if requested() && supported.contains(FEATURES) {
        FEATURES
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
            count: QUERIES,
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
                        if let Some(ms) = timestamp_intervals(&values, self.period) {
                            ready.push((slot.label.clone(), ms));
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
        for (label, values) in ready {
            if self.gpu_label != label {
                self.gpu_label = label;
                self.gpu_samples.clear();
            }
            self.gpu_samples.push(values);
            if self.gpu_samples.len() == WINDOW {
                log::info!(
                    "frame-profile GPU {} n={} trace/direct/glass/specular/glossy/indirect/atmosphere/character/output/post/ui median-ms={:?}",
                    self.gpu_label,
                    WINDOW,
                    medians(&self.gpu_samples)
                );
                self.gpu_samples.clear();
            }
        }
        self.slots.iter().position(|slot| slot.pending.is_none())
    }

    pub fn stamp(&self, encoder: &mut wgpu::CommandEncoder, index: u32) {
        encoder.write_timestamp(&self.query, index);
    }

    pub fn resolve(&self, encoder: &mut wgpu::CommandEncoder, slot: usize) {
        encoder.resolve_query_set(&self.query, 0..QUERIES, &self.resolve, 0);
        encoder.copy_buffer_to_buffer(&self.resolve, 0, &self.slots[slot].readback, 0, BYTES);
    }

    pub fn submitted(&mut self, slot: usize, label: &str) {
        let slot = &mut self.slots[slot];
        let (tx, rx) = mpsc::channel();
        slot.label = label.to_owned();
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
}
