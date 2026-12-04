use crate::constants::{FOCUS_FORMAT, SCENE_FORMAT};
use wgpu::util::DeviceExt;

#[cfg(test)]
#[path = "post_gpu_tests.rs"]
mod gpu_tests;

const TILE_SIZE: u32 = crate::constants::post_abi::TILE_SIZE;

pub struct FrameTargets {
    width: u32,
    height: u32,
    tile_width: u32,
    tile_height: u32,
    scene_texture: wgpu::Texture,
    focus_texture: wgpu::Texture,
    post_texture: wgpu::Texture,
    prev_post_texture: wgpu::Texture,
    accum_texture: wgpu::Texture,
    blit_uniform: wgpu::Buffer,
    #[allow(dead_code)]
    vel_tile_a: wgpu::Texture,
    #[allow(dead_code)]
    vel_tile_b: wgpu::Texture,
    #[allow(dead_code)]
    vel_tile_alt_a: wgpu::Texture,
    #[allow(dead_code)]
    vel_tile_alt_b: wgpu::Texture,
    pub scene_view: wgpu::TextureView,
    pub focus_view: wgpu::TextureView,
    pub post_view: wgpu::TextureView,
    pub prev_post_view: wgpu::TextureView,
    pub accum_view: wgpu::TextureView,
    vel_tile_a_view: wgpu::TextureView,
    vel_tile_b_view: wgpu::TextureView,
    vel_tile_alt_a_view: wgpu::TextureView,
    vel_tile_alt_b_view: wgpu::TextureView,
    pub post_bind_group: wgpu::BindGroup,
    pub tile_max_bind_group: wgpu::BindGroup,
    pub tile_neighbor_bind_group: wgpu::BindGroup,
    pub blit_bind_group: wgpu::BindGroup,
    preview_blit_bind_group: wgpu::BindGroup,
    pub first_pass: bool,
}

impl FrameTargets {
    pub fn new(
        device: &wgpu::Device,
        width: u32,
        height: u32,
        post_bind_group_layout: &wgpu::BindGroupLayout,
        tile_bind_group_layout: &wgpu::BindGroupLayout,
        blit_bind_group_layout: &wgpu::BindGroupLayout,
        blit_sampler: &wgpu::Sampler,
        post_uniform_buffer: &wgpu::Buffer,
    ) -> Self {
        let mut targets = Self::create_textures(device, width.max(1), height.max(1));
        targets.rebuild_bind_groups(
            device,
            post_bind_group_layout,
            tile_bind_group_layout,
            blit_bind_group_layout,
            blit_sampler,
            post_uniform_buffer,
        );
        targets
    }

    pub fn resize(
        &mut self,
        device: &wgpu::Device,
        width: u32,
        height: u32,
        post_bind_group_layout: &wgpu::BindGroupLayout,
        tile_bind_group_layout: &wgpu::BindGroupLayout,
        blit_bind_group_layout: &wgpu::BindGroupLayout,
        blit_sampler: &wgpu::Sampler,
        post_uniform_buffer: &wgpu::Buffer,
    ) {
        let width = width.max(1);
        let height = height.max(1);
        if width == self.width && height == self.height {
            return;
        }
        *self = Self::create_textures(device, width, height);
        self.rebuild_bind_groups(
            device,
            post_bind_group_layout,
            tile_bind_group_layout,
            blit_bind_group_layout,
            blit_sampler,
            post_uniform_buffer,
        );
        self.first_pass = true;
    }

