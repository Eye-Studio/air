/**
 * Row-major summaries for every 4x4 block, with x varying fastest.
 * Each record is [heightMin, heightMax, dxMin, dxMax, dyMin, dyMax].
 * At 1025x1025 the owned output is 25,067,616 bytes (23.91 MiB).
 * This is only a CPU summary; it defines no terrain packet or GPU ABI.
 */
export function buildPointTraceSummary(samples, width, height) {
  if (!(samples instanceof Float32Array)) {
    throw new TypeError('samples must be a Float32Array');
  }
  if (!Number.isInteger(width) || !Number.isInteger(height)
      || width < 4 || width > 1025 || height < 4 || height > 1025) {
    throw new RangeError('width and height must be integers in 4..1025');
  }
  if (samples.length !== width * height) {
    throw new RangeError('samples length must equal width * height');
  }
  for (const value of samples) {
    if (!Number.isFinite(value) || value < -12000 || value > 10000) {
      throw new RangeError('elevations must be finite and in -12000..10000');
    }
  }

  const result = new Float32Array((width - 3) * (height - 3) * 6);
  let output = 0;
  for (let y = 0; y < height - 3; y++) {
    for (let x = 0; x < width - 3; x++) {
      let heightMin = Math.fround(1e30), heightMax = Math.fround(-1e30);
      let dxMin = Math.fround(1e30), dxMax = Math.fround(-1e30);
      let dyMin = Math.fround(1e30), dyMax = Math.fround(-1e30);
      for (let row = 0; row < 4; row++) {
        const i = (y + row) * width + x;
        const a = samples[i], b = samples[i + 1];
        const c = samples[i + 2], d = samples[i + 3];
        // Keep the canonical WGSL reduction trees and f32 subtractions.
        heightMin = Math.min(heightMin, Math.min(Math.min(a, b), Math.min(c, d)));
        heightMax = Math.max(heightMax, Math.max(Math.max(a, b), Math.max(c, d)));
        const dx0 = Math.fround(b - a), dx1 = Math.fround(c - b);
        const dx2 = Math.fround(d - c);
        dxMin = Math.min(dxMin, Math.min(Math.min(dx0, dx1), dx2));
        dxMax = Math.max(dxMax, Math.max(Math.max(dx0, dx1), dx2));
        if (row > 0) {
          const dy0 = Math.fround(a - samples[i - width]);
          const dy1 = Math.fround(b - samples[i - width + 1]);
          const dy2 = Math.fround(c - samples[i - width + 2]);
          const dy3 = Math.fround(d - samples[i - width + 3]);
          dyMin = Math.min(dyMin, Math.min(Math.min(dy0, dy1), Math.min(dy2, dy3)));
          dyMax = Math.max(dyMax, Math.max(Math.max(dy0, dy1), Math.max(dy2, dy3)));
        }
      }
      result.set([heightMin, heightMax, dxMin, dxMax, dyMin, dyMax], output);
      output += 6;
    }
  }
  return result;
}
