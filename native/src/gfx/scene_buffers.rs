use self::surface_packets::{
    contract::{terrain, water},
    SurfaceOrigin,
};
use super::global_relief::{GlobalReliefStorage, ReliefSnapshot};
use crate::constants::{scene_abi, MAX_BOXES, MAX_LINE_LIGHTS, MAX_SPHERES};
pub(crate) use crate::scene::surface_packets;
use crate::scene::SceneGpuData;
use crate::world::relief_packet::GlobalReliefPacket;
use std::sync::Arc;
#[cfg(test)]
#[path = "scene_surface_gpu_tests.rs"]
mod surface_gpu_tests;

/// Matches `TERRAIN_HEADER_FLOATS` / `EngineTerrainGpuPacket.HEADER_FLOATS` (disabled header only).
pub const TERRAIN_HEADER_FLOATS: u64 = terrain::HEADER_FLOATS as u64;
/// Matches `EngineWaterGpuPacket` fixed 32-float header / ray-header waterSurface packet.
pub const WATER_SURFACE_HEADER_FLOATS: u64 = water::HEADER_FLOATS as u64;
pub const TERRAIN_HEADER_BYTES: u64 = TERRAIN_HEADER_FLOATS * 4;
pub const WATER_SURFACE_HEADER_BYTES: u64 = WATER_SURFACE_HEADER_FLOATS * 4;

/// Portable IEEE-754 `f32` exponent classification, bit-equivalent to `f32::is_finite`.
///
/// Rejects NaN and ±infinity; accepts finite normals, subnormals, and signed zero.
/// Processes the packet in fixed-size word chunks with a byte reduction so LLVM can
/// vectorize without target-specific intrinsics, `unsafe`, or fast-math.
const CHARACTER_SHADOW_PACKET_FINITE_CHUNK: usize = 8;
const F32_NONFINITE_EXPONENT_BITS: u32 = 0x7F80_0000;

fn character_shadow_packet_all_finite(data: &[f32]) -> bool {
    let words: &[u32] = bytemuck::cast_slice(data);
    let (head, tail_words) = words.split_at(
        words.len() - words.len() % CHARACTER_SHADOW_PACKET_FINITE_CHUNK,
    );
    for chunk in head.chunks_exact(CHARACTER_SHADOW_PACKET_FINITE_CHUNK) {
        let mut nonfinite = 0u8;
        for &bits in chunk {
            nonfinite |= u8::from((bits & F32_NONFINITE_EXPONENT_BITS) == F32_NONFINITE_EXPONENT_BITS);
        }
        if nonfinite != 0 {
            return false;
        }
    }
    for &bits in tail_words {
        if (bits & F32_NONFINITE_EXPONENT_BITS) == F32_NONFINITE_EXPONENT_BITS {
            return false;
        }
    }
    true
}

pub struct SceneBuffers {
    pub sphere_buffer: wgpu::Buffer,
    pub box_buffer: wgpu::Buffer,
    pub line_light_buffer: wgpu::Buffer,
    pub character_buffer: wgpu::Buffer,
    /// Owned terrain storage; grows only on validated packet admission.
    pub terrain_buffer: wgpu::Buffer,
    /// Owned water packet. Ordinary scenes still leave it disabled until Lake integration.
    water_buffer: wgpu::Buffer,
    water_enabled: bool,
    allows_water: bool,
    terrain_origins: Vec<SurfaceOrigin>,
    water_origin: Option<SurfaceOrigin>,
    global_relief: Option<ReliefSnapshot>,
}

#[cfg(feature = "native-jolt")]
pub(super) struct PreparedTerrain {
    buffer: wgpu::Buffer,
    origins: Vec<SurfaceOrigin>,
}

fn checked_terrain_bytes(device: &wgpu::Device, data: &[f32]) -> Result<u64, String> {
    if data.len() < terrain::HEADER_FLOATS || data.iter().any(|v| !v.is_finite()) {
        return Err("Invalid terrain packet".into());
    }
    let _ = surface_packets::terrain_origins(data)?;
    let bytes = std::mem::size_of_val(data) as u64;
    if bytes > u64::from(device.limits().max_storage_buffer_binding_size)
        || bytes > device.limits().max_buffer_size
    {
        return Err("Terrain packet exceeds device storage limits".into());
    }
    Ok(bytes)
}

