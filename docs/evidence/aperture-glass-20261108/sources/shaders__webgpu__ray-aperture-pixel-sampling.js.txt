(function () {
  function createRayAperturePixelSamplingWGSL() {
    return `
// Noisy physical aperture estimator building block, not denoising/FPS or
// temporal-policy acceptance. Hashes/trig/F32 are finite approximations.
fn aperturePixelHash(input: u32) -> u32 {
  var value = input;
  value = (value ^ (value >> 16u)) * 0x7feb352du;
  value = (value ^ (value >> 15u)) * 0x846ca68bu;
  return value ^ (value >> 16u);
}
fn aperturePixelMidpoint(value: u32) -> f32 {
  return clamp((f32(value >> 8u) + 0.5) * 0.000000059604644775390625,
    0.0000000298023223876953125, 0.9999999403953552);
}
fn aperturePixelSequenceValid(sequence: vec4u) -> bool {
  return sequence.w == 1u && sequence.y >= 4u && sequence.y <= 4096u &&
    sequence.y % 4u == 0u && sequence.x < sequence.y;
}
fn aperturePixelLensAt(pixel: vec2u, sequence: vec4u) -> vec2f {
  if (!aperturePixelSequenceValid(sequence)) { return vec2f(0.0); }
  let q = sequence.x / 4u;
  let strata = sequence.y / 4u;
  let key = aperturePixelHash(pixel.x ^ aperturePixelHash(pixel.y ^ sequence.z) ^ (q * 0x9e3779b9u));
  let radial = aperturePixelMidpoint(aperturePixelHash(key ^ 0xa511e9b3u));
  let radius = sqrt((f32(q) + radial) / f32(strata));
  let angle = aperturePixelMidpoint(aperturePixelHash(key ^ 0x63d83595u)) * 6.283185307179586;
  var point = radius * vec2f(cos(angle), sin(angle));
  let squared = dot(point, point);
  // Guard q+u/trig boundary rounding before exact quarter-turn permutations.
  if (squared >= 1.0) { point *= 0.9999990463256836 / sqrt(squared); }
  switch sequence.x % 4u {
    case 0u: { return point; }
    case 1u: { return vec2f(-point.y, point.x); }
    case 2u: { return -point; }
    default: { return vec2f(point.y, -point.x); }
  }
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayAperturePixelSamplingWGSL,
  });
})();
