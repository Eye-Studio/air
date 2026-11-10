import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSolarRootStates } from '../tools/helpers/solar-root-state-readback.mjs';

const targets = [[350, 273], { pixel: [412, 251] }];
function record(bytes, index, reason = 6, iterations = reason <= 5 ? 0 : 1, flags = 0) {
  const offset = index * 128;
  bytes.fill(0, offset, offset + 128);
  const f = (i, value) => bytes.writeFloatLE(value, offset + i * 4);
  const u = (i, value) => bytes.writeUInt32LE(value, offset + i * 4);
  [10, 20, 30, 1, 0, 0, 1, 100, 2, 90, 3, 4].forEach((v, i) => f(i, v));
  u(12, 1); u(13, reason); u(14, iterations);
  f(15, reason === 5 ? 3 : reason === 6 || reason === 7 ? 5 : -1);
  if (reason >= 6) [5, 6, 2, 0.5, 1, 2, 3, 4, 5, 6, 7, 8].forEach((v, i) => f(16 + i, v));
  if (reason === 5) [4, 2, 3, 4, 4, 2, 3, 4].forEach((v, i) => f(20 + i, v));
  u(28, 1); u(29, flags); u(30, index % 12); u(31, 0);
}
function fixture() {
  const bytes = Buffer.alloc(targets.length * 12 * 128, 0xff);
  for (let reason = 1; reason <= 9; reason++) record(bytes, reason - 1, reason, reason === 9 ? 1024 : undefined);
  record(bytes, 23, 8, 1024);
  return bytes;
}
function mutate(index, word, value, float = false) {
  const b = fixture();
  b[float ? 'writeFloatLE' : 'writeUInt32LE'](value, index * 128 + word * 4);
  return b;
}

test('decodes every reason, target/sample ordering, floats and inactive poison without mutation', () => {
  const b = fixture(), before = Buffer.from(b), out = analyzeSolarRootStates(b, targets);
  assert.deepEqual(b, before);
  assert.equal(out.summary.activeEvents, 10); assert.equal(out.summary.inactiveEvents, 14);
  assert.deepEqual(out.events.map(e => e.reason), [1, 2, 3, 4, 5, 6, 7, 8, 9, 8]);
  const last = out.events.at(-1);
  assert.deepEqual(last.pixel, [412, 251]); assert.equal(last.sampleIndex, 11);
  assert.deepEqual(last.origin, [10, 20, 30]); assert.deepEqual(last.direction, [0, 0, 1]);
  assert.deepEqual(last.previousTrace, [1, 2, 3, 4]); assert.deepEqual(last.nextTrace, [5, 6, 7, 8]);
  assert.equal(last.stepT, 2); assert.equal(last.rate, 0.5);
  assert.equal(out.budgetEvents.length, 1); assert.equal(out.budgetEvents[0].reason, 9);
  assert.equal(out.noProgressObservations.length, 0);
  assert.equal(out.events[4].attempted, false);
});

test('flags describe only the last attempt, independently of iteration budget', () => {
  for (let flags = 0; flags <= 15; flags++) {
    const b = fixture(), offset = 7 * 128;
    b.writeUInt32LE(flags, offset + 29 * 4);
    if (flags & 1) b.writeFloatLE(3, offset + 16 * 4);
    if (flags & 2) b.writeFloatLE(4, offset + 17 * 4);
    const out = analyzeSolarRootStates(b, targets), e = out.events[7];
    assert.equal(e.sameT, Boolean(flags & 1)); assert.equal(e.sameF, Boolean(flags & 2));
    assert.equal(e.retryConservativeBefore, Boolean(flags & 4));
    assert.equal(e.retrySelectedAtLastAttempt, Boolean(flags & 8));
    assert.equal(out.noProgressObservations.length, flags & 3 ? 1 : 0);
    assert.equal(out.budgetEvents.length, 1);
  }
});

test('rejects bad extents, targets, vacuity and partial stores', () => {
  const b = fixture();
  for (const bytes of [new Uint8Array(b), b.subarray(1), Buffer.alloc(b.length + 128)]) {
    assert.throws(() => analyzeSolarRootStates(bytes, targets), /extent/);
  }
  for (const t of [[], null, [[-1, 2]], [[1.5, 2]], [{ pixel: [1] }]]) {
    assert.throws(() => analyzeSolarRootStates(b, t));
  }
  assert.throws(() => analyzeSolarRootStates(Buffer.alloc(b.length, 0xff), targets), /Nonvacuous/);
  assert.throws(() => analyzeSolarRootStates(mutate(10, 0, 0), targets), /Partial poison/);
  assert.throws(() => analyzeSolarRootStates(mutate(0, 18, 0xffffffff), targets), /Partial poison/);
});

test('rejects inconsistent tags, reasons, iterations, flags and result contracts', () => {
  const cases = [[0, 12, 0], [0, 28, 0], [0, 30, 1], [0, 31, 1], [0, 13, 0], [0, 13, 10],
    [0, 14, 1], [4, 14, 1], [5, 14, 0], [5, 14, 1025], [8, 14, 1023],
    [5, 29, 16], [5, 29, 1], [5, 29, 2], [0, 29, 4]];
  for (const [index, word, value] of cases) {
    assert.throws(() => analyzeSolarRootStates(mutate(index, word, value), targets), `${index}/${word}/${value}`);
  }
  for (const [index, word, value] of [[0, 15, 0], [4, 15, 4], [5, 15, 4], [6, 15, 91],
    [7, 15, 2], [8, 15, 2], [0, 16, 1], [4, 24, 1], [5, 3, 0], [5, 7, 0.5],
    [5, 6, 2], [5, 8, 91]]) {
    assert.throws(() => analyzeSolarRootStates(mutate(index, word, value, true), targets), `${index}/${word}/${value}`);
  }
});

test('finite floats and unit-direction tolerance apply without rejecting early invalid directions', () => {
  for (const word of [...Array(12).keys(), 15, ...Array.from({ length: 12 }, (_, i) => 16 + i)]) {
    for (const value of [NaN, Infinity, -Infinity]) {
      assert.throws(() => analyzeSolarRootStates(mutate(5, word, value, true), targets), /Nonfinite/);
    }
  }
  analyzeSolarRootStates(mutate(3, 6, 0, true), targets);
  analyzeSolarRootStates(mutate(5, 6, 1.00005, true), targets);
  assert.throws(() => analyzeSolarRootStates(mutate(5, 6, 1.0002, true), targets), /Non-unit/);
});

test('accepts exact iteration boundaries, nonzero Buffer offsets and a single active event', () => {
  for (const reason of [6, 7, 8, 9]) {
    for (const iterations of reason === 9 ? [1024] : [1, 1024]) {
      const backing = Buffer.alloc(targets.length * 12 * 128 + 19, 0xff);
      const b = backing.subarray(7, backing.length - 12);
      record(b, 12, reason, iterations);
      const before = Buffer.from(backing), out = analyzeSolarRootStates(b, targets);
      assert.deepEqual(backing, before);
      assert.equal(out.events.length, 1);
      assert.equal(out.events[0].iterationCount, iterations);
      assert.equal(out.events[0].targetIndex, 1);
      assert.equal(out.events[0].sampleIndex, 0);
      assert.equal(out.budgetEvents.length, reason === 9 ? 1 : 0);
    }
  }
});
