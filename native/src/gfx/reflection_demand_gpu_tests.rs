//! WorldDry must retain primary ring transmission when Specular has no demand.
#[cfg(test)]
mod transmission_admission_tests {
    use super::super::{
        compile_primary_glass_admission, optional_schedule_chain, reflection_optional_demand,
        FrameOptions, OptionalKind, ProFrameGraph, ShaderProfile, ShaderProgress,
    };
    use crate::gfx::shader_progress::ProgressiveLaunchPolicy;
    use crate::{
        gfx::uniforms::FrameState,
        scene::{ActiveScene, GameSceneKind, PlanetScene},
    };

    fn ordinary_reflection_frame(enabled: bool) -> FrameState {
        FrameState {
            enable_reflections: if enabled { 1. } else { 0. },
            reflection_blur_method: 0.,
            render_solver_mode: 0.,
            line_light_count: 0.,
            ..Default::default()
        }
    }

    fn queue_reflection_stage_ids(admit_primary_glass: bool) -> Vec<String> {
        let progress = ShaderProgress::default();
        ProFrameGraph::queue_progress_with_admission(
            ShaderProfile::WorldDry,
            Some(OptionalKind::Reflections),
            admit_primary_glass,
            &progress,
            ProgressiveLaunchPolicy::DISABLED,
        )
        .unwrap();
        progress.rows().into_iter().map(|r| r.id).collect()
    }

    #[test]
    fn rocket_qa_on_queues_specular_not_glass_flag_off_baseline_unchanged() {
        let scene = ActiveScene::new(GameSceneKind::Rocket);
        assert_eq!(
            ShaderProfile::for_scene(&scene, scene.to_gpu().line_light_count),
            ShaderProfile::WorldDry
        );
        let authored = scene.authored_primary_transmission().unwrap();
        assert!(!authored, "ordinary Rocket has no ray-scene.js ring/water producers");
        assert!(!compile_primary_glass_admission(true, GameSceneKind::Rocket, ShaderProfile::WorldDry, authored));
        assert!(compile_primary_glass_admission(false, GameSceneKind::Rocket, ShaderProfile::WorldDry, authored));
        let off = FrameOptions::from_frame(&ordinary_reflection_frame(false));
        assert!(off.needs_reflection_pipelines(ShaderProfile::WorldDry));
        assert_eq!(
            optional_schedule_chain(off, ShaderProfile::WorldDry, |_| false, &[]),
            Some(OptionalKind::Reflections),
            "WorldDry retains primary-transmission Reflections demand with specular off"
        );
        assert!(!reflection_optional_demand(
            off,
            ShaderProfile::WorldDry,
            true,
            false,
        ));
        assert!(reflection_optional_demand(
            off,
            ShaderProfile::WorldDry,
            false,
            true,
        ));

        let on = FrameOptions::from_frame(&ordinary_reflection_frame(true));
        assert!(on.needs_reflection_pipelines(ShaderProfile::WorldDry));
        assert_eq!(
            optional_schedule_chain(on, ShaderProfile::WorldDry, |_| false, &[]),
            Some(OptionalKind::Reflections)
        );
        assert!(reflection_optional_demand(
            on,
            ShaderProfile::WorldDry,
            true,
            false,
        ));

        let qa_ids = queue_reflection_stage_ids(compile_primary_glass_admission(
            true,
            GameSceneKind::Rocket,
            ShaderProfile::WorldDry,
            authored,
        ));
        assert!(!qa_ids.iter().any(|id| id.starts_with("glass")), "{qa_ids:?}");
        assert!(qa_ids.iter().any(|id| id.starts_with("specular")));

        let baseline_ids = queue_reflection_stage_ids(compile_primary_glass_admission(
            false,
            GameSceneKind::Rocket,
            ShaderProfile::WorldDry,
            authored,
        ));
        assert!(baseline_ids.iter().any(|id| id.starts_with("glass")), "{baseline_ids:?}");
        assert_ne!(qa_ids, baseline_ids);
    }

