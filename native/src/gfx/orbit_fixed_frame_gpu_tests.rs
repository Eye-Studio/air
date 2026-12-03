//! Opt-in fixed authored scene replay through production owners, not display FPS.
use super::gpu_tests::{finite_rgba, read_bytes};
use super::indexed_shadow_bvh_orbit_qa::{
    collect_stage_overrides, compile_indexed_shadow_candidate_graph, narrow_gate,
    orbit_indexed_shadow_bvh_ab_selected, qa_shader_root,
};
use super::*;
use crate::gfx::{
    frame_profile::FrameProfile,
    global_relief::ReliefSnapshot,
    global_relief_transaction::{
        NativeReliefGenerationTransaction, ReliefGenerationRequest, ReliefLiveContext,
    },
    native_character::NativeCharacter,
    pro_trace::ProTracePass,
    scene_buffers::SceneBuffers,
    textures::{
        orbit_world_texture_derivative::{self, PINNED_RELEASE_DERIVATIVE_REL},
        DecodedSceneTextures, SceneTextureRequirements, SceneTextures,
    },
    uniforms::{OrbitalCoordinates, ViewState},
};
use crate::{
    camera::CameraMode,
    player::gameplay::GamePlayer,
    scene::{ActiveScene, GameSceneKind},
    settings::Settings,
    world::relief_packet::BASE_HEADER_FLOATS,
};
use sha2::{Digest, Sha256};

const WIDTH: u32 = 640;
const HEIGHT: u32 = 400;
const WARMUP: usize = 4;
const SAMPLES: usize = 16;
const REHEAT_FRAMES: usize = 16;
/// Balanced interleave order for timed samples (OFF=ON arm, not FPS).
const FULL_SCENE_ABBA: [bool; 4] = [false, true, true, false];
/// Same labels as ordinary FrameProfile GPU windows (not FPS).
const FULL_SCENE_STAGE_LABELS: [&str; 11] = [
    "trace",
    "direct",
    "glass",
    "specular",
    "glossy",
    "indirect",
    "atmosphere",
    "character",
    "output",
    "post",
    "ui",
];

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
#[ignore = "Orbit header-indexed shadow BVH A/B; AIR_GPU_BACKEND=vulkan|dx12; AIR_ORBIT_INDEXED_SHADOW_BVH_AB=1; AIR_NATIVE_SHADER_QA_ROOT profile root with qa/world-dry-relief-indexed-shadow-bvh-manifest.json; optional AIR_ORBIT_INDEXED_SHADOW_BVH_NARROW=1 compile-only gate; optional AIR_ORBIT_INDEXED_SHADOW_BVH_PAIRED=1 stage timings"]
fn native_orbit_indexed_shadow_bvh_fixed_frame_gpu() {
    assert!(indexed_shadow_bvh_orbit_qa::orbit_indexed_shadow_bvh_ab_selected());
    run_fixed_frame(GameSceneKind::Orbit);
}

#[test]
#[ignore = "Opt-in packaged Orbit PNG vs JPEG fixed-frame GPU compare; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_ORBIT_PNG_JPEG_GPU=1; no other GPU workload"]
fn native_orbit_png_jpeg_fixed_frame_gpu() {
    match std::env::var("AIR_NATIVE_ORBIT_PNG_JPEG_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_ORBIT_PNG_JPEG_GPU=1 for this opt-in compare"),
    }
    run_orbit_png_jpeg_fixed_frame_compare();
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
    let bmng_root = (kind == GameSceneKind::Orbit)
        .then(|| std::env::var_os("AIR_ORBIT_BMNG_READBACK_ROOT"))
        .flatten()
        .map(std::path::PathBuf::from);
    let body_center = authored.body_center_world();
    let lat = 23_f64.to_radians();
    let radial = crate::math::Vec3::new(0.0, lat.sin(), lat.cos());
    if bmng_root.is_some() {
        camera.pos = body_center.add(radial.scale(authored.gravity_body_radius_f64() + 180_000.0));
        camera.look_at(body_center, body_center);
    }
    let basis = camera.basis_for_scene(&authored);
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&authored, &Settings::default());
    frame.time = 12.5;
    if bmng_root.is_some() {
        frame.sun_dir = radial.as_f32();
    }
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
    let terrain_mips = bmng_root.as_ref().map(|_| {
        pollster::block_on(crate::gfx::textures::mipmap::MipmapPass::new_with_format(
            &device, wgpu::TextureFormat::Rgba8UnormSrgb,
        )).unwrap()
    });
    let (textures, _) = DecodedSceneTextures::upload_with_spawn(
        &device, &queue, &decoded, None, terrain_mips.as_ref(), None, bmng_root.is_some(),
    ).unwrap();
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
    if let Some(root) = bmng_root {
        use crate::world::indexed_bmng_imagery::{
            admit_indexed_bmng_window_atlas, indexed_bmng_pack_root_rel, indexed_bmng_window_at,
        };
        let lat = radial.y.asin().to_degrees();
        let lon = radial.x.atan2(radial.z).to_degrees();
        let window = indexed_bmng_window_at(lat, lon, 5).unwrap();
        let atlas = admit_indexed_bmng_window_atlas(
            &root, indexed_bmng_pack_root_rel(), 5, window.x0, window.y0,
        ).unwrap();
        let mut render = |frame: &FrameState| render_fixed_orbit_identity(
            &device, &queue, &mut graph, &buffers, frame, &view, options, &mut targets,
            &scene, &textures, &character, &character_uniforms, surface_shift,
        );
        let (coarse, coarse_primary) = render(&frame);
        crate::gfx::textures::publish_spawn_imagery_atlas(
            &device, &queue, terrain_mips.as_ref().unwrap(), textures.terrain(), &atlas.rgba,
        ).unwrap();
        frame.terrain_tile = atlas.terrain_tile;
        let (detailed, detailed_primary) = render(&frame);
        let changed = coarse.chunks_exact(8).zip(detailed.chunks_exact(8))
            .filter(|(a, b)| a[..6] != b[..6]).count();
        frame.terrain_tile = [0.0; 4];
        assert!(coarse == render(&frame).0, "Overview HDR did not restore exactly");
        let material = finite_rgba(
            &read_bytes(&device, &queue, &targets.primary.textures()[2], 8),
            "Orbit BMNG primary material",
        );
        let gravity_pixels = material.iter().filter(|pixel| (pixel[2] as u32 & 1) != 0).count();
        let ring_pixels = material.iter().filter(|pixel| (pixel[2] as u32 & 4) != 0).count();
        assert!(changed > 0, "BMNG did not change Orbit HDR: window={} camera=({lat}, {lon}) gravity={gravity_pixels} ring={ring_pixels} primary-changed={}", atlas.window_key, coarse_primary != detailed_primary);
        println!("Orbit BMNG HDR: {} changed {changed} pixels; overview restored exactly", atlas.window_key);
        return;
    }
    if kind == GameSceneKind::Orbit
        && std::env::var("AIR_ORBIT_RECONSTRUCTED_GLASS_AB").as_deref() == Ok("1")
    {
        let render = |graph: &mut ProFrameGraph, targets: &mut ProFrameTargets| {
            render_fixed_orbit_identity(
                &device, &queue, graph, &buffers, &frame, &view, options, targets,
                &scene, &textures, &character, &character_uniforms, surface_shift,
            )
        };
        let baseline = render(&mut graph, &mut targets);
        let Some(OptionalPasses::Reflections { specular, .. }) = graph.take_reflections() else {
            panic!("Orbit needs the bundled reflection graph");
        };
        let glass = pollster::block_on(ProTransportPass::new_for_qa_reconstructed_glass(
            &device, &progress,
        )).unwrap();
        graph.attach(OptionalPasses::Reflections { glass: Some(glass), specular });
        targets = graph.create_targets(&device, &scene, &focus).unwrap();
        let candidate = render(&mut graph, &mut targets);
        assert_eq!(baseline.1, candidate.1, "Glass ABI changed primary visibility");
        assert!(baseline.0 == candidate.0, "Glass ABI changed final HDR");
        println!("Orbit reconstructed Glass: 1104/912-byte primary and HDR match exactly");
        if std::env::var("AIR_ORBIT_RECONSTRUCTED_GLASS_PAIRED").as_deref() == Ok("1") {
            let mut reference = pollster::block_on(ProFrameGraph::new(&device, profile, &progress)).unwrap();
            reference.attach(pollster::block_on(OptionalPasses::compile(
                &device, profile, OptionalKind::Reflections, &progress,
            )).unwrap());
            let mut reference_targets = reference.create_targets(&device, &scene, &focus).unwrap();
            let queries = device.create_query_set(&wgpu::QuerySetDescriptor {
                label: Some("orbit-glass-paired"), ty: wgpu::QueryType::Timestamp, count: 32,
            });
            let make_buffer = |usage| device.create_buffer(&wgpu::BufferDescriptor {
                label: None, size: 256, usage, mapped_at_creation: false,
            });
            let resolve = make_buffer(wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC);
            let readback = make_buffer(wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ);
            for block in 0..4 {
                let mut encoder = device.create_command_encoder(&Default::default());
                for (arm, experiment) in FULL_SCENE_ABBA.into_iter().enumerate() {
                    let (active, targets) = if experiment {
                        (&graph, &mut targets)
                    } else {
                        (&reference, &mut reference_targets)
                    };
                    let captured = active.trace.capture_view(&device, &frame, &view, &buffers, &textures).unwrap();
                    for sample in 0usize..5 {
                        let slot = (arm * 8 + sample.saturating_sub(1) * 2) as u32;
                        if sample > 0 { encoder.write_timestamp(&queries, slot); }
                        buffers.encode_surface_rebase(&device, &mut encoder, surface_shift).unwrap();
                        active.encode_with_character(&device, &mut encoder, &captured, targets,
                            options, Some(CharacterComposition {
                                pass: &character.pass, uniforms: &character_uniforms, materials: &textures,
                            })).unwrap();
                        if sample > 0 { encoder.write_timestamp(&queries, slot + 1); }
                    }
                }
                encoder.resolve_query_set(&queries, 0..32, &resolve, 0);
                encoder.copy_buffer_to_buffer(&resolve, 0, &readback, 0, 256);
                queue.submit([encoder.finish()]);
                let bytes = mapped(&device, &readback);
                let samples: Vec<f64> = bytes.chunks_exact(16).map(|p| {
                    let start = u64::from_le_bytes(p[..8].try_into().unwrap());
                    let end = u64::from_le_bytes(p[8..].try_into().unwrap());
                    assert!(end > start, "Non-positive paired GPU sample");
                    (end - start) as f64 * f64::from(queue.get_timestamp_period()) / 1e6
                }).collect();
                println!("Orbit glass paired ABBA block={block} wholeGraphMs={samples:?}");
            }
            return;
        }
    }
    if kind == GameSceneKind::Orbit
        && std::env::var("AIR_ORBIT_STAGED_GLASS_AB").as_deref() == Ok("1")
    {
        let render = |graph: &mut ProFrameGraph, targets: &mut ProFrameTargets, frame: &FrameState| {
            render_fixed_orbit_identity(
                &device, &queue, graph, &buffers, frame, &view, FrameOptions::from_frame(frame), targets, &scene,
                &textures, &character, &character_uniforms, surface_shift,
            )
        };
        let baseline = render(&mut graph, &mut targets, &frame);
        let saved = (frame.enable_reflections, frame.reflection_blur_method, frame.render_solver_mode);
        frame.enable_reflections = 0.0;
        frame.reflection_blur_method = 0.0;
        frame.render_solver_mode = 0.0;
        assert!(!FrameOptions::from_frame(&frame).encode_specular(false));
        let bundled_off = render(&mut graph, &mut targets, &frame);
        let Some(OptionalPasses::Reflections { glass: Some(glass), specular }) =
            graph.take_reflections()
        else {
            panic!("Orbit needs both transmission and specular pipelines");
        };
        graph.attach(OptionalPasses::Glass(glass));
        assert!(graph.has(OptionalKind::Glass) && !graph.has(OptionalKind::Specular));
        targets = graph.create_targets(&device, &scene, &focus).unwrap();
        let glass_only = render(&mut graph, &mut targets, &frame);
        assert_eq!(bundled_off.1, glass_only.1, "Glass changed primary visibility");
        assert!(bundled_off.0 == glass_only.0, "Standalone glass HDR differs with reflections off");
        graph.attach(OptionalPasses::Reflections { glass: None, specular });
        targets = graph.create_targets(&device, &scene, &focus).unwrap();
        (frame.enable_reflections, frame.reflection_blur_method, frame.render_solver_mode) = saved;
        let staged = render(&mut graph, &mut targets, &frame);
        assert_eq!(baseline.1, staged.1, "Staged primary visibility differs");
        assert!(baseline.0 == staged.0, "Staged HDR differs from bundled HDR");
        println!("Orbit staged glass: primary and final HDR match bundled pipelines byte-for-byte");
        return;
    }
    if kind == GameSceneKind::Orbit && orbit_indexed_shadow_bvh_ab_selected() {
        run_orbit_indexed_shadow_bvh_ab(
            &device,
            &queue,
            profile,
            &mut graph,
            &mut buffers,
            &frame,
            &view,
            options,
            &mut targets,
            &scene,
            &textures,
            &character,
            &character_uniforms,
            surface_shift,
        );
        return;
    }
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

