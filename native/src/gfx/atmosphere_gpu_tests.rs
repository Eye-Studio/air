//! Isolated native GPU regression: FrameState.atmosphere_thickness packs into
//! WGSL `atmosphereColor.x` as a dimensionless multiplier of BODY_ATMOSPHERE_THICKNESS
//! (browser slider 100% => 1.0). Exercises shared WorldDry ProFrameGraph sky+atmosphere
//! stages via write_uniforms / capture_view / encode, not a CPU/fake atmosphere.

use crate::constants::BODY_RADIUS;
use crate::gfx::{
    pro_frame::{FrameOptions, ProFrameGraph},
    pro_resources,
    scene_buffers::SceneBuffers,
    shader_profile::ShaderProfile,
    shader_progress::ShaderProgress,
    textures::SceneTextures,
    uniforms::{FrameState, OrbitalCoordinates, ViewState},
};
use crate::math::{ball_camera_basis, surface_frame, CameraBasis, Vec3};
use crate::scene::pack_scene_gpu;

const WIDTH: u32 = 13;
const HEIGHT: u32 = 9;
/// Browser-aligned thickness multiplier (slider 100%).
const THICKNESS_OK: f32 = 1.0;
/// Legacy native Default multiplier produces a 1e10 m shell.
const THICKNESS_LEGACY: f32 = 100_000.0;

fn read_bytes(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    bytes_per_pixel: u32,
) -> Vec<u8> {
    let width = texture.width();
    let height = texture.height();
    let row = (width * bytes_per_pixel).div_ceil(256) * 256;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("atmosphere-gpu-readback"),
        size: u64::from(row) * u64::from(height),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: Some(height),
            },
        },
        texture.size(),
    );
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |result| {
            tx.send(result).unwrap();
        });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = buffer.slice(..).get_mapped_range();
    let mut bytes = Vec::new();
    for y in 0..height {
        let start = (y * row) as usize;
        bytes.extend_from_slice(&mapped[start..start + (width * bytes_per_pixel) as usize]);
    }
    drop(mapped);
    buffer.unmap();
    bytes
}

fn half(word: u16) -> f32 {
    let sign = if word & 0x8000 == 0 { 1.0 } else { -1.0 };
    let exponent = (word >> 10) & 31;
    let fraction = word & 1023;
    match exponent {
        0 => sign * f32::from(fraction) * 2.0f32.powi(-24),
        31 => {
            if fraction == 0 {
                sign * f32::INFINITY
            } else {
                f32::NAN
            }
        }
        _ => sign * (1.0 + f32::from(fraction) / 1024.0) * 2.0f32.powi(i32::from(exponent) - 15),
    }
}

fn finite_rgba(bytes: &[u8], label: &str) -> Vec<[f32; 4]> {
    bytes
        .chunks_exact(8)
        .enumerate()
        .map(|(pixel, rgba)| {
            let values: [f32; 4] = std::array::from_fn(|channel| {
                half(u16::from_le_bytes([
                    rgba[channel * 2],
                    rgba[channel * 2 + 1],
                ]))
            });
            assert!(
                values.iter().all(|v| v.is_finite()),
                "{label} pixel {pixel}: {values:?}"
            );
            values
        })
        .collect()
}

fn mean_rgb(pixels: &[[f32; 4]]) -> [f32; 3] {
    let n = pixels.len() as f32;
    let mut acc = [0.0f32; 3];
    for p in pixels {
        acc[0] += p[0];
        acc[1] += p[1];
        acc[2] += p[2];
    }
    [acc[0] / n, acc[1] / n, acc[2] / n]
}

fn max_abs_diff(a: &[[f32; 4]], b: &[[f32; 4]]) -> f32 {
    a.iter()
        .zip(b)
        .map(|(x, y)| (0..3).map(|c| (x[c] - y[c]).abs()).fold(0.0f32, f32::max))
        .fold(0.0f32, f32::max)
}

