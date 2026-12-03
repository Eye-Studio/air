#[path = "../indexed_shadow_bvh_abi.rs"]
pub(crate) mod indexed_shadow_bvh_abi;

use self::surface_packets::{
    contract::{terrain, water},
    SurfaceOrigin,
};
use indexed_shadow_bvh_abi::{parse_indexed_shadow_bvh_layout, IndexedShadowBvhLayout};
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
    /// When set, `upload` must not write the zeroed scene-prefix into `character_buffer`.
    character_scene_upload_guard: bool,
    #[cfg(any(test, air_native_indexed_shadow_bvh_runtime))]
    resident_indexed_shadow: Option<ResidentIndexedShadowBvhOwner>,
    #[cfg(any(test, air_native_indexed_shadow_bvh_runtime))]
    resident_indexed_shadow_admitted: bool,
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
            character_scene_upload_guard: false,
            #[cfg(any(test, air_native_indexed_shadow_bvh_runtime))]
            resident_indexed_shadow: None,
            #[cfg(any(test, air_native_indexed_shadow_bvh_runtime))]
            resident_indexed_shadow_admitted: false,
        }
    }

    pub(crate) fn set_character_scene_upload_guard(&mut self, guard: bool) {
        self.character_scene_upload_guard = guard;
    }

    /// GPU binding target for `characterTris` when resident indexed shadow BVH is admitted.
    pub(crate) fn active_character_buffer(&self) -> &wgpu::Buffer {
        &self.character_buffer
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub(crate) fn clear_indexed_shadow_live_admission(&mut self) {
        self.resident_indexed_shadow_admitted = false;
        if let Some(owner) = self.resident_indexed_shadow.as_mut() {
            owner.invalidate();
        }
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub(crate) fn indexed_shadow_live_admitted(&self) -> bool {
        self.resident_indexed_shadow_admitted
            && self
                .resident_indexed_shadow
                .as_ref()
                .is_some_and(|owner| owner.seeded())
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub(crate) fn indexed_shadow_owner_token(&self) -> Option<std::sync::Arc<()>> {
        self.resident_indexed_shadow
            .as_ref()
            .filter(|owner| owner.seeded())
            .map(|owner| owner.owner_token().clone())
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub(crate) fn admit_indexed_shadow_resident_seed(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        packet: &[f32],
    ) -> Result<IndexedShadowBvhLiveAdmission, String> {
        let owner = self
            .resident_indexed_shadow
            .get_or_insert_with(|| ResidentIndexedShadowBvhOwner::new(device.clone()));
        owner.seed_character_binding(device, queue, &mut self.character_buffer, packet)?;
        self.resident_indexed_shadow_admitted = true;
        Ok(IndexedShadowBvhLiveAdmission {
            packet_bytes: owner.packet_bytes(),
            dynamic_upload_bytes: owner.dynamic_upload_bytes(),
            topology_suffix_words: owner.topology_suffix_words(),
        })
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub(crate) fn indexed_shadow_resident_dynamic_words(&self) -> Option<usize> {
        self.resident_indexed_shadow
            .as_ref()
            .and_then(|owner| owner.layout().map(|layout| layout.dynamic_words))
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub(crate) fn indexed_shadow_resident_dynamic_staging_mut(
        &mut self,
        owner_token: &std::sync::Arc<()>,
    ) -> Result<&mut [f32], String> {
        self.resident_indexed_shadow
            .as_mut()
            .ok_or_else(|| String::from("Indexed shadow resident owner missing"))?
            .borrow_dynamic_staging_mut(owner_token)
    }

    #[cfg(air_native_indexed_shadow_bvh_runtime)]
    pub(crate) fn upload_indexed_shadow_resident_dynamic_staging(
        &mut self,
        queue: &wgpu::Queue,
        owner_token: &std::sync::Arc<()>,
    ) -> Result<(), String> {
        let owner = self
            .resident_indexed_shadow
            .as_mut()
            .ok_or_else(|| String::from("Indexed shadow resident owner missing"))?;
        if owner.seeded_buffer().is_some() {
            return Err("Indexed shadow resident dynamic upload buffer identity mismatch".into());
        }
        owner.upload_dynamic_direct_binding(queue, &self.character_buffer, owner_token)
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
        if !self.character_scene_upload_guard {
            queue.write_buffer(
                &self.character_buffer,
                0,
                bytemuck::cast_slice(&scene.character_data),
            );
        }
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

    pub fn upload_terrain(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        data: &[f32],
    ) -> Result<(), String> {
        let origins = surface_packets::terrain_origins(data)?;
        let bytes = std::mem::size_of_val(data) as u64;
        if bytes > u64::from(device.limits().max_storage_buffer_binding_size)
            || bytes > device.limits().max_buffer_size
        {
            return Err("Terrain packet exceeds device storage limits".into());
        }
        if self.terrain_buffer.size() < bytes {
            self.terrain_buffer = create_zeroed_storage(device, "terrain-patch-buffer", bytes);
        }
        queue.write_buffer(&self.terrain_buffer, 0, bytemuck::cast_slice(data));
        self.terrain_origins = origins;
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

/// Resident `characterTris` slab for indexed shadow BVH: one seed, then dynamic refit uploads
/// without touching the topology suffix or clobbering the header via scene upload.
#[cfg(any(test, air_native_indexed_shadow_bvh_runtime))]
#[derive(Clone, Copy, Debug)]
pub(crate) struct IndexedShadowBvhLiveAdmission {
    pub packet_bytes: u64,
    pub dynamic_upload_bytes: u64,
    pub topology_suffix_words: usize,
}

/// One seed, then dynamic refit uploads without touching the topology suffix.
#[cfg(any(test, air_native_indexed_shadow_bvh_runtime))]
pub(crate) struct ResidentIndexedShadowBvhOwner {
    owner: std::sync::Arc<()>,
    device: wgpu::Device,
    buffer: Option<wgpu::Buffer>,
    layout: Option<IndexedShadowBvhLayout>,
    topology_suffix: Vec<f32>,
    dynamic_staging: Vec<f32>,
    seeded: bool,
}

#[cfg(any(test, air_native_indexed_shadow_bvh_runtime))]
impl ResidentIndexedShadowBvhOwner {
    pub(crate) fn new(device: wgpu::Device) -> Self {
        Self {
            owner: std::sync::Arc::new(()),
            device,
            buffer: None,
            layout: None,
            topology_suffix: Vec::new(),
            dynamic_staging: Vec::new(),
            seeded: false,
        }
    }

    pub(crate) fn dynamic_staging_mut(&mut self) -> &mut [f32] {
        self.dynamic_staging.as_mut_slice()
    }

    pub(crate) fn owner_token(&self) -> &std::sync::Arc<()> {
        &self.owner
    }

    pub(crate) fn seeded_buffer(&self) -> Option<&wgpu::Buffer> {
        self.buffer.as_ref()
    }

    pub(crate) fn borrow_dynamic_staging_mut(
        &mut self,
        owner_token: &std::sync::Arc<()>,
    ) -> Result<&mut [f32], String> {
        self.require_owner_token(owner_token)?;
        let layout = self
            .layout
            .as_ref()
            .ok_or_else(|| "Resident indexed shadow BVH layout missing".to_string())?;
        if self.dynamic_staging.len() != layout.dynamic_words {
            return Err("Indexed shadow dynamic staging length mismatch".into());
        }
        Ok(self.dynamic_staging.as_mut_slice())
    }

    pub(crate) fn layout(&self) -> Option<&IndexedShadowBvhLayout> {
        self.layout.as_ref()
    }

    pub(crate) fn buffer(&self) -> Option<&wgpu::Buffer> {
        if self.seeded { self.buffer.as_ref() } else { None }
    }

    pub(crate) fn seeded(&self) -> bool {
        self.seeded
    }

    pub(crate) fn topology_suffix_words(&self) -> usize {
        self.layout
            .map(|layout| layout.topology_suffix_words)
            .unwrap_or(0)
    }

    pub(crate) fn dynamic_upload_bytes(&self) -> u64 {
        self.layout
            .map(|layout| (layout.dynamic_words * 4) as u64)
            .unwrap_or(0)
    }

    pub(crate) fn packet_bytes(&self) -> u64 {
        self.layout
            .map(|layout| (layout.words * 4) as u64)
            .unwrap_or(0)
    }

    pub(crate) fn invalidate(&mut self) {
        self.seeded = false;
        self.buffer = None;
        self.layout = None;
        self.topology_suffix.clear();
        self.dynamic_staging.clear();
        self.owner = std::sync::Arc::new(());
    }

    fn require_owner_token(
        &self,
        owner_token: &std::sync::Arc<()>,
    ) -> Result<(), String> {
        if !self.seeded {
            return Err("Resident indexed shadow BVH requires seed before dynamic upload".into());
        }
        if !std::sync::Arc::ptr_eq(owner_token, &self.owner) {
            return Err("Indexed shadow BVH owner token mismatch".into());
        }
        Ok(())
    }

    pub(crate) fn seed(
        &mut self,
        queue: &wgpu::Queue,
        packet: &[f32],
    ) -> Result<(), String> {
        let device = self.device.clone();
        let layout = parse_indexed_shadow_bvh_layout(packet)?;
        let bytes = (layout.words * 4) as u64;
        if bytes > u64::from(device.limits().max_storage_buffer_binding_size)
            || bytes > device.limits().max_buffer_size
        {
            return Err("Indexed shadow BVH packet exceeds device storage limits".into());
        }
        let mut dedicated = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("resident-indexed-shadow-bvh"),
            size: bytes,
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_DST
                | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        self.seed_character_binding(&device, queue, &mut dedicated, packet)?;
        self.buffer = Some(dedicated);
        Ok(())
    }

    pub(crate) fn seed_character_binding(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        character_buffer: &mut wgpu::Buffer,
        packet: &[f32],
    ) -> Result<(), String> {
        if !character_shadow_packet_all_finite(packet) {
            return Err("Indexed shadow BVH seed rejected nonfinite geometry".into());
        }
        let layout = parse_indexed_shadow_bvh_layout(packet)?;
        let bytes = (layout.words * 4) as u64;
        let limits = device.limits();
        if bytes > u64::from(limits.max_storage_buffer_binding_size)
            || bytes > limits.max_buffer_size
        {
            return Err("Indexed shadow BVH packet exceeds device storage limits".into());
        }
        if character_buffer.size() < bytes {
            *character_buffer = create_zeroed_storage(device, "full-character-shadow-bvh", bytes);
        }
        queue.write_buffer(character_buffer, 0, bytemuck::cast_slice(packet));
        self.topology_suffix = packet[layout.escape_base..].to_vec();
        self.dynamic_staging = vec![0.0; layout.dynamic_words];
        self.buffer = None;
        self.layout = Some(layout);
        self.owner = std::sync::Arc::new(());
        self.seeded = true;
        Ok(())
    }

    /// Contiguous dynamic slab only (AABBs + render-rel vertices); topology/header stay resident.
    pub(crate) fn upload_dynamic_direct(
        &self,
        queue: &wgpu::Queue,
        owner_token: &std::sync::Arc<()>,
    ) -> Result<(), String> {
        let buffer = self
            .buffer
            .as_ref()
            .ok_or_else(|| "Resident indexed shadow BVH buffer missing".to_string())?;
        self.upload_dynamic_direct_binding(queue, buffer, owner_token)
    }

    pub(crate) fn upload_dynamic_direct_binding(
        &self,
        queue: &wgpu::Queue,
        character_buffer: &wgpu::Buffer,
        owner_token: &std::sync::Arc<()>,
    ) -> Result<(), String> {
        self.require_owner_token(owner_token)?;
        let dynamic = self.dynamic_staging.as_slice();
        let layout = self
            .layout
            .as_ref()
            .ok_or_else(|| "Resident indexed shadow BVH layout missing".to_string())?;
        if dynamic.len() != layout.dynamic_words {
            return Err("Indexed shadow BVH direct dynamic upload size mismatch".into());
        }
        if character_buffer.size() < (layout.words * 4) as u64 {
            return Err("Indexed shadow BVH direct dynamic upload buffer identity mismatch".into());
        }
        if !character_shadow_packet_all_finite(dynamic) {
            return Err("Indexed shadow BVH direct dynamic upload rejected nonfinite geometry".into());
        }
        let offset = (layout.aabb_base * 4) as u64;
        queue.write_buffer(character_buffer, offset, bytemuck::cast_slice(dynamic));
        Ok(())
    }

    /// Full-packet control path: revalidates header, ABI, and resident topology suffix.
    pub(crate) fn upload_dynamic(
        &mut self,
        queue: &wgpu::Queue,
        owner_token: &std::sync::Arc<()>,
        packet: &[f32],
    ) -> Result<(), String> {
        self.require_owner_token(owner_token)?;
        let layout = self
            .layout
            .as_ref()
            .ok_or_else(|| "Resident indexed shadow BVH layout missing".to_string())?;
        if packet.len() != layout.words {
            return Err("Indexed shadow BVH dynamic upload size mismatch".into());
        }
        let parsed = parse_indexed_shadow_bvh_layout(packet)?;
        if parsed != *layout {
            return Err("Indexed shadow BVH dynamic upload layout drift".into());
        }
        if &packet[layout.escape_base..] != self.topology_suffix.as_slice() {
            return Err("Indexed shadow BVH topology suffix must remain resident".into());
        }
        let dynamic = &packet[layout.aabb_base..layout.escape_base];
        if !character_shadow_packet_all_finite(dynamic) {
            return Err("Indexed shadow BVH dynamic upload rejected nonfinite geometry".into());
        }
        let buffer = self
            .buffer
            .as_ref()
            .ok_or_else(|| "Resident indexed shadow BVH buffer missing".to_string())?;
        let offset = (layout.aabb_base * 4) as u64;
        queue.write_buffer(buffer, offset, bytemuck::cast_slice(dynamic));
        Ok(())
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
