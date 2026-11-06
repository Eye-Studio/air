import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeightGridHierarchy } from '../tools/height-grid-hierarchy.mjs';
import { analyzePointSampleReadback as analyze } from '../tools/relief-point-sample-observer.mjs';

function source(values = Array.from({ length: 25 }, (_, i) => Math.floor(i / 5) * 10 + i % 5), blend = 1) {
  const frame = new Float32Array(32); frame[7] = frame[11] = 5; frame[15] = blend;
  return { width: 5, height: 5, frame,
    hierarchy: createHeightGridHierarchy(Float32Array.from(values), { width: 5, height: 5, blockSize: 1 }) };
}
const r = Math.fround;
const mix = (a, b, t) => r(r(a * r(1 - t)) + r(b * t));
function nearest(values, x, y, blend = 1) {
  if (x < 0 || x > 4 || y < 0 || y > 4) return [0, 0];
  const ax = Math.floor(x), ay = Math.floor(y), bx = Math.min(ax + 1, 4), by = Math.min(ay + 1, 4);
  const fx = r(x - ax), fy = r(y - ay);
  const height = mix(mix(values[ay * 5 + ax], values[ay * 5 + bx], fx),
    mix(values[by * 5 + ax], values[by * 5 + bx], fx), fy);
  const weight = (v, last) => {
    const edge = Math.min(v, r(last - v)), t = Math.max(0, Math.min(1, r(edge / blend)));
    return r(r(t * t) * r(3 - r(2 * t)));
  };
  return [height, r(weight(x, 4) * weight(y, 4))];
}
function output(records) {
  const bytes = Buffer.alloc((records.length + 4) * 48);
  records.forEach(([x, y, height, weight], index) => {
    [1, 2, 3, .25, x, y, 0, 0, height, weight, 0, 0]
      .forEach((v, lane) => bytes.writeFloatLE(v, index * 48 + lane * 4));
  });
  for (let at = records.length * 48; at < bytes.length; at += 4) bytes.writeUInt32LE(0x7fc0a111, at);
  return bytes;
}

test('actual count and 48B layout accept hand-checked bilinear heights, blend weights, edges and outside cases', () => {
  const records = [[1.5, 2.25, 24, 1], [.5, .5, 5.5, .25], [0, 2, 20, 0],
    [4, 4, 44, 0], [4, 2, 24, 0], [-1, 2, 0, 0], [5, 2, 0, 0]];
  const result = analyze(records.length, output(records), source());
  assert.equal(result.samples, 7); assert.equal(result.supported, 7); assert.equal(result.unresolved, 0);
  assert.equal(result.outsideOnly, 2); assert.equal(result.heightEscapes, 0); assert.equal(result.weightEscapes, 0);
  assert.ok(result.maximumHeightWidth > 0); assert.ok(result.maximumWeightWidth > 0); assert.deepEqual(result.worst, []);
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) assert.equal(result[key], false);
});

test('nearest source references match explicit dyadic landmarks and four-neighbor/final-post reads', () => {
  const values = Array.from({ length: 25 }, (_, i) => Math.floor(i / 5) * 10 + i % 5);
  assert.deepEqual(nearest(values, 1.5, 2.25), [24, 1]);
  assert.deepEqual(nearest(values, .5, .5), [5.5, .25]);
  const spike = Array(25).fill(-4); spike[24] = 100;
  assert.deepEqual(nearest(spike, 3.5, 3.5), [22, .25]);
  assert.deepEqual(nearest(spike, 4, 4), [100, 0]);
  const coordinates = [[0, 0], [4, 4], [3.5, 3.5], [4, 3.5], [3.5, 4], [1.875, 2.25], [-1, 2], [2, 5]];
  const records = coordinates.map(([x, y]) => [x, y, ...nearest(spike, x, y)]);
  const result = analyze(records.length, output(records), source(spike));
  assert.equal(result.heightEscapes, 0); assert.equal(result.weightEscapes, 0); assert.equal(result.outsideOnly, 2);
});

test('dense finite nearest-evaluation regressions cover integer seams and fractional blend belts', () => {
  const values = Array.from({ length: 25 }, (_, i) => r(-15 + i * .375));
  const records = [];
  for (const x of [0, .125, .5, 1, 1.875, 2, 2.125, 3.875, 4]) {
    for (const y of [0, .25, 1, 2.5, 3.5, 4]) records.push([x, y, ...nearest(values, x, y, 2)]);
  }
  const result = analyze(records.length, output(records), source(values, 2));
  assert.equal(result.samples, 54); assert.equal(result.supported, 54);
  assert.equal(result.heightEscapes, 0); assert.equal(result.weightEscapes, 0);
});

