import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applySolarComposedERPSource } from '../tools/candidates/solar-composed-erp.mjs';
import { applySolarSkyBodyDirectionalSource, applySolarSkyBodyDirectionalGraph } from '../tools/candidates/solar-sky-body-directional.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, lineLighting: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const source = graph.files['specular-solar-lighting.wgsl'];
const changed = applySolarSkyBodyDirectionalGraph(graph, range);
const output = changed.files['specular-solar-lighting.wgsl'];
const names = ['parentERPDirectionalTrace', 'globalReliefPointLocalTrace', 'globalReliefTraceSample',
  'intersectGlobalReliefDistance', 'intersectGravityBodyDistanceHit', 'intersectGravityBody'];
const ns = name => 'solarSkyBody_' + name;

test('only Solar file changes and only one original sky call is redirected; all original functions otherwise exact', () => {
  assert.equal(changed.manifest, graph.manifest);
  assert.deepEqual(Object.keys(changed.files), Object.keys(graph.files));
  for (const [file, text] of Object.entries(graph.files)) if (file !== 'specular-solar-lighting.wgsl') assert.equal(changed.files[file], text);
  const append = output.indexOf('\n\nfn ' + ns(names[0]) + '(');
  assert.ok(append > 0);
  assert.equal(output.slice(0, append).replace(ns('intersectGravityBody') + '(uCamPos()', 'intersectGravityBody(uCamPos()'), source);
  for (const name of [...names.slice(1), 'globalReliefField', 'globalReliefNormal', 'specularSolarLight',
    'shadeSolarInternal', 'sunAtmosphereColor', 'opticalDepthToSun', 'directionalShadow', 'integrateAtmosphereSegment']) {
    if (source.includes(`fn ${name}(`)) assert.equal(range(output, name).text, range(source, name).text, name);
    else assert.equal(output.includes(`fn ${name}(`), false, `${name} remains stage-pruned`);
  }
  const sky = range(output, 'getSkyColorInternal').text;
  assert.match(sky, /let bodyBlockRay = solarSkyBody_intersectGravityBody\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS, rd\)/);
  assert.match(sky, /integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
});

test('six clone bodies exactly match composed source after namespace projection; explicit terrain and masking retained', () => {
  const composed = applySolarComposedERPSource(source, range);
  for (const name of names) {
    let clone = range(output, ns(name)).text;
    for (const dependency of names) clone = clone.replace(new RegExp(`\\b${ns(dependency)}(?=\\s*\\()`, 'g'), dependency);
    assert.equal(clone, range(composed, name).text);
    const text = range(output, ns(name)).text;
    for (const dependency of names) assert.doesNotMatch(text, new RegExp(`\\b${dependency}\\s*\\(`));
  }
  const hit = range(output, ns('intersectGravityBodyDistanceHit')).text;
  assert.match(hit, /gravityBodySphereRootMasked\(ro, rd, relief.x\)/);
  assert.match(hit, /terrainExplicitRayMinT\(ro\)/);
  assert.match(hit, /intersectTerrainPatch\(ro, rd, terrainMinT, 1.0e12\)/);
  assert.match(hit, /terrain.x < bestT/);
  assert.match(range(output, ns('intersectGlobalReliefDistance')).text, /globalReliefEnabled\(\)/);
  assert.match(range(output, ns('globalReliefTraceSample')).text, /globalReliefField\(pos\)/);
  assert.match(range(output, ns('parentERPDirectionalTrace')).text, /currentHeight >= globalRelief\[4\] - 4.0/);
});

test('pin drift, duplicate declarations, collisions, invalid ranges, wrong profiles and reapplication reject', () => {
  for (const name of ['getSkyColorInternal', 'specularSolarLight', 'globalReliefField', ...names.slice(1)]) {
    const old = range(source, name).text;
    assert.throws(() => applySolarSkyBodyDirectionalSource(source.replace(old, old.replace('{', '{\n// drift')), range), /source drift/);
  }
  assert.throws(() => applySolarSkyBodyDirectionalSource(output, range), /Unmodified/);
  assert.throws(() => applySolarSkyBodyDirectionalSource(source + '\nfn solarSkyBody_collision() {}', range), /Unmodified/);
  assert.throws(() => applySolarSkyBodyDirectionalSource(source + '\n' + range(source, 'getSkyColorInternal').text, range));
  assert.throws(() => applySolarSkyBodyDirectionalSource(source, () => ({ start: -1, end: 0, text: '' })), /range drift/);
  for (const invalid of [null, {}, { ...graph, manifest: { ...graph.manifest, primaryWater: true } },
    { ...graph, manifest: { ...graph.manifest, entryPoint: 'glassMain' } }]) {
    assert.throws(() => applySolarSkyBodyDirectionalGraph(invalid, range), /Dry SpecularSolarLighting/);
  }
  assert.throws(() => applySolarSkyBodyDirectionalSource(applySolarComposedERPSource(source, range), range), /source drift/);
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates derived clear dry Specular Solar with line lights absent/present', { skip: !validator }, () => {
  for (const lineLighting of [false, true]) {
    const g = manifest.buildSpecularTransportWGSL(ray, { ...params, lineLighting });
    const input = applySolarSkyBodyDirectionalGraph(g, range).files['specular-solar-lighting.wgsl'];
    const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(validation.error);
    assert.equal(validation.status, 0, validation.stdout + validation.stderr);
  }
});
