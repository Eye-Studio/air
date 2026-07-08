use crate::constants::{MAX_BOXES, MAX_LINE_LIGHTS, MAX_SPHERES};
use crate::scene::SceneGpuData;

pub struct SceneBuffers {
    pub sphere_buffer: wgpu::Buffer,
    pub box_buffer: wgpu::Buffer,
    pub line_light_buffer: wgpu::Buffer,
    pub character_buffer: wgpu::Buffer,
}

impl SceneBuffers {
    pub fn new(device: &wgpu::Device) -> Self {
        let sphere_size = (MAX_SPHERES * 12 * 4) as u64;
        let box_size = (MAX_BOXES * 24 * 4) as u64;
        let line_size = (MAX_LINE_LIGHTS * 12 * 4) as u64;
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
        }
    }

    pub fn upload(&self, queue: &wgpu::Queue, scene: &SceneGpuData) {
        queue.write_buffer(&self.sphere_buffer, 0, bytemuck::cast_slice(&scene.sphere_data));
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
}
