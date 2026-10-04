@group(0) @binding(0) var sampleColor: texture_2d<f32>;

@vertex
fn vsMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let positions = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(positions[index], 0.0, 1.0);
}

@fragment
fn fsMain(@builtin(position) position: vec4f) -> @location(0) vec4f {
  // Samples arrive after per-sample optics, before post/display transfer.
  // Additive blending integrates radiance and coverage, never depth or motion.
  return textureLoad(sampleColor, vec2i(position.xy), 0) * 0.25;
}
