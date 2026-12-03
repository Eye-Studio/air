//! Immutable GPU storage generations; scene/world publication remains a caller transaction.
use crate::world::relief_packet::{GlobalReliefPacket, BASE_HEADER_FLOATS, MIN_BODY_RADIUS_M};
use std::sync::Arc;
use wgpu::util::DeviceExt;

#[derive(Clone)]
pub(crate) struct ReliefSnapshot {
    pub buffer: wgpu::Buffer,
    pub packet: Option<Arc<GlobalReliefPacket>>,
    pub generation: u64,
}

pub(crate) struct PreparedRelief {
    owner: Arc<()>,
    base_generation: u64,
    buffer: wgpu::Buffer,
    packet: Option<Arc<GlobalReliefPacket>>,
}

pub(crate) struct GlobalReliefStorage {
    owner: Arc<()>,
    device: wgpu::Device,
    body_radius: f64,
    active: ReliefSnapshot,
}

fn check_size(bytes: usize, limits: &wgpu::Limits) -> Result<u64, String> {
    let bytes = u64::try_from(bytes).map_err(|_| "Global relief byte count overflow")?;
    if bytes < (BASE_HEADER_FLOATS * 4) as u64
        || bytes > u64::from(limits.max_storage_buffer_binding_size)
        || bytes > limits.max_buffer_size
    {
        return Err("Global relief exceeds device storage limits".into());
    }
    Ok(bytes)
}

impl GlobalReliefStorage {
    #[cfg(feature = "native-jolt")]
    pub(super) fn stage_window(
        device: &wgpu::Device,
        current: &ReliefSnapshot,
        fine_words: Option<&[f32]>,
    ) -> Result<ReliefSnapshot, String> {
        let packet = current.packet.as_ref().ok_or("Missing global relief parent")?;
        let generation = current.generation.checked_add(1).ok_or("Global relief generation exhausted")?;
        let words = fine_words.unwrap_or_else(|| packet.words());
        check_size(std::mem::size_of_val(words), &device.limits())?;
        Ok(ReliefSnapshot { buffer: Self::allocate(device, words), packet: Some(packet.clone()), generation })
    }

    pub(crate) fn fine_snapshot(device: &wgpu::Device, fine: &crate::world::fine_relief::FineReliefWindow) -> Result<ReliefSnapshot, String> {
        let words = fine.trace_words()?;
        check_size(std::mem::size_of_val(words.as_slice()), &device.limits())?;
        Ok(ReliefSnapshot { buffer: Self::allocate(device, &words),
            packet: Some(fine.parent().clone()), generation: 1 })
    }

    pub(crate) fn new(device: &wgpu::Device, body_radius: f64) -> Result<Self, String> {
        if !body_radius.is_finite() || body_radius < MIN_BODY_RADIUS_M {
            return Err("Invalid global relief body scope".into());
        }
        let disabled = [0.0f32; BASE_HEADER_FLOATS];
        check_size(std::mem::size_of_val(&disabled), &device.limits())?;
        let buffer = Self::allocate(device, &disabled);
        Ok(Self {
            owner: Arc::new(()),
            device: device.clone(),
            body_radius,
            active: ReliefSnapshot {
                buffer,
                packet: None,
                generation: 0,
            },
        })
    }

    fn allocate(device: &wgpu::Device, words: &[f32]) -> wgpu::Buffer {
        device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("global-relief-generation"),
            contents: bytemuck::cast_slice(words),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        })
    }

    pub(crate) fn snapshot(&self) -> ReliefSnapshot {
        self.active.clone()
    }

    pub(crate) fn prepare(
        &self,
        device: &wgpu::Device,
        packet: Option<Arc<GlobalReliefPacket>>,
    ) -> Result<PreparedRelief, String> {
        if device != &self.device {
            return Err("Global relief belongs to a different device".into());
        }
        self.active
            .generation
            .checked_add(1)
            .ok_or("Global relief generation exhausted")?;
        if packet
            .as_ref()
            .is_some_and(|packet| packet.body_radius() != self.body_radius)
        {
            return Err("Global relief belongs to a different body".into());
        }
        let disabled = [0.0f32; BASE_HEADER_FLOATS];
        let words = packet
            .as_ref()
            .map_or(disabled.as_slice(), |packet| packet.words());
        check_size(std::mem::size_of_val(words), &device.limits())?;
        let unchanged = match (&packet, &self.active.packet) {
            (None, None) => true,
            (Some(next), Some(current)) => next.payload_sha256() == current.payload_sha256(),
            _ => false,
        };
        let buffer = if unchanged {
            self.active.buffer.clone()
        } else {
            Self::allocate(device, words)
        };
        Ok(PreparedRelief {
            owner: self.owner.clone(),
            base_generation: self.active.generation,
            buffer,
            packet,
        })
    }

    pub(crate) fn commit(&mut self, prepared: PreparedRelief) -> Result<(), String> {
        if !Arc::ptr_eq(&prepared.owner, &self.owner)
            || prepared.base_generation != self.active.generation
        {
            return Err("Stale or foreign global relief preparation".into());
        }
        let generation = self
            .active
            .generation
            .checked_add(1)
            .ok_or("Global relief generation exhausted")?;
        self.active = ReliefSnapshot {
            buffer: prepared.buffer,
            packet: prepared.packet,
            generation,
        };
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn storage_limits_reject_before_allocation() {
        let mut limits = wgpu::Limits::default();
        let header = BASE_HEADER_FLOATS * 4;
        assert!(check_size(header, &limits).is_ok());
        assert!(check_size(header - 1, &limits).is_err());
        limits.max_storage_buffer_binding_size = 128;
        assert!(check_size(129, &limits).is_err());
        limits.max_storage_buffer_binding_size = 1024;
        limits.max_buffer_size = 256;
        assert!(check_size(257, &limits).is_err());
        assert_eq!(check_size(256, &limits).unwrap(), 256);
    }
}
