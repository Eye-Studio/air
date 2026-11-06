import test from 'node:test';
import assert from 'node:assert/strict';
import { coverReliefRayNumerically } from '../tools/relief-segment-cover.mjs';

const ray = { origin: [0, 0, 0], direction: [2, 0, 0], minimumT: 0, maximumT: 1 };
const frameSha256 = 'a'.repeat(64), logicalSha256 = 'b'.repeat(64);
function model(bound) {
  const calls = [];
  return { calls, frameSha256, logicalSha256, querySegment(segment, options) {
    calls.push(structuredClone({ segment, options }));
    return { field: bound(segment.minimumT, segment.maximumT), frameSha256, logicalSha256,
      queryKind: 'ray-segment-numerical-model', canRejectRay: false };
  } };
}
function coverage(result, original = ray) {
  assert.equal(result.leaves[0].interval[0], original.minimumT);
  assert.equal(result.leaves.at(-1).interval[1], original.maximumT);
  for (let i = 0; i < result.leaves.length; i++) {
    const leaf = result.leaves[i];
    assert.ok(leaf.interval[0] <= leaf.interval[1]);
    if (i) assert.equal(leaf.interval[0], result.leaves[i - 1].interval[1]);
    assert.equal(leaf.numericallyClear, leaf.reason === 'clear');
    if (leaf.numericallyClear) assert.ok(leaf.field[0] > leaf.tolerance);
  }
  assert.equal(result.clearLeaves + result.unresolvedLeaves, result.leaves.length);
  assert.equal(result.numericallyPositiveCover, result.unresolvedLeaves === 0);
  assert.equal(result.frameSha256, frameSha256); assert.equal(result.logicalSha256, logicalSha256);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'mappingCertificate', 'performanceAccepted']) assert.equal(result[key], false);
  assert.equal(result.numericalOnly, true);
}

test('affine positive bound clears whole interval, preserving caller inputs and identities', () => {
  const m = model((a, b) => [1 + a, 1 + b]), input = structuredClone(ray), before = structuredClone(input);
  const result = coverReliefRayNumerically(m, input);
  coverage(result); assert.deepEqual(input, before);
  assert.equal(result.queriedNodes, 1); assert.equal(result.clearLeaves, 1); assert.equal(result.unresolvedLeaves, 0);
  assert.equal(result.minFieldClearance, 0.95); assert.equal(result.worldLength, 2);
  assert.equal(result.clearWorldLength, 2); assert.equal(result.unresolvedWorldLength, 0);
  assert.deepEqual(m.calls[0].options, { maxWork: 8192 });
  result.leaves[0].field[0] = -100; result.interval[0] = 100;
  assert.deepEqual(input, before);
});

test('conservative loose parent bounds subdivide until a complete positive cover is established', () => {
  const m = model((a, b) => b - a > 0.25 ? [-1, 2] : [1 + a, 1 + b]);
  const result = coverReliefRayNumerically(m, ray);
  coverage(result); assert.equal(result.queriedNodes, 7); assert.equal(result.clearLeaves, 4);
  assert.equal(result.maxDepth, 2); assert.equal(result.numericallyPositiveCover, true);
  assert.deepEqual(result.leaves.map(leaf => leaf.interval), [[0, .25], [.25, .5], [.5, .75], [.75, 1]]);
  assert.deepEqual(m.calls.slice(0, 3).map(call => [call.segment.minimumT, call.segment.maximumT]), [[0, 1], [0, .5], [0, .25]]);
  for (const call of m.calls) assert.deepEqual(call.options, { maxWork: 8192 });
});

test('positive endpoints cannot hide an interior crossing; nonpositive leaves stop early', () => {
  const f = t => (t - .5) ** 2 - .04;
  assert.ok(f(0) > 0 && f(1) > 0);
  const m = model((a, b) => [a <= .5 && b >= .5 ? -.04 : Math.min(f(a), f(b)), Math.max(f(a), f(b))]);
  const result = coverReliefRayNumerically(m, ray, { maxDepth: 8 });
  coverage(result); assert.equal(result.numericallyPositiveCover, false);
  assert.ok(result.leaves.some(leaf => leaf.reason === 'nonpositive'));
  assert.ok(result.unresolvedWorldLength > 0);
  const negative = coverReliefRayNumerically(model(() => [-2, -1]), ray, { maxQueries: 65535, maxDepth: 40 });
  coverage(negative); assert.equal(negative.queriedNodes, 1); assert.equal(negative.leaves[0].reason, 'nonpositive');
});

test('upper below parent tolerance still splits: child tolerance can permit clearance', () => {
  const input = { ...ray, minimumT: 0, maximumT: 1000000 };
  const result = coverReliefRayNumerically(model(() => [.5, .6]), input, { maxDepth: 1 });
  coverage(result, input); assert.equal(result.queriedNodes, 3);
  // Strict comparison: left lower equals its tolerance and does not clear.
  assert.equal(result.clearLeaves, 0);
  const improved = coverReliefRayNumerically(model(() => [.500001, .6]), input, { maxDepth: 1 });
  coverage(improved, input); assert.equal(improved.clearLeaves, 1);
  assert.equal(improved.leaves[0].tolerance, .5); assert.equal(improved.leaves[1].reason, 'depth');
});