    #[test]
    fn orbit_and_lake_retain_glass_under_qa_incoming_geometry_uses_full_path() {
        for kind in [GameSceneKind::Orbit, GameSceneKind::Lake] {
            let scene = ActiveScene::new(kind);
            let profile = ShaderProfile::for_scene(&scene, scene.to_gpu().line_light_count);
            let authored = scene.authored_primary_transmission().unwrap();
            assert!(authored, "{kind:?}");
            assert!(compile_primary_glass_admission(true, kind, profile, authored));
            assert!(compile_primary_glass_admission(false, kind, profile, authored));
            let progress = ShaderProgress::default();
            ProFrameGraph::queue_progress_with_admission(
                profile,
                Some(OptionalKind::Reflections),
                compile_primary_glass_admission(false, kind, profile, authored),
                &progress,
                ProgressiveLaunchPolicy::DISABLED,
            )
            .unwrap();
            let ids: Vec<_> = progress.rows().into_iter().map(|r| r.id).collect();
            assert!(ids.iter().any(|id| id.starts_with("glass")), "{kind:?} {ids:?}");
        }

        let mut planet = PlanetScene::default_spawn();
        planet.rocket = true;
        planet.ring = PlanetScene::orbit_spawn().ring;
        let rocket_ring = ActiveScene::Planet(planet);
        assert_eq!(rocket_ring.kind(), GameSceneKind::Rocket);
        let authored = rocket_ring.authored_primary_transmission().unwrap();
        assert!(authored);
        let profile = ShaderProfile::for_scene(&rocket_ring, rocket_ring.to_gpu().line_light_count);
        assert!(compile_primary_glass_admission(true, GameSceneKind::Rocket, profile, authored));
        let progress = ShaderProgress::default();
        ProFrameGraph::queue_progress_with_admission(
            profile,
            Some(OptionalKind::Reflections),
            compile_primary_glass_admission(true, GameSceneKind::Rocket, profile, authored),
            &progress,
            ProgressiveLaunchPolicy::DISABLED,
        )
        .unwrap();
        let ids: Vec<_> = progress.rows().into_iter().map(|r| r.id).collect();
        assert!(ids.iter().any(|id| id.starts_with("glass")), "{ids:?}");
    }
}

use super::{
    gpu_tests::{finite_rgba, read_bytes},
    lake_gpu_tests::gpu,
    *,
};
use crate::{
    camera::CameraMode,
    gfx::{
        native_rigid::NativeRigid,
        scene_buffers::SceneBuffers,
        textures::{DecodedSceneTextures, SceneTextureRequirements, SceneTextures},
        uniforms::{OrbitalCoordinates, ViewState},
    },
    math::Vec3,
    scene::{
        pack_scene_gpu, rocket_authoring::{RocketAuthoring, RocketFrame},
        ActiveScene, GameSceneKind, SphereInstance,
    },
    settings::Settings,
};

fn rocket_pad_pose() -> RocketFrame {
    let authored = RocketAuthoring::shared();
    let state: [f64; 20] = authored
        .flight()
        .unwrap()
        .snapshot()
        .unwrap()
        .try_into()
        .expect("Rocket snapshot ABI");
    RocketFrame {
        state,
        columns: [
            authored.right,
            authored.forward,
            [
                -authored.up[0],
                -authored.up[1],
                -authored.up[2],
            ],
        ],
        seconds: 0.,
        fuel_kg: authored
            .components
            .chunks_exact(6)
            .map(|c| c[2])
            .sum(),
        plume_particles: Vec::new(),
    }
}

