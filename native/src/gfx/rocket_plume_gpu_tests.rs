use super::*;

#[test]
fn plume_state_matches_actual_js_reference() {
    let script = r#"import {createRocketPlumeState} from './engine/effects/rocket-plume-state.mjs';
    const p=createRocketPlumeState({nozzles:[[0,-22.5,0],[1,-22.5,2]],nominalThrustN:5500000}),out=[];
    const attitude={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
    for(let i=0;i<100;i++) {const s=new Float64Array(20);s[0]=1;s[1]=10;s[2]=6371025+i;s[3]=-40;
    s[5]=i*.5;s[8]=1;s[11]=i<70?5500000:0;s[13]=i<70?1:0;s[14]=i<35?.8:0;
    p.advance(.1,{snapshot:s,attitude,groundRadius:6371000,wind:[1,0,2]});
    out.push({snapshot:[...s],particles:p.particles([10,6371000,-40])});}
    process.stdout.write(JSON.stringify(out));"#;
    let output = std::process::Command::new("node")
        .args(["--input-type=module", "-e", script])
        .current_dir(super::super::textures::project_root())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let cases: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    use air_physics::{
        launch_vehicle::Vec3,
        rocket_controls::RocketAttitude,
        rocket_plume::{PlumeConfig, RocketPlume},
    };
    let mut plume = RocketPlume::new(PlumeConfig::new(
        vec![[0., -22.5, 0.], [1., -22.5, 2.]],
        5500000.,
    ))
    .unwrap();
    let attitude = RocketAttitude {
        forward: Vec3::new(0., 1., 0.),
        right: Vec3::new(1., 0., 0.),
        up: Vec3::new(0., 0., -1.),
    };
    for case in cases.as_array().unwrap() {
        let snapshot = std::array::from_fn(|i| case["snapshot"][i].as_f64().unwrap());
        plume
            .advance(0.1, &snapshot, attitude, [1., 0., 2.], Some(6371000.))
            .unwrap();
        let particles = plume.particles([10., 6371000., -40.]).unwrap();
        let expected = case["particles"].as_array().unwrap();
        assert_eq!(particles.len(), expected.len());
        for (p, e) in particles.iter().zip(expected) {
            for (key, values) in [("position", p.position), ("color", p.color)] {
                for i in 0..3 {
                    assert!(
                        (values[i] - e[key][i].as_f64().unwrap()).abs() < 1e-8,
                        "{key} {i}"
                    );
                }
            }
            for (key, value) in [("radius", p.radius), ("opacity", p.opacity)] {
                assert!((value - e[key].as_f64().unwrap()).abs() < 1e-12, "{key}");
            }
            assert_eq!(p.smoke, e["kind"] == "smoke");
        }
    }
}

fn image(device: &wgpu::Device, format: wgpu::TextureFormat) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("plume-test"),
        size: wgpu::Extent3d {
            width: 32,
            height: 32,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    })
}
fn clear(encoder: &mut wgpu::CommandEncoder, texture: &wgpu::Texture, alpha: f64) {
    let view = texture.create_view(&Default::default());
    let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: &view,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Clear(wgpu::Color {
                    r: 0.,
                    g: 0.,
                    b: 0.,
                    a: alpha,
                }),
                store: wgpu::StoreOp::Store,
            },
        })],
        ..Default::default()
    });
}
fn read(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> Vec<u8> {
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 32 * 256,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(256),
                rows_per_image: Some(32),
            },
        },
        texture.size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| tx.send(r).unwrap());
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let bytes = buffer.slice(..).get_mapped_range().to_vec();
    buffer.unmap();
    bytes
}
#[test]
#[ignore = "Actual shared plume HDR/metric occlusion/two captures; AIR_GPU_BACKEND required"]
fn native_rocket_plume_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Select AIR_GPU_BACKEND"),
    };
    let mut setup = super::super::instance::descriptor().unwrap();
    setup.descriptor.backends = backend;
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&Default::default())).unwrap();
    println!("Plume GPU: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&Default::default(), None)).unwrap();
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let pass = pollster::block_on(PlumePass::new(&device)).unwrap();
    let a = image(&device, wgpu::TextureFormat::Rgba16Float);
    let b = image(&device, wgpu::TextureFormat::Rgba16Float);
    let hit = image(&device, wgpu::TextureFormat::Rgba32Float);
    let occluder = image(&device, wgpu::TextureFormat::Rgba32Float);
    let mut camera = [0f32; 24];
    camera[0] = 1.;
    camera[5] = 1.;
    camera[10] = 0.1;
    camera[15] = 1.;
    camera[16] = 1.;
    camera[21] = 1.;
    let frame = PlumeFrame {
        camera,
        particles: vec![[0., 0., 5., 0.5, 5., 2., 0.1, 0.8, 0., 0., 0., 0.]],
    };
    let mut encoder = device.create_command_encoder(&Default::default());
    clear(&mut encoder, &a, 0.375);
    clear(&mut encoder, &b, 0.375);
    clear(&mut encoder, &hit, 0.);
    clear(&mut encoder, &occluder, 1.);
    pass.encode(&device, &mut encoder, &frame, &a, &hit, [0, 0, 32, 32])
        .unwrap();
    pass.encode(&device, &mut encoder, &frame, &b, &occluder, [0, 0, 32, 32])
        .unwrap();
    assert!(pass
        .encode(&device, &mut encoder, &frame, &a, &hit, [31, 0, 32, 32])
        .is_err());
    queue.submit([encoder.finish()]);
    let visible = read(&device, &queue, &a);
    let hidden = read(&device, &queue, &b);
    let center = (16 * 32 + 16) * 8;
    assert!(
        visible[center..center + 6].iter().any(|v| *v != 0),
        "flame must emit HDR"
    );
    for pixel in hidden.chunks_exact(8) {
        assert_eq!(&pixel[..6], &[0; 6]);
        assert_eq!(&pixel[6..], &[0, 54]);
    }
    for pixel in visible.chunks_exact(8) {
        assert_eq!(&pixel[6..], &[0, 54], "preserve pre-optics alpha");
    }
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
}

