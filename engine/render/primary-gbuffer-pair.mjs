const MAX_PIXELS = 524288;

function half(word) {
  const sign = word & 0x8000 ? -1 : 1;
  const exponent = word >>> 10 & 31, fraction = word & 1023;
  return exponent === 31 ? (fraction ? NaN : sign * Infinity)
    : sign * (exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
}

function view(data, stride, width, height, pixelBytes) {
  if (!Number.isSafeInteger(stride) || stride < width * pixelBytes || stride % 256
      || !Number.isSafeInteger(stride * height) || !(data instanceof Uint8Array)
      || data.byteLength < stride * height) {
    throw TypeError('Aligned padded rows and sufficiently large Uint8Array views required');
  }
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function readPixel(data, offset, wordBytes, out, label, x, y) {
  for (let c = 0; c < 4; c++) {
    out[c] = wordBytes === 4 ? data.getFloat32(offset + c * 4, true)
      : half(data.getUint16(offset + c * 2, true));
    if (!Number.isFinite(out[c])) throw RangeError(`Nonfinite ${label} at ${x},${y},${c}`);
  }
  if (out.every(value => value === -65504)) throw RangeError(`Sentinel ${label} at ${x},${y}`);
}

/** Pure stored-readback metrics only: no tolerance policy or GPU execution proof.
 * Plane 0 is normal.xyz / distance.w; plane 2 contains flags.z / sphereId.w.
 * Seed is the pre-UNKNOWN-clear rgba32float witness, independent of both outputs.
 */
export function analyzePrimaryGBufferPair({ width, height, planes, seed } = {}) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
      || width * height > MAX_PIXELS || !Array.isArray(planes) || planes.length !== 4 || !seed) {
    throw TypeError('Positive dimensions bounded to 524288 pixels, four planes and seed required');
  }
  const seedView = view(seed.data, seed.bytesPerRow, width, height, 16);
  const inputs = planes.map((plane, i) => {
    if (!plane || plane.format !== (i === 0 ? 'rgba32float' : 'rgba16float')) {
      throw TypeError(`Invalid format for plane ${i}`);
    }
    const wordBytes = i === 0 ? 4 : 2;
    return { wordBytes, stride: plane.bytesPerRow,
      candidate: view(plane.candidate, plane.bytesPerRow, width, height, wordBytes * 4),
      canonical: view(plane.canonical, plane.bytesPerRow, width, height, wordBytes * 4) };
  });
  const metrics = planes.map((plane, index) => ({ index, format: plane.format,
    maxAbsolute: [0, 0, 0, 0], unequalStoredWordsByComponent: [0, 0, 0, 0],
    unequalStoredWords: 0, exact: true }));
  const result = { width, height, pixels: width * height, seedPositivePixels: 0,
    candidateHitPixels: 0, canonicalHitPixels: 0, matchedHitPixels: 0, matchedMissPixels: 0,
    hitMissMismatches: 0, candidateOnlyHitPixels: 0, canonicalOnlyHitPixels: 0,
    maxDepthAbsolute: 0, worstDepthPixel: null, maxNormalAngleDegrees: null,
    worstNormalPixel: null, matchedValidNormalPixels: 0, invalidNormalPixels: 0,
    flagsMismatches: 0, sphereIdMismatches: 0, categoricalMismatches: 0,
    unequalStoredWords: 0, exact: true, planes: metrics };
  const a = [0, 0, 0, 0], b = [0, 0, 0, 0], s = [0, 0, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    readPixel(seedView, y * seed.bytesPerRow + x * 16, 4, s, 'seed', x, y);
    if (s[3] > 1e12) throw RangeError(`Invalid seed distance at ${x},${y}`);
    if (s[3] > 0) result.seedPositivePixels++;
    for (let p = 0; p < 4; p++) {
      const input = inputs[p], metric = metrics[p];
      const offset = y * input.stride + x * input.wordBytes * 4;
      readPixel(input.candidate, offset, input.wordBytes, a, `candidate plane ${p}`, x, y);
      readPixel(input.canonical, offset, input.wordBytes, b, `canonical plane ${p}`, x, y);
      for (let c = 0; c < 4; c++) {
        metric.maxAbsolute[c] = Math.max(metric.maxAbsolute[c], Math.abs(a[c] - b[c]));
        const at = offset + c * input.wordBytes;
        const unequal = input.wordBytes === 4
          ? input.candidate.getUint32(at, true) !== input.canonical.getUint32(at, true)
          : input.candidate.getUint16(at, true) !== input.canonical.getUint16(at, true);
        if (unequal) {
          metric.unequalStoredWordsByComponent[c]++;
          metric.unequalStoredWords++;
          result.unequalStoredWords++;
          metric.exact = result.exact = false;
        }
      }
      if (p === 2) {
        const flags = a[2] !== b[2], sphere = a[3] !== b[3];
        result.flagsMismatches += Number(flags);
        result.sphereIdMismatches += Number(sphere);
        result.categoricalMismatches += Number(flags || sphere);
      }
      if (p !== 0) continue;
      const candidateHit = a[3] > 0, canonicalHit = b[3] > 0;
      result.candidateHitPixels += Number(candidateHit);
      result.canonicalHitPixels += Number(canonicalHit);
      if (candidateHit !== canonicalHit) {
        result.hitMissMismatches++;
        result.candidateOnlyHitPixels += Number(candidateHit);
        result.canonicalOnlyHitPixels += Number(canonicalHit);
      } else if (!candidateHit) result.matchedMissPixels++;
      else {
        result.matchedHitPixels++;
        const absolute = Math.abs(a[3] - b[3]);
        if (!result.worstDepthPixel || absolute > result.maxDepthAbsolute) {
          result.maxDepthAbsolute = absolute;
          result.worstDepthPixel = { x, y, candidate: a[3], canonical: b[3], absolute };
        }
        const al = Math.hypot(a[0], a[1], a[2]), bl = Math.hypot(b[0], b[1], b[2]);
        if (!al || !bl) { result.invalidNormalPixels++; continue; }
        result.matchedValidNormalPixels++;
        const dot = a[0] / al * (b[0] / bl) + a[1] / al * (b[1] / bl) + a[2] / al * (b[2] / bl);
        const angle = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
        if (result.maxNormalAngleDegrees === null || angle > result.maxNormalAngleDegrees) {
          result.maxNormalAngleDegrees = angle;
          result.worstNormalPixel = { x, y, angleDegrees: angle };
        }
      }
    }
  }
  return result;
}
