const ORIGINAL = `fn aperturePixelLensAt(pixel: vec2u, sequence: vec4u) -> vec2f {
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
}`;
const REPLACEMENT = ORIGINAL.replace('let q = sequence.x / 4u;', 'let q = sequence.x;')
  .replace('let strata = sequence.y / 4u;', 'let strata = sequence.y;')
  .replace('// Guard q+u/trig boundary rounding before exact quarter-turn permutations.', '// Guard the same finite q+u/trig unit-disc boundary.')
  .replace(`  switch sequence.x % 4u {
    case 0u: { return point; }
    case 1u: { return vec2f(-point.y, point.x); }
    case 2u: { return -point; }
    default: { return vec2f(point.y, -point.x); }
  }`, '  return point;');
const HELPERS = Object.freeze({
  aperturePixelHash: `fn aperturePixelHash(input: u32) -> u32 {
  var value = input;
  value = (value ^ (value >> 16u)) * 0x7feb352du;
  value = (value ^ (value >> 15u)) * 0x846ca68bu;
  return value ^ (value >> 16u);
}`,
  aperturePixelMidpoint: `fn aperturePixelMidpoint(value: u32) -> f32 {
  return clamp((f32(value >> 8u) + 0.5) * 0.000000059604644775390625,
    0.0000000298023223876953125, 0.9999999403953552);
}`,
  aperturePixelSequenceValid: `fn aperturePixelSequenceValid(sequence: vec4u) -> bool {
  return sequence.w == 1u && sequence.y >= 4u && sequence.y <= 4096u &&
    sequence.y % 4u == 0u && sequence.x < sequence.y;
}`,
});
export const APERTURE_RADIAL_STRATA_BODIES = Object.freeze({ original: ORIGINAL, replacement: REPLACEMENT });

function exactFunction(source, name, expected, h) {
  if (typeof source !== 'string' || typeof h?.builder?.functionRange !== 'function'
    || [...source.matchAll(new RegExp(`\\bfn\\s+${name}\\s*\\(`, 'g'))].length !== 1
    || h.builder.functionRange(source, name).text !== expected || source.split(expected).length !== 2)
    throw Error(`Unrecognized radial-strata function: ${name}`);
}
function canonicalSampler(h) {
  if (typeof h?.ray?.createRayAperturePixelSamplingWGSL !== 'function') throw TypeError('Canonical aperture sampler required');
  const source = h.ray.createRayAperturePixelSamplingWGSL();
  let remainder = source;
  for (const [name, expected] of Object.entries({ ...HELPERS, aperturePixelLensAt: ORIGINAL })) {
    exactFunction(source, name, expected, h); remainder = remainder.replace(expected, '');
  }
  if (remainder.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').trim())
    throw Error('Unknown code in canonical aperture sampler');
  return source;
}

/** Proof helper only: absence is unchanged; unknown/already-original/duplicate
 * lens bodies reject. The reference h must be the canonical unwrapped context. */
export function restoreRadialStrataSource(code, { h } = {}) {
  if (typeof code !== 'string') throw TypeError('WGSL source string required');
  if (!/\bfn\s+aperturePixelLensAt\s*\(/.test(code)) return code;
  canonicalSampler(h);
  exactFunction(code, 'aperturePixelLensAt', REPLACEMENT, h);
  return code.replace(REPLACEMENT, ORIGINAL);
}

/** Opt-in finite radial-stratum estimator, not continuum-unbiasedness,
 * statistical confidence or image/FPS acceptance. No ordinary bank mutation. */
export function withRadialStrataSampling(h) {
  if (!h?.window?.EngineShaderChunks || h.radialStrataSampling) throw Error('Fresh canonical sampler context required');
  const original = canonicalSampler(h), sampled = original.replace(ORIGINAL, REPLACEMENT);
  const ray = Object.freeze({ ...h.ray, createRayAperturePixelSamplingWGSL: () => sampled });
  return { ...h, ray, window: { ...h.window, EngineShaderChunks: { ...h.window.EngineShaderChunks, webgpuRay: ray } },
    radialStrataSampling: Object.freeze({ sampleIndexIsRadialStratum: true, packetBytes: 16,
      ordinaryAccepted: false, qualityAccepted: false, confidenceAccepted: false,
      scope: 'Finite deterministic physical estimator; no continuum-unbiasedness or confidence claim' }) };
}
