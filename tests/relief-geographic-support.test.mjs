import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { boundReliefGeographyF32 as geography } from '../tools/relief-geography-envelope.mjs';
import { boundReliefParentSampleF32 as parent } from '../tools/relief-parent-sample-envelope.mjs';

const evidence = new URL('../docs/evidence/', import.meta.url);
const load = (name, max) => gunzipSync(readFileSync(new URL(name, evidence)), { maxOutputLength: max });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz', 1024);
const positionRaw = load('relief-position-envelope-20261107/report.json.gz', 3 * 1024 * 1024);
assert.equal(sha(bytes), '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
assert.equal(sha(uniform), '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53');
assert.equal(sha(positionRaw), '22e972d95deae29029c09dc852622bee9c9e48d8159cf8d3ed227d7b2d4c20fa');
const field = Float32Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
const snapshot = prepareCapturedHeightHierarchies(field), positions = JSON.parse(positionRaw);
const vec = index => [0, 1, 2, 3].map(lane => uniform.readFloatLE(index * 16 + lane * 4));
const body = vec(14), cam = vec(1), character = vec(22);
const frame = { cameraPosition: cam.slice(0, 3), bodyCenter: body.slice(0, 3), radius: character[1], cameraHeight: body[3] };
const r = Math.fround, scalar = x => [r(x), r(x)];
const box = p => ({ minimum: [...p], maximum: [...p] });
const geo = (lat, lon) => ({ latitude: Array.isArray(lat) ? lat : scalar(lat), longitude: Array.isArray(lon) ? lon : scalar(lon) });
const contains = (range, value) => assert.ok(range && range[0] <= value && value <= range[1], `${value} outside ${range}`);
function scope(result) {
  for (const key of ['arbitraryReassociationSupported', 'mappingCertificate', 'portableWgslCertificate', 'fieldCertificate', 'canRejectRay', 'performanceAccepted']) assert.equal(result[key], false);
  assert.ok(Object.isFrozen(result));
}
function nearestNormalize(v) {
  const squares = v.map(x => r(x * x)), length = r(Math.sqrt(r(r(squares[0] + squares[1]) + squares[2])));
  return v.map(x => r(x / length));
}
// Selected nearest-operation regression only, not the proof oracle for the bounds.
function nearestGeography(f, p) {
  const up = nearestNormalize(f.cameraPosition.map((v, i) => r(v - f.bodyCenter[i])));
  const direction = nearestNormalize(p.map((v, i) => r(r(up[i] * r(f.radius + f.cameraHeight)) + r(v - f.cameraPosition[i]))));
  const degrees = r(180 / Math.PI);
  return { direction, latitude: r(r(Math.asin(Math.max(-1, Math.min(1, direction[1])))) * degrees),
    longitude: r(r(Math.atan2(direction[0], direction[2])) * degrees) };
}
const mix = (a, b, t) => r(r(a * r(1 - t)) + r(b * t));
function bilinear(source, x, y, nearest) {
  if (!nearest) return source.hierarchy.sample(x, y);
  const ax = Math.floor(x), ay = Math.floor(y), by = Math.min(ay + 1, source.height - 1);
  const bx = source.hierarchy.stats.periodicX ? ax + 1 : Math.min(ax + 1, source.width - 1);
  const read = (cx, cy) => source.hierarchy.sample(cx, cy), fx = r(x - ax), fy = r(y - ay);
  return mix(mix(read(ax, ay), read(bx, ay), fx), mix(read(ax, by), read(bx, by), fx), fy);
}
function parentReference(lat, lon, nearest) {
  const q = nearest ? r : x => x;
  const wrap = x => { let a = q(x - q(360 * Math.floor(q(x / 360)))); if (a < 0) a = q(a + 360); return a; };
  const coarse = snapshot.sources.coarse;
  const x = q(q(q(wrap(q(lon + 180)) / 360) * coarse.width) - .5);
  const y = q(q(q(q(90 - lat) / 180) * coarse.height) - .5);
  const base = bilinear(coarse, x, y, nearest), fine = snapshot.sources.fine;
  const east = wrap(q(q(lon + 180) - q(((fine.west + 180) / 5) * 5)));
  const south = q(q(90 - q(((90 - fine.north) / 5) * 5)) - lat);
  if (east <= 0 || east >= 10 || south <= 0 || south >= 10) return base;
  const smooth = v => { const t = Math.max(0, Math.min(1, q(v / .5))); return q(q(t * t) * q(3 - q(2 * t))); };
  const weight = q(smooth(Math.min(east, q(10 - east))) * smooth(Math.min(south, q(10 - south))));
  const detail = bilinear(fine, q(q(east * 60) + .5), q(q(south * 60) + .5), nearest);
  return nearest ? mix(base, detail, weight) : base * (1 - weight) + detail * weight;
}

test('pinned complete field/uniform/positions reconstruct a real owned parent1 snapshot and body frame', () => {
  assert.equal(bytes.length, 20635844); assert.equal(uniform.length, 496);
  assert.equal(snapshot.logicalSha256, '70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d');
  assert.equal(snapshot.shape.kind, 'point-pair-v3-v4/parent-v1');
  assert.deepEqual(frame, { cameraPosition: [0, 0, 0], bodyCenter: [0, -2489465, -5864888.5], radius: 6371000, cameraHeight: 370 });
  assert.equal(snapshot.sources.fine.west, -5); assert.equal(snapshot.sources.fine.north, 30);
});

test('independent positive-Z body-pose hand case gives longitude45 and latitude atan(1/sqrt(2))', () => {
  const pose = { cameraPosition: [0, 0, 0], bodyCenter: [0, 0, -1], radius: 1, cameraHeight: 0 };
  const result = geography(pose, box([1, 1, 0]));
  assert.equal(result.operationTreeSupported, true); scope(result);
  contains(result.longitude, 45);
  // Independent enclosing decimal endpoints of atan(1/sqrt(2)) in degrees.
  contains(result.latitude, 35.26438968275465); contains(result.latitude, 35.26438968275466);
  assert.ok(result.latitude[0] > 0 && result.longitude[0] > 0);
});

test('captured point boxes include selected F32 body/normalize/asin/atan2/degrees regressions', () => {
  for (const index of [0, 100, 1000]) {
    const input = positions.boxes[index], bounds = { minimum: [...input.minimum], maximum: [...input.maximum] };
    const before = structuredClone(bounds), result = geography(frame, bounds), ref = nearestGeography(frame, input.observed);
    assert.equal(result.operationTreeSupported, true, result.reason); scope(result);
    contains(result.latitude, ref.latitude); contains(result.longitude, ref.longitude);
    ref.direction.forEach((v, lane) => contains(result.direction[lane], v));
    assert.deepEqual(bounds, before); assert.ok(Object.isFrozen(result.direction[0]));
  }
});

test('geography axes/poles/nonpositive-Z and invalid frame/box inputs fail closed without caller mutation', () => {
  const pose = { cameraPosition: [0, 0, 0], bodyCenter: [0, 0, -1], radius: 1, cameraHeight: 0 };
  for (const p of [[0, 1, 0], [1, 0, 0], [0, 1, -1], [1, 1, -2], [0, 0, -1]]) {
    const result = geography(pose, box(p)); assert.equal(result.operationTreeSupported, false); scope(result);
    assert.equal(result.latitude, null); assert.equal(result.longitude, null); assert.ok(result.reason);
  }
  for (const invalid of [null, {}, { ...pose, radius: -1 }, { ...pose, cameraPosition: [.1, 0, 0] }]) assert.throws(() => geography(invalid, box([1, 1, 0])));
  for (const invalid of [null, box([NaN, 1, 0]), box([.1, 1, 0]), { minimum: [2, 1, 0], maximum: [1, 1, 0] }]) assert.throws(() => geography(pose, invalid));
});

test('parent source support contains direct lat23/lon.03, boxes, and bounded longitude-wrap references', () => {
  for (const longitude of [.03, .03 + 360, .03 - 360, 30]) {
    const input = geo(23, longitude), before = structuredClone(input), result = parent(snapshot, input);
    assert.equal(result.operationTreeSupported, true, result.reason); scope(result);
    for (const nearest of [false, true]) contains(result.height, parentReference(input.latitude[0], input.longitude[0], nearest));
    assert.deepEqual(input, before);
  }
  const input = geo([r(22.99), r(23.01)], [r(.02), r(.04)]), result = parent(snapshot, input);
  assert.equal(result.operationTreeSupported, true, result.reason); scope(result);
  for (const lat of input.latitude) for (const lon of input.longitude) for (const nearest of [false, true]) contains(result.height, parentReference(lat, lon, nearest));
});

test('fine transition belts, explicit absence and work-budget global fallback retain composed source bounds', () => {
  for (const [lat, lon] of [[23, -4.875], [29.875, .03], [23, 4.875], [20.125, .03], [23, -5.25]]) {
    const input = geo(lat, lon), result = parent(snapshot, input);
    assert.equal(result.operationTreeSupported, true, result.reason); scope(result);
    for (const nearest of [false, true]) contains(result.height, parentReference(input.latitude[0], input.longitude[0], nearest));
    if (lon === -5.25) assert.deepEqual(result.fine.weight, [0, 0]);
    else { assert.ok(result.fine.weight[0] < .2); assert.ok(result.fine.weight[1] > .1); }
  }
  const result = parent(snapshot, geo(23, .03), { maxWork: 1 });
  assert.equal(result.operationTreeSupported, true, result.reason); scope(result);
  assert.equal(result.coarse.range.scope, 'global-budget-fallback'); assert.equal(result.fine.range.scope, 'global-budget-fallback');
  contains(result.height, parentReference(23, r(.03), true));
});

test('parent polar/uncertain floor and malformed or unowned inputs are unresolved or rejected explicitly', () => {
  for (const latitude of [90, -90]) {
    const result = parent(snapshot, geo(latitude, .03)); assert.equal(result.operationTreeSupported, false); scope(result);
    assert.equal(result.height, null); assert.match(result.reason, /polar/);
  }
  const floor = parent(snapshot, geo(23, [-180, -179]));
  assert.equal(floor.operationTreeSupported, false); assert.match(floor.reason, /negative-subnormal coarse floor/); scope(floor);
  assert.throws(() => parent({ ...snapshot }, geo(23, .03)), /Owned/);
  for (const input of [null, {}, geo([NaN, 23], .03), geo([24, 23], .03), { latitude: [23, 23], longitude: [.03, .03] }]) assert.throws(() => parent(snapshot, input));
  for (const maxWork of [0, -1, 1.5, 1000001]) assert.throws(() => parent(snapshot, geo(23, .03), { maxWork }));
});