fn run_orbit_indexed_shadow_bvh_ab(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    profile: ShaderProfile,
    baseline: &mut ProFrameGraph,
    buffers: &mut SceneBuffers,
    frame: &FrameState,
    view: &ViewState,
    options: FrameOptions,
    targets: &mut ProFrameTargets,
    scene: &wgpu::Texture,
    textures: &SceneTextures,
    character: &NativeCharacter,
    character_uniforms: &[f32; 128],
    surface_shift: [f64; 3],
) {
    assert_eq!(
        profile,
        ShaderProfile::WorldDryRelief,
        "Orbit indexed shadow BVH A/B requires WorldDryRelief"
    );
    let qa_root = qa_shader_root().expect("indexed shadow BVH QA root");
    let narrow = narrow_gate();
    let (overrides, override_count) =
        collect_stage_overrides(profile, &qa_root, narrow).expect("QA stage overrides");
    assert!(
        override_count > 0,
        "indexed shadow BVH manifest must override at least one stage"
    );
    let candidate_progress = ShaderProgress::default();
    let mut candidate = pollster::block_on(compile_indexed_shadow_candidate_graph(
        device,
        profile,
        &candidate_progress,
        &overrides,
    ))
    .expect("compile indexed shadow candidate graph");
    assert!(
        candidate_progress
            .rows()
            .iter()
            .all(|row| row.state == "ready")
    );
    println!(
        "Orbit indexed shadow BVH compile: overrides={override_count} narrow={narrow} qaRoot={qa_root:?}"
    );
    if narrow {
        println!("Orbit indexed shadow BVH: compile-only narrow gate satisfied");
        return;
    }
    let focus = pro_resources::image(
        device,
        "indexed-shadow-bvh-ab-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut candidate_targets = candidate
        .create_targets(device, scene, &focus)
        .unwrap();
    let legacy = character.shadow.data.clone();
    buffers
        .upload_character(device, queue, &legacy)
        .expect("legacy character shadow upload");
    let control = render_fixed_orbit_identity(
        device,
        queue,
        baseline,
        buffers,
        frame,
        view,
        options,
        targets,
        scene,
        textures,
        character,
        character_uniforms,
        surface_shift,
    );
    let mut model = [0_f32; 16];
    model.copy_from_slice(&character_uniforms[96..112]);
    let indexed = character.pack_indexed_shadow_bvh_for_model(&model);
    assert_eq!(
        indexed.first().copied(),
        Some(
            crate::character::bvh::indexed_bvh_query_harness::INDEXED_SHADOW_BVH_TAG
        ),
        "indexed shadow packet must carry production header tag"
    );
    buffers
        .upload_character(device, queue, &indexed)
        .expect("indexed character shadow upload");
    let candidate_frame = render_fixed_orbit_identity(
        device,
        queue,
        &mut candidate,
        buffers,
        frame,
        view,
        options,
        &mut candidate_targets,
        scene,
        textures,
        character,
        character_uniforms,
        surface_shift,
    );
    let hdr_changed = control
        .0
        .chunks_exact(8)
        .zip(candidate_frame.0.chunks_exact(8))
        .filter(|(a, b)| a != b)
        .count();
    let control_hdr = finite_rgba(&control.0, "indexed shadow BVH control HDR");
    let candidate_hdr = finite_rgba(&candidate_frame.0, "indexed shadow BVH candidate HDR");
    assert!(
        control_hdr.iter().any(|pixel| pixel[0] > 0.01),
        "control final HDR must be nontrivial"
    );
    assert!(
        candidate_hdr.iter().any(|pixel| pixel[0] > 0.01),
        "candidate final HDR must be nontrivial"
    );
    assert_eq!(
        control.1, candidate_frame.1,
        "indexed shadow BVH changed primary visibility hashes"
    );
    assert!(
        control.0 == candidate_frame.0,
        "indexed shadow BVH final HDR differs in {hdr_changed} bytes"
    );
    println!(
        "Orbit indexed shadow BVH: primary hashes match; final HDR byte-for-byte (legacyWords={} indexedWords={} hdrBytes={})",
        legacy.len(),
        indexed.len(),
        control.0.len()
    );
    if std::env::var("AIR_ORBIT_INDEXED_SHADOW_BVH_PAIRED").as_deref() == Ok("1") {
        let queries = device.create_query_set(&wgpu::QuerySetDescriptor {
            label: Some("orbit-indexed-shadow-bvh-paired"),
            ty: wgpu::QueryType::Timestamp,
            count: 32,
        });
        let make_buffer = |usage| device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: 256,
            usage,
            mapped_at_creation: false,
        });
        let resolve = make_buffer(wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC);
        let readback = make_buffer(wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ);
        let captured = baseline
            .trace
            .capture_view(device, frame, view, buffers, textures)
            .unwrap();
        let candidate_captured = candidate
            .trace
            .capture_view(device, frame, view, buffers, textures)
            .unwrap();
        for block in 0..4 {
            for (arm, experiment) in FULL_SCENE_ABBA.into_iter().enumerate() {
                let mut encoder = device.create_command_encoder(&Default::default());
                let (active, cap, active_targets, packet) = if experiment {
                    (
                        &candidate,
                        &candidate_captured,
                        &mut candidate_targets,
                        indexed.as_slice(),
                    )
                } else {
                    (
                        &*baseline,
                        &captured,
                        &mut *targets,
                        legacy.as_slice(),
                    )
                };
                buffers
                    .upload_character(device, queue, packet)
                    .expect("paired character shadow upload");
                for sample in 0usize..5 {
                    let slot = (arm * 8 + sample.saturating_sub(1) * 2) as u32;
                    if sample > 0 {
                        encoder.write_timestamp(&queries, slot);
                    }
                    buffers
                        .encode_surface_rebase(device, &mut encoder, surface_shift)
                        .unwrap();
                    active
                        .encode_with_character(
                            device,
                            &mut encoder,
                            cap,
                            active_targets,
                            options,
                            Some(CharacterComposition {
                                pass: &character.pass,
                                uniforms: character_uniforms,
                                materials: textures,
                            }),
                        )
                        .unwrap();
                    if sample > 0 {
                        encoder.write_timestamp(&queries, slot + 1);
                    }
                }
                queue.submit([encoder.finish()]);
            }
            let mut encoder = device.create_command_encoder(&Default::default());
            encoder.resolve_query_set(&queries, 0..32, &resolve, 0);
            encoder.copy_buffer_to_buffer(&resolve, 0, &readback, 0, 256);
            queue.submit([encoder.finish()]);
            let bytes = mapped(device, &readback);
            let samples: Vec<f64> = bytes
                .chunks_exact(16)
                .map(|p| {
                    let start = u64::from_le_bytes(p[..8].try_into().unwrap());
                    let end = u64::from_le_bytes(p[8..].try_into().unwrap());
                    assert!(end > start, "Non-positive indexed shadow BVH paired sample");
                    (end - start) as f64 * f64::from(queue.get_timestamp_period()) / 1e6
                })
                .collect();
            println!(
                "Orbit indexed shadow BVH paired ABBA block={block} wholeGraphMs={samples:?}"
            );
        }
    }
}

fn packaged_orbit_derivative_dir(project_root: &std::path::Path) -> std::path::PathBuf {
    orbit_world_texture_derivative::resolve_derivative_dir(project_root).unwrap_or_else(|| {
        let pinned = project_root.join(PINNED_RELEASE_DERIVATIVE_REL);
        assert!(
            pinned.is_dir() && pinned.join("manifest.json").is_file(),
            "Need packaged {} or pinned {} for PNG arm",
            orbit_world_texture_derivative::PACKAGED_DERIVATIVE_REL,
            PINNED_RELEASE_DERIVATIVE_REL
        );
        pinned
    })
}

fn render_fixed_orbit_identity(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &mut ProFrameGraph,
    buffers: &SceneBuffers,
    frame: &FrameState,
    view: &ViewState,
    options: FrameOptions,
    targets: &mut ProFrameTargets,
    scene: &wgpu::Texture,
    textures: &SceneTextures,
    character: &NativeCharacter,
    character_uniforms: &[f32; 128],
    surface_shift: [f64; 3],
) -> (Vec<u8>, Vec<String>) {
    let captured = graph
        .trace
        .capture_view(device, frame, view, buffers, textures)
        .unwrap();
    let poison = 0x7e01u16
        .to_le_bytes()
        .repeat((WIDTH * HEIGHT * 4) as usize);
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
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut encoder = device.create_command_encoder(&Default::default());
    buffers
        .encode_surface_rebase(device, &mut encoder, surface_shift)
        .unwrap();
    graph
        .encode_with_character(
            device,
            &mut encoder,
            &captured,
            targets,
            options,
            Some(CharacterComposition {
                pass: &character.pass,
                uniforms: character_uniforms,
                materials: textures,
            }),
        )
        .unwrap();
    queue.submit([encoder.finish()]);
    device.poll(wgpu::Maintain::Wait);
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    let output = read_bytes(device, queue, scene, 8);
    let pixels = finite_rgba(&output, "orbit png/jpeg fixed HDR");
    assert!(pixels.iter().any(|pixel| pixel[0] > 0.01));
    let mut primary_hashes = Vec::new();
    for texture in targets.primary.textures() {
        let stride = if texture.format() == wgpu::TextureFormat::Rgba32Float {
            16
        } else {
            8
        };
        let data = read_bytes(device, queue, texture, stride);
        if stride == 16 {
            assert!(data
                .chunks_exact(4)
                .all(|word| f32::from_le_bytes(word.try_into().unwrap()).is_finite()));
        } else {
            finite_rgba(&data, "orbit png/jpeg primary");
        }
        primary_hashes.push(format!("{:x}", Sha256::digest(data)));
    }
    (output, primary_hashes)
}

