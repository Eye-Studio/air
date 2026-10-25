use crate::constants::{scene_abi, MAX_BOXES, MAX_LINE_LIGHTS, MAX_SPHERES};
use crate::scene::SceneGpuData;

/// Matches `TERRAIN_HEADER_FLOATS` / `EngineTerrainGpuPacket.HEADER_FLOATS` (disabled header only).
pub const TERRAIN_HEADER_FLOATS: u64 = 32;
/// Matches `EngineWaterGpuPacket` fixed 32-float header / ray-header waterSurface packet.
pub const WATER_SURFACE_HEADER_FLOATS: u64 = 32;
pub const TERRAIN_HEADER_BYTES: u64 = TERRAIN_HEADER_FLOATS * 4;
pub const WATER_SURFACE_HEADER_BYTES: u64 = WATER_SURFACE_HEADER_FLOATS * 4;

pub struct SceneBuffers {
    pub sphere_buffer: wgpu::Buffer,
    pub box_buffer: wgpu::Buffer,
    pub line_light_buffer: wgpu::Buffer,
    pub character_buffer: wgpu::Buffer,
    /// Disabled terrain packet (zero header). Not active geography capacity.
    pub terrain_buffer: wgpu::Buffer,
    /// Disabled water-surface packet (zero header). Not water parity.
    water_buffer: wgpu::Buffer,
    water_enabled: bool,
    allows_water: bool,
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
    pub fn upload_water(&mut self, queue: &wgpu::Queue, header: &[f32; 32]) -> Result<(), String> {
        if header.iter().any(|v| !v.is_finite()) {
            return Err("Nonfinite water header".into());
        }
        let enabled = header[0] == 1.0 && header[1] > 0.5;
        if enabled && !self.allows_water {
            return Err("Water cannot be enabled in a water-free scene owner".into());
        }
        queue.write_buffer(&self.water_buffer, 0, bytemuck::cast_slice(header));
        self.water_enabled = enabled;
        Ok(())
    }
}
