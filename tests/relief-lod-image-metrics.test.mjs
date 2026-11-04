import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLodImage, composeLodFallback, compareLodImages } from './helpers/relief-lod-image-metrics.mjs';

// Independent synthetic ABI: RGBA, normal XYZ + ROI, distance/status/fallback/completion.
const pixel = ({ rgb = [0.25, 0.5, 0.75], normal = [0, 0, 1], roi = 1,
  status = 1, fallback = 0 } = {}) => [
  ...rgb, 1, ...normal, roi, status === 1 ? 2 : -1, status, fallback, 1,
];
const image = (...records) => new Float32Array(records.flat());
const gates = (changes = {}) => ({
  roiLinearRgbRmse: 0, roiP95NormalDegrees: 0,
  roiMaximumRgbDifference: 0, hitMaskDifferences: 0,
  minimumRoiSelectedCoverage: 1, ...changes,
});
const compare = (a, b, changes) => compareLodImages(a, b, a.length / 12, gates(changes));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6,
  `${actual} != ${expected}`);

test('complete finite synthetic records accept every documented status', () => {
  for (const status of [0, 1, 2, 3]) {
    assert.doesNotThrow(() => validateLodImage(image(pixel({ status })), 1));
  }
  const a = image(pixel());
  assert.equal(compare(a, a).metrics.accepted, true);
});

test('poison in any channel and omitted stores are rejected', () => {
  for (let channel = 0; channel < 12; channel++) {
    for (const poison of [NaN, Infinity, -Infinity]) {
      const a = image(pixel());
      a[channel] = poison;
      assert.throws(() => validateLodImage(a, 1), `channel ${channel}`);
    }
  }
  assert.throws(() => validateLodImage(new Float32Array(12), 1));
  for (const channel of [3, 11]) {
    const a = image(pixel());
    a[channel] = 0;
    assert.throws(() => validateLodImage(a, 1));
  }
});

test('invalid shape, count, flags, hit normal and distance fail closed', () => {
  const a = image(pixel());
  for (const count of [0, -1, 0.5, NaN, Infinity, undefined, '1', 2, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateLodImage(a, count));
  }
  for (const values of [Array.from(a), new Float64Array(a), new Float32Array(11), new Float32Array(13)]) {
    assert.throws(() => validateLodImage(values, 1));
  }
  for (const [channel, value] of [[9, -1], [9, 4], [9, 1.5], [7, 2], [10, -1], [10, 0.5], [8, -1]]) {
    const bad = a.slice();
    bad[channel] = value;
    assert.throws(() => validateLodImage(bad, 1));
  }
  for (const normal of [[0, 0, 0], [0, 0, 2]]) {
    assert.throws(() => validateLodImage(image(pixel({ normal })), 1));
  }
  for (const status of [0, 2, 3]) {
    const bad = image(pixel({ status }));
    bad[8] = 0;
    assert.throws(() => validateLodImage(bad, 1));
  }
});

test('ROI union includes candidate-only pixels and excludes enormous outside errors', () => {
  const a = image(pixel({ roi: 0 }), pixel({ roi: 0 }));
  const b = image(pixel({ roi: 1, rgb: [0.75, 0.5, 0.75] }),
    pixel({ roi: 0, rgb: [1000000, -1000000, 1000000] }));
  const result = compare(a, b, { roiLinearRgbRmse: 1, roiMaximumRgbDifference: 0.49 });
  assert.equal(result.metrics.roiPixels, 1);
  near(result.metrics.roiLinearRgbRmse, Math.sqrt(0.25 / 3));
  assert.equal(result.metrics.roiMaximumRgbDifference, 0.5);
  assert.equal(result.metrics.accepted, false);
  assert.equal(compare(a, b, { roiLinearRgbRmse: 1, roiMaximumRgbDifference: 0.5 }).metrics.accepted, true);
  assert.equal(compare(b, a, { roiLinearRgbRmse: 1, roiMaximumRgbDifference: 0.5 }).metrics.roiPixels, 1);
  assert.equal(result.residual.length, 6);
  near(result.residual[0], 0.5);
  assert.ok(result.residual[3] > 999999);
});

test('ROI RMSE gate independently rejects a color error', () => {
  const a = image(pixel());
  const b = image(pixel({ rgb: [0.75, 0.5, 0.75] }));
  const changes = { roiMaximumRgbDifference: 1, roiLinearRgbRmse: 0.28 };
  assert.equal(compare(a, b, changes).metrics.accepted, false);
  assert.equal(compare(a, b, { ...changes, roiLinearRgbRmse: 0.29 }).metrics.accepted, true);
});

test('normal angular threshold rejects independently of identical RGB', () => {
  const a = image(pixel());
  const b = image(pixel({ normal: [1, 0, 0] }));
  const result = compare(a, b, { roiP95NormalDegrees: 89 });
  near(result.metrics.roiP95NormalDegrees, 90);
  assert.equal(result.metrics.roiMaximumRgbDifference, 0);
  assert.equal(result.metrics.accepted, false);
  assert.equal(compare(a, b, { roiP95NormalDegrees: 90 }).metrics.accepted, true);
});

