use crate::constants::{FOCUS_FORMAT, SCENE_FORMAT};

pub struct FrameTargets {
    width: u32,
    height: u32,
    scene_texture: wgpu::Texture,
    focus_texture: wgpu::Texture,
    post_texture: wgpu::Texture,
    prev_post_texture: wgpu::Texture,
    accum_texture: wgpu::Texture,
    pub scene_view: wgpu::TextureView,
    pub focus_view: wgpu::TextureView,
    pub post_view: wgpu::TextureView,
    pub prev_post_view: wgpu::TextureView,
    pub accum_view: wgpu::TextureView,
    pub post_bind_group: wgpu::BindGroup,
    pub blit_bind_group: wgpu::BindGroup,
    pub first_pass: bool,
}

impl FrameTargets {
    pub fn new(
        device: &wgpu::Device,
        width: u32,
        height: u32,
        post_bind_group_layout: &wgpu::BindGroupLayout,
        blit_bind_group_layout: &wgpu::BindGroupLayout,
        blit_sampler: &wgpu::Sampler,
        post_uniform_buffer: &wgpu::Buffer,
    ) -> Self {
        let mut targets = Self::create_textures(device, width.max(1), height.max(1));
        targets.rebuild_bind_groups(
            device,
            post_bind_group_layout,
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
            blit_bind_group_layout,
            blit_sampler,
            post_uniform_buffer,
        );
        self.first_pass = true;
    }

    fn create_textures(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let scene_texture = create_render_texture(device, width, height, SCENE_FORMAT);
        let focus_texture = create_render_texture(device, width, height, FOCUS_FORMAT);
        let post_texture = create_storage_texture(device, width, height, SCENE_FORMAT);
        let prev_post_texture = create_sample_texture(device, width, height, SCENE_FORMAT);
        let accum_texture = create_sample_texture(device, width, height, SCENE_FORMAT);

        let scene_view = scene_texture.create_view(&Default::default());
        let focus_view = focus_texture.create_view(&Default::default());
        let post_view = post_texture.create_view(&Default::default());
        let prev_post_view = prev_post_texture.create_view(&Default::default());
        let accum_view = accum_texture.create_view(&Default::default());

        Self {
            width,
            height,
            scene_texture,
            focus_texture,
            post_texture,
            prev_post_texture,
            accum_texture,
            scene_view,
            focus_view,
            post_view,
            prev_post_view,
            accum_view,
            post_bind_group: device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                    label: None,
                    entries: &[],
                }),
                entries: &[],
            }),
            blit_bind_group: device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                    label: None,
                    entries: &[],
                }),
                entries: &[],
            }),
            first_pass: true,
        }
    }

    fn rebuild_bind_groups(
        &mut self,
        device: &wgpu::Device,
        post_bind_group_layout: &wgpu::BindGroupLayout,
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
            ],
        });
    }

    pub fn width(&self) -> u32 {
        self.width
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
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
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
