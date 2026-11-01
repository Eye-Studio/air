/** Preparation-only immutable node-height index. Whole overlapped blocks are
 * included, so small queries may be wider than exact node extrema. No samples
 * are resampled or discarded: bilinear consumers include all touched nodes.
 * This is CPU metadata, not a GPU tree ABI or source-generation certificate.
 */
export function prepareBlockedHeightRanges(samples, width, height,
  { blockSize = 4, maxBytes = 16 * 1024 * 1024 } = {}) {
  if (!(samples instanceof Float32Array) || !(samples.buffer instanceof ArrayBuffer)) throw TypeError('Owned f32 height nodes required');
  if (![width, height].every(value => Number.isInteger(value) && value >= 2)
    || width > 4320 || height > 2160 || samples.length !== width * height) throw RangeError('Height node dimensions');
  if (!Number.isInteger(blockSize) || blockSize < 1 || blockSize > 64 || (blockSize & (blockSize - 1)) !== 0
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 64 * 1024 * 1024) throw RangeError('Height range allocation budget');
  const levels = [];
  let columns = Math.ceil(width / blockSize), rows = Math.ceil(height / blockSize), offset = 0, span = 1;
  for (;;) {
    levels.push({ columns, rows, offset, span }); offset += columns * rows * 2;
    if (columns === 1 && rows === 1) break;
    columns = Math.ceil(columns / 2); rows = Math.ceil(rows / 2); span *= 2;
  }
  if (offset * 4 > maxBytes) throw RangeError('Height range allocation budget exceeded');
  const values = new Float32Array(offset), leaf = levels[0];
  for (let y = 0; y < leaf.rows; y++) for (let x = 0; x < leaf.columns; x++) {
    let minimum = Infinity, maximum = -Infinity;
    for (let yy = y * blockSize; yy < Math.min((y + 1) * blockSize, height); yy++) {
      for (let xx = x * blockSize; xx < Math.min((x + 1) * blockSize, width); xx++) {
        const value = samples[yy * width + xx];
        if (!Number.isFinite(value) || value < -12000 || value > 10000) throw RangeError('Height node value');
        minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
      }
    }
    const at = (y * leaf.columns + x) * 2;
    values[at] = minimum; values[at + 1] = maximum;
  }
  for (let i = 1; i < levels.length; i++) {
    const previous = levels[i - 1], next = levels[i];
    for (let y = 0; y < next.rows; y++) for (let x = 0; x < next.columns; x++) {
      let minimum = Infinity, maximum = -Infinity;
      for (let yy = 2 * y; yy < Math.min(2 * y + 2, previous.rows); yy++) {
        for (let xx = 2 * x; xx < Math.min(2 * x + 2, previous.columns); xx++) {
          const at = previous.offset + (yy * previous.columns + xx) * 2;
          minimum = Math.min(minimum, values[at]); maximum = Math.max(maximum, values[at + 1]);
        }
      }
      const at = next.offset + (y * next.columns + x) * 2;
      values[at] = minimum; values[at + 1] = maximum;
    }
  }
  function query({ minX, minY, maxX, maxY } = {}) {
    if (![minX, minY, maxX, maxY].every(Number.isInteger) || minX < 0 || minY < 0
      || maxX > width || maxY > height || minX >= maxX || minY >= maxY) throw RangeError('Nonempty half-open height node rectangle');
    const x0 = Math.floor(minX / blockSize), y0 = Math.floor(minY / blockSize);
    const x1 = Math.ceil(maxX / blockSize), y1 = Math.ceil(maxY / blockSize);
    let minimum = Infinity, maximum = -Infinity, visitedNodes = 0;
    const stack = [levels.length - 1, 0, 0];
    while (stack.length) {
      const y = stack.pop(), x = stack.pop(), i = stack.pop(), level = levels[i];
      const left = x * level.span, top = y * level.span;
      const right = Math.min(leaf.columns, left + level.span), bottom = Math.min(leaf.rows, top + level.span);
      if (right <= x0 || bottom <= y0 || left >= x1 || top >= y1) continue;
      visitedNodes++;
      if (x0 <= left && y0 <= top && x1 >= right && y1 >= bottom) {
        const at = level.offset + (y * level.columns + x) * 2;
        minimum = Math.min(minimum, values[at]); maximum = Math.max(maximum, values[at + 1]);
      } else {
        const child = levels[i - 1];
        for (let yy = 2 * y; yy < Math.min(2 * y + 2, child.rows); yy++) {
          for (let xx = 2 * x; xx < Math.min(2 * x + 2, child.columns); xx++) stack.push(i - 1, xx, yy);
        }
      }
    }
    return Object.freeze({ minimum, maximum, visitedNodes });
  }
  const root = levels.at(-1).offset;
  return Object.freeze({ width, height, blockSize, byteLength: values.byteLength, levels: levels.length,
    minimum: values[root], maximum: values[root + 1], query });
}