#[cfg(all(test, feature = "native-jolt"))]
#[test]
fn rocket_ignition_near_pad_emitter_vector_cpu_witness() {
    use crate::math::Vec3;
    use crate::rocket::ignition_altitude_diag;
    use crate::scene::{rocket_authoring::RocketAuthoring, ActiveScene, GameSceneKind};
    use crate::gfx::renderer::rocket_pad_light_witness;

    let dual = ignition_altitude_diag::dual_ignition_sessions().expect("dual sessions");
    ignition_altitude_diag::log_dual_sessions(&dual);

    let scene = ActiveScene::new(GameSceneKind::Rocket);
    let ActiveScene::Planet(planet) = &scene else {
        panic!("Rocket scene must be planet-backed");
    };
    assert!(
        planet.terrain_packet().is_some(),
        "shared DEM terrain must be present for pad witness"
    );
    let authored = RocketAuthoring::shared();
    let body_center = scene.body_center_world();
    let render_radius = scene.gravity_body_radius_f64();
    let contact_radius = (authored.contact.origin[0].powi(2)
        + authored.contact.origin[1].powi(2)
        + authored.contact.origin[2].powi(2))
    .sqrt();
    let mut game = crate::rocket::GameRocket::new().unwrap();
    for _ in 0..60 {
        game.advance(1. / 120., 0., 0., true, true).unwrap();
    }
    let frame = game.snapshot();
    let row = dual.contact.iter().find(|r| r.tick == 60).expect("tick 60");
    println!(
        "session@60 game_alt={:.6} dual_contact_alt={:.6} body_radius auth/render={}/{} ground_radius_plume={}",
        frame.state[15],
        row.com_altitude_m,
        authored.body[0],
        render_radius,
        authored.contact.origin.iter().map(|v| v * v).sum::<f64>().sqrt(),
    );

    let (camera, target) =
        rocket_pad_light_witness::near_pad_camera(&scene, &frame).expect("near camera");
    let vehicle = body_center.add(Vec3::new(
        frame.state[1],
        frame.state[2],
        frame.state[3],
    ));
    let first = frame.plume_lights.first().expect("burning lights");
    let p0_world = vehicle.add(Vec3::new(first.p0[0], first.p0[1], first.p0[2]));
    let p1_world = vehicle.add(Vec3::new(first.p1[0], first.p1[1], first.p1[2]));
    let cam_to_p0 = camera.pos.sub(p0_world).length();
    let cam_to_target = camera.pos.sub(target).length();
    let cam_to_vehicle = camera.pos.sub(vehicle).length();
    let kernel_vs_render_p0 = row.first_p0_kernel_alt_m.zip(row.first_p0_render_alt_m).map(
        |(k, r)| k - r,
    );
    let cam_h_dem = rocket_pad_light_witness::witness_camera_height(&scene, &camera);
    let p0_dem = rocket_pad_light_witness::dem_surface_under(&scene, p0_world).unwrap();
    let p0_radial_above_mean = p0_world.sub(body_center).length() - render_radius;
    let dem_radial_above_mean = p0_dem.sub(body_center).length() - render_radius;
    println!(
        "near-pad@60 cam_h_dem={:.3} cam_h_sphere={:.3} contact_radius={:.9} cam->p0={:.3} \
cam->p1={:.3} cam->target={:.3} cam->vehicle={:.3} p0_radial/dem_radial_above_mean={:.3}/{:.3} \
kernel_vs_render_p0_alt={kernel_vs_render_p0:?} p0_local={:?}",
        cam_h_dem,
        camera.height_above_surface(&scene),
        contact_radius,
        cam_to_p0,
        camera.pos.sub(p1_world).length(),
        cam_to_target,
        cam_to_vehicle,
        p0_radial_above_mean,
        dem_radial_above_mean,
        first.p0,
    );
    assert!(
        cam_h_dem > 10. && cam_h_dem < 25.,
        "near-pad eye should sit ~15m above DEM: {cam_h_dem}"
    );
    let mut gpu = scene.to_gpu().shifted_by(scene.render_origin().sub(camera.pos).as_f32());
    crate::scene::pack_plume_exhaust_lights(&mut gpu, &frame.plume_lights, vehicle, camera.pos)
        .expect("pack lights");
    let packed_p0 = Vec3::new(
        gpu.line_light_data[0] as f64,
        gpu.line_light_data[1] as f64,
        gpu.line_light_data[2] as f64,
    );
    let packed_len = packed_p0.length();
    println!(
        "packed_p0_eye_relative len={:.6} cam->p0_world={:.6} delta={:.6}",
        packed_len,
        cam_to_p0,
        (packed_len - cam_to_p0).abs(),
    );
    assert!(cam_to_p0.is_finite() && packed_len.is_finite());
    assert!(
        (frame.state[15] - row.com_altitude_m).abs() < 1e-6,
        "GameRocket vs mirrored contact session altitude @60",
    );
}