    fn create_textures(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let tile_width = (width.div_ceil(TILE_SIZE)).max(1);
        let tile_height = (height.div_ceil(TILE_SIZE)).max(1);

        let scene_texture = create_render_texture(device, width, height, SCENE_FORMAT);
        let focus_texture = create_render_texture(device, width, height, FOCUS_FORMAT);
        let post_texture = create_storage_texture(device, width, height, SCENE_FORMAT);
        let prev_post_texture = create_sample_texture(device, width, height, SCENE_FORMAT);
        let accum_texture = create_sample_texture(device, width, height, SCENE_FORMAT);
        let blit_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("blit-uniforms"),
            contents: bytemuck::cast_slice(&[0.0f32, 1.0, width as f32, 0.0, 0.5, 0.5, 0.5, 0.5]),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let vel_tile_a = create_velocity_tile_texture(device, tile_width, tile_height);
        let vel_tile_b = create_velocity_tile_texture(device, tile_width, tile_height);
        let vel_tile_alt_a = create_velocity_tile_texture(device, tile_width, tile_height);
        let vel_tile_alt_b = create_velocity_tile_texture(device, tile_width, tile_height);

        let scene_view = scene_texture.create_view(&Default::default());
        let focus_view = focus_texture.create_view(&Default::default());
        let post_view = post_texture.create_view(&Default::default());
        let prev_post_view = prev_post_texture.create_view(&Default::default());
        let accum_view = accum_texture.create_view(&Default::default());
        let vel_tile_a_view = vel_tile_a.create_view(&Default::default());
        let vel_tile_b_view = vel_tile_b.create_view(&Default::default());
        let vel_tile_alt_a_view = vel_tile_alt_a.create_view(&Default::default());
        let vel_tile_alt_b_view = vel_tile_alt_b.create_view(&Default::default());

        let empty_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[],
        });
        let empty_bind_group = |layout: &wgpu::BindGroupLayout| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout,
                entries: &[],
            })
        };

        Self {
            width,
            height,
            tile_width,
            tile_height,
            scene_texture,
            focus_texture,
            post_texture,
            prev_post_texture,
            accum_texture,
            blit_uniform,
            vel_tile_a,
            vel_tile_b,
            vel_tile_alt_a,
            vel_tile_alt_b,
            scene_view,
            focus_view,
            post_view,
            prev_post_view,
            accum_view,
            vel_tile_a_view,
            vel_tile_b_view,
            vel_tile_alt_a_view,
            vel_tile_alt_b_view,
            post_bind_group: empty_bind_group(&empty_layout),
            tile_max_bind_group: empty_bind_group(&empty_layout),
            tile_neighbor_bind_group: empty_bind_group(&empty_layout),
            blit_bind_group: empty_bind_group(&empty_layout),
            preview_blit_bind_group: empty_bind_group(&empty_layout),
            first_pass: true,
        }
    }

    fn rebuild_bind_groups(
        &mut self,
        device: &wgpu::Device,
        post_bind_group_layout: &wgpu::BindGroupLayout,
        tile_bind_group_layout: &wgpu::BindGroupLayout,
        blit_bind_group_layout: &wgpu::BindGroupLayout,
        blit_sampler: &wgpu::Sampler,
        post_uniform_buffer: &wgpu::Buffer,
    ) {
        self.post_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("post-bind-group"),
            layout: post_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&self.scene_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&self.post_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: post_uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&self.prev_post_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&self.accum_view),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::TextureView(&self.focus_view),
                },
                wgpu::BindGroupEntry {
                    binding: 6,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_b_view),
                },
                wgpu::BindGroupEntry {
                    binding: 7,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_alt_b_view),
                },
            ],
        });

        self.tile_max_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("post-tile-max-bind-group"),
            layout: tile_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&self.focus_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_a_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: post_uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&self.focus_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_alt_a_view),
                },
            ],
        });

        self.tile_neighbor_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("post-tile-neighbor-bind-group"),
            layout: tile_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_a_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_b_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: post_uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_alt_a_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&self.vel_tile_alt_b_view),
                },
            ],
        });

        self.blit_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("blit-bind-group"),
            layout: blit_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::Sampler(blit_sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&self.post_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.blit_uniform.as_entire_binding(),
                },
            ],
        });
        self.preview_blit_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("preview-blit-bind-group"),
            layout: blit_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::Sampler(blit_sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&self.scene_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.blit_uniform.as_entire_binding(),
                },
            ],
        });
    }

    pub fn preview_blit_bind_group(&self) -> &wgpu::BindGroup {
        &self.preview_blit_bind_group
    }

    pub fn encode_velocity_tiles(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        pipelines: &crate::gfx::pipelines::PostPipelines,
    ) {
        let groups_x = self.tile_width.div_ceil(8);
        let groups_y = self.tile_height.div_ceil(8);

        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("post-tile-max"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&pipelines.tile_max_pipeline);
            pass.set_bind_group(0, &self.tile_max_bind_group, &[]);
            pass.dispatch_workgroups(groups_x, groups_y, 1);
        }
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("post-tile-neighbor"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&pipelines.tile_neighbor_pipeline);
            pass.set_bind_group(0, &self.tile_neighbor_bind_group, &[]);
            pass.dispatch_workgroups(groups_x, groups_y, 1);
        }
    }

    pub fn width(&self) -> u32 {
        self.width
    }
    pub fn scene_texture(&self) -> &wgpu::Texture {
        &self.scene_texture
    }
    pub fn focus_texture(&self) -> &wgpu::Texture {
        &self.focus_texture
    }
    pub fn write_blit(&self, queue: &wgpu::Queue, crosshair: bool, aa: bool) {
        queue.write_buffer(
            &self.blit_uniform,
            0,
            bytemuck::cast_slice(&[
                if crosshair { 1.0f32 } else { 0.0 },
                1.0,
                self.width as f32,
                if aa { 1.0 } else { 0.0 },
                0.5,
                0.5,
                0.5,
                0.5,
            ]),
        );
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn begin_frame(&mut self) {
        self.first_pass = true;
    }

    pub fn mark_view_drawn(&mut self) {
        self.first_pass = false;
    }

    pub fn copy_post_to_history(&self, encoder: &mut wgpu::CommandEncoder) {
        let size = wgpu::Extent3d {
            width: self.width,
            height: self.height,
            depth_or_array_layers: 1,
        };
        encoder.copy_texture_to_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.post_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyTextureInfo {
                texture: &self.prev_post_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            size,
        );
        encoder.copy_texture_to_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.post_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyTextureInfo {
                texture: &self.accum_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            size,
        );
    }
}

fn create_render_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("render-texture"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::STORAGE_BINDING
            | wgpu::TextureUsages::COPY_SRC
            | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    })
}

fn create_velocity_tile_texture(device: &wgpu::Device, width: u32, height: u32) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("velocity-tile"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    })
}

fn create_storage_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("storage-texture"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::STORAGE_BINDING
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC
            | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    })
}

fn create_sample_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("sample-texture"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_DST
            | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    })
}
