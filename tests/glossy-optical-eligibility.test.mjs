import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalTransportAov } from '../shaders/webgpu/optical-transport-aov.mjs';
import { createGlossyOpticalEligibility } from '../shaders/webgpu/glossy-optical-eligibility.mjs';

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
const aov = createOpticalTransportAov({ h, params, role: 'glossy', sampleStep: 1 });
const result = createGlossyOpticalEligibility({ h, params });
const { code } = result, range = h.builder.functionRange;

test('readonly 1120B records produce compact 16B tile-local metadata with no shading functions', () => {
  assert.equal(result.entryPoint, 'glossyOpticalEligibilityMain');
  assert.equal(result.manifest.recordStride, 1120); assert.equal(result.manifest.outputStride, 16);
  assert.equal(result.bytesForTile(13, 9), 13 * 9 * 16); assert.equal(result.bytesForTile(128, 128), 256 * 1024);
  assert.match(code, /var<storage, read> glossyStageRecords: array<GlossyDryPixel>/);
  assert.match(code, /@group\(1\) @binding\(15\) var<storage,read_write> glossyEligibilityOutput/);
  assert.match(code, /@group\(2\) @binding\(1\) var<uniform> glassTile/);
  assert.equal((code.match(/@compute\b/g) ?? []).length, 1);
  assert.match(code, /@compute @workgroup_size\(8,8\)\s+fn glossyOpticalEligibilityMain/);
  assert.deepEqual([...code.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]).sort(),
    ['glossyOpticalEligibilityMain', 'uResolution'].sort());
  assert.doesNotMatch(code, /fn opticalTransportAovMain|textureLoad\(|textureStore\(|\.samples\[|\.leaf\b|glossyStageMix\(/);
  assert.doesNotMatch(code, /glossyStageRecords\[[^\]]+\](?:\.\w+)*\s*=(?!=)/);
  for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(result.manifest[flag], false);
});

test('clear precedes validation/record reads; partial workgroup and view bounds cannot clobber stale slots', () => {
  const entry = range(code, result.entryPoint).text;
  const seams = ['if(any(gid.xy>=glassTile.extent))', 'let recordIndex=',
    'recordIndex>=arrayLength(&glossyEligibilityOutput)', 'glossyEligibilityOutput[recordIndex]=vec4f(0.0)',
    'let resolution=', 'glassTile.extent>size-glassTile.origin',
    'recordIndex>=arrayLength(&glossyStageRecords)', 'let status=glossyStageRecords'];
  let previous = -1;
  for (const seam of seams) { const at = entry.indexOf(seam); assert.ok(at > previous, seam); previous = at; }
  assert.match(entry, /gid.z!=0u/); assert.match(entry, /glassTile.extent>vec2u\(128u\)/);
});

test('actual isGlossy/application headers gate publication; inactive paths never read stale ray counts', () => {
  const entry = range(code, result.entryPoint).text;
  assert.match(entry, /if\(status!=1.0\)\{return;\}/);
  assert.match(entry, /if\(applied!=0.0&&applied!=1.0\)\{return;\}/);
  assert.match(entry, /var count=0.0/);
  assert.ok(entry.indexOf('if(applied==1.0)') < entry.indexOf('count=glossyStageRecords[recordIndex].rayCount'));
  assert.match(entry, /!\(count>=1.0\)\|\|!\(count<=6.0\)\|\|floor\(count\)!=count/);
  assert.match(entry, /vec4f\(status,applied,count,0.0\)/);
});

test('canonical record declarations and source bank remain unchanged; strict seams and profiles reject drift', () => {
  for (const name of ['Hit', 'GlossyStageBase', 'GlossyDrySample', 'GlossyDryPixel']) {
    const struct = source => source.match(new RegExp(`struct ${name}\\s*\\{[\\s\\S]*?\\};?`))?.[0];
    assert.ok(struct(code), name); assert.equal(struct(code), struct(aov.code), name);
  }
  assert.equal(h.window.EngineShaderChunks.webgpuRay, h.ray);
  assert.equal((aov.code.match(/@compute\b/g) ?? []).length, 1);
  assert.match(aov.code, /fn glossyStageMix\(/);
  for (const dims of [[0, 1], [129, 1], [1.5, 1], [1, null]]) assert.throws(() => result.bytesForTile(...dims));
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred'])
    assert.throws(() => createGlossyOpticalEligibility({ h, params: { ...params, [key]: true } }));
  const bad = { ...h, builder: { ...h.builder, functionRange: (source, name) => {
    const found = range(source, name);
    return name === aov.entryPoint ? { ...found, text: found.text + '\n// drift' } : found;
  } } };
  assert.throws(() => createGlossyOpticalEligibility({ h: bad, params }), /seam drift/);
});
