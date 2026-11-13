import test from 'node:test';
import assert from 'node:assert/strict';
import { buildParentLocalGridCache as build, planParentLocalGridCache as plan } from '../engine/world/parent-local-grid-cache.mjs';

const bits = array => Array.from(new Uint32Array(Float32Array.from(array).buffer));
function oracle(data, width, x, y) {
  const values = [], dx = [], dy = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const at = (y + j) * width + x + i;
    values.push(data[at]);
    if (i < 3) dx.push(Math.fround(data[at + 1] - data[at]));
    if (j < 3) dy.push(Math.fround(data[at + width] - data[at]));
  }
  return [Math.min(...dx), Math.max(...dx), Math.min(...dy), Math.max(...dy), Math.min(...values), Math.max(...values), 1, 0];
}

test('every valid rectangle exactly matches a direct F32 scan on constant, signed, edge and varied grids', () => {
  let seed = 123456;
  for (const [width, height] of [[4, 4], [5, 4], [4, 7], [7, 9], [13, 6]]) {
    for (let mode = 0; mode < 5; mode++) {
      const data = Float32Array.from({ length: width * height }, (_, i) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return mode === 0 ? -12 : mode === 1 ? (i % 2 ? -12000 : 12000)
          : mode === 2 ? (i % 3 ? 0 : -0) : mode === 3 ? -i / 7 : (seed / 2 ** 32 - .5) * 24000;
      });
      const before = bits(data), cache = build({ data, width, height, maxBytes: 1e6 });
      const atlas = cache.copyAtlas(), m = cache.metadata;
      assert.equal(atlas.length, (width - 3) * (height - 3) * 8);
      assert.equal(m.atlasWidth, (width - 3) * 2); assert.equal(m.atlasHeight, height - 3);
      for (let y = 0; y < height - 3; y++) for (let x = 0; x < width - 3; x++) {
        const expected = oracle(data, width, x, y), at = (y * (width - 3) + x) * 8;
        assert.deepEqual(bits(cache.read(x, y)), bits(expected));
        assert.deepEqual(bits(atlas.subarray(at, at + 8)), bits(expected));
      }
      assert.deepEqual(bits(data), before);
    }
  }
});

test('subtraction is rounded to F32, with no quantization or subnormal replacement', () => {
  const data = Float32Array.from({ length: 16 }, (_, i) => [8192, -Math.fround(2 ** -13), 0, 2 ** -149][i % 4]);
  const cache = build({ data, width: 4, height: 4, maxBytes: 96 });
  assert.notEqual(data[1] - data[0], Math.fround(data[1] - data[0]));
  assert.deepEqual(bits(cache.read(0, 0)), bits(oracle(data, 4, 0, 0)));
  assert.equal(cache.read(0, 0)[1], 2 ** -13);
});

test('private snapshot/atlas cannot be mutated via input, copies, records or metadata', () => {
  const backing = new Float32Array(25).fill(7), data = backing.subarray(3, 19);
  const cache = build({ data, width: 4, height: 4, maxBytes: 96 });
  backing.fill(-50);
  assert.equal(cache.read(0, 0)[4], 7);
  const a = cache.copyAtlas(), b = cache.copyAtlas();
  assert.notEqual(a.buffer, b.buffer); assert.notEqual(a.buffer, data.buffer);
  a.fill(0); assert.equal(b[4], 7); assert.equal(cache.read(0, 0)[4], 7);
  assert.ok(Object.isFrozen(cache) && Object.isFrozen(cache.metadata) && Object.isFrozen(cache.metadata.fields));
  assert.throws(() => { cache.metadata.width = 1; }, TypeError);
  assert.throws(() => { cache.read(0, 0)[0] = 1; }, TypeError);
  for (const args of [[-1, 0], [0, -1], [1, 0], [0, 1], [.5, 0], [NaN, 0]]) assert.throws(() => cache.read(...args));
});

test('budget admission precedes data scanning; malformed or nonphysical grids fail closed', () => {
  const poison = new Proxy(new Float32Array(16), { get() { throw Error('data inspected'); } });
  assert.throws(() => build({ data: poison, width: 4, height: 4, maxBytes: 95 }), /budget/);
  for (const options of [{ width: 3, height: 4 }, { width: 4.5, height: 4 }, { width: Infinity, height: 4 },
    { width: 4, height: 4, maxBytes: undefined }, { width: 4, height: 4, maxBytes: -1 },
    { width: Number.MAX_SAFE_INTEGER, height: 4 }]) assert.throws(() => plan({ maxBytes: 1e6, ...options }));
  for (const data of [new Float64Array(16), new Float32Array(15), new Float32Array(17),
    new Float32Array(16).fill(NaN), new Float32Array(16).fill(Infinity), new Float32Array(16).fill(12001),
    new Float32Array(new SharedArrayBuffer(64))]) assert.throws(() => build({ data, width: 4, height: 4, maxBytes: 96 }));
  assert.equal(plan({ width: 4, height: 4, maxBytes: 96 }).peakBytes, 96);
});

test('real-size coarse/fine planning is arithmetic only and includes the private source copy', () => {
  const coarse = plan({ width: 2160, height: 1080, maxBytes: 100e6 });
  const fine = plan({ width: 602, height: 602, maxBytes: 100e6 });
  assert.equal(coarse.atlasBytes, 74338848); assert.equal(fine.atlasBytes, 11481632);
  assert.equal(coarse.peakBytes, 83670048); assert.equal(fine.peakBytes, 12931248);
  assert.equal(coarse.atlasBytes + fine.atlasBytes, 85820480);
  assert.throws(() => plan({ width: 2160, height: 1080, maxBytes: coarse.atlasBytes }), /budget/);
  assert.equal(coarse.gpuCertified, false); assert.equal(fine.runtimeAdmitted, false);
});
