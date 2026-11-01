const FLOOR = .01, ABS = 1e-4, REL = .01;
function half(word) {
  const sign = word & 0x8000 ? -1 : 1, exponent = word >>> 10 & 31, fraction = word & 1023;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * (exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
}
function bytes(value) {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
}
/** Stored rgba16float comparison, not a GPU execution/completion certificate.
 * RGB gate is provisional; alpha is checked for finiteness, not color error.
 * Diagnostic samples retain only the first sixteen failed pixels in row order,
 * with copied finite RGB values, never references to either source plane.
 */
export function analyzeHdrPair({ width, height, bytesPerRow, baseline, candidate }) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
      || width * height > 1000000 || !Number.isSafeInteger(bytesPerRow) || bytesPerRow < width * 8
      || bytesPerRow % 2 || !bytes(baseline) || !bytes(candidate)
      || baseline.byteLength < bytesPerRow * height || candidate.byteLength < bytesPerRow * height) {
    throw TypeError('Bounded rgba16float rows and Uint8Array inputs required');
  }
  const a = new DataView(baseline.buffer, baseline.byteOffset, baseline.byteLength);
  const b = new DataView(candidate.buffer, candidate.byteOffset, candidate.byteLength);
  const count = width * height * 3, absolute = new Float64Array(count), relative = new Float64Array(count);
  let at = 0, sumAbs = 0, sumRel = 0, failedComponents = 0, worstPixel = null, worstRelativePixel = null;
  let failedPixels = 0;
  const failedPixelSamples = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let failedMask = 0;
    let oldR = 0, oldG = 0, oldB = 0, currentR = 0, currentG = 0, currentB = 0;
    for (let channel = 0; channel < 4; channel++) {
      const offset = y * bytesPerRow + x * 8 + channel * 2;
      const old = half(a.getUint16(offset, true)), current = half(b.getUint16(offset, true));
      if (!Number.isFinite(old) || !Number.isFinite(current)) throw RangeError(`Nonfinite HDR at ${x},${y},${channel}`);
      if (channel === 3) continue;
      if (failedPixelSamples.length < 16) {
        if (channel === 0) { oldR = old; currentR = current; }
        else if (channel === 1) { oldG = old; currentG = current; }
        else { oldB = old; currentB = current; }
      }
      const error = Math.abs(current - old), scale = Math.max(Math.abs(old), FLOOR), ratio = error / scale;
      absolute[at] = error; relative[at++] = ratio; sumAbs += error; sumRel += ratio;
      if (error > ABS + REL * scale) { failedComponents++; failedMask |= 1 << channel; }
      const pixel = () => Object.freeze({ x, y, channel, baseline: old, candidate: current, absolute: error, relative: ratio });
      if (!worstPixel || error > worstPixel.absolute) worstPixel = pixel();
      if (!worstRelativePixel || ratio > worstRelativePixel.relative) worstRelativePixel = pixel();
    }
    if (failedMask) {
      failedPixels++;
      if (failedPixelSamples.length < 16) {
        failedPixelSamples.push(Object.freeze({ x, y,
          baseline: Object.freeze([oldR, oldG, oldB]),
          candidate: Object.freeze([currentR, currentG, currentB]),
          failedChannels: Object.freeze([0, 1, 2].filter(channel => failedMask & (1 << channel))) }));
      }
    }
  }
  absolute.sort(); relative.sort();
  const metrics = (values, sum) => Object.freeze({ max: values[count - 1], p99: values[Math.ceil(count * .99) - 1], mean: sum / count });
  return Object.freeze({ status: failedComponents ? 'FAIL' : 'PASS', width, height, pixels: width * height,
    components: count, failedComponents, failedPixels, failedPixelSamples: Object.freeze(failedPixelSamples),
    samplesTruncated: failedPixels > failedPixelSamples.length, absolute: metrics(absolute, sumAbs), relative: metrics(relative, sumRel),
    worstPixel, worstRelativePixel, policy: Object.freeze({ absolute: ABS, relative: REL, darkFloor: FLOOR }),
    scope: 'Provisional per-RGB-component stored-HDR gate only; finite RGBA required. Not a continuous radiance/temporal quality certificate, GPU execution proof, FPS or default admission.' });
}
