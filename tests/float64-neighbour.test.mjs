import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { nextFiniteFloat64 } from '../engine/terrain/float64-neighbour.mjs';
import * as candidate from '../engine/terrain/point-frame-segment.mjs';

const SIGN = 1n << 63n;
const EXPONENT = 0x7ff0000000000000n;
const MAX_FINITE = 0x7fefffffffffffffn;
const view = new DataView(new ArrayBuffer(8));
function fromBits(word) {
  view.setBigUint64(0, word, false);
  return view.getFloat64(0, false);
}
function toBits(value) {
  view.setFloat64(0, value, false);
  return view.getBigUint64(0, false);
}

// Independent whole-word oracle: no Uint32 carry/borrow logic from production.
function oracle(value, upward) {
  if (typeof upward !== 'boolean') throw new TypeError('Float64 neighbour direction');
  if (!Number.isFinite(value)) throw new RangeError('Point frame interval overflow');
  if (value === 0) return upward ? Number.MIN_VALUE : -Number.MIN_VALUE;
  const word = toBits(value);
  const result = fromBits(word + (((value > 0) === upward) ? 1n : -1n));
  if (!Number.isFinite(result)) throw new RangeError('Point frame interval overflow');
  return result;
}
function check(value, upward, label) {
  let expected;
  try { expected = oracle(value, upward); }
  catch (error) {
    assert.throws(() => nextFiniteFloat64(value, upward), error.constructor, label);
    return;
  }
  const actual = nextFiniteFloat64(value, upward);
  assert.equal(toBits(actual), toBits(expected), label);
  assert.ok(Number.isFinite(actual), label);
  assert.ok(upward ? actual > value : actual < value, label);
}
function randomWords(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}

test('adjacent f64 preserves signed zero and crosses subnormal/normal boundaries', () => {
  for (const zero of [0, -0]) {
    assert.equal(toBits(nextFiniteFloat64(zero, true)), 1n);
    assert.equal(toBits(nextFiniteFloat64(zero, false)), SIGN | 1n);
  }
  assert.equal(toBits(nextFiniteFloat64(Number.MIN_VALUE, false)), 0n);
  assert.equal(toBits(nextFiniteFloat64(-Number.MIN_VALUE, true)), SIGN);
  const words = [1n, 2n, 0xffffffffn, 0x100000000n,
    0xffffffffffffen, 0xfffffffffffffn, 0x10000000000000n,
    0x10000000000001n, 0x3fefffffffffffffn, 0x3ff0000000000000n,
    0x3ff0000000000001n, MAX_FINITE - 1n, MAX_FINITE];
  for (const word of words) for (const sign of [0n, SIGN]) {
    for (const upward of [false, true]) check(fromBits(word | sign), upward, `${word.toString(16)}/${sign}/${upward}`);
  }
});

test('adjacent f64 handles every finite exponent and Uint32 carry/borrow edges', () => {
  for (let exponent = 0; exponent < 2047; exponent++) {
    for (const fraction of [0n, 1n, 0xfffffffen, 0xffffffffn, 0x100000000n,
      0x100000001n, 0xffffeffffffffn, 0xfffffffffffffn]) {
      const magnitude = (BigInt(exponent) << 52n) | fraction;
      for (const sign of [0n, SIGN]) for (const upward of [false, true]) {
        check(fromBits(sign | magnitude), upward, `exponent=${exponent}, fraction=${fraction.toString(16)}, sign=${sign}, up=${upward}`);
      }
    }
  }
});

test('adjacent f64 matches BigInt oracle for 20000 seeded finite bit patterns', () => {
  const random = randomWords(0x6e657874);
  let checked = 0;
  while (checked < 20000) {
    const word = (BigInt(random()) << 32n) | BigInt(random());
    if ((word & EXPONENT) === EXPONENT) continue;
    const value = fromBits(word);
    for (const upward of [false, true]) check(value, upward, `sample=${checked}, bits=${word.toString(16)}, up=${upward}`);
    checked++;
  }
});

test('adjacent f64 rejects nonfinite inputs, overflow and nonboolean directions', () => {
  for (const value of [NaN, Infinity, -Infinity, undefined, null, '1', 1n, {}, Symbol('number')]) {
    for (const upward of [false, true]) assert.throws(() => nextFiniteFloat64(value, upward), RangeError);
  }
  assert.throws(() => nextFiniteFloat64(Number.MAX_VALUE, true), RangeError);
  assert.throws(() => nextFiniteFloat64(-Number.MAX_VALUE, false), RangeError);
  check(Number.MAX_VALUE, false, 'max finite inward');
  check(-Number.MAX_VALUE, true, 'negative max finite inward');
  for (const direction of [undefined, null, 0, 1, '', 'true', {}, [], new Boolean(true), Symbol('up'), 1n]) {
    assert.throws(() => nextFiniteFloat64(1, direction), TypeError);
  }
});

