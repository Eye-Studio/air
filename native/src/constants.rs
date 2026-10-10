pub const MAX_SPHERES: usize = 32;
pub const MAX_BOXES: usize = 32;
pub const MAX_LINE_LIGHTS: usize = 8;
/// Shared `FrameUniforms` ABI: 31 vec4 values = 496 bytes (matches browser/WGSL).
pub const UNIFORM_BUFFER_SIZE: usize = 31 * 16;
pub const SCENE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
pub const FOCUS_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

pub const BODY_RADIUS: f64 = 6_371_000.0;

/// Cap decoded scene textures — full 16k earth JPEG decode blocks the CPU for minutes.
pub const MAX_SCENE_TEXTURE_DIM: u32 = 4096;