fn run_orbit_png_jpeg_fixed_frame_compare() {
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
        "Orbit PNG/JPEG adapter: {:?}; compiler={:?}",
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
    let authored = ActiveScene::new(GameSceneKind::Orbit);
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
    let shift = authored.render_origin().sub(camera.pos);
    let surface_shift = [shift.x, shift.y, shift.z];
    buffers.upload(&queue, &scene_gpu.shifted_by(shift.as_f32()));
    let root = crate::gfx::textures::resource_root().unwrap();
    let requirements = SceneTextureRequirements {
        world: true,
        lab_materials: false,
        character: true,
    };
    let derivative_dir = packaged_orbit_derivative_dir(&root);
    let (png_decoded, png_proof) = DecodedSceneTextures::load_for_scene_orbit_derivative_require_hits(
        &root,
        &derivative_dir,
        4096,
        requirements,
    )
    .unwrap();
    png_proof.reject_unless_package_png().unwrap();
    let jpeg_decoded = DecodedSceneTextures::load_for_scene(&root, 4096, requirements).unwrap();
    assert_eq!(
        (png_decoded.ground.width, png_decoded.ground.height, &png_decoded.ground.pixels),
        (jpeg_decoded.ground.width, jpeg_decoded.ground.height, &jpeg_decoded.ground.pixels),
        "CPU ground texels must match between package PNG hit and authored JPEG"
    );
    assert_eq!(
        (png_decoded.night.width, png_decoded.night.height, &png_decoded.night.pixels),
        (jpeg_decoded.night.width, jpeg_decoded.night.height, &jpeg_decoded.night.pixels),
        "CPU night texels must match between package PNG hit and authored JPEG"
    );
    let png_textures = png_decoded.upload(&device, &queue, None).unwrap();
    drop(png_decoded);
    let jpeg_textures = jpeg_decoded.upload(&device, &queue, None).unwrap();
    drop(jpeg_decoded);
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
    frame.character_tri_count = 0.;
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
    let scene = pro_resources::image(
        &device,
        "orbit-png-jpeg-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "orbit-png-jpeg-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let (png_hdr, png_primary) = render_fixed_orbit_identity(
        &device,
        &queue,
        &mut graph,
        &buffers,
        &frame,
        &view,
        options,
        &mut targets,
        &scene,
        &png_textures,
        &character,
        &character_uniforms,
        surface_shift,
    );
    let (jpeg_hdr, jpeg_primary) = render_fixed_orbit_identity(
        &device,
        &queue,
        &mut graph,
        &buffers,
        &frame,
        &view,
        options,
        &mut targets,
        &scene,
        &jpeg_textures,
        &character,
        &character_uniforms,
        surface_shift,
    );
    assert_eq!(png_primary, jpeg_primary, "Primary G-buffers differ PNG vs JPEG");
    assert_eq!(png_hdr, jpeg_hdr, "Scene HDR differs PNG vs JPEG");
    let material = finite_rgba(
        &read_bytes(&device, &queue, &targets.primary.textures()[2], 8),
        "orbit png/jpeg material",
    );
    let ring_pixels = material
        .iter()
        .filter(|pixel| (pixel[2] as u32 & 4) != 0)
        .count();
    assert!(
        ring_pixels > (WIDTH * HEIGHT / 4) as usize,
        "Compare fixture must exercise orbital glass"
    );
    println!(
        "Orbit PNG/JPEG proof={png_proof:?} derivativeDir={} HDRsha256={:x} primarySha256={png_primary:?} ringPixels={ring_pixels}",
        derivative_dir.display(),
        Sha256::digest(&png_hdr),
    );
}

/// Stable geodetic radial camera shared by overview off/on arms (Air +Y north, +Z Greenwich).
fn overview_geodetic_view(
    radial: [f32; 3],
    altitude: f32,
    resolution_width: f32,
    resolution_height: f32,
) -> ViewState {
    let forward = radial.map(|v| -v);
    let right = [1.0, 0.0, 0.0];
    let up = [
        right[1] * forward[2] - right[2] * forward[1],
        right[2] * forward[0] - right[0] * forward[2],
        right[0] * forward[1] - right[1] * forward[0],
    ];
    ViewState {
        orbital_coordinates: None,
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width,
        resolution_height,
        eye_offset_x: 0.0,
        cam_pos: radial.map(|v| v * (6_371_000.0 + altitude)),
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0; 3],
        camera_height: altitude,
        render_origin: [0.0; 3],
        cam_forward: Some(forward),
        cam_right: Some(right),
        cam_up: Some(up),
    }
}

fn overview_poison_targets(
    queue: &wgpu::Queue,
    targets: &crate::gfx::pro_trace::ProTraceTargets,
) {
    let (width, height) = targets.dimensions();
    let pixels = (width * height) as usize;
    for texture in targets.textures() {
        let (bytes, stride) = match texture.format() {
            wgpu::TextureFormat::Rgba32Float => (
                0x7fc00001u32.to_le_bytes().repeat(4 * pixels),
                16u32,
            ),
            wgpu::TextureFormat::Rgba16Float => (
                0x7e01u16.to_le_bytes().repeat(4 * pixels),
                8u32,
            ),
            format => panic!("Unexpected primary format: {format:?}"),
        };
        queue.write_texture(
            texture.as_image_copy(),
            &bytes,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * stride),
                rows_per_image: Some(height),
            },
            texture.size(),
        );
    }
}

fn overview_center_hit(hit: &[u8], width: u32, height: u32) -> [f32; 4] {
    let cx = (width / 2) as usize;
    let cy = (height / 2) as usize;
    let offset = (cy * width as usize + cx) * 16;
    [
        f32::from_le_bytes(hit[offset..offset + 4].try_into().unwrap()),
        f32::from_le_bytes(hit[offset + 4..offset + 8].try_into().unwrap()),
        f32::from_le_bytes(hit[offset + 8..offset + 12].try_into().unwrap()),
        f32::from_le_bytes(hit[offset + 12..offset + 16].try_into().unwrap()),
    ]
}

fn overview_primary_hit(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    trace: &ProTracePass,
    targets: &crate::gfx::pro_trace::ProTraceTargets,
    frame: &FrameState,
    view: &ViewState,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
) -> [f32; 4] {
    overview_poison_targets(queue, targets);
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let captured = trace
        .capture_view(device, frame, view, buffers, textures)
        .expect("overview capture_view requires owned relief buffer");
    let mut encoder = device.create_command_encoder(&Default::default());
    trace.encode(&mut encoder, &captured, targets).unwrap();
    queue.submit([encoder.finish()]);
    device.poll(wgpu::Maintain::Wait);
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "overview primary encode validation"
    );
    let hit = read_bytes(device, queue, &targets.textures()[0], 16);
    assert!(
        hit.chunks_exact(4)
            .all(|word| f32::from_le_bytes(word.try_into().unwrap()).is_finite()),
        "overview primary hit must be finite"
    );
    let (width, height) = targets.dimensions();
    overview_center_hit(&hit, width, height)
}

fn overview_median_p95(costs: &[f64]) -> (f64, f64) {
    let mut sorted = costs.to_vec();
    sorted.sort_by(f64::total_cmp);
    let n = sorted.len();
    assert!(n >= 2, "need at least two GPU primary samples");
    let median = if n % 2 == 0 {
        (sorted[n / 2 - 1] + sorted[n / 2]) * 0.5
    } else {
        sorted[n / 2]
    };
    let p95_index = ((0.95 * n as f64).ceil() as usize).saturating_sub(1);
    (median, sorted[p95_index])
}

/// Timed primary-only cohort: same profile/targets/view; caller toggles publication only.
fn overview_primary_timed_cohort(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    trace: &ProTracePass,
    targets: &crate::gfx::pro_trace::ProTraceTargets,
    frame: &FrameState,
    view: &ViewState,
    buffers: &SceneBuffers,
    textures: &SceneTextures,
    queries: &wgpu::QuerySet,
    resolve: &wgpu::Buffer,
    timings: &wgpu::Buffer,
) -> (Vec<f64>, Vec<u8>, [f32; 4]) {
    let mut costs = Vec::with_capacity(SAMPLES);
    let mut identity: Option<Vec<u8>> = None;
    let mut center = [0.0f32; 4];
    for index in 0..WARMUP + SAMPLES {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        if index >= WARMUP {
            // Readback gaps can idle the GPU; reheat before the timed primary.
            let mut reheat = device.create_command_encoder(&Default::default());
            for _ in 0..REHEAT_FRAMES {
                let captured = trace
                    .capture_view(device, frame, view, buffers, textures)
                    .expect("overview reheat capture");
                trace.encode(&mut reheat, &captured, targets).unwrap();
            }
            queue.submit([reheat.finish()]);
            device.poll(wgpu::Maintain::Wait);
        }
        overview_poison_targets(queue, targets);
        let captured = trace
            .capture_view(device, frame, view, buffers, textures)
            .expect("overview timed capture requires owned relief buffer");
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.write_timestamp(queries, 0);
        trace.encode(&mut encoder, &captured, targets).unwrap();
        encoder.write_timestamp(queries, 1);
        encoder.resolve_query_set(queries, 0..2, resolve, 0);
        encoder.copy_buffer_to_buffer(resolve, 0, timings, 0, 16);
        queue.submit([encoder.finish()]);
        device.poll(wgpu::Maintain::Wait);
        assert!(
            pollster::block_on(device.pop_error_scope()).is_none(),
            "overview timed primary validation"
        );
        let hit = read_bytes(device, queue, &targets.textures()[0], 16);
        assert!(
            hit.chunks_exact(4)
                .all(|word| f32::from_le_bytes(word.try_into().unwrap()).is_finite()),
            "overview timed primary hit must be finite"
        );
        let (width, height) = targets.dimensions();
        let sample_center = overview_center_hit(&hit, width, height);
        assert!(
            sample_center[3] > 0.0,
            "overview timed primary must hit planet at center"
        );
        if let Some(expected) = &identity {
            assert_eq!(
                &hit, expected,
                "overview primary hit identity drifted at sample {index}"
            );
        } else {
            identity = Some(hit.clone());
            center = sample_center;
        }
        if index >= WARMUP {
            let bytes = mapped(device, timings);
            let start = u64::from_le_bytes(bytes[..8].try_into().unwrap());
            let end = u64::from_le_bytes(bytes[8..].try_into().unwrap());
            assert!(end > start, "overview GPU timestamps must advance");
            costs.push((end - start) as f64 * f64::from(queue.get_timestamp_period()) / 1e6);
        }
    }
    (costs, identity.expect("overview timed identity"), center)
}

