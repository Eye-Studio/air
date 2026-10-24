import test from 'node:test';
import assert from 'node:assert/strict';
import { compareWavefrontHits } from '../engine/water/nearest-wavefront-compare.mjs';

const options = { count: 3, owner: 0xffffffff, serial: 17 };
const floats = [8, 9, 10, 11, 12, 13, 16, 17, 18, 20, 21, 22];
function fixture(count = options.count) {
  const words = new Uint32Array(count * 24);
  for (let record = 0; record < count; record++) {
    words.set([options.owner, options.serial, record + 1, record % 3,
      record % 3, 123, 4096, 65536], record * 24);
    for (const word of floats) words[record * 24 + word] = 0x3f800000;
  }
  return words;
}

test('exact comparison counts all 22 defined words and explicit empty input', () => {
  assert.deepEqual(compareWavefrontHits(fixture(), fixture(), options), {
    exact: true, records: 3, comparedWords: 66, changedRecords: 0,
    changedWords: 0, firstDifferences: [],
  });
  const empty = compareWavefrontHits(new Uint32Array(), new Uint32Array(), { ...options, count: 0 });
  assert.equal(empty.exact, true);
  assert.equal(empty.records, 0);
  assert.equal(empty.comparedWords, 0);
});

test('every mutable defined lane in the last record is compared bit exactly', () => {
  for (const word of [5, 6, 7, ...floats]) {
    const actual = fixture(), reference = fixture();
    actual[48 + word] ^= 1;
    // Keep counter mutations inside their valid domain.
    if (word === 6 || word === 7) actual[48 + word] = reference[48 + word] - 1;
    const result = compareWavefrontHits(actual, reference, options);
    assert.equal(result.exact, false, `word ${word}`);
    assert.equal(result.changedRecords, 1);
    assert.equal(result.changedWords, 1);
    assert.deepEqual(result.firstDifferences, [{ record: 2, word,
      actual: actual[48 + word], reference: reference[48 + word] }]);
  }
  // The two state fields can differ only as a valid pair.
  const actual = fixture(); actual[51] = actual[52] = 0;
  assert.equal(compareWavefrontHits(actual, fixture(), options).changedWords, 2);
});

test('alignment padding alone is ignored, including nonfinite bit patterns', () => {
  const actual = fixture();
  for (let record = 0; record < 3; record++) {
    actual[record * 24 + 14] = 0x7fc00000;
    actual[record * 24 + 15] = 0xffffffff;
  }
  assert.equal(compareWavefrontHits(actual, fixture(), options).exact, true);
});

test('positive and negative zero differ in every float lane', () => {
  for (const word of floats) {
    const actual = fixture(), reference = fixture();
    actual[48 + word] = 0x80000000; reference[48 + word] = 0;
    assert.equal(compareWavefrontHits(actual, reference, options).changedWords, 1);
  }
});

test('stale headers, inconsistent states, counters and explicit pads throw on either side', () => {
  for (const [word, value, message] of [
    [0, 1, /owner/], [1, 18, /serial/], [2, 2, /slot/],
    [3, 3, /state/], [4, 0, /state/], [6, 4097, /visits/],
    [7, 65537, /tested/], [19, 1, /pad/], [23, 0x80000000, /pad/],
  ]) {
    for (const side of ['actual', 'reference', 'both']) {
      const actual = fixture(), reference = fixture();
      if (side !== 'reference') actual[48 + word] = value;
      if (side !== 'actual') reference[48 + word] = value;
      assert.throws(() => compareWavefrontHits(actual, reference, options), message);
    }
  }
  for (const state of [3, 0xffffffff]) {
    const words = fixture(); words[51] = words[52] = state;
    assert.throws(() => compareWavefrontHits(words, words, options), /state/);
  }
});

test('NaNs and infinities throw in every float lane even when both sides match', () => {
  for (const word of floats) for (const bits of [0x7fc00000, 0x7f800001, 0x7f800000, 0xff800000]) {
    for (const side of ['actual', 'reference', 'both']) {
      const actual = fixture(), reference = fixture();
      if (side !== 'reference') actual[48 + word] = bits;
      if (side !== 'actual') reference[48 + word] = bits;
      assert.throws(() => compareWavefrontHits(actual, reference, options), /nonfinite/);
    }
  }
});

test('views respect independent offsets and ignore inactive trailing records', () => {
  const a = new Uint32Array(100), b = new Uint32Array(120);
  a.fill(0xffffffff); b.fill(0x7fc00000);
  const actual = a.subarray(7, 80), reference = b.subarray(13, 90);
  actual.set(fixture()); reference.set(fixture());
  const beforeA = a.slice(), beforeB = b.slice();
  assert.equal(compareWavefrontHits(actual, reference, options).exact, true);
  assert.deepEqual(a, beforeA); assert.deepEqual(b, beforeB);
  actual[68] ^= 1;
  assert.equal(compareWavefrontHits(actual, reference, options).firstDifferences[0].word, 20);
});

test('invalid inputs and limits throw without coercion or clamping', () => {
  for (const count of [undefined, null, -1, 1.5, 1048577, NaN, Infinity, '3']) {
    assert.throws(() => compareWavefrontHits(fixture(), fixture(), { ...options, count }), RangeError);
  }
  for (const name of ['owner', 'serial']) for (const value of [undefined, null, 0, -1, 1.5, 0x100000000, NaN, Infinity, '17']) {
    assert.throws(() => compareWavefrontHits(fixture(), fixture(), { ...options, [name]: value }), RangeError);
  }
  for (const value of [undefined, null, [], {}, new Float32Array(72), new Uint8Array(288)]) {
    assert.throws(() => compareWavefrontHits(value, fixture(), options), TypeError);
    assert.throws(() => compareWavefrontHits(fixture(), value, options), TypeError);
  }
  for (const value of [undefined, null, 3]) {
    assert.throws(() => compareWavefrontHits(fixture(), fixture(), value), TypeError);
  }
  for (const side of [0, 1]) {
    const inputs = [fixture(), fixture()]; inputs[side] = inputs[side].subarray(0, 71);
    assert.throws(() => compareWavefrontHits(...inputs, options), /length/);
  }
  // The inclusive maximum passes count validation, then fails storage validation.
  assert.throws(() => compareWavefrontHits(fixture(), fixture(), { ...options, count: 1048576 }), /length/);
  assert.throws(() => compareWavefrontHits(fixture(), fixture(), { ...options, workDiagnostics: true }), /unsupported/);
});

test('differences are bounded, ordered, deeply frozen snapshots with complete totals', () => {
  const actual = fixture(), reference = fixture();
  for (let record = 0; record < 3; record++) for (const word of floats) actual[record * 24 + word] ^= 1;
  const result = compareWavefrontHits(actual, reference, options);
  assert.equal(result.changedRecords, 3);
  assert.equal(result.changedWords, 36);
  assert.equal(result.firstDifferences.length, 8);
  assert.deepEqual(result.firstDifferences.map(diff => diff.word), floats.slice(0, 8));
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.firstDifferences));
  for (const diff of result.firstDifferences) assert.ok(Object.isFrozen(diff));
  actual.fill(0); reference.fill(0);
  assert.equal(result.firstDifferences[0].actual, 0x3f800001);
  assert.equal(result.firstDifferences[0].reference, 0x3f800000);
  assert.throws(() => { result.exact = true; }, TypeError);
  assert.throws(() => { result.firstDifferences.push({}); }, TypeError);
  assert.throws(() => { result.firstDifferences[0].actual = 0; }, TypeError);
});
