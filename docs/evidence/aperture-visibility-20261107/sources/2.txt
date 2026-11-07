export const APERTURE_VISIBILITY_FRAME_BYTES = 16;
export const APERTURE_VISIBILITY_TILE_SIZE = 8;

/** Immutable optical sample; a host must own current per-view demand separately. */
export function packApertureVisibilityFrame({ lens, enabled = false } = {}) {
  if (typeof enabled !== 'boolean' || !Array.isArray(lens) || lens.length !== 2
      || !Object.hasOwn(lens, 0) || !Object.hasOwn(lens, 1)
      || !lens.every(Number.isFinite) || Math.hypot(...lens) > 1) {
    throw RangeError('Require a finite unit-disc lens point and boolean enabled');
  }
  let x = Math.fround(lens[0]), y = Math.fround(lens[1]);
  // Quantizing a boundary point must not place it outside the GPU's disc guard.
  if (x * x + y * y > 1) {
    const scale = (1 - 2 ** -23) / Math.hypot(x, y);
    x = Math.fround(x * scale); y = Math.fround(y * scale);
  }
  return new Uint8Array(new Float32Array([x, y, enabled ? 1 : 0, 0]).buffer);
}
