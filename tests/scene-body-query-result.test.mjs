import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, builder, manifest } = await loadRayTransport('glass');
const read = name => readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8');
const baseline = JSON.parse(readFileSync(new URL('./fixtures/scene-body-query-baseline.json', import.meta.url), 'utf8'));
const fn = (source, name) => builder.functionRange(source, name).text;
const scene = ray.createRaySceneWGSL();
const shading = ray.createRayShadingWGSL();
const compact = source => source.replace(/\s+/g, '');

test('Hit ABI and canonical body/scalar intersection math retain the frozen independent baseline', () => {
  const hit = source => source.match(/struct Hit\s*\{[^}]*\}/)?.[0].replaceAll('\r\n', '\n');
  assert.ok(hit(read('ray-header')));
  assert.equal(hit(read('ray-header')), hit(baseline.hit));
  for (const globalRelief of [false, true]) {
    const actual = ray.createRayIntersectionsWGSL({ globalRelief });
    for (const name of ['intersectGravityBodyHit', 'intersectGravityBody',
      ...(globalRelief ? ['intersectGravityBodyDistanceHit'] : [])]) {
      assert.equal(fn(actual, name), baseline.bodyFunctions[globalRelief?'relief':'sphere'][name], name);
    }
    assert.match(fn(actual, 'intersectGravityBody'), globalRelief
      ? /return intersectGravityBodyDistanceHit\(ro, rd\).t;/
      : /return intersectGravityBodyHit\(ro, rd\).t;/);
  }
});

test('opaque result performs exactly one unconditional body query and preserves old hit selection', () => {
  const actual = fn(scene, 'traceOpaqueSceneResult');
  assert.equal((actual.match(/intersectGravityBody\w*\(/g) || []).length, 1);
  assert.match(actual, /\n  let bodyHit = intersectGravityBodyHit\(ro, rd\);\n  let tBody = bodyHit.t;/);
  assert.match(actual, /return SceneTraceResult\(hit, tBody\);/);
  const projected = actual.replace('traceOpaqueSceneResult(', 'traceOpaqueSceneEx(')
    .replace('-> SceneTraceResult', '-> Hit')
    .replace('sampleGroundTexture(bodyN, photoFootprint, rd)', 'sampleGroundTexture(bodyN, photoFootprint)')
    .replace('return SceneTraceResult(hit, tBody);', 'return hit;');
  assert.equal(projected, fn(baseline.scene, 'traceOpaqueSceneEx'));
  assert.match(scene, /struct SceneTraceResult\s*\{\s*hit: Hit,\s*bodyDistance: f32,\s*\}/);
});

test('water replacement and legacy APIs preserve the raw distance independently of Hit', () => {
  const water = fn(scene, 'traceSceneResult');
  assert.match(water, /let opaque = traceOpaqueSceneResult\(ro, rd, skipRing\);/);
  assert.match(water, /var hit = opaque.hit;/);
  assert.match(water, /hit = makeHit\(\);/);
  assert.match(water, /return SceneTraceResult\(hit, opaque.bodyDistance\);/);
  assert.equal((water.match(/traceOpaqueSceneResult\(/g) || []).length, 1);
  assert.doesNotMatch(water, /intersectGravityBody|bodyDistance\s*=/);
  for (const [legacy, result] of [['traceOpaqueSceneEx', 'traceOpaqueSceneResult'],
    ['traceSceneEx', 'traceSceneResult']]) {
    assert.equal(compact(fn(scene, legacy)),
      `fn${legacy}(ro:vec3f,rd:vec3f,skipRing:f32)->Hit{return${result}(ro,rd,skipRing).hit;}`);
  }
});

test('both actual glass preparation paths reuse returned roots without scalar requery or math changes', () => {
  for (const [name, result, origin, direction, hitStatement, oldStatement] of [
    ['glassTransmissionPrepare', 'behindTrace', 'exitRo', 'exitDir',
      'let behind = behindTrace.hit;', 'let behind = resolveSceneHit(exitRo, exitDir, 1.0);'],
    ['composeGlassColor', 'reflectionTrace', 'reflOrigin', 'reflDir',
      'reflHit = reflectionTrace.hit;', 'reflHit = resolveSceneHit(reflOrigin, reflDir, 1.0);'],
  ]) {
    const actual = fn(shading, name);
    const query = `let ${result} = traceSceneResult(${origin}, ${direction}, 1.0);`;
    assert.ok(actual.includes(query));
    assert.ok(actual.includes(hitStatement));
    assert.equal((actual.match(/\.bodyDistance/g) || []).length, 1);
    assert.doesNotMatch(actual, /intersectGravityBody\w*\(/);
    const projected = actual.replace(query, '').replace(hitStatement, oldStatement)
      .replace(`${result}.bodyDistance`, `intersectGravityBody(${origin}, ${direction})`);
    assert.equal(compact(projected), compact(fn(baseline.shading, name)), name);
  }
});

test('actual body solver and scene admission retain hit, miss, occluder and radius 0.75 witness', () => {
  const source = ray.createRayIntersectionsWGSL();
  const solver = fn(source, 'intersectGravityBodyHit');
  const body = solver.slice(solver.indexOf('{')).replace('var out: GravityBodyHit;', 'var out = {};');
  const admission = fn(scene, 'traceOpaqueSceneResult').match(/if \((tBody > 0\.0[^\n]+)\) \{/);
  assert.ok(admission);
  const admits = new Function('tBody', 'uGravityBodyRadius', 'hit', `return ${admission[1]};`);
  for (const [radius, root, foreground, expected] of [
    [10, 1, -1, true], [10, -1, -1, false], [0.75, 1, -1, false],
    [10, 1, 0.25, false],
  ]) {
    const scope = {
      uGravityBodyRadius: () => radius,
      intersectGravityBodyShellRange: () => ({ x: root, y: root }),
      gravityBodySphereRootMasked: () => false, terrainExplicitRayMinT: () => 0.01,
      intersectTerrainPatch: () => ({ x: -1, yzw: [0, 1, 0] }), vec3f: (...x) => x,
    };
    vm.runInNewContext(`result = (function(ro, rd) ${body})(0, 1);`, scope);
    assert.equal(scope.result.t, root);
    assert.equal(admits(root, () => radius, { t: foreground }), expected);
    // A scene MISS or closer object must not replace the independently returned root.
    if (radius === 0.75) assert.equal(scope.result.t, 1);
  }
});

test('actual clear, wet and relief Glass/Direct/Specular modules validate with Naga (not GPU)', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  for (const [profile, options] of [
    ['clear', { primaryWater: false, globalRelief: false }],
    ['wet', { primaryWater: true, globalRelief: false }],
    ['relief', { primaryWater: true, globalRelief: true }],
  ]) for (const pass of ['glass', 'direct', 'specular']) {
    const source = manifest.buildRayPassWGSL(ray, pass, {
      maxSpheres: 32, worldGeometry: true, cloudTransport: false, ...options,
    });
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: source, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${profile}/${pass}: ${result.stdout}${result.stderr}`);
  }
});