fn create_zeroed_storage(device: &wgpu::Device, label: &str, size: u64) -> wgpu::Buffer {
    let usage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size,
        usage,
        mapped_at_creation: true,
    });
    {
        let mut view = buffer.slice(..).get_mapped_range_mut();
        view.fill(0);
    }
    buffer.unmap();
    buffer
}

impl SceneBuffers {
    pub(crate) fn new_with_global_relief(
        device: &wgpu::Device,
        packet: Arc<GlobalReliefPacket>,
    ) -> Result<Self, String> {
        let mut owner = GlobalReliefStorage::new(device, packet.body_radius())?;
        let prepared = owner.prepare(device, Some(packet))?;
        owner.commit(prepared)?;
        let mut buffers = Self::new_with_water_capability(device, false);
        buffers.global_relief = Some(owner.snapshot());
        Ok(buffers)
    }

    pub(crate) fn global_relief_buffer(&self) -> Option<&wgpu::Buffer> {
        self.global_relief.as_ref().map(|snapshot| &snapshot.buffer)
    }

    pub(crate) fn global_relief_snapshot(&self) -> Option<&ReliefSnapshot> {
        self.global_relief.as_ref()
    }

    /// Apply a frame-boundary relief publication without changing other scene buffers.
    pub(crate) fn apply_global_relief_publication(&mut self, snapshot: ReliefSnapshot) {
        self.global_relief = Some(snapshot);
    }

    pub(crate) fn clear_global_relief(&mut self) {
        self.global_relief = None;
    }

    pub fn global_relief_enabled(&self) -> bool {
        self.global_relief
            .as_ref()
            .is_some_and(|snapshot| snapshot.packet.is_some())
    }

