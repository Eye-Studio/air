use super::*;

fn valid_plume_camera() -> [f32; 24] {
    let mut camera = [0f32; 24];
    camera[0] = 1.;
    camera[5] = 1.;
    camera[10] = 0.1;
    camera[15] = 1.;
    camera[16] = 1.;
    camera[21] = 1.;
    camera
}

fn smoke_particle(rgb: [f32; 3]) -> [f32; 12] {
    [0., 0., 5., 0.5, rgb[0], rgb[1], rgb[2], 0.8, 1., 0., 0., 0.]
}

#[test]
fn validate_frame_smoke_hdr_rgb_bounds() {
    let camera = valid_plume_camera();
    for rgb in [[2., 2., 2.], [65504., 0.5, 1.], [1., 65504., 65504.]] {
        let frame = PlumeFrame {
            camera,
            particles: vec![smoke_particle(rgb)],
        };
        validate_frame(&frame).unwrap_or_else(|e| panic!("valid smoke HDR {rgb:?}: {e}"));
    }
    for (rgb, label) in [
        ([-0.01, 0.5, 0.5], "negative"),
        ([f32::NAN, 1., 1.], "nonfinite"),
        ([65505., 1., 1.], "above max"),
    ] {
        let frame = PlumeFrame {
            camera,
            particles: vec![smoke_particle(rgb)],
        };
        assert_eq!(
            validate_frame(&frame),
            Err("Invalid plume particle".into()),
            "{label}"
        );
    }
}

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