#[test]
#[ignore = "Opt-in Earth overview primary depth QA; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_EARTH_OVERVIEW_RELIEF_GPU=1; primary-only (no Glass); no other GPU workload"]
fn native_earth_overview_relief_readback_gpu() {
    match std::env::var("AIR_NATIVE_EARTH_OVERVIEW_RELIEF_GPU").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_EARTH_OVERVIEW_RELIEF_GPU=1 for this opt-in primary readback"),
    }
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
        "Earth overview relief adapter: {:?}; compiler={:?}",
        adapter.get_info(),
        setup.compiler_note
    );
    // Primary-only: WorldDryRelief defaults orbitalGeometry→true and would queue Glass
    // labels under full Reflections; this gate never compiles OptionalPasses.
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES,
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let authored = ActiveScene::new(GameSceneKind::Planet);
    assert_eq!(authored.kind(), GameSceneKind::Planet);
    let body_radius = authored.gravity_body_radius_f64();
    let profile = ShaderProfile::for_scene_with_planet_relief_qa(&authored, 0, true);
    assert_eq!(profile, ShaderProfile::WorldDryRelief);
    assert!(profile.capabilities().global_relief);
    let packet = crate::world::default_relief::load_default_relief(body_radius)
        .expect("embedded ETOPO overview packet");
    let words = packet.words();
    let (width, height) = packet.dimensions();
    assert_eq!((width, height), (2160, 1080));
    // Recorded packet heights (same geodetic samples as native_orbit_relief_trace_gpu).
    let north_height = words[7];
    let texel = |x: usize, y: usize| words[BASE_HEADER_FLOATS + y * width + x];
    let equator_height = ((f64::from(texel(width / 2 - 1, height / 2 - 1))
        + f64::from(texel(width / 2, height / 2 - 1)))
        + (f64::from(texel(width / 2 - 1, height / 2)) + f64::from(texel(width / 2, height / 2))))
        * 0.25;
    assert!(
        north_height.abs() > 1.0 || equator_height.abs() > 1.0,
        "ETOPO oracle must be nontrivial for depth delta"
    );

    let scene_activation = 1u64;
    let mut tx = NativeReliefGenerationTransaction::new(&device, body_radius).unwrap();
    tx.stage(
        &device,
        ReliefGenerationRequest {
            generation: 1,
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
            packet: Some(packet.clone()),
        },
    )
    .unwrap();
    // OFF arm: staged but unpublished — owned disabled header (Planet QA commit seam).
    let mut buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.apply_global_relief_publication(tx.snapshot());
    assert!(
        buffers.global_relief_buffer().is_some(),
        "OFF requires owned relief buffer"
    );
    assert!(
        !buffers.global_relief_enabled(),
        "OFF must not publish packet before frame boundary"
    );
    let textures = SceneTextures::minimal(&device, &queue);
    let frame = FrameState {
        gravity_body_radius: body_radius as f32,
        render_width: 1.0,
        render_height: 1.0,
        aperture: 0.0,
        enable_aa: 0.0,
        enable_atmosphere: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };
    let trace = pollster::block_on(ProTracePass::new_for_profile(&device, profile)).unwrap();
    let targets = trace.create_targets(&device, 1, 1).unwrap();
    const ALT_N: f32 = 200_000.0;
    const ALT_E: f32 = 100_000.0;
    const TOL_M: f32 = 20.0;
    let north = overview_geodetic_view([0.0, 1.0, 0.0], ALT_N, 1.0, 1.0);
    let equator = overview_geodetic_view([0.0, 0.0, 1.0], ALT_E, 1.0, 1.0);

    let off_north = overview_primary_hit(
        &device, &queue, &trace, &targets, &frame, &north, &buffers, &textures,
    );
    let off_equator = overview_primary_hit(
        &device, &queue, &trace, &targets, &frame, &equator, &buffers, &textures,
    );
    assert!(off_north[3] > 0.0 && off_equator[3] > 0.0, "OFF must hit sphere");
    assert!(
        (off_north[3] - ALT_N).abs() <= TOL_M,
        "OFF north depth {} vs smooth altitude {ALT_N}",
        off_north[3]
    );
    assert!(
        (off_equator[3] - ALT_E).abs() <= TOL_M,
        "OFF equator depth {} vs smooth altitude {ALT_E}",
        off_equator[3]
    );

    // ON arm: real frame-boundary publish before any overview render.
    let publication = tx
        .publish_frame_boundary(ReliefLiveContext {
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
        })
        .unwrap();
    assert!(
        publication.snapshot.packet.is_some(),
        "publish must retain owned ETOPO packet"
    );
    assert!(
        std::sync::Arc::ptr_eq(publication.snapshot.packet.as_ref().unwrap(), &packet),
        "published packet must be the staged embedded overview"
    );
    buffers.apply_global_relief_publication(publication.snapshot);
    assert!(buffers.global_relief_enabled());

    let on_north = overview_primary_hit(
        &device, &queue, &trace, &targets, &frame, &north, &buffers, &textures,
    );
    let on_equator = overview_primary_hit(
        &device, &queue, &trace, &targets, &frame, &equator, &buffers, &textures,
    );
    let expect_north = ALT_N - north_height;
    let expect_equator = ALT_E - equator_height as f32;
    assert!(on_north[3] > 0.0 && on_equator[3] > 0.0, "ON must hit relief");
    assert!(
        (on_north[3] - expect_north).abs() <= TOL_M,
        "ON north GPU {}m vs ETOPO oracle {expect_north}m",
        on_north[3]
    );
    assert!(
        (on_equator[3] - expect_equator).abs() <= TOL_M,
        "ON equator GPU {}m vs ETOPO oracle {expect_equator}m",
        on_equator[3]
    );

    let delta_north = (off_north[3] - on_north[3]).abs();
    let delta_equator = (off_equator[3] - on_equator[3]).abs();
    assert!(
        delta_north > 1.0 || delta_equator > 1.0,
        "overview toggle must change metric depth over terrain, not only hashes (ΔN={delta_north}, ΔE={delta_equator})"
    );
    assert!(
        (delta_north - north_height.abs()).abs() <= TOL_M
            || (delta_equator - equator_height.abs() as f32).abs() <= TOL_M,
        "depth delta must track recorded ETOPO height (ΔN={delta_north} hN={} ΔE={delta_equator} hE={equator_height})",
        north_height.abs()
    );
    println!(
        "Earth overview primary readback: source={} payload={} northOff={} northOn={} equatorOff={} equatorOn={} hN={} hE={equator_height} ΔN={delta_north} ΔE={delta_equator}",
        packet.source_sha256(),
        packet.payload_sha256(),
        off_north[3],
        on_north[3],
        off_equator[3],
        on_equator[3],
        north_height,
    );
}

#[test]
#[ignore = "Opt-in Earth overview primary GPU bench; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH=1; timestamp-query required; primary-only fixed 640x400; no other GPU workload"]
fn native_earth_overview_relief_bench_gpu() {
    match std::env::var("AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH").as_deref() {
        Ok("1") => {}
        _ => panic!("Set AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH=1 for this opt-in primary bench"),
    }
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
    let timestamp_features =
        wgpu::Features::TIMESTAMP_QUERY | wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS;
    assert!(
        adapter.features().contains(timestamp_features),
        "overview bench requires TIMESTAMP_QUERY and TIMESTAMP_QUERY_INSIDE_ENCODERS"
    );
    println!(
        "Earth overview relief bench adapter: {:?}; compiler={:?}; timestamps=supported",
        adapter.get_info(),
        setup.compiler_note
    );
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
                | timestamp_features,
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let authored = ActiveScene::new(GameSceneKind::Planet);
    let body_radius = authored.gravity_body_radius_f64();
    let profile = ShaderProfile::for_scene_with_planet_relief_qa(&authored, 0, true);
    assert_eq!(profile, ShaderProfile::WorldDryRelief);
    assert!(profile.capabilities().global_relief);
    let packet = crate::world::default_relief::load_default_relief(body_radius)
        .expect("embedded ETOPO overview packet");
    let words = packet.words();
    let (src_w, src_h) = packet.dimensions();
    assert_eq!((src_w, src_h), (2160, 1080));
    let texel = |x: usize, y: usize| words[BASE_HEADER_FLOATS + y * src_w + x];
    let equator_height = ((f64::from(texel(src_w / 2 - 1, src_h / 2 - 1))
        + f64::from(texel(src_w / 2, src_h / 2 - 1)))
        + (f64::from(texel(src_w / 2 - 1, src_h / 2)) + f64::from(texel(src_w / 2, src_h / 2))))
        * 0.25;
    assert!(
        equator_height.abs() > 1.0,
        "ETOPO equator oracle must be nontrivial for depth delta"
    );

    let scene_activation = 1u64;
    let mut tx = NativeReliefGenerationTransaction::new(&device, body_radius).unwrap();
    tx.stage(
        &device,
        ReliefGenerationRequest {
            generation: 1,
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
            packet: Some(packet.clone()),
        },
    )
    .unwrap();
    // Shared resources/resolution both arms; only publication/binding toggles.
    let mut buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.apply_global_relief_publication(tx.snapshot());
    assert!(buffers.global_relief_buffer().is_some());
    assert!(!buffers.global_relief_enabled());
    let textures = SceneTextures::minimal(&device, &queue);
    let frame = FrameState {
        gravity_body_radius: body_radius as f32,
        render_width: WIDTH as f32,
        render_height: HEIGHT as f32,
        aperture: 0.0,
        enable_aa: 0.0,
        enable_atmosphere: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };
    let trace = pollster::block_on(ProTracePass::new_for_profile(&device, profile)).unwrap();
    // Representative fixed frame (same WIDTH/HEIGHT as fixed-scene harness), not 1x1.
    let targets = trace.create_targets(&device, WIDTH, HEIGHT).unwrap();
    const ALT_E: f32 = 100_000.0;
    const TOL_M: f32 = 20.0;
    let view = overview_geodetic_view([0.0, 0.0, 1.0], ALT_E, WIDTH as f32, HEIGHT as f32);
    let queries = device.create_query_set(&wgpu::QuerySetDescriptor {
        label: Some("earth-overview-primary"),
        ty: wgpu::QueryType::Timestamp,
        count: 2,
    });
    let resolve = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("earth-overview-primary-resolve"),
        size: 16,
        usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let timings = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("earth-overview-primary-timings"),
        size: 16,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });

    let (off_costs, off_hit, off_center) = overview_primary_timed_cohort(
        &device, &queue, &trace, &targets, &frame, &view, &buffers, &textures, &queries, &resolve,
        &timings,
    );
    assert_eq!(off_costs.len(), SAMPLES);
    assert!(
        (off_center[3] - ALT_E).abs() <= TOL_M,
        "OFF center depth {} vs smooth altitude {ALT_E}",
        off_center[3]
    );

    let publication = tx
        .publish_frame_boundary(ReliefLiveContext {
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
        })
        .unwrap();
    assert!(publication.snapshot.packet.is_some());
    assert!(std::sync::Arc::ptr_eq(
        publication.snapshot.packet.as_ref().unwrap(),
        &packet
    ));
    buffers.apply_global_relief_publication(publication.snapshot);
    assert!(buffers.global_relief_enabled());

    let (on_costs, on_hit, on_center) = overview_primary_timed_cohort(
        &device, &queue, &trace, &targets, &frame, &view, &buffers, &textures, &queries, &resolve,
        &timings,
    );
    assert_eq!(on_costs.len(), SAMPLES);
    let expect_equator = ALT_E - equator_height as f32;
    assert!(
        (on_center[3] - expect_equator).abs() <= TOL_M,
        "ON center GPU {}m vs ETOPO oracle {expect_equator}m",
        on_center[3]
    );
    let delta = (off_center[3] - on_center[3]).abs();
    assert!(
        delta > 1.0,
        "publication toggle must change metric center depth (Δ={delta})"
    );
    assert!(
        (delta - equator_height.abs() as f32).abs() <= TOL_M,
        "depth delta must track recorded ETOPO height (Δ={delta} hE={equator_height})"
    );
    assert_ne!(
        off_hit, on_hit,
        "OFF/ON primary hit buffers must differ after publication"
    );

    let (off_med, off_p95) = overview_median_p95(&off_costs);
    let (on_med, on_p95) = overview_median_p95(&on_costs);
    println!(
        "Earth overview primary bench: source={} payload={} size={}x{} warmup={} reheat={} samples={} offMedMs={off_med} offP95Ms={off_p95} offMs={off_costs:?} onMedMs={on_med} onP95Ms={on_p95} onMs={on_costs:?} centerOff={} centerOn={} hE={equator_height} Δ={delta} offHitSha256={:x} onHitSha256={:x}",
        packet.source_sha256(),
        packet.payload_sha256(),
        WIDTH,
        HEIGHT,
        WARMUP,
        REHEAT_FRAMES,
        SAMPLES,
        off_center[3],
        on_center[3],
        Sha256::digest(&off_hit),
        Sha256::digest(&on_hit),
    );
}

fn full_scene_stage_medians(samples: &[[f64; 11]]) -> [f64; 11] {
    assert!(!samples.is_empty());
    std::array::from_fn(|column| {
        let mut values: Vec<f64> = samples.iter().map(|row| row[column]).collect();
        values.sort_by(f64::total_cmp);
        let mid = values.len() / 2;
        if values.len() % 2 == 0 {
            (values[mid - 1] + values[mid]) * 0.5
        } else {
            values[mid]
        }
    })
}

fn full_scene_abba_block_pair_deltas(block: &[[f64; 11]; 4]) -> [[f64; 11]; 2] {
    [
        std::array::from_fn(|stage| block[1][stage] - block[0][stage]),
        std::array::from_fn(|stage| block[2][stage] - block[3][stage]),
    ]
}

fn full_scene_abba_paired_stage_medians(blocks: &[[[f64; 11]; 4]]) -> [f64; 11] {
    assert!(!blocks.is_empty());
    std::array::from_fn(|stage| {
        let mut values: Vec<f64> = blocks
            .iter()
            .flat_map(|block| full_scene_abba_block_pair_deltas(block))
            .map(|pair| pair[stage])
            .collect();
        values.sort_by(f64::total_cmp);
        let mid = values.len() / 2;
        if values.len() % 2 == 0 {
            (values[mid - 1] + values[mid]) * 0.5
        } else {
            values[mid]
        }
    })
}

fn full_scene_poison_graph_targets(
    queue: &wgpu::Queue,
    targets: &ProFrameTargets,
    scene: &wgpu::Texture,
) {
    let poison = 0x7e01u16
        .to_le_bytes()
        .repeat((WIDTH * HEIGHT * 4) as usize);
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
}