    /// Shadow-BVH packet admission and `queue.write_buffer`. Android frame-profile
    /// attributes the upload segment immediately after this call in `renderer.rs`.
    pub fn upload_character(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        data: &[f32],
    ) -> Result<(), String> {
        let bytes = std::mem::size_of_val(data) as u64;
        if bytes == 0
            || bytes > u64::from(device.limits().max_storage_buffer_binding_size)
            || bytes > device.limits().max_buffer_size
            || !character_shadow_packet_all_finite(data)
        {
            return Err("Invalid character shadow packet or device capacity exceeded".into());
        }
        if self.character_buffer.size() < bytes {
            self.character_buffer =
                create_zeroed_storage(device, "full-character-shadow-bvh", bytes);
        }
        queue.write_buffer(&self.character_buffer, 0, bytemuck::cast_slice(data));
        Ok(())
    }
    pub fn new(device: &wgpu::Device) -> Self {
        Self::new_with_water_capability(device, true)
    }
    pub fn new_with_water_capability(device: &wgpu::Device, allows_water: bool) -> Self {
        let sphere_size = (MAX_SPHERES * scene_abi::sphere::STRIDE_BYTES) as u64;
        let box_size = (MAX_BOXES * scene_abi::box_prim::STRIDE_BYTES) as u64;
        let line_size = (MAX_LINE_LIGHTS * scene_abi::line_light_prim::STRIDE_BYTES) as u64;
        let char_size = (4096 * 16 * 4) as u64;

        let usage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST;
        Self {
            sphere_buffer: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("sphere-buffer"),
                size: sphere_size,
                usage,
                mapped_at_creation: false,
            }),
            box_buffer: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("box-buffer"),
                size: box_size,
                usage,
                mapped_at_creation: false,
            }),
            line_light_buffer: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("line-light-buffer"),
                size: line_size,
                usage,
                mapped_at_creation: false,
            }),
            character_buffer: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("character-buffer"),
                size: char_size,
                usage,
                mapped_at_creation: false,
            }),
            terrain_buffer: create_zeroed_storage(
                device,
                "terrain-patch-buffer",
                TERRAIN_HEADER_BYTES,
            ),
            water_buffer: create_zeroed_storage(
                device,
                "water-surface-buffer",
                WATER_SURFACE_HEADER_BYTES,
            ),
            water_enabled: false,
            allows_water,
            terrain_origins: Vec::new(),
            water_origin: None,
            global_relief: None,
        }
    }

    pub fn upload(&self, queue: &wgpu::Queue, scene: &SceneGpuData) {
        queue.write_buffer(
            &self.sphere_buffer,
            0,
            bytemuck::cast_slice(&scene.sphere_data),
        );
        queue.write_buffer(&self.box_buffer, 0, bytemuck::cast_slice(&scene.box_data));
        queue.write_buffer(
            &self.line_light_buffer,
            0,
            bytemuck::cast_slice(&scene.line_light_data),
        );
        queue.write_buffer(
            &self.character_buffer,
            0,
            bytemuck::cast_slice(&scene.character_data),
        );
    }

    pub(crate) fn water_buffer(&self) -> &wgpu::Buffer {
        &self.water_buffer
    }
    pub fn water_enabled(&self) -> bool {
        self.water_enabled
    }
    pub fn allows_water(&self) -> bool {
        self.allows_water
    }
    pub fn upload_water(
        &mut self,
        queue: &wgpu::Queue,
        header: &[f32; water::HEADER_FLOATS],
    ) -> Result<(), String> {
        let origin = surface_packets::water_origin(header)?;
        let enabled = origin.is_some();
        if enabled && !self.allows_water {
            return Err("Water cannot be enabled in a water-free scene owner".into());
        }
        queue.write_buffer(&self.water_buffer, 0, bytemuck::cast_slice(header));
        self.water_enabled = enabled;
        self.water_origin = origin;
        Ok(())
    }

    /// Admission for enabled ETOPO/local contact publication (disabled sentinel rejected).
    pub(crate) fn validate_terrain_packet(data: &[f32]) -> Result<(), String> {
        let origins = surface_packets::terrain_origins(data)?;
        if origins.is_empty() {
            return Err("Terrain packet disabled".into());
        }
        Ok(())
    }

    fn write_terrain(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        data: &[f32],
        bytes: u64,
        origins: Vec<SurfaceOrigin>,
    ) {
        if self.terrain_buffer.size() < bytes {
            self.terrain_buffer = create_zeroed_storage(device, "terrain-patch-buffer", bytes);
        }
        queue.write_buffer(&self.terrain_buffer, 0, bytemuck::cast_slice(data));
        self.terrain_origins = origins;
    }

    pub fn upload_terrain(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        data: &[f32],
    ) -> Result<(), String> {
        let origins = surface_packets::terrain_origins(data)?;
        let bytes = checked_terrain_bytes(device, data)?;
        self.write_terrain(device, queue, data, bytes, origins);
        Ok(())
    }

    #[cfg(feature = "native-jolt")]
    pub(super) fn stage_terrain(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        data: &[f32],
    ) -> Result<PreparedTerrain, String> {
        Self::validate_terrain_packet(data)?;
        let origins = surface_packets::terrain_origins(data)?;
        let bytes = checked_terrain_bytes(device, data)?;
        let buffer = create_zeroed_storage(device, "staged-terrain-patch-buffer", bytes);
        queue.write_buffer(&buffer, 0, bytemuck::cast_slice(data));
        Ok(PreparedTerrain { buffer, origins })
    }

    #[cfg(feature = "native-jolt")]
    pub(super) fn publish_terrain(&mut self, terrain: PreparedTerrain) {
        self.terrain_buffer = terrain.buffer;
        self.terrain_origins = terrain.origins;
    }

    /// Stage GPU terrain, run infallible Jolt acceptance, then swap the live buffer.
    #[cfg(feature = "native-jolt")]
    pub(super) fn replace_contact_terrain_after(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        data: &[f32],
        accept_contact: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let staged = Self::stage_terrain(device, queue, data)?;
        accept_contact()?;
        self.publish_terrain(staged);
        Ok(())
    }
    pub fn terrain_enabled(&self) -> bool {
        !self.terrain_origins.is_empty()
    }

    /// Shift from immutable packet anchor to current eye, computed in f64 by host.
    /// Only origin fields are uploaded; height payload is neither cloned nor resent.
    pub fn encode_surface_rebase(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        shift: [f64; 3],
    ) -> Result<(), String> {
        if shift.iter().any(|v| !v.is_finite()) {
            return Err("Nonfinite surface rebase".into());
        }
        // Admit every origin before any write: a bad shift cannot partly move a collection.
        let terrain = self
            .terrain_origins
            .iter()
            .map(|origin| {
                surface_packets::rebase(*origin, shift)
                    .map(|position| (origin.float_offset as u64 * 4, position))
            })
            .collect::<Result<Vec<_>, _>>()?;
        let water = self
            .water_origin
            .map(|origin| surface_packets::rebase(origin, shift))
            .transpose()?;
        let positions: Vec<[f32; 3]> = terrain.iter().map(|(_, p)| *p).chain(water).collect();
        if positions.is_empty() {
            return Ok(());
        }
        use wgpu::util::DeviceExt;
        let staging = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("view-local-surface-origins"),
            contents: bytemuck::cast_slice(&positions),
            usage: wgpu::BufferUsages::COPY_SRC,
        });
        // Encoder-owned copies preserve each view's origin, including stereo
        // views recorded before the same submit. Queue writes would race them.
        for (i, (offset, _)) in terrain.iter().enumerate() {
            encoder.copy_buffer_to_buffer(
                &staging,
                i as u64 * 12,
                &self.terrain_buffer,
                *offset,
                12,
            );
        }
        if water.is_some() {
            encoder.copy_buffer_to_buffer(
                &staging,
                terrain.len() as u64 * 12,
                &self.water_buffer,
                water::HDR_ORIGIN_X as u64 * 4,
                12,
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod terrain_upload_tests {
    use super::*;
    use crate::scene::surface_packets::contract::terrain;

    #[test]
    fn disabled_terrain_header_upload_clears_live_origins() {
        let disabled = [0.0_f32; terrain::HEADER_FLOATS];
        assert!(surface_packets::terrain_origins(&disabled).unwrap().is_empty());
        assert!(SceneBuffers::validate_terrain_packet(&disabled).is_err());
    }
}

#[cfg(test)]
mod character_shadow_packet_finite_tests {
    use super::character_shadow_packet_all_finite;

    fn matches_is_finite(data: &[f32]) -> bool {
        character_shadow_packet_all_finite(data) == data.iter().all(|v| v.is_finite())
    }

    #[test]
    fn exponent_classes_match_is_finite() {
        let patterns = [
            0x0000_0000_u32,
            0x8000_0000,
            0x0000_0001,
            0x007F_FFFF,
            0x0080_0000,
            0x3F80_0000,
            0x7F7F_FFFF,
            0xFF7F_FFFF,
            0x7F80_0000,
            0xFF80_0000,
            0x7FC0_0000,
            0xFFC0_0000,
            0x7F80_0001,
            0x7FFF_FFFF,
        ];
        for &bits in &patterns {
            let v = f32::from_bits(bits);
            assert_eq!(
                character_shadow_packet_all_finite(&[v]),
                v.is_finite(),
                "bits={bits:#010x}"
            );
        }
    }

    #[test]
    fn exhaustive_exponent_field_with_mantissa_variants() {
        for exp in 0u32..=0xFF {
            for mantissa in [0u32, 1, 0x4040, 0x7FFF_FFFF] {
                let bits = (exp << 23) | mantissa;
                let v = f32::from_bits(bits);
                assert_eq!(
                    character_shadow_packet_all_finite(&[v]),
                    v.is_finite(),
                    "exp={exp} mantissa={mantissa:#x}"
                );
            }
        }
    }

    #[test]
    fn chunk_boundaries_tail_offsets_and_injection() {
        const CHUNK: usize = super::CHARACTER_SHADOW_PACKET_FINITE_CHUNK;
        let mut data = vec![1.0_f32; CHUNK * 4];
        for len in 1..=CHUNK * 4 {
            assert!(matches_is_finite(&data[..len]), "len={len}");
        }
        for pos in [0, CHUNK - 1, CHUNK, CHUNK * 2 - 1, CHUNK * 3, data.len() - 1] {
            for &bad in &[f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
                data[pos] = bad;
                assert!(
                    !character_shadow_packet_all_finite(&data),
                    "pos={pos} bad={bad:?}"
                );
                data[pos] = 1.0;
            }
        }
    }
}
