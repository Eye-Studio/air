import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyDeferredGlobalNormalSource, applyDeferredGlobalNormalGraph } from '../tools/candidates/deferred-global-normal.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const source = graph.files['specular-expand.wgsl'];
const changed = applyDeferredGlobalNormalGraph(graph, range);
const output = changed.files['specular-expand.wgsl'];
const oldBody = range(source, 'intersectGravityBodyHit').text;
const newBody = range(output, 'intersectGravityBodyHit').text;

test('only the normal-bearing body function changes; root/normal/distance-only/ABI remain exact', () => {
  assert.equal(changed.manifest, graph.manifest);
  for (const [name, text] of Object.entries(graph.files)) {
    if (name !== 'specular-expand.wgsl') assert.equal(changed.files[name], text);
  }
  assert.equal(output.replace(newBody, oldBody), source);
  for (const name of ['intersectGlobalRelief', 'intersectGlobalReliefDistance', 'globalReliefNormal',
    'intersectGravityBodyDistanceHit', 'gravityBodySphereRootMasked', 'intersectTerrainPatch',
    'traceOpaqueSceneResult', 'traceSceneResult']) {
    if (source.includes(`fn ${name}(`)) {
      assert.equal(range(output, name).text, range(source, name).text);
    } else {
      // Expand pruning can omit distance-only consumers entirely.
      assert.equal(output.includes(`fn ${name}(`), false);
    }
  }
  assert.equal((newBody.match(/globalReliefNormal\(/g) || []).length, 1);
  assert.ok(newBody.indexOf('globalReliefNormal(') > newBody.indexOf('n = terrain.yzw;'));
  assert.match(newBody, /terrain.x > terrainMinT && \(bestT < 0.0 \|\| terrain.x < bestT\)/);
  const unpruned = ray.createRayIntersectionsWGSL({ worldGeometry: true, globalRelief: true });
  const deferred = applyDeferredGlobalNormalSource(unpruned, range);
  assert.equal(range(deferred, 'intersectGravityBodyDistanceHit').text,
    range(unpruned, 'intersectGravityBodyDistanceHit').text);
});

test('pins and range guards reject drift, duplicate functions, wrong graphs and reapplication', () => {
  for (const name of ['intersectGravityBodyHit', 'intersectGlobalRelief', 'intersectGlobalReliefDistance',
    'globalReliefNormal', 'gravityBodySphereRootMasked', 'terrainExplicitRayMinT']) {
    const text = range(source, name).text;
    assert.throws(() => applyDeferredGlobalNormalSource(source.replace(text, text.replace('{', '{\n// drift')), range), /policy drift/);
  }
  assert.throws(() => applyDeferredGlobalNormalSource(output, range), /Unmodified/);
  assert.throws(() => applyDeferredGlobalNormalSource(source + '\n' + oldBody, range));
  assert.throws(() => applyDeferredGlobalNormalSource(source, () => ({ start: -1, end: 2, text: '' })), /range drift/);
  for (const g of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyDeferredGlobalNormalGraph(g, range), /SpecularExpand/);
  }
  const module = readFileSync(new URL('../tools/candidates/deferred-global-normal.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});

// Execute the actual projected wrapper bodies with deterministic geometry mocks.
// Scalar ro/rd represent a position expression; normals are opaque vector values.
function execute(text, config) {
  const calls = [];
  const normal = p => { calls.push(['normal', p]); return [p, -0, 0.75]; };
  const env = {
    vec3f: (x, y = x, z = x) => [x, y, z],
    vec4f: (x, y) => ({ x, yzw: y ?? [x, x, x] }),
    select: (a, b, condition) => condition ? b : a,
    uGravityBodyRadius: () => config.radius,
    globalReliefEnabled: () => { calls.push(['enabled']); return config.enabled; },
    intersectGlobalReliefDistance: (...args) => { calls.push(['distance', ...args]); return config.root; },
    globalReliefNormal: normal,
    gravityBodySphereRootMasked: (ro, rd, t) => { calls.push(['mask', t]); return config.masked; },
    intersectGravityBodyShellRange: () => { calls.push(['shell']); return { x: config.near, y: config.far }; },
    terrainExplicitRayMinT: () => { calls.push(['min']); return 0.001; },
    intersectTerrainPatch: (...args) => { calls.push(['terrain', ...args]); return { x: config.terrain, yzw: [0.2, 0.3, -0] }; },
  };
  env.intersectGlobalRelief = (ro, rd, min, max) => {
    const t = env.intersectGlobalReliefDistance(ro, rd, min, max);
    return t < 0 ? env.vec4f(-1) : env.vec4f(t, normal(ro + rd * t));
  };
  const body = text.slice(text.indexOf('{') + 1, -1)
    .replace('var out: GravityBodyHit;', 'var out = {};');
  const run = new Function('env', 'ro', 'rd', `const {${Object.keys(env).join(',')}} = env;\n${body}`);
  return { value: run(env, 3, -2), calls };
}

test('actual body branch oracle preserves values/order and skips only discarded global normals', () => {
  let cases = 0, saved = 0;
  for (const radius of [0, 6371000]) for (const enabled of [false, true])
    for (const masked of [false, true]) for (const root of [-1, -0, 0.005, 0.01, 0.010001, 2, 10])
      for (const terrain of [-1, 0, 0.001, 0.001001, 1, 2, 10, 20])
        for (const near of [-1, 0.005, 2]) {
          const config = { radius, enabled, masked, root, terrain, near, far: 20 };
          const a = execute(oldBody, config), b = execute(newBody, config);
          assert.deepEqual(b.value, a.value, JSON.stringify(config));
          assert.deepEqual(b.calls.filter(c => c[0] !== 'normal'), a.calls.filter(c => c[0] !== 'normal'));
          const oldNormals = a.calls.filter(c => c[0] === 'normal');
          const newNormals = b.calls.filter(c => c[0] === 'normal');
          const owns = radius >= 0.5 && enabled && root > 0.01 && !masked
            && !(terrain > 0.001 && terrain < root);
          assert.equal(newNormals.length, Number(owns));
          if (owns) assert.deepEqual(newNormals, oldNormals);
          saved += oldNormals.length - newNormals.length;
          cases++;
        }
  assert.equal(cases, 1344);
  assert.ok(saved > 100);
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates dry/wet clear/cloud Expand', { skip: !validator }, () => {
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const g = manifest.buildSpecularTransportWGSL(ray, { ...params, primaryWater, cloudTransport });
    const input = applyDeferredGlobalNormalGraph(g, range).files['specular-expand.wgsl'];
    const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
