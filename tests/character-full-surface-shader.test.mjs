import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const characterJs = readFileSync(new URL('../shaders/webgpu/ray-character.js', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(characterJs, { window });
const shared = window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();

function fn(name) {
  const start = shared.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  const next = shared.indexOf('\nfn ', start + 3);
  return shared.slice(start, next < 0 ? shared.length : next);
}

const { source } = await loadRayTransport('direct');

test('factored surface helper preserves every original material/normal expression', () => {
  const original=readFileSync(new URL('./fixtures/character-before-full-surface.wgsl',import.meta.url),'utf8');
  const start=original.indexOf('      let w = 1.0 - triHit.y - triHit.z;');
  const end=original.indexOf('      hit.sphereId = -1.0;',start)+'      hit.sphereId = -1.0;'.length;
  const oldBody=original.slice(start,end)
    .replace(/      let uv[012] = charTriUv\(i, [012]\);\r?\n/g,'')
    .replaceAll('triHit.x','t').replaceAll('triHit.y','baryU').replaceAll('triHit.z','baryV');
  const helper=fn('characterSurfaceHitFromTriangle');
  const current=helper.slice(helper.indexOf('  let w ='),helper.indexOf('  return hit;'));
  assert.equal(current.replace(/\s+/g,''),oldBody.replace(/\s+/g,''));
  const oldQuery=original.slice(original.indexOf('fn characterBvhQuery('),original.indexOf('fn characterBvhHit('));
  assert.equal(fn('characterBvhQuery').replace(/\/\/[^\n]*/g,'').replace(/\s+/g,''),oldQuery.trim().replace(/\s+/g,''));
});

test('characterBvhQuery f32 stays first; QA extract still reaches characterShadowHitDistance', () => {
  const queryAt = shared.indexOf('fn characterBvhQuery(');
  const detailedAt = shared.indexOf('fn characterBvhQueryDetailed(');
  const hitAt = shared.indexOf('fn characterBvhHit(');
  const shadowAt = shared.indexOf('fn characterShadowHitDistance(');
  assert.ok(queryAt >= 0 && detailedAt > queryAt && hitAt > detailedAt && shadowAt > hitAt);
  assert.match(fn('characterBvhQuery'), /-> f32 \{/);
  assert.match(fn('characterBvhQuery'), /if \(stopOnHit\) \{ return hit\.x; \}/);
  assert.match(fn('characterBvhQuery'), /return select\(-1\.0, best, found\);/);
  const extract = shared.slice(queryAt, shadowAt);
  assert.ok(extract.includes('fn characterBvhQuery('));
  assert.ok(extract.includes('fn characterBvhQueryDetailed('));
  assert.ok(extract.includes('fn characterBvhHit('));
  assert.doesNotMatch(extract, /fn characterShadowHitDistance/);
});

test('detailed BVH query returns vec4f(t,baryU,baryV,triangleId) with identical traversal/stopOnHit', () => {
  const detailed = fn('characterBvhQueryDetailed');
  assert.match(detailed, /-> vec4f \{/);
  assert.match(detailed, /triBase - nodes \* 8 \+ node \* 8/);
  assert.match(detailed, /var near = 0\.001;/);
  assert.match(detailed, /var far = best;/);
  assert.match(detailed, /abs\(rd\[axis\]\) < 1e-20/);
  assert.match(detailed, /node = i32\(characterTris\[b \+ 3\]\);/);
  assert.match(detailed, /let t = triBase \+ tri \* 16;/);
  assert.match(detailed, /let hit = intersectTriangle\(ro, rd, a, c, d\);/);
  assert.match(detailed, /if \(hit\.x > 0\.0 && hit\.x < best\) \{/);
  assert.match(detailed, /if \(stopOnHit\) \{ return vec4f\(hit\.x, hit\.y, hit\.z, f32\(tri\)\); \}/);
  assert.match(detailed, /bestU = hit\.y;/);
  assert.match(detailed, /bestV = hit\.z;/);
  assert.match(detailed, /bestTri = tri;/);
  assert.match(detailed, /return select\(vec4f\(-1\.0, 0\.0, 0\.0, -1\.0\), vec4f\(best, bestU, bestV, f32\(bestTri\)\), found\);/);
});

test('shadow distance/any-hit callers keep characterBvhQuery; Hit ABI unchanged', () => {
  assert.match(fn('characterBvhHit'), /return characterBvhQuery\(ro, rd, maxDist, nodes, triBase, false\);/);
  assert.doesNotMatch(fn('characterBvhHit'), /characterBvhQueryDetailed/);
  assert.match(fn('characterShadowHitDistance'), /return characterBvhHit\(ro, rd, maxDist,/);
  assert.match(fn('characterShadowBlocked'), /characterBvhQuery\([^\n]+, true\) > 0\.0;/);
  assert.doesNotMatch(fn('characterShadowBlocked'), /characterBvhQueryDetailed/);
  assert.doesNotMatch(characterJs, /struct Hit/);
  assert.match(source, /fn characterBvhQueryDetailed/);
  assert.match(source, /fn characterSurfaceHitFromTriangle/);
});

test('traceCharacter full-surface opt-in uses both sentinels, absolute tri base, shared materials', () => {
  const trace = fn('traceCharacter');
  assert.match(trace, /if \(u\.characterParams\.x < -0\.5\) \{/);
  assert.match(trace, /if \(u\.labMaterialParams\.z < -0\.5\) \{/);
  assert.match(trace, /characterBvhQueryDetailed\(ro, rd, 1e30, i32\(-u\.labMaterialParams\.z\), i32\(u\.labMaterialParams\.w\), false\)/);
  assert.match(trace, /let base = i32\(u\.labMaterialParams\.w\) \+ tri \* 16;/);
  assert.match(trace, /characterSurfaceHitFromTriangle\(rd, q\.x, q\.y, q\.z,/);
  const fullGate = trace.indexOf('u.characterParams.x < -0.5');
  const missReturn = trace.indexOf('return hit;', fullGate);
  const legacyCount = trace.indexOf('let count = characterTriCount();');
  assert.ok(fullGate >= 0 && missReturn > fullGate && legacyCount > missReturn);
  assert.match(trace, /for \(var i = 0; i < count; i = i \+ 1\)/);
  assert.match(trace, /hit = characterSurfaceHitFromTriangle\(rd, triHit\.x, triHit\.y, triHit\.z,/);
  const material = fn('characterSurfaceHitFromTriangle');
  assert.match(material, /mix\(0\.03, 0\.04, visorMask\)/);
  assert.match(material, /seamShade/);
  assert.match(material, /applyCharacterNormal/);
  assert.match(material, /hit\.isCharacter = 1\.0;/);
  assert.equal((shared.match(/mix\(0\.03, 0\.04, visorMask\)/g) || []).length, 1);
});
