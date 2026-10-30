/**
 * CPU-only exact height ranges for PixelIsPoint bilinear cells.
 * Each level stores row-major [minimum, maximum] pairs, x varying fastest;
 * offsetFloats addresses the owned values array. Level 0 spans one cell.
 * A parent covers up to 2x2 children, with no padding cells or resampling.
 * Maximum 1025x1025 nodes: 11 levels, 11,184,808 output bytes.
 * This defines acceleration data, not a terrain packet or GPU traversal ABI.
 */
export function buildHeightRangePyramid(samples, width, height) {
  if (!(samples instanceof Float32Array)) throw TypeError('samples must be a Float32Array');
  if (!Number.isInteger(width) || !Number.isInteger(height)
    || width < 2 || width > 1025 || height < 2 || height > 1025) {
    throw RangeError('width and height must be integers in 2..1025');
  }
  if (samples.length !== width * height) throw RangeError('samples length must equal width * height');
  for (const value of samples) {
    if (!Number.isFinite(value) || value < -12000 || value > 10000) {
      throw RangeError('elevations must be finite and in -12000..10000');
    }
  }

  const levels = [];
  let columns = width - 1, rows = height - 1, cellSpan = 1, offsetFloats = 0;
  for (;;) {
    levels.push(Object.freeze({ cellSpan, width: columns, height: rows, offsetFloats }));
    offsetFloats += columns * rows * 2;
    if (columns === 1 && rows === 1) break;
    columns = Math.ceil(columns / 2); rows = Math.ceil(rows / 2); cellSpan *= 2;
  }
  const values = new Float32Array(offsetFloats);
  const base = levels[0];
  for (let y = 0; y < base.height; y++) for (let x = 0; x < base.width; x++) {
    const node = y * width + x, out = (y * base.width + x) * 2;
    const a = samples[node], b = samples[node + 1];
    const c = samples[node + width], d = samples[node + width + 1];
    values[out] = Math.min(Math.min(a, b), Math.min(c, d));
    values[out + 1] = Math.max(Math.max(a, b), Math.max(c, d));
  }
  for (let level = 1; level < levels.length; level++) {
    const previous = levels[level - 1], current = levels[level];
    for (let y = 0; y < current.height; y++) for (let x = 0; x < current.width; x++) {
      let minimum = Infinity, maximum = -Infinity;
      for (let cy = y * 2; cy < Math.min(y * 2 + 2, previous.height); cy++) {
        for (let cx = x * 2; cx < Math.min(x * 2 + 2, previous.width); cx++) {
          const child = previous.offsetFloats + (cy * previous.width + cx) * 2;
          minimum = Math.min(minimum, values[child]);
          maximum = Math.max(maximum, values[child + 1]);
        }
      }
      const out = current.offsetFloats + (y * current.width + x) * 2;
      values[out] = minimum; values[out + 1] = maximum;
    }
  }
  return Object.freeze({ values, levels: Object.freeze(levels) });
}
