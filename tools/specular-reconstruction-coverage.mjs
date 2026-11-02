// Derived from buildSpecularReconstructionFixture; Node tests pin this list to
// the builder without importing its Node-only file export helpers in browsers.
export const SPECULAR_RECONSTRUCTION_CASE_NAMES = Object.freeze([
  'constant-hdr', 'linear-gradient', 'offset-eye-odd', 'partial-even-edge', 'single-pixel',
  'unknown-certificate', 'unknown-sample-tag', 'stale-certificate', 'stale-sample-tag',
  'primary-id-edge', 'fractional-id', 'unknown-id', 'depth-edge', 'normal-edge',
  'roughness-edge', 'reflectivity-edge', 'emissive-fallback', 'flags-edge',
  'character-native-anchors', 'sharp-native-anchors', 'unknown-native-anchors',
  'glass-native-anchors', 'invalid-radiance-alpha', 'nonfinite-radiance-f32-overflow',
  'no-reflectivity-zero', 'primary-miss-zero', 'base-color-is-not-reflected-signal',
  'valid-black-radiance', 'invalid-zero-nonce', 'invalid-reserved-epoch',
]);

function requireCoverage(condition, message) {
  if (!condition) throw Error(`Specular reconstruction coverage: ${message}`);
}

function denseArray(value, length, label) {
  requireCoverage(Array.isArray(value) && value.length === length, `${label} length must be ${length}`);
  for (let i = 0; i < length; i++) {
    requireCoverage(Object.hasOwn(value, i), `${label} must not be sparse`);
  }
}

function pair(value, minimum, label) {
  denseArray(value, 2, label);
  requireCoverage(value.every(n => Number.isSafeInteger(n) && n >= minimum && n <= 65535),
    `${label} must contain bounded integers >= ${minimum}`);
}

/** Pure browser/Node structural gate. Does not validate GPU results or signal values. */
export function assertSpecularReconstructionCoverage(fixture) {
  denseArray(fixture?.cases, 30, 'cases');
  requireCoverage(fixture.cases[0]?.name === 'constant-hdr', 'constant-hdr must be first');
  const known = new Set(SPECULAR_RECONSTRUCTION_CASE_NAMES), seen = new Set();
  for (const c of fixture.cases) {
    requireCoverage(c && known.has(c.name) && !seen.has(c.name), 'unknown or duplicate case name');
    seen.add(c.name);
    pair(c.target, 1, `${c.name} target`);
    pair(c.viewOrigin, 0, `${c.name} viewOrigin`);
    pair(c.viewSize, 1, `${c.name} viewSize`);
    pair(c.coarseSize, 1, `${c.name} coarseSize`);
    const [W, H] = c.target, [w, h] = c.viewSize;
    requireCoverage(W * H <= 64, `${c.name} target exceeds bounded 64-pixel fixture`);
    requireCoverage(c.viewOrigin.every((n, i) => n + c.viewSize[i] <= c.target[i]),
      `${c.name} view exceeds target`);
    requireCoverage(c.coarseSize[0] === Math.ceil(w / 2) && c.coarseSize[1] === Math.ceil(h / 2),
      `${c.name} coarseSize must be ceil(viewSize/2)`);
    const coarsePixels = c.coarseSize[0] * c.coarseSize[1];
    denseArray(c.params, 64, `${c.name} params`);
    denseArray(c.radiance, coarsePixels * 4, `${c.name} radiance`);
    for (const key of ['sampleTags', 'admission']) denseArray(c[key], coarsePixels, `${c.name} ${key}`);
    for (const key of ['hit', 'color', 'material', 'expectedRadiance']) {
      denseArray(c[key], W * H * 4, `${c.name} ${key}`);
    }
    denseArray(c.expectedRepair, W * H, `${c.name} expectedRepair`);
  }
  requireCoverage(seen.size === known.size, 'required case missing');
  return seen.size;
}
