import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withRayPrimaryGBuffer } from '../shaders/webgpu/ray-primary-gbuffer.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';

const h = await loadRayTransport('glass'), range = h.builder.functionRange;
const old = h.ray.createRayProGBufferLoadWGSL(), scoped = withRayPrimaryGBuffer(h);
const current = scoped.ray.createRayProGBufferLoadWGSL();
const changes = [
  ['select(select(h2.r, 1.0, flags.y > 0.5), clamp(-h2.a - 2.0, 0.04, 1.0), rigid)',
    'select(h2.r, clamp(-h2.a - 2.0, 0.04, 1.0), rigid)'],
  ['select(select(h2.g, 0.0, flags.y > 0.5), 0.0, rigid)', 'select(h2.g, 0.0, rigid)'],
];

test('scoped aliases override only the load factory and leave original renderer bank untouched', () => {
  assert.notEqual(scoped, h); assert.notEqual(scoped.ray, h.ray); assert.notEqual(scoped.window, h.window);
  assert.equal(scoped.window.EngineShaderChunks.webgpuRay, scoped.ray);
  assert.equal(h.window.EngineShaderChunks.webgpuRay, h.ray);
  for (const key of Object.keys(h.ray)) if (key !== 'createRayProGBufferLoadWGSL') assert.equal(scoped.ray[key], h.ray[key]);
  assert.equal(scoped.manifest, h.manifest); assert.equal(h.ray.createRayProGBufferLoadWGSL(), old);
  assert.ok(Object.isFrozen(scoped.ray)); assert.ok(Object.isFrozen(scoped.rayPrimaryData));
  assert.deepEqual(scoped.rayPrimaryData, { roughnessEmission: true, rasterMotion: false, requiresExclusivePrimary: true });
});

test('exactly two character material expressions change; every other byte is preserved', () => {
  let expected = old, restored = current;
  for (const [from, to] of changes) {
    assert.equal(old.split(from).length, 2); assert.equal(current.split(to).length, 2);
    expected = expected.replace(from, to); restored = restored.replace(to, from);
  }
  assert.equal(current, expected); assert.equal(restored, old);
  assert.equal(range(current, 'proRasterRigidFlag').text, range(old, 'proRasterRigidFlag').text);
});

test('actual scalar loader preserves ray character roughness/emission and existing rigid policy', () => {
  const execute = (source, bits) => {
    const fn = range(source, 'loadPrimaryHit').text;
    const body = fn.slice(fn.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const')
      .replace(/\bi32\(/g, 'Math.trunc(');
    const layers = [
      { w: 3, xyz: [0, 1, 0] }, { xyz: [.2, .3, .4], w: .06 },
      { r: .24, g: .75, b: bits, a: -2.6 }, { xy: [.1, .2] },
    ];
    const run = new Function('textureLoad', 'gbufHit0', 'gbufHit1', 'gbufHit2', 'gbufHit3',
      'unpackHitFlags', 'proRasterRigidFlag', 'select', 'clamp', 'vec3f', 'vec2f', 'Hit', 'pixel', body);
    return run(index => layers[index], 0, 1, 2, 3,
      flags => ({ x: flags & 1, y: (flags >> 1) & 1, z: (flags >> 2) & 1, w: (flags >> 3) & 1 }),
      flags => (flags & 64) !== 0, (a, b, condition) => condition ? b : a,
      (x, lo, hi) => Math.min(hi, Math.max(lo, x)), x => [x, x, x], x => [x, x], (...values) => values, [0, 0]);
  };
  assert.deepEqual(execute(current, 0), execute(old, 0), 'Ordinary non-character decoding unchanged');
  assert.deepEqual(execute(current, 80), execute(old, 80), 'Rigid decoding unchanged');
  assert.equal(execute(old, 2)[4], 1); assert.equal(execute(old, 2)[5], 0);
  assert.equal(execute(current, 2)[4], .24); assert.equal(execute(current, 2)[5], .75);
  const rigid = execute(current, 80); assert.ok(Math.abs(rigid[4] - .6) < 1e-12); assert.equal(rigid[5], 0);
});

test('anchor drift, missing factory and double wrapping fail closed', () => {
  for (const [from] of changes) {
    for (const altered of [old.replace(from, '0.0'), old + '\n// duplicated anchor\n' + from]) {
      const host = { ...h, ray: { ...h.ray, createRayProGBufferLoadWGSL: () => altered } };
      assert.throws(() => withRayPrimaryGBuffer(host), /decode drift/);
    }
  }
  assert.throws(() => withRayPrimaryGBuffer({}), /factory required/);
  assert.throws(() => withRayPrimaryGBuffer(scoped), /factory required/);
});

test('every retained Direct/Specular/Glossy loader uses ray-primary policy, including reflections Off', () => {
  const host = withApertureLensState(h);
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false,
    cloudTransport: false, lineLighting: false };
  const expected = range(current, 'loadPrimaryHit').text;
  for (const features of [{ reflections: false, glossy: false }, { reflections: true, glossy: false },
    { reflections: true, glossy: true }]) {
    const graph = createApertureTransportGraph({ h: host, params, features });
    assert.deepEqual(graph.roles.map(role => role.id), features.reflections
      ? features.glossy ? ['direct', 'specular', 'glossy'] : ['direct', 'specular'] : ['direct']);
    for (const role of graph.roles) {
      let count = 0;
      for (const source of Object.values(role.graph.files)) if (/\bfn\s+loadPrimaryHit\s*\(/.test(source)) {
        assert.equal(range(source, 'loadPrimaryHit').text, expected, role.id); count++;
        for (const [from] of changes) assert.equal(source.includes(from), false);
      }
      assert.ok(count > 0, `${role.id} must retain an actual tested loader`);
    }
  }
  assert.equal(host.ray.createRayProGBufferLoadWGSL(), old);
  assert.equal(h.ray.createRayProGBufferLoadWGSL(), old);
});
