import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildGravityOcclusionFixture, cpuGravityOccludes } from '../tools/gravity-occlusion-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtures = Object.fromEntries(['sphere', 'v1', 'v2'].map(terrain =>
  [terrain, buildGravityOcclusionFixture(root, { terrain })]));
const result = (fixture, name) => {
  const i = fixture.names.indexOf(name);
  assert.notEqual(i, -1, name);
  return fixture.expected[i][0];
};

test('all terrain modes match the existing direct v2 host protocol without executing GPU', () => {
  for (const fixture of Object.values(fixtures)) {
    assert.equal(fixture.format, 'direct-continuation-probe-v2');
    assert.equal(fixture.input_stride, 352);
    assert.equal(fixture.record_stride, 816);
    assert.equal(fixture.inputs.length, fixture.expected.length * 88);
    assert.equal(fixture.names.length, fixture.expected.length);
    assert.ok(fixture.expected.length <= 512);
    assert.ok(fixture.inputs.every(Number.isFinite));
    assert.ok(fixture.expected.every(v => v.length === 4 && v.every(Number.isFinite)));
    assert.ok(Buffer.byteLength(JSON.stringify(fixture)) < 4 * 1024 * 1024);
    for (const entry of ['seed', 'expand', 'lighting', 'compose', 'reference']) {
      assert.match(fixture.shader, new RegExp(`@compute @workgroup_size\\(64\\) fn ${entry}\\(`));
    }
    assert.match(fixture.shader, /binding\(0\) var<storage,read> terrainPatch:array<f32>/);
    assert.match(fixture.shader, /arrayLength\(&terrainPatch\)/);
    assert.doesNotMatch(fixture.shader, /BoxPrim|intersectBox/);
    assert.deepEqual(fixture.expected.slice(0, 2), [[0, 0, 1, 1], [0, 0, 1, 1]]);
  }
});

test('actual selected terrain and gravity helper block and header constants are unchanged', () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-intersections.js', import.meta.url), 'utf8'), context);
  const selected = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
  const block = selected.slice(selected.indexOf('fn intersectGravityBodyShellRange('),
    selected.indexOf('fn intersectBoxDistance(')).trim();
  for (const fixture of Object.values(fixtures)) assert.ok(fixture.shader.includes(block));
  const header = readFileSync(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8');
  for (const line of header.match(/^const TERRAIN_\w+:[^;]+;/gm)) assert.ok(fixtures.v2.shader.includes(line));
  assert.match(fixtures.v2.shader, /let nearest=intersectGravityBody\(ro,rd\)>0\.0/);
});

test('real v1 and v2 packets fit entirely in dummy records and metadata is disjoint', () => {
  assert.equal(fixtures.sphere.inputs[0], 0);
  assert.deepEqual(fixtures.v1.inputs.slice(0, 4), [1, 1, 1, 16]);
  assert.deepEqual(fixtures.v1.inputs.slice(32, 36), [-4, -4, -4, -4]);
  assert.deepEqual(fixtures.v2.inputs.slice(0, 4), [2, 1, 2, 104]);
  assert.deepEqual(fixtures.v2.inputs.slice(8, 10), [32, 68]);
  assert.deepEqual(fixtures.v2.inputs.slice(64, 68), [-4, -4, -4, -4]);
  assert.deepEqual(fixtures.v2.inputs.slice(100, 104), [-2, -2, -2, -2]);
  for (const fixture of Object.values(fixtures)) {
    assert.ok(fixture.inputs.slice(104, 176).every(x => x === 0));
    for (let i = 2; i < fixture.expected.length; i++) {
      assert.ok(fixture.inputs.slice(i * 88, i * 88 + 64).every(x => x === 0));
      assert.ok(fixture.inputs.slice(i * 88 + 74, (i + 1) * 88).every(x => x === 0));
    }
  }
});

test('independent CPU expectations cover day/night, grazing, near/far, inside and thresholds', () => {
  for (const fixture of Object.values(fixtures)) {
    for (const radius of [1000, 6371000]) {
      for (const prefix of ['day', 'grazing-miss']) assert.equal(result(fixture, `${prefix}-${radius}`), 0);
      for (const prefix of ['night-near', 'grazing-hit', 'far', 'inside']) assert.equal(result(fixture, `${prefix}-${radius}`), 1);
    }
    assert.equal(result(fixture, 'radius-disabled'), 0);
    assert.equal(result(fixture, 'radius-enabled'), 1);
  }
  assert.equal(result(fixtures.sphere, 'sphere-threshold-0.009'), 0);
  assert.equal(result(fixtures.sphere, 'sphere-threshold-0.011'), 1);
  for (const terrain of ['v1', 'v2']) {
    const fixture = fixtures[terrain];
    assert.equal(result(fixture, 'patch-0-masked-up'), 0);
    for (const suffix of ['down', 'below-base-up', 'far-root', 'edge']) {
      assert.equal(result(fixture, `patch-0-${suffix}`), 1);
    }
  }
  assert.equal(result(fixtures.v2, 'terrain-threshold-0'), 0);
  assert.equal(result(fixtures.v2, 'terrain-threshold-0.00005'), 0);
  assert.equal(result(fixtures.v2, 'terrain-threshold-0.0002'), 1);
  // A below-base valley masks the upward sphere exit without fabricating a terrain hit.
  const ray = { ro: [0, -3.5, 0], rd: [0, 1, 0], radius: 1000, height: 2 };
  assert.equal(cpuGravityOccludes(ray, []), true);
  assert.equal(cpuGravityOccludes(ray, [{ x: 0, y: -4 }]), false);
});

test('negative control forces only candidate false and must disagree with CPU hit cases', () => {
  for (const terrain of ['sphere', 'v1', 'v2']) {
    const positive = fixtures[terrain];
    const negative = buildGravityOcclusionFixture(root, { terrain, missControl: true });
    assert.deepEqual(negative.inputs, positive.inputs);
    assert.deepEqual(negative.expected, positive.expected);
    assert.equal(negative.shader, positive.shader.replace('let selectedBlocked=gravityBodyOccludes(ro,rd);',
      'let selectedBlocked=false;'));
    assert.ok(negative.expected.slice(2).some(v => v[0] === 1));
    assert.notEqual(negative.shaderSha256, positive.shaderSha256);
  }
  assert.throws(() => buildGravityOcclusionFixture(root, { terrain: 'stub' }), /terrain must/);
});
