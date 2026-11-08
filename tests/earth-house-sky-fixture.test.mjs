import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildEarthHouseSkyFixture, observeHouseLayoutSource, cosineHemisphereDirections,
  rayBoxDistance, raySphereDistance, geometricSkyVisibility, cpuGeometricSkyReference,
} from '../tools/earth-house-sky-fixture.mjs';
import { buildEarthScenePacket } from '../native/tools/export-earth-scene.mjs';

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const near = (a, b, eps = 2e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const fixture = await buildEarthHouseSkyFixture();

test('actual untouched Earth exporter geometry, frame and DEM packet match exactly', async () => {
  const expected = await buildEarthScenePacket();
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.geometry)), JSON.parse(JSON.stringify(expected.geometry)));
  assert.deepEqual(fixture.render_origin, expected.render_origin);
  assert.deepEqual(fixture.terrain, expected.terrain);
  assert.equal(fixture.geometry.boxes.length, 13);
  assert.equal(fixture.geometry.spheres.length, 31);
  assert.equal(fixture.provenance.playerCollisionSphereExcluded, true);
  assert.equal(fixture.provenance.playerIndex, 0);
  assert.equal(fixture.player_index, -1, 'serialized player is absent, do not disable a real prop');
});

test('layout observation fails closed on authored wall or opening drift', () => {
  const source = readFileSync(new URL('../engine/scene.js', import.meta.url), 'utf8');
  assert.ok(observeHouseLayoutSource(source).includes('window.__houseLayout'));
  for (const [old, changed] of [['const doorW = 2.0', 'const doorW = 2.1'],
    ["add('house.roof'", "add('renamed.roof'"]]) {
    assert.throws(() => observeHouseLayoutSource(source.replace(old, changed)), /requires review/);
  }
});

test('floor receivers use producer coordinates and f64 rebasing before narrowing', () => {
  const l = fixture.layout;
  assert.equal(l.frontN, l.centerN + l.depth / 2);
  assert.equal(l.backN, l.centerN - l.depth / 2);
  for (const s of fixture.samples) {
    assert.equal(s.floorBias, 0.005);
    assert.equal(s.authoredPosition[0], l.centerE);
    assert.equal(s.authoredPosition[1], s.floorBias);
    assert.deepEqual(s.normal, fixture.up);
    s.position.forEach((v, i) => near(v + fixture.renderOrigin[i], s.worldPosition[i]));
    s.position.forEach(v => assert.ok(Math.abs(v) < 20));
    assert.ok(!fixture.geometry.boxes.some(b => rayBoxDistance(s.position, s.normal.map(v => -v), b) < 0.004));
  }
  assert.ok(fixture.samples[0].authoredPosition[2] < l.frontN - l.wall / 2);
  assert.ok(fixture.samples[1].authoredPosition[2] < l.centerN);
  assert.ok(fixture.samples[2].authoredPosition[2] > l.frontN + l.wall / 2);
  let prematureLoss = 0;
  for (const s of fixture.samples) for (let i = 0; i < 3; i++) {
    const wrong = Math.fround(s.worldPosition[i]) - Math.fround(fixture.renderOrigin[i]);
    prematureLoss = Math.max(prematureLoss, Math.abs(wrong - s.position[i]));
    near(fixture.bodyCenter[i] + fixture.renderOrigin[i], fixture.worldCenter[i]);
  }
  assert.ok(prematureLoss > 0.01, 'negative control must detect premature world f32');
});

test('deterministic cosine directions have proper basis, PDF and unit estimator weights', () => {
  const ds = fixture.directions;
  assert.deepEqual(ds, cosineHemisphereDirections(fixture.up, fixture.east, fixture.north, ds.length));
  let cosine = 0, east = 0, north = 0, weight = 0;
  for (const d of ds) {
    near(dot(d.direction, d.direction), 1);
    const c = dot(d.direction, fixture.up);
    assert.ok(c > 0);
    near(d.pdf, c / Math.PI);
    cosine += c / ds.length;
    east += dot(d.direction, fixture.east) / ds.length;
    north += dot(d.direction, fixture.north) / ds.length;
    weight += d.weight;
  }
  near(weight, 1);
  near(cosine, 2 / 3, 1e-5);
  near(east, 0, 5e-4); near(north, 0, 5e-4);
  assert.throws(() => cosineHemisphereDirections(fixture.up, fixture.east, fixture.north, 0));
});

test('CPU slabs and quadratics cover parallel miss, inside exit and finite interval controls', () => {
  const box = { center: [0, 0, 0], half: [1, 2, 3],
    axis_x: [0, 1, 0], axis_y: [-1, 0, 0], axis_z: [0, 0, 1] };
  near(rayBoxDistance([-4, 0, 0], [1, 0, 0], box), 2);
  near(rayBoxDistance([0, 0, 0], [1, 0, 0], box), 2);
  assert.equal(rayBoxDistance([-4, 2, 0], [1, 0, 0], box), Infinity);
  const sphere = { center: [0, 0, 0], radius: 1 };
  near(raySphereDistance([-3, 0, 0], [1, 0, 0], sphere), 2);
  near(raySphereDistance([0, 0, 0], [1, 0, 0], sphere), 1);
  assert.equal(raySphereDistance([-3, 2, 0], [1, 0, 0], sphere), Infinity);
  for (const geometry of [{ boxes: [box], spheres: [] }, { boxes: [], spheres: [sphere] }]) {
    assert.equal(geometricSkyVisibility(geometry, [-4, 0, 0], [1, 0, 0]), false);
    assert.equal(geometricSkyVisibility(geometry, [-4, 0, 0], [1, 0, 0], { tMax: 1 }), true);
  }
});

test('actual geometry gives nonzero doorway sky, lower deep visibility, and open-scene control', () => {
  const ref = cpuGeometricSkyReference(fixture);
  assert.ok(ref[0].cosineVisibility > 0.2 && ref[0].cosineVisibility < 0.35);
  assert.ok(ref[1].cosineVisibility > 0 && ref[1].cosineVisibility < ref[0].cosineVisibility / 4);
  assert.ok(ref[2].cosineVisibility > ref[0].cosineVisibility);
  for (const r of ref) near(r.unitSkyIrradiance, Math.PI * r.cosineVisibility);
  const empty = cpuGeometricSkyReference({ ...fixture, geometry: { boxes: [], spheres: [] } });
  for (const r of empty) assert.equal(r.cosineVisibility, 1);
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(fixture))), JSON.stringify(fixture));
  const checkFinite = value => {
    if (typeof value === 'number') assert.ok(Number.isFinite(value));
    else if (value && typeof value === 'object') Object.values(value).forEach(checkFinite);
  };
  checkFinite(fixture);
});

test('fixture repeatability, invalid seed/count and missing real DEM fail without fallback', async () => {
  const again = await buildEarthHouseSkyFixture({ directionCount: 16 });
  assert.deepEqual(again.geometry, fixture.geometry);
  assert.deepEqual(again.samples, fixture.samples);
  await assert.rejects(buildEarthHouseSkyFixture({ sceneSeed: -1 }), /sceneSeed/);
  await assert.rejects(buildEarthHouseSkyFixture({ directionCount: 0 }), /direction count/);
  await assert.rejects(buildEarthHouseSkyFixture({ assetRoot: fileURLToPath(new URL('.', import.meta.url)) }), /404|Not Found|failed/i);
});
