import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleIndirectDirection, replaceIndirectSampler} from '../tools/research/stratified-indirect-sampler.mjs';

test('research four-point net covers both four-stratum marginals and all quadrants', () => {
  for (let tick = 0; tick < 256; tick++) {
    const radial = new Set(), angular = new Set(), quadrants = new Set();
    for (let index = 0; index < 4; index++) {
      const [x, y, z] = sampleIndirectDirection([37, 53], tick, index);
      assert.ok(Math.abs(x * x + y * y + z * z - 1) < 2e-7);
      const r2 = x * x + y * y;
      const phi = ((Math.atan2(y, x) / (2 * Math.PI)) + 1) % 1;
      radial.add(Math.floor(r2 * 4)); angular.add(Math.floor(phi * 4));
      quadrants.add(Math.floor(r2 * 2) + 2 * Math.floor(phi * 2));
    }
    assert.equal(radial.size, 4); assert.equal(angular.size, 4); assert.equal(quadrants.size, 4);
  }
});

test('research source replacement refuses absent or ambiguous samplers', () => {
  assert.throws(() => replaceIndirectSampler(''), /Ambiguous/);
  assert.throws(() => replaceIndirectSampler('fn pathCosineSample(){}\nfn pathCosineSample(){}\nfn pathIndirect(){}'), /Ambiguous/);
});