const candidateSource = await readFile(new URL('../engine/terrain/point-frame-segment.mjs', import.meta.url), 'utf8');
const neighbourImport = /^import\s*\{\s*nextFiniteFloat64\s+as\s+neighbour\s*\}\s*from\s*['"]\.\/float64-neighbour\.mjs['"];?\r?$/gm;
assert.equal([...candidateSource.matchAll(neighbourImport)].length, 1, 'replace exactly one production neighbour import');
// Evaluate the actual interval implementation with only its neighbour replaced.
// This baseline works in shallow checkouts and remains independent of Git HEAD.
const referenceSource = candidateSource.replace(neighbourImport, [
  'const view = new DataView(new ArrayBuffer(8));',
  fromBits.toString(), toBits.toString(), oracle.toString(),
  'const neighbour = oracle;',
].join('\n'));
const original = await import(`data:text/javascript;base64,${Buffer.from(referenceSource).toString('base64')}`);
function outcome(fn, args) {
  try { return { value: fn(...args) }; }
  catch (error) {
    if (typeof error === 'symbol') return { symbol: error.description };
    return { exception: error.constructor.name, message: error.message };
  }
}
function compare(fn, args, label) {
  assert.deepStrictEqual(outcome(fn[1], args), outcome(fn[0], args), label);
}

test('actual interval arithmetic exactly matches BigInt-backed module, including exceptions', () => {
  const ranges = [[0, 0], [-0, 0], [-Number.MIN_VALUE, Number.MIN_VALUE],
    [Number.MIN_VALUE, 2 * Number.MIN_VALUE], [-2, -1], [-1, 1], [1, 2],
    [1e-150, 2e-150], [1e150, 2e150], [Number.MAX_VALUE, Number.MAX_VALUE],
    [-Number.MAX_VALUE, -Number.MAX_VALUE], [Infinity, Infinity], [NaN, NaN]];
  const random = randomWords(0x696e7476);
  for (let i = 0; i < 48; i++) {
    const a = (random() / 0x100000000 - .5) * 10 ** ((random() % 601) - 300);
    const b = (random() / 0x100000000 - .5) * 10 ** ((random() % 601) - 300);
    ranges.push([Math.min(a, b), Math.max(a, b)]);
  }
  for (const name of ['add', 'subtract', 'multiply', 'divide', 'square', 'sqrt']) {
    const functions = [original.pointFrameIntervalArithmetic[name], candidate.pointFrameIntervalArithmetic[name]];
    for (const a of ranges) {
      if (name === 'square' || name === 'sqrt') compare(functions, [a], name);
      else for (const b of ranges) compare(functions, [a, b], name);
    }
  }
});

function frameAt(latitude) {
  const frame = new Float32Array(32);
  frame[3] = 6371000;
  frame[4] = frame[9] = frame[14] = 1;
  frame[7] = frame[11] = 9;
  frame[15] = 2;
  frame[16] = frame[17] = 4;
  frame[18] = 5729.578;
  frame[19] = -5729.578;
  frame[20] = Math.sin(latitude);
  frame[21] = Math.cos(latitude);
  frame[28] = 1;
  frame[29] = 3855;
  return frame;
}

test('actual segment and ray-bundle bounds exactly match BigInt-backed module on bounded requests', () => {
  const requests = [];
  for (const latitude of [0, .7, -1.2, 1.56]) for (const x of [0, .001, -1000]) {
    for (const width of [0, 1, 100]) {
      requests.push({ frame: frameAt(latitude), origin: { x, y: 10, z: 1000 },
        direction: { x: .125, y: -.25, z: -1 }, tRange: [0, width] });
    }
  }
  requests.push({ ...requests[0], origin: { x: 0, y: 0, z: -1e8 } });
  assert.ok(original.boundPointFrameSegment(requests[0]), 'fixture must exercise non-null interval calculation');
  assert.equal(original.boundPointFrameSegment(requests.at(-1)), null, 'fixture must exercise uncertain domain');
  for (const request of requests) {
    compare([original.boundPointFrameSegment, candidate.boundPointFrameSegment], [request], 'segment');
    const directionBounds = Object.values(request.direction).map(value => [value - .001, value + .001]);
    compare([original.boundPointFrameRayBundle, candidate.boundPointFrameRayBundle],
      [{ ...request, directionBounds }], 'bundle');
  }
  for (const invalid of [{}, { ...requests[0], frame: new Float32Array(31) },
    { ...requests[0], tRange: [-1, 1] }, { ...requests[0], direction: { x: NaN, y: 0, z: 0 } }]) {
    compare([original.boundPointFrameSegment, candidate.boundPointFrameSegment], [invalid], 'segment exception');
  }
  compare([original.boundPointFrameRayBundle, candidate.boundPointFrameRayBundle],
    [{ ...requests[0], directionBounds: [[1, 0], [0, 0], [0, 0]] }], 'bundle exception');
});
