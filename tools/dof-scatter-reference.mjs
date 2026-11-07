const MAX_WORK = 33554432;

function validateArray(value, length, name, maximum = Infinity) {
  const typed = value instanceof Float32Array || value instanceof Float64Array;
  if ((!typed && !Array.isArray(value)) || value.length !== length ||
      (typed && typeof SharedArrayBuffer !== 'undefined' && value.buffer instanceof SharedArrayBuffer)) {
    throw TypeError(`${name} requires an exact nonshared numeric array`);
  }
  for (let i = 0; i < length; i++) {
    if ((!typed && !Object.hasOwn(value, i)) || !Number.isFinite(value[i]) || value[i] < 0 || value[i] > maximum)
      throw RangeError(`${name} values must be finite, nonnegative and within range`);
  }
}

// Half-resolution integer pixel centers. Radius inputs remain full-resolution pixels.
// This is a discrete quadrature reference, not exact circle integration or visibility.
export function scatterDofReference({ width, height, rgba, radii, channel = 0 } = {}) {
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1 ||
      !Number.isSafeInteger(width * height) || width * height > 65536) throw RangeError('Require 1..65536 pixels');
  if (!Number.isInteger(channel) || channel < 0 || channel > 2) throw RangeError('Require RGB channel 0..2');
  const count = width * height;
  validateArray(rgba, count * 4, 'RGBA');
  validateArray(radii, count, 'Radii', 32);
  const activeRadii = new Map();
  for (let p = 0; p < count; p++) if (rgba[p * 4 + channel] > 0)
    activeRadii.set(radii[p], (activeRadii.get(radii[p]) || 0) + 1);
  let work = 0;
  for (const [radius, sources] of activeRadii) {
    const reach = Math.ceil(radius * 0.5 + 0.5);
    const cells = (2 * reach + 1) ** 2;
    work += radius === 0 ? sources : cells * (64 + sources);
    if (work > MAX_WORK) throw RangeError('Reference exceeds bounded quadrature/scatter work');
  }
  const stencils = new Map();
  for (const radius of activeRadii.keys()) {
    const entries = [];
    let total = 0;
    if (radius > 0) {
      const half = radius * 0.5, reach = Math.ceil(half + 0.5);
      for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) {
        let hits = 0;
        for (let sy = 0; sy < 8; sy++) for (let sx = 0; sx < 8; sx++) {
          const dx = x + (2 * sx - 7) / 16, dy = y + (2 * sy - 7) / 16;
          if (dx * dx + dy * dy <= half * half) hits++;
        }
        if (hits) { entries.push([x, y, hits]); total += hits; }
      }
    }
    // A sub-quadrature disc has no sampled area: use its limiting pixel impulse.
    // Explicitly identity also for radius zero; never divide by a zero stencil sum.
    stencils.set(radius, total ? entries.map(([x, y, hits]) => [x, y, hits / total]) : [[0, 0, 1]]);
  }
  const output = new Float64Array(count);
  for (let p = 0; p < count; p++) {
    const value = rgba[p * 4 + channel];
    if (value === 0) continue;
    const x = p % width, y = Math.floor(p / width);
    for (const [dx, dy, weight] of stencils.get(radii[p])) {
      const tx = x + dx, ty = y + dy;
      if (tx >= 0 && tx < width && ty >= 0 && ty < height) output[ty * width + tx] += value * weight;
    }
  }
  if (!output.every(Number.isFinite)) throw RangeError('Scattered radiance overflows binary64');
  return output;
}
