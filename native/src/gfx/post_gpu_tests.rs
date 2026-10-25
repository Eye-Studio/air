use super::*;
use crate::constants::post_abi;
use crate::gfx::{
    pipelines::create_post_pipelines,
    uniforms::{write_post_uniforms, FrameState, PostCameraState},
};

#[test]
#[ignore = "Explicit post/tile pipeline execution on actual Vulkan or DX12"]
fn native_post_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        force_fallback_adapter: false,
        ..Default::default()
    }))
    .unwrap();
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
            .unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let pipelines = create_post_pipelines(&device, wgpu::TextureFormat::Rgba8Unorm);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("shared-post-uniforms"),
        size: post_abi::SIZE_BYTES as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let small = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("old-192-byte-post"),
        size: 192,
        usage: wgpu::BufferUsages::UNIFORM,
        mapped_at_creation: false,
    });
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let _rejected = FrameTargets::new(
        &device,
        17,
        9,
        &pipelines.post_bind_group_layout,
        &pipelines.tile_bind_group_layout,
        &pipelines.blit_bind_group_layout,
        &pipelines.blit_sampler,
        &small,
    );
    assert!(
        pollster::block_on(device.pop_error_scope()).is_some(),
        "Old undersized post binding must fail"
    );
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut targets = FrameTargets::new(
        &device,
        17,
        9,
        &pipelines.post_bind_group_layout,
        &pipelines.tile_bind_group_layout,
        &pipelines.blit_bind_group_layout,
        &pipelines.blit_sampler,
        &buffer,
    );
    let camera = PostCameraState {
        fov: 60.0,
        ray_y_sign: 1.0,
        cam_pos: [0.0; 3],
        cam_forward: [0.0, 0.0, 1.0],
        cam_right: [1.0, 0.0, 0.0],
        cam_up: [0.0, 1.0, 0.0],
    };
    let frame = FrameState {
        compute_post_mode: 0.0,
        frame_alpha: 1.0,
        dof_mode: 0.0,
        motion_blur_amount: 1.0,
        ..Default::default()
    };
    let mut count = 0;
    for (width, height) in [(17, 9), (33, 19)] {
        targets.resize(
            &device,
            width,
            height,
            &pipelines.post_bind_group_layout,
            &pipelines.tile_bind_group_layout,
            &pipelines.blit_bind_group_layout,
            &pipelines.blit_sampler,
            &buffer,
        );
        assert_eq!(
            (targets.tile_width, targets.tile_height),
            (
                width.div_ceil(post_abi::TILE_SIZE),
                height.div_ceil(post_abi::TILE_SIZE)
            )
        );
        let mut words = vec![0.0; post_abi::FLOATS];
        write_post_uniforms(
            &mut words,
            width as f32,
            height as f32,
            &frame,
            &camera,
            &camera,
            true,
        );
        queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&words));
        let mut encoder = device.create_command_encoder(&Default::default());
        for (view, color) in [
            (
                &targets.scene_view,
                wgpu::Color {
                    r: 2.0,
                    g: 0.5,
                    b: 0.75,
                    a: 1.0,
                },
            ),
            (&targets.focus_view, wgpu::Color::TRANSPARENT),
        ] {
            let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("post-fixture-source"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(color),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
        }
        targets.encode_velocity_tiles(&mut encoder, &pipelines);
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&pipelines.post_pipeline);
            pass.set_bind_group(0, &targets.post_bind_group, &[]);
            pass.dispatch_workgroups(width.div_ceil(8), height.div_ceil(8), 1);
        }
        let row = (width * 8).div_ceil(256) * 256;
        let read = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("post-readback"),
            size: row as u64 * height as u64,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &targets.post_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &read,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(row),
                    rows_per_image: Some(height),
                },
            },
            targets.post_texture.size(),
        );
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        read.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        device.poll(wgpu::Maintain::Wait);
        rx.recv().unwrap().unwrap();
        let mapped = read.slice(..).get_mapped_range();
        for y in 0..height {
            for x in 0..width {
                let i = (y * row + x * 8) as usize;
                for c in 0..4 {
                    let actual = u16::from_le_bytes([mapped[i + c * 2], mapped[i + c * 2 + 1]]);
                    let expected = [0x4000, 0x3800, 0x3a00, 0x3c00][c];
                    assert!(
                        (actual as i32 - expected).abs() <= 1,
                        "Post pixel {x},{y}/{c}: half bits {actual:x}"
                    );
                }
                count += 1;
            }
        }
        drop(mapped);
        read.unmap();
    }
    device.poll(wgpu::Maintain::Wait);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("PASS native post {:?}: {count} known-color pixels, both real velocity stages, resize/partial tiles, rejected old192B binding; not motion-quality/FPS acceptance",adapter.get_info().backend);
}