#[cfg(all(test, feature = "native-jolt"))]
#[test]
fn near_pad_witness_camera_aims_at_emitter_surface_projection() {
    use crate::gfx::renderer::rocket_pad_light_witness;
    use crate::rocket::GameRocket;
    use crate::scene::{ActiveScene, GameSceneKind};
    let scene = ActiveScene::new(GameSceneKind::Rocket);
    let mut game = GameRocket::new().unwrap();
    for _ in 0..60 {
        game.advance(1. / 120., 0., 0., true, true).unwrap();
    }
    let on_frame = game.snapshot();
    assert!(!on_frame.plume_lights.is_empty());
    let (camera, target) =
        rocket_pad_light_witness::near_pad_camera(&scene, &on_frame).expect("near camera");
    let cam_h_dem = rocket_pad_light_witness::witness_camera_height(&scene, &camera);
    assert!(
        (cam_h_dem - 15.).abs() < 2.,
        "eye should sit ~15m above authored DEM: {cam_h_dem}"
    );
    let vehicle = scene.body_center_world().add(crate::math::Vec3::new(
        on_frame.state[1],
        on_frame.state[2],
        on_frame.state[3],
    ));
    let first_light_world = vehicle.add(crate::math::Vec3::new(
        on_frame.plume_lights[0].p0[0],
        on_frame.plume_lights[0].p0[1],
        on_frame.plume_lights[0].p0[2],
    ));
    let dem_surface =
        rocket_pad_light_witness::dem_surface_under(&scene, first_light_world).expect("DEM sample");
    let to_target = target.sub(dem_surface).length();
    assert!(
        to_target < 2.,
        "aim target must lie on/near DEM pad under emitter: delta={to_target}"
    );
}

