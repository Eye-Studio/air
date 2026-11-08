// Four-point randomized (0,2)-net, not a progressive sequence or a denoiser.
// Each frame covers every quadrant and every radial/angular quarter once.
export const stratifiedPathSamplerWGSL = `
fn pathCosineSample(pixel: vec2i, tick: u32, index: u32) -> vec3f {
  let pixelSeed = pathMixBits(bitcast<u32>(pixel.x))
    ^ pathMixBits(bitcast<u32>(pixel.y) + 0x9e3779b9u)
    ^ pathMixBits(tick + 0x85ebca6bu);
  let seed = pixelSeed ^ pathMixBits(index + 0xc2b2ae35u);
  let xi = vec2f(f32(pathMixBits(seed) >> 8u),
                 f32(pathMixBits(seed ^ 0x68bc21ebu) >> 8u)) / 16777216.0;
  let radial = (((index & 1u) << 1u) | (index >> 1u)) ^ (pixelSeed & 3u);
  let angular = (((index & 1u) * 2u) ^ ((index >> 1u) * 3u)) ^ ((pixelSeed >> 2u) & 3u);
  let r2 = (f32(radial) + xi.x) * 0.25;
  let phi = (f32(angular) + xi.y) * (6.28318530718 * 0.25);
  return vec3f(sqrt(r2) * cos(phi), sqrt(r2) * sin(phi), sqrt(1.0 - r2));
}
`;

export function replaceIndirectSampler(source) {
  const start = source.indexOf('fn pathCosineSample(');
  const end = source.indexOf('\nfn pathIndirect(', start);
  if (start < 0 || end < start || source.indexOf('fn pathCosineSample(', start + 1) >= 0)
    throw Error('Ambiguous indirect sampler source');
  return source.slice(0, start) + stratifiedPathSamplerWGSL.trimStart() + source.slice(end);
}

const mix = value => {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
};

// CPU oracle only. GPU parity is a separate gate before engine promotion.
export function sampleIndirectDirection(pixel, tick, index, stratified = true) {
  const pixelSeed = mix(pixel[0]) ^ mix((pixel[1] + 0x9e3779b9) >>> 0) ^ mix((tick + 0x85ebca6b) >>> 0);
  const seed = pixelSeed ^ mix((index + 0xc2b2ae35) >>> 0);
  const xi = [(mix(seed) >>> 8) / 16777216, (mix(seed ^ 0x68bc21eb) >>> 8) / 16777216];
  const radial = stratified ? ((((index & 1) << 1) | (index >>> 1)) ^ (pixelSeed & 3)) : index;
  const angular = stratified ? ((((index & 1) * 2) ^ ((index >>> 1) * 3)) ^ ((pixelSeed >>> 2) & 3)) : 0;
  const r2 = Math.fround(Math.fround(radial + xi[0]) * 0.25);
  const phi = stratified
    ? Math.fround(Math.fround(angular + xi[1]) * Math.fround(6.28318530718 * 0.25))
    : Math.fround(xi[1] * Math.fround(6.28318530718));
  const r = Math.fround(Math.sqrt(r2));
  return [Math.fround(r * Math.cos(phi)), Math.fround(r * Math.sin(phi)), Math.fround(Math.sqrt(1 - r2))];
}
