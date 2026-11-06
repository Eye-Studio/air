//! Opt-in fixed authored scene replay through production owners, not display FPS.
use super::gpu_tests::{finite_rgba, read_bytes};
use super::*;
use crate::gfx::{
    native_character::NativeCharacter,
    scene_buffers::SceneBuffers,
    textures::{DecodedSceneTextures, SceneTextureRequirements},
    uniforms::{OrbitalCoordinates, ViewState},
};
use crate::{
    camera::CameraMode,
    player::gameplay::GamePlayer,
    scene::{ActiveScene, GameSceneKind},
    settings::Settings,
};
use sha2::{Digest, Sha256};

const WIDTH: u32 = 640;
const HEIGHT: u32 = 400;
const WARMUP: usize = 4;
const SAMPLES: usize = 16;
const REHEAT_FRAMES: usize = 16;

fn mapped(device: &wgpu::Device, buffer: &wgpu::Buffer) -> Vec<u8> {
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv_timeout(std::time::Duration::from_secs(30))
        .unwrap()
        .unwrap();
    let bytes = buffer.slice(..).get_mapped_range().to_vec();
    buffer.unmap();
    bytes
}

#[test]
#[ignore = "Fixed full Orbit GPU replay; AIR_GPU_BACKEND=vulkan or dx12; no other GPU workload"]
fn native_orbit_fixed_frame_gpu() {
    run_fixed_frame(GameSceneKind::Orbit);
}

#[test]
#[ignore = "Fixed full Earth GPU replay; AIR_GPU_BACKEND=vulkan or dx12; no other GPU workload"]
fn native_earth_fixed_frame_gpu() {
    run_fixed_frame(GameSceneKind::Planet);
}

