import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePointCoordinateReadback as analyze } from '../tools/relief-point-coordinate-observer-cases.mjs';

function frame() {
  const f = new Float32Array(32);
  f[3] = 1; f[4] = 1; f[9] = 1; f[14] = 1; f[18] = 1; f[19] = 1; f[21] = 1;
  return f;
}
function sample(origin = [1, 1, 0], parameter = 0) {
  return { queryIndex: 7, leafIndex: 0, fraction: 0, kind: 'leaf', parameter,
    interval: [parameter, parameter], fieldBound: [-1, 1], numericallyClear: false,
    origin: [...origin], direction: [1, 0, 0] };
}
function output(cases, coordinates = cases.map(() => [Math.PI / 4, .6154797086703873])) {
  const bytes = Buffer.alloc((cases.length + 4) * 32);
  cases.forEach((s, i) => {
    s.origin.map((v, lane) => Math.fround(v + s.direction[lane] * s.parameter))
      .forEach((v, lane) => bytes.writeFloatLE(v, i * 32 + lane * 4));
    bytes.writeFloatLE(.25, i * 32 + 12);
    coordinates[i].forEach((v, lane) => bytes.writeFloatLE(v, i * 32 + 16 + lane * 4));
  });
  for (let at = cases.length * 32; at < bytes.length; at += 4) bytes.writeUInt32LE(0x7fc0a111, at);
  return bytes;
}

test('simple orthogonal frame gives hand-checked pi/4 and atan(1/sqrt(2)) coordinates', () => {
  // x=y=z=h=1, correction=sqrt(2)-1, so latitudeX=sqrt(2).
  const cases = [sample()], data = output(cases), result = analyze(cases, data, frame());
  assert.equal(result.samples, 1); assert.equal(result.supported, 1); assert.equal(result.unresolved, 0);
  assert.equal(result.positionEscapes, 0); assert.equal(result.coordinateEscapes, 0);
  assert.ok(result.maximumCoordinateWidthCells > 0 && result.maximumCoordinateWidthCells < .01);
  assert.deepEqual(result.worst, []);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'mappingCertificate', 'fieldCertificate', 'performanceAccepted']) assert.equal(result[key], false);
  assert.match(result.escapeCountUnit, /scalar lanes/);
});

test('position and coordinate escapes are counted per lane and reported without throwing', () => {
  const cases = [sample()], data = output(cases);
  data.writeFloatLE(2, 0); data.writeFloatLE(2, 4);
  data.writeFloatLE(10, 16); data.writeFloatLE(-10, 20);
  const result = analyze(cases, data, frame());
  assert.equal(result.positionEscapes, 2); assert.equal(result.coordinateEscapes, 2);
  assert.equal(result.supported, 1); assert.equal(result.worst.length, 1);
  assert.deepEqual(result.worst[0].positionErrors, [1, 1, 0]);
  assert.ok(result.worst[0].coordinateErrorCells > 9);
});

test('unsupported axes/horizons remain unresolved, not coordinate escapes or malformed data', () => {
  const cases = [sample([0, 1, 0]), sample([1, 0, 0]), sample([1, 1, -2])];
  const result = analyze(cases, output(cases, cases.map(() => [100, -100])), frame());
  assert.equal(result.supported, 0); assert.equal(result.unresolved, 3);
  assert.equal(result.positionEscapes, 0); assert.equal(result.coordinateEscapes, 0);
  assert.equal(result.maximumCoordinateWidthCells, null);
  assert.equal(result.worst.length, 3); assert.ok(result.worst.every(row => row.reason && row.coordinateBox === null));
  const large = frame(); large[3] = 1e20;
  const overflow = analyze([sample()], output([sample()]), large);
  assert.equal(overflow.unresolved, 1); assert.equal(overflow.supported, 0);
  assert.match(overflow.worst[0].reason, /Unsupported arithmetic/);
});

test('mixed supported/unresolved cases and positive-root controls count exactly', () => {
  const hit = { queryIndex: 8, kind: 'hit-root-control', origin: [0, 1, 0], direction: [1, 0, 0], parameter: 1 };
  const cases = [sample(), sample([0, 1, 0]), hit];
  const result = analyze(cases, output(cases), Object.freeze(Array.from(frame())));
  assert.equal(result.supported, 2); assert.equal(result.unresolved, 1);
  assert.equal(result.positionEscapes, 0); assert.equal(result.coordinateEscapes, 0);
  assert.equal(result.samples, result.supported + result.unresolved);
});

