//! Ordinary Orbit must retain primary ring transmission when Specular has no demand.
use super::{
    gpu_tests::{finite_rgba, read_bytes},
    lake_gpu_tests::gpu,
    *,
};
use crate::{
    gfx::{
        scene_buffers::SceneBuffers,
        textures::SceneTextures,
        uniforms::{OrbitalCoordinates, ViewState},
    },
    math::Vec3,
    scene::{pack_scene_gpu, ActiveScene, GameSceneKind, SphereInstance},
};

#[test]
#[ignore = "Explicit production Orbit reflection-demand GPU gate; AIR_GPU_BACKEND required"]
fn native_world_dry_reflection_demand_gpu() {
    const WIDTH: u32 = 17;
    const HEIGHT: u32 = 13;
    const CENTER: usize = (HEIGHT / 2 * WIDTH + WIDTH / 2) as usize;
    let (device, queue) = gpu();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let scene = ActiveScene::new(GameSceneKind::Orbit);
    let profile = ShaderProfile::for_scene(&scene, 0);
    assert_eq!(profile, ShaderProfile::WorldDryRelief);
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
    let relief = crate::world::default_relief::load_default_relief(p.body_radius).unwrap();
    let buffers = SceneBuffers::new_with_global_relief(&device, relief).unwrap();
    let progress = ShaderProgress::default();
    let mut graph = pollster::block_on(ProFrameGraph::new(
        &device,
        profile,
        &progress,
    ))
    .unwrap();
    graph.attach(
        pollster::block_on(OptionalPasses::compile(
            &device,
            profile,
            OptionalKind::Reflections,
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
