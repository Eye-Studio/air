import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createBoundedSecondaryTerrainWGSL } from '../tools/research/bounded-secondary-terrain.mjs';

const h = await loadRayTransport('glass');
const { functionRange, selectStageModuleSource } = h.window.EngineWgslModuleSelector;
const capabilities = { worldGeometry: true, primaryWater: false, orbitalGeometry: false, globalRelief: false };
const params = { ...capabilities, maxSpheres: 31, cloudTransport: false, lineLighting: false,
  pointDiffuseSky: true, physicalIndirect: true, pruneStageFunctions: false };
const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', params);
const options = { canonical, capabilities, functionRange, selectStageModuleSource };
const fn = (source, name) => functionRange(source, name).text;
const assembled = () => createBoundedSecondaryTerrainWGSL({ ...options, selectStageModuleSource: source => source });

test('actual canonical stage selects bounded secondary candidate without mutating defaults', () => {
  const code = createBoundedSecondaryTerrainWGSL(options);
  assert.match(code, /fn indirectMain\(/);
  for (const name of ['traceBoundedSecondarySceneHit', 'traceBoundedSecondaryOpaqueHit', 'intersectBoundedSecondaryGravityBodyHit']) {
    assert.match(code, new RegExp('fn ' + name + '\\('));
  }
  assert.equal(h.manifest.buildRayPassWGSL(h.ray, 'indirect', params), canonical);
  const source = assembled();
  for (const [, name] of canonical.matchAll(/\bfn (\w+)\(/g)) {
    if (name === 'pathIndirect') continue;
    assert.equal(fn(source, name), fn(canonical, name), name);
  }
  assert.equal(fn(source, 'pathIndirect'), fn(canonical, 'pathIndirect').replace(
    'let h = traceScene(sampleRo, sampleDir);', 'let h = traceBoundedSecondarySceneHit(sampleRo, sampleDir, 0.0);'));
});

test('bounded body is exact clone except signature, inclusive sphere caps and original terrain bound', () => {
  const source = assembled();
  const body = fn(source, 'intersectBoundedSecondaryGravityBodyHit');
  const reversed = body.replace('fn intersectBoundedSecondaryGravityBodyHit(ro: vec3f, rd: vec3f, maxDistance: f32)',
    'fn intersectGravityBodyHit(ro: vec3f, rd: vec3f)')
    .replace(' && range.x <= maxDistance', '').replace(' && range.y <= maxDistance', '')
    .replace('min(maxDistance, 1.0e12)', '1.0e12');
  assert.equal(reversed, fn(canonical, 'intersectGravityBodyHit'));
  assert.match(body, /range.x > 0.01 && range.x <= maxDistance/);
  assert.match(body, /range.y > 0.01 && range.y <= maxDistance/);
  assert.match(body, /intersectTerrainPatch\(ro, rd, terrainMinT, min\(maxDistance, 1.0e12\)\)/);
});

test('opaque helper bounds only known positive winners and retains all primitive/material/tie logic', () => {
  const body = fn(assembled(), 'traceBoundedSecondaryOpaqueHit');
  const dispatch = `  var bodyHit: GravityBodyHit;
  if (hit.t > 0.0) {
    bodyHit = intersectBoundedSecondaryGravityBodyHit(ro, rd, hit.t);
  } else {
    bodyHit = intersectGravityBodyHit(ro, rd);
  }`;
  assert.ok(body.includes(dispatch));
  assert.equal(body.replace('fn traceBoundedSecondaryOpaqueHit(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit',
    'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult')
    .replace(dispatch, '  let bodyHit = intersectGravityBodyHit(ro, rd);')
    .replace('return hit;', 'return SceneTraceResult(hit, tBody);'), fn(canonical, 'traceOpaqueSceneResult'));
  assert.match(body, /hit.t < 0.0 \|\| tBody < hit.t/);
  assert.match(body, /traceCharacter\(ro, rd\)/);
  assert.match(body, /applyLabBoxMaterial\(&hit, pos, boxes\[i\]\)/);
});

test('scene helper preserves runtime water winner and material assignments exactly', () => {
  const body = fn(assembled(), 'traceBoundedSecondarySceneHit');
  assert.equal(body.replace('fn traceBoundedSecondarySceneHit(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit',
    'fn traceSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult')
    .replace('  var hit = traceBoundedSecondaryOpaqueHit(ro, rd, skipRing);',
      '  let opaque = traceOpaqueSceneResult(ro, rd, skipRing);\n  var hit = opaque.hit;')
    .replace('return hit;', 'return SceneTraceResult(hit, opaque.bodyDistance);'), fn(canonical, 'traceSceneResult'));
  assert.match(body, /let water = intersectWaterSurface\(ro, rd\)/);
});

test('custom probe root retains full primary bodyDistance and both secondary trace choices', () => {
  const source = canonical + `
@compute @workgroup_size(1) fn compareSecondaryMain(){
 let exact=traceScene(vec3f(0.0),vec3f(0.0,1.0,0.0));
 let bounded=traceBoundedSecondarySceneHit(vec3f(0.0),vec3f(0.0,1.0,0.0),0.0);
}`;
  const selected = createBoundedSecondaryTerrainWGSL({ ...options, canonical: source, entryPoint: 'compareSecondaryMain' });
  assert.match(selected, /fn compareSecondaryMain\(/);
  assert.equal(fn(selected, 'traceOpaqueSceneResult'), fn(canonical, 'traceOpaqueSceneResult'));
  assert.equal(fn(selected, 'traceSceneResult'), fn(canonical, 'traceSceneResult'));
  assert.doesNotMatch(selected, /fn indirectMain\(/);
});

test('invalid capabilities and unsupported source profiles fail closed', () => {
  for (const caps of [undefined, {}, { ...capabilities, primaryWater: true }, { ...capabilities, worldGeometry: false },
    { ...capabilities, orbitalGeometry: true }, { ...capabilities, globalRelief: true }, { ...capabilities, unknown: false }]) {
    assert.throws(() => createBoundedSecondaryTerrainWGSL({ ...options, capabilities: caps }), /capabilities/);
  }
  for (const more of [{ orbitalGeometry: true }, { globalRelief: true }, { worldGeometry: false }]) {
    const bad = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { ...params, ...more });
    assert.throws(() => createBoundedSecondaryTerrainWGSL({ ...options, canonical: bad }), /source/);
  }
});

test('source drift, helper collisions, missing functions and malformed API fail closed', () => {
  for (const [before, after] of [
    ['let h = traceScene(sampleRo, sampleDir);', 'let h = traceScene(sampleRo + vec3f(1.0), sampleDir);'],
    ['range.x > 0.01 && !gravityBodySphereRootMasked', 'range.x > 0.02 && !gravityBodySphereRootMasked'],
    ['terrainMinT, 1.0e12);', 'terrainMinT, 1.0e10);'],
    ['return SceneTraceResult(hit, tBody);', 'return SceneTraceResult(hit, -1.0);'],
    ['return SceneTraceResult(hit, opaque.bodyDistance);', 'return SceneTraceResult(hit, 0.0);'],
  ]) {
    assert.ok(canonical.includes(before));
    assert.throws(() => createBoundedSecondaryTerrainWGSL({ ...options, canonical: canonical.replace(before, after) }), /anchor/);
  }
  assert.throws(() => createBoundedSecondaryTerrainWGSL({ ...options,
    canonical: canonical + '\nfn traceBoundedSecondaryOpaqueHit(){}' }), /reserved/);
  assert.throws(() => createBoundedSecondaryTerrainWGSL({ ...options, canonical: 'fn nothing(){}' }));
  for (const bad of [undefined, {}, { ...options, functionRange: null }, { ...options, entryPoint: 'bad()' }]) {
    assert.throws(() => createBoundedSecondaryTerrainWGSL(bad), /required/);
  }
  assert.throws(() => createBoundedSecondaryTerrainWGSL({ ...options, selectStageModuleSource: () => '' }), /no requested entry/);
});
