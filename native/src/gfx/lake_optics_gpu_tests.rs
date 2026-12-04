//! Actual authored Lake packets through the production WorldWater graph.
use super::{
    gpu_tests::{finite_rgba, read_bytes},
    *,
};
use crate::{
    gfx::{
        scene_buffers::SceneBuffers,
        textures::SceneTextures,
        uniforms::{OrbitalCoordinates, ViewState},
    },
    math::Vec3,
    scene::{
        pack_scene_gpu, surface_packets::contract::water as w, ActiveScene, GameSceneKind,
        SphereInstance,
    },
};

pub(super) fn gpu() -> (wgpu::Device, wgpu::Queue) {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let mut descriptor = wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    };
    if let Ok(directory) = std::env::var("AIR_DXC_DIRECTORY") {
        assert_eq!(backend, wgpu::Backends::DX12);
        let directory = std::path::Path::new(&directory);
        descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
            dxc_path: directory
                .join("dxcompiler.dll")
                .to_string_lossy()
                .into_owned(),
            dxil_path: directory.join("dxil.dll").to_string_lossy().into_owned(),
        };
    }
    let instance = wgpu::Instance::new(&descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("Requested adapter");
    println!("Lake optics GPU: {:?}", adapter.get_info());
    pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES,
            required_limits: wgpu::Limits {
                max_storage_textures_per_shader_stage: 7,
                ..Default::default()
            },
            ..Default::default()
        },
        None,
    ))
    .unwrap()
}

