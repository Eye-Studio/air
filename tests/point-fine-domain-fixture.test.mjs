import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPointFineDomainFixture } from '../tools/point-fine-domain-fixture.mjs';

const fixture = buildPointFineDomainFixture();
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const bits = p => new Uint32Array(p.buffer, p.byteOffset, p.length);

test('quantized coarse radial oracle agrees with closed form; horizon misses and grazing hits', () => {
  for (const c of fixture.cases.filter(c => c.id.endsWith('-valid'))) {
    const ray = c.rays[0], a = dot(ray.direction, ray.direction), b = dot(ray.origin, ray.direction);
    const root = (-b - Math.sqrt(b * b - a * (dot(ray.origin, ray.origin) - (fixture.radius + 100) ** 2))) / a;
    assert.ok(Math.abs(ray.expectedRoot - root) < .002);
    assert.equal(c.rays[3].expectedRoot, null);
    assert.ok(c.rays[4].expectedRoot > 0);
    const grazing = c.rays[4], p = grazing.origin.map((v, i) => v + grazing.expectedRoot * grazing.direction[i]);
    const incidence = Math.abs(dot(p, grazing.direction)) / Math.hypot(...p);
    assert.ok(incidence > .049 && incidence < .051);
    assert.equal(grazing.rootTolerance,
      Math.ceil((Math.max(.05, grazing.expectedRoot * 1e-6) + 1) / incidence + 2));
    assert.ok(grazing.rootTolerance > 2 && grazing.rootTolerance <= 100);
    assert.equal(c.equivalentTo, null);
    for (const i of [1, 2]) assert.ok(c.rays[i].expectedRoot > 0);
    const height = ray => Math.hypot(...ray.origin.map((v, i) =>
      v + ray.expectedRoot * ray.direction[i])) - fixture.radius;
    assert.ok(height(c.rays[1]) > 450 && height(c.rays[1]) < 550);
    assert.ok(height(c.rays[2]) > 895 && height(c.rays[2]) < 905);
  }
});

test('finite owned queries, declared tolerance, positive eligible witness and both support caps', t => {
  assert.equal(fixture.radius, 6371000); assert.equal(fixture.cameraHeight, 200000);
  assert.equal(fixture.cases.length, 17);
  for (const c of fixture.cases) {
    assert.ok(c.packet instanceof Float32Array);
    for (const [i, ray] of c.rays.entries()) {
      for (const v of [...ray.origin, ...ray.direction, ray.maxT]) {
        assert.ok(Number.isFinite(v)); assert.equal(v, Math.fround(v));
      }
      if (i !== 4) assert.equal(ray.rootTolerance, 2);
      assert.ok(ray.rootTolerance >= 2 && ray.rootTolerance <= 100);
      assert.ok(Number.isFinite(ray.minimumDomainDistance) && ray.minimumDomainDistance >= 0);
      if (ray.maxT) assert.ok(Math.hypot(...ray.origin) > fixture.radius + c.packet[5]);
      if (ray.expectedRoot !== null) assert.ok(ray.expectedRoot > 0 && ray.expectedRoot <= ray.maxT);
    }
  }
  const b = fixture.cases.find(c => c.id === 'B-valid');
  assert.ok(b.rays.some(r => r.expectedEligible === 1 && r.expectedRoot > 0 && r.minimumDomainDistance > 1000));
  const point = b.rays[2].origin, latitude = Math.asin(point[1] / Math.hypot(...point)) * 180 / Math.PI;
  assert.ok(latitude > 5 && Math.abs(latitude - 7) < .00001);
  assert.equal(b.rays[2].expectedEligible, 0); // Inside the point root ball AND angular patch, outside fine.
  assert.equal(b.rays[7].expectedEligible, 0); // Inside the fine root domain, outside point.
  const pointAltitude = Math.hypot(...point) - fixture.radius;
  assert.ok(Math.abs(pointAltitude - 2000) < .5);
  const descriptor = b.packet[15], center = b.packet.slice(descriptor + 4, descriptor + 7);
  const rootBallDistance = Math.hypot(...point.map((v, i) => v - center[i]));
  assert.ok(rootBallDistance < b.packet[descriptor + 36] - 100);
  assert.ok(Math.abs(b.rays[2].expectedRoot - (pointAltitude - 900)) < 1);
  assert.ok(Math.abs(Math.hypot(...b.rays[7].origin) - fixture.radius - fixture.cameraHeight) < .5);
  for (const i of [2, 7]) {
    const radialDistance = Math.hypot(...b.rays[i].origin) - fixture.radius - b.packet[5];
    assert.ok(Math.abs(b.rays[i].minimumDomainDistance - radialDistance) < 1e-7);
  }
  for (const c of fixture.cases.filter(c => c.id.endsWith('-valid'))) {
    const ray = c.rays[6], p = ray.origin, radius = Math.hypot(...p), d = c.packet[15];
    assert.equal(ray.maxT, 0); assert.equal(ray.expectedRoot, null);
    assert.equal(ray.expectedEligible, null);
    assert.ok(Math.abs(radius - fixture.radius - 1000) < .5);
    assert.ok(radius > fixture.radius + c.packet[5]);
    const center = c.packet.slice(d + 4, d + 7);
    assert.ok(Math.hypot(...p.map((v, i) => v - center[i])) < c.packet[d + 36] - 100);
    const longitude = Math.atan2(p[0], p[2]);
    assert.ok(longitude > .006 * Math.PI / 180);
    // Closest support is the fine radial shell in A, the point east edge in B.
    const lat = Math.asin(p[1] / radius), lon = c.id === 'B-valid' ? .006 * Math.PI / 180 : longitude;
    const shell = fixture.radius + c.packet[5];
    const closest = [shell * Math.cos(lat) * Math.sin(lon), shell * Math.sin(lat),
      shell * Math.cos(lat) * Math.cos(lon)];
    assert.ok(Math.abs(ray.minimumDomainDistance - Math.hypot(...p.map((v, i) => v - closest[i]))) < .01);
  }
  const rays = fixture.cases.flatMap(c => c.rays);
  t.diagnostic(`cases=${fixture.cases.length} rays=${rays.length} roots=${rays.filter(r => r.expectedRoot !== null).length} `
    + `eligibleWitnesses=${rays.filter(r => r.expectedEligible === 1).length} `
    + `grazingTolerance=${b.rays[4].rootTolerance}m; oracle cap=250000 probes/ray, scan<=2m, bisection<=0.001m`);
});

