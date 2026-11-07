// Pixel-center coordinates are integer (x,y). Metrics are CPU diagnostics only.
export function measureDofImpulse({ width, height, rgba, channel = 0, center } = {}) {
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1 ||
      !Number.isSafeInteger(width * height) || width * height > 16777216) {
    throw RangeError('Dimensions require 1..16777216 pixels');
  }
  if (!Number.isInteger(channel) || channel < 0 || channel > 2) throw RangeError('Channel must be RGB index 0..2');
  const dense = (a, length) => Array.isArray(a) && a.length === length &&
    Array.from({ length }, (_, i) => Object.hasOwn(a, i)).every(Boolean);
  if (!dense(center, 2) || !center.every(Number.isSafeInteger) ||
      center[0] < 0 || center[0] >= width || center[1] < 0 || center[1] >= height) {
    throw RangeError('Center requires an in-image integer pixel coordinate');
  }
  const typed = rgba instanceof Float32Array || rgba instanceof Float64Array;
  if ((!typed && !Array.isArray(rgba)) || rgba.length !== width * height * 4 ||
      (typed && typeof SharedArrayBuffer !== 'undefined' && rgba.buffer instanceof SharedArrayBuffer)) {
    throw TypeError('RGBA requires an exact nonshared numeric array');
  }
  let mass = 0, correction = 0, peak = 0, nonzeroCount = 0;
  for (let i = 0; i < rgba.length; i++) {
    if ((!typed && !Object.hasOwn(rgba, i)) || !Number.isFinite(rgba[i]) || rgba[i] < 0) {
      throw RangeError('Every RGBA channel must be finite and nonnegative');
    }
    if (i % 4 !== channel) continue;
    const value = rgba[i];
    if (value > 0) nonzeroCount++;
    peak = Math.max(peak, value);
    // Compensated accumulation, with no intensity threshold or alpha weighting.
    const adjusted = value - correction;
    const next = mass + adjusted;
    correction = (next - mass) - adjusted;
    mass = next;
    if (!Number.isFinite(mass)) throw RangeError('Selected-channel mass overflows binary64');
  }
  if (mass === 0) return Object.freeze({ mass: 0, peak: 0, centroid: null,
    secondMoments: null, radialSecondMoment: null, rmsRadius: null, nonzeroCount: 0 });
  let dxMean = 0, dyMean = 0, xx = 0, xy = 0, yy = 0;
  for (let p = 0; p < width * height; p++) {
    const weight = rgba[p * 4 + channel] / mass;
    const dx = p % width - center[0], dy = Math.floor(p / width) - center[1];
    dxMean += weight * dx; dyMean += weight * dy;
    xx += weight * dx * dx; xy += weight * dx * dy; yy += weight * dy * dy;
  }
  const radialSecondMoment = xx + yy;
  return Object.freeze({ mass, peak, centroid: Object.freeze([center[0] + dxMean, center[1] + dyMean]),
    secondMoments: Object.freeze({ xx, xy, yy }), radialSecondMoment,
    rmsRadius: Math.sqrt(radialSecondMoment), nonzeroCount });
}
