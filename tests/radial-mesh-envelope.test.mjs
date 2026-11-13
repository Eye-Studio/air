import test from 'node:test';
import assert from 'node:assert/strict';
import { radialMeshEnvelope as bound } from '../engine/render/radial-mesh-envelope.mjs';

test('support-vector envelope encloses triangle interiors, not only vertex radii', () => {
  const positions = new Float32Array([1, 0, 1, -1, 0, 1, 0, 1, 1]), indices = new Uint32Array([0, 1, 2]);
  const b = bound({ positions, indices }, { metersPerUnit: 1000 });
  for (let i = 0; i <= 100; i++) for (let j = 0; j <= 100 - i; j++) {
    const u = i / 100, v = j / 100, w = 1 - u - v;
    const radius = Math.hypot(...[0, 1, 2].map(k => positions[k] * u + positions[3 + k] * v + positions[6 + k] * w)) * 1000;
    assert.ok(radius >= b.lowerRadiusMeters && radius <= b.upperRadiusMeters);
  }
  assert.ok(b.lowerRadiusMeters < 1000); assert.ok(b.upperRadiusMeters >= Math.SQRT2 * 1000);
  assert.equal(b.radialCoverageCertified, false); assert.equal(b.sourceErrorCertified, false);
});

test('origin-crossing triangles have zero lower bound and never gain radial authority', () => {
  const b = bound({ positions: new Float32Array([1, 0, 0, -1, 0, 0, 0, 0, 0]), indices: new Uint32Array([0, 1, 2]) });
  assert.equal(b.lowerRadiusMeters, 0); assert.equal(b.unboundedFaces, 1);
});

test('malformed or global-coordinate inputs and mixed units reject explicitly', () => {
  const positions = new Float32Array([1, 0, 1, -1, 0, 1, 0, 1, 1]), indices = new Uint32Array([0, 1, 2]);
  assert.throws(() => bound({ positions, indices }, { metersPerUnit: 0 }));
  assert.throws(() => bound({ positions, indices: new Uint32Array([0, 1, 9]) }));
  assert.throws(() => bound({ positions: new Float64Array(9), indices }));
  const global = positions.slice(); global[0] = 6371000;
  assert.throws(() => bound({ positions: global, indices }));
});
