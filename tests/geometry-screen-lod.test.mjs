import test from 'node:test';
import assert from 'node:assert/strict';
import { selectGeometryScreenLod as select } from '../engine/render/geometry-screen-lod.mjs';
const args = overrides => ({ cameraBounds: { center: [0, 0, 100], radiusMeters: 1 },
  projection: { width: 1000, height: 1000, scaleX: 2, scaleY: 2, nearMeters: .1 },
  levels: [{ id: 'coarse', errorCertified: true, errorBoundMeters: .1 }, { id: 'fine', errorCertified: true, errorBoundMeters: .01 }],
  maxPixelError: 1, ...overrides });

test('coarse-to-fine admission follows projected error, not distance alone', () => {
  assert.equal(select(args()).selectedId, 'fine');
  assert.equal(select(args({ cameraBounds: { center: [0, 0, 1000], radiusMeters: 1 } })).selectedId, 'coarse');
  assert.equal(select(args({ projection: { width: 100, height: 100, scaleX: 2, scaleY: 2, nearMeters: .1 } })).selectedId, 'coarse');
});

test('unknown or sampled error never activates the actual overview by default', () => {
  const result = select(args({ levels: [{ id: 'overview', sampledMaximum: 100, spacing: 4 }, { id: 'measured', errorBoundMeters: .001, errorCertified: false }] }));
  assert.equal(result.selectedId, null); assert.equal(result.referenceRequired, true);
  assert.ok(result.observations.every(o => o.reason === 'uncertified-error'));
});

test('camera inside or expanded sphere touching near plane retains reference', () => {
  for (const center of [[0, 0, 0], [0, 0, 1.11], [0, 0, -10]])
    assert.equal(select(args({ cameraBounds: { center, radiusMeters: 1 } })).referenceRequired, true);
});

test('off-axis projection bound encloses direct perturbed point projections', () => {
  const center = [100, 25, 200], radiusMeters = 5, error = .2;
  const result = select(args({ cameraBounds: { center, radiusMeters }, levels: [{ id: 'one', errorCertified: true, errorBoundMeters: error }] }));
  const upper = result.observations[0].pixelErrorUpper;
  for (let i = 0; i < 1000; i++) {
    const theta = i * 2.399, phi = i * .771;
    const sphere = [Math.cos(theta) * Math.sin(phi), Math.sin(theta) * Math.sin(phi), Math.cos(phi)];
    const delta = [Math.cos(phi) * Math.sin(theta), Math.sin(phi) * Math.sin(theta), Math.cos(theta)].map(v => v * error);
    const p = center.map((v, k) => v + radiusMeters * sphere[k]), q = p.map((v, k) => v + delta[k]);
    const screenError = Math.hypot(1000 * (q[0] / q[2] - p[0] / p[2]), 1000 * (q[1] / q[2] - p[1] / p[2]));
    assert.ok(screenError <= upper);
  }
});

test('units and projection admission reject invalid inputs rather than forced low quality', () => {
  for (const overrides of [{ cameraBounds: { center: [0, 0, NaN], radiusMeters: 1 } }, { levels: new Array(1) },
    { levels: [{ id: 'bad', errorCertified: true, errorBoundMeters: Infinity }] }, { maxPixelError: 0 },
    { levels: [{ id: 'same' }, { id: 'same' }] }]) assert.throws(() => select(args(overrides)));
});

test('zero displacement and uncertain near-plane arithmetic are handled separately', () => {
  assert.equal(select(args({ levels: [{ id: 'exact', errorCertified: true, errorBoundMeters: 0 }] })).observations[0].pixelErrorUpper, 0);
  const result = select(args({ cameraBounds: { center: [0, 0, 1e16], radiusMeters: 1 },
    levels: [{ id: 'uncertain', errorCertified: true, errorBoundMeters: 1e16 - 2 }] }));
  assert.equal(result.referenceRequired, true);
});