#[test]
#[ignore = "Explicit production WorldDry reflection-demand GPU gate; AIR_GPU_BACKEND required"]
fn native_world_dry_reflection_demand_gpu() {
    const WIDTH: u32 = 17;
    const HEIGHT: u32 = 13;
    const CENTER: usize = (HEIGHT / 2 * WIDTH + WIDTH / 2) as usize;
    let (device, queue) = gpu();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let scene = ActiveScene::new(GameSceneKind::Orbit);
    let ActiveScene::Planet(p) = &scene else {
        unreachable!()
    };
    let ring = p.ring.as_ref().expect("Authentic Orbit must own a ring");
    assert_eq!(ring.tube_radius, 125.);
    let eye = p.render_origin;
    let forward = Vec3::body_up(eye, p.body_center);
    let right = forward.cross(Vec3::new(0., 1., 0.)).normalize();
    let up = right.cross(forward).normalize();
    let emitter_distance = 2. * ring.tube_radius + 20.;
    let emitter_radius = 12.;
    let emitter = SphereInstance {
        center: forward.scale(emitter_distance).as_f32(),
        radius: emitter_radius as f32,
        color: [0.8, 0.4, 0.2],
        emission: 2.,
        reflectivity: 0.,
        roughness: 0.,
    };
    let camera = ViewState {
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
        cam_up: Some(up.as_f32()),
    };
    let textures = SceneTextures::minimal(&device, &queue);
    let buffers = SceneBuffers::new_with_water_capability(&device, false);
    let progress = ShaderProgress::default();
    let mut graph = pollster::block_on(ProFrameGraph::new(
        &device,
        ShaderProfile::WorldDry,
        &progress,
    ))
    .unwrap();
    graph.attach(
        pollster::block_on(OptionalPasses::compile_with_admission(
            &device,
            ShaderProfile::WorldDry,
            OptionalKind::Reflections,
            true,
            &progress,
        ))
        .unwrap(),
    );
    let image = |label| {
        pro_resources::image(
            &device,
            label,
            WIDTH,
            HEIGHT,
            wgpu::TextureFormat::Rgba16Float,
        )
        .unwrap()
    };
    let color = image("world-dry-demand-color");
    let focus = image("world-dry-demand-focus");
    let mut targets = graph.create_targets(&device, &color, &focus).unwrap();
    assert!(
        pollster::block_on(device.pop_error_scope()).is_none(),
        "WorldDry reflection-demand setup validation"
    );

    struct Capture {
        color: Vec<u8>,
        focus: Vec<u8>,
        glass: Vec<u8>,
        specular: Vec<u8>,
        flags: Vec<u8>,
        hit0: Vec<u8>,
    }
    let poison = 0x7e01u16.to_le_bytes().repeat((WIDTH * HEIGHT * 4) as usize);
    let render = |has_emitter: bool, bypass: bool, targets: &mut ProFrameTargets| {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let packet = if has_emitter {
            pack_scene_gpu(std::slice::from_ref(&emitter), &[], &[])
        } else {
            pack_scene_gpu(&[], &[], &[])
        };
        buffers.upload(&queue, &packet);
        let frame = FrameState {
            fov: 5.,
            render_width: WIDTH as f32,
            render_height: HEIGHT as f32,
            sphere_count: packet.sphere_count as f32,
            gravity_body_radius: p.body_radius as f32,
            enable_reflections: 0.,
            reflection_blur_method: 0.,
            render_solver_mode: 0.,
            enable_smart_reflections: 0.,
            enable_sun: 0.,
            enable_atmosphere: 0.,
            cloud_layer: [0.; 4],
            enable_aa: 0.,
            aperture: 0.,
            dof_mode: 0.,
            glow_strength: 0.,
            enable_lens_ghosts: 0.,
            enable_lens_streak: 0.,
            time: 12.5,
            ..Default::default()
        };
        let options = if bypass {
            let options = FrameOptions::from_frame(&frame);
            assert!(options.skip_specular && !options.glossy && !options.indirect && !options.dof);
            options
        } else {
            // Independent old full graph, under the same OFF uniforms.
            FrameOptions::default()
        };
        if bypass {
            let reflection = targets.reflection.as_ref().unwrap();
            for texture in [
                reflection.specular.output(),
                reflection.glass.as_ref().unwrap().output(),
            ] {
                queue.write_texture(
                    texture.as_image_copy(),
                    &poison,
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(WIDTH * 8),
                        rows_per_image: Some(HEIGHT),
                    },
                    texture.size(),
                );
                assert_eq!(read_bytes(&device, &queue, texture, 8), poison);
            }
        }
        let view = graph
            .trace()
            .capture_view(&device, &frame, &camera, &buffers, &textures)
            .unwrap();
        let mut encoder = device.create_command_encoder(&Default::default());
        graph
            .encode(&device, &mut encoder, &view, targets, options)
            .unwrap();
        queue.submit([encoder.finish()]);
        let reflection = targets.reflection.as_ref().unwrap();
        let capture = Capture {
            color: read_bytes(&device, &queue, &color, 8),
            focus: read_bytes(&device, &queue, &focus, 8),
            glass: read_bytes(
                &device,
                &queue,
                reflection.glass.as_ref().unwrap().output(),
                8,
            ),
            specular: read_bytes(&device, &queue, reflection.specular.output(), 8),
            flags: read_bytes(&device, &queue, &targets.primary.textures()[2], 8),
            hit0: read_bytes(&device, &queue, &targets.primary.textures()[0], 16),
        };
        assert!(
            pollster::block_on(device.pop_error_scope()).is_none(),
            "WorldDry GPU validation: emitter={has_emitter}, bypass={bypass}"
        );
        finite_rgba(&capture.color, "WorldDry color");
        finite_rgba(&capture.focus, "WorldDry focus");
        finite_rgba(&capture.glass, "WorldDry Glass (must overwrite poison)");
        if !bypass {
            finite_rgba(&capture.specular, "WorldDry full Specular");
        }
        capture
    };

    let reference = render(true, false, &mut targets);
    let flags = finite_rgba(&reference.flags, "actual Orbit primary flags");
    assert_eq!(flags.len(), (WIDTH * HEIGHT) as usize);
    let is_ring = |pixel: &[f32; 4]| (pixel[2] as u32 & 4) != 0;
    assert!(
        is_ring(&flags[CENTER]),
        "Center primary must hit the ring, not the emitter"
    );
    assert!(flags.iter().any(is_ring), "Missing primary ring coverage");
    let distance_offset = CENTER * 16 + 12;
    let primary_distance = f32::from_le_bytes(
        reference.hit0[distance_offset..distance_offset + 4]
            .try_into()
            .unwrap(),
    );
    assert!(
        primary_distance.is_finite()
            && primary_distance > 0.
            && f64::from(primary_distance) < emitter_distance - emitter_radius,
        "Ring shell must precede the entire emissive sphere: {primary_distance}"
    );
    for repeat in 0..2 {
        let off = render(true, true, &mut targets);
        assert_eq!(
            off.color, reference.color,
            "OFF {repeat}: all RGBA16F color bytes"
        );
        assert_eq!(off.focus, reference.focus, "OFF {repeat}: all focus bytes");
        assert_eq!(off.flags, reference.flags, "OFF {repeat}: primary coverage");
        assert_eq!(
            off.glass, reference.glass,
            "OFF {repeat}: primary Glass changed"
        );
        assert_eq!(
            off.specular, poison,
            "OFF {repeat}: Specular must remain untouched"
        );
    }

    let absent = render(false, false, &mut targets);
    let original_pixels = finite_rgba(&reference.color, "emitter full reference");
    let absent_pixels = finite_rgba(&absent.color, "emitter removed full control");
    let absent_flags = finite_rgba(&absent.flags, "emitter removed primary flags");
    assert!(
        is_ring(&absent_flags[CENTER]),
        "Removal control must still hit the ring"
    );
    assert_ne!(
        absent.color, reference.color,
        "Emitter removal must change the image"
    );
    let intensity = |pixel: [f32; 4]| pixel[..3].iter().sum::<f32>();
    assert!(
        intensity(original_pixels[CENTER]) > intensity(absent_pixels[CENTER]) + 0.1,
        "Primary ring transmission must show the behind-shell emitter: {:?} vs {:?}",
        original_pixels[CENTER],
        absent_pixels[CENTER]
    );
    let restored = render(true, false, &mut targets);
    assert_eq!(restored.color, reference.color, "Full emitter recovery color");
    assert_eq!(restored.focus, reference.focus, "Full emitter recovery focus");
    assert_eq!(
        restored.flags, reference.flags,
        "Full emitter recovery primary flags"
    );
    assert_eq!(restored.glass, reference.glass, "Full emitter recovery Glass");
    assert_eq!(
        restored.specular, reference.specular,
        "Full emitter recovery Specular"
    );
    println!("WorldDry demand: {} ring pixels; shell distance {primary_distance}; all{} color/focus/Glass bytes match twice; Specular poison untouched; emitter {:?} -> {:?}; full recovery passed",
        flags.iter().filter(|pixel| is_ring(pixel)).count(), reference.color.len(),
        original_pixels[CENTER], absent_pixels[CENTER]);
}

