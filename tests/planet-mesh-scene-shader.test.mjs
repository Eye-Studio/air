import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { createTriangleBvhQueryWGSL } from '../shaders/webgpu/triangle-bvh-query.mjs';
import { createPlanetMeshRaySceneWGSL } from '../shaders/webgpu/planet-mesh-ray-scene.mjs';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-character.js', import.meta.url), 'utf8'), scope);
const canonical = scope.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
function definition(source, name) {
  const start = source.indexOf(`fn ${name}(`), open = source.indexOf('{', start);
  assert.ok(start >= 0 && open > start);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0);
  return source.slice(start, end);
}
const projected = (source, queryName, bufferName) => createTriangleBvhQueryWGSL(source, { queryName, bufferName });

test('BLAS predicate and traversal are exactly the shared canonical generator output', () => {
  const scene = createPlanetMeshRaySceneWGSL(canonical);
  const leaf = projected(canonical, 'planetMeshLeafQuery', 'planetRayGeometry');
  assert.equal(definition(scene, 'planetMeshLeafQueryTriangle'), definition(leaf, 'planetMeshLeafQueryTriangle'));
  assert.equal(definition(scene, 'planetMeshLeafQuery'), definition(leaf, 'planetMeshLeafQuery'));
  assert.equal(definition(scene, 'planetMeshLeafQueryTriangle').replace('planetMeshLeafQueryTriangle', 'intersectTriangle'),
    definition(canonical, 'intersectTriangle'));
});

test('TLAS traversal differs only in explicit rebased chunk primitive and structured result bookkeeping', () => {
  const scene = createPlanetMeshRaySceneWGSL(canonical);
  let restored = definition(scene, 'planetMeshTopQuery');
  const chunks = `      let m = tri * 8;
      let offset = vec3f(planetRayDescriptors[m], planetRayDescriptors[m+1], planetRayDescriptors[m+2]);
      // Rebase far rays near the conservative chunk entry before computing
      // triangle barycentrics. FMA avoids subtracting large rounded products.
      let guard = max(0.01, abs(near) * 0.000003814697265625);
      let shift = max(0.0, near - guard);
      let localOrigin = fma(rd, vec3f(shift), ro - offset);
      let localHit = planetMeshLeafQuery(localOrigin, rd, best - shift,
        i32(planetRayDescriptors[m+3]), i32(planetRayDescriptors[m+4]), stopOnHit);
      let hit = vec4f(select(-1.0, localHit.x + shift, localHit.x > 0.0), localHit.yzw);`;
  const triangles = `      let t = triBase + tri * 16;
      let a = vec3f(planetRayNodes[t], planetRayNodes[t+1], planetRayNodes[t+2]);
      let c = vec3f(planetRayNodes[t+3], planetRayNodes[t+4], planetRayNodes[t+5]);
      let d = vec3f(planetRayNodes[t+6], planetRayNodes[t+7], planetRayNodes[t+8]);
      let hit = planetMeshTopQueryTriangle(ro, rd, a, c, d);`;
  for (const [before, after] of [
    ['stopOnHit: bool) -> PlanetMeshSceneHit', 'stopOnHit: bool) -> vec4f'],
    ['  var bestInfo = PlanetMeshSceneHit(vec4f(-1.0, 0.0, 0.0, -1.0), -1);', '  var bestInfo = vec4f(-1.0, 0.0, 0.0, -1.0);'],
    [chunks, triangles],
    ['if (stopOnHit) { return PlanetMeshSceneHit(hit, tri); }', 'if (stopOnHit) { return vec4f(hit.xyz, f32(tri)); }'],
    ['        bestInfo = PlanetMeshSceneHit(hit, tri);', '        bestInfo = vec4f(hit.xyz, f32(tri));'],
  ]) {
    assert.equal(restored.split(before).length, 2);
    restored = restored.replace(before, after);
  }
  assert.equal(restored, definition(projected(canonical, 'planetMeshTopQuery', 'planetRayNodes'), 'planetMeshTopQuery'));
  assert.match(definition(scene, 'planetMeshSceneQuery'), /planetMeshTopQuery\(ro, rd, maxDist, nodes, nodes \* 8, stopOnHit\)/);
  assert.doesNotMatch(scene, /planetMeshTopQueryTriangle/);
});

