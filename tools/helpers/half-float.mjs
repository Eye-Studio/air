/** Decode an IEEE-754 binary16 word without a renderer/optics dependency. */
export function decodeHalf(word) {
  if (!Number.isInteger(word) || word < 0 || word > 65535) throw RangeError('binary16 word required');
  const sign = word & 32768 ? -1 : 1;
  const exponent = word >> 10 & 31, mantissa = word & 1023;
  return exponent === 31 ? mantissa ? NaN : sign * Infinity : exponent === 0
    ? sign * 2 ** -14 * mantissa / 1024 : sign * 2 ** (exponent - 15) * (1 + mantissa / 1024);
}