fn run_fixed_frame(kind: GameSceneKind) {
    let label = match kind {
        GameSceneKind::Orbit => "Orbit",
        GameSceneKind::Planet => "Earth",
        _ => panic!("Unsupported fixed scene"),
    };
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn"))
        .is_test(true)
        .try_init();
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup = crate::gfx::instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .unwrap();
    assert!(!setup.legacy_fallback);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!(
        "Fixed {label} adapter: {:?}; compiler={:?}",
        adapter.get_info(),
        setup.compiler_note
    );
    let features = super::ProTransportPass::required_features()
        | wgpu::Features::TIMESTAMP_QUERY
        | wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS;
    assert!(adapter.features().contains(features));
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: super::ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let authored = ActiveScene::new(kind);
    let player = GamePlayer::new(&authored)
        .unwrap()
        .expect("Real authored scene player");
    let snapshot = player.snapshot();
    let mut camera = authored.default_camera();
    camera.mode = CameraMode::Ball;
    camera.follow_player(player.position, snapshot.character.up, &authored);
    let basis = camera.basis_for_scene(&authored);
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&authored, &Settings::default());
    frame.time = 12.5;
    frame.render_width = WIDTH as f32;
    frame.render_height = HEIGHT as f32;
    let scene_gpu = authored.to_gpu();
    frame.sphere_count = scene_gpu.sphere_count as f32;
    frame.box_count = scene_gpu.box_count as f32;
    frame.line_light_count = scene_gpu.line_light_count as f32;
    let profile = ShaderProfile::for_scene(&authored, scene_gpu.line_light_count);
    let options = FrameOptions::from_frame(&frame);
    assert!(
        !options.skip_specular && !options.glossy && !options.indirect && !options.dof,
        "Fixture must retain the ordinary default reflection demand"
    );
    let packet = if profile.capabilities().global_relief {
        Some(
            crate::world::default_relief::load_default_relief(authored.gravity_body_radius_f64())
                .unwrap(),
        )
    } else {
        None
    };
    let mut buffers = if let Some(packet) = &packet {
        SceneBuffers::new_with_global_relief(&device, packet.clone()).unwrap()
    } else {
        SceneBuffers::new_with_water_capability(&device, profile.capabilities().primary_water)
    };
    let terrain = match &authored {
        ActiveScene::Planet(p) => p.terrain_packet(),
        _ => None,
    };
    if let Some(terrain) = terrain {
        buffers.upload_terrain(&device, &queue, terrain).unwrap();
    }
    let shift = authored.render_origin().sub(camera.pos);
    let surface_shift = [shift.x, shift.y, shift.z];
    buffers.upload(&queue, &scene_gpu.shifted_by(shift.as_f32()));
    let assets = crate::gfx::textures::resource_root().unwrap();
    let decoded = DecodedSceneTextures::load_for_scene(
        &assets,
        4096,
        SceneTextureRequirements {
            world: true,
            lab_materials: false,
            character: true,
        },
    )
    .unwrap();
    let textures = decoded.upload(&device, &queue, None).unwrap();
    drop(decoded);
    let mut character = pollster::block_on(NativeCharacter::new(&device)).unwrap();
    let character_uniforms = character
        .prepare(
            &queue,
            f64::from(frame.time),
            &camera,
            &authored,
            &frame,
            WIDTH,
            HEIGHT,
            true,
            Some(&snapshot.character),
            Some(&snapshot.spheres),
        )
        .unwrap();
    buffers
        .upload_character(&device, &queue, &character.shadow.data)
        .unwrap();
    frame.character_bvh_nodes = character.shadow.node_count() as u32;
    frame.character_tri_count = 0.; // Same raster/BVH split as ordinary renderer.
    let view = ViewState {
        orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
            camera.pos.sub(authored.body_center_world()),
            authored.gravity_body_radius_f64(),
        )),
        ray_y_sign: -1.,
        coverage_sample_index: 0,
        resolution_width: WIDTH as f32,
        resolution_height: HEIGHT as f32,
        eye_offset_x: 0.,
        cam_pos: [0.; 3],
        cam_yaw: camera.yaw as f32,
        cam_pitch: camera.pitch as f32,
        cam_roll: camera.roll as f32,
        body_center: authored.body_center_at(camera.pos),
        camera_height: camera.height_above_surface(&authored),
        render_origin: camera.pos.as_f32(),
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
    };
    let progress = ShaderProgress::default();
    let mut graph = pollster::block_on(ProFrameGraph::new(&device, profile, &progress)).unwrap();
    graph.attach(
        pollster::block_on(OptionalPasses::compile(
            &device,
            profile,
            OptionalKind::Reflections,
            &progress,
        ))
        .unwrap(),
    );
    assert!(graph.has(OptionalKind::Reflections));
    assert!(progress.rows().iter().all(|row| row.state == "ready"));
    let scene = pro_resources::image(
        &device,
        "fixed-orbit-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "fixed-orbit-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let captured = graph
        .trace
        .capture_view(&device, &frame, &view, &buffers, &textures)
        .unwrap();
    let queries = device.create_query_set(&wgpu::QuerySetDescriptor {
        label: Some("fixed-orbit-whole-graph"),
        ty: wgpu::QueryType::Timestamp,
        count: 2,
    });
    let resolve = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 16,
        usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let timings = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 16,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let poison = 0x7e01u16
        .to_le_bytes()
        .repeat((WIDTH * HEIGHT * 4) as usize);
    let mut expected = None;
    let mut primary_identity = None;
    let mut costs = Vec::new();
    for index in 0..WARMUP + SAMPLES {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        // CPU readback/hash validation can leave the GPU idle long enough to
        // downclock. Reheat continuously, then poison again before the timed draw.
        if index >= WARMUP {
            let mut reheat = device.create_command_encoder(&Default::default());
            for _ in 0..REHEAT_FRAMES {
                buffers
                    .encode_surface_rebase(&device, &mut reheat, surface_shift)
                    .unwrap();
                graph
                    .encode_with_character(
                        &device,
                        &mut reheat,
                        &captured,
                        &mut targets,
                        options,
                        Some(CharacterComposition {
                            pass: &character.pass,
                            uniforms: &character_uniforms,
                            materials: &textures,
                        }),
                    )
                    .unwrap();
            }
            queue.submit([reheat.finish()]);
            device.poll(wgpu::Maintain::Wait);
        }
        for texture in targets.primary.textures() {
            let (bytes, stride) = if texture.format() == wgpu::TextureFormat::Rgba32Float {
                (
                    0x7fc00001u32
                        .to_le_bytes()
                        .repeat((WIDTH * HEIGHT * 4) as usize),
                    16,
                )
            } else {
                (poison.clone(), 8)
            };
            queue.write_texture(
                texture.as_image_copy(),
                &bytes,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(WIDTH * stride),
                    rows_per_image: Some(HEIGHT),
                },
                texture.size(),
            );
        }
        queue.write_texture(
            scene.as_image_copy(),
            &poison,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(WIDTH * 8),
                rows_per_image: Some(HEIGHT),
            },
            scene.size(),
        );
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.write_timestamp(&queries, 0);
        buffers
            .encode_surface_rebase(&device, &mut encoder, surface_shift)
            .unwrap();
        graph
            .encode_with_character(
                &device,
                &mut encoder,
                &captured,
                &mut targets,
                options,
                Some(CharacterComposition {
                    pass: &character.pass,
                    uniforms: &character_uniforms,
                    materials: &textures,
                }),
            )
            .unwrap();
        encoder.write_timestamp(&queries, 1);
        encoder.resolve_query_set(&queries, 0..2, &resolve, 0);
        encoder.copy_buffer_to_buffer(&resolve, 0, &timings, 0, 16);
        queue.submit([encoder.finish()]);
        let bytes = mapped(&device, &timings);
        let start = u64::from_le_bytes(bytes[..8].try_into().unwrap());
        let end = u64::from_le_bytes(bytes[8..].try_into().unwrap());
        assert!(end > start);
        let output = read_bytes(&device, &queue, &scene, 8);
        let mut primary_hashes = Vec::new();
        for texture in targets.primary.textures() {
            let stride = if texture.format() == wgpu::TextureFormat::Rgba32Float {
                16
            } else {
                8
            };
            let data = read_bytes(&device, &queue, texture, stride);
            if stride == 16 {
                assert!(data
                    .chunks_exact(4)
                    .all(|word| f32::from_le_bytes(word.try_into().unwrap()).is_finite()));
            } else {
                finite_rgba(&data, "fixed Orbit primary");
            }
            primary_hashes.push(format!("{:x}", Sha256::digest(data)));
        }
        if let Some(expected) = &primary_identity {
            assert_eq!(
                &primary_hashes, expected,
                "Primary changed at iteration {index}"
            );
        } else {
            primary_identity = Some(primary_hashes);
        }
        let pixels = finite_rgba(&output, "fixed Orbit replay");
        assert!(pixels.iter().any(|pixel| pixel[0] > 0.01));
        if let Some(expected) = &expected {
            assert_eq!(
                &output, expected,
                "Fixed frame changed at iteration {index}"
            );
        } else {
            expected = Some(output.clone());
        }
        assert!(pollster::block_on(device.pop_error_scope()).is_none());
        if index >= WARMUP {
            costs.push((end - start) as f64 * f64::from(queue.get_timestamp_period()) / 1e6);
        }
    }
    let material = finite_rgba(
        &read_bytes(&device, &queue, &targets.primary.textures()[2], 8),
        "fixed primary material",
    );
    let ring_pixels = material
        .iter()
        .filter(|pixel| (pixel[2] as u32 & 4) != 0)
        .count();
    if kind == GameSceneKind::Orbit {
        assert!(
            ring_pixels > (WIDTH * HEIGHT / 4) as usize,
            "Fixture must actually exercise orbital glass"
        );
    } else {
        assert_eq!(
            ring_pixels, 0,
            "Ground view must not substitute orbital glass"
        );
        assert!(buffers.terrain_enabled() && scene_gpu.sphere_count > 0 && scene_gpu.box_count > 0);
        let sphere_pixels = material.iter().filter(|pixel| pixel[3] >= 0.).count();
        assert!(
            sphere_pixels > 100,
            "Earth fixture must see authored spheres, not only empty ground"
        );
        let hit_data = read_bytes(&device, &queue, &targets.primary.textures()[0], 16);
        let box_pixels = material
            .iter()
            .zip(hit_data.chunks_exact(16))
            .filter(|(pixel, hit)| {
                pixel[2] == 0.
                    && pixel[3] < 0.
                    && f32::from_le_bytes(hit[12..16].try_into().unwrap()) > 0.
            })
            .count();
        assert!(
            box_pixels > 100,
            "Earth fixture must actually see the authored house"
        );
        println!(
            "Fixed {label} spheres={} boxes={} spherePixels={} boxPixels={} terrainSha256={:x}",
            scene_gpu.sphere_count,
            scene_gpu.box_count,
            sphere_pixels,
            box_pixels,
            Sha256::digest(bytemuck::cast_slice(terrain.unwrap()))
        );
    }
    let digest = format!("{:x}", Sha256::digest(expected.unwrap()));
    let mut uniform_words = vec![0.; crate::constants::UNIFORM_BUFFER_SIZE / 4];
    crate::gfx::uniforms::write_uniforms(&mut uniform_words, &frame, &view);
    println!("Fixed {label} uniformsSha256={:x} characterUniformsSha256={:x} shadowSha256={:x} primarySha256={:?}",
        Sha256::digest(bytemuck::cast_slice(&uniform_words)), Sha256::digest(bytemuck::cast_slice(&character_uniforms)),
        Sha256::digest(bytemuck::cast_slice(&character.shadow.data)), primary_identity.unwrap());
    println!("Fixed {label} source={} payload={} camera={:?} basis={:?} time={} ringPixels={} HDRsha256={} warmup={} reheat={} samples={} wholeGraphMs={costs:?}",
        packet.as_ref().map_or("none", |p| p.source_sha256()), packet.as_ref().map_or("none", |p| p.payload_sha256()), camera.pos, basis.forward, frame.time,
        ring_pixels, digest, WARMUP, REHEAT_FRAMES, SAMPLES);
    costs.sort_by(f64::total_cmp);
    println!(
        "Fixed {label} whole graph medianMs={}",
        (costs[7] + costs[8]) * 0.5
    );
}