test('proper v4 camera composition retains camera roots and always falls back', () => {
  const c = fixture.cases.find(c => c.id === 'v4-camera-fallback'), p = c.packet;
  const actor = p[15], camera = p[actor + 37];
  assert.equal(p[0], 4); assert.equal(p[1], 1);
  assert.equal(p[actor], 1); assert.equal(p[actor + 38], 16);
  assert.equal(camera, p[actor + 2] + 13 * 13);
  assert.equal(p[camera], 1); assert.equal(p[camera + 2], camera + 40);
  assert.equal(p.length, camera + 40 + 13 * 13);
  assert.equal(p[camera + 37], 0); // Camera descriptor, not an appended hint trailer.
  assert.equal(p[actor + 5], 0); // Actor center latitude zero.
  const latitude = Math.atan2(p[camera + 5], p[camera + 6]) * 180 / Math.PI;
  assert.ok(Math.abs(latitude - 7) < .00001);
  assert.equal(c.equivalentTo, null);
  assert.ok(c.rays.every(ray => ray.expectedEligible === 0));
  const ray = c.rays[2], hit = ray.origin.map((v, i) => v + ray.expectedRoot * ray.direction[i]);
  assert.ok(Math.abs(Math.hypot(...hit) - fixture.radius - 900) < 1);
  assert.ok(Math.abs(ray.expectedRoot - 1100) < 1);
  const distance = Math.hypot(...ray.origin) - fixture.radius - p[5];
  assert.ok(Math.abs(ray.minimumDomainDistance - distance) < 1e-7);
});

test('negative packets preserve all geometry bytes and canonical equivalence', () => {
  for (const prefix of ['A', 'B']) {
    const legacy = fixture.cases.find(c => c.id === `${prefix}-legacy`);
    const valid = fixture.cases.find(c => c.id === `${prefix}-valid`);
    const d = legacy.packet[15];
    for (let i = 0; i < legacy.packet.length; i++) {
      if (i !== d + 37) assert.equal(bits(legacy.packet)[i], bits(valid.packet)[i]);
    }
    for (const c of fixture.cases.filter(c => c.id.startsWith(prefix) && c !== legacy && c !== valid)) {
      assert.equal(c.equivalentTo, legacy.id);
      const changed = Array.from(bits(c.packet).keys()).filter(i => bits(c.packet)[i] !== bits(valid.packet)[i]);
      assert.equal(changed.length, 1);
      assert.ok(changed[0] === d + 37 || changed[0] >= legacy.packet.length);
      assert.ok(c.rays.every(r => r.expectedEligible === 0));
      assert.deepEqual(c.rays.map(r => r.expectedRoot), legacy.rays.map(r => r.expectedRoot));
    }
  }
});

test('fixture metadata is immutable; packet ownership does not leak between cases or builds', () => {
  const other = buildPointFineDomainFixture(), first = other.cases[0];
  for (let i = 0; i < other.cases.length; i++) {
    assert.deepEqual(bits(other.cases[i].packet), bits(fixture.cases[i].packet));
    assert.deepEqual(other.cases[i].rays, fixture.cases[i].rays);
  }
  assert.throws(() => { first.rays[0].origin[0] = 0; }, TypeError);
  assert.throws(() => { first.rays[0].rootTolerance = 99; }, TypeError);
  assert.throws(() => { other.cases.push(first); }, TypeError);
  first.packet.fill(0);
  assert.notEqual(other.cases[1].packet[0], 0);
  assert.notEqual(fixture.cases[0].packet[0], 0);
});
