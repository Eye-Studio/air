//! Opt-in fixed authored scene replay through production owners, not display FPS.
use super::gpu_tests::{finite_rgba, read_bytes};
use super::*;
use crate::gfx::{
    native_character::NativeCharacter,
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
};
use sha2::{Digest, Sha256};

const WIDTH: u32 = 640;
const HEIGHT: u32 = 400;

const ETOPO_HORIZON_FOV: f32 = 24.;

fn position_etopo_horizon_camera(camera: &mut crate::camera::Camera, scene: &ActiveScene) {
    let up = crate::math::Vec3::body_up(scene.render_origin(), scene.body_center_world());
    camera.mode = CameraMode::Free;
    camera.pos = scene.render_origin().add(up.scale(250.));
    camera.yaw = 90.;
    camera.pitch = -3.;
}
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

#[cfg(feature = "native-jolt")]
#[test]
#[ignore = "requires matching QA horizon hit0 captures and AIR_QA_FINE_WINDOW"]
fn etopo_horizon_recovered_pixels_match_cpu() {
    let read = |key| std::fs::read(std::env::var_os(key).unwrap()).unwrap();
    let baseline = read("AIR_QA_HORIZON_BASE");
    let candidate = read("AIR_QA_HORIZON_CANDIDATE");
    let size = (WIDTH * HEIGHT * 16) as usize;
    assert_eq!(baseline.len(), size);
    assert_eq!(candidate.len(), size);
    let depth = |data: &[u8], i: usize| {
        f32::from_le_bytes(data[i * 16 + 12..i * 16 + 16].try_into().unwrap())
    };
    let root = std::path::PathBuf::from(std::env::var_os("AIR_QA_FINE_WINDOW").unwrap());
    let planet = crate::scene::PlanetScene::etopo_qa_spawn_with_fine("23,-179.999", Some(&root)).unwrap();
    let window = planet.prepared_fine_relief().unwrap().clone();
    let scene = ActiveScene::Planet(planet);
    let mut camera = scene.default_camera();
    position_etopo_horizon_camera(&mut camera, &scene);
    let basis = camera.basis_for_scene(&scene);
    let scale = (f64::from(ETOPO_HORIZON_FOV).to_radians() * 0.5).tan();
    let origin = camera.pos.sub(scene.body_center_world());
    let radius = scene.gravity_body_radius_f64();
    let ray = |x: u32, y: u32| {
        let u = (f64::from(x) + 0.5 - f64::from(WIDTH) * 0.5) / f64::from(HEIGHT);
        let v = (f64::from(HEIGHT) * 0.5 - f64::from(y) - 0.5) / f64::from(HEIGHT);
        basis.forward.add(basis.right.scale(u * scale)).add(basis.up.scale(v * scale)).normalize()
    };
    let field_at = |dir: crate::math::Vec3, distance| {
        let p = origin.add(dir.scale(distance));
        let lat = p.y.atan2(p.x.hypot(p.z)).to_degrees();
        let lon = p.x.atan2(p.z).to_degrees();
        p.length() - radius - window.height_at(lat, lon).unwrap()
    };
    let mut recovered = 0;
    let mut lost = 0;
    let mut coverage_residual = 0.0_f64;
    for y in 0..HEIGHT {
        for x in 0..WIDTH {
            let i = (y * WIDTH + x) as usize;
            let before = depth(&baseline, i);
            let after = depth(&candidate, i);
            if before < 0. && after > 0. {
                coverage_residual = coverage_residual.max(field_at(ray(x, y), f64::from(after)).abs());
                recovered += 1;
            } else if before > 0. && after < 0. {
                lost += 1;
            }
        }
    }
    assert_eq!(lost, 0, "the candidate lost previously resolved pixels");
    assert!(recovered > 0 && coverage_residual < 0.15,
        "invalid recovered surface: count={recovered}, radial residual={coverage_residual:.4}m");
    println!("ETOPO horizon CPU coverage: recovered={recovered}, lost={lost}, residual={coverage_residual:.4}m");
    let mut max_residual = 0.0_f64;
    let mut max_root_error = 0.0_f64;
    let mut count = 0;
    for x in (8..WIDTH).step_by(19) {
        let hits: Vec<_> = (0..HEIGHT).filter(|y| {
            let i = (*y * WIDTH + x) as usize;
            depth(&baseline, i) < 0. && depth(&candidate, i) > 0.
        }).collect();
        if hits.len() < 3 { continue; }
        for y in [hits[1], hits[hits.len() / 2], hits[hits.len() - 2]] {
            let i = (y * WIDTH + x) as usize;
            let t = f64::from(depth(&candidate, i));
            let dir = ray(x, y);
            let field = |distance| field_at(dir, distance);
            let mut hi = (1..=12_500).map(|k| f64::from(k) * 8.)
                .find(|&d| field(d) <= 0.).unwrap_or_else(|| panic!("CPU missed recovered pixel {x},{y}, GPU={t}m"));
            let mut lo = hi - 8.;
            for _ in 0..28 {
                let mid = (lo + hi) * 0.5;
                if field(mid) <= 0. { hi = mid; } else { lo = mid; }
            }
            let residual = field(t).abs();
            let root_error = (t - hi).abs();
            assert!(residual < 0.10 && root_error < 2., "pixel {x},{y}: residual={residual}m, GPU={t}m, CPU={hi}m");
            max_residual = max_residual.max(residual);
            max_root_error = max_root_error.max(root_error);
            count += 1;
        }
    }
    assert!(count >= 90, "recovered band is not adequately covered");
    println!("ETOPO horizon CPU: samples={count}, residual={max_residual:.4}m, root error={max_root_error:.4}m");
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
    let orbit_dx12_nodebug = std::env::var("AIR_QA_ORBIT_DX12_NODEBUG").as_deref() == Ok("1");
    if orbit_dx12_nodebug && (kind != GameSceneKind::Orbit || backend != wgpu::Backends::DX12) {
        panic!("AIR_QA_ORBIT_DX12_NODEBUG=1 requires Orbit and AIR_GPU_BACKEND=dx12");
    }
    let mut instance_descriptor = wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    };
    if orbit_dx12_nodebug {
        instance_descriptor.flags.remove(wgpu::InstanceFlags::DEBUG);
    }
    let setup = crate::gfx::instance::configure_descriptor(instance_descriptor).unwrap();
    assert!(!setup.legacy_fallback);
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .unwrap();
    println!(
        "Fixed {label} instanceFlags={:?} adapter: {:?}; compiler={:?}",
        setup.descriptor.flags,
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
    #[cfg(feature = "native-jolt")]
    let sky_capture = if kind == GameSceneKind::Planet {
        std::env::var_os("AIR_QA_ETOPO_HDR_CAPTURE")
    } else {
        None
    };
    #[cfg(not(feature = "native-jolt"))]
    let sky_capture: Option<std::ffi::OsString> = None;
    let horizon = sky_capture.is_some() && std::env::var("AIR_QA_ETOPO_HDR_HORIZON").as_deref() == Ok("1");
    let authored = if sky_capture.is_some() {
        #[cfg(feature = "native-jolt")]
        {
            let fine = horizon.then(|| std::path::PathBuf::from(std::env::var_os("AIR_QA_FINE_WINDOW").unwrap()));
            let tiles = (!horizon).then(|| std::env::var_os("AIR_QA_ETOPO60_ROOT"))
                .flatten().map(std::path::PathBuf::from);
            let site = if horizon { "23,-179.999" } else if tiles.is_some() {
                "22.499,179.999"
            } else { "23,179.999" };
            ActiveScene::Planet(crate::scene::PlanetScene::etopo_qa_spawn_with_tiles(
                site, fine.as_deref(), tiles.as_deref(),
            ).unwrap())
        }
        #[cfg(not(feature = "native-jolt"))]
        unreachable!()
    } else {
        ActiveScene::new(kind)
    };
    let player = GamePlayer::new(&authored)
        .unwrap()
        .expect("Real authored scene player");
    let snapshot = player.snapshot();
    let mut camera = authored.default_camera();
    camera.mode = CameraMode::Ball;
    camera.follow_player(player.position, snapshot.character.up, &authored);
    if horizon {
        position_etopo_horizon_camera(&mut camera, &authored);
    }
    let basis = camera.basis_for_scene(&authored);
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&authored, &Settings::default());
    if horizon {
        assert!(camera.render_altitude(&authored) < -5_000.);
        assert!((basis.forward.dot(snapshot.character.up) + 3.0_f64.to_radians().sin()).abs() < 0.0001);
        frame.fov = ETOPO_HORIZON_FOV;
    }
    let trace_counts = std::env::var("AIR_QA_ATMOSPHERE_TRACE_COUNTS").as_deref() == Ok("1");
    let mut require_bright_output = !trace_counts;
    if sky_capture.is_some() && (!trace_counts || std::env::var_os("AIR_QA_SUN_ELEVATION").is_some()) {
        let elevation = std::env::var("AIR_QA_SUN_ELEVATION").unwrap().parse::<f64>().unwrap();
        assert!(elevation.is_finite() && elevation.abs() <= 90.);
        require_bright_output = !trace_counts && elevation >= 0.0;
        let elevation = elevation.to_radians();
        let up = snapshot.character.up;
        let tangent = basis.forward.sub(up.scale(basis.forward.dot(up))).normalize();
        frame.sun_dir = tangent.scale(elevation.cos()).add(up.scale(elevation.sin())).as_f32();
    }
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
    let fine = match &authored {
        ActiveScene::Planet(p) => p.prepared_fine_relief(),
        _ => None,
    };
    let mut buffers = if let Some(fine) = fine {
        SceneBuffers::new_with_fine_relief(&device, fine).unwrap()
    } else if let Some(packet) = &packet {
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
        camera_height: camera.render_altitude(&authored),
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
        .trace()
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
    let iterations = if sky_capture.is_some() { WARMUP + 1 } else { WARMUP + SAMPLES };
    for index in 0..iterations {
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
                (!trace_counts).then_some(CharacterComposition {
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
        if require_bright_output {
            assert!(pixels.iter().any(|pixel| pixel[0] > 0.01));
        }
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
    if let Some(path) = sky_capture {
        if trace_counts {
            let image = targets.diagnostic_images()[1].1;
            let rgb = finite_rgba(&read_bytes(&device, &queue, image, 8), "atmosphere trace counts");
            let mut query_total = 0_u64;
            let mut step_total = 0_u64;
            let mut inside_total = 0_u64;
            let mut cap_total = 0_u64;
            let mut touched = 0;
            let mut bands = [0_u64; 8];
            let mut peak = 0;
            let mut max_queries = 0_f32;
            for (i, [queries, steps, inside, caps]) in rgb.into_iter().enumerate() {
                assert!(
                    [queries, steps, inside, caps].into_iter().all(|v| v >= 0. && v.fract() == 0.)
                        && steps < 2048. && inside <= steps && caps <= queries,
                    "invalid or not exactly representable atmosphere counters at pixel {i}: {queries}/{steps}/{inside}/{caps}"
                );
                let steps = steps as u32;
                touched += usize::from(queries > 0.);
                query_total += queries as u64;
                step_total += u64::from(steps);
                inside_total += inside as u64;
                cap_total += caps as u64;
                bands[i / (WIDTH as usize * HEIGHT as usize / 8)] += u64::from(steps);
                peak = peak.max(steps);
                max_queries = max_queries.max(queries);
            }
            assert!(query_total > 0 && step_total > 0, "missing atmosphere iteration telemetry");
            println!("ETOPO atmosphere trace: pixels={touched} queries={query_total} steps={step_total} inside={inside_total} caps={cap_total} max_queries={max_queries} peak_steps={peak} bands={bands:?}");
            return;
        }
        let hit_data = read_bytes(&device, &queue, &targets.primary.textures()[0], 16);
        let sky_count = hit_data.chunks_exact(16).filter(|sample|
            f32::from_le_bytes(sample[12..16].try_into().unwrap()) < 0.).count();
        assert!(sky_count > 100, "ETOPO capture must exercise primary sky misses");
        let hdr = expected.unwrap();
        println!("ETOPO HDR: sky={sky_count} sha256={:x}", Sha256::digest(&hdr));
        let path = std::path::PathBuf::from(path);
        std::fs::write(&path, hdr).unwrap();
        if horizon {
            std::fs::write(path.with_extension("hit0.rgba32f"), hit_data).unwrap();
        }
        if std::env::var("AIR_QA_ETOPO_HDR_DAY_SWEEP").as_deref() == Ok("1") {
            let original_sun = frame.sun_dir;
            let up = snapshot.character.up;
            let tangent = basis.forward.sub(up.scale(basis.forward.dot(up))).normalize();
            for degrees in [15_i32, 45] {
                let angle = f64::from(degrees).to_radians();
                frame.sun_dir = tangent.scale(angle.cos()).add(up.scale(angle.sin())).as_f32();
                let uniforms = character.prepare(
                    &queue, f64::from(frame.time), &camera, &authored, &frame,
                    WIDTH, HEIGHT, true, Some(&snapshot.character), Some(&snapshot.spheres),
                ).unwrap();
                let (hdr, _) = render_fixed_orbit_identity(
                    &device, &queue, &mut graph, &buffers, &frame, &view, options,
                    &mut targets, &scene, &textures, &character, &uniforms, surface_shift,
                );
                println!("ETOPO HDR sun {degrees:+}: sha256={:x}", Sha256::digest(&hdr));
                std::fs::write(path.with_extension(format!("sun-{degrees}.rgba16f")), hdr).unwrap();
            }
            frame.sun_dir = original_sun;
        }
        let exposure_turn = std::env::var("AIR_QA_ETOPO_HDR_EXPOSURE_TURN").as_deref() == Ok("1");
        if exposure_turn || std::env::var("AIR_QA_ETOPO_HDR_TURN").as_deref() == Ok("1") {
            let cases: &[(f64, f32)] = if exposure_turn {
                &[(-8., 0.25), (8., 0.25), (-8., 4.), (8., 4.)]
            } else {
                &[(-12., 1.), (-8., 1.), (-4., 1.), (4., 1.), (8., 1.), (12., 1.)]
            };
            for (i, &(yaw, exposure)) in cases.iter().enumerate() {
                if exposure_turn {
                    frame.exposure = exposure;
                }
                let mut turned_camera = camera.clone();
                turned_camera.yaw += yaw;
                let turned_basis = turned_camera.basis_for_scene(&authored);
                let turned = ViewState {
                    cam_yaw: turned_camera.yaw as f32,
                    cam_forward: Some(turned_basis.forward.as_f32()),
                    cam_right: Some(turned_basis.right.as_f32()),
                    cam_up: Some(turned_basis.up.as_f32()),
                    ..view
                };
                let uniforms = character.prepare(
                    &queue, f64::from(frame.time), &turned_camera, &authored, &frame,
                    WIDTH, HEIGHT, true, Some(&snapshot.character), Some(&snapshot.spheres),
                ).unwrap();
                let pixels = render_fixed_orbit_identity(
                    &device, &queue, &mut graph, &buffers, &frame, &turned, options,
                    &mut targets, &scene, &textures, &character, &uniforms, surface_shift,
                );
                println!("ETOPO HDR turn {yaw:+}, exposure {}: sha256={:x}", frame.exposure, Sha256::digest(&pixels.0));
                let label = if exposure_turn { "exposure-turn" } else { "turn" };
                std::fs::write(path.with_extension(format!("{label}-{i}.rgba16f")), pixels.0).unwrap();
            }
        }
        return;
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
    println!("Fixed {label} instanceFlags={:?} source={} payload={} camera={:?} basis={:?} time={} ringPixels={} HDRsha256={} warmup={} reheat={} samples={} wholeGraphMs={costs:?}",
        setup.descriptor.flags,
        packet.as_ref().map_or("none", |p| p.source_sha256()), packet.as_ref().map_or("none", |p| p.payload_sha256()), camera.pos, basis.forward, frame.time,
        ring_pixels, digest, WARMUP, REHEAT_FRAMES, SAMPLES);
    costs.sort_by(f64::total_cmp);
    println!(
        "Fixed {label} whole graph medianMs={}",
        (costs[7] + costs[8]) * 0.5
    );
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
        .trace()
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
        camera_height: camera.render_altitude(&authored),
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
