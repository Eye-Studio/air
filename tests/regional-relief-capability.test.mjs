import test from 'node:test';
import assert from 'node:assert/strict';
import { assertRegionalReliefPacket as admit, selectReliefSourceCapability as select }
  from '../engine/terrain/relief-source-capability.mjs';

function packet(fine = false) {
  const p = new Float32Array(24 + (fine ? 602 * 602 : 0));
  p.set([1, 1, 4, 2, -100, 100, 2, 0, 0]);
  if (fine) p.set([24, 602, 35, 12, .5, 10800], 9);
  return p;
}

function rejects(p) {
  const before = p.slice();
  assert.throws(() => admit(p));
  for (const options of [{}, { adaptive: true }, { pointPair: true }]) {
    assert.equal(select(p, options), 'full');
  }
  assert.deepEqual(p, before);
}

test('exact v1 overview/fine admission returns a frozen detached descriptor without mutating bytes', () => {
  for (const fine of [false, true]) {
    const p = packet(fine), before = p.slice(), result = admit(p);
    assert.deepEqual(result, { version: 1, hasFine: fine, width: 4, height: 2 });
    assert.ok(Object.isFrozen(result));
    assert.equal(Object.values(result).some(ArrayBuffer.isView), false);
    assert.deepEqual(p, before);
    const storage = new Float32Array(p.length + 8); storage.set(p, 4);
    assert.deepEqual(admit(storage.subarray(4, 4 + p.length)), result);
    assert.equal(select(p, { adaptive: true }), fine ? 'regional-v1' : 'overview-v1');
    assert.deepEqual(p, before);
    p[0] = 4; p[2] = 8; p[9] = 0;
    assert.deepEqual(result, { version: 1, hasFine: fine, width: 4, height: 2 });
  }
});

test('regional selection requires explicit adaptive true; legacy and pointPair do not drop fine detail', () => {
  for (const fine of [false, true]) {
    const p = packet(fine), expected = fine ? 'full' : 'overview-v1';
    for (const options of [undefined, {}, { adaptive: false }, { pointPair: false },
      { pointPair: true }, { pointPair: true, adaptive: false }]) {
      assert.equal(select(p, options), expected);
    }
    for (const adaptive of [null, 0, 1, 'true', [], {}]) {
      assert.throws(() => select(p, { adaptive }), TypeError);
    }
    assert.throws(() => select(p, { pointPair: true, adaptive: true }), TypeError);
  }
});

test('malformed fine metadata and absent-fine metadata reject rather than selecting an overview', () => {
  for (const [at, value] of [[9, 0], [9, 25], [9, 24.5], [10, 601], [11, -1],
    [11, 72], [11, .5], [12, 0], [12, 34], [12, 1.5], [13, 1], [14, 10799], [15, 1]]) {
    const p = packet(true); p[at] = value; rejects(p);
  }
  for (let at = 10; at < 16; at++) {
    const p = packet(); p[at] = 1; rejects(p);
  }
  for (const x of [0, 71]) for (const y of [1, 33]) {
    const p = packet(true); p[11] = x; p[12] = y;
    assert.equal(admit(p).hasFine, true);
  }
});

test('strict headers, finite bounds and all coarse/fine elevation envelopes are required', () => {
  for (const fine of [false, true]) {
    for (let at = 0; at < 16; at++) {
      const p = packet(fine); p[at] = NaN; rejects(p);
    }
    for (const [at, value] of [[0, 2], [0, 3], [0, 4], [0, 5], [1, 0], [2, 4.5],
      [2, 6], [2, 4322], [3, 1], [3, 2161], [4, -12001], [5, 10001], [5, -101],
      [6, .5], [6, 10001], [7, 101], [8, -101], [4, -Infinity], [5, Infinity]]) {
      const p = packet(fine); p[at] = value; rejects(p);
    }
    for (const at of new Set([16, 23, ...(fine ? [24, packet(true).length - 1] : [])])) {
      for (const value of [NaN, Infinity, -Infinity, -101, 101]) {
        const p = packet(fine); p[at] = value; rejects(p);
      }
    }
  }
});

test('logical length excludes padding/truncation and shared or untyped storage is not admitted', () => {
  for (const fine of [false, true]) {
    const p = packet(fine), padded = new Float32Array(p.length + 16); padded.set(p);
    rejects(padded);
    for (const length of [0, 15, 23, p.length - 1]) rejects(p.subarray(0, length));
    if (typeof SharedArrayBuffer !== 'undefined') {
      const shared = new Float32Array(new SharedArrayBuffer(p.byteLength)); shared.set(p);
      assert.throws(() => admit(shared), TypeError);
      rejects(shared);
    }
  }
  for (const p of [undefined, null, {}, [], Array.from(packet()), new Uint32Array(24)]) {
    assert.throws(() => admit(p), TypeError);
    assert.equal(select(p, { adaptive: true }), 'full');
  }
});
