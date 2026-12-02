import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { applyNearestBodyHitGraph } from '../tools/candidates/nearest-body-hit.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('specular');
const options = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: true };
const graph = manifest.buildSpecularTransportWGSL(ray, options);
const candidate = applyNearestBodyHitGraph(graph, builder.functionRange);
const base = graph.files['specular-expand.wgsl'];
const changed = candidate.files['specular-expand.wgsl'];
const fn = (source, name) => builder.functionRange(source, name).text;

test('pure graph transform changes only Expand; full APIs, explicit patches and maxT unchanged', () => {
  assert.equal(candidate.manifest, graph.manifest);
  assert.deepEqual(Object.keys(candidate.files), Object.keys(graph.files));
  for (const [file, source] of Object.entries(graph.files)) if (file !== 'specular-expand.wgsl') assert.equal(candidate.files[file], source);
  for (const name of ['traceSceneResult', 'traceOpaqueSceneResult', 'traceSceneEx', 'traceOpaqueSceneEx',
    'intersectGravityBodyHit', 'intersectGlobalReliefDistance']) {
    assert.equal(fn(changed, name), fn(base, name), name);
  }
  assert.equal(fn(changed, 'nearestBodyHit').replace('nearestBodyHit(ro: vec3f, rd: vec3f, knownT: f32)',
    'intersectGravityBodyHit(ro: vec3f, rd: vec3f)').replace('nearestBodyRelief(ro, rd, 0.01, 1.0e12, knownT)',
    'intersectGlobalRelief(ro, rd, 0.01, 1.0e12)'), fn(base, 'intersectGravityBodyHit'));
  assert.match(fn(changed, 'nearestBodyReliefDistance'), /let tExit = min\(maxT, shell.y\);/);
  assert.match(fn(changed, 'traceScene'), /nearestBodyScene/);
  assert.match(fn(changed, 'nearestBodyOpaque'), /sampleGroundTexture\(bodyN, photoFootprint, rd\)/);
  assert.ok(changed.endsWith(base.replace(fn(base, 'traceScene'), fn(changed, 'traceScene'))));
  assert.deepEqual(applyNearestBodyHitGraph(graph).files, candidate.files);
  assert.deepEqual(manifest.buildSpecularTransportWGSL(ray, options).files, graph.files);
});

test('strict source pins reject drift, wrong domain and duplicate application', () => {
  assert.throws(() => applyNearestBodyHitGraph(candidate), /domain/);
  assert.throws(() => applyNearestBodyHitGraph({ files: {} }), /domain/);
  for (const name of ['traceScene', 'traceSceneResult', 'traceOpaqueSceneResult', 'intersectGravityBodyHit',
    'intersectGlobalRelief', 'intersectGlobalReliefDistance']) {
    const old = fn(base, name);
    assert.throws(() => applyNearestBodyHitGraph({ ...graph, files: { ...graph.files,
      'specular-expand.wgsl': base.replace(old, old.replace('{', '{\n// drift')) } }), /drift/);
  }
});

// Execute the actual generated solver control flow, not a separately rewritten algorithm.
// Scalar positions + a v1 packet isolate root/order semantics; this is NOT f32/GPU proof.
function solver(source, name, field, limit = -1) {
  const sampled = [];
  let body = fn(source, name).slice(fn(source, name).indexOf('{'));
  body = body.replace(/\b(var|let) (\w+): (f32|i32|bool)/g, '$1 $2');
  const run = new Function('env', 'ro', 'rd', 'minT', 'maxT', 'knownT', `with(env) ${body}`);
  const env = { globalReliefEnabled: () => true, uGravityBodyRadius: () => 100000,
    globalRelief: [1, 1, 2, 2, 0, 100, 1],
    intersectGravityBodyShellRange: () => ({ x: 0, y: 100 }), length: Math.abs,
    min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt,
    clamp: (x, a, b) => Math.max(a, Math.min(b, x)), select: (a, b, c) => c ? b : a,
    GLOBAL_RELIEF_MAX_STEPS: 192, GLOBAL_RELIEF_OVERRELAX: 1.5,
    globalReliefTraceSample: p => { sampled.push(p); return { x: field(p, sampled.length), y: 1, z: 1e30, w: 0 }; },
  };
  return { root: run(env, 0, 1, .01, 1e12, limit), sampled };
}

