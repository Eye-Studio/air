const scratch = new DataView(new ArrayBuffer(8));

/** Exact adjacent finite IEEE754 value without allocating a BigInt per step. */
export function nextFiniteFloat64(value, upward) {
  if (typeof upward !== 'boolean') throw TypeError('Float64 neighbour direction');
  if (!Number.isFinite(value)) throw RangeError('Point frame interval overflow');
  if (value === 0) return upward ? Number.MIN_VALUE : -Number.MIN_VALUE;
  scratch.setFloat64(0, value, false);
  let high = scratch.getUint32(0, false), low = scratch.getUint32(4, false);
  if ((value > 0) === upward) {
    low = (low + 1) >>> 0;
    if (low === 0) high = (high + 1) >>> 0;
  } else {
    if (low === 0) high = (high - 1) >>> 0;
    low = (low - 1) >>> 0;
  }
  scratch.setUint32(0, high, false);
  scratch.setUint32(4, low, false);
  const result = scratch.getFloat64(0, false);
  if (!Number.isFinite(result)) throw RangeError('Point frame interval overflow');
  return result;
}
