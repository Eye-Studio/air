import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { referenceFineReliefLodNormal as reference } from '../tools/candidates/fine-relief-lod-normal-reference.mjs';
import { createFineReliefLodNormalWGSL } from '../shaders/webgpu/fine-relief-lod-normal.mjs';

const R = 6371000;
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const close = (actual, expected, tolerance = 2e-7) => {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) <= tolerance, `${i}: ${v} != ${expected[i]}`));
};

function frame(lat, lon) {
  const p = lat * Math.PI / 180; const l = lon * Math.PI / 180;
  return {
    up: [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)],
    north: [-Math.sin(p) * Math.sin(l), Math.cos(p), -Math.sin(p) * Math.cos(l)],
    east: [Math.cos(l), 0, -Math.sin(l)],
  };
}

test('constant-height reference is outward radial in the Air frame', () => {
  for (const [lat, lon] of [[0, 0], [0, 90], [45, -123], [-62, 170], [89, -180], [-89, 180]]) {
    const actual = reference(() => 1234, lat, lon, R);
    assert.equal(actual[3], 1);
    close(actual.slice(0, 3), frame(lat, lon).up);
  }
});

test('affine and bilinear fields satisfy independent analytic tangent constraints', () => {
  for (const [lat, lon] of [[0, 0], [48.25, 12.75], [-53.5, -130.25]]) {
    for (const crossTerm of [0, 7]) {
      const field = (p, l) => 200 + 1400 * p - 900 * l + crossTerm * p * l;
      const n = reference(field, lat, lon, R).slice(0, 3);
      const { up, north, east } = frame(lat, lon);
      const r = R + field(lat, lon); const radiansPerDegree = Math.PI / 180;
      const tangentLat = up.map((u, i) => u * (1400 + crossTerm * lon) + north[i] * r * radiansPerDegree);
      const tangentLon = up.map((u, i) => u * (-900 + crossTerm * lat) + east[i] * r * Math.cos(lat * radiansPerDegree) * radiansPerDegree);
      assert.ok(Math.abs(dot(n, tangentLat)) / Math.hypot(...tangentLat) < 2e-7);
      assert.ok(Math.abs(dot(n, tangentLon)) / Math.hypot(...tangentLon) < 2e-7);
      assert.ok(dot(n, up) > 0);
      assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-14);
    }
  }
});

test('metres-per-degree slopes tilt south/west with the expected angular units', () => {
  const slope = R * Math.PI / 180;
  const s = Math.SQRT1_2;
  close(reference(p => slope * p, 0, 0, R), [0, -s, s, 1]);
  close(reference((p, l) => slope * l, 0, 0, R), [-s, 0, s, 1]);
  close(reference(p => -slope * p, 0, 0, R), [0, s, s, 1]);
});

test('offset longitudes wrap while center input must already be normalized', () => {
  const calls = [];
  const field = (p, l) => { calls.push([p, l]); return 300 * Math.sin(l * Math.PI / 180); };
  const a = reference(field, 20, 180, R);
  assert.equal(a[3], 1);
  assert.ok(calls.every(([p, l]) => p >= -90 && p <= 90 && l >= -180 && l <= 180));
  assert.ok(calls.some(([, l]) => l < -179));
  close(a, reference(field, 20, -180, R));
  assert.deepEqual(reference(field, 20, 180.001, R), [0, 0, 0, 0]);
});