#[test]
#[ignore = "Explicit production Lake transmission GPU gate; AIR_GPU_BACKEND required"]
fn native_lake_transmission_gpu() {
    let (device, queue) = gpu();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let scene = ActiveScene::new(GameSceneKind::Lake);
    let ActiveScene::Planet(p) = &scene else {
        unreachable!()
    };
    let lake = p.lake.as_ref().unwrap();
    let water = lake.water;
    let vector = |offset| {
        Vec3::new(
            water[offset] as f64,
            water[offset + 1] as f64,
            water[offset + 2] as f64,
        )
    };
    let up = vector(w::HDR_UP_X);
    let south = vector(w::HDR_SOUTH_X);
    let base = p
        .render_origin
        .add(vector(w::HDR_ORIGIN_X))
        .add(south.scale(-f64::from(water[w::HDR_RADIUS]) * 0.35))
        .add(up.scale(water[w::HDR_BASE_LEVEL] as f64));
    let textures = SceneTextures::minimal(&device, &queue);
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
    graph.attach(
        pollster::block_on(OptionalPasses::compile(
            &device,
            ShaderProfile::WorldWater,
            OptionalKind::Reflections,
            &progress,
        ))
        .unwrap(),
    );
    const WIDTH: u32 = 33;
    const HEIGHT: u32 = 25;
    let color = pro_resources::image(
        &device,
        "lake-optics-color",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "lake-optics-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = graph.create_targets(&device, &color, &focus).unwrap();

    for underwater in [false, true] {
        let sign = if underwater { -1. } else { 1. };
        let eye = base.add(up.scale(sign * 2.));
        let emitter = base.sub(up.scale(sign * 2.5));
        let forward = emitter.sub(eye).normalize();
        let right = forward.cross(south).normalize();
        let camera_up = right.cross(forward).normalize();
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
            cam_up: Some(camera_up.as_f32()),
        };
        let mut values = Vec::new();
        for mode in [
            "dry",
            "wet",
            "wet-no-reflections",
            "no-absorption",
            "no-emitter",
        ] {
            let mut header = water;
            header[w::HDR_STORM] = 0.;
            header[w::HDR_WIND_SPEED] = 0.;
            if mode == "dry" {
                header[w::HDR_ENABLED] = 0.;
            }
            if mode == "no-absorption" {
                header[w::HDR_ABSORPTION_R..=w::HDR_ABSORPTION_B].fill(0.);
            }
            buffers.upload_water(&queue, &header).unwrap();
            let sphere = SphereInstance {
                center: emitter.sub(eye).as_f32(),
                radius: 0.7,
                color: [0.8, 0.4, 0.2],
                emission: 2.,
                reflectivity: 0.,
                roughness: 0.,
            };
            let packet = if mode == "no-emitter" {
                pack_scene_gpu(&[], &[], &[])
            } else {
                pack_scene_gpu(&[sphere], &[], &[])
            };
            buffers.upload(&queue, &packet);
            let frame = FrameState {
                fov: 35.,
                render_width: WIDTH as f32,
                render_height: HEIGHT as f32,
                sphere_count: packet.sphere_count as f32,
                gravity_body_radius: p.body_radius as f32,
                enable_sun: 0.,
                enable_atmosphere: 0.,
                cloud_layer: [0.; 4],
                enable_reflections: if mode == "wet-no-reflections" { 0. } else { 1. },
                enable_smart_reflections: 0.,
                enable_aa: 0.,
                aperture: 0.,
                glow_strength: 0.,
                enable_lens_ghosts: 0.,
                enable_lens_streak: 0.,
                time: 12.5,
                ..Default::default()
            };
            let captured = graph
                .trace()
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
            queue.submit([encoder.finish()]);
            let reference = read_bytes(&device, &queue, &color, 8);
            let pixels = finite_rgba(&reference, mode);
            let options = FrameOptions::from_frame(&frame);
            if mode == "wet-no-reflections" {
                assert!(options.skip_specular && !options.glossy && !options.indirect,
                    "Wet OFF must actually exercise the mandatory water retention guard");
            }
            let poison = 0x7e01u16.to_le_bytes().repeat((WIDTH * HEIGHT * 4) as usize);
            {
                let image = targets.reflection.as_ref().unwrap().specular.output();
                queue.write_texture(image.as_image_copy(), &poison,
                    wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(WIDTH * 8), rows_per_image: Some(HEIGHT) }, image.size());
            }
            let mut encoder = device.create_command_encoder(&Default::default());
            buffers.encode_surface_rebase(&device, &mut encoder, [offset.x, offset.y, offset.z]).unwrap();
            graph.encode(&device, &mut encoder, &captured, &mut targets, options).unwrap();
            queue.submit([encoder.finish()]);
            assert_eq!(read_bytes(&device, &queue, &color, 8), reference,
                "Demand policy changed the complete {mode} image underwater={underwater}");
            finite_rgba(&read_bytes(&device, &queue,
                targets.reflection.as_ref().unwrap().specular.output(), 8), "retained water Specular");
            println!("Water demand underwater={underwater} mode={mode}: all{} bytes match; Specular poison overwritten", reference.len());
            let center = pixels[(HEIGHT / 2 * WIDTH + WIDTH / 2) as usize];
            let hits = finite_rgba(
                &read_bytes(&device, &queue, &targets.primary.textures()[2], 8),
                "primary flags",
            );
            let flags = hits[(HEIGHT / 2 * WIDTH + WIDTH / 2) as usize][2] as u32;
            assert_eq!(
                flags & 8 != 0,
                mode != "dry",
                "primary must actually cross water in {mode}"
            );
            println!("underwater={underwater} mode={mode} center={center:?}");
            values.push(center);
        }
        let intensity = |color: [f32; 4]| color[..3].iter().sum::<f32>();
        let dry = intensity(values[0]);
        assert!(dry > 0.1, "Dry control must see the actual emissive sphere");
        for (mode, color) in ["wet", "wet-no-reflections"]
            .into_iter()
            .zip(values[1..3].iter())
        {
            let transmitted = intensity(*color);
            assert!(
                transmitted > dry * 0.05,
                "{mode} loses transmitted object underwater={underwater}: {transmitted}/{dry}"
            );
            assert!(transmitted < dry * 0.98, "{mode} lacks dielectric/medium attenuation underwater={underwater}: {transmitted}/{dry}");
        }
        assert_eq!(
            values[1], values[2],
            "Reflection toggle altered primary transmission"
        );
        assert!(
            intensity(values[3]) > intensity(values[1]) + 0.1,
            "Beer omission control must brighten transmitted witness"
        );
        assert!(
            intensity(values[4]) < intensity(values[1]) * 0.05,
            "Removing the emitter must remove the transmitted image"
        );
        assert!(
            values[1][0] / values[0][0] < values[1][2] / values[0][2],
            "Red must attenuate more than blue for actual Lake absorption"
        );
    }
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "Lake GPU validation failure"
    );
}
