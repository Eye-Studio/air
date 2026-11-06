import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { analyzeGeographicReadback as analyze } from '../tools/relief-geographic-observer-cases.mjs';

const R = 6371000, r = Math.fround;
const parent = decodeGlobalRelief(encodeGlobalRelief(36, 18, new Float32Array(36 * 18).fill(10)));
function point(lon) {
  const heights = new Float32Array(17 * 17).fill(20);
  const field = createPointHeightField(new Uint8Array(heights.buffer), { width: 17, height: 17, grid: 'PixelIsPoint',
    dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin: [lon, .08], step: [.01, -.01] }, { blendCells: 4 });
  return createPointRelief(parent, field, { radius: R });
}
const actor = point(-.08), packet = actor.gpuPacket(R, { bodyCenter: [0, 0, -R], renderOrigin: [0, 0, 0] });
const snapshot = prepareCapturedHeightHierarchies(packet);
const frame = { radius: R, cameraHeight: 100, cameraPosition: [0, 0, 0], bodyCenter: [0, 0, -R] };
function sample(origin = [100, 200, 0]) {
  return { queryIndex: 3, leafIndex: 0, fraction: 0, kind: 'leaf', origin: [...origin], direction: [1, 0, 0],
    parameter: 0, interval: [0, 0], fieldBound: [-1, 1], numericallyClear: false };
}
function normalize(v) {
  const square = v.map(x => r(x * x)), length = r(Math.sqrt(r(r(square[0] + square[1]) + square[2])));
  return v.map(x => r(x / length));
}
function output(cases, radials = cases.map(() => 100)) {
  const bytes = Buffer.alloc((cases.length + 4) * 80), up = normalize(frame.cameraPosition.map((x, i) => r(x - frame.bodyCenter[i])));
  cases.forEach((s, index) => {
    const position = s.origin.map((x, lane) => r(x + r(s.direction[lane] * s.parameter)));
    const direction = normalize(position.map((x, lane) => r(r(up[lane] * r(R + frame.cameraHeight)) + r(x - frame.cameraPosition[lane]))));
    const lat = r(r(Math.asin(direction[1])) * r(180 / Math.PI));
    const lon = r(r(Math.atan2(direction[0], direction[2])) * r(180 / Math.PI));
    // Constant actual parent10, point20, observed weight1/4 => composed height12.5.
    [position[0], position[1], position[2], r(radials[index] - 12.5), 2, 2, 0, 0, 20, .25, 0, 0,
      ...direction, lat, lon, 10, radials[index], 0].forEach((x, lane) => bytes.writeFloatLE(x, index * 80 + lane * 4));
  });
  for (let at = cases.length * 80; at < bytes.length; at += 4) bytes.writeUInt32LE(0x7fc0a111, at);
  return bytes;
}

test('small real owned v3 snapshot and20-lane observations pass mapping, parent and scalar composition', () => {
  assert.equal(snapshot.version, 3); assert.equal(snapshot.sources.fine, undefined);
  assert.equal(snapshot.sources.coarse.hierarchy.sample(10, 8), 10);
  const cases = [sample(), sample([200, 300, 0])], result = analyze(cases, output(cases, [100, 200]), snapshot, frame);
  assert.equal(result.samples, 2); assert.equal(result.supported, 2); assert.equal(result.unresolved, 0);
  for (const key of ['positionEscapes', 'directionEscapes', 'latitudeEscapes', 'longitudeEscapes', 'parentEscapes', 'compositionEscapes']) assert.equal(result[key], 0);
  assert.equal(result.compositionSupported, 2); assert.equal(result.compositionUnresolved, 0);
  assert.equal(result.minimumObservedRadial, 100); assert.equal(result.maximumObservedRadial, 200);
  assert.deepEqual(result.worst, []);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'mappingCertificate', 'fieldCertificate', 'performanceAccepted']) assert.equal(result[key], false);
  assert.match(result.interpretation, /no radial envelope/);
});

test('direction, angle, parent and position mutations report the appropriate scalar-lane escapes', () => {
  const cases = [sample()];
  const directions = output(cases); for (const lane of [12, 13, 14]) directions.writeFloatLE(10, lane * 4);
  assert.equal(analyze(cases, directions, snapshot, frame).directionEscapes, 3);
  for (const [lane, key] of [[15, 'latitudeEscapes'], [16, 'longitudeEscapes'], [17, 'parentEscapes'], [0, 'positionEscapes']]) {
    const bytes = output(cases); bytes.writeFloatLE(10000, lane * 4);
    const result = analyze(cases, bytes, snapshot, frame); assert.equal(result[key], 1); assert.equal(result.worst.length, 1);
  }
});

