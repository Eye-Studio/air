import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotOpticalPhysicalDemand as snapshot } from '../engine/render/optical-physical-demand.mjs';
import { planOpticalLiveView } from '../engine/render/optical-live-plan.mjs';

test('physical demand snapshots and conservatively selects every intersecting tile across odd boundaries', () => {
  for (const capacity of [[3, 2], [8, 8], [16, 8]]) {
    const plan = planOpticalLiveView({ width: 17, height: 9, capacity, features: { reflections: false, glossy: false } });
    for (let chosen = 0; chosen < 6; chosen++) {
      const words = new Uint32Array(6); words[chosen] = 1;
      const result = snapshot({ width: 17, height: 9, tiles: plan.tiles, words });
      const expected = [];
      for (const [i, [x, y, w, h]] of plan.tiles.entries()) {
        let hit = false;
        for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++)
          hit ||= Math.floor(py / 8) * 3 + Math.floor(px / 8) === chosen;
        if (hit) expected.push(i);
      }
      assert.deepEqual(result.indices, expected); assert.ok(Object.isFrozen(result.indices));
      words.fill(0); assert.equal(result.words[chosen], 1);
    }
    assert.deepEqual(snapshot({ width: 17, height: 9, tiles: plan.tiles, words: new Uint32Array(6) }).indices, []);
  }
});

test('sparse memory admission includes a distinct all-view guide and physical demand texture', () => {
  const options = { width: 17, height: 9, features: { reflections: false, glossy: false } };
  const dense = planOpticalLiveView(options), sparse = planOpticalLiveView({ ...options, sparseSamples: true });
  assert.equal(sparse.demandBytes, dense.demandBytes * 2);
  assert.equal(sparse.totalBytes - dense.totalBytes, dense.demandBytes);
  assert.throws(() => planOpticalLiveView({ ...options, sparseSamples: true, maxBytes: sparse.totalBytes - 1 }), /budget/);
  for (const sparseSamples of [0, 1, null, 'true']) assert.throws(() => planOpticalLiveView({ ...options, sparseSamples }), /policy/);
});

test('physical demand rejects unknown bits, wrong lengths and invalid spatial tiles', () => {
  const options = { width: 17, height: 9, tiles: [[0, 0, 17, 9]], words: new Uint32Array(6) };
  for (const words of [new Uint8Array(6), new Uint32Array(5), new Uint32Array(6).fill(2)]) assert.throws(() => snapshot({ ...options, words }));
  for (const tile of [[-1, 0, 1, 1], [0, 0, 18, 9], [0, 0, 1.5, 1], [0, 0, 0, 1]])
    assert.throws(() => snapshot({ ...options, tiles: [tile] }));
});
