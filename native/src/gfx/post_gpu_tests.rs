use super::*;
use crate::constants::post_abi;
use crate::gfx::{
    pipelines::create_post_pipelines,
    uniforms::{write_post_uniforms, FrameState, PostCameraState, PostDofInput},
};

#[test]
#[ignore = "Explicit post/tile pipeline execution on actual Vulkan, DX12 or Metal"]
fn native_post_gpu() {
    let artifact_root = std::env::var_os("AIR_GPU_TEST_OUTPUT").map(std::path::PathBuf::from);
    if let Some(path) = &artifact_root {
        assert!(path.is_absolute());
        std::fs::create_dir(path).expect("GPU artifact directory must be new");
    }
    let save = |name: &str, bytes: &[u8]| {
        if let Some(root) = &artifact_root {
            use std::io::Write;
            std::fs::OpenOptions::new().write(true).create_new(true).open(root.join(name))
                .unwrap().write_all(bytes).unwrap();
        }
    };
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("metal") => wgpu::Backends::METAL,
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
            PostDofInput::Sharp,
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
    // Same actual post shader, but with structured HDR and nonzero CoC. The
    // sharp control must change; resolved optics must pass through bit-exactly.
    let (width, height) = (33u32, 19u32);
    let scene_words: Vec<u16> = (0..width * height).flat_map(|p|
        [if p % width % 8 < 4 { 0x4000 } else { 0x3800 }, 0x3800, 0x3a00, 0x3c00]).collect();
    let focus_words: Vec<u16> = (0..width * height).flat_map(|_| [0x4800, 0x4000, 0, 0]).collect();
    save("input-color.bin", bytemuck::cast_slice(&scene_words));
    save("input-focus.bin", bytemuck::cast_slice(&focus_words));
    save("post.wgsl", include_bytes!("../../shaders/generated/post.wgsl"));
    for (texture, words) in [(&targets.scene_texture, &scene_words), (&targets.focus_texture, &focus_words)] {
        queue.write_texture(wgpu::TexelCopyTextureInfo { texture, mip_level: 0, origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All }, bytemuck::cast_slice(words),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(width * 8), rows_per_image: Some(height) },
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 });
    }
    let optical_frame = FrameState { dof_mode: 3., frame_alpha: 1., compute_post_mode: 0.,
        motion_blur_amount: 0., ..Default::default() };
    let row = (width * 8).div_ceil(256) * 256;
    let read = device.create_buffer(&wgpu::BufferDescriptor { label: Some("resolved-optics-post-read"),
        size: row as u64 * height as u64, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false });
    let mut changed = Vec::new();
    for input in [PostDofInput::Sharp, PostDofInput::Defocused] {
        let mut words = vec![0.; post_abi::FLOATS];
        write_post_uniforms(&mut words, width as f32, height as f32, &optical_frame, &camera, &camera, true, input);
        save(if input == PostDofInput::Sharp { "sharp-uniform.bin" } else { "defocused-uniform.bin" }, bytemuck::cast_slice(&words));
        queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&words));
        let mut encoder = device.create_command_encoder(&Default::default());
        { let mut pass = encoder.begin_compute_pass(&Default::default());
          pass.set_pipeline(&pipelines.post_pipeline); pass.set_bind_group(0, &targets.post_bind_group, &[]);
          pass.dispatch_workgroups(width.div_ceil(8), height.div_ceil(8), 1); }
        encoder.copy_texture_to_buffer(wgpu::TexelCopyTextureInfo { texture: &targets.post_texture,
            mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            wgpu::TexelCopyBufferInfo { buffer: &read, layout: wgpu::TexelCopyBufferLayout { offset: 0,
                bytes_per_row: Some(row), rows_per_image: Some(height) } }, targets.post_texture.size());
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        read.slice(..).map_async(wgpu::MapMode::Read, move |r| { let _ = tx.send(r); });
        device.poll(wgpu::Maintain::Wait); rx.recv().unwrap().unwrap();
        let mapped = read.slice(..).get_mapped_range();
        let mut packed = Vec::with_capacity((width * height * 8) as usize);
        for y in 0..height {
            packed.extend_from_slice(&mapped[(y * row) as usize..(y * row + width * 8) as usize]);
        }
        save(if input == PostDofInput::Sharp { "sharp-post.bin" } else { "defocused-post.bin" }, &packed);
        let mut differences = 0;
        for y in 0..height { for x in 0..width { for c in 0..4u32 {
            let offset = (y * row + x * 8 + c * 2) as usize;
            let actual = u16::from_le_bytes([mapped[offset], mapped[offset + 1]]);
            let expected = scene_words[((y * width + x) * 4 + c) as usize];
            if actual != expected { differences += 1; }
            if input == PostDofInput::Defocused { assert_eq!(actual, expected, "Resolved post {x}/{y}/{c}"); }
        } } }
        drop(mapped); read.unmap(); changed.push(differences);
    }
    assert!(changed[0] > 0, "Sharp Smooth control must exercise the post filter");
    assert_eq!(changed[1], 0);
    // Actual shared generation branch: translate a known real-frame pattern,
    // then verify both output and unchanged canonical history, including edges.
    queue.write_texture(wgpu::TexelCopyTextureInfo { texture: &targets.prev_post_texture,
        mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
        bytemuck::cast_slice(&scene_words), wgpu::TexelCopyBufferLayout {
            offset: 0, bytes_per_row: Some(width * 8), rows_per_image: Some(height) },
        wgpu::Extent3d { width, height, depth_or_array_layers: 1 });
    let mut generated_words = vec![0.; post_abi::FLOATS];
    write_post_uniforms(&mut generated_words, width as f32, height as f32,
        &optical_frame, &camera, &camera, false, PostDofInput::Sharp);
    generated_words[post_abi::FG_MODE] = 2.;
    generated_words[post_abi::SKIP_SCENE] = 1.;
    generated_words[post_abi::MOTION] = 1.;
    queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&generated_words));
    let mut encoder = device.create_command_encoder(&Default::default());
    { let mut pass = encoder.begin_compute_pass(&Default::default());
      pass.set_pipeline(&pipelines.post_pipeline);
      pass.set_bind_group(0, &targets.post_bind_group, &[]);
      pass.dispatch_workgroups(width.div_ceil(8), height.div_ceil(8), 1); }
    queue.submit([encoder.finish()]);
    for (texture, shifted) in [(&targets.post_texture, true), (&targets.prev_post_texture, false)] {
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(wgpu::TexelCopyTextureInfo { texture,
            mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            wgpu::TexelCopyBufferInfo { buffer: &read, layout: wgpu::TexelCopyBufferLayout {
                offset: 0, bytes_per_row: Some(row), rows_per_image: Some(height) } }, texture.size());
        queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        read.slice(..).map_async(wgpu::MapMode::Read, move |r| { let _ = tx.send(r); });
        device.poll(wgpu::Maintain::Wait); rx.recv().unwrap().unwrap();
        let mapped = read.slice(..).get_mapped_range();
        for y in 0..height { for x in 0..width { for c in 0..4u32 {
            let offset = (y * row + x * 8 + c * 2) as usize;
            let actual = u16::from_le_bytes([mapped[offset], mapped[offset + 1]]);
            let sx = if shifted { x.saturating_sub(1) } else { x };
            assert_eq!(actual, scene_words[((y * width + sx) * 4 + c) as usize],
                "Generated/history {shifted} at {x},{y}/{c}");
        } } }
        drop(mapped); read.unmap();
    }
    device.poll(wgpu::Maintain::Wait);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    save("report.json", &serde_json::to_vec_pretty(&serde_json::json!({
        "passed": true, "backend": format!("{:?}", adapter.get_info().backend),
        "width": width, "height": height, "changed_components": changed,
        "post_dof_word": post_abi::DOF_MODE, "constant_pixels": count,
        "validation_errors": [], "ordinary_accepted": false,
        "scope": "Actual native post shader and host packing only; not full DOF, game image or FPS acceptance"
    })).unwrap());
    println!("PASS native post {:?}: {count} constant pixels; optical input changed components {:?}; resolved HDR exact. Not game bokeh/FPS acceptance", adapter.get_info().backend, changed);
}