test('invalid inputs, poles, stencil domains and nonfinite samples fail closed', () => {
  const bad = [0, 0, 0, 0];
  for (const lat of [-90, 90, NaN, Infinity, 91]) assert.deepEqual(reference(() => 0, lat, 0, R), bad);
  for (const lon of [-181, 181, NaN, Infinity]) assert.deepEqual(reference(() => 0, 0, lon, R), bad);
  for (const radius of [99999, NaN, Infinity]) assert.deepEqual(reference(() => 0, 0, 0, radius), bad);
  for (const stepDeg of [0, -1, NaN, Infinity, 180, Number.MIN_VALUE]) {
    assert.deepEqual(reference(() => 0, 20, 30, R, { stepDeg }), bad);
  }
  assert.deepEqual(reference(() => 0, 89.9999999, 0, R), bad);
  assert.deepEqual(reference(null, 0, 0, R), bad);
  for (const h of [NaN, Infinity, -R, -R - 1]) assert.deepEqual(reference(() => h, 0, 0, R), bad);
  for (let poisoned = 0; poisoned < 5; poisoned++) {
    let i = 0;
    assert.deepEqual(reference(() => i++ === poisoned ? NaN : 0, 20, 30, R), bad);
  }
  assert.deepEqual(reference(() => Number.MAX_VALUE, 0, 0, Number.MAX_VALUE), bad);
});

test('canonical radial domain is strictly above half radius at every stencil point', () => {
  const bad = [0, 0, 0, 0];
  for (const height of [-0.75 * R, -0.5 * R - 1e-6, -0.5 * R]) {
    assert.deepEqual(reference(() => height, 0, 0, R), bad);
  }
  close(reference(() => -0.5 * R + 1e-6, 0, 0, R), [0, 0, 1, 1]);
  for (let boundarySample = 0; boundarySample < 5; boundarySample++) {
    let i = 0;
    assert.deepEqual(reference(() => i++ === boundarySample ? -0.5 * R : 0, 20, 30, R), bad);
  }
  close(reference(() => 0, 0, 0, 100000), [0, 0, 1, 1]);
});

test('smooth-field finite differences remain consistent over a bounded step sweep', () => {
  const field = (p, l) => 300 + 1800 * p - 800 * l + 3 * p * l;
  const baseline = reference(field, 34.25, 17.75, R, { stepDeg: 1e-4 });
  for (const stepDeg of [1e-5, 1e-6, 1e-7]) close(reference(field, 34.25, 17.75, R, { stepDeg }), baseline, 1e-6);
});

test('normal generator supports isolated custom identifiers and rejects injection', () => {
  const source = createFineReliefLodNormalWGSL({ storageName: 'terrainWords', prefix: 'terrainOracle' });
  assert.doesNotMatch(source, /globalRelief|fineLod|@(?:group|binding)\b/);
  assert.match(source, /fn terrainOracleNormal\(ll: vec2f, radius: f32\) -> vec4f/);
  assert.match(source, /terrainWords\[/);
  for (const key of ['storageName', 'prefix']) {
    for (const value of ['', 'x;bad', '0bad', 'x.y', null, {}]) {
      assert.throws(() => createFineReliefLodNormalWGSL({ [key]: value }));
    }
  }
});

test('normal generator retains bitwise finite guards and invalid-normal paths', () => {
  const source = createFineReliefLodNormalWGSL();
  assert.match(source, /bitcast<u32>\(v\) & 0x7fffffffu\) < 0x7f800000u/);
  assert.match(source, /!fineLodFinite\(radius\)/);
  assert.match(source, /abs\(ll\.x\) >= 90\.0/);
  assert.match(source, /!fineLodHeaderOk\(\)/);
  assert.match(source, /!fineLodFinite\(gradient\.x\).*!fineLodFinite\(gradient\.y\)/);
  assert.match(source, /!fineLodFinite\(lengthSquared\).*return vec4f\(0\.0\)/);
  assert.match(source, /field\.w == 0\.0/);
  assert.match(source, /!\(radius \+ field\.x > radius \* 0\.5\)/);
});

test('production global WGSL retains its pinned pre-normal expansion', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), context);
  const source = context.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  assert.equal(Buffer.byteLength(source), 28197);
  assert.equal(createHash('sha256').update(source).digest('hex'), '9017bf42768730f0c9e5da4605a9645fb0365b4915dc4017394b4291fe45b97a');
  assert.doesNotMatch(source, /fineLodNormal|fineLodGradient/);
});