test('closer object prunes accepted steps; nearby roots and unbounded baseline retain exact CPU sequence', () => {
  const field = t => (20 - t) * .5;
  const old = solver(base, 'intersectGlobalReliefDistance', field);
  const early = solver(changed, 'nearestBodyReliefDistance', field, 2);
  assert.equal(early.root, -1);
  assert.equal(old.root, 19.9219140625);
  assert.deepEqual(early.sampled, [.01, 15.0025, 10.004999999999999]);
  assert.ok(early.sampled.length < old.sampled.length);
  assert.deepEqual(early.sampled, old.sampled.slice(0, early.sampled.length));
  for (const limit of [-1, 0, 25, Infinity, NaN]) {
    assert.deepEqual(solver(changed, 'nearestBodyReliefDistance', field, limit), old);
  }
  assert.deepEqual(solver(changed, 'nearestBodyReliefDistance', t => (1 - t) * .5, 2),
    solver(base, 'intersectGlobalReliefDistance', t => (1 - t) * .5));
});

test('a cutoff inside a root bracket must not run before the canonical bracket return', () => {
  const field = t => 1 - 2 * t;
  const actual = solver(changed, 'nearestBodyReliefDistance', field, .4);
  assert.equal(actual.root, .5);
  assert.deepEqual(actual.sampled, [.01, 1.48, .99]);
  const premature = changed.replace('    retryConservative = false;\n    let tol',
    '    if (tNext >= knownT) { return miss; }\n    retryConservative = false;\n    let tol');
  assert.equal(solver(premature, 'nearestBodyReliefDistance', field, .4).root, -1);
});

test('equality, initial/endpoint tolerance and conservative retry/bracket returns precede pruning', () => {
  for (const [field, limit] of [
    [() => .01, .001],
    [t => (2 - t) * .5, 2],
    [t => 1 - t, .5],
    [t => 1 - 2 * t, .4],
    [t => t < 1 ? 1 : -1, .9],
  ]) {
    const old = solver(base, 'intersectGlobalReliefDistance', field);
    const actual = solver(changed, 'nearestBodyReliefDistance', field, limit);
    assert.deepEqual(actual, old);
  }
});

function bodyHit(source, name, root, patch, knownT, masked = false) {
  let normals = 0, patches = 0;
  const text = fn(source, name), block = text.slice(text.indexOf('{'))
    .replace('var out: GravityBodyHit;', 'var out = {};');
  const relief = (ro, rd, minT, maxT, limit = -1) => {
    assert.equal(maxT, 1e12);
    if (root < 0 || limit > 0 && root >= limit) return { x: -1 };
    normals++; return { x: root, yzw: [1, 0, 0] };
  };
  const env = { uGravityBodyRadius: () => 100000, globalReliefEnabled: () => true,
    intersectGlobalRelief: relief, nearestBodyRelief: relief,
    gravityBodySphereRootMasked: () => masked, terrainExplicitRayMinT: () => .01,
    intersectTerrainPatch: (ro, rd, min, max) => { patches++; assert.equal(max, 1e12); return { x: patch, yzw: [0, 1, 0] }; },
    vec3f: (...v) => v, select: (a, b, c) => c ? b : a };
  return { hit: new Function('env', 'ro', 'rd', 'knownT', `with(env) ${block}`)(env, 0, 1, knownT), normals, patches };
}

test('independent explicit patches before/beyond/equal limit, masking and equality winner', () => {
  for (const root of [-1, 1, 2, 5]) for (const patch of [-1, 1, 2, 5])
    for (const limit of [-1, 2]) for (const masked of [false, true]) {
      const old = bodyHit(base, 'intersectGravityBodyHit', root, patch, limit, masked);
      const actual = bodyHit(changed, 'nearestBodyHit', root, patch, limit, masked);
      const wins = h => h.t > 0 && (limit < 0 || h.t < limit);
      assert.equal(wins(actual.hit), wins(old.hit));
      if (wins(old.hit) || limit < 0) assert.deepEqual(actual.hit, old.hit);
      assert.equal(actual.patches, 1);
      if (limit > 0 && root >= limit) assert.equal(actual.normals, 0);
    }
});

test('actual wet and dry transformed Expand modules validate with Naga, not GPU', {
  skip: !process.env.AIR_WGSL_VALIDATOR && 'AIR_WGSL_VALIDATOR unavailable; no build permitted',
}, () => {
  for (const primaryWater of [true, false]) {
    const actual = applyNearestBodyHitGraph(manifest.buildSpecularTransportWGSL(ray, { ...options, primaryWater }));
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: actual.files['specular-expand.wgsl'], encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