test('rebase retains finite endpoint, strict nearest comparison, leaf self-hit gate and miss sentinel', () => {
  const source = createPlanetMeshRaySceneWGSL(canonical);
  const top = definition(source, 'planetMeshTopQuery');
  const factor = Number(top.match(/abs\(near\) \* ([0-9.]+)/)?.[1]);
  assert.equal(factor, 32 * 2 ** -23);
  assert.match(top, /let localOrigin = fma\(rd, vec3f\(shift\), ro - offset\);/);
  assert.match(top, /planetMeshLeafQuery\(localOrigin, rd, best - shift,/);
  assert.match(top, /select\(-1\.0, localHit\.x \+ shift, localHit\.x > 0\.0\), localHit\.yzw/);
  assert.match(top, /if \(hit\.x > 0\.0 && hit\.x < best\)/);
  assert.match(definition(source, 'planetMeshLeafQueryTriangle'), /if \(t <= 0\.001\)/);
  // Algebraic protocol check only, not CPU emulation of GPU FMA rounding.
  for (const [near, best] of [[.001, 1], [1, 2], [19000000, 19000001]]) {
    const guard = Math.max(.01, Math.abs(near) * factor), shift = Math.max(0, near - guard);
    assert.ok(shift >= 0 && shift < near);
    assert.ok(best - shift > 0);
    assert.equal((best - shift) + shift, best, 'leaf finite endpoint maps to original endpoint');
  }
});

test('both levels preserve canonical slab changes without adding unrelated character dependencies', () => {
  const changed = canonical.replace('let parallel = abs(rd) < vec3f(1e-20);', 'let parallel = abs(rd) < vec3f(2e-20);');
  const scene = createPlanetMeshRaySceneWGSL(changed);
  for (const name of ['planetMeshTopQuery', 'planetMeshLeafQuery']) {
    assert.match(definition(scene, name), /let parallel = abs\(rd\) < vec3f\(2e-20\);/);
  }
  assert.deepEqual([...scene.matchAll(/\bfn\s+(\w+)\(/g)].map(m => m[1]),
    ['planetMeshLeafQueryTriangle', 'planetMeshLeafQuery', 'planetMeshTopQuery', 'planetMeshSceneQuery']);
  assert.doesNotMatch(scene, /\b(?:character\w*|texture\w*|sampler|uniform|Hit)\b|\bu\s*\./);
});

test('missing or duplicate canonical functions and changed projection anchors reject', () => {
  for (const name of ['intersectTriangle', 'characterBvhQuery']) {
    const body = definition(canonical, name);
    assert.throws(() => createPlanetMeshRaySceneWGSL(canonical.replace(body, '')), /canonical function/);
    assert.throws(() => createPlanetMeshRaySceneWGSL(canonical + '\n' + body), /canonical function/);
  }
  const primitiveStart = canonical.indexOf('      let t = triBase + tri * 16;');
  const primitiveEnd = canonical.indexOf('      let hit = intersectTriangle(ro, rd, a, c, d);', primitiveStart)
    + '      let hit = intersectTriangle(ro, rd, a, c, d);'.length;
  for (const anchor of ['stopOnHit: bool) -> f32', '  var found = false;',
    'if (stopOnHit) { return hit.x; }', '        found = true;', '  return select(-1.0, best, found);',
    canonical.slice(primitiveStart, primitiveEnd)]) {
    assert.equal(canonical.split(anchor).length, 2);
    assert.throws(() => createPlanetMeshRaySceneWGSL(canonical.replace(anchor, '/* removed anchor */')), /anchor/);
    assert.throws(() => createPlanetMeshRaySceneWGSL(canonical.replace(anchor, anchor + '\n' + anchor)), /anchor/);
  }
  for (const bad of [null, undefined, 1, {}]) assert.throws(() => createPlanetMeshRaySceneWGSL(bad), /Canonical triangle source/);
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('minimal complete TLAS/BLAS storage wrapper passes Naga, not GPU execution', { skip: !existsSync(validator) }, () => {
  const shader = `
@group(0) @binding(0) var<storage, read> planetRayNodes: array<f32>;
@group(0) @binding(1) var<storage, read> planetRayDescriptors: array<f32>;
@group(0) @binding(2) var<storage, read> planetRayGeometry: array<f32>;
@group(0) @binding(3) var<storage, read_write> results: array<vec4f>;
${createPlanetMeshRaySceneWGSL(canonical)}
@compute @workgroup_size(1) fn main() {
  let nearest = planetMeshSceneQuery(vec3f(0.0), vec3f(0.0, 0.0, -1.0), 10.0, 1, false);
  let first = planetMeshSceneQuery(vec3f(0.0), vec3f(1.0, 0.0, 0.0), 10.0, 1, true);
  results[0] = nearest.surface;
  results[1] = vec4f(f32(nearest.chunk), f32(first.chunk), first.surface.x, 1.0);
}`;
  const result = spawnSync(validator, [], { input: shader, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('documents guard limit: an extra primitive line outside the complete anchor is retained', () => {
  const line = '      let t = triBase + tri * 16;';
  const changed = canonical.replace(line, line + '\n' + line);
  const top = definition(createPlanetMeshRaySceneWGSL(changed), 'planetMeshTopQuery');
  assert.ok(top.includes(line), 'full-block anchor does not reject a neighboring duplicate line');
  assert.match(top, /let localHit = planetMeshLeafQuery/);
});