#[test]
#[ignore = "Fixed Rocket pad HDR Glass+Specular vs Specular-only; AIR_GPU_BACKEND=vulkan|dx12; no other GPU workload"]
fn native_rocket_pad_transmission_admission_hdr_ab() {
    const WIDTH: u32 = 320;
    const HEIGHT: u32 = 200;
    const CENTER: usize = (HEIGHT / 2 * WIDTH + WIDTH / 2) as usize;
    let (device, queue) = gpu();
    let authored_scene = ActiveScene::new(GameSceneKind::Rocket);
    assert!(!authored_scene.authored_primary_transmission().unwrap());
    let profile =
        ShaderProfile::for_scene(&authored_scene, authored_scene.to_gpu().line_light_count);
    assert_eq!(profile, ShaderProfile::WorldDry);
    let mut camera = authored_scene.default_camera();
    camera.mode = CameraMode::Ball;
    let basis = camera.basis_for_scene(&authored_scene);
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&authored_scene, &Settings::default());
    frame.enable_reflections = 1.;
    frame.time = 12.5;
    frame.render_width = WIDTH as f32;
    frame.render_height = HEIGHT as f32;
    let scene_gpu = authored_scene.to_gpu();
    frame.sphere_count = scene_gpu.sphere_count as f32;
    frame.box_count = scene_gpu.box_count as f32;
    frame.line_light_count = scene_gpu.line_light_count as f32;
    let options = FrameOptions::from_frame(&frame);
    assert!(
        options.encode_specular(false),
        "Fixture must exercise the canonical specular reflection demand"
    );
    let mut buffers =
        SceneBuffers::new_with_water_capability(&device, profile.capabilities().primary_water);
    if let ActiveScene::Planet(planet) = &authored_scene {
        if let Some(terrain) = planet.terrain_packet() {
            buffers.upload_terrain(&device, &queue, terrain).unwrap();
        }
    }
    let shift = authored_scene.render_origin().sub(camera.pos);
    buffers.upload(&queue, &scene_gpu.shifted_by(shift.as_f32()));
    let assets = crate::gfx::textures::resource_root().unwrap();
    let decoded = DecodedSceneTextures::load_for_scene(
        &assets,
        4096,
        SceneTextureRequirements {
            world: true,
            lab_materials: false,
            character: false,
        },
    )
    .unwrap();
    let textures = decoded.upload(&device, &queue, None).unwrap();
    drop(decoded);
    let pose = rocket_pad_pose();
    let rigid = pollster::block_on(NativeRigid::load(
        &device,
        &queue,
        &RocketAuthoring::shared().render,
    ))
    .unwrap();
    let rigid_frame = rigid
        .prepare(&pose, &camera, &authored_scene, &frame, WIDTH, HEIGHT, true)
        .unwrap();
    let view = ViewState {
        orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
            camera.pos.sub(authored_scene.body_center_world()),
            authored_scene.gravity_body_radius_f64(),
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
        body_center: authored_scene.body_center_at(camera.pos),
        camera_height: camera.height_above_surface(&authored_scene),
        render_origin: camera.pos.as_f32(),
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
    };
    let poison = 0x7e01u16.to_le_bytes().repeat((WIDTH * HEIGHT * 4) as usize);
    let surface_shift = [shift.x, shift.y, shift.z];

    struct PadCapture {
        color: Vec<u8>,
        specular: Vec<u8>,
        glass: Option<Vec<u8>>,
    }

    assert_eq!(
        compile_primary_glass_admission(true, GameSceneKind::Rocket, profile, false),
        false,
    );
    assert!(compile_primary_glass_admission(
        false,
        GameSceneKind::Rocket,
        profile,
        false,
    ));

    let render = |admit_primary_glass: bool| -> PadCapture {
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let progress = ShaderProgress::default();
        let mut graph =
            pollster::block_on(ProFrameGraph::new(&device, profile, &progress)).unwrap();
        graph.attach(
            pollster::block_on(OptionalPasses::compile_with_admission(
                &device,
                profile,
                OptionalKind::Reflections,
                admit_primary_glass,
                &progress,
            ))
            .unwrap(),
        );
        let color = pro_resources::image(
            &device,
            if admit_primary_glass {
                "rocket-pad-hdr-full"
            } else {
                "rocket-pad-hdr-specular-only"
            },
            WIDTH,
            HEIGHT,
            wgpu::TextureFormat::Rgba16Float,
        )
        .unwrap();
        let focus = pro_resources::image(
            &device,
            "rocket-pad-hdr-focus",
            WIDTH,
            HEIGHT,
            wgpu::TextureFormat::Rgba16Float,
        )
        .unwrap();
        let mut targets = graph.create_targets(&device, &color, &focus).unwrap();
        let captured = graph
            .trace()
            .capture_view(&device, &frame, &view, &buffers, &textures)
            .unwrap();
        queue.write_texture(
            color.as_image_copy(),
            &poison,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(WIDTH * 8),
                rows_per_image: Some(HEIGHT),
            },
            color.size(),
        );
        if let Some(reflection) = targets.reflection.as_ref() {
            queue.write_texture(
                reflection.specular.output().as_image_copy(),
                &poison,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(WIDTH * 8),
                    rows_per_image: Some(HEIGHT),
                },
                reflection.specular.output().size(),
            );
            if let Some(glass) = reflection.glass.as_ref() {
                queue.write_texture(
                    glass.output().as_image_copy(),
                    &poison,
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(WIDTH * 8),
                        rows_per_image: Some(HEIGHT),
                    },
                    glass.output().size(),
                );
            }
        }
        let mut encoder = device.create_command_encoder(&Default::default());
        buffers
            .encode_surface_rebase(&device, &mut encoder, surface_shift)
            .unwrap();
        graph
            .encode_scene_profiled(
                &device,
                &mut encoder,
                &captured,
                &mut targets,
                options,
                None,
                Some(RigidComposition {
                    pass: &rigid.pass,
                    frame: &rigid_frame,
                    color: &rigid.color,
                    sampler: &rigid.sampler,
                    plume: None,
                }),
                None,
            )
            .unwrap();
        queue.submit([encoder.finish()]);
        let reflection = targets.reflection.as_ref().unwrap();
        let capture = PadCapture {
            color: read_bytes(&device, &queue, &color, 8),
            specular: read_bytes(&device, &queue, reflection.specular.output(), 8),
            glass: reflection
                .glass
                .as_ref()
                .map(|g| read_bytes(&device, &queue, g.output(), 8)),
        };
        finite_rgba(&capture.color, "Rocket pad HDR color");
        finite_rgba(&capture.specular, "Rocket pad Specular");
        assert!(
            pollster::block_on(device.pop_error_scope()).is_none(),
            "Rocket pad HDR validation admit_primary_glass={admit_primary_glass}"
        );
        assert_ne!(
            capture.specular, poison,
            "Specular must execute when reflections are enabled"
        );
        if let Some(glass) = &capture.glass {
            finite_rgba(glass, "Rocket pad Glass");
            assert_ne!(*glass, poison, "Glass must execute when admitted");
        }
        capture
    };

    let full_a = render(true);
    let specular_only = render(false);
    let full_recovery = render(true);
    let color_pixels = finite_rgba(&full_a.color, "Rocket pad full cohort center");
    let intensity = |pixel: &[f32; 4]| pixel[..3].iter().sum::<f32>();
    assert!(
        intensity(&color_pixels[CENTER]) > 0.05,
        "Authored pad view must produce nontrivial HDR: {:?}",
        color_pixels[CENTER]
    );
    assert!(
        color_pixels.iter().any(|pixel| intensity(pixel) > 0.1),
        "Rocket pad HDR must cover more than a single pixel"
    );
    assert_eq!(
        full_a.color, full_recovery.color,
        "A recovery must match the first full Glass+Specular HDR frame"
    );
    let hdr_equal = full_a.color == specular_only.color;
    let diff_bytes = full_a
        .color
        .iter()
        .zip(specular_only.color.iter())
        .filter(|(a, b)| a != b)
        .count();
    if hdr_equal {
        println!(
            "Rocket pad HDR parity: Glass+Specular equals Specular-only for ordinary Rocket ({} bytes); specular buffers differ={}",
            full_a.color.len(),
            full_a.specular != specular_only.specular,
        );
    } else {
        assert!(
            diff_bytes > 0 && diff_bytes < full_a.color.len(),
            "Glass+Specular vs Specular-only must differ tightly, not wholesale: {diff_bytes}/{} bytes",
            full_a.color.len()
        );
        println!(
            "Rocket pad HDR difference: {diff_bytes}/{} RGBA16F bytes between cohorts",
            full_a.color.len()
        );
    }
    if full_a.specular == specular_only.specular {
        println!("Rocket pad Specular buffers identical across Glass+Specular vs Specular-only compile");
    } else {
        let specular_diff = full_a
            .specular
            .iter()
            .zip(specular_only.specular.iter())
            .filter(|(a, b)| a != b)
            .count();
        println!("Rocket pad Specular byte differences: {specular_diff}/{}", full_a.specular.len());
    }
}
