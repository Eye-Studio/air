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

const STORAGE_COPY_DIAGNOSTIC: &str = r#"
@group(0) @binding(0) var source: texture_storage_2d<rgba16float, read>;
@group(0) @binding(1) var copy_image: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid.xy >= textureDimensions(source))) { return; }
  textureStore(copy_image, vec2i(gid.xy), textureLoad(source, vec2i(gid.xy)));
}
"#;

#[test]
fn storage_copy_diagnostic_is_valid_wgsl() {
    use wgpu::naga;
    let module = naga::front::wgsl::parse_str(STORAGE_COPY_DIAGNOSTIC).unwrap();
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&module)
    .unwrap();
}

#[test]
#[cfg(target_os = "windows")]
fn hlsl_storage_array_of_named_structs() {
    use wgpu::naga;
    let module = naga::front::wgsl::parse_str(
        r#"
struct Leg { position:vec3f, weight:f32, }
struct Pixel { legs:array<Leg,3>, }
@group(0) @binding(0) var<storage,read_write> pixels:array<Pixel>;
@compute @workgroup_size(1)
fn main() {
  var pixel:Pixel;
  pixel.legs[0].position=vec3f(1.0,2.0,3.0);
  pixel.legs[0].weight=0.5;
  pixels[0]=pixel;
}
"#,
    )
    .unwrap();
    let info = naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&module)
    .unwrap();
    let mut hlsl = String::new();
    naga::back::hlsl::Writer::new(&mut hlsl, &Default::default())
        .write(&module, &info, None)
        .unwrap();
    assert!(hlsl.contains("RWByteAddressBuffer"));
    assert!(hlsl.contains("main"));
}

