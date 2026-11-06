import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSkyAtmospherePath, buildSkyVolumeQueryGather } from '../shaders/webgpu/sky-volume-query-gather.mjs';

const loaded = await loadRayTransport('specular'), selector = loaded.window.EngineWgslModuleSelector;
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, g, b, q] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[Number(g)].entries.push({ binding: Number(b), visibility: 4,
    buffer: { type: q?.includes('uniform') ? 'uniform' : q?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const stage = buildSkyVolumeQueryGather(source, selector, groups);
const entry = selector.functionRange(stage.code, stage.entryPoint).text;

test('path prefix derives original clipping/guards without retaining body traversal', () => {
  const path = buildSkyAtmospherePath(source, selector);
  assert.doesNotMatch(path, /intersectGravityBody\(/);
  for (const text of ['if (u.atmosphereParams.z < 0.5)', 'let pathStart = max(range.x, 0.0);',
    'pathEnd = min(pathEnd, maxDist);', 'if (pathEnd <= pathStart)', 'if (path <= 0.0001)',
    'return vec2f(pathStart, path);']) assert.ok(path.includes(text), text);
  assert.ok(!source.includes('bodyQueryAtmospherePath'));
});

test('volume requests use current view root, exact twelve sample positions and Sun bias', () => {
  assert.match(entry, /let viewRoot = skyFirstRoots\[firstSlot\];/);
  assert.match(entry, /bodyQueryAtmospherePath\(rd, viewRoot\)/);
  assert.match(entry, /for \(var i = 0; i < 12; i = i \+ 1\)/);
  assert.match(entry, /let fi = \(f32\(i\) \+ 0\.5\) \/ 12\.0;/);
  assert.match(entry, /let samplePos = uCamPos\(\) \+ rd \* \(path\.x \+ path\.y \* fi\);/);
  assert.match(entry, /bodyQueries\[slot\]\.origin = samplePos \+ up \* SURFACE_RAY_BIAS;/);
  assert.match(entry, /bodyQueries\[slot\]\.direction = sunDir;/);
  assert.doesNotMatch(stage.code, /fn intersectGravityBody\(/);
});

test('current dependency and capacity guards precede any query writes', () => {
  const write = entry.indexOf('bodyQueries[slot].origin =');
  for (const guard of ['recordIndex >= count / 12u', 'recordIndex >= firstCount / 2u',
    'skyFirstReady[firstSlot] != skyFirstAdmission.tag', 'abs(viewRoot) <= 3.402823466e38',
    'bodyQueryAdmission.tag == 0u', 'skyFirstAdmission.tag == 0u', 'path.y <= 0.0001']) {
    assert.ok(entry.indexOf(guard) >= 0 && entry.indexOf(guard) < write, guard);
  }
  assert.equal(stage.manifest.slotsPerRecord, 12);
  assert.equal(stage.bindGroups[2].entries.find(e => e.binding === 0).buffer.type, 'read-only-storage');
  assert.deepEqual(stage.bindGroups[1].entries.map(e => e.binding), [0, 1, 2]);
  assert.equal(groups[2].entries.find(e => e.binding === 0).buffer.type, 'storage');
});

test('changed path signatures and sample arithmetic fail closed', () => {
  for (const [before, after] of [['let fi = (f32(i) + 0.5) / 12.0;', 'let fi = f32(i) / 12.0;'],
    ['let samplePos = uCamPos() + rd * (pathStart + path * fi);', 'let samplePos = uCamPos();'],
    ['for (var i = 0; i < 12; i = i + 1) {', 'for (var i = 0; i < 13; i = i + 1) {'],
    ['traceBody: bool) -> vec4f', 'traceBody: bool) -> vec3f']]) {
    assert.ok(source.includes(before));
    assert.throws(() => buildSkyVolumeQueryGather(source.replace(before, after), selector, groups));
  }
});
