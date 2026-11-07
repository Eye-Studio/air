export const DOF_GATHER_FRAME_BYTES = 16;

/** Per-view half-resolution extent, method and unsigned stochastic frame seed. */
export function packDofGatherFrame({ size, mode, seed = 0 }) {
  if (!Array.isArray(size) || size.length !== 2 ||
      !size.every(v => Number.isSafeInteger(v) && v > 0 && v <= 65535)) {
    throw RangeError('Invalid DOF gather extent');
  }
  if (![1, 2, 3].includes(mode)) throw RangeError('Invalid DOF gather mode');
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw RangeError('Invalid DOF gather seed');
  return new Uint8Array(new Uint32Array([...size, mode, seed]).buffer);
}
