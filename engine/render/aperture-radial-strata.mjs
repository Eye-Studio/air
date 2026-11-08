// Finite deterministic physical estimator; no continuum-unbiasedness,
// confidence, denoising or temporal-policy claim. Packet ABI remains unchanged.
export { packAperturePixelFrame as packApertureRadialStrataFrame } from './aperture-pixel-samples.mjs';

const uint32 = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
const f = Math.fround;
function hash(value) {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}
const midpoint = value => Math.min(f(1 - 2 ** -24), Math.max(2 ** -25, f(f((value >>> 8) + .5) * 2 ** -24)));

export function sampleApertureRadialStrata({ pixel, sampleIndex, count, seed = 0 } = {}) {
  if (!Number.isInteger(count) || count < 4 || count > 4096 || count % 4 !== 0
    || !Number.isInteger(sampleIndex) || sampleIndex < 0 || sampleIndex >= count || !uint32(seed)
    || !Array.isArray(pixel) || pixel.length !== 2 || ![0, 1].every(i => Object.hasOwn(pixel, i) && uint32(pixel[i])))
    throw RangeError('Dense uint32 pixel, aperture index, multiple-of-four count and uint32 seed required');
  const q = sampleIndex, strata = count;
  const key = hash((pixel[0] ^ hash((pixel[1] ^ seed) >>> 0) ^ Math.imul(q, 0x9e3779b9)) >>> 0);
  const radial = midpoint(hash((key ^ 0xa511e9b3) >>> 0));
  const radius = f(Math.sqrt(f(f(q + radial) / strata)));
  const angle = f(midpoint(hash((key ^ 0x63d83595) >>> 0)) * f(6.283185307179586));
  let x = f(radius * f(Math.cos(angle))), y = f(radius * f(Math.sin(angle)));
  const squared = f(f(x * x) + f(y * y));
  if (squared >= 1) {
    const scale = f(f(1 - 2 ** -20) / f(Math.sqrt(squared)));
    x = f(x * scale); y = f(y * scale);
  }
  return [x, y];
}