fn planet_view(eye: Vec3, body_center: Vec3, body_radius: f64, basis: &CameraBasis) -> ViewState {
    ViewState {
        // f64 body-relative before f32 rebase (renderer packing policy).
        orbital_coordinates: Some(OrbitalCoordinates::from_body_relative(
            eye.sub(body_center),
            body_radius,
        )),
        ray_y_sign: -1.0,
        coverage_sample_index: 0,
        resolution_width: WIDTH as f32,
        resolution_height: HEIGHT as f32,
        eye_offset_x: 0.0,
        cam_pos: [0.0; 3],
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: body_center.sub(eye).as_f32(),
        camera_height: (eye.sub(body_center).length() - body_radius) as f32,
        render_origin: eye.as_f32(),
        cam_forward: Some(basis.forward.as_f32()),
        cam_right: Some(basis.right.as_f32()),
        cam_up: Some(basis.up.as_f32()),
    }
}

fn frame_for(enable_atmosphere: f32, atmosphere_thickness: f32) -> FrameState {
    let mut frame = FrameState {
        fov: 70.0,
        sphere_count: 0.0,
        box_count: 0.0,
        line_light_count: 0.0,
        gravity_body_radius: BODY_RADIUS as f32,
        render_width: WIDTH as f32,
        render_height: HEIGHT as f32,
        enable_atmosphere,
        atmosphere_density: 1.0,
        atmosphere_thickness,
        enable_sun: 1.0,
        sun_intensity: 36.0,
        // Daytime overhead-ish sun; keep disk off-center of zenith look.
        sun_dir: [0.25, 0.90, 0.35],
        enable_reflections: 0.0,
        enable_smart_reflections: 0.0,
        enable_aa: 0.0,
        aperture: 0.0,
        dof_mode: 0.0,
        ambient_method: 0.0,
        cloud_layer: [0.0; 4],
        glow_strength: 0.0,
        time: 12.0,
        ..Default::default()
    };
    frame.apply_planet_scene();
    frame.enable_atmosphere = enable_atmosphere;
    frame.atmosphere_thickness = atmosphere_thickness;
    frame.cloud_layer = [0.0; 4];
    frame.enable_reflections = 0.0;
    frame.enable_aa = 0.0;
    frame.aperture = 0.0;
    frame.sun_dir = [0.25, 0.90, 0.35];
    frame
}

struct GpuCtx {
    output_identity_errors: Vec<String>,
    retained_targets: Option<crate::gfx::pro_frame::ProFrameTargets>,
    reuse_targets: bool,
    device: wgpu::Device,
    queue: wgpu::Queue,
    graph: ProFrameGraph,
    buffers: SceneBuffers,
    textures: SceneTextures,
    scene: wgpu::Texture,
    focus: wgpu::Texture,
}

