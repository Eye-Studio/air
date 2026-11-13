const RECORD_FLOATS = 8;
const RECORD_BYTES = RECORD_FLOATS * Float32Array.BYTES_PER_ELEMENT;
const fields = Object.freeze(['dxMin', 'dxMax', 'dyMin', 'dyMax', 'heightMin', 'heightMax', 'valid', 'spare']);

/** Budget includes a private source snapshot plus the retained atlas. It excludes
 * the caller's existing input and any caller-requested copyAtlas() allocations.
 * Dimensions describe only valid, nonwrapping 4x4 rectangles; no edge extension.
 */
export function planParentLocalGridCache({ width, height, maxBytes } = {}) {
  if (![width, height].every(v => Number.isSafeInteger(v) && v >= 4)
    || !Number.isSafeInteger(maxBytes) || maxBytes < 0) throw RangeError('Integer dimensions >=4 and explicit nonnegative maxBytes required');
  const recordsWidth = width - 3, recordsHeight = height - 3;
  const recordCount = recordsWidth * recordsHeight;
  const sourceFloats = width * height, atlasFloats = recordCount * RECORD_FLOATS;
  const sourceBytes = sourceFloats * 4, atlasBytes = recordCount * RECORD_BYTES;
  const peakBytes = sourceBytes + atlasBytes, atlasWidth = recordsWidth * 2;
  if (![recordCount, sourceFloats, atlasFloats, sourceBytes, atlasBytes, peakBytes, atlasWidth].every(Number.isSafeInteger)
    || sourceFloats > 0xffffffff || atlasFloats > 0xffffffff) throw RangeError('Grid/cache size exceeds portable array arithmetic');
  if (peakBytes > maxBytes) throw RangeError(`Parent local grid cache budget: ${peakBytes} > ${maxBytes}`);
  return Object.freeze({ width, height, recordsWidth, recordsHeight, recordCount,
    atlasWidth, atlasHeight: recordsHeight, texelsPerRecord: 2, recordFloats: RECORD_FLOATS,
    recordBytes: RECORD_BYTES, sourceBytes, atlasBytes, peakBytes, maxBytes, fields,
    format: 'parent-local-grid-f32x8-v1', arithmeticModel: 'nearest-f32-subtraction-preserved-subnormals',
    gpuCertified: false, runtimeAdmitted: false });
}

/** CPU replica of parentLocalGrid's min/max scan. No quantization, interpolation,
 * FTZ widening or alternate derivative formula. WGSL permitted rounding/FTZ and
 * signed-zero behavior still need separate qualification on the actual backend.
 * The atlas never escapes: copyAtlas() transfers a fresh mutable copy to caller
 * ownership; read() returns a frozen record. Neither can mutate the cache.
 */
export function buildParentLocalGridCache({ data, width, height, maxBytes } = {}) {
  // Admission precedes even validation's data scan or source-copy allocation.
  const metadata = planParentLocalGridCache({ width, height, maxBytes });
  if (!(data instanceof Float32Array) || data.length !== width * height
    || (typeof SharedArrayBuffer !== 'undefined' && data.buffer instanceof SharedArrayBuffer))
    throw TypeError('Unshared Float32Array with exact grid dimensions required');
  const source = new Float32Array(data);
  for (const value of source) {
    if (!Number.isFinite(value) || Math.abs(value) > 12000) throw RangeError('Finite physical heights within [-12000,12000] required');
  }
  const atlas = new Float32Array(metadata.recordCount * RECORD_FLOATS);
  for (let firstY = 0; firstY < metadata.recordsHeight; firstY++) {
    for (let firstX = 0; firstX < metadata.recordsWidth; firstX++) {
      let dxMin = 1e30, dxMax = -1e30, dyMin = 1e30, dyMax = -1e30;
      let heightMin = 1e30, heightMax = -1e30;
      for (let y = 0; y < 4; y++) {
        const at = (firstY + y) * width + firstX;
        const a = source[at], b = source[at + 1], c = source[at + 2], d = source[at + 3];
        heightMin = Math.min(heightMin, Math.min(Math.min(a, b), Math.min(c, d)));
        heightMax = Math.max(heightMax, Math.max(Math.max(a, b), Math.max(c, d)));
        const x0 = Math.fround(b - a), x1 = Math.fround(c - b), x2 = Math.fround(d - c);
        dxMin = Math.min(dxMin, Math.min(Math.min(x0, x1), x2));
        dxMax = Math.max(dxMax, Math.max(Math.max(x0, x1), x2));
        if (y > 0) {
          const y0 = Math.fround(a - source[at - width]);
          const y1 = Math.fround(b - source[at - width + 1]);
          const y2 = Math.fround(c - source[at - width + 2]);
          const y3 = Math.fround(d - source[at - width + 3]);
          dyMin = Math.min(dyMin, Math.min(Math.min(y0, y1), Math.min(y2, y3)));
          dyMax = Math.max(dyMax, Math.max(Math.max(y0, y1), Math.max(y2, y3)));
        }
      }
      atlas.set([dxMin, dxMax, dyMin, dyMax, heightMin, heightMax, 1, 0],
        (firstY * metadata.recordsWidth + firstX) * RECORD_FLOATS);
    }
  }
  return Object.freeze({ metadata,
    read(firstX, firstY) {
      if (!Number.isInteger(firstX) || !Number.isInteger(firstY) || firstX < 0 || firstY < 0
        || firstX >= metadata.recordsWidth || firstY >= metadata.recordsHeight) throw RangeError('Valid 4x4 first coordinate required');
      const at = (firstY * metadata.recordsWidth + firstX) * RECORD_FLOATS;
      return Object.freeze(Array.from(atlas.subarray(at, at + RECORD_FLOATS)));
    },
    copyAtlas() { return new Float32Array(atlas); },
  });
}
