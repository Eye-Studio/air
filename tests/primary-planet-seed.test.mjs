import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createPrimaryPlanetSeedWGSL as seed, registerPrimaryPlanetSeed } from '../shaders/webgpu/primary-planet-seed.mjs';

const { ray, manifest, window: host } = await loadRayTransport('specular');
const options = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  reliefSourceCapability: 'full', primaryWater: true, cloudTransport: false };
const canonical = manifest.buildRayPassWGSL(ray, 'trace', options);
const candidate = seed(canonical);

test('manifest uses seeded primary trace only by explicit compatible opt-in', () => {
  assert.equal(manifest.buildRayPassWGSL(ray, 'trace', { ...options, primaryPlanetSeed: false }), canonical);
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...options, primaryPlanetSeed: true }), /generator missing/);
  registerPrimaryPlanetSeed(host);
  const assembled = manifest.buildRayPassWGSL(ray, 'trace', { ...options, primaryPlanetSeed: true });
  assert.match(assembled, /primaryPlanetSeedBodyHit/);
  assert.match(assembled, /storePrimaryHit\(pixel, hit\)/);
  for (const patch of [{ primaryPlanetSeed: 1 }, { worldGeometry: false }, { globalRelief: false }, { planetMeshAggregate: true }])
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...options, primaryPlanetSeed: true, ...patch }), /Primary planet seed/);
  for (const pass of ['direct', 'glass', 'specular', 'atmosphere'])
    assert.throws(() => manifest.buildRayPassWGSL(ray, pass, { ...options, primaryPlanetSeed: true }), /canonical world trace/);
});

test('registration is idempotent and rejects conflicting owners', () => {
  const target = {};
  assert.equal(registerPrimaryPlanetSeed(target), registerPrimaryPlanetSeed(target));
  assert.throws(() => registerPrimaryPlanetSeed(null), /target/);
  assert.throws(() => registerPrimaryPlanetSeed({ EnginePrimaryPlanetSeed: {} }), /Conflicting/);
});

test('alternate group expressions cannot alias the reserved seed group', () => {
  for (const group of ['2u', '0x2', '1 + 1', '/* comment */2', '3'])
    assert.throws(() => seed(canonical + '\n@group(' + group + ') @binding(0) var occupied: texture_2d<f32>;'), /layout/);
});

function definition(source, name) {
  const marker = 'fn ' + name + '(';
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  assert.ok(start >= 0 && open > start, name);
  assert.equal(source.indexOf(marker, start + marker.length), -1, 'unique ' + name);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, 'balanced ' + name);
  return source.slice(start, end);
}

