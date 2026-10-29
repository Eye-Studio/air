(function () {
  'use strict';

  const MAX_BYTES = 64 * 1024 * 1024;
  // Raster outputs add bit16 after transport (character18, rigid80).
  const KNOWN_FLAGS = 1 | 2 | 4 | 8 | 16 | 64;

  // Diagnostic-only readback layout. Each buffer includes its final padded row.
  function getLayout(width, height) {
    if (!Number.isSafeInteger(width) || width <= 0 ||
        !Number.isSafeInteger(height) || height <= 0) {
      throw new RangeError('Primary hit dimensions must be positive safe integers');
    }
    const row0 = Math.ceil(width * 16 / 256) * 256;
    const row2 = Math.ceil(width * 8 / 256) * 256;
    const totalBytes = (row0 + row2) * height;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_BYTES) {
      throw new RangeError('Primary hit layout exceeds 64 MiB');
    }
    return {
      width, height, pixels: width * height,
      hit0: { bytesPerPixel: 16, bytesPerRow: row0, byteLength: row0 * height },
      hit2: { bytesPerPixel: 8, bytesPerRow: row2, byteLength: row2 * height },
      totalBytes,
    };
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
  function analyze({ width, height, hit0, hit2 }) {
    const layout = getLayout(width, height);
    const distanceView = byteView(hit0, layout.hit0.byteLength, 'hit0');
    const flagsView = byteView(hit2, layout.hit2.byteLength, 'hit2');
    const stats = {
      pixels: layout.pixels, validHits: 0, miss: 0, unknown: 0,
      ring: 0, water: 0, character: 0, body: 0, rigid: 0, ordinary: 0,
      primaryGlass: 0, conservativeTransmission: 0,
      minDistance: null, maxDistance: null,
    };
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
        if (flags & 1) stats.body++;
        if (flags & 2) stats.character++;
        if (flags & 4) { stats.ring++; stats.primaryGlass++; }
        if (flags & 8) stats.water++;
        if (flags & 64) stats.rigid++;
        if ((flags & ~16) === 0) stats.ordinary++;
        if (flags & (4 | 8)) stats.conservativeTransmission++;
      }
    }
    return stats;
  }

  window.EnginePrimaryHitStats = Object.freeze({ getLayout, analyze });
})();