test('worst diagnostics stay bounded to eight and coordinate/position units are not added', () => {
  const cases = Array.from({ length: 12 }, () => sample()), data = output(cases);
  for (let i = 0; i < cases.length; i++) data.writeFloatLE(10 + i, i * 32 + 16);
  const result = analyze(cases, data, frame());
  assert.equal(result.coordinateEscapes, 12); assert.equal(result.worst.length, 8);
  assert.deepEqual(result.worst.map(row => row.index), [11, 10, 9, 8, 7, 6, 5, 4]);
  assert.match(result.worstOrdering, /coordinate-cell.*position-world/);
});

test('all output samples must have eight finite floats, zero coordinate pads and an exact four-record poison tail', () => {
  const cases = [sample()];
  for (let lane = 0; lane < 8; lane++) for (const bits of [0x7fc0a111, 0x7f800000, 0xff800000]) {
    const data = output(cases); data.writeUInt32LE(bits, lane * 4);
    assert.throws(() => analyze(cases, data, frame()), /finite eight-lane/);
  }
  for (const lane of [6, 7]) {
    const data = output(cases); data.writeFloatLE(1, lane * 4);
    assert.throws(() => analyze(cases, data, frame()), /padding/);
  }
  for (let word = 0; word < 32; word++) {
    const data = output(cases); data.writeUInt32LE(0, 32 + word * 4);
    assert.throws(() => analyze(cases, data, frame()), /tail poison/);
  }
  const signedZero = output(cases); signedZero.writeUInt32LE(0x80000000, 24);
  assert.equal(analyze(cases, signedZero, frame()).coordinateEscapes, 0);
});

test('counts, raw output types and exact extents reject early', () => {
  const cases = [sample()], data = output(cases);
  for (const bad of [null, {}, [], Array(65537)]) assert.throws(() => analyze(bad, data, frame()), /cases/);
  for (const bad of [null, new Uint8Array(data), data.subarray(0, data.length - 4), Buffer.concat([data, Buffer.alloc(4)])]) {
    assert.throws(() => analyze(cases, bad, frame()), /extent/);
  }
  const shared = Buffer.from(new SharedArrayBuffer(data.length)); data.copy(shared);
  assert.throws(() => analyze(cases, shared, frame()), /extent/);
});

test('case metadata, bounds, non-F32 values and unsupported position domains reject', () => {
  for (const edit of [s => { s.queryIndex = -1; }, s => { s.queryIndex = .5; }, s => { s.kind = 'unknown'; },
    s => { s.origin = [1, 2]; }, s => { s.origin = Array(3); }, s => { s.direction = [0, 0, 0]; },
    s => { s.origin[0] = .1; }, s => { s.direction[0] = Infinity; }, s => { s.parameter = NaN; },
    s => { s.parameter = .1; }, s => { s.parameter = -1; }, s => { s.parameter = 2 ** 30; },
    s => { s.interval = [2, 1]; }, s => { s.interval = [1, 2]; }, s => { s.fieldBound = [NaN, 1]; },
    s => { s.fieldBound = Array(2); }, s => { s.numericallyClear = 1; }, s => { s.fraction = .2; },
    s => { s.leafIndex = -1; }]) {
    const s = sample(); edit(s); assert.throws(() => analyze([s], output([sample()]), frame()));
  }
  assert.throws(() => analyze([null], output([sample()]), frame()), /metadata/);
  assert.throws(() => analyze(Array(1), output([sample()]), frame()), /metadata/);
});

test('owned/frozen F32 frames and caller buffers/cases are copied without mutation', () => {
  const cases = [sample()], data = output(cases), f = frame();
  const beforeCases = structuredClone(cases), beforeData = Buffer.from(data), beforeFrame = f.slice();
  const result = analyze(cases, data, f);
  assert.deepEqual(cases, beforeCases); assert.deepEqual(data, beforeData); assert.deepEqual(f, beforeFrame);
  assert.equal(analyze(cases, data, Object.freeze(Array.from(f))).supported, 1);
  for (const bad of [null, {}, Array.from(f), new Float32Array(31), new Float32Array(new SharedArrayBuffer(128)),
    Object.freeze(Array(32)), Object.freeze(Array.from(f, (_, i) => i === 0 ? .1 : f[i]))]) {
    assert.throws(() => analyze(cases, data, bad), /frame/);
  }
  const nonfinite = f.slice(); nonfinite[0] = NaN; assert.throws(() => analyze(cases, data, nonfinite), /frame/);
  assert.deepEqual(result.worst, []);
});