const fnNames = source => [...source.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const tailMarker = '  let terrainMinT = terrainExplicitRayMinT(ro);';
const entryAnchor = 'let hit = traceScene(camPos, rd);';
const seededEntry = 'let hit = tracePrimarySceneResult(camPos, rd, 0.0, primaryPlanetSeedBodyHit(camPos, rd, pixel)).hit;';

test('real full-relief trace retains every canonical function except primary entry', () => {
  assert.match(canonical, /fn intersectGlobalRelief\(/);
  assert.match(canonical, /fn globalReliefNormal\(/);
  for (const name of fnNames(canonical)) {
    if (name !== 'traceMain') assert.equal(definition(candidate, name), definition(canonical, name), name);
  }
  assert.deepEqual(fnNames(candidate).filter(n => !fnNames(canonical).includes(n)),
    ['primaryPlanetSeedBodyHit', 'tracePrimaryOpaqueSceneResult', 'tracePrimarySceneResult']);
});

test('only traceMain selects seed; canonical wrappers and secondary scene calls are unchanged', () => {
  assert.equal(definition(candidate, 'traceMain').replace(seededEntry, entryAnchor), definition(canonical, 'traceMain'));
  const retained = candidate.slice(0, canonical.length + seededEntry.length - entryAnchor.length);
  assert.equal(retained.replace(seededEntry, entryAnchor), canonical);
  assert.equal((candidate.match(/primaryPlanetSeedBodyHit\(/g) ?? []).length, 2, 'one definition and one primary caller');
  assert.equal((candidate.match(/tracePrimarySceneResult\(/g) ?? []).length, 2);
  for (const name of ['traceScene', 'traceSceneEx']) {
    assert.equal(definition(candidate, name), definition(canonical, name));
  }
});

test('opaque clone preserves exact object/character/ring/material competition', () => {
  const clone = definition(candidate, 'tracePrimaryOpaqueSceneResult');
  const restored = clone.replace('fn tracePrimaryOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32, seededBody: GravityBodyHit)',
    'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)')
    .replace('let bodyHit = seededBody;', 'let bodyHit = intersectGravityBodyHit(ro, rd);');
  assert.equal(restored, definition(canonical, 'traceOpaqueSceneResult'));
  for (const witness of ['sphereCount()', 'boxCount()', 'lineLightCount()', 'traceCharacter(ro, rd)',
    'intersectOrbitalHoops(ro, rd)', 'intersectOrbitalTube(ro, rd)', 'sampleGroundTexture(bodyN, photoFootprint)',
    'hit.normal = select(bodyN, bodyHit.normal, bodyHit.isTerrain > 0.5);', 'return SceneTraceResult(hit, tBody);']) {
    assert.ok(clone.includes(witness), witness);
  }
});

test('water clone preserves exact nearest-hit predicate, material and bodyDistance', () => {
  const clone = definition(candidate, 'tracePrimarySceneResult');
  assert.equal(clone.replace('fn tracePrimarySceneResult(ro: vec3f, rd: vec3f, skipRing: f32, seededBody: GravityBodyHit)',
    'fn traceSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)')
    .replace('tracePrimaryOpaqueSceneResult(ro, rd, skipRing, seededBody)', 'traceOpaqueSceneResult(ro, rd, skipRing)'),
  definition(canonical, 'traceSceneResult'));
  assert.match(clone, /water\.x > 0\.0 && \(hit\.t < 0\.0 \|\| water\.x < hit\.t\)/);
  assert.match(clone, /hit\.roughness = waterSurface\[5\];/);
  assert.match(clone, /return SceneTraceResult\(hit, opaque\.bodyDistance\);/);
});

test('sampled group2 seed is distance-only authority; exact canonical local tail and relief normal survive', () => {
  assert.equal((candidate.match(/@group\(2\) @binding\(0\) var primaryPlanetSeedTexture: texture_2d<f32>;/g) ?? []).length, 1);
  const body = definition(candidate, 'primaryPlanetSeedBodyHit');
  const old = definition(canonical, 'intersectGravityBodyHit');
  assert.equal(body.slice(body.indexOf(tailMarker)), old.slice(old.indexOf(tailMarker)));
  assert.match(body, /let sphereT = seed\.w;/);
  assert.match(body, /let globalNormal = globalReliefNormal\(ro \+ rd \* sphereT\);/);
  assert.doesNotMatch(body, /normalize\(seed|out\.normal = seed/);
  assert.equal((body.match(/seed\.xyz/g) ?? []).length, 1, 'xyz used only by finite-data guard');
  assert.match(body, /textureLoad\(primaryPlanetSeedTexture, pixel, 0\)/);
});

test('uncovered, out-of-range, disabled, mismatched and masked seeds fall back, never become sky', () => {
  const body = definition(candidate, 'primaryPlanetSeedBodyHit');
  for (const guard of ['!globalReliefEnabled()', 'uGravityBodyRadius() < 1.0',
    'any(pixel < vec2i(0))', 'any(vec2u(pixel) >= dims)', 'any(dims != textureDimensions(gbufHit0))',
    'seed.w > 0.01 && seed.w <= 1.0e12 && all(abs(seed.xyz) < vec3f(1.0e30))',
    'gravityBodySphereRootMasked(ro, rd, seed.w)']) assert.ok(body.includes(guard), guard);
  assert.equal((body.match(/return intersectGravityBodyHit\(ro, rd\);/g) ?? []).length, 3);
  assert.ok(body.indexOf('any(dims !=') < body.indexOf('let seed = textureLoad'));
  assert.ok(body.indexOf('gravityBodySphereRootMasked') < body.indexOf('let globalNormal'));
  assert.doesNotMatch(body, /return makeHit|out\.t = -1/);
});

test('rejects non-string, non-relief, non-trace and repeated transform inputs', () => {
  for (const bad of [null, undefined, false, 1, {}, [], new String(canonical)]) assert.throws(() => seed(bad), /source/);
  assert.throws(() => seed(manifest.buildRayPassWGSL(ray, 'trace', { ...options, globalRelief: false })));
  assert.throws(() => seed(manifest.buildRayPassWGSL(ray, 'specular', options)));
  assert.throws(() => seed(candidate), /capability\/layout/);
});

for (const name of ['intersectGravityBodyHit', 'traceOpaqueSceneResult', 'traceSceneResult', 'traceMain']) {
  test('rejects missing or duplicated canonical ' + name, () => {
    const block = definition(canonical, name);
    assert.throws(() => seed(canonical.replace(block, '')), /definition/);
    assert.throws(() => seed(canonical + '\n' + block), /definition/);
  });
}

for (const anchor of [entryAnchor, 'let bodyHit = intersectGravityBodyHit(ro, rd);',
  'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)',
  'fn traceSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)']) {
  test('rejects missing or repeated clone anchor ' + anchor, () => {
    assert.throws(() => seed(canonical.replace(anchor, '/* missing */')), /anchor|definition/);
    assert.throws(() => seed(canonical.replace(anchor, anchor + '\n' + anchor)), /anchor|definition/);
  });
}

test('rejects lost canonical tail and normal anchors and unbalanced entry', () => {
  for (const anchor of [tailMarker, 'var isTerrain = select(0.0, 1.0, usesGlobalRelief);', 'var n = globalNormal;']) {
    assert.throws(() => seed(canonical.replace(anchor, '/* missing */')), /canonical body tail/);
  }
  const entry = definition(canonical, 'traceMain');
  assert.throws(() => seed(canonical.replace(entry, entry.slice(0, -1))), /braces/);
});

test('scene caller anchor must occur exactly once inside the scene clone', () => {
  const scene = definition(canonical, 'traceSceneResult');
  const anchor = 'traceOpaqueSceneResult(ro, rd, skipRing)';
  for (const changed of [scene.replace(anchor, 'missingOpaque(ro, rd, skipRing)'),
    scene.replace(anchor, anchor + '; let duplicate = ' + anchor)]) {
    assert.throws(() => seed(canonical.replace(scene, changed)), /anchor/);
  }
});

test('actual preserved local tail handles nearer/tied/farther/threshold terrain without replacing relief normal', () => {
  const body = definition(candidate, 'primaryPlanetSeedBodyHit');
  // Execute the actual scalar tail; this is control-flow evidence, not GPU f32 math.
  const tail = body.slice(body.indexOf(tailMarker), -1).replace(/\bvar\b/g, 'let');
  const run = new Function('sphereT', 'terrainDistance', 'minimum',
    'let out = {}, ro = [], rd = [], usesGlobalRelief = true, globalNormal = [1,0,0];\n'
    + 'const terrainExplicitRayMinT = () => minimum;\n'
    + 'const intersectTerrainPatch = () => ({x: terrainDistance, yzw: [0,1,0]});\n'
    + 'const select = (a,b,c) => c ? b : a;\n' + tail);
  for (const [terrainDistance, minimum, expectedT, normal] of [
    [2, .01, 2, [0, 1, 0]], [4, .01, 4, [1, 0, 0]],
    [8, .01, 4, [1, 0, 0]], [-1, .01, 4, [1, 0, 0]], [.01, .01, 4, [1, 0, 0]],
  ]) assert.deepEqual(run(4, terrainDistance, minimum), { t: expectedT, isTerrain: 1, normal });
});

for (const attributes of ['@group(2) @binding(0)', '@group( 2 ) @binding( 0 )', '@binding(0) @group(2)']) {
  test('rejects occupied sampled seed binding: ' + attributes, () => {
    assert.throws(() => seed(canonical + '\n' + attributes + ' var occupied: texture_2d<f32>;'), /capability\/layout/);
  });
}

for (const name of ['primaryPlanetSeedBodyHit', 'tracePrimaryOpaqueSceneResult', 'tracePrimarySceneResult']) {
  test('rejects pre-existing generated function name ' + name, () => {
    assert.throws(() => seed(canonical + '\nfn ' + name + '() {}'), /definition|capability|collision/);
  });
}

const validator = process.env.AIR_WGSL_VALIDATOR
  || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('existing Naga executor validates complete canonical and seeded trace (no GPU)', { skip: !existsSync(validator) }, () => {
  registerPrimaryPlanetSeed(host);
  for (const source of [canonical, candidate, manifest.buildRayPassWGSL(ray, 'trace', { ...options, primaryPlanetSeed: true })]) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