/// Same authored Earth camera/settings/graph as `run_fixed_frame(Planet)`; arms toggle via
/// cloned relief snapshots after a single `publish_frame_boundary` (no repeated publication).
fn earth_overview_full_scene_timed_cohort(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph: &mut ProFrameGraph,
    buffers: &mut SceneBuffers,
    frame: &FrameState,
    view: &ViewState,
    options: FrameOptions,
    targets: &mut ProFrameTargets,
    scene: &wgpu::Texture,
    textures: &SceneTextures,
    character: &NativeCharacter,
    character_uniforms: &[f32; 128],
    surface_shift: [f64; 3],
    profile: &mut FrameProfile,
    off_snapshot: ReliefSnapshot,
    on_snapshot: ReliefSnapshot,
) -> (
    Vec<[f64; 11]>,
    Vec<[f64; 11]>,
    Vec<[[f64; 11]; 4]>,
    Vec<u8>,
    Vec<u8>,
    Vec<String>,
    Vec<String>,
) {
    let mut off_stages = Vec::with_capacity(SAMPLES / 2);
    let mut on_stages = Vec::with_capacity(SAMPLES / 2);
    let mut abba_blocks = Vec::with_capacity(SAMPLES / 4);
    let mut abba_block: Option<[[f64; 11]; 4]> = None;
    let mut off_hdr: Option<Vec<u8>> = None;
    let mut on_hdr: Option<Vec<u8>> = None;
    let mut off_primary: Option<Vec<String>> = None;
    let mut on_primary: Option<Vec<String>> = None;
    for index in 0..WARMUP + SAMPLES {
        let timed = index >= WARMUP;
        let published = if timed {
            FULL_SCENE_ABBA[(index - WARMUP) % FULL_SCENE_ABBA.len()]
        } else {
            false
        };
        buffers.apply_global_relief_publication(if published {
            on_snapshot.clone()
        } else {
            off_snapshot.clone()
        });
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        if index >= WARMUP {
            let mut reheat = device.create_command_encoder(&Default::default());
            for _ in 0..REHEAT_FRAMES {
                buffers
                    .encode_surface_rebase(device, &mut reheat, surface_shift)
                    .unwrap();
                let captured = graph
                    .trace
                    .capture_view(device, frame, view, buffers, textures)
                    .expect("full-scene reheat capture requires owned relief buffer");
                assert_eq!(
                    captured.requirements().global_relief,
                    published,
                    "reheat capture must reflect publication arm"
                );
                graph
                    .encode_with_character(
                        device,
                        &mut reheat,
                        &captured,
                        targets,
                        options,
                        Some(CharacterComposition {
                            pass: &character.pass,
                            uniforms: character_uniforms,
                            materials: textures,
                        }),
                    )
                    .unwrap();
            }
            queue.submit([reheat.finish()]);
            device.poll(wgpu::Maintain::Wait);
        }
        full_scene_poison_graph_targets(queue, targets, scene);
        let slot = profile
            .begin(device)
            .expect("frame-profile slot for full-scene Earth A/B");
        let captured = graph
            .trace
            .capture_view(device, frame, view, buffers, textures)
            .expect("full-scene timed capture requires owned relief buffer");
        assert_eq!(
            captured.requirements().global_relief,
            published,
            "timed capture must reflect publication arm"
        );
        assert!(
            buffers.global_relief_buffer().is_some(),
            "full-scene Earth A/B requires owned binding-18 relief buffer"
        );
        let mut encoder = device.create_command_encoder(&Default::default());
        profile.stamp(&mut encoder, 0);
        buffers
            .encode_surface_rebase(device, &mut encoder, surface_shift)
            .unwrap();
        graph
            .encode_profiled(
                device,
                &mut encoder,
                &captured,
                targets,
                options,
                Some(CharacterComposition {
                    pass: &character.pass,
                    uniforms: character_uniforms,
                    materials: textures,
                }),
                Some(profile),
            )
            .unwrap();
        profile.stamp(&mut encoder, 10);
        profile.stamp(&mut encoder, 11);
        profile.resolve(&mut encoder, slot);
        queue.submit([encoder.finish()]);
        profile.submitted(
            slot,
            if published {
                "earth-on"
            } else {
                "earth-off"
            },
        );
        let intervals = profile
            .take_submitted_intervals(device, slot)
            .expect("full-scene stage timestamp readback");
        assert!(
            pollster::block_on(device.pop_error_scope()).is_none(),
            "full-scene Earth A/B validation"
        );
        let output = read_bytes(device, queue, scene, 8);
        let pixels = finite_rgba(&output, "full-scene Earth HDR");
        assert!(pixels.iter().any(|pixel| pixel[0] > 0.01));
        let mut primary_hashes = Vec::new();
        for texture in targets.primary.textures() {
            let stride = if texture.format() == wgpu::TextureFormat::Rgba32Float {
                16
            } else {
                8
            };
            let data = read_bytes(device, queue, texture, stride);
            if stride == 16 {
                assert!(data
                    .chunks_exact(4)
                    .all(|word| f32::from_le_bytes(word.try_into().unwrap()).is_finite()));
            } else {
                finite_rgba(&data, "full-scene Earth primary");
            }
            primary_hashes.push(format!("{:x}", Sha256::digest(data)));
        }
        if published {
            if let Some(expected) = &on_hdr {
                assert_eq!(&output, expected, "ON HDR drifted at sample {index}");
            } else {
                on_hdr = Some(output);
            }
            if let Some(expected) = &on_primary {
                assert_eq!(&primary_hashes, expected, "ON primary drifted at sample {index}");
            } else {
                on_primary = Some(primary_hashes);
            }
        } else if timed {
            if let Some(expected) = &off_hdr {
                assert_eq!(&output, expected, "OFF HDR drifted at sample {index}");
            } else {
                off_hdr = Some(output);
            }
            if let Some(expected) = &off_primary {
                assert_eq!(&primary_hashes, expected, "OFF primary drifted at sample {index}");
            } else {
                off_primary = Some(primary_hashes);
            }
        }
        if timed {
            if published {
                on_stages.push(intervals);
            } else {
                off_stages.push(intervals);
            }
            let slot = (index - WARMUP) % 4;
            if slot == 0 {
                abba_block = Some([intervals, [0.; 11], [0.; 11], [0.; 11]]);
            } else if let Some(block) = &mut abba_block {
                block[slot] = intervals;
                if slot == 3 {
                    abba_blocks.push(block.clone());
                    abba_block = None;
                }
            }
        }
    }
    assert_eq!(off_stages.len(), SAMPLES / 2);
    assert_eq!(on_stages.len(), SAMPLES / 2);
    assert_eq!(abba_blocks.len(), SAMPLES / 4);
    (
        off_stages,
        on_stages,
        abba_blocks,
        off_hdr.expect("full-scene OFF HDR identity"),
        on_hdr.expect("full-scene ON HDR identity"),
        off_primary.expect("full-scene OFF primary identity"),
        on_primary.expect("full-scene ON primary identity"),
    )
}

#[test]
#[ignore = "Opt-in full-scene Earth overview A/B; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB=1; FrameProfile stage totals; no other GPU workload"]
fn native_earth_overview_full_scene_ab_gpu() {
    match std::env::var("AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB").as_deref() {
        Ok("1") => {}
        _ => panic!(
            "Set AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB=1 for this opt-in full-scene Earth A/B"
        ),
    }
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
    let features = super::ProTransportPass::required_features()
        | wgpu::Features::TIMESTAMP_QUERY
        | wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS;
    assert!(
        adapter.features().contains(features),
        "full-scene Earth A/B requires transport features plus TIMESTAMP_QUERY(_INSIDE_ENCODERS)"
    );
    println!(
        "Earth overview full-scene A/B adapter: {:?}; compiler={:?}; timestamps=supported",
        adapter.get_info(),
        setup.compiler_note
    );
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: super::ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    // Same authored Earth fixture as native_earth_fixed_frame_gpu (camera/settings/graph).
    let authored = ActiveScene::new(GameSceneKind::Planet);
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
    // Production-equivalent Planet QA profile (not default WorldDry).
    let profile = ShaderProfile::for_scene_with_planet_relief_qa(&authored, scene_gpu.line_light_count, true);
    assert_eq!(profile, ShaderProfile::WorldDryRelief);
    assert!(profile.capabilities().global_relief);
    let options = FrameOptions::from_frame(&frame);
    assert!(
        !options.skip_specular && !options.glossy && !options.indirect && !options.dof,
        "Fixture must retain the ordinary default reflection demand"
    );
    let body_radius = authored.gravity_body_radius_f64();
    let packet = crate::world::default_relief::load_default_relief(body_radius)
        .expect("embedded ETOPO overview packet");
    // Oracle for eligible high-altitude overview consumption (same samples as 1×1 readback).
    let words = packet.words();
    let (src_w, src_h) = packet.dimensions();
    let texel = |x: usize, y: usize| words[BASE_HEADER_FLOATS + y * src_w + x];
    let equator_height = ((f64::from(texel(src_w / 2 - 1, src_h / 2 - 1))
        + f64::from(texel(src_w / 2, src_h / 2 - 1)))
        + (f64::from(texel(src_w / 2 - 1, src_h / 2)) + f64::from(texel(src_w / 2, src_h / 2))))
        * 0.25;
    assert!(
        equator_height.abs() > 1.0,
        "ETOPO equator oracle must be nontrivial for high-altitude depth delta"
    );
    const ALT_E: f32 = 100_000.0;
    const TOL_M: f32 = 20.0;
    let scene_activation = 1u64;
    let mut tx = NativeReliefGenerationTransaction::new(&device, body_radius).unwrap();
    tx.stage(
        &device,
        ReliefGenerationRequest {
            generation: 1,
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
            packet: Some(packet.clone()),
        },
    )
    .unwrap();
    // OFF: staged unpublished disabled header (Planet QA commit seam), same buffers/graph.
    let mut buffers = SceneBuffers::new_with_water_capability(&device, false);
    let off_snapshot = tx.snapshot();
    buffers.apply_global_relief_publication(off_snapshot.clone());
    assert!(
        buffers.global_relief_buffer().is_some(),
        "OFF requires owned relief buffer for WorldDryRelief capture"
    );
    assert!(
        !buffers.global_relief_enabled(),
        "OFF must not publish packet before frame boundary"
    );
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
    frame.character_tri_count = 0.;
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
        "earth-overview-full-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "earth-overview-full-scene-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets = graph.create_targets(&device, &scene, &focus).unwrap();
    let mut frame_profile =
        FrameProfile::new_for_opt_in_qa(&device, &queue).expect("timestamp FrameProfile for A/B");
    // Same WorldDryRelief primary graph: 1×1 geodetic equator depth outside local DEM footprint.
    let depth_targets = graph.trace.create_targets(&device, 1, 1).unwrap();
    let depth_frame = FrameState {
        gravity_body_radius: body_radius as f32,
        render_width: 1.0,
        render_height: 1.0,
        aperture: 0.0,
        enable_aa: 0.0,
        enable_atmosphere: 0.0,
        cloud_layer: [0.0; 4],
        ..Default::default()
    };
    let high_alt = overview_geodetic_view([0.0, 0.0, 1.0], ALT_E, 1.0, 1.0);

    // OFF high-altitude depth before publication (eligible overview view; DEM still uploaded).
    let off_high = overview_primary_hit(
        &device,
        &queue,
        &graph.trace,
        &depth_targets,
        &depth_frame,
        &high_alt,
        &buffers,
        &textures,
    );
    assert!(off_high[3] > 0.0, "OFF high-altitude must hit planet");
    assert!(
        (off_high[3] - ALT_E).abs() <= TOL_M,
        "OFF high-altitude depth {} vs smooth altitude {ALT_E}",
        off_high[3]
    );

    // ON: production-equivalent frame-boundary publish before any further capture.
    let publication = tx
        .publish_frame_boundary(ReliefLiveContext {
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
        })
        .unwrap();
    assert!(
        publication.snapshot.packet.is_some(),
        "publish must retain owned ETOPO packet"
    );
    assert!(
        std::sync::Arc::ptr_eq(publication.snapshot.packet.as_ref().unwrap(), &packet),
        "published packet must be the staged embedded overview"
    );
    let on_epoch = publication.snapshot.binding_epoch;
    let on_snapshot = publication.snapshot.clone();
    buffers.apply_global_relief_publication(publication.snapshot);
    assert!(
        buffers.global_relief_enabled(),
        "ON must publish packet for binding-18 enabled header"
    );
    // Evidence capture_view admits global_relief requirement after publication.
    let bound_probe = graph
        .trace
        .capture_view(&device, &frame, &view, &buffers, &textures)
        .expect("ON capture_view must bind owned published relief");
    assert!(
        bound_probe.requirements().global_relief,
        "ON capture_view requirements must report global_relief bound"
    );
    assert!(
        buffers.global_relief_buffer().is_some(),
        "ON must keep owned relief buffer for binding 18"
    );
    println!(
        "Earth overview full-scene bind evidence: enabled={} bindingEpoch={} source={} payload={}",
        buffers.global_relief_enabled(),
        on_epoch,
        packet.source_sha256(),
        packet.payload_sha256(),
    );
    assert_ne!(
        off_snapshot.binding_epoch, on_snapshot.binding_epoch,
        "single publish must advance binding epoch for ON arm"
    );

    let (
        off_stages,
        on_stages,
        abba_blocks,
        off_hdr,
        on_hdr,
        off_primary,
        on_primary,
    ) = earth_overview_full_scene_timed_cohort(
        &device,
        &queue,
        &mut graph,
        &mut buffers,
        &frame,
        &view,
        options,
        &mut targets,
        &scene,
        &textures,
        &character,
        &character_uniforms,
        surface_shift,
        &mut frame_profile,
        off_snapshot.clone(),
        on_snapshot.clone(),
    );
    assert_eq!(off_stages.len(), SAMPLES / 2);
    assert_eq!(on_stages.len(), SAMPLES / 2);
    assert_eq!(abba_blocks.len(), SAMPLES / 4);
    // Local DEM precedence: ground Ball footprint masks overview (ray-intersections.js),
    // so identical primary G-buffers with overview bound is expected — not a binding defect.
    assert!(
        buffers.terrain_enabled(),
        "full-scene Earth A/B retains authored local DEM upload"
    );
    assert_eq!(
        off_primary, on_primary,
        "local DEM precedence: ground Ball primary G-buffers stay identical with overview bound over DEM footprint"
    );
    // Eligible high-altitude overview consumption on the same primary graph + transaction.
    buffers.apply_global_relief_publication(on_snapshot);
    assert!(buffers.global_relief_enabled());
    let on_high = overview_primary_hit(
        &device,
        &queue,
        &graph.trace,
        &depth_targets,
        &depth_frame,
        &high_alt,
        &buffers,
        &textures,
    );
    let expect_equator = ALT_E - equator_height as f32;
    assert!(on_high[3] > 0.0, "ON high-altitude must hit overview relief");
    assert!(
        (on_high[3] - expect_equator).abs() <= TOL_M,
        "ON high-altitude GPU {}m vs ETOPO oracle {expect_equator}m",
        on_high[3]
    );
    let high_delta = (off_high[3] - on_high[3]).abs();
    assert!(
        high_delta > 1.0,
        "eligible high-altitude overview toggle must change metric depth (Δ={high_delta})"
    );
    assert!(
        (high_delta - equator_height.abs() as f32).abs() <= TOL_M,
        "high-altitude depth delta must track ETOPO (Δ={high_delta} hE={equator_height})"
    );

    // Coverage gates from the ordinary Earth fixed fixture (same camera).
    let material = finite_rgba(
        &read_bytes(&device, &queue, &targets.primary.textures()[2], 8),
        "full-scene Earth material",
    );
    let ring_pixels = material
        .iter()
        .filter(|pixel| (pixel[2] as u32 & 4) != 0)
        .count();
    assert_eq!(ring_pixels, 0, "Ground view must not substitute orbital glass");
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

    let off_med = full_scene_stage_medians(&off_stages);
    let on_med = full_scene_stage_medians(&on_stages);
    let paired_med = full_scene_abba_paired_stage_medians(&abba_blocks);
    let off_sum: f64 = off_med.iter().sum();
    let on_sum: f64 = on_med.iter().sum();
    let paired_sum: f64 = paired_med.iter().sum();
    let stage_pairs: Vec<_> = FULL_SCENE_STAGE_LABELS
        .iter()
        .zip(
            off_med
                .iter()
                .zip(on_med.iter().zip(paired_med.iter())),
        )
        .map(|(label, (off, (on, pair)))| format!("{label}:off={off:.6}:on={on:.6}:pairΔ={pair:.6}"))
        .collect();
    println!(
        "Earth overview full-scene A/B GPU stage totals (median ms, not FPS): order=ABBA size={}x{} warmup={} reheat={} samples={} pairs={} offSumMs={off_sum:.6} onSumMs={on_sum:.6} pairSumMs={paired_sum:.6} stages=[{}] offHdrSha256={:x} onHdrSha256={:x} demPrimaryEqual=true highOff={} highOn={} hE={equator_height} highΔ={high_delta} spherePixels={sphere_pixels} boxPixels={box_pixels} ringPixels={ring_pixels} rawOffStages={off_stages:?} rawOnStages={on_stages:?} rawPairBlocks={abba_blocks:?}",
        WIDTH,
        HEIGHT,
        WARMUP,
        REHEAT_FRAMES,
        SAMPLES,
        abba_blocks.len() * 2,
        stage_pairs.join(", "),
        Sha256::digest(&off_hdr),
        Sha256::digest(&on_hdr),
        off_high[3],
        on_high[3],
    );
}

