/** Equal-weight finite disc quadrature, not a bokeh/game or UI-method policy. */
export function buildApertureSamples({ count = 16, seed = 0 } = {}) {
  if (!Number.isInteger(count) || count < 4 || count > 4096 || count % 4 !== 0)
    throw RangeError('Aperture count must be a multiple of four in 4..4096');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw RangeError('Aperture seed must be uint32');
  const strata = count / 4, weight = 1 / count;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  let mixed = seed >>> 0;
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x7feb352d) >>> 0;
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x846ca68b) >>> 0;
  mixed = (mixed ^ (mixed >>> 16)) >>> 0;
  const rotation = mixed / 0x100000000 * (2 * Math.PI);
  const samples = [];
  for (let i = 0; i < strata; i++) {
    const radius = Math.sqrt((i + .5) / strata), angle = rotation + i * goldenAngle;
    const x = Math.fround(radius * Math.cos(angle)), y = Math.fround(radius * Math.sin(angle));
    // The outer stratum remains at least 1/2048 inside r^2=1, much farther
    // than F32 coordinate rounding. Quarter turns reuse exact F32 values.
    for (const lens of [[x, y], [-y, x], [-x, -y], [y, -x]])
      samples.push(Object.freeze({ lens: Object.freeze(lens), weight }));
  }
  return Object.freeze(samples);
}