#[test]
#[ignore = "Explicit native GPU producer/consumer ordering witness"]
fn native_storage_image_chain_gpu() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("dx12") => wgpu::Backends::DX12,
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let ctx = GpuCtx::boot(backend);
    let device = &ctx.device;
    let queue = &ctx.queue;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let writer = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("storage-chain-writer"),
        source: wgpu::ShaderSource::Wgsl(
            r#"
@group(0) @binding(0) var image: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) gid:vec3u) {
  if(any(gid.xy>=textureDimensions(image))) {return;}
  textureStore(image,vec2i(gid.xy),vec4f(f32(gid.x+1u),f32(gid.y+1u),0.5,1.0));
}
"#
            .into(),
        ),
    });
    let copier = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("storage-chain-copy"),
        source: wgpu::ShaderSource::Wgsl(STORAGE_COPY_DIAGNOSTIC.into()),
    });
    let make_pipeline = |module: &wgpu::ShaderModule| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("storage-chain"),
            layout: None,
            module,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        })
    };
    let writer = make_pipeline(&writer);
    let copier = make_pipeline(&copier);
    // Exercise both reuse and fresh allocation on the same device, partial groups,
    // and poison before every submit so stale or omitted work cannot pass.
    for allocation in 0..4 {
        let images = ["producer", "middle", "consumer"].map(|label| {
            pro_resources::image(
                device,
                label,
                WIDTH,
                HEIGHT,
                wgpu::TextureFormat::Rgba16Float,
            )
            .unwrap()
        });
        let views = images
            .each_ref()
            .map(|image| image.create_view(&Default::default()));
        let writer_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("storage-chain-writer"),
            layout: &writer.get_bind_group_layout(0),
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&views[0]),
            }],
        });
        let copy_groups = [0, 1].map(|i| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("storage-chain-copy"),
                layout: &copier.get_bind_group_layout(0),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&views[i]),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&views[i + 1]),
                    },
                ],
            })
        });
        for frame in 0..5 {
            for image in &images {
                queue.write_texture(
                    image.as_image_copy(),
                    &vec![0; (WIDTH * HEIGHT * 8) as usize],
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(WIDTH * 8),
                        rows_per_image: Some(HEIGHT),
                    },
                    image.size(),
                );
            }
            let mut encoder = device.create_command_encoder(&Default::default());
            // Final iteration deliberately omits the producer as a negative control.
            if frame != 4 {
                let mut pass = encoder.begin_compute_pass(&Default::default());
                pass.set_pipeline(&writer);
                pass.set_bind_group(0, &writer_group, &[]);
                pass.dispatch_workgroups(WIDTH.div_ceil(8), HEIGHT.div_ceil(8), 1);
            }
            for group in &copy_groups {
                let mut pass = encoder.begin_compute_pass(&Default::default());
                pass.set_pipeline(&copier);
                pass.set_bind_group(0, group, &[]);
                pass.dispatch_workgroups(WIDTH.div_ceil(8), HEIGHT.div_ceil(8), 1);
            }
            queue.submit([encoder.finish()]);
            let pixels = finite_rgba(&read_bytes(device, queue, &images[2], 8), "storage chain");
            for (i, pixel) in pixels.iter().enumerate() {
                let expected = if frame == 4 {
                    [0.; 4]
                } else {
                    [
                        (i as u32 % WIDTH + 1) as f32,
                        (i as u32 / WIDTH + 1) as f32,
                        0.5,
                        1.,
                    ]
                };
                assert_eq!(
                    *pixel, expected,
                    "allocation{allocation} frame{frame} pixel{i}"
                );
            }
        }
    }
    assert!(pollster::block_on(device.pop_error_scope()).is_none());
    println!("storage image chain: 16 positive and 4 omitted-producer controls PASS");
}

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
        if let Some(directory) = std::env::var("AIR_DXC_DIRECTORY")
            .ok()
            .filter(|_| backend == wgpu::Backends::DX12)
        {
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
            .trace()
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
        let repeat_mode = std::env::var("AIR_GPU_OUTPUT_REPEAT_MODE").unwrap_or_default();
        let mut commands = vec![encoder.finish()];
        if repeat_mode == "next-encoder" || repeat_mode == "next-submit" {
            let mut next = self.device.create_command_encoder(&Default::default());
            self.graph
                .diagnostic_output_only(&mut next, &captured, &targets)
                .unwrap();
            commands.push(next.finish());
        }
        if repeat_mode == "next-submit" {
            for command in commands {
                self.queue.submit([command]);
            }
        } else {
            self.queue.submit(commands);
        }
        let bytes = read_bytes(&self.device, &self.queue, &self.scene, 8);
        let pixels = finite_rgba(&bytes, label);
        // This fixture has no optics, emissive geometry, late raster or exposure
        // scaling: Output must preserve the Atmosphere image, including OFF cases.
        let effects_bytes = read_bytes(
            &self.device,
            &self.queue,
            targets.diagnostic_images()[1].1,
            8,
        );
        let effects = finite_rgba(&effects_bytes, "pre-output effects");
        let output_error = max_abs_diff(&pixels, &effects);
        if output_error > 0.001 {
            self.output_identity_errors.push(format!(
                "{label}: Output changed inactive optics by {output_error}"
            ));
            if std::env::var("AIR_GPU_OUTPUT_COPY_DIAGNOSTICS").as_deref() == Ok("1") {
                // Keep the failing shader result above; this control tests only
                // texture destination/readback after bypassing storage bindings.
                let source = targets.diagnostic_images()[1].1;
                assert_eq!(source.format(), self.scene.format());
                assert_eq!(source.size(), self.scene.size());
                let mut repeat = self.device.create_command_encoder(&Default::default());
                self.graph
                    .diagnostic_output_only(&mut repeat, &captured, &targets)
                    .unwrap();
                self.queue.submit([repeat.finish()]);
                let repeated = finite_rgba(
                    &read_bytes(&self.device, &self.queue, &self.scene, 8),
                    "repeated original Output",
                );
                println!(
                    "{label}: existing Output separate submission HDR error={}",
                    max_abs_diff(&repeated, &effects)
                );
                let mut copy = self.device.create_command_encoder(&Default::default());
                copy.copy_texture_to_texture(
                    source.as_image_copy(),
                    self.scene.as_image_copy(),
                    source.size(),
                );
                self.queue.submit([copy.finish()]);
                let copied = read_bytes(&self.device, &self.queue, &self.scene, 8);
                assert_eq!(
                    copied, effects_bytes,
                    "{label}: raw GPU copy/readback differs"
                );
                println!("{label}: raw texture copy is byte-identical; shader Output error={output_error}");
                let module = self
                    .device
                    .create_shader_module(wgpu::ShaderModuleDescriptor {
                        label: Some("diagnostic-storage-copy"),
                        source: wgpu::ShaderSource::Wgsl(STORAGE_COPY_DIAGNOSTIC.into()),
                    });
                let pipeline =
                    self.device
                        .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                            label: Some("diagnostic-storage-copy"),
                            layout: None,
                            module: &module,
                            entry_point: Some("main"),
                            compilation_options: Default::default(),
                            cache: None,
                        });
                let input_view = source.create_view(&Default::default());
                let output_view = self.scene.create_view(&Default::default());
                let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("diagnostic-storage-copy"),
                    layout: &pipeline.get_bind_group_layout(0),
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: wgpu::BindingResource::TextureView(&input_view),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: wgpu::BindingResource::TextureView(&output_view),
                        },
                    ],
                });
                // Poison the entire destination: an omitted/failed dispatch cannot pass.
                self.queue.write_texture(
                    self.scene.as_image_copy(),
                    &vec![0xa5; effects_bytes.len()],
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(WIDTH * 8),
                        rows_per_image: Some(HEIGHT),
                    },
                    self.scene.size(),
                );
                let mut encoder = self.device.create_command_encoder(&Default::default());
                {
                    let mut pass = encoder.begin_compute_pass(&Default::default());
                    pass.set_pipeline(&pipeline);
                    pass.set_bind_group(0, &group, &[]);
                    pass.dispatch_workgroups(WIDTH.div_ceil(8), HEIGHT.div_ceil(8), 1);
                }
                self.queue.submit([encoder.finish()]);
                let stored = read_bytes(&self.device, &self.queue, &self.scene, 8);
                let same = stored
                    .iter()
                    .zip(&effects_bytes)
                    .filter(|(a, b)| a == b)
                    .count();
                println!(
                    "{label}: minimal storage copy matches {same}/{} bytes",
                    effects_bytes.len()
                );
                assert_eq!(
                    stored, effects_bytes,
                    "{label}: minimal storage copy differs"
                );
                let profile = ShaderProfile::WorldDry;
                let meta = profile.atomic_pass("output").unwrap();
                let original = profile.source(meta["file"].as_str().unwrap()).unwrap();
                let helpers = original.rsplit_once("@compute").unwrap().0;
                assert!(!helpers.contains("@compute"), "expected one Output entry");
                let diagnostics = [
                    r#"
@compute @workgroup_size(8,8)
fn diagnosticGid(@builtin(global_invocation_id) gid:vec3u) {
  if(any(gid.xy>=textureDimensions(fxColor))) {return;}
  textureStore(sceneOut,vec2i(gid.xy),textureLoad(fxColor,vec2i(gid.xy)));
}
"#,
                    r#"
@compute @workgroup_size(8,8)
fn diagnosticView(@builtin(global_invocation_id) gid:vec3u) {
  let pixel=proPixelCoord(gid);
  if(any(pixel<vec2i(0)) || any(vec2u(pixel)>=textureDimensions(fxColor))) {return;}
  textureStore(sceneOut,pixel,textureLoad(fxColor,pixel));
}
"#,
                    r#"
@compute @workgroup_size(8,8)
fn diagnosticCopyFocus(@builtin(global_invocation_id) gid:vec3u) {
  let pixel=proPixelCoord(gid);
  if(any(pixel<vec2i(0)) || any(vec2u(pixel)>=textureDimensions(fxColor))) {return;}
  textureStore(sceneOut,pixel,textureLoad(fxColor,pixel));
  proStoreFocus(pixel,loadPrimaryHit(pixel),0.0);
}
"#,
                ];
                let scene_layout = super::pipelines::create_scene_bind_group_layout(
                    &self.device,
                    wgpu::ShaderStages::COMPUTE,
                );
                let specs = pro_resources::image_bindings("output").unwrap();
                let image_layout =
                    self.device
                        .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                            label: Some("diagnostic-production-output-images"),
                            entries: &pro_resources::layout_entries(&specs),
                        });
                let layout = self
                    .device
                    .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                        label: Some("diagnostic-production-output-layout"),
                        bind_group_layouts: &[&scene_layout, &image_layout],
                        push_constant_ranges: &[],
                    });
                let images = pro_resources::bind_images(
                    &self.device,
                    &image_layout,
                    &specs,
                    &targets.primary,
                    &[(5, source), (6, &self.scene), (7, &self.focus)],
                )
                .unwrap();
                let mut variants: Vec<(&str, String, bool)> =
                    ["diagnosticGid", "diagnosticView", "diagnosticCopyFocus"]
                        .into_iter()
                        .zip(diagnostics)
                        .map(|(entry, body)| (entry, format!("{helpers}{body}"), true))
                        .collect();
                let focus_store = "proStoreFocus(pixel, hit, focusRadiusPx);";
                assert_eq!(original.matches(focus_store).count(), 1);
                variants.push(("outputMain", original.replace(focus_store, ""), false));
                variants.push(("outputMain", original.to_owned(), false));
                variants.push(("outputMain", original.replace(focus_store, "").replace("  textureStore(sceneOut, pixel, vec4f(col, proHistoryEligibility(pixel, hit)));", "  proStoreFocus(pixel, hit, focusRadiusPx);\n  textureStore(sceneOut, pixel, vec4f(col, proHistoryEligibility(pixel, hit)));"), false));
                for (variant, (entry, diagnostic, strict)) in variants.into_iter().enumerate() {
                    // One entry per module avoids duplicate DXC helper emission.
                    let module = self
                        .device
                        .create_shader_module(wgpu::ShaderModuleDescriptor {
                            label: Some("diagnostic-production-layout-copy"),
                            source: wgpu::ShaderSource::Wgsl(diagnostic.into()),
                        });
                    let pipeline =
                        self.device
                            .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                                label: Some(entry),
                                layout: Some(&layout),
                                module: &module,
                                entry_point: Some(entry),
                                compilation_options: Default::default(),
                                cache: None,
                            });
                    self.queue.write_texture(
                        self.scene.as_image_copy(),
                        &vec![0xa5; effects_bytes.len()],
                        wgpu::TexelCopyBufferLayout {
                            offset: 0,
                            bytes_per_row: Some(WIDTH * 8),
                            rows_per_image: Some(HEIGHT),
                        },
                        self.scene.size(),
                    );
                    let mut encoder = self.device.create_command_encoder(&Default::default());
                    {
                        let mut pass = encoder.begin_compute_pass(&Default::default());
                        pass.set_pipeline(&pipeline);
                        pass.set_bind_group(0, captured.scene_bind_group(), &[]);
                        pass.set_bind_group(1, &images, &[]);
                        pass.dispatch_workgroups(WIDTH.div_ceil(8), HEIGHT.div_ceil(8), 1);
                    }
                    self.queue.submit([encoder.finish()]);
                    let stored = read_bytes(&self.device, &self.queue, &self.scene, 8);
                    let same = stored
                        .iter()
                        .zip(&effects_bytes)
                        .filter(|(a, b)| a == b)
                        .count();
                    println!(
                        "{label}: variant{variant} {entry} production layout matches {same}/{} bytes",
                        effects_bytes.len()
                    );
                    if strict {
                        assert_eq!(stored, effects_bytes, "{label}: {entry} copy differs");
                    } else {
                        println!(
                            "{label}: variant{variant} Output HDR error={}",
                            max_abs_diff(&finite_rgba(&stored, "Output without focus"), &effects)
                        );
                    }
                }
            }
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
        let validation = pollster::block_on(self.device.pop_error_scope());
        assert!(
            validation.is_none(),
            "{label}: GPU validation error: {validation:?}"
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

#[test]
#[ignore = "Explicit Vulkan/DX12 per-pixel HDR parity; requires both GPU backends"]
fn native_atmosphere_cross_backend_gpu() {
    assert!(
        std::env::var("AIR_GPU_OUTPUT_REPEAT_MODE")
            .unwrap_or_default()
            .is_empty(),
        "Parity must run the ordinary single-submit frame"
    );
    let body = Vec3::new(0., -BODY_RADIUS, 0.);
    let (origin, _, _, _) = surface_frame(body, BODY_RADIUS, 23., 0.);
    let up = Vec3::body_up(origin, body);
    let surface_eye = origin.add(up.scale(1.65));
    let orbit_eye = origin.add(up.scale(400_000.));
    let surface = planet_view(
        surface_eye,
        body,
        BODY_RADIUS,
        &ball_camera_basis(surface_eye, body, 0., 78., 0.),
    );
    let orbit = planet_view(
        orbit_eye,
        body,
        BODY_RADIUS,
        &ball_camera_basis(orbit_eye, body, 90., -8., 0.),
    );
    let mut reference = Vec::new();
    for backend in [wgpu::Backends::VULKAN, wgpu::Backends::DX12] {
        let mut gpu = GpuCtx::boot(backend);
        for (i, (view, enabled, scale)) in [
            (&surface, 1., THICKNESS_OK),
            (&surface, 0., THICKNESS_OK),
            (&surface, 1., THICKNESS_OK),
            (&orbit, 1., THICKNESS_OK),
            (&orbit, 0., THICKNESS_OK),
            (&orbit, 1., THICKNESS_LEGACY),
            (&orbit, 1., THICKNESS_OK),
        ]
        .into_iter()
        .enumerate()
        {
            let (_, pixels) = gpu.render(&frame_for(enabled, scale), view, "cross-backend HDR");
            if backend == wgpu::Backends::VULKAN {
                reference.push(pixels);
            } else {
                for (pixel, (actual, expected)) in pixels.iter().zip(&reference[i]).enumerate() {
                    for channel in 0..4 {
                        let error = (actual[channel] - expected[channel]).abs();
                        let tolerance = 0.002 + 0.002 * expected[channel].abs();
                        assert!(error <= tolerance,
                            "case{i} pixel{pixel} channel{channel}: DX12={} Vulkan={} error={error} tolerance={tolerance}",actual[channel],expected[channel]);
                    }
                }
                println!(
                    "cross-backend case{i} max HDR error={}",
                    max_abs_diff(&pixels, &reference[i])
                );
            }
        }
        assert!(
            gpu.output_identity_errors.is_empty(),
            "{:?}",
            gpu.output_identity_errors
        );
    }
}
