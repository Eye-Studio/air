//! Fixed-time game Lake captures using actual transport and shared display transfer.
use super::{
    gpu_tests::{finite_rgba, read_bytes},
    lake_gpu_tests::gpu,
    *,
};
use crate::{
    gfx::{
        pipelines::create_post_pipelines,
        scene_buffers::SceneBuffers,
        textures::{mipmap::MipmapPass, project_root, DecodedSceneTextures},
        uniforms::{OrbitalCoordinates, ViewState},
    },
    math::Vec3,
    scene::{surface_packets::contract::water as w, ActiveScene, GameSceneKind},
};
use wgpu::util::DeviceExt;

#[test]
#[ignore = "Explicit authored Lake image capture; AIR_GPU_BACKEND/AIR_LAKE_CAPTURE_DIR required"]
fn native_lake_capture_gpu() {
    let directory = std::path::PathBuf::from(
        std::env::var("AIR_LAKE_CAPTURE_DIR").expect("Explicit capture directory"),
    );
    std::fs::create_dir_all(&directory).unwrap();
    let (device, queue) = gpu();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let scene = ActiveScene::new(GameSceneKind::Lake);
    let ActiveScene::Planet(p) = &scene else {
        unreachable!()
    };
    let lake = p.lake.as_ref().unwrap();
    let vector = |offset| {
        Vec3::new(
            lake.water[offset] as f64,
            lake.water[offset + 1] as f64,
            lake.water[offset + 2] as f64,
        )
    };
    let up = vector(w::HDR_UP_X);
    let south = vector(w::HDR_SOUTH_X);
    let mean = p
        .render_origin
        .add(vector(w::HDR_ORIGIN_X))
        .add(up.scale(lake.water[w::HDR_BASE_LEVEL] as f64));
    let decoded = DecodedSceneTextures::load_for_scene(
        &project_root(),
        1024,
        crate::gfx::textures::SceneTextureRequirements::WORLD,
    )
    .unwrap();
    assert!(decoded.ground.width > 1 && decoded.night.width > 1);
    assert_eq!(decoded.lab_floor.width, 1);
    let mipmaps = pollster::block_on(MipmapPass::new(&device)).unwrap();
    let textures = decoded.upload(&device, &queue, Some(&mipmaps)).unwrap();
    let mut buffers = SceneBuffers::new_with_water_capability(&device, true);
    buffers
        .upload_terrain(&device, &queue, &lake.terrain)
        .unwrap();
    let progress = ShaderProgress::default();
    let mut graph = pollster::block_on(ProFrameGraph::new(
        &device,
        ShaderProfile::WorldWater,
        &progress,
    ))
    .unwrap();
    for kind in [OptionalKind::Glass, OptionalKind::Specular] {
        graph.attach(
            pollster::block_on(OptionalPasses::compile(
                &device,
                ShaderProfile::WorldWater,
                kind,
                &progress,
            ))
            .unwrap(),
        );
    }
    const WIDTH: u32 = 161;
    const HEIGHT: u32 = 121;
    let color = pro_resources::image(
        &device,
        "lake-capture-HDR",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "lake-capture-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = graph.create_targets(&device, &color, &focus).unwrap();
    let post = create_post_pipelines(&device, wgpu::TextureFormat::Rgba8Unorm);
    let display = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("lake-capture-display"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let blit_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("lake-capture-display-uniform"),
        contents: bytemuck::cast_slice(&[0f32, 1., WIDTH as f32, 0., 0.5, 0.5, 0.5, 0.5]),
        usage: wgpu::BufferUsages::UNIFORM,
    });
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("lake-capture-display-group"),
        layout: &post.blit_bind_group_layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::Sampler(&post.blit_sampler),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(
                    &color.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: blit_uniform.as_entire_binding(),
            },
        ],
    });
    for (label, eye_height, aim_height, aim_delta) in [
        ("surface", 2., 1.5, 73.5),
        ("bottom", 2., -6., 3.),
        ("underwater", -2., 6., 3.),
    ] {
        let base = mean.add(south.scale(-f64::from(lake.water[w::HDR_RADIUS]) * 0.35));
        let eye = base.add(up.scale(eye_height));
        let forward = up
            .scale(aim_height - eye_height)
            .add(south.scale(aim_delta))
            .normalize();
        let right = forward.cross(up).normalize();
        let offset = p.render_origin.sub(eye);
        let view = ViewState {
            orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
                eye.sub(p.body_center),
                p.body_radius,
            )),
            ray_y_sign: -1.,
            coverage_sample_index: 0,
            resolution_width: WIDTH as f32,
            resolution_height: HEIGHT as f32,
            eye_offset_x: 0.,
            cam_pos: [0.; 3],
            cam_yaw: 0.,
            cam_pitch: 0.,
            cam_roll: 0.,
            body_center: p.body_center.sub(eye).as_f32(),
            camera_height: (eye.sub(p.body_center).length() - p.body_radius) as f32,
            render_origin: eye.as_f32(),
            cam_forward: Some(forward.as_f32()),
            cam_right: Some(right.as_f32()),
            cam_up: Some(right.cross(forward).normalize().as_f32()),
        };
        for storm in [0.15, 1.] {
            for diagnostic in [0., 1., 2.] {
                let mut header = lake.water;
                header[w::HDR_STORM] = storm;
                header[w::HDR_WIND_SPEED] = if storm > 0.5 { 12. } else { 4. };
                header[w::HDR_RESERVED_2] = diagnostic;
                buffers.upload_water(&queue, &header).unwrap();
                let packet = scene.to_gpu().shifted_by(offset.as_f32());
                buffers.upload(&queue, &packet);
                let frame = FrameState {
                    fov: 60.,
                    time: 12.5,
                    render_width: WIDTH as f32,
                    render_height: HEIGHT as f32,
                    sphere_count: packet.sphere_count as f32,
                    box_count: packet.box_count as f32,
                    aperture: 0.,
                    enable_aa: 0.,
                    glow_strength: 0.,
                    enable_lens_ghosts: 0.,
                    enable_lens_streak: 0.,
                    ..Default::default()
                };
                let captured = graph
                    .trace
                    .capture_view(&device, &frame, &view, &buffers, &textures)
                    .unwrap();
                let mut encoder = device.create_command_encoder(&Default::default());
                buffers
                    .encode_surface_rebase(&device, &mut encoder, [offset.x, offset.y, offset.z])
                    .unwrap();
                graph
                    .encode(
                        &device,
                        &mut encoder,
                        &captured,
                        &mut targets,
                        FrameOptions::default(),
                    )
                    .unwrap();
                {
                    let display_view = display.create_view(&Default::default());
                    let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                        label: Some("actual-lake-display"),
                        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                            view: &display_view,
                            resolve_target: None,
                            ops: wgpu::Operations {
                                load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                                store: wgpu::StoreOp::Store,
                            },
                        })],
                        depth_stencil_attachment: None,
                        timestamp_writes: None,
                        occlusion_query_set: None,
                    });
                    pass.set_pipeline(&post.blit_pipeline);
                    pass.set_bind_group(0, &group, &[]);
                    pass.draw(0..6, 0..1);
                }
                queue.submit([encoder.finish()]);
                let hdr = finite_rgba(&read_bytes(&device, &queue, &color, 8), label);
                let bytes = read_bytes(&device, &queue, &display, 4);
                let uncovered = hdr
                    .iter()
                    .zip(bytes.chunks_exact(4))
                    .filter(|(linear, display)| {
                        linear[..3].iter().any(|v| *v > 0.01)
                            && display[..3].iter().all(|v| *v == 0)
                    })
                    .count();
                assert_eq!(
                    uncovered, 0,
                    "Presentation must cover every lit transport pixel"
                );
                let path =
                    directory.join(format!("{label}-storm-{storm}-diagnostic-{diagnostic}.png"));
                image::save_buffer(&path, &bytes, WIDTH, HEIGHT, image::ColorType::Rgba8).unwrap();
                println!("Lake capture {}", path.display());
            }
        }
    }
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "Lake capture GPU validation failure"
    );
}
