import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { createReliefViewRayQuery } from '../engine/terrain/relief-view-query.mjs';

const R = 6371000, RAD = Math.PI / 180;
function fixture({ slope = 0, north = .04 } = {}) {
  const parent = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
  const bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 81; i++) view.setFloat32(i * 4, 3000 + slope * (i % 9 + Math.floor(i / 9) * .3), true);
  const field = createPointHeightField(bytes, { width: 9, height: 9,
    origin: [179.96, north], step: [.01, -.01], grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
  return createPointRelief(parent, field, { radius: R });
}
function checkBall(field, lat, lon, expected) {
  const r = R + 5000, bound = field.traceStepBound(lat, lon, r);
  assert.ok(bound && bound.maxStep > 1 && bound.bound >= 1);
  assert.ok(bound.bound <= field.gpuPacket(R)[6]);
  const origin = [r * Math.cos(lat * RAD) * Math.sin(lon * RAD), r * Math.sin(lat * RAD),
    r * Math.cos(lat * RAD) * Math.cos(lon * RAD)];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    const length = Math.hypot(x, y, z);
    if (!length) continue;
    const point = origin.map((value, i) => value + [x, y, z][i] / length * bound.maxStep * .999);
    const latitude = Math.asin(point[1] / Math.hypot(...point)) / RAD;
    const longitude = Math.atan2(point[0], point[2]) / RAD;
    assert.equal(field.sampleHeight(latitude, longitude), typeof expected === 'function' ? expected(latitude, longitude) : expected,
      'certified ball must not cross the point/parent blend');
  }
}

test('step balls retain the exact point interior and parent outside support across the date seam', () => {
  const field = fixture();
  checkBall(field, 0, 180, 3000);
  checkBall(field, 0, -180, 3000);
  checkBall(field, 0, -179.8, 100);
  checkBall(field, .2, 180, 100);
  checkBall(field, .2, -179.8, 100);
});

test('blend bands and exact boundaries retain the full conservative bound', () => {
  const field = fixture();
  for (const [lat, lon] of [[0, 179.96], [0, 179.965], [.035, 180], [.04, 180]]) {
    assert.equal(field.traceStepBound(lat, lon, R + 5000), null);
  }
});

test('nonconstant point and near-polar balls preserve their certified domains', () => {
  const sloped = fixture({ slope: 20 });
  checkBall(sloped, 0, 180, (lat, lon) => sloped.pointField.sample(lat, lon).height);
  const polar = fixture({ north: 84.04 });
  checkBall(polar, 84, 180, 3000);
  checkBall(polar, 90, 0, 100);
});

test('submeter interior caps use the full bound without asymptotic edge steps', () => {
  const field = fixture(), packet = field.gpuPacket(R);
  const lon = 179.980000001 * RAD, r = R + 5000;
  let calls = 0;
  const checked = { ...field, traceStepBound(...args) {
    calls++;
    const bound = field.traceStepBound(...args);
    assert.ok(bound.maxStep > 0 && bound.maxStep < 1);
    return bound;
  } };
  const plain = createReliefViewRayQuery({ radius: R, relief: { ...field, traceStepBound: undefined }, packet });
  const accelerated = createReliefViewRayQuery({ radius: R, relief: checked, packet });
  const origin = { x: r * Math.sin(lon), y: 0, z: r * Math.cos(lon) };
  const direction = { x: -Math.sin(lon), y: 0, z: -Math.cos(lon) };
  assert.equal(accelerated(origin, direction), plain(origin, direction));
  assert.ok(calls > 0);
  assert.equal(accelerated.stats().samples, plain.stats().samples);
});

test('accelerated rays agree with full-bound first roots through point blend bands', () => {
  const field = fixture(), packet = field.gpuPacket(R);
  const plain = createReliefViewRayQuery({ radius: R, relief: { ...field, traceStepBound: undefined }, packet });
  const accelerated = createReliefViewRayQuery({ radius: R, relief: field, packet });
  for (const lon of [179.93, 179.95, 179.99, -179.95]) for (const tangent of [-.2, 0, .2]) {
    const a = lon * RAD, r = R + 5000;
    const origin = { x: r * Math.sin(a), y: 0, z: r * Math.cos(a) };
    const direction = { x: -Math.sin(a) + tangent * Math.cos(a), y: 0,
      z: -Math.cos(a) - tangent * Math.sin(a) };
    const length = Math.hypot(direction.x, direction.z);
    direction.x /= length; direction.z /= length;
    const expected = plain(origin, direction), actual = accelerated(origin, direction);
    assert.ok(Number.isFinite(expected) && Number.isFinite(actual));
    assert.ok(Math.abs(expected - actual) < .2, `${lon}/${tangent}: ${expected} vs ${actual}`);
  }
});
