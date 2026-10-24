import test from 'node:test';
import assert from 'node:assert/strict';
import { compareChildClearance } from '../engine/water/child-clearance-compare.mjs';

const options = { count: 5, owner: 0xffffffff, serial: 17 };
const floats = [...Array.from({ length: 16 }, (_, i) => i + 8), 28, 29, 30, 31];
function fixture(count = options.count) {
  const words = new Uint32Array(count * 32);
  for (let record = 0; record < count; record++) {
    const base = record * 32;
    words.set([options.owner, options.serial, record + 1, Math.floor(record / 2) + 1,
      0xffffffff, record % 2, record % 2, 0xffffffff], base);
    for (const word of floats) words[base + word] = 0x3f800000;
    words.set([options.owner, options.serial, record + 1, record % 5], base + 24);
  }
  return words;
}

test('exact comparison covers all 32 words and accepts empty input', () => {
  assert.deepEqual(compareChildClearance(fixture(), fixture(), options), {
    exact: true, records: 5, comparedWords: 160, changedRecords: 0,
    changedWords: 0, firstDifferences: [],
  });
  const empty = compareChildClearance(new Uint32Array(), new Uint32Array(), { ...options, count: 0 });
  assert.deepEqual(empty, {
    exact: true, records: 0, comparedWords: 0, changedRecords: 0,
    changedWords: 0, firstDifferences: [],
  });
  assert.ok(Object.isFrozen(empty));
  assert.ok(Object.isFrozen(empty.firstDifferences));
  const serialMax = fixture();
  for (let record = 0; record < 5; record++) {
    serialMax[record * 32 + 1] = serialMax[record * 32 + 25] = 0xffffffff;
  }
  assert.equal(compareChildClearance(serialMax, serialMax, { ...options, serial: 0xffffffff }).exact, true);
});

test('every mutable lane including the final field of the final record is compared', () => {
  for (const word of [4, 5, 6, 7, ...floats, 27]) {
    const actual = fixture(), reference = fixture();
    actual[128 + word] ^= 1;
    if (word === 27) actual[128 + word] = 3;
    assert.deepEqual(compareChildClearance(actual, reference, options), {
      exact: false, records: 5, comparedWords: 160, changedRecords: 1, changedWords: 1,
      firstDifferences: [{ record: 4, word, actual: actual[128 + word], reference: reference[128 + word] }],
    });
  }
});

test('all spec tags remain unrestricted except side and active', () => {
  const actual = fixture(), reference = fixture();
  actual[132] = 0x7fc00000;
  actual[135] = 0xff800000;
  assert.equal(compareChildClearance(actual, reference, options).changedWords, 2);
  assert.equal(compareChildClearance(actual, actual, options).exact, true);
});

test('signed zero differs in every float lane', () => {
  for (const word of floats) {
    const actual = fixture(), reference = fixture();
    actual[128 + word] = 0x80000000;
    reference[128 + word] = 0;
    assert.equal(compareChildClearance(actual, reference, options).changedWords, 1);
  }
});

test('both sides reject stale identities and invalid states even when equal', () => {
  for (const [word, value, message] of [
    [0, 1, /owner/], [1, 18, /serial/], [2, 4, /slot/], [3, 2, /parent/],
    [24, 1, /clearance owner/], [25, 18, /clearance serial/], [26, 4, /clearance slot/],
    [5, 2, /spec side/], [6, 2, /spec active/], [27, 5, /clearance state/],
    [5, 0xffffffff, /spec side/], [6, 0xffffffff, /spec active/],
    [27, 0xffffffff, /clearance state/],
  ]) {
    for (const side of ['actual', 'reference', 'both']) {
      const actual = fixture(), reference = fixture();
      if (side !== 'reference') actual[128 + word] = value;
      if (side !== 'actual') reference[128 + word] = value;
      assert.throws(() => compareChildClearance(actual, reference, options), message);
    }
  }
});

test('all float lanes reject NaNs and infinities on either or both sides', () => {
  for (const word of floats) for (const bits of [0x7fc00000, 0x7f800001, 0xffc00000, 0x7f800000, 0xff800000]) {
    for (const side of ['actual', 'reference', 'both']) {
      const actual = fixture(), reference = fixture();
      if (side !== 'reference') actual[128 + word] = bits;
      if (side !== 'actual') reference[128 + word] = bits;
      assert.throws(() => compareChildClearance(actual, reference, options), /nonfinite/);
    }
  }
});

test('independent view offsets and poisoned inactive allocation are respected without mutation', () => {
  const a = new Uint32Array(220), b = new Uint32Array(240);
  a.fill(0xffffffff); b.fill(0x7fc00000);
  const actual = a.subarray(7, 200), reference = b.subarray(13, 220);
  actual.set(fixture()); reference.set(fixture());
  const beforeA = a.slice(), beforeB = b.slice();
  assert.equal(compareChildClearance(actual, reference, options).exact, true);
  assert.deepEqual(a, beforeA); assert.deepEqual(b, beforeB);
  actual[159] ^= 1;
  assert.equal(compareChildClearance(actual, reference, options).firstDifferences[0].word, 31);
  assert.equal(compareChildClearance(actual, reference, { ...options, count: 0 }).exact, true);
});

test('invalid types, lengths and numeric limits are rejected without coercion', () => {
  for (const count of [undefined, null, -1, 0.5, 1048577, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '5', 5n]) {
    assert.throws(() => compareChildClearance(fixture(), fixture(), { ...options, count }), RangeError);
  }
  for (const name of ['owner', 'serial']) for (const value of [undefined, null, 0, -1, 1.5, 0x100000000, NaN, Infinity, '17', 17n]) {
    assert.throws(() => compareChildClearance(fixture(), fixture(), { ...options, [name]: value }), RangeError);
  }
  for (const value of [undefined, null, [], {}, new ArrayBuffer(640), new DataView(new ArrayBuffer(640)),
    new Float32Array(160), new Int32Array(160), new Uint8Array(640)]) {
    assert.throws(() => compareChildClearance(value, fixture(), options), TypeError);
    assert.throws(() => compareChildClearance(fixture(), value, options), TypeError);
  }
  for (const value of [undefined, null, 3, 'options', () => {}]) {
    assert.throws(() => compareChildClearance(fixture(), fixture(), value), TypeError);
  }
  for (const side of [0, 1]) {
    const inputs = [fixture(), fixture()]; inputs[side] = inputs[side].subarray(0, 159);
    assert.throws(() => compareChildClearance(...inputs, options), /length/);
  }
  // The inclusive count maximum reaches storage validation without allocating 128 MiB per input.
  assert.throws(() => compareChildClearance(fixture(), fixture(), { ...options, count: 1048576 }), /length/);
  assert.equal(compareChildClearance(new Uint32Array(), new Uint32Array(), {
    count: 0, owner: 1, serial: 1,
  }).exact, true);
});

test('differences have complete totals and at most eight ordered frozen snapshots', () => {
  const actual = fixture(), reference = fixture();
  for (let record = 0; record < 5; record++) for (const word of floats) actual[record * 32 + word] ^= 1;
  const result = compareChildClearance(actual, reference, options);
  assert.equal(result.changedRecords, 5);
  assert.equal(result.changedWords, 100);
  assert.equal(result.firstDifferences.length, 8);
  assert.deepEqual(result.firstDifferences.map(diff => [diff.record, diff.word]), floats.slice(0, 8).map(word => [0, word]));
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
