use self::surface_packets::{
    contract::{terrain, water},
    SurfaceOrigin,
};
use super::global_relief::{
    relief_source_matches_profile, GlobalReliefStorage, PreparedRelief, ReliefSnapshot,
};
use crate::constants::{scene_abi, MAX_BOXES, MAX_LINE_LIGHTS, MAX_SPHERES};
pub(crate) use crate::scene::surface_packets;
use crate::scene::SceneGpuData;
use crate::world::relief_packet::{GlobalReliefPacket, RegionalFineReliefPacket};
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
    global_relief_owner: Option<GlobalReliefStorage>,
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
        buffers.global_relief_owner = Some(owner);
        Ok(buffers)
    }

    pub(crate) fn new_with_regional_fine_relief(
        device: &wgpu::Device,
        packet: Arc<RegionalFineReliefPacket>,
    ) -> Result<Self, String> {
        let mut owner = GlobalReliefStorage::new(device, packet.body_radius())?;
        let prepared = owner.prepare_regional(device, Some(packet))?;
        owner.commit(prepared)?;
        let mut buffers = Self::new_with_water_capability(device, false);
        buffers.global_relief = Some(owner.snapshot());
        buffers.global_relief_owner = Some(owner);
        Ok(buffers)
    }

    pub(crate) fn global_relief_snapshot(&self) -> Option<ReliefSnapshot> {
        self.global_relief.clone()
    }

    pub(crate) fn regional_v1_live_replacement_active(&self) -> bool {
        self.global_relief_owner
            .as_ref()
            .is_some_and(|owner| owner.active_relief_source_capability() == Some("regional-v1"))
    }

    pub(crate) fn prepare_regional_v1_live_replacement(
        &self,
        device: &wgpu::Device,
        packet: Arc<RegionalFineReliefPacket>,
    ) -> Result<PreparedRelief, String> {
        let owner = self
            .global_relief_owner
            .as_ref()
            .ok_or("Live regional relief replacement requires an owned relief bank")?;
        if owner.active_relief_source_capability() != Some("regional-v1") {
            return Err(
                "Live regional relief replacement requires an active regional-v1 bank".into(),
            );
        }
        owner.prepare_regional(device, Some(packet))
    }

    pub(crate) fn publish_prepared_global_relief(
        &mut self,
        prepared: PreparedRelief,
    ) -> Result<ReliefSnapshot, String> {
        let owner = self
            .global_relief_owner
            .as_mut()
            .ok_or("Global relief owner missing")?;
        owner.commit(prepared)?;
        let snapshot = owner.snapshot();
        self.global_relief = Some(snapshot.clone());
        Ok(snapshot)
    }

    /// Validate and publish a same-profile regional-v1 packet without reallocating on equal SHA.
    pub(crate) fn replace_regional_v1_packet(
        &mut self,
        device: &wgpu::Device,
        packet: Arc<RegionalFineReliefPacket>,
    ) -> Result<ReliefSnapshot, String> {
        let prepared = self.prepare_regional_v1_live_replacement(device, packet)?;
        self.publish_prepared_global_relief(prepared)
    }

    pub(crate) fn validated_relief_buffer(
        &self,
        requires_relief: bool,
        relief_source_capability: Option<&str>,
    ) -> Result<Option<&wgpu::Buffer>, String> {
        if !requires_relief {
            if self.global_relief_enabled() {
                return Err("Relief buffer present but profile lacks global relief capability".into());
            }
            return Ok(None);
        }
        let snapshot = self
            .global_relief
            .as_ref()
            .filter(|snapshot| snapshot.relief_admitted())
            .ok_or("Global relief profile requires an owned packet")?;
        relief_source_matches_profile(
            relief_source_capability,
            snapshot.relief_source_capability(),
            true,
        )?;
        Ok(Some(&snapshot.buffer))
    }

    pub fn global_relief_enabled(&self) -> bool {
        self.global_relief
            .as_ref()
            .is_some_and(|snapshot| snapshot.relief_admitted())
    }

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
            || data.iter().any(|v| !v.is_finite())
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
            global_relief_owner: None,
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