impl GpuCtx {
    fn boot(backend: wgpu::Backends) -> Self {
        let mut descriptor = wgpu::InstanceDescriptor {
            backends: backend,
            ..Default::default()
        };
        if let Ok(directory) = std::env::var("AIR_DXC_DIRECTORY") {
            assert_eq!(backend, wgpu::Backends::DX12);
            let directory = std::path::Path::new(&directory);
            let dxc = directory.join("dxcompiler.dll");
            let dxil = directory.join("dxil.dll");
            assert!(
                dxc.is_file() && dxil.is_file(),
                "DXC requires both SDK libraries"
            );
            descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
                dxc_path: dxc.to_string_lossy().into_owned(),
                dxil_path: dxil.to_string_lossy().into_owned(),
            };
        }
        let instance = wgpu::Instance::new(&descriptor);
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        }))
        .expect("Requested GPU adapter unavailable");
        let limits = wgpu::Limits {
            max_storage_textures_per_shader_stage: 7,
            ..Default::default()
        };
        let features = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
        assert!(limits.check_limits(&adapter.limits()));
        assert!(adapter.features().contains(features));
        println!(
            "Atmosphere GPU adapter: {:?} {}",
            adapter.get_info().backend,
            adapter.get_info().name
        );
        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                required_features: features,
                required_limits: limits,
                ..Default::default()
            },
            None,
        ))
        .unwrap();
        Self::from_device(device, queue)
    }

    fn from_device(device: wgpu::Device, queue: wgpu::Queue) -> Self {
        let progress = ShaderProgress::default();
        let graph = pollster::block_on(ProFrameGraph::new(
            &device,
            ShaderProfile::WorldDry,
            &progress,
        ))
        .expect("WorldDry ProFrameGraph compilation failed");
        let buffers = SceneBuffers::new_with_water_capability(&device, false);
        buffers.upload(&queue, &pack_scene_gpu(&[], &[], &[]));
        let textures = SceneTextures::minimal(&device, &queue);
        let scene = pro_resources::image(
            &device,
            "atmosphere-scene",
            WIDTH,
            HEIGHT,
            wgpu::TextureFormat::Rgba16Float,
        )
        .unwrap();
        let focus = pro_resources::image(
            &device,
            "atmosphere-focus",
            WIDTH,
            HEIGHT,
            wgpu::TextureFormat::Rgba16Float,
        )
        .unwrap();
        Self {
            output_identity_errors: Vec::new(),
            retained_targets: None,
            reuse_targets: false,
            device,
            queue,
            graph,
            buffers,
            textures,
            scene,
            focus,
        }
    }

    fn render(
        &mut self,
        frame: &FrameState,
        view: &ViewState,
        label: &str,
    ) -> (Vec<u8>, Vec<[f32; 4]>) {
        self.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let captured = self
            .graph
            .trace
            .capture_view(&self.device, frame, view, &self.buffers, &self.textures)
            .unwrap();
        let mut targets = self.retained_targets.take().unwrap_or_else(|| {
            self.graph
                .create_targets(&self.device, &self.scene, &self.focus)
                .unwrap()
        });
        let mut encoder = self.device.create_command_encoder(&Default::default());
        self.graph
            .encode(
                &self.device,
                &mut encoder,
                &captured,
                &mut targets,
                FrameOptions::default(),
            )
            .unwrap();
        self.queue.submit([encoder.finish()]);
        let bytes = read_bytes(&self.device, &self.queue, &self.scene, 8);
        let pixels = finite_rgba(&bytes, label);
        // This fixture has no optics, emissive geometry, late raster or exposure
        // scaling: Output must preserve the Atmosphere image, including OFF cases.
        let effects = finite_rgba(
            &read_bytes(
                &self.device,
                &self.queue,
                targets.diagnostic_images()[1].1,
                8,
            ),
            "pre-output effects",
        );
        let output_error = max_abs_diff(&pixels, &effects);
        if output_error > 0.001 {
            self.output_identity_errors.push(format!(
                "{label}: Output changed inactive optics by {output_error}"
            ));
        }
        let hit0 = &targets.primary.textures()[0];
        assert_eq!(hit0.format(), wgpu::TextureFormat::Rgba32Float);
        let primary: Vec<[f32; 4]> = read_bytes(&self.device, &self.queue, hit0, 16)
            .chunks_exact(16)
            .map(|p| {
                std::array::from_fn(|i| f32::from_le_bytes(p[i * 4..i * 4 + 4].try_into().unwrap()))
            })
            .collect();
        assert!(
            primary.iter().flatten().all(|v| v.is_finite()),
            "{label}: nonfinite primary hit"
        );
        if label.starts_with("orbit") {
            for (stage, image) in targets.diagnostic_images() {
                let values = finite_rgba(&read_bytes(&self.device, &self.queue, image, 8), stage);
                println!("{label}: {stage} meanRGB={:?}", mean_rgb(&values));
            }
            println!(
                "{label}: primary hits={} center={:?}",
                primary.iter().filter(|p| p[3] > 0.).count(),
                primary[((HEIGHT / 2) * WIDTH + WIDTH / 2) as usize]
            );
        }
        finite_rgba(
            &read_bytes(&self.device, &self.queue, &self.focus, 8),
            &format!("{label} focus"),
        );
        assert!(
            pollster::block_on(self.device.pop_error_scope()).is_none(),
            "{label}: GPU validation error"
        );
        if self.reuse_targets {
            self.retained_targets = Some(targets);
        } else {
            drop(targets);
        }
        (bytes, pixels)
    }
}

