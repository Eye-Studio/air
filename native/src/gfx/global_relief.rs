//! Immutable GPU storage generations; scene/world publication remains a caller transaction.
use crate::world::relief_packet::{
    GlobalReliefPacket, RegionalFineReliefPacket, BASE_HEADER_FLOATS, MIN_BODY_RADIUS_M,
};
use std::sync::Arc;
use wgpu::util::DeviceExt;

#[derive(Clone)]
pub(crate) struct ReliefSnapshot {
    pub buffer: wgpu::Buffer,
    pub packet: Option<Arc<GlobalReliefPacket>>,
    regional_packet: Option<Arc<RegionalFineReliefPacket>>,
    pub generation: u64,
}

impl ReliefSnapshot {
    pub(crate) fn regional_tiles(&self) -> Option<(usize, usize)> {
        self.regional_packet.as_ref().map(|packet| packet.region_tiles())
    }

    pub(crate) fn relief_source_capability(&self) -> Option<&'static str> {
        if self.packet.is_some() {
            Some("overview-v1")
        } else if self.regional_packet.is_some() {
            Some("regional-v1")
        } else {
            None
        }
    }

    pub(crate) fn relief_admitted(&self) -> bool {
        self.packet.is_some() || self.regional_packet.is_some()
    }
}

pub(crate) struct PreparedRelief {
    owner: Arc<()>,
    base_generation: u64,
    buffer: wgpu::Buffer,
    packet: Option<Arc<GlobalReliefPacket>>,
    regional_packet: Option<Arc<RegionalFineReliefPacket>>,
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

fn payload_sha256<'a>(
    packet: &'a Option<Arc<GlobalReliefPacket>>,
    regional_packet: &'a Option<Arc<RegionalFineReliefPacket>>,
) -> Option<&'a str> {
    packet
        .as_ref()
        .map(|packet| packet.payload_sha256())
        .or_else(|| regional_packet.as_ref().map(|packet| packet.payload_sha256()))
}

impl GlobalReliefStorage {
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
                regional_packet: None,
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
        if packet.as_ref().is_some() && self.active.regional_packet.is_some() {
            return Err("Cannot replace regional relief buffer with overview packet".into());
        }
        self.prepare_words(
            device,
            packet.clone(),
            None,
            packet.as_ref().map(|packet| packet.words()),
        )
    }

    pub(crate) fn prepare_regional(
        &self,
        device: &wgpu::Device,
        packet: Option<Arc<RegionalFineReliefPacket>>,
    ) -> Result<PreparedRelief, String> {
        if packet.as_ref().is_some() && self.active.packet.is_some() {
            return Err("Cannot replace overview relief buffer with regional packet".into());
        }
        self.prepare_words(
            device,
            None,
            packet.clone(),
            packet.as_ref().map(|packet| packet.words()),
        )
    }

    pub(crate) fn active_relief_source_capability(&self) -> Option<&'static str> {
        self.active.relief_source_capability()
    }

    pub(crate) fn body_radius(&self) -> f64 {
        self.body_radius
    }

    fn prepare_words(
        &self,
        device: &wgpu::Device,
        packet: Option<Arc<GlobalReliefPacket>>,
        regional_packet: Option<Arc<RegionalFineReliefPacket>>,
        words: Option<&[f32]>,
    ) -> Result<PreparedRelief, String> {
        if device != &self.device {
            return Err("Global relief belongs to a different device".into());
        }
        self.active
            .generation
            .checked_add(1)
            .ok_or("Global relief generation exhausted")?;
        let body_radius = packet
            .as_ref()
            .map(|packet| packet.body_radius())
            .or_else(|| regional_packet.as_ref().map(|packet| packet.body_radius()));
        if body_radius.is_some_and(|radius| radius != self.body_radius) {
            return Err("Global relief belongs to a different body".into());
        }
        let disabled = [0.0f32; BASE_HEADER_FLOATS];
        let words = words.unwrap_or(&disabled);
        check_size(std::mem::size_of_val(words), &device.limits())?;
        let next_hash = payload_sha256(&packet, &regional_packet);
        let current_hash = payload_sha256(&self.active.packet, &self.active.regional_packet);
        let unchanged = match (next_hash, current_hash) {
            (None, None) => true,
            (Some(next), Some(current)) => next == current,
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
            regional_packet,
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
            regional_packet: prepared.regional_packet,
            generation,
        };
        Ok(())
    }
}

pub(crate) fn relief_source_matches_profile(
    profile_capability: Option<&str>,
    buffer_capability: Option<&str>,
    relief_enabled: bool,
) -> Result<(), String> {
    let Some(expected) = profile_capability else {
        return if relief_enabled {
            Err("Relief buffer present but profile lacks relief source capability".into())
        } else {
            Ok(())
        };
    };
    if !relief_enabled {
        return Err("Global relief profile requires an owned packet".into());
    }
    let Some(actual) = buffer_capability else {
        return Err("Relief buffer missing source capability metadata".into());
    };
    if actual != expected {
        return Err(format!(
            "Incompatible relief source: profile requires {expected}, buffer is {actual}"
        ));
    }
    Ok(())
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

    #[test]
    fn regional_v1_live_replacement_scope_messages() {
        assert!(relief_source_matches_profile(Some("regional-v1"), Some("overview-v1"), true)
            .unwrap_err()
            .contains("Incompatible relief source"));
    }

    #[test]
    fn relief_source_profile_binding_rejects_mismatch() {
        assert!(relief_source_matches_profile(Some("overview-v1"), Some("regional-v1"), true).is_err());
        assert!(relief_source_matches_profile(Some("regional-v1"), Some("overview-v1"), true).is_err());
        assert!(relief_source_matches_profile(Some("overview-v1"), Some("overview-v1"), true).is_ok());
        assert!(relief_source_matches_profile(None, Some("overview-v1"), true).is_err());
        assert!(relief_source_matches_profile(Some("overview-v1"), None, true).is_err());
        assert!(relief_source_matches_profile(Some("overview-v1"), None, false).is_err());
        assert!(relief_source_matches_profile(None, None, false).is_ok());
    }
}
