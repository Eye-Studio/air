const SCENE_LIMITS = Object.freeze({ mean: 0.5 / 255, rms: 2 / 255, p999: 4 / 255, max: 24 / 255 });

function half(word) {
  const sign = word & 0x8000 ? -1 : 1;
  const exponent = (word >>> 10) & 31;
  const fraction = word & 1023;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * (exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
}

// Match shaders/webgpu/blit.js; do not clamp the linear input before Reinhard.
function displayTransfer(value) {
  return Math.min(1, Math.max(0, Math.max(value / (1 + value), 0) ** 0.4545));
}

function statistics(errors, differences) {
  if (!errors.length) return { count: 0, differences, mean: null, mae: null, rms: null, max: null, p999: null };
  let sum = 0;
  let squareSum = 0;
  let max = 0;
  for (const error of errors) {
    sum += error;
    squareSum += error * error;
    max = Math.max(max, error);
  }
  errors.sort((a, b) => a - b);
  const mean = sum / errors.length;
  return { count: errors.length, differences, mean, mae: mean,
    rms: Math.sqrt(squareSum / errors.length), max,
    p999: errors[Math.ceil(errors.length * 0.999) - 1] };
}

/** Compare padded RGBA raw map views. Invalid descriptors throw; invalid pixels fail. */
export function analyzeAtmosphereField({ name, bits, width, height, row, reference, candidate, kind = 'candidate' }) {
  if (typeof name !== 'string' || !name.length || typeof kind !== 'string' || !kind.length) {
    throw new TypeError('name and kind must be nonempty strings');
  }
  if (bits !== 16 && bits !== 32) throw new RangeError('bits must be 16 or 32');
  const bytes = bits / 8;
  for (const [key, value] of Object.entries({ width, height, row })) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${key} must be a positive safe integer`);
  }
  if (!Number.isSafeInteger(width * height * 4) || !Number.isSafeInteger(row * height)
      || row < width * 4 * bytes || row % bytes !== 0) {
    throw new RangeError('row must fit RGBA pixels and align to the component size');
  }
  const View = bits === 16 ? Uint16Array : Uint32Array;
  const expectedLength = row * height / bytes;
  for (const [key, view] of Object.entries({ reference, candidate })) {
    if (!(view instanceof View)) throw new TypeError(`${key} must be a raw Uint${bits}Array`);
    if (view.length !== expectedLength) throw new RangeError(`${key} length must equal row * height / componentBytes`);
  }
  const floats = bits === 32
    ? [reference, candidate].map(view => new Float32Array(view.buffer, view.byteOffset, view.length)) : null;
  const counts = {
    pixels: width * height, components: width * height * 4, rgbComponents: width * height * 3,
    rawDifferences: 0, rgbRawDifferences: 0, alphaRawDifferences: 0,
    rgbNumericDifferences: 0, referenceNonfinite: 0, candidateNonfinite: 0,
    referenceRgbNonzero: 0, candidateRgbNonzero: 0,
    referenceRgbNegative: 0, candidateRgbNegative: 0,
  };
  const rawErrors = [];
  const displayErrors = [];
  let displayDifferences = 0;
  const scene = name === 'scene';
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width * 4; x++) {
      const index = y * row / bytes + x;
      const rgb = x % 4 !== 3;
      const a = bits === 16 ? half(reference[index]) : floats[0][index];
      const b = bits === 16 ? half(candidate[index]) : floats[1][index];
      if (reference[index] !== candidate[index]) {
        counts.rawDifferences++;
        if (rgb) counts.rgbRawDifferences++;
        else counts.alphaRawDifferences++;
      }
      if (!Number.isFinite(a)) counts.referenceNonfinite++;
      if (!Number.isFinite(b)) counts.candidateNonfinite++;
      if (!rgb) continue;
      if (Number.isFinite(a)) {
        if (a !== 0) counts.referenceRgbNonzero++;
        if (a < 0) counts.referenceRgbNegative++;
      }
      if (Number.isFinite(b)) {
        if (b !== 0) counts.candidateRgbNonzero++;
        if (b < 0) counts.candidateRgbNegative++;
      }
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (a !== b) counts.rgbNumericDifferences++;
      rawErrors.push(Math.abs(a - b));
      if (scene) {
        const error = Math.abs(displayTransfer(a) - displayTransfer(b));
        displayErrors.push(error);
        if (error !== 0) displayDifferences++;
      }
    }
  }
  const rawRgb = statistics(rawErrors, counts.rgbNumericDifferences);
  const displayRgb = scene ? statistics(displayErrors, displayDifferences) : null;
  const exact = kind === 'control' || !['hdr', 'atmosphere', 'direct', 'scene'].includes(name);
  const finite = counts.referenceNonfinite === 0 && counts.candidateNonfinite === 0;
  const alphaExact = counts.alphaRawDifferences === 0;
  const quality = scene ? Object.fromEntries(Object.entries(SCENE_LIMITS)
    .map(([metric, limit]) => [metric, displayRgb[metric] !== null && displayRgb[metric] <= limit])) : null;
  const pass = finite && alphaExact && (exact ? counts.rawDifferences === 0
    : !scene || Object.values(quality).every(Boolean));
  return { name, kind, bits, width, height, row, pass,
    scope: exact ? 'raw-bit-exact-finite-rgba' : scene
      ? 'exposure-scaled-linear-sceneOut-before-late-actor-and-post/displayTransfer-rgb/raw-exact-alpha'
      : 'finite-hdr-rgba/raw-exact-alpha/no-rgb-quality-threshold',
    counts, finite, alphaExact, rawExact: counts.rawDifferences === 0,
    rawRgb, displayRgb, thresholds: scene && !exact ? SCENE_LIMITS : null, quality,
    dark: { reference: counts.referenceRgbNonzero === 0 && counts.referenceNonfinite === 0,
      candidate: counts.candidateRgbNonzero === 0 && counts.candidateNonfinite === 0 },
    nonzeroHdrRequiredExternally: name === 'hdr',
    metricScope: 'active RGB components only; finite pairs only; padding excluded; p999 nearest-rank',
  };
}