test('finite height/weight mutations report escapes without throwing and retain at most eight diagnostics', () => {
  const records = Array.from({ length: 12 }, () => [2, 2, 10000, 2]);
  const result = analyze(12, output(records), source());
  assert.equal(result.heightEscapes, 12); assert.equal(result.weightEscapes, 12); assert.equal(result.worst.length, 8);
  assert.deepEqual(result.worst.map(row => row.index), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(result.worst[0].observed, [10000, 2]);
  const outside = analyze(1, output([[-1, 2, 20, 1]]), source());
  assert.equal(outside.outsideOnly, 1); assert.equal(outside.heightEscapes, 1); assert.equal(outside.weightEscapes, 1);
});

test('tiny unsupported blend remains unresolved; ordinary outside return remains supported', () => {
  const records = [[2, 2, 22, 1], [-1, 2, 0, 0]];
  const result = analyze(2, output(records), source(undefined, 2 ** -149));
  assert.equal(result.supported, 1); assert.equal(result.unresolved, 1); assert.equal(result.outsideOnly, 1);
  assert.equal(result.heightEscapes, 0); assert.equal(result.weightEscapes, 0); assert.deepEqual(result.worst, []);
  assert.equal(result.samples, result.supported + result.unresolved);
});

test('all twelve sample lanes must be finite and all four padding lanes must be zero', () => {
  for (let lane = 0; lane < 12; lane++) for (const bits of [0x7fc0a111, 0x7f800000, 0xff800000]) {
    const bytes = output([[2, 2, 22, 1]]); bytes.writeUInt32LE(bits, lane * 4);
    assert.throws(() => analyze(1, bytes, source()), /finite twelve-lane/);
  }
  for (const lane of [6, 7, 10, 11]) {
    const bytes = output([[2, 2, 22, 1]]); bytes.writeFloatLE(1, lane * 4);
    assert.throws(() => analyze(1, bytes, source()), /padding/);
  }
  const signedZero = output([[2, 2, 22, 1]]); signedZero.writeUInt32LE(0x80000000, 40);
  assert.equal(analyze(1, signedZero, source()).heightEscapes, 0);
});

test('exact count/types/extents and every poison-tail word are enforced', () => {
  const bytes = output([[2, 2, 22, 1]]);
  for (const count of [0, -1, 1.5, '1', NaN, Infinity, 65537, 2]) assert.throws(() => analyze(count, bytes, source()), /bounded48B/);
  for (const bad of [null, new Uint8Array(bytes), bytes.subarray(0, bytes.length - 4), Buffer.concat([bytes, Buffer.alloc(4)])]) {
    assert.throws(() => analyze(1, bad, source()), /bounded48B/);
  }
  const shared = Buffer.from(new SharedArrayBuffer(bytes.length)); bytes.copy(shared);
  assert.throws(() => analyze(1, shared, source()), /bounded48B/);
  for (let word = 0; word < 48; word++) {
    const mutant = Buffer.from(bytes); mutant.writeUInt32LE(0, 48 + word * 4);
    assert.throws(() => analyze(1, mutant, source()), /tail poison/);
  }
});

test('malformed source/frame inputs reject and valid inputs are not mutated or retained by diagnostics', () => {
  const bytes = output([[2, 2, 22, 1]]), s = source(), before = Buffer.from(bytes), beforeFrame = s.frame.slice();
  analyze(1, bytes, s); assert.deepEqual(bytes, before); assert.deepEqual(s.frame, beforeFrame);
  assert.equal(analyze(1, bytes, { ...s, frame: Object.freeze(Array.from(s.frame)) }).supported, 1);
  for (const bad of [null, {}, { ...s, width: 4 }, { ...s, frame: [] },
    { ...s, frame: new Float32Array(new SharedArrayBuffer(128)) },
    { ...s, hierarchy: createHeightGridHierarchy(new Float32Array(25), { width: 5, height: 5, periodicX: true }) }]) {
    assert.throws(() => analyze(1, bytes, bad));
  }
  const malformed = source(); malformed.frame[15] = 0; assert.throws(() => analyze(1, bytes, malformed));
  const diagnostics = analyze(1, output([[2, 2, 10000, 2]]), s);
  diagnostics.worst[0].observed[0] = -1;
  assert.deepEqual(bytes, before); assert.deepEqual(s.frame, beforeFrame);
});
