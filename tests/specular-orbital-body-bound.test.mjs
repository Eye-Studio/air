import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bodyQueryBeforeLocals } from '../rhi/specular-body-query-order.mjs';
import { orbitalBodyBoundExpand, ORBITAL_BODY_BOUND_GUARD } from '../rhi/specular-orbital-body-bound.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const file = (await loadRayTransport('specular')).ray.createRaySceneWGSL();
const begin = file.indexOf('fn traceOpaqueSceneResult('), end = file.indexOf('\n}\n', begin) + 2;
const scene = file.slice(begin, end);
const intersections = readFileSync(new URL('../shaders/webgpu/ray-intersections.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const torusStart = intersections.indexOf('fn intersectOrbitalTorus(');
const torus = intersections.slice(torusStart, intersections.indexOf('\n}\n', torusStart) + 2);
test('body-informed guard preserves every surviving ring bracket and original hit ownership', () => {
  const source = torus + '\nfn before(){}\n' + scene + '\nfn after(){}';
  const changed = orbitalBodyBoundExpand(source);
  const cloneEnd = changed.indexOf('\n}\n') + 2;
  const clone = changed.slice(0, cloneEnd);
  assert.equal(clone.replace('fn intersectOrbitalTorusBeforeBody(ro: vec3f, rd: vec3f, bodyT: f32)',
    'fn intersectOrbitalTorus(ro: vec3f, rd: vec3f)').replace(ORBITAL_BODY_BOUND_GUARD, ''), torus);
  const reversed = changed.slice(cloneEnd + 1).replace(
    '    let tRing = intersectOrbitalTorusBeforeBody(ro, rd, bodyHit.t);',
    '    let tRing = intersectOrbitalTube(ro, rd);');
  assert.equal(reversed, bodyQueryBeforeLocals(source));
  assert.equal(changed.slice(changed.indexOf('  let tBody = bodyHit.t;')), source.slice(source.indexOf('  let tBody = bodyHit.t;')));
  assert.match(changed, /tHoop < hit\.t/); assert.match(changed, /tRing < hit\.t/);
  assert.match(changed, /let bodyHit = intersectGravityBodyHit\(ro, rd\);\n  var hit/);
  assert.doesNotMatch(changed, /min\(.*bodyHit\.t/);
  assert.match(clone, /limits\.x > bodyT/);
  assert.throws(() => orbitalBodyBoundExpand(changed));
});
test('guard rejects drifted, duplicate, missing and already reordered sources', () => {
  for (const source of ['', torus + scene + scene, torus + scene.replace('tBody < hit.t', 'tBody <= hit.t'),
    torus + scene.replace('skipRing < 0.5', 'skipRing < 0.6'), torus + bodyQueryBeforeLocals(scene),
    scene, torus + torus + scene, torus.replace('limits.x > limits.y', 'limits.x >= limits.y') + scene])
    assert.throws(() => orbitalBodyBoundExpand(source));
});
