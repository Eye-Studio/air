// Noisy physical aperture estimator building block, not denoising/FPS acceptance
// or a temporal policy. Finite deterministic hashes are not a continuum proof
// of unbiasedness for arbitrary integrands.
const uint32 = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
function validate(sampleIndex, count, seed) {
  if (!Number.isInteger(count) || count < 4 || count > 4096 || count % 4 !== 0
      || !Number.isInteger(sampleIndex) || sampleIndex < 0 || sampleIndex >= count || !uint32(seed))
    throw RangeError('Require valid aperture index, multiple-of-four count and uint32 seed');
}
function hash(value) {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}
const f = Math.fround;
const midpoint = value => Math.min(f(1 - 2 ** -24), Math.max(2 ** -25, f(f((value >>> 8) + .5) * 2 ** -24)));

export function packAperturePixelFrame({ sampleIndex, count, seed = 0, enabled = false } = {}) {
  validate(sampleIndex, count, seed);
  if (typeof enabled !== 'boolean') throw RangeError('Aperture enabled must be boolean');
  return new Uint8Array(new Uint32Array([sampleIndex, count, seed, enabled ? 1 : 0]).buffer);
}

export function sampleAperturePixel({ pixel, sampleIndex, count, seed = 0 } = {}) {
  validate(sampleIndex, count, seed);
  if (!Array.isArray(pixel) || pixel.length !== 2 || ![0, 1].every(i => Object.hasOwn(pixel, i) && uint32(pixel[i])))
    throw RangeError('Aperture pixel must contain two uint32 coordinates');
  const q = Math.floor(sampleIndex / 4), strata = count / 4;
  const key = hash((pixel[0] ^ hash((pixel[1] ^ seed) >>> 0) ^ Math.imul(q, 0x9e3779b9)) >>> 0);
  const u = midpoint(hash((key ^ 0xa511e9b3) >>> 0));
  const radius = f(Math.sqrt(f(f(q + u) / strata)));
  const angle = f(midpoint(hash((key ^ 0x63d83595) >>> 0)) * f(6.283185307179586));
  let x = f(radius * f(Math.cos(angle))), y = f(radius * f(Math.sin(angle)));
  const squared = f(f(x * x) + f(y * y));
  // q+u and trig rounding can still reach the outer boundary. Correct only
  // that boundary, once before quarter turns, with the matching shader guard.
  if (squared >= 1) {
    const scale = f(f(1 - 2 ** -20) / f(Math.sqrt(squared)));
    x = f(x * scale); y = f(y * scale);
  }
  return [[x, y], [-y, x], [-x, -y], [y, -x]][sampleIndex % 4];
}
