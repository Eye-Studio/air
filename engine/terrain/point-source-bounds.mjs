const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const STRIDE = 6;

function adjacent(value, upward, scratch) {
  if (value === 0) return upward ? Number.MIN_VALUE : -Number.MIN_VALUE;
  scratch.setFloat64(0, value);
  const bits = scratch.getBigUint64(0);
  scratch.setBigUint64(0, bits + ((value > 0) === upward ? 1n : -1n));
  return scratch.getFloat64(0);
}

// This separate scope deliberately cannot retain the preparation samples.
function makeOwner(blocks, width, height, blockSize, columns) {
  function query(rect) {
    if (!rect || typeof rect !== 'object') throw new TypeError('Expected a cell rectangle');
    const { x0, y0, x1, y1 } = rect;
    if (![x0, y0, x1, y1].every(Number.isInteger)
      || x0 < 0 || y0 < 0 || x0 >= x1 || y0 >= y1
      || x1 > width - 1 || y1 > height - 1) {
      throw new RangeError('Expected a nonempty half-open integer cell rectangle');
    }
    let hmin = Infinity, hmax = -Infinity;
    let dxmin = Infinity, dxmax = -Infinity;
    let dymin = Infinity, dymax = -Infinity;
    let visitedBlocks = 0;
    const lastX = Math.floor((x1 - 1) / blockSize);
    const lastY = Math.floor((y1 - 1) / blockSize);
    for (let by = Math.floor(y0 / blockSize); by <= lastY; by++) {
      for (let bx = Math.floor(x0 / blockSize); bx <= lastX; bx++) {
        const i = (by * columns + bx) * STRIDE;
        hmin = Math.min(hmin, blocks[i]);
        hmax = Math.max(hmax, blocks[i + 1]);
        dxmin = Math.min(dxmin, blocks[i + 2]);
        dxmax = Math.max(dxmax, blocks[i + 3]);
        dymin = Math.min(dymin, blocks[i + 4]);
        dymax = Math.max(dymax, blocks[i + 5]);
        visitedBlocks++;
      }
    }
    return { height: [hmin, hmax], dx: [dxmin, dxmax], dy: [dymin, dymax], visitedBlocks };
  }
  return Object.freeze({ width, height, byteLength: blocks.byteLength, blockSize, query });
}

/**
 * Prepare immutable CPU bounds over bilinear cells. dx/dy are signed height
 * changes per source-cell coordinate, not a GPU-f32 arithmetic certificate.
 * byteLength counts the retained Float64 block metadata (six values per block).
 */
export function preparePointSourceBounds(samples, width, height, {
  blockSize = 8, maxBytes = DEFAULT_MAX_BYTES,
} = {}) {
  if (!(samples instanceof Float32Array)
    || (typeof SharedArrayBuffer !== 'undefined' && samples.buffer instanceof SharedArrayBuffer)) {
    throw new TypeError('Expected owned, non-shared Float32Array samples');
  }
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
    || samples.length !== width * height) {
    throw new RangeError('Expected dimensions 3..1025 and exactly width * height samples');
  }
  if (!Number.isSafeInteger(blockSize) || blockSize < 1
    || !Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('Expected a positive integer blockSize and nonnegative integer maxBytes');
  }
  const columns = Math.ceil((width - 1) / blockSize);
  const rows = Math.ceil((height - 1) / blockSize);
  const byteLength = columns * rows * STRIDE * Float64Array.BYTES_PER_ELEMENT;
  if (byteLength > maxBytes) throw new RangeError('Point source bounds exceed maxBytes');
  for (const value of samples) {
    if (!Number.isFinite(value) || value < -12000 || value > 10000) {
      throw new RangeError('Samples must be finite heights in [-12000, 10000]');
    }
  }
  const blocks = new Float64Array(byteLength / Float64Array.BYTES_PER_ELEMENT);
  const scratch = new DataView(new ArrayBuffer(8));
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < columns; bx++) {
      let hmin = Infinity, hmax = -Infinity;
      let dxmin = Infinity, dxmax = -Infinity;
      let dymin = Infinity, dymax = -Infinity;
      const endX = Math.min((bx + 1) * blockSize, width - 1);
      const endY = Math.min((by + 1) * blockSize, height - 1);
      for (let y = by * blockSize; y < endY; y++) {
        for (let x = bx * blockSize; x < endX; x++) {
          const i = y * width + x;
          const a = samples[i], b = samples[i + 1];
          const c = samples[i + width], d = samples[i + width + 1];
          hmin = Math.min(hmin, a, b, c, d);
          hmax = Math.max(hmax, a, b, c, d);
          dxmin = Math.min(dxmin, b - a, d - c);
          dxmax = Math.max(dxmax, b - a, d - c);
          dymin = Math.min(dymin, c - a, d - b);
          dymax = Math.max(dymax, c - a, d - b);
        }
      }
      const i = (by * columns + bx) * STRIDE;
      blocks[i] = hmin;
      blocks[i + 1] = hmax;
      // A single adjacent-f64 step encloses each correctly rounded subtraction.
      blocks[i + 2] = adjacent(dxmin, false, scratch);
      blocks[i + 3] = adjacent(dxmax, true, scratch);
      blocks[i + 4] = adjacent(dymin, false, scratch);
      blocks[i + 5] = adjacent(dymax, true, scratch);
    }
  }
  return makeOwner(blocks, width, height, blockSize, columns);
}
