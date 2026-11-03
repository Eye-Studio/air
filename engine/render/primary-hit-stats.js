(function () {
  'use strict';

  const MAX_BYTES = 64 * 1024 * 1024;
  // Raster outputs add bit16 after transport (character18, rigid80).
  const KNOWN_FLAGS = 1 | 2 | 4 | 8 | 16 | 64;

  // Diagnostic-only readback layout. Each buffer includes its final padded row.
  function getLayout(width, height, { includeColor = false } = {}) {
    if (typeof includeColor !== 'boolean') throw new TypeError('includeColor must be boolean');
    if (!Number.isSafeInteger(width) || width <= 0 ||
        !Number.isSafeInteger(height) || height <= 0) {
      throw new RangeError('Primary hit dimensions must be positive safe integers');
    }
    const row0 = Math.ceil(width * 16 / 256) * 256;
    const row2 = Math.ceil(width * 8 / 256) * 256;
    const totalBytes = (row0 + row2 + (includeColor ? row2 : 0)) * height;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_BYTES) {
      throw new RangeError('Primary hit layout exceeds 64 MiB');
    }
    const layout = {
      width, height, pixels: width * height,
      hit0: { bytesPerPixel: 16, bytesPerRow: row0, byteLength: row0 * height },
      hit2: { bytesPerPixel: 8, bytesPerRow: row2, byteLength: row2 * height },
      totalBytes,
    };
    if (includeColor) layout.hit1 = { bytesPerPixel: 8, bytesPerRow: row2, byteLength: row2 * height };
    return layout;
  }

  function byteView(value, required, name) {
    let view;
    if (value instanceof ArrayBuffer) {
      view = new DataView(value);
    } else if (ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer) {
      view = new DataView(value.buffer, value.byteOffset, value.byteLength);
    } else {
      throw new TypeError(name + ' must be an ArrayBuffer or byte view');
    }
    if (view.byteLength < required) {
      throw new RangeError(name + ' is shorter than the padded layout');
    }
    return view;
  }

  function halfFloat(bits) {
    const sign = (bits & 0x8000) ? -1 : 1;
    const exponent = (bits >>> 10) & 31;
    const fraction = bits & 1023;
    if (exponent === 31) return fraction ? NaN : sign * Infinity;
    if (exponent === 0) return sign * fraction * 2 ** -24;
    return sign * (1024 + fraction) * 2 ** (exponent - 25);
  }

  // No GPU work, admission/culling decisions, or per-pixel allocations.
  function analyze({ width, height, hit0, hit2, hit1 }) {
    const layout = getLayout(width, height, { includeColor: hit1 !== undefined });
    const distanceView = byteView(hit0, layout.hit0.byteLength, 'hit0');
    const flagsView = byteView(hit2, layout.hit2.byteLength, 'hit2');
    const colorView = hit1 === undefined ? null : byteView(hit1, layout.hit1.byteLength, 'hit1');
    const stats = {
      pixels: layout.pixels, validHits: 0, miss: 0, unknown: 0,
      ring: 0, water: 0, character: 0, body: 0, rigid: 0, ordinary: 0,
      primaryGlass: 0, conservativeTransmission: 0,
      minDistance: null, maxDistance: null,
    };
    const vectorStats = () => ({ min: [null, null, null], max: [null, null, null],
      mean: [null, null, null], invalidComponents: [0, 0, 0] });
    const sample = () => ({ x: 0, y: 0, distance: 0, normal: [null, null, null], albedo: [null, null, null] });
    const detail = colorView ? { count: 0, distance: { min: null, max: null, mean: null },
      normal: vectorStats(), albedo: vectorStats(), nearest: sample(), farthest: sample(),
      bands: Array.from({ length: 8 }, (_, i) => ({ startRow: Math.ceil(i * height / 8),
        endRow: Math.ceil((i + 1) * height / 8), count: 0, minDistance: null, maxDistance: null })) } : null;
    const normalSum = [0, 0, 0], albedoSum = [0, 0, 0];
    let distanceSum = 0;
    for (let y = 0; y < height; y++) {
      const row0 = y * layout.hit0.bytesPerRow;
      const row2 = y * layout.hit2.bytesPerRow;
      for (let x = 0; x < width; x++) {
        const t = distanceView.getFloat32(row0 + x * 16 + 12, true);
        const flags = halfFloat(flagsView.getUint16(row2 + x * 8 + 4, true));
        if (!Number.isFinite(t) || !Number.isInteger(flags) || flags < 0 ||
            flags > KNOWN_FLAGS || (flags & ~KNOWN_FLAGS) !== 0) {
          stats.unknown++;
          continue;
        }
        if (t < 0) {
          stats.miss++;
          continue;
        }
        stats.validHits++;
        if (stats.minDistance === null || t < stats.minDistance) stats.minDistance = t;
        if (stats.maxDistance === null || t > stats.maxDistance) stats.maxDistance = t;
        // Classes overlap: a valid hit contributes to every set flag, not a partition.
        if (flags & 1) {
          stats.body++;
          if (detail) {
            const near = detail.count === 0 || t < detail.distance.min;
            const far = detail.count === 0 || t > detail.distance.max;
            detail.count++;
            distanceSum += t;
            if (near) detail.distance.min = t;
            if (far) detail.distance.max = t;
            const band = detail.bands[Math.floor(y * 8 / height)];
            band.count++;
            if (band.minDistance === null || t < band.minDistance) band.minDistance = t;
            if (band.maxDistance === null || t > band.maxDistance) band.maxDistance = t;
            if (near) { detail.nearest.x = x; detail.nearest.y = y; detail.nearest.distance = t; }
            if (far) { detail.farthest.x = x; detail.farthest.y = y; detail.farthest.distance = t; }
            for (let c = 0; c < 3; c++) {
              const n = distanceView.getFloat32(row0 + x * 16 + c * 4, true);
              const a = halfFloat(colorView.getUint16(y * layout.hit1.bytesPerRow + x * 8 + c * 2, true));
              // Means exclude nonfinite components independently; no normal remapping or albedo clamp.
              for (let kind = 0; kind < 2; kind++) {
                const value = kind === 0 ? n : a;
                const aggregate = kind === 0 ? detail.normal : detail.albedo;
                const sum = kind === 0 ? normalSum : albedoSum;
                if (!Number.isFinite(value)) aggregate.invalidComponents[c]++;
                else {
                  if (aggregate.min[c] === null || value < aggregate.min[c]) aggregate.min[c] = value;
                  if (aggregate.max[c] === null || value > aggregate.max[c]) aggregate.max[c] = value;
                  sum[c] += value;
                }
              }
              if (near) { detail.nearest.normal[c] = Number.isFinite(n) ? n : null; detail.nearest.albedo[c] = Number.isFinite(a) ? a : null; }
              if (far) { detail.farthest.normal[c] = Number.isFinite(n) ? n : null; detail.farthest.albedo[c] = Number.isFinite(a) ? a : null; }
            }
          }
        }
        if (flags & 2) stats.character++;
        if (flags & 4) { stats.ring++; stats.primaryGlass++; }
        if (flags & 8) stats.water++;
        if (flags & 64) stats.rigid++;
        if ((flags & ~16) === 0) stats.ordinary++;
        if (flags & (4 | 8)) stats.conservativeTransmission++;
      }
    }
    if (detail) {
      detail.distance.mean = detail.count ? distanceSum / detail.count : null;
      for (let c = 0; c < 3; c++) {
        const nc = detail.count - detail.normal.invalidComponents[c];
        const ac = detail.count - detail.albedo.invalidComponents[c];
        detail.normal.mean[c] = nc ? normalSum[c] / nc : null;
        detail.albedo.mean[c] = ac ? albedoSum[c] / ac : null;
      }
      if (!detail.count) { detail.nearest = null; detail.farthest = null; }
      // Bounded pixel witnesses include misses/unknowns, not just body hits.
      const columns = Math.min(16, width), rows = Math.min(16, height), samples = [];
      const finiteOrNull = value => Number.isFinite(value) ? value : null;
      for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
        const x = Math.floor((column + .5) * width / columns), y = Math.floor((row + .5) * height / rows);
        const at = y * layout.hit0.bytesPerRow + x * 16;
        samples.push({ x, y, distance: finiteOrNull(distanceView.getFloat32(at + 12, true)),
          flags: finiteOrNull(halfFloat(flagsView.getUint16(y * layout.hit2.bytesPerRow + x * 8 + 4, true))),
          normal: [0, 1, 2].map(c => finiteOrNull(distanceView.getFloat32(at + c * 4, true))),
          albedo: [0, 1, 2].map(c => finiteOrNull(halfFloat(colorView.getUint16(y * layout.hit1.bytesPerRow + x * 8 + c * 2, true)))) });
      }
      detail.sampleGrid = { columns, rows, samples };
      stats.bodyDetail = detail;
    }
    return stats;
  }

  window.EnginePrimaryHitStats = Object.freeze({ getLayout, analyze });
})();