fn hdr_row_peak_luma(pixels: &[[f32; 4]], width: u32, row: u32) -> f32 {
    let start = row as usize * width as usize;
    pixels[start..start + width as usize]
        .iter()
        .map(|pixel| pixel[0])
        .fold(0., f32::max)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum OverviewCellAbDepthRoi {
    Inapplicable,
    Applicable,
}

#[derive(Clone, Copy, Debug)]
struct OverviewCellAbCameraCase {
    id: &'static str,
    depth_roi: OverviewCellAbDepthRoi,
}

#[derive(Clone, Copy, Debug, Default)]
struct OverviewCellAbDepthReport {
    gained: usize,
    lost: usize,
    shifted: usize,
    max_delta_m: f32,
    bracketed: usize,
    max_residual_m: f64,
    earlier_crossings: usize,
    baseline_finite_hits: usize,
    candidate_finite_hits: usize,
}

const OVERVIEW_CELL_AB_QA_LAT_DEG: f64 = 23.0;
const OVERVIEW_CELL_AB_QA_LON_DEG: f64 = 0.0;

fn overview_cell_ab_camera_cases() -> Vec<OverviewCellAbCameraCase> {
    let selected = std::env::var("AIR_OVERVIEW_CELL_AB_CAMERA_CASE").ok();
    let high_view_legacy = std::env::var("AIR_OVERVIEW_CELL_AB_HIGH_VIEW").as_deref() == Ok("1");
    match selected.as_deref() {
        None if high_view_legacy => vec![OverviewCellAbCameraCase {
            id: "high120",
            depth_roi: OverviewCellAbDepthRoi::Applicable,
        }],
        None => vec![OverviewCellAbCameraCase {
            id: "ball",
            depth_roi: OverviewCellAbDepthRoi::Inapplicable,
        }],
        Some("ball") => vec![OverviewCellAbCameraCase {
            id: "ball",
            depth_roi: OverviewCellAbDepthRoi::Inapplicable,
        }],
        Some("high120") => vec![OverviewCellAbCameraCase {
            id: "high120",
            depth_roi: OverviewCellAbDepthRoi::Applicable,
        }],
        Some("oblique120") => vec![OverviewCellAbCameraCase {
            id: "oblique120",
            depth_roi: OverviewCellAbDepthRoi::Applicable,
        }],
        Some("near_horizon") => vec![OverviewCellAbCameraCase {
            id: "near_horizon",
            depth_roi: OverviewCellAbDepthRoi::Applicable,
        }],
        Some("matrix") => vec![
            OverviewCellAbCameraCase {
                id: "high120",
                depth_roi: OverviewCellAbDepthRoi::Applicable,
            },
            OverviewCellAbCameraCase {
                id: "oblique120",
                depth_roi: OverviewCellAbDepthRoi::Applicable,
            },
            OverviewCellAbCameraCase {
                id: "near_horizon",
                depth_roi: OverviewCellAbDepthRoi::Applicable,
            },
        ],
        Some(other) => panic!(
            "Unknown AIR_OVERVIEW_CELL_AB_CAMERA_CASE={other}; use ball|high120|oblique120|near_horizon|matrix"
        ),
    }
}

fn overview_cell_ab_camera_altitude_m(case_id: &str) -> f64 {
    match case_id {
        "high120" | "oblique120" => 120_000.0,
        "near_horizon" => 2_500.0,
        "ball" => 0.0,
        other => panic!("unhandled overview camera case {other}"),
    }
}

fn apply_overview_cell_ab_camera_case(
    camera: &mut crate::camera::Camera,
    authored: &ActiveScene,
    case: OverviewCellAbCameraCase,
) {
    match case.id {
        "ball" => {}
        "high120" => {
            let center = authored.body_center_world();
            let radius = authored.gravity_body_radius_f64();
            let altitude = overview_cell_ab_camera_altitude_m(case.id);
            let (origin, up, _, _) = crate::math::surface_frame(
                center,
                radius,
                OVERVIEW_CELL_AB_QA_LAT_DEG,
                OVERVIEW_CELL_AB_QA_LON_DEG,
            );
            camera.mode = CameraMode::Free;
            camera.pos = origin.add(up.scale(altitude));
            camera.yaw = 0.0;
            camera.pitch = -(radius / (radius + altitude)).acos().to_degrees();
            camera.roll = 0.0;
        }
        "oblique120" => {
            let center = authored.body_center_world();
            let radius = authored.gravity_body_radius_f64();
            let altitude = overview_cell_ab_camera_altitude_m(case.id);
            let (origin, up, _, _) = crate::math::surface_frame(
                center,
                radius,
                OVERVIEW_CELL_AB_QA_LAT_DEG,
                OVERVIEW_CELL_AB_QA_LON_DEG,
            );
            camera.mode = CameraMode::Free;
            camera.pos = origin.add(up.scale(altitude));
            camera.yaw = 33.0;
            camera.pitch = -28.0;
            camera.roll = 0.0;
        }
        "near_horizon" => {
            let center = authored.body_center_world();
            let radius = authored.gravity_body_radius_f64();
            let altitude = overview_cell_ab_camera_altitude_m(case.id);
            let (origin, up, _, _) = crate::math::surface_frame(
                center,
                radius,
                OVERVIEW_CELL_AB_QA_LAT_DEG,
                OVERVIEW_CELL_AB_QA_LON_DEG,
            );
            camera.mode = CameraMode::Free;
            camera.pos = origin.add(up.scale(altitude));
            camera.yaw = 270.0;
            camera.pitch = -0.85;
            camera.roll = 0.0;
        }
        other => panic!("unhandled overview camera case {other}"),
    }
    if case.id != "ball" {
        println!(
            "Overview ABBA camera case={} lat={} lon={} alt={:.1}m yaw={:.3} pitch={:.3}",
            case.id,
            OVERVIEW_CELL_AB_QA_LAT_DEG,
            OVERVIEW_CELL_AB_QA_LON_DEG,
            overview_cell_ab_camera_altitude_m(case.id),
            camera.yaw,
            camera.pitch,
        );
    }
}

fn earth_overview_interval_shader_timed_cohort(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    graph_baseline: &mut ProFrameGraph,
    graph_candidate: &mut ProFrameGraph,
    buffers: &mut SceneBuffers,
    frame: &FrameState,
    view: &ViewState,
    options: FrameOptions,
    targets_baseline: &mut ProFrameTargets,
    targets_candidate: &mut ProFrameTargets,
    scene: &wgpu::Texture,
    textures: &SceneTextures,
    character: &NativeCharacter,
    character_uniforms: &[f32; 128],
    surface_shift: [f64; 3],
    profile: &mut FrameProfile,
    relief_snapshot: ReliefSnapshot,
    packet: &crate::world::relief_packet::GlobalReliefPacket,
    case_label: &str,
    depth_roi: OverviewCellAbDepthRoi,
) -> (
    Vec<[f64; 11]>,
    Vec<[f64; 11]>,
    Vec<[[f64; 11]; 4]>,
    Vec<u8>,
    Vec<u8>,
    Vec<String>,
    Vec<String>,
    f32,
    f32,
    f32,
    f32,
    Option<OverviewCellAbDepthReport>,
) {
    let mut baseline_stages = Vec::with_capacity(SAMPLES / 2);
    let mut candidate_stages = Vec::with_capacity(SAMPLES / 2);
    let mut abba_blocks = Vec::with_capacity(SAMPLES / 4);
    let mut abba_block: Option<[[f64; 11]; 4]> = None;
    let mut baseline_hdr: Option<Vec<u8>> = None;
    let mut candidate_hdr: Option<Vec<u8>> = None;
    let mut baseline_primary: Option<Vec<String>> = None;
    let mut candidate_primary: Option<Vec<String>> = None;
    let mut baseline_depth = None;
    let classify_depth = std::env::var("AIR_OVERVIEW_CELL_TRACE_AB").as_deref() == Ok("1");
    let roi_applicable = depth_roi == OverviewCellAbDepthRoi::Applicable;
    let mut horizon_baseline = (0f32, 0f32);
    let mut horizon_candidate = (0f32, 0f32);
    let mut depth_report: Option<OverviewCellAbDepthReport> = None;
    for index in 0..WARMUP + SAMPLES {
        let timed = index >= WARMUP;
        let candidate = timed && FULL_SCENE_ABBA[(index - WARMUP) % FULL_SCENE_ABBA.len()];
        let graph: &mut ProFrameGraph = if candidate {
            &mut *graph_candidate
        } else {
            &mut *graph_baseline
        };
        let targets: &mut ProFrameTargets = if candidate {
            &mut *targets_candidate
        } else {
            &mut *targets_baseline
        };
        buffers.apply_global_relief_publication(relief_snapshot.clone());
        assert!(
            buffers.global_relief_enabled(),
            "interval full-scene ABBA requires published overview packet"
        );
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        if index >= WARMUP {
            let mut reheat = device.create_command_encoder(&Default::default());
            for _ in 0..REHEAT_FRAMES {
                buffers
                    .encode_surface_rebase(device, &mut reheat, surface_shift)
                    .unwrap();
                let captured = graph
                    .trace
                    .capture_view(device, frame, view, buffers, textures)
                    .expect("interval shader reheat capture");
                assert!(captured.requirements().global_relief);
                graph
                    .encode_with_character(
                        device,
                        &mut reheat,
                        &captured,
                        targets,
                        options,
                        Some(CharacterComposition {
                            pass: &character.pass,
                            uniforms: character_uniforms,
                            materials: textures,
                        }),
                    )
                    .unwrap();
            }
            queue.submit([reheat.finish()]);
            device.poll(wgpu::Maintain::Wait);
        }
        full_scene_poison_graph_targets(queue, targets, scene);
        let slot = profile
            .begin(device)
            .expect("frame-profile slot for interval shader A/B");
        let captured = graph
            .trace
            .capture_view(device, frame, view, buffers, textures)
            .expect("interval shader timed capture");
        assert!(captured.requirements().global_relief);
        let mut encoder = device.create_command_encoder(&Default::default());
        profile.stamp(&mut encoder, 0);
        buffers
            .encode_surface_rebase(device, &mut encoder, surface_shift)
            .unwrap();
        graph
            .encode_profiled(
                device,
                &mut encoder,
                &captured,
                targets,
                options,
                Some(CharacterComposition {
                    pass: &character.pass,
                    uniforms: character_uniforms,
                    materials: textures,
                }),
                Some(profile),
            )
            .unwrap();
        profile.stamp(&mut encoder, 10);
        profile.stamp(&mut encoder, 11);
        profile.resolve(&mut encoder, slot);
        queue.submit([encoder.finish()]);
        profile.submitted(
            slot,
            if candidate {
                "interval-candidate"
            } else {
                "interval-baseline"
            },
        );
        let intervals = profile
            .take_submitted_intervals(device, slot)
            .expect("interval shader stage timestamp readback");
        assert!(
            pollster::block_on(device.pop_error_scope()).is_none(),
            "interval shader full-scene validation"
        );
        let output = read_bytes(device, queue, scene, 8);
        let pixels = finite_rgba(&output, "interval shader full-scene HDR");
        assert!(pixels.iter().any(|pixel| pixel[0] > 0.01));
        let top = hdr_row_peak_luma(&pixels, WIDTH, 0);
        let bottom = hdr_row_peak_luma(&pixels, WIDTH, HEIGHT - 1);
        let mut primary_hashes = Vec::new();
        for (attachment, texture) in targets.primary.textures().iter().enumerate() {
            let stride = if texture.format() == wgpu::TextureFormat::Rgba32Float {
                16
            } else {
                8
            };
            let data = read_bytes(device, queue, texture, stride);
            if classify_depth && timed && attachment == 0 {
                assert_eq!(stride, 16, "primary normal and metric depth");
                assert_eq!(view.coverage_sample_index, 0);
                let depth: Vec<f32> = data
                    .chunks_exact(16)
                    .map(|p| f32::from_le_bytes(p[12..16].try_into().unwrap()))
                    .collect();
                if candidate {
                    let baseline: &Vec<f32> = baseline_depth.as_ref().expect("ABBA starts with baseline");
                    assert_eq!(baseline.len(), depth.len());
                    let (mut gained, mut lost, mut shifted, mut max_delta) = (0, 0, 0, 0.0f32);
                    let mut max_residual = 0.0f64;
                    let mut bracketed = 0;
                    let mut earlier_crossings = 0;
                    let candidate_finite_hits = depth.iter().filter(|value| value.is_finite() && **value > 0.0).count();
                    for (pixel, (&a, &b)) in baseline.iter().zip(depth.iter()).enumerate() {
                        assert!(a.is_finite() && b.is_finite());
                        match (a > 0.0, b > 0.0) {
                            (false, true) => {
                                gained += 1;
                                let fov = (f64::from(frame.fov).to_radians() * 0.5).tan();
                                let u = (pixel % WIDTH as usize) as f64 + 0.5 - f64::from(WIDTH) * 0.5;
                                let v = f64::from(HEIGHT) * 0.5 - (pixel / WIDTH as usize) as f64 - 0.5;
                                let forward = view.cam_forward.unwrap();
                                let right = view.cam_right.unwrap();
                                let up = view.cam_up.unwrap();
                                let ray: [f64; 3] = std::array::from_fn(|i| {
                                    f64::from(forward[i]) + fov * (u * f64::from(right[i])
                                        + v * f64::from(up[i])) / f64::from(HEIGHT)
                                });
                                let speed = ray[0].hypot(ray[1]).hypot(ray[2]);
                                let dir = ray.map(|axis| axis / speed);
                                let origin: [f64; 3] = std::array::from_fn(|i| {
                                    f64::from(view.cam_pos[i]) - f64::from(view.body_center[i])
                                });
                                let field = |t: f64| {
                                    let [x, y, z] = std::array::from_fn(|i| {
                                        origin[i] + t * dir[i]
                                    });
                                    let r = x.hypot(y).hypot(z);
                                    let lat = (y / r).clamp(-1.0, 1.0).asin().to_degrees();
                                    let lon = x.atan2(z).to_degrees();
                                    r - f64::from(frame.gravity_body_radius) - f64::from(
                                        crate::gfx::orbit_relief_gpu_tests::relief_sample_height_m(packet, lat, lon)
                                    )
                                };
                                let t = f64::from(b);
                                max_residual = max_residual.max(field(t).abs());
                                let residual = [field(t - 200.0), field(t), field(t + 200.0)];
                                let strict = residual[0] > 0.0 && residual[2] <= 0.0;
                                bracketed += usize::from(strict);
                                if roi_applicable && !strict {
                                    println!(
                                        "Overview gained-hit strict-bracket miss: pixel={pixel} tM={t:.3} residualM=[{:.6},{:.6},{:.6}] spanM=400",
                                        residual[0], residual[1], residual[2],
                                    );
                                    const FORWARD_SPAN_M: f64 = 2000.0;
                                    const FORWARD_STEP_M: f64 = 50.0;
                                    let forward_end = t + FORWARD_SPAN_M;
                                    let mut sample_t = t;
                                    let mut prev_field = field(sample_t);
                                    let mut crossing: Option<(f64, f64)> = None;
                                    while sample_t + FORWARD_STEP_M <= forward_end {
                                        let next_t = sample_t + FORWARD_STEP_M;
                                        let next_field = field(next_t);
                                        if prev_field > 0.0 && next_field <= 0.0 {
                                            crossing = Some((sample_t, next_t));
                                            break;
                                        }
                                        prev_field = next_field;
                                        sample_t = next_t;
                                    }
                                    if let Some((mut lo, mut hi)) = crossing {
                                        for _ in 0..40 {
                                            let mid = 0.5 * (lo + hi);
                                            if field(mid) > 0.0 {
                                                lo = mid;
                                            } else {
                                                hi = mid;
                                            }
                                        }
                                        let root_t = 0.5 * (lo + hi);
                                        println!(
                                            "Overview gained-hit strict-bracket miss: pixel={pixel} forwardCpuRoot offsetM={:.6} rootM={:.3} spanM=2000 stepM=50",
                                            root_t - t,
                                            root_t,
                                        );
                                    } else {
                                        println!(
                                            "Overview gained-hit strict-bracket miss: pixel={pixel} forwardCpuRoot noCrossingObserved spanM=2000 stepM=50",
                                        );
                                    }
                                }
                                let outer = f64::from(frame.gravity_body_radius) + f64::from(packet.words()[5]) + 2.0;
                                let along = (0..3).map(|i| origin[i] * dir[i]).sum::<f64>();
                                let c = origin.iter().map(|axis| axis * axis).sum::<f64>() - outer * outer;
                                let disc = along * along - c;
                                if roi_applicable {
                                    assert!(disc >= 0.0, "gained hit must enter ETOPO envelope");
                                }
                                let mut sample = (-along - disc.sqrt()).max(0.0);
                                while sample < t - 200.0 {
                                    if field(sample) <= 0.0 {
                                        earlier_crossings += 1;
                                        break;
                                    }
                                    sample += 50.0;
                                }
                            }
                            (true, false) => lost += 1,
                            (true, true) => {
                                let delta = (a - b).abs();
                                shifted += usize::from(delta > 0.0);
                                max_delta = max_delta.max(delta);
                            }
                            _ => {}
                        }
                    }
                    let baseline_finite_hits = baseline.iter().filter(|value| value.is_finite() && **value > 0.0).count();
                    let roi_tag = if roi_applicable {
                        "Applicable"
                    } else {
                        "Inapplicable"
                    };
                    println!(
                        "Overview cell trace case={case_label} arm=candidate depthRoi={roi_tag} gained={gained} lost={lost} shifted={shifted} maxDeltaM={max_delta:.3} baselineFiniteHits={baseline_finite_hits} candidateFiniteHits={candidate_finite_hits}"
                    );
                    println!(
                        "Overview cell trace case={case_label} arm=candidate depthRoi={roi_tag} gainedHitCpuEtopo bracketed={bracketed}/{gained} spanM=400 maxResidualM={max_residual:.3} earlierCrossings={earlier_crossings} stepM=50"
                    );
                    if roi_applicable {
                        assert_eq!(lost, 0, "overview cell trace candidate must not lose primary hits");
                        if gained > 0 {
                            assert_eq!(
                                bracketed, gained,
                                "every gained hit must be bracketed by the CPU ETOPO oracle"
                            );
                        }
                    }
                    depth_report = Some(OverviewCellAbDepthReport {
                        gained,
                        lost,
                        shifted,
                        max_delta_m: max_delta,
                        bracketed,
                        max_residual_m: max_residual,
                        earlier_crossings,
                        baseline_finite_hits,
                        candidate_finite_hits,
                    });
                } else if candidate_primary.is_none() {
                    let baseline_finite_hits =
                        depth.iter().filter(|value| value.is_finite() && **value > 0.0).count();
                    let roi_tag = if roi_applicable {
                        "Applicable"
                    } else {
                        "Inapplicable"
                    };
                    println!(
                        "Overview cell trace case={case_label} arm=baseline depthRoi={roi_tag} finitePrimaryHits={baseline_finite_hits}"
                    );
                    baseline_depth = Some(depth);
                }
            }
            if stride != 16 {
                finite_rgba(&data, "interval shader full-scene primary");
            }
            primary_hashes.push(format!("{:x}", Sha256::digest(data)));
        }
        if candidate {
            if let Some(expected) = &candidate_hdr {
                assert_eq!(&output, expected, "candidate HDR drifted at sample {index}");
            } else {
                candidate_hdr = Some(output.clone());
                horizon_candidate = (top, bottom);
            }
            if let Some(expected) = &candidate_primary {
                assert_eq!(&primary_hashes, expected, "candidate primary drifted at {index}");
            } else {
                candidate_primary = Some(primary_hashes);
            }
        } else if timed {
            if let Some(expected) = &baseline_hdr {
                assert_eq!(&output, expected, "baseline HDR drifted at sample {index}");
            } else {
                baseline_hdr = Some(output);
                horizon_baseline = (top, bottom);
            }
            if let Some(expected) = &baseline_primary {
                assert_eq!(&primary_hashes, expected, "baseline primary drifted at {index}");
            } else {
                baseline_primary = Some(primary_hashes);
            }
        }
        if timed {
            if candidate {
                candidate_stages.push(intervals);
            } else {
                baseline_stages.push(intervals);
            }
            let slot = (index - WARMUP) % 4;
            if slot == 0 {
                abba_block = Some([intervals, [0.; 11], [0.; 11], [0.; 11]]);
            } else if let Some(block) = &mut abba_block {
                block[slot] = intervals;
                if slot == 3 {
                    abba_blocks.push(block.clone());
                    abba_block = None;
                }
            }
        }
    }
    assert_eq!(baseline_stages.len(), SAMPLES / 2);
    assert_eq!(candidate_stages.len(), SAMPLES / 2);
    assert_eq!(abba_blocks.len(), SAMPLES / 4);
    (
        baseline_stages,
        candidate_stages,
        abba_blocks,
        baseline_hdr.expect("baseline HDR identity"),
        candidate_hdr.expect("candidate HDR identity"),
        baseline_primary.expect("baseline primary identity"),
        candidate_primary.expect("candidate primary identity"),
        horizon_baseline.0,
        horizon_baseline.1,
        horizon_candidate.0,
        horizon_candidate.1,
        depth_report,
    )
}

#[test]
#[ignore = "Opt-in interval shader full-scene Vulkan ABBA; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB=1; AIR_OVERVIEW_CELL_TRACE_AB=1 optional trace-only; AIR_OVERVIEW_CELL_AB_CAMERA_CASE=high120|oblique120|near_horizon|matrix|ball; AIR_OVERVIEW_CELL_AB_HIGH_VIEW=1 legacy high120; Direct+Atmosphere substitution only; published overview packet; not FPS"]
fn native_global_positive_field_interval_full_scene_ab_gpu() {
    match std::env::var("AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB").as_deref() {
        Ok("1") => {}
        _ => panic!(
            "Set AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB=1 for interval full-scene ABBA"
        ),
    }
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
    let authored = ActiveScene::new(GameSceneKind::Planet);
    let player = GamePlayer::new(&authored)
        .unwrap()
        .expect("Real authored scene player");
    let snapshot = player.snapshot();
    let camera_cases = overview_cell_ab_camera_cases();
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&authored, &Settings::default());
    frame.time = 12.5;
    frame.render_width = WIDTH as f32;
    frame.render_height = HEIGHT as f32;
    let scene_gpu = authored.to_gpu();
    frame.sphere_count = scene_gpu.sphere_count as f32;
    frame.box_count = scene_gpu.box_count as f32;
    frame.line_light_count = scene_gpu.line_light_count as f32;
    let profile = ShaderProfile::for_scene_with_planet_relief_qa(&authored, scene_gpu.line_light_count, true);
    assert_eq!(profile, ShaderProfile::WorldDryRelief);
    let options = FrameOptions::from_frame(&frame);
    let body_radius = authored.gravity_body_radius_f64();
    let packet = crate::world::default_relief::load_default_relief(body_radius).unwrap();
    assert_eq!(packet.words()[0], 1.0, "embedded ETOPO must be overview v1");
    let scene_activation = 1u64;
    let mut tx = NativeReliefGenerationTransaction::new(&device, body_radius).unwrap();
    tx.stage(
        &device,
        ReliefGenerationRequest {
            generation: 1,
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
            packet: Some(packet.clone()),
        },
    )
    .unwrap();
    let publication = tx
        .publish_frame_boundary(ReliefLiveContext {
            scene: GameSceneKind::Planet,
            body_radius,
            scene_activation,
        })
        .unwrap();
    let relief_snapshot = publication.snapshot.clone();
    let mut buffers = SceneBuffers::new_with_water_capability(&device, false);
    buffers.apply_global_relief_publication(publication.snapshot);
    assert!(buffers.global_relief_enabled());
    if let ActiveScene::Planet(p) = &authored {
        if let Some(terrain) = p.terrain_packet() {
            buffers.upload_terrain(&device, &queue, terrain).unwrap();
        }
    }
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
    let progress = ShaderProgress::default();
    let mut graph_baseline = pollster::block_on(ProFrameGraph::new_for_interval_shader_qa(
        &device,
        include_str!("../../shaders/generated/qa/global-positive-field-interval-direct-prepare-baseline.wgsl"),
        include_str!("../../shaders/generated/qa/global-positive-field-interval-atmosphere-baseline.wgsl"),
        &progress,
    ))
    .unwrap();
    let cell_ab = std::env::var("AIR_OVERVIEW_CELL_TRACE_AB").as_deref() == Ok("1");
    let sky_ab = std::env::var("AIR_SPECULAR_COOPERATIVE_SKY_AB").as_deref() == Ok("1");
    assert!(!(cell_ab && sky_ab), "select only one shader substitution");
    let mut graph_candidate = pollster::block_on(ProFrameGraph::new_for_interval_shader_qa(
        &device,
        if cell_ab || sky_ab {
            include_str!("../../shaders/generated/qa/global-positive-field-interval-direct-prepare-baseline.wgsl")
        } else {
            include_str!("../../shaders/generated/qa/global-positive-field-interval-direct-prepare-candidate.wgsl")
        },
        if cell_ab || sky_ab {
            include_str!("../../shaders/generated/qa/global-positive-field-interval-atmosphere-baseline.wgsl")
        } else {
            include_str!("../../shaders/generated/qa/global-positive-field-interval-atmosphere-candidate.wgsl")
        },
        &progress,
    ))
    .unwrap();
    if cell_ab {
        let source = include_str!("../../shaders/generated/qa/global-positive-field-interval-baseline.wgsl");
        let candidate = include_str!("../../shaders/generated/qa/overview-relief-cell-trace.wgsl");
        graph_baseline.trace = pollster::block_on(ProTracePass::new_for_qa_trace_wgsl(&device, source)).unwrap();
        graph_candidate.trace = pollster::block_on(ProTracePass::new_for_qa_trace_wgsl(&device, candidate)).unwrap();
    }
    for (candidate, graph) in [&mut graph_baseline, &mut graph_candidate].into_iter().enumerate() {
        let passes = if sky_ab && candidate == 1 {
            OptionalPasses::Reflections {
                glass: profile.primary_transmission().then(|| pollster::block_on(
                    ProTransportPass::new_reporting(&device, profile, TransportKind::Glass, &progress)
                ).unwrap()),
                specular: pollster::block_on(
                    ProTransportPass::new_for_qa_cooperative_specular(&device, &progress)
                ).unwrap(),
            }
        } else {
            pollster::block_on(OptionalPasses::compile(
                &device,
                profile,
                OptionalKind::Reflections,
                &progress,
            ))
            .unwrap()
        };
        graph.attach(passes);
    }
    let scene = pro_resources::image(
        &device,
        "interval-full-scene",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let focus = pro_resources::image(
        &device,
        "interval-full-scene-focus",
        WIDTH,
        HEIGHT,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();
    let mut targets_baseline = graph_baseline
        .create_targets(&device, &scene, &focus)
        .unwrap();
    let mut targets_candidate = graph_candidate
        .create_targets(&device, &scene, &focus)
        .unwrap();
    for camera_case in &camera_cases {
        let mut camera = authored.default_camera();
        camera.mode = CameraMode::Ball;
        camera.follow_player(player.position, snapshot.character.up, &authored);
        apply_overview_cell_ab_camera_case(&mut camera, &authored, *camera_case);
        let basis = camera.basis_for_scene(&authored);
        let shift = authored.render_origin().sub(camera.pos);
        let surface_shift = [shift.x, shift.y, shift.z];
        buffers.upload(&queue, &scene_gpu.shifted_by(shift.as_f32()));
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
        frame.character_tri_count = 0.;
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
        let mut frame_profile =
            FrameProfile::new_for_opt_in_qa(&device, &queue).expect("timestamp FrameProfile for interval ABBA");
        let (
            baseline_stages,
            candidate_stages,
            abba_blocks,
            baseline_hdr,
            candidate_hdr,
            baseline_primary,
            candidate_primary,
            base_top,
            base_bottom,
            cand_top,
            cand_bottom,
            depth_report,
        ) = earth_overview_interval_shader_timed_cohort(
            &device,
            &queue,
            &mut graph_baseline,
            &mut graph_candidate,
            &mut buffers,
            &frame,
            &view,
            options,
            &mut targets_baseline,
            &mut targets_candidate,
            &scene,
            &textures,
            &character,
            &character_uniforms,
            surface_shift,
            &mut frame_profile,
            relief_snapshot.clone(),
            &packet,
            camera_case.id,
            camera_case.depth_roi,
        );
        let primary_equal = baseline_primary == candidate_primary;
        if !cell_ab {
            assert!(primary_equal, "shared production trace: primary G-buffers must match across shader arms");
        } else {
            println!(
                "Overview cell trace-only ABBA case={}: primaryEqual={primary_equal}",
                camera_case.id
            );
        }
        let baseline_med = full_scene_stage_medians(&baseline_stages);
        let candidate_med = full_scene_stage_medians(&candidate_stages);
        let paired_med = full_scene_abba_paired_stage_medians(&abba_blocks);
        let stage_pairs: Vec<_> = FULL_SCENE_STAGE_LABELS
            .iter()
            .enumerate()
            .zip(
                baseline_med
                    .iter()
                    .zip(candidate_med.iter().zip(paired_med.iter())),
            )
            .map(|((index, label), (base, (cand, pair)))| {
                format!("{label}:base={base:.6}:cand={cand:.6}:pairΔ={pair:.6}:substituted={}",
                    substituted = if cell_ab { index == 0 } else if sky_ab { index == 3 } else { index == 1 || index == 6 })
            })
            .collect();
        let hdr_equal = baseline_hdr == candidate_hdr;
        if sky_ab {
            let baseline = finite_rgba(&baseline_hdr, "scalar sky HDR");
            let candidate = finite_rgba(&candidate_hdr, "cooperative sky HDR");
            let mut changed = 0;
            let mut max_delta = 0.0f32;
            for (a, b) in baseline.iter().zip(&candidate) {
                let delta = (0..3).map(|i| (a[i] - b[i]).abs()).fold(0.0f32, f32::max);
                changed += usize::from(delta > 0.0);
                max_delta = max_delta.max(delta);
            }
            println!(
                "Cooperative Specular sky HDR case={}: changedPixels={changed} maxRgbDelta={max_delta}",
                camera_case.id
            );
        }
        let depth_roi_tag = match camera_case.depth_roi {
            OverviewCellAbDepthRoi::Applicable => "Applicable",
            OverviewCellAbDepthRoi::Inapplicable => "Inapplicable",
        };
        let depth_summary = depth_report
            .map(|report| {
                format!(
                    "gained={} lost={} shifted={} bracketed={}/{}",
                    report.gained, report.lost, report.shifted, report.bracketed, report.gained
                )
            })
            .unwrap_or_else(|| "depthCompare=skipped".to_string());
        println!(
            "Earth overview interval shader full-scene ABBA case={} depthRoi={depth_roi_tag} depthSummary={depth_summary} (median ms, not FPS): order=ABBA size={}x{} warmup={} reheat={} samples={} pairs={} packet=published overview-v1 primaryEqual={primary_equal} hdrEqual={} horizonBaseTop={base_top:.4} horizonBaseBottom={base_bottom:.4} horizonCandTop={cand_top:.4} horizonCandBottom={cand_bottom:.4} tracePairΔMs={:.6} stages=[{}] baseHdrSha256={:x} candHdrSha256={:x}",
            camera_case.id,
            WIDTH,
            HEIGHT,
            WARMUP,
            REHEAT_FRAMES,
            SAMPLES,
            abba_blocks.len() * 2,
            hdr_equal,
            paired_med[0],
            stage_pairs.join(", "),
            Sha256::digest(&baseline_hdr),
            Sha256::digest(&candidate_hdr),
        );
    }
}
