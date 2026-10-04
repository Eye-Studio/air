/** Exact inward +/-2% window of an authored f64 target in power-of-two units. */
export function massWindowUnits(target, quantum) {
  if (!(target > 0) || !Number.isFinite(target) || !(quantum > 0) || Math.fround(quantum) !== quantum
    || !Number.isInteger(Math.log2(quantum)) || quantum < 2 ** -126) throw new Error('finite target and normal power2 quantum required');
  const bits = new DataView(new ArrayBuffer(8)); bits.setFloat64(0, target);
  const word = bits.getBigUint64(0), exponent = Number((word >> 52n) & 2047n);
  if (exponent === 0) throw new Error('normal target required');
  const significand = (word & ((1n << 52n) - 1n)) + (1n << 52n);
  const shift = exponent - 1023 - 52 - Math.log2(quantum);
  const numerator = shift >= 0 ? significand << BigInt(shift) : significand;
  const denominator = (shift < 0 ? 1n << BigInt(-shift) : 1n) * 50n;
  return { lower: (numerator * 49n + denominator - 1n) / denominator, upper: numerator * 51n / denominator };
}