test('observed scalar composition catches field/radial drift independently and does not certify radial altitude', () => {
  const cases = [sample()];
  for (const lane of [3, 18]) {
    const bytes = output(cases); bytes.writeFloatLE(1000, lane * 4);
    const result = analyze(cases, bytes, snapshot, frame);
    assert.equal(result.compositionEscapes, 1); assert.equal(result.parentEscapes, 0);
  }
  const coherent = output(cases, [1234]);
  const result = analyze(cases, coherent, snapshot, frame);
  assert.equal(result.compositionEscapes, 0); assert.equal(result.minimumObservedRadial, 1234);
  assert.equal(Object.hasOwn(result, 'radialEscapes'), false);
  const unsupported = output(cases); unsupported.writeFloatLE(3, 9 * 4);
  const unknown = analyze(cases, unsupported, snapshot, frame);
  assert.equal(unknown.compositionUnresolved, 1); assert.equal(unknown.compositionSupported, 0);
  assert.equal(unknown.unresolved, 1); assert.equal(unknown.supported, 0);
});

test('unresolved geography/parent retains independently checkable composition without false containment', () => {
  const axis = [sample([0, 200, 0])], a = analyze(axis, output(axis), snapshot, frame);
  assert.equal(a.geographySupported, 0); assert.equal(a.supported, 0); assert.equal(a.unresolved, 1);
  assert.equal(a.compositionSupported, 1); assert.equal(a.compositionEscapes, 0); assert.ok(a.worst[0].reason);
  const polar = [sample([100, 600000000, 0])], b = analyze(polar, output(polar), snapshot, frame);
  assert.equal(b.geographySupported, 1); assert.equal(b.parentSupported, 0);
  assert.equal(b.supported, 0); assert.equal(b.unresolved, 1); assert.match(b.worst[0].reason, /polar/);
});

test('diagnostics stay bounded to eight while every observed escape is counted', () => {
  const cases = Array.from({ length: 12 }, () => sample()), bytes = output(cases);
  for (let i = 0; i < cases.length; i++) bytes.writeFloatLE(10000, i * 80 + 12);
  const result = analyze(cases, bytes, snapshot, frame);
  assert.equal(result.compositionEscapes, 12); assert.equal(result.worst.length, 8);
  assert.deepEqual(result.worst.map(row => row.index), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('all20 sample lanes must be finite, five pads zero and every tail word exact poison', () => {
  const cases = [sample()];
  for (let lane = 0; lane < 20; lane++) for (const bits of [0x7fc0a111, 0x7f800000, 0xff800000]) {
    const bytes = output(cases); bytes.writeUInt32LE(bits, lane * 4);
    assert.throws(() => analyze(cases, bytes, snapshot, frame), /twenty finite/);
  }
  for (const lane of [6, 7, 10, 11, 19]) {
    const bytes = output(cases); bytes.writeFloatLE(1, lane * 4);
    assert.throws(() => analyze(cases, bytes, snapshot, frame), /padding/);
  }
  for (let word = 0; word < 80; word++) {
    const bytes = output(cases); bytes.writeUInt32LE(0, 80 + word * 4);
    assert.throws(() => analyze(cases, bytes, snapshot, frame), /tail poison/);
  }
});

test('only real owned v3 snapshots are admitted; v4 camera/mask data is rejected', () => {
  const cases = [sample()], bytes = output(cases);
  assert.throws(() => analyze(cases, bytes, { ...snapshot }, frame), /Owned/);
  const v4 = composePointReliefCamera(actor, point(.08), { radius: R }).gpuPacket(R,
    { bodyCenter: [0, 0, -R], renderOrigin: [0, 0, 0] });
  const ownedV4 = prepareCapturedHeightHierarchies(v4);
  assert.equal(ownedV4.version, 4); assert.throws(() => analyze(cases, bytes, ownedV4, frame), /version3/);
});

test('malformed cases/extents/frame reject and valid inputs are not mutated or aliased', () => {
  const cases = [sample()], bytes = output(cases), before = structuredClone(cases), saved = Buffer.from(bytes), savedFrame = structuredClone(frame);
  analyze(cases, bytes, snapshot, frame); assert.deepEqual(cases, before); assert.deepEqual(bytes, saved); assert.deepEqual(frame, savedFrame);
  for (const bad of [null, [], Array(65537)]) assert.throws(() => analyze(bad, bytes, snapshot, frame), /cases/);
  for (const bad of [null, new Uint8Array(bytes), bytes.subarray(0, bytes.length - 4), Buffer.concat([bytes, Buffer.alloc(4)])]) assert.throws(() => analyze(cases, bad, snapshot, frame), /80B/);
  const shared = Buffer.from(new SharedArrayBuffer(bytes.length)); bytes.copy(shared);
  assert.throws(() => analyze(cases, shared, snapshot, frame), /80B/);
  for (const edit of [s => { s.kind = 'foreign'; }, s => { s.queryIndex = -1; }, s => { s.parameter = .1; },
    s => { s.origin = Array(3); }, s => { s.direction = [0, 0, 0]; }, s => { s.interval = [1, 2]; },
    s => { s.fieldBound = [NaN, 1]; }, s => { s.fraction = .2; }, s => { s.numericallyClear = 1; }]) {
    const copy = sample(); edit(copy); assert.throws(() => analyze([copy], bytes, snapshot, frame));
  }
  for (const bad of [null, {}, { ...frame, radius: 0 }, { ...frame, cameraPosition: [.1, 0, 0] }]) assert.throws(() => analyze(cases, bytes, snapshot, bad), /frame/);
});
