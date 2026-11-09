import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { buildSkyFieldDomainFixture, summarizeSkyFieldDomainErrors } from '../tools/helpers/sky-field-domain-fixture.mjs';
import { buildEarthHouseSkyFixture, cosineHemisphereDirections, geometricSkyVisibility } from '../tools/earth-house-sky-fixture.mjs';
import { loadEarthSpawnPatch } from '../native/tools/earth-terrain-assets.mjs';
import { describeSkyRadianceField } from '../engine/render/sky-radiance-field-state.mjs';

const fixture = await buildSkyFieldDomainFixture();
const actual = await buildEarthHouseSkyFixture({ directionCount: 256 });
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const near = (a, b, eps = 2e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('actual Earth factory/DEM geometry and receiver identities, no substitute room', () => {
  assert.deepEqual(fixture.geometry, actual.geometry);
  assert.deepEqual(fixture.terrain, actual.terrain);
  assert.equal(fixture.geometry.boxes.length, 13);
  assert.equal(fixture.geometry.spheres.length, 31);
  assert.equal(fixture.player_index, -1);
  assert.deepEqual(fixture.origins.slice(0, 3).map(o => o.name),
    ['doorway-near', 'interior-deep', 'doorway-outside']);
  for (const sample of actual.samples) {
    const origin = fixture.origins.find(o => o.name === sample.name);
    assert.deepEqual(origin.worldPosition, sample.worldPosition);
    assert.deepEqual(origin.authoredPosition, sample.authoredPosition);
    assert.equal(origin.kind, 'actual-receiver');
    origin.position.forEach((v, i) => near(v, sample.position[i]));
  }
  assert.deepEqual(fixture.anchor, actual.samples[0].worldPosition.map((v, i) => v + actual.up[i] * 8));
  assert.ok(fixture.provenance.limits.some(s => s.includes('NOT an accepted')));
  assert.ok(!Object.hasOwn(fixture, 'accepted'));
});

test('exact field anchor isolates angular interpolation from spatial displacement', () => {
  const anchors = fixture.origins.filter(o => o.kind === 'field-anchor');
  assert.equal(anchors.length, 1);
  const anchor = anchors[0];
  assert.equal(anchor.name, 'field-anchor');
  assert.deepEqual(anchor.worldPosition, fixture.anchor);
  assert.deepEqual(anchor.position, fixture.anchorPosition);
  assert.equal(anchor.anchorDistance, 0);
  assert.ok(anchor.terrainClearance >= 0);
  assert.equal(anchor.visibility.length, 256);
  fixture.directions.forEach(({ direction }, j) => assert.equal(anchor.visibility[j],
    Number(geometricSkyVisibility(actual.geometry, anchor.position, direction))));
  const grid = fixture.origins.find(o => o.name === 'grid:e0:n0:h8');
  near(dot(sub(anchor.worldPosition, grid.worldPosition), fixture.up), .005);
});

test('complete bounded fixed-height grid excludes underground using real DEM', async () => {
  const patch = await loadEarthSpawnPatch();
  const all = [...fixture.origins.filter(o => o.kind === 'grid'), ...fixture.excludedOrigins];
  assert.equal(all.length, 36);
  assert.equal(new Set(all.map(o => o.name)).size, 36);
  const expectedNames = [];
  for (const e of [-16, 0, 16]) for (const n of [-16, 0, 16]) for (const h of [.005, 2, 8, 16]) {
    expectedNames.push(`grid:e${e}:n${n}:h${h}`);
  }
  assert.deepEqual(all.map(o => o.name).sort(), expectedNames.sort());
  for (const origin of [...fixture.origins, ...fixture.excludedOrigins]) {
    const p = origin.worldPosition;
    const ground = patch.queryWorld({ x: p[0], y: p[1], z: p[2] });
    near(origin.terrainClearance, dot(sub(p, [ground.point.x, ground.point.y, ground.point.z]), fixture.up));
    near(origin.anchorDistance, Math.hypot(...sub(p, fixture.anchor)));
    if (origin.kind === 'grid') {
      const delta = sub(p, actual.samples[0].worldPosition);
      near(dot(delta, fixture.east), origin.eastOffset);
      near(dot(delta, fixture.north), origin.northOffset);
      near(dot(delta, fixture.up), origin.heightAboveNearTerrain - .005);
    }
  }
  for (const origin of fixture.origins) {
    assert.ok(origin.terrainClearance >= 0);
    assert.ok(origin.anchorDistance <= 32);
  }
  for (const origin of fixture.excludedOrigins) assert.ok(origin.terrainClearance < 0 || origin.anchorDistance > 32);
  assert.equal(fixture.queryCount, fixture.origins.length * 256 * 7);
  assert.equal(fixture.origins.length, 40);
  assert.equal(fixture.queryCount, 71680);
  assert.ok(fixture.queryCount < 100000);
  assert.equal(JSON.stringify(fixture).split('"boxes":').length, 2, 'geometry serialized once');
});

test('F64 render-origin rebasing precedes any F32, with premature-narrow negative control', () => {
  assert.deepEqual(fixture.render_origin, actual.render_origin);
  let prematureError = 0, retainedF64 = false;
  for (const origin of fixture.origins) {
    assert.ok(Array.isArray(origin.position));
    origin.position.forEach((v, i) => {
      assert.equal(v, origin.worldPosition[i] - fixture.worldCenter[i] - fixture.render_origin[i]);
      const wrong = Math.fround(origin.worldPosition[i] - fixture.worldCenter[i]) - Math.fround(fixture.render_origin[i]);
      prematureError = Math.max(prematureError, Math.abs(v - wrong));
      retainedF64 ||= v !== Math.fround(v);
    });
    near(origin.physicalHeight, Math.hypot(...sub(origin.worldPosition, fixture.worldCenter)) - fixture.geometry.body_radius);
  }
  assert.ok(prematureError > .01);
  assert.ok(retainedF64);
});

test('shared cosine ENU quadrature, physical Sun regimes, exact descriptor keys', () => {
  assert.deepEqual(fixture.directions, cosineHemisphereDirections(actual.up, actual.east, actual.north, 256));
  assert.deepEqual(fixture.descriptors.map(d => d.elevationDegrees), [60, 15, 1, 0, -1, -6, -18]);
  for (const d of fixture.directions) {
    near(Math.hypot(...d.direction), 1);
    assert.ok(dot(d.direction, fixture.up) > 0);
    assert.equal(d.weight, 1 / 256);
  }
  assert.equal(fixture.directions.reduce((s, d) => s + d.weight, 0), 1);
  for (const { descriptor: d, elevationDegrees, key } of fixture.descriptors) {
    assert.equal(describeSkyRadianceField(d).key, key);
    assert.equal(d.atmosphereDensity, 1);
    assert.equal(d.atmosphereThickness, 1);
    assert.equal(d.sunIntensity, 36);
    assert.deepEqual(d.resolution, [64, 32]);
    assert.deepEqual(d.anchor, fixture.anchor);
    near(Math.hypot(...d.sunDirection), 1);
    near(dot(d.sunDirection, fixture.up), Math.sin(elevationDegrees * Math.PI / 180));
    near(dot(d.sunDirection, fixture.east), Math.cos(elevationDegrees * Math.PI / 180));
    near(dot(d.sunDirection, fixture.north), 0);
  }
});

test('every mask is the actual authored box/sphere visibility, shared across Sun cases', () => {
  for (const origin of fixture.origins) {
    assert.equal(origin.visibility.length, 256);
    fixture.directions.forEach(({ direction }, j) => assert.equal(origin.visibility[j],
      Number(geometricSkyVisibility(actual.geometry, origin.position, direction))));
  }
  const fractions = fixture.origins.slice(0, 3).map(o => o.visibility.reduce((a, b) => a + b, 0) / 256);
  assert.ok(fractions[1] > 0 && fractions[1] < fractions[0] && fractions[0] < fractions[2]);
});

test('explicit defaults preserve the entire pre-extension fixture byte for byte', async () => {
  const explicit = await buildSkyFieldDomainFixture({
    sunElevations: [60, 15, 1, 0, -1, -6, -18], sunAzimuthDegrees: 0,
  });
  assert.equal(JSON.stringify(explicit), JSON.stringify(fixture));
  assert.equal(createHash('sha256').update(JSON.stringify(fixture)).digest('hex'),
    '14087e5432d3ece756dbe52c8ce9e6449ccf0abd28506def63ce607dd64e51cc');
});

test('nine daylight elevations and rotated azimuth preserve ENU units and query bound', async () => {
  const sunElevations = [2, 5, 10, 15, 30, 45, 60, 75, 89];
  const custom = await buildSkyFieldDomainFixture({ sunElevations, sunAzimuthDegrees: 37 });
  assert.deepEqual(custom.descriptors.map(d => d.elevationDegrees), sunElevations);
  assert.equal(custom.queryCount, 92160);
  assert.ok(custom.queryCount < 100000);
  assert.deepEqual(custom.origins, fixture.origins);
  assert.deepEqual(custom.geometry, fixture.geometry);
  assert.deepEqual(custom.directions, fixture.directions);
  assert.ok(!Object.isFrozen(sunElevations), 'caller array is not frozen');
  const az = 37 * Math.PI / 180;
  for (const { descriptor: d, elevationDegrees, key } of custom.descriptors) {
    const el = elevationDegrees * Math.PI / 180;
    near(Math.hypot(...d.sunDirection), 1);
    near(dot(d.sunDirection, custom.up), Math.sin(el));
    near(dot(d.sunDirection, custom.east), Math.cos(el) * Math.cos(az));
    near(dot(d.sunDirection, custom.north), Math.cos(el) * Math.sin(az));
    assert.equal(describeSkyRadianceField(d).key, key);
  }
  const poles = await buildSkyFieldDomainFixture({ sunElevations: [-90, 90], sunAzimuthDegrees: 359.999 });
  poles.descriptors.forEach(d => near(Math.hypot(...d.descriptor.sunDirection), 1));
});

test('Sun options reject sparse, repeated, oversized, nonfinite and out-of-range values', async () => {
  for (const sunElevations of [[], new Array(2), [1, , 2], [1, 1], [0, -0],
    Array.from({ length: 10 }, (_, i) => i), [NaN], [Infinity], [-91], [90.001],
    ['15'], [null], new Float64Array([1, 2]), null, undefined]) {
    await assert.rejects(buildSkyFieldDomainFixture({ sunElevations }), /sunElevations/);
  }
  for (const sunAzimuthDegrees of [-.001, 360, Infinity, NaN, '37', null, undefined]) {
    await assert.rejects(buildSkyFieldDomainFixture({ sunAzimuthDegrees }), /sunAzimuthDegrees/);
  }
});

test('deterministic immutable snapshot and strict builder options fail closed', async () => {
  assert.deepEqual(await buildSkyFieldDomainFixture(), fixture);
  assert.throws(() => { fixture.origins[0].visibility[0] = 2; }, TypeError);
  for (const options of [null, [], 5, { directionCount: 1 }, { radiusMeters: 999 }, { sceneSeed: undefined },
    { [Symbol('unknown')]: 1 }, new Date()]) {
    await assert.rejects(buildSkyFieldDomainFixture(options), TypeError);
  }
  await assert.rejects(buildSkyFieldDomainFixture({ sceneSeed: -1 }), /sceneSeed/);
  await assert.rejects(buildSkyFieldDomainFixture({ assetRoot: fileURLToPath(new URL('.', import.meta.url)) }), /404|Not Found|failed/i);
});

test('pure summary uses RGB channels, all cosine weights and an absolute dark floor', () => {
  const count = fixture.queryCount * 3;
  const exact = new Float64Array(count), lookup = new Float64Array(count);
  for (let i = 0; i < count; i += 3) {
    exact.set([2, 4, 0], i);
    lookup.set([3, 2, 1e-7], i);
  }
  const summary = summarizeSkyFieldDomainErrors(fixture, exact, lookup);
  assert.equal(summary.results.length, fixture.descriptors.length * fixture.origins.length);
  summary.results.forEach((r, index) => {
    const o = fixture.origins[index % fixture.origins.length];
    assert.equal(r.origin, o.name);
    assert.equal(r.descriptorIndex, Math.floor(index / fixture.origins.length));
    assert.deepEqual(r.unoccludedMean.exact, [2, 4, 0]);
    r.unoccludedMean.relativeError.forEach((v, c) => near(v, [.5, .5, .1][c]));
    const fraction = o.visibility.reduce((a, b) => a + b, 0) / 256;
    r.visibilityWeightedMean.exact.forEach((v, c) => near(v, [2, 4, 0][c] * fraction));
    r.visibilityWeightedMean.lookup.forEach((v, c) => near(v, [3, 2, 1e-7][c] * fraction));
    assert.deepEqual(r.pointwise.maxAbsoluteError, [1, 2, 1e-7]);
    assert.deepEqual(r.pointwise.maxRelativeError, [.5, .5, .1]);
  });
  assert.equal(summary.maxComponentAbsoluteError, 2);
  assert.equal(summary.maxComponentRelativeError, .5);
  const identical = summarizeSkyFieldDomainErrors(fixture, exact, exact);
  assert.equal(identical.maxComponentAbsoluteError, 0);
  assert.equal(identical.maxComponentRelativeError, 0);
  assert.equal(exact[0], 2, 'input not mutated');
  assert.equal(lookup[0], 3);
  // A single final-case outlier proves descriptor/origin/query stride coverage.
  lookup[count - 1] = 2e-6;
  const changed = summarizeSkyFieldDomainErrors(fixture, exact, lookup);
  assert.equal(changed.results.at(-1).pointwise.maxComponentRelativeError, 2);
  assert.equal(changed.results[0].pointwise.maxComponentRelativeError, .5);
});

test('malformed/poisoned RGB readbacks and invalid summary options are rejected', () => {
  const count = fixture.queryCount * 3;
  const valid = new Float32Array(count);
  for (const bad of [null, {}, new Uint32Array(count), new Float32Array(count - 1),
    new Float32Array(fixture.queryCount * 4), new Array(count)]) {
    assert.throws(() => summarizeSkyFieldDomainErrors(fixture, bad, valid));
    assert.throws(() => summarizeSkyFieldDomainErrors(fixture, valid, bad));
  }
  for (const poison of [NaN, Infinity, -Infinity, -1]) {
    const bad = valid.slice(); bad[count - 1] = poison;
    assert.throws(() => summarizeSkyFieldDomainErrors(fixture, bad, valid), /invalid radiance/);
    assert.throws(() => summarizeSkyFieldDomainErrors(fixture, valid, bad), /invalid radiance/);
  }
  for (const options of [null, { relativeFloor: 1 }, { darkAbsoluteFloor: 0 }, { darkAbsoluteFloor: NaN }]) {
    assert.throws(() => summarizeSkyFieldDomainErrors(fixture, valid, valid, options));
  }
  assert.throws(() => summarizeSkyFieldDomainErrors({ ...fixture, queryCount: 1 }, valid, valid), /fixture/);
  assert.throws(() => summarizeSkyFieldDomainErrors({ ...fixture, origins: [{ visibility: [2] }] }, valid, valid));
});