#[test]
#[ignore = "Explicit native planet atmosphere GPU acceptance; set AIR_GPU_BACKEND=vulkan or dx12"]
fn native_planet_atmosphere_gpu() {
    assert_eq!(
        FrameState::default().atmosphere_thickness,
        THICKNESS_OK,
        "Ordinary native host must use the tested dimensionless scale"
    );
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let mut gpu = GpuCtx::boot(backend);
    let body_center = Vec3::new(0.0, -BODY_RADIUS, 0.0);
    let (origin, _up, _east, _north) = surface_frame(body_center, BODY_RADIUS, 23.0, 0.0);
    let surface_eye = origin.add(Vec3::body_up(origin, body_center).scale(1.65));
    // Look near zenith for daytime clear-sky scattering (empty scene).
    let surface_basis = ball_camera_basis(surface_eye, body_center, 0.0, 78.0, 0.0);
    let surface_view = planet_view(surface_eye, body_center, BODY_RADIUS, &surface_basis);

    let (bytes_a, pix_a) = gpu.render(
        &frame_for(1.0, THICKNESS_OK),
        &surface_view,
        "surface A thickness=1",
    );
    let (_bytes_b, pix_off) = gpu.render(
        &frame_for(0.0, THICKNESS_OK),
        &surface_view,
        "surface B atmosphere off",
    );
    let (bytes_a2, pix_a2) = gpu.render(
        &frame_for(1.0, THICKNESS_OK),
        &surface_view,
        "surface A2 thickness=1",
    );
    let (_bytes_legacy, pix_legacy) = gpu.render(
        &frame_for(1.0, THICKNESS_LEGACY),
        &surface_view,
        "surface legacy thickness=100000",
    );

    let mean_a = mean_rgb(&pix_a);
    let mean_off = mean_rgb(&pix_off);
    let mean_legacy = mean_rgb(&pix_legacy);
    let center = ((HEIGHT / 2) * WIDTH + WIDTH / 2) as usize;
    println!(
        "surface witnesses meanRGB A={mean_a:?} off={mean_off:?} legacy={mean_legacy:?}; center A={:?} off={:?} legacy={:?}; max|A-A2|={:.6e} max|A-off|={:.6e} max|A-legacy|={:.6e}",
        pix_a[center],
        pix_off[center],
        pix_legacy[center],
        max_abs_diff(&pix_a, &pix_a2),
        max_abs_diff(&pix_a, &pix_off),
        max_abs_diff(&pix_a, &pix_legacy),
    );

    // Nontrivial Rayleigh-ish blue/scattering vs atmosphere disabled (not hardcoded blue).
    assert!(
        mean_a[2] > mean_off[2] + 0.002,
        "Expected blue scatter vs enable_atmosphere=0: A={mean_a:?} off={mean_off:?}"
    );
    assert!(
        max_abs_diff(&pix_a, &pix_off) > 0.01,
        "Atmosphere on/off produced near-identical surface sky"
    );
    // Explicit old Default multiplier must not match browser-aligned 1.0.
    assert!(
        max_abs_diff(&pix_a, &pix_legacy) > 0.01,
        "thickness=1 and legacy=100000 must diverge (packing multiplier bug): A={mean_a:?} legacy={mean_legacy:?}"
    );

    // A/B/A deterministic on Vulkan (exact scene readback bytes).
    if backend == wgpu::Backends::VULKAN {
        assert_eq!(
            bytes_a, bytes_a2,
            "Vulkan A/B/A scene readback not bit-identical"
        );
        assert_eq!(
            max_abs_diff(&pix_a, &pix_a2),
            0.0,
            "Vulkan A/B/A decoded RGB drifted"
        );
    } else {
        assert!(
            max_abs_diff(&pix_a, &pix_a2) < 1e-3,
            "DX12 A/B/A drift too large: {}",
            max_abs_diff(&pix_a, &pix_a2)
        );
    }

    // Orbit limb: ~400 km altitude, slight downward pitch toward atmosphere edge.
    let orbit_eye = origin.add(Vec3::body_up(origin, body_center).scale(400_000.0));
    let orbit_basis = ball_camera_basis(orbit_eye, body_center, 90.0, -8.0, 0.0);
    let orbit_view = planet_view(orbit_eye, body_center, BODY_RADIUS, &orbit_basis);
    let (_ob, orbit_on) = gpu.render(
        &frame_for(1.0, THICKNESS_OK),
        &orbit_view,
        "orbit limb thickness=1",
    );
    let (_oo, orbit_off) = gpu.render(
        &frame_for(0.0, THICKNESS_OK),
        &orbit_view,
        "orbit limb atmosphere off",
    );
    let (_ol, orbit_legacy) = gpu.render(
        &frame_for(1.0, THICKNESS_LEGACY),
        &orbit_view,
        "orbit limb legacy=100000",
    );
    let o_mean = mean_rgb(&orbit_on);
    let o_off = mean_rgb(&orbit_off);
    let o_legacy = mean_rgb(&orbit_legacy);
    if backend == wgpu::Backends::DX12
        && o_mean == [0.; 3]
        && std::env::var("AIR_GPU_DIAGNOSTICS").as_deref() == Ok("1")
    {
        let mut no_lens = frame_for(1., THICKNESS_OK);
        no_lens.enable_lens_ghosts = 0.;
        no_lens.enable_lens_streak = 0.;
        let (_, diagnostic) = gpu.render(&no_lens, &orbit_view, "orbit diagnostic no-lens");
        println!(
            "DX12 no-lens diagnostic meanRGB={:?}",
            mean_rgb(&diagnostic)
        );
        let mut same_device = GpuCtx::from_device(gpu.device.clone(), gpu.queue.clone());
        let (_, diagnostic) = same_device.render(
            &frame_for(1., THICKNESS_OK),
            &orbit_view,
            "orbit new graph same device",
        );
        println!(
            "DX12 new graph SAME device meanRGB={:?}",
            mean_rgb(&diagnostic)
        );
        let mut fresh = GpuCtx::boot(backend);
        let (_, diagnostic) = fresh.render(
            &frame_for(1., THICKNESS_OK),
            &orbit_view,
            "orbit fresh graph",
        );
        println!("DX12 fresh graph meanRGB={:?}", mean_rgb(&diagnostic));
        fresh.reuse_targets = true;
        for (enable, scale) in [
            (1., THICKNESS_OK),
            (0., THICKNESS_OK),
            (1., THICKNESS_OK),
            (1., THICKNESS_LEGACY),
        ] {
            fresh.render(&frame_for(enable, scale), &surface_view, "retained surface");
        }
        let (_, diagnostic) = fresh.render(
            &frame_for(1., THICKNESS_OK),
            &orbit_view,
            "orbit retained graph",
        );
        println!("DX12 retained graph meanRGB={:?}", mean_rgb(&diagnostic));
    }
    println!(
        "orbit limb witnesses meanRGB on={o_mean:?} off={o_off:?} legacy={o_legacy:?}; max|on-off|={:.6e} max|on-legacy|={:.6e}",
        max_abs_diff(&orbit_on, &orbit_off),
        max_abs_diff(&orbit_on, &orbit_legacy),
    );
    assert!(
        gpu.output_identity_errors.is_empty(),
        "{}",
        gpu.output_identity_errors.join("; ")
    );
    assert!(
        max_abs_diff(&orbit_on, &orbit_off) > 0.005,
        "Orbit limb atmosphere on/off too similar: on={o_mean:?} off={o_off:?}"
    );
    assert!(
        max_abs_diff(&orbit_on, &orbit_legacy) > 0.005,
        "Orbit limb thickness=1 vs 100000 too similar: on={o_mean:?} legacy={o_legacy:?}"
    );
}
