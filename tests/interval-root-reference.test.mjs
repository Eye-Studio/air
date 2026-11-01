import test from 'node:test';
import assert from 'node:assert/strict';
import { findFirstFieldBracket as find } from '../engine/terrain/interval-root-reference.mjs';

const linear = root => ({ sample: t => root - t, enclose: ([lo, hi]) => [root - hi, root - lo] });

test('nonmonotone field with multiple crossings returns the first positive-negative bracket', () => {
  const roots = [1.13, 2.07, 3.21];
  const sample = t => -(t - roots[0]) * (t - roots[1]) * (t - roots[2]);
  // Independent cubic extrema: derivative of the expanded polynomial.
  const sum = roots.reduce((a, b) => a + b), pairs = roots[0] * roots[1] + roots[0] * roots[2] + roots[1] * roots[2];
  const critical = [(sum - Math.sqrt(sum * sum - 3 * pairs)) / 3, (sum + Math.sqrt(sum * sum - 3 * pairs)) / 3];
  const retired = [];
  const enclose = ([lo, hi]) => {
    const values = [sample(lo), sample(hi), ...critical.filter(t => t > lo && t < hi).map(sample)];
    const bound = [Math.min(...values), Math.max(...values)]; if (bound[0] > 0) retired.push([lo, hi]); return bound;
  };
  const result = find({ sample, enclose, tRange: [0, 4], tolerance: .001 });
  assert.equal(result.status, 'first-bracket');
  assert.ok(result.interval[0] < roots[0] && result.interval[1] > roots[0]);
  assert.ok(result.interval[1] - result.interval[0] <= .001);
  assert.equal(result.prefixEnd, result.interval[0]);
  assert.ok(result.bracketFields[0] > 0 && result.bracketFields[1] < 0);
  let end = 0; for (const [lo, hi] of retired) { assert.equal(lo, end); end = hi; }
  assert.equal(end, result.prefixEnd); assert.equal(result.positiveIntervals, retired.length);
});

test('earlier unknown interval is never skipped to return a known later root', () => {
  const { sample, enclose: exact } = linear(2.3), touched = [];
  const result = find({ sample, tRange: [0, 4], tolerance: .01,
    enclose(interval) { touched.push(interval); return interval[0] < .8 && interval[1] > .6 ? null : exact(interval); } });
  assert.equal(result.status, 'unresolved'); assert.equal(result.reason, 'unknown-enclosure');
  assert.ok(result.prefixEnd <= .6); assert.ok(result.interval[0] < .6 && result.interval[1] > .6);
  assert.ok(!touched.some(([lo]) => lo >= .8), 'DFS must not inspect a later right branch');
});

test('broad null enclosures can resolve by subdivision without global monotonicity checks', () => {
  const f = linear(2.3);
  const result = find({ sample: f.sample, enclose: interval => interval[1] - interval[0] > .25 ? null : f.enclose(interval),
    tRange: [0, 4], tolerance: .01 });
  assert.equal(result.status, 'first-bracket'); assert.ok(result.visitedIntervals > 10);
  assert.ok(result.interval[0] < 2.3 && result.interval[1] > 2.3);
});

test('work budget stops at the earliest pending interval with no false retired prefix', () => {
  let calls = 0;
  const result = find({ ...linear(2.3), enclose: () => { calls++; return null; },
    tRange: [0, 4], tolerance: 1e-10, maxIntervals: 5 });
  assert.equal(result.status, 'unresolved'); assert.equal(result.reason, 'interval-budget');
  assert.equal(result.visitedIntervals, 5); assert.equal(calls, 5); assert.equal(result.prefixEnd, 0);
  assert.equal(result.interval[0], 0);
});

test('tangent or exact-zero endpoint remains unresolved instead of jumping to a later crossing', () => {
  const sample = t => (t - 1) ** 2;
  const result = find({ sample, tRange: [0, 2], tolerance: .01,
    enclose: ([lo, hi]) => [lo <= 1 && hi >= 1 ? 0 : Math.min(sample(lo), sample(hi)), Math.max(sample(lo), sample(hi))] });
  assert.equal(result.status, 'unresolved'); assert.equal(result.reason, 'no-strict-sign-bracket');
  assert.equal(result.interval[1], 1); assert.ok(result.prefixEnd < 1);
});

test('negative or zero initial field is an explicit fallback without enclosure calls', () => {
  for (const value of [-1, 0, -0]) {
    const result = find({ sample: () => value, enclose() { assert.fail('inside start must stop'); }, tRange: [0, 2] });
    assert.equal(result.status, 'unresolved'); assert.equal(result.reason, value < 0 ? 'start-inside' : 'start-zero');
    assert.equal(result.visitedIntervals, 0); assert.equal(result.prefixEnd, 0);
  }
});

test('positive whole range retires once; unknown terminal samples remain unresolved', () => {
  const positive = find({ sample: () => 1, enclose: () => [1, 1], tRange: [-2, 2] });
  assert.equal(positive.reason, 'no-root-in-range'); assert.equal(positive.prefixEnd, 2); assert.equal(positive.visitedIntervals, 1);
  const missing = find({ sample: t => t === 0 ? 1 : null, enclose: () => [-1, 1], tRange: [0, .001], tolerance: .01 });
  assert.equal(missing.status, 'unresolved'); assert.equal(missing.reason, 'unknown-sample');
});

test('strict validation and falsey callback errors propagate, never become an exclusion', () => {
  for (const extra of [{ sample: null }, { enclose: null }, { tRange: [0, Infinity] }, { tRange: [2, 1] },
    { tRange: [-Number.MAX_VALUE, Number.MAX_VALUE] }, { tolerance: 0 }, { tolerance: NaN },
    { maxIntervals: 0 }, { maxIntervals: 131073 }, { maxIntervals: 1.5 }]) assert.throws(() => find({ ...linear(1), tRange: [0, 2], ...extra }));
  for (const value of [NaN, Infinity, undefined, Promise.resolve(1)]) assert.throws(() => find({ sample: () => value, enclose: () => [1, 1], tRange: [0, 2] }), /sample/);
  for (const value of [[2, 1], [NaN, 1], [0, Infinity], [], undefined, Promise.resolve([0, 1])]) {
    assert.throws(() => find({ sample: () => 1, enclose: () => value, tRange: [0, 2] }), /enclosure/);
  }
  for (const error of [0, false, undefined]) {
    assert.throws(() => find({ sample() { throw error; }, enclose: () => null, tRange: [0, 2] }), e => e === error);
    assert.throws(() => find({ sample: () => 1, enclose() { throw error; }, tRange: [0, 2] }), e => e === error);
  }
  assert.throws(() => find({ sample: t => 1 - 100 * t, enclose: () => [0, 2], tRange: [0, .1], tolerance: 1 }), /contradict/);
});

test('result/input ownership, repeated calls and parameter resolution are explicit', () => {
  const f = linear(.33), tRange = [0, 1], options = { ...f, tRange, tolerance: .01,
    enclose(interval) { assert.ok(Object.isFrozen(interval)); return f.enclose(interval); } };
  const result = find(options); assert.deepEqual(find(options), result);
  assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.interval)); assert.ok(Object.isFrozen(result.bracketFields));
  tRange[0] = 99; assert.ok(result.interval[0] < .33); assert.equal(result.runtimeAdmission, false);
  const stalled = find({ sample: () => 1, enclose: () => [-1, 1], tRange: [1e16, 1e16 + 2], tolerance: .01 });
  assert.equal(stalled.reason, 'parameter-resolution'); assert.equal(stalled.prefixEnd, 1e16);
});