test('hit-mask differences cover the whole image, including outside ROI', () => {
  const a = image(pixel(), pixel({ roi: 0 }));
  const b = image(pixel(), pixel({ roi: 0, status: 2 }));
  const result = compare(a, b);
  assert.equal(result.metrics.hitMaskDifferences, 1);
  assert.equal(result.metrics.roiPixels, 1);
  assert.equal(result.metrics.accepted, false);
  assert.equal(compare(a, b, { hitMaskDifferences: 1 }).metrics.accepted, true);
});

test('empty ROI never accepts even identical images with permissive gates', () => {
  const a = image(pixel({ roi: 0 }));
  const result = compare(a, a, { minimumRoiSelectedCoverage: 0 });
  assert.equal(result.metrics.roiPixels, 0);
  assert.equal(result.metrics.accepted, false);
});

test('all-fallback identity fails selected coverage despite exact canonical RGB', () => {
  const base = image(pixel(), pixel());
  const selected = image(pixel({ status: 0 }), pixel({ status: 3 }));
  const composed = composeLodFallback(base, selected, 2);
  const result = compare(base, composed);
  assert.equal(result.metrics.roiMaximumRgbDifference, 0);
  assert.equal(result.metrics.fallbacks, 2);
  assert.equal(result.metrics.roiFallbacks, 2);
  assert.equal(result.metrics.roiSelectedCoverage, 0);
  assert.equal(result.metrics.accepted, false);
});

test('partial fallback copies full canonical records, preserves selected records and inputs', () => {
  const base = image(pixel({ rgb: [0.125, 0.25, 0.5], normal: [1, 0, 0] }), pixel(),
    pixel({ roi: 0, status: 2 }));
  const selected = image(pixel({ status: 3, roi: 0 }), pixel(), pixel({ status: 0 }));
  const originalBase = base.slice(), originalSelected = selected.slice();
  const composed = composeLodFallback(base, selected, 3);
  const expected = base.slice();
  expected[10] = 1;
  expected[34] = 1;
  assert.deepEqual(composed, expected);
  assert.deepEqual(base, originalBase);
  assert.deepEqual(selected, originalSelected);
  const result = compare(base, composed, { minimumRoiSelectedCoverage: 0.5 });
  assert.equal(result.metrics.fallbacks, 2);
  assert.equal(result.metrics.roiFallbacks, 1);
  assert.equal(result.metrics.roiSelectedCoverage, 0.5);
  assert.equal(result.metrics.accepted, true);
  assert.equal(compare(base, composed, { minimumRoiSelectedCoverage: 0.51 }).metrics.accepted, false);
  composed[0] = 99;
  assert.deepEqual(base, originalBase);
  assert.deepEqual(selected, originalSelected);
  selected[12] = 99;
  base[1] = 99;
  assert.equal(composed[12], originalSelected[12]);
  assert.equal(composed[1], originalBase[1]);
});

test('composed output is defensive even without fallback; metrics are immutable snapshots', () => {
  const a = image(pixel());
  const b = a.slice();
  const composed = composeLodFallback(a, b, 1);
  assert.notEqual(composed.buffer, b.buffer);
  const result = compare(a, b);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.metrics));
  assert.throws(() => { result.metrics.accepted = false; }, TypeError);
  assert.throws(() => { result.metrics.roiPixels = 99; }, TypeError);
  assert.throws(() => { result.metrics = {}; }, TypeError);
  a[0] = 99;
  b[0] = 100;
  result.residual[0] = 999;
  assert.equal(composed[0], 0.25);
  assert.equal(result.metrics.roiMaximumRgbDifference, 0);
  assert.equal(result.metrics.accepted, true);
});

test('invalid gates and invalid composition/comparison inputs fail closed', () => {
  const a = image(pixel());
  for (const invalid of [undefined, null, {}, { ...gates(), minimumRoiSelectedCoverage: 1.01 }]) {
    assert.throws(() => compareLodImages(a, a, 1, invalid));
  }
  for (const name of Object.keys(gates())) {
    const missing = gates();
    delete missing[name];
    assert.throws(() => compareLodImages(a, a, 1, missing));
    for (const value of [-1, NaN, Infinity, -Infinity, '0', null, undefined]) {
      assert.throws(() => compareLodImages(a, a, 1, gates({ [name]: value })), `${name}=${value}`);
    }
  }
  const bad = a.slice();
  bad[11] = 0;
  for (const [left, right] of [[bad, a], [a, bad]]) {
    assert.throws(() => composeLodFallback(left, right, 1));
    assert.throws(() => compareLodImages(left, right, 1, gates()));
  }
  assert.throws(() => composeLodFallback(a, a, 2));
  assert.throws(() => compareLodImages(a, a, 0, gates()));
});