test('budget exhaustion retains every pending interval without further model queries', () => {
  for (const maxQueries of [1, 2, 3, 7, 31]) {
    const m = model(() => [-1, 1]), result = coverReliefRayNumerically(m, ray, { maxQueries });
    coverage(result); assert.equal(result.queriedNodes, maxQueries); assert.equal(m.calls.length, maxQueries);
    assert.ok(result.budgetLeaves > 0); assert.ok(result.leaves.length <= maxQueries * 2 + 1);
    assert.ok(result.leaves.filter(leaf => leaf.reason === 'budget').every(leaf => leaf.field === null));
    assert.equal(result.clearLeaves, 0); assert.equal(result.unresolvedWorldLength, 2);
  }
});

test('depth, world length, zero-length ray interval and midpoint stagnation are explicit leaves', () => {
  const unresolved = () => model(() => [-1, 1]);
  const depth = coverReliefRayNumerically(unresolved(), ray, { maxDepth: 0 });
  coverage(depth); assert.equal(depth.leaves[0].reason, 'depth'); assert.equal(depth.queriedNodes, 1);
  const small = coverReliefRayNumerically(unresolved(), ray, { minWorldLength: 2 });
  coverage(small); assert.equal(small.leaves[0].reason, 'world-length');
  const pointRay = { ...ray, minimumT: 2, maximumT: 2 };
  const point = coverReliefRayNumerically(unresolved(), pointRay);
  coverage(point, pointRay); assert.equal(point.leaves[0].reason, 'point'); assert.equal(point.worldLength, 0);
  const clearPoint = coverReliefRayNumerically(model(() => [1, 1]), pointRay);
  coverage(clearPoint, pointRay); assert.equal(clearPoint.numericallyPositiveCover, true);
  const stuckRay = { origin: [0, 0, 0], direction: [1, 0, 0], minimumT: 2 ** 52, maximumT: 2 ** 52 + 1 };
  const stuck = coverReliefRayNumerically(unresolved(), stuckRay, { minWorldLength: Number.MIN_VALUE });
  coverage(stuck, stuckRay); assert.equal(stuck.leaves[0].reason, 'midpoint-stagnation');
});

test('world length uses nonunit direction and report copies rather than aliases callback values', () => {
  const shared = [-1, 1], m = model(() => shared), input = { ...ray, direction: [0, 3, 4] };
  const result = coverReliefRayNumerically(m, input, { maxDepth: 0 });
  coverage(result, input); assert.equal(result.worldLength, 5); assert.equal(result.unresolvedWorldLength, 5);
  shared[0] = 100; assert.deepEqual(result.leaves[0].field, [-1, 1]);
  const mutator = model(() => [1, 2]), query = mutator.querySegment;
  mutator.querySegment = function(segment, options) {
    const result = query.call(this, segment, options); segment.origin[0] = 100; segment.direction[0] = 100; return result;
  };
  const before = structuredClone(input); coverReliefRayNumerically(mutator, input); assert.deepEqual(input, before);
});

test('identity drift and unsupported query contracts fail closed', () => {
  for (const edit of [r => { r.frameSha256 = 'c'.repeat(64); }, r => { r.logicalSha256 = 'c'.repeat(64); },
    r => { r.canRejectRay = true; }, r => { delete r.canRejectRay; }, r => { r.queryKind = 'box'; }]) {
    const m = model(() => [1, 2]), query = m.querySegment;
    m.querySegment = function(...args) { const result = query.apply(this, args); edit(result); return result; };
    assert.throws(() => coverReliefRayNumerically(m, ray), /contract drift/);
  }
  const m = model(() => [1, 2]), query = m.querySegment;
  m.querySegment = function(...args) { const result = query.apply(this, args); this.logicalSha256 = 'c'.repeat(64); return result; };
  assert.throws(() => coverReliefRayNumerically(m, ray), /model identity drift/);
});

test('malformed, sparse, unordered and nonfinite field bounds reject', () => {
  for (const field of [undefined, null, {}, [], [0], [0, 1, 2], [1, 0], [NaN, 1], [-1, Infinity],
    [-Infinity, 1], Array(2), new DataView(new ArrayBuffer(16))]) {
    assert.throws(() => coverReliefRayNumerically(model(() => field), ray), /field interval/);
  }
  const m = model(() => [1, 2]); m.querySegment = () => null;
  assert.throws(() => coverReliefRayNumerically(m, ray), /contract drift/);
});

test('invalid ray, identity and bounded options reject before querying', () => {
  for (const change of [{ origin: [0, 0] }, { origin: Array(3) }, { origin: [0, NaN, 0] },
    { direction: [0, 0, 0] }, { direction: [Infinity, 0, 0] }, { minimumT: -1 },
    { maximumT: Infinity }, { minimumT: 2, maximumT: 1 }, { origin: [1e308, 0, 0], direction: [1e308, 0, 0], maximumT: 10 }]) {
    const m = model(() => [1, 2]); assert.throws(() => coverReliefRayNumerically(m, { ...ray, ...change })); assert.equal(m.calls.length, 0);
  }
  for (const options of [null, [], { maxQueries: 0 }, { maxQueries: 65536 }, { maxQueries: 1.5 },
    { maxDepth: -1 }, { maxDepth: 41 }, { maxDepth: Infinity }, { maxDepth: 1.5 },
    { minWorldLength: 0 }, { minWorldLength: -1 }, { minWorldLength: NaN }, { minWorldLength: Infinity }]) {
    const m = model(() => [1, 2]); assert.throws(() => coverReliefRayNumerically(m, ray, options)); assert.equal(m.calls.length, 0);
  }
  for (const bad of [null, {}, { ...model(() => [1, 2]), frameSha256: 'a' }, { ...model(() => [1, 2]), logicalSha256: null }]) {
    assert.throws(() => coverReliefRayNumerically(bad, ray), /pinned/);
  }
});
