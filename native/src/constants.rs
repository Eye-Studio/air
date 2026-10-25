pub const MAX_SPHERES: usize = 32;
pub const MAX_BOXES: usize = 32;
pub const MAX_LINE_LIGHTS: usize = 8;
#[allow(dead_code)]
pub mod scene_abi {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/shaders/generated/ray-scene-abi.rs"
    ));
}

pub const UNIFORM_BUFFER_SIZE: usize = scene_abi::frame_uniforms::SIZE_BYTES;
#[allow(dead_code)]
pub mod post_abi {
    include!(concat!(env!("CARGO_MANIFEST_DIR"),"/shaders/generated/post-abi.rs"));
}
pub const SCENE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub const FOCUS_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

pub const BODY_RADIUS: f64 = 6_371_000.0;

/// Cap decoded scene textures — full 16k earth JPEG decode blocks the CPU for minutes.
pub const MAX_SCENE_TEXTURE_DIM: u32 = 4096;