#[cfg(all(test, feature = "native-jolt"))]
#[test]
#[ignore = "Actual Rocket world-dry-lit ground HDR; shared GameRocket emitters off/on/cutoff; AIR_GPU_BACKEND=vulkan"]
fn native_rocket_ground_pad_light_gpu() {
    match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") | Ok("dx12") => {}
        _ => panic!("Set AIR_GPU_BACKEND=vulkan (preferred) or dx12"),
    }
    use crate::gfx::renderer::rocket_pad_light_witness::{self, LIT_THRESHOLD};
    use crate::rocket::GameRocket;
    let (mut harness, adapter) = rocket_pad_light_witness::open().expect("witness harness");
    println!(
        "Rocket pad ground GPU {adapter}; scope=production world-dry-lit trace/direct/atmosphere/output, local DEM terrain uploaded, no rigid/plume composite; not screenshot/FPS acceptance"
    );
    let mut game = GameRocket::new().unwrap();
    let off_frame = game.snapshot();
    assert!(off_frame.plume_lights.is_empty());
    for _ in 0..60 {
        game.advance(1. / 120., 0., 0., true, true).unwrap();
    }
    let on_frame = game.snapshot();
    assert!(!on_frame.plume_lights.is_empty());
    game.advance(0., 0., 0., false, true).unwrap();
    let cutoff_frame = game.snapshot();
    assert!(cutoff_frame.plume_lights.is_empty());
    rocket_pad_light_witness::set_near_pad_camera(&mut harness, &on_frame)
        .expect("near-pad witness camera from active emitter/nozzle surface projection");
    let near_off = rocket_pad_light_witness::capture(&mut harness, &off_frame).unwrap();
    assert!(
        near_off.frame_diag.terrain_enabled && near_off.frame_diag.profile_validate_ok,
        "witness must carry uploaded DEM and validate world-dry-lit: {:?}",
        near_off.frame_diag
    );
    let near_on = rocket_pad_light_witness::capture(&mut harness, &on_frame).unwrap();
    let near_cutoff = rocket_pad_light_witness::capture(&mut harness, &cutoff_frame).unwrap();
    rocket_pad_light_witness::set_authored_camera(&mut harness);
    let authored_on = rocket_pad_light_witness::capture(&mut harness, &on_frame).unwrap();
    println!(
        "plume snapshot lights off/on/cutoff={}/{}/{}",
        off_frame.plume_lights.len(),
        on_frame.plume_lights.len(),
        cutoff_frame.plume_lights.len(),
    );
    if let Some(first) = on_frame.plume_lights.first() {
        println!(
            "plume first emission={:.3} radius={:.3} body_local p0={:?} p1={:?}",
            first.emission, first.radius, first.p0, first.p1,
        );
    }
    for (label, capture) in [
        ("near-off", &near_off),
        ("near-on", &near_on),
        ("near-cutoff", &near_cutoff),
    ] {
        println!("{}", rocket_pad_light_witness::format_witness_diag(label, capture));
        println!("{}", rocket_pad_light_witness::format_framing_diag(label, capture));
    }
    println!(
        "authored comparison (non-acceptance): {}",
        rocket_pad_light_witness::format_witness_diag("authored-on", &authored_on),
    );
    assert_eq!(near_off.line_light_count, 0);
    assert!(near_on.line_light_count > 0);
    assert_eq!(near_cutoff.line_light_count, 0);
    assert_eq!(near_off.framing.target_distance, near_on.framing.target_distance);
    assert_eq!(near_off.frame_diag.camera_height, near_on.frame_diag.camera_height);
    assert_eq!(near_on.framing, near_cutoff.framing);
    assert!(near_on.framing.aim_surface_points > 0);
    assert!(
        near_on.framing.ground_pixels > 8192,
        "near pad must frame mostly ground: {:?}",
        near_on.framing
    );
    assert!(
        near_on.framing.world_span_m > 6.,
        "near pad world span must cover pad region: {:?}",
        near_on.framing
    );
    assert!(
        (near_on.framing.center_hit_distance - near_on.framing.target_distance).abs() < 4.,
        "center hit distance must match aim target: {:?}",
        near_on.framing
    );
    assert!(
        near_on.metrics.lit_pixels > near_off.metrics.lit_pixels,
        "emitters on: lit {} vs off {}",
        near_on.metrics.lit_pixels,
        near_off.metrics.lit_pixels
    );
    assert!(
        near_on.metrics.max_rgb > near_off.metrics.max_rgb + LIT_THRESHOLD,
        "max HDR on={} off={}",
        near_on.metrics.max_rgb,
        near_off.metrics.max_rgb
    );
    assert!(
        near_on.metrics.mean_rgb > near_off.metrics.mean_rgb * 1.2,
        "mean ground on={} off={}",
        near_on.metrics.mean_rgb,
        near_off.metrics.mean_rgb
    );
    assert!(
        near_cutoff.metrics.lit_pixels <= near_off.metrics.lit_pixels + 4,
        "cutoff lit {} baseline {}",
        near_cutoff.metrics.lit_pixels,
        near_off.metrics.lit_pixels
    );
    assert!(
        (near_cutoff.metrics.mean_rgb - near_off.metrics.mean_rgb).abs() < 0.02,
        "cutoff mean {} vs off {}",
        near_cutoff.metrics.mean_rgb,
        near_off.metrics.mean_rgb
    );
    println!(
        "PASS near-pad ground HDR ground_pixels={} framing_span={:.2}m cam_h={:.1} on lit/max/mean={}/{}/{} authored-on lit/max/mean={}/{}/{} (authored diagnostic only)",
        near_on.metrics.ground_pixels,
        near_on.framing.world_span_m,
        near_on.frame_diag.camera_height,
        near_on.metrics.lit_pixels,
        near_on.metrics.max_rgb,
        near_on.metrics.mean_rgb,
        authored_on.metrics.lit_pixels,
        authored_on.metrics.max_rgb,
        authored_on.metrics.mean_rgb,
    );
}
