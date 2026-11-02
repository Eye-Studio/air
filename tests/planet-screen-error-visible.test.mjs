import test from 'node:test';
import assert from 'node:assert/strict';
import { boundPlanetMeshCellScreenError as bound, createPlanetScreenErrorPlan as plan, snapshotPlanetScreenViews } from '../engine/terrain/planet-screen-error.mjs';
import { cubePoint } from '../engine/geometry/cube-sphere.mjs';

const R = 6371000, eye = [0, 0, R + 200000];
const view = { position: { x: eye[0], y: eye[1], z: eye[2] }, forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 };
const base = { cell: { face: 'nz', level: 4, x: 8, y: 8 }, radius: R, minimumHeight: -10, maximumHeight: 100,
  views: [view], innerOpaqueRadius: R - 100 };

test('occluded cells independently have an opaque sphere intersection before every sampled surface point', () => {
  const result = bound(base);
  assert.equal(result.perView[0].occludedByBody, true); assert.equal(result.pixels, 0);
  for (let y = 0; y <= 12; y++) for (let x = 0; x <= 12; x++) for (const h of [-10, 100]) {
    const q = cubePoint('nz', 2 * (8 + x / 12) / 16 - 1, 2 * (8 + y / 12) / 16 - 1);
    const length = Math.hypot(...q), p = q.map(n => n / length * (R + h));
    const delta = p.map((n, k) => n - eye[k]), distance = Math.hypot(...delta), d = delta.map(n => n / distance);
    const b = eye.reduce((s, n, k) => s + n * d[k], 0), c = eye.reduce((s, n) => s + n * n, 0) - base.innerOpaqueRadius ** 2;
    const discriminant = b * b - c;
    assert.ok(discriminant > 0);
    const entry = -b - Math.sqrt(discriminant);
    assert.ok(entry > 0 && entry < distance);
  }
});

test('front/horizon/inside-body views are not discarded and joint views retain visible demand', () => {
  assert.notEqual(bound({ ...base, cell: { face: 'pz', level: 4, x: 8, y: 8 } }).perView[0].occludedByBody, true);
  assert.notEqual(bound({ ...base, cell: { face: 'pz', level: 1, x: 1, y: 1 } }).perView[0].occludedByBody, true);
  assert.notEqual(bound({ ...base, views: [{ ...view, position: { x: 0, y: 0, z: 0 } }] }).perView[0].occludedByBody, true);
  const other = { ...view, position: { x: 0, y: 0, z: -R - 200000 }, forward: { x: 0, y: 0, z: 1 } };
  const joint = bound({ ...base, views: [view, other] });
  assert.equal(joint.perView[0].occludedByBody, true); assert.ok(joint.pixels > 0);
});

test('micro-grid variation tightens only position error, not whole-cell packing reserve', () => {
  const whole = bound({ ...base, innerOpaqueRadius: null, minimumHeight: 0, maximumHeight: 1000 });
  const micro = bound({ ...base, innerOpaqueRadius: null, minimumHeight: 0, maximumHeight: 1000, sampleHeightVariationMeters: 1 });
  assert.equal(whole.positionErrorMeters - micro.positionErrorMeters, 999);
  assert.equal(whole.packingReserveMeters, micro.packingReserveMeters);
  for (const value of [-1, NaN, Infinity, 1001]) assert.throws(() => bound({ ...base, sampleHeightVariationMeters: value }), /variation/);
  for (const value of [0, Infinity, R]) assert.throws(() => bound({ ...base, innerOpaqueRadius: value }), /opaque radius/);
});

test('planner rejects forged generation/nonfinite micro bounds and accessor policies', () => {
  const source = { generation: 'v', radius: R, query: () => ({ generation: 'v', minimum: 0, maximum: 10 }),
    queryGridVariation: () => ({ generation: 'v', maximumVariation: Infinity }) };
  assert.throws(() => plan({ source, views: [view] }), /grid variation/);
  source.queryGridVariation = () => ({ generation: 'other', maximumVariation: 0 });
  assert.throws(() => plan({ source, views: [view] }), /generation/);
  for (const key of ['innerOpaqueRadius', 'queryGridVariation']) {
    const bad = { ...source }; Object.defineProperty(bad, key, { get() { throw Error('must not run getter'); } });
    assert.throws(() => plan({ source: bad, views: [view] }), /data/);
  }
});

test('shared view snapshots own frozen metadata and never invoke array-index getters', () => {
  const input = structuredClone([view]), owned = snapshotPlanetScreenViews(input);
  input[0].position.z = 1; input[0].forward.x = 1; input[0].width = 1;
  assert.equal(owned[0].position.z, eye[2]); assert.equal(owned[0].forward.x, 0); assert.equal(owned[0].width, 1280);
  assert.ok(Object.isFrozen(owned) && Object.isFrozen(owned[0]) && Object.isFrozen(owned[0].position) && Object.isFrozen(owned[0].forward));
  let reads = 0; const getters = [view];
  Object.defineProperty(getters, '0', { get() { reads++; throw Error('getter executed'); } });
  assert.throws(() => snapshotPlanetScreenViews(getters), /data property/); assert.equal(reads, 0);
  assert.throws(() => snapshotPlanetScreenViews(new Array(1)), /data property/);
});
