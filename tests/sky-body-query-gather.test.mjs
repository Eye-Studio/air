import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
});
const source = graph.files['specular-solar-lighting.wgsl'];
// Layouts here exercise factory selection, not runtime binding acceptance.
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const build = (text = source) => buildSkyBodyQueryGather(text, selector, groups);
const stage = build();
const entry = selector.functionRange(stage.code, stage.entryPoint).text;

test('GPU gather has no body intersection or shading work and uses immutable record inputs', () => {
  assert.doesNotMatch(stage.code, /fn (?:intersectGravityBody|getSkyColor|opticalDepthToSun)\(/);
  assert.match(stage.code, /var<storage, read> specularStageRecords:/);
  assert.equal(stage.bindGroups[2].entries.find(e => e.binding === 0).buffer.type, 'read-only-storage');
  assert.deepEqual(stage.bindGroups[3].entries.map(e => [e.binding, e.buffer.type]), [
    [0, 'storage'], [2, 'storage'], [3, 'uniform'],
  ]);
  assert.equal(groups[2].entries.find(e => e.binding === 0).buffer.type, 'storage');
  assert.equal(stage.manifest.requiresPostExpandRecords, true);
});

test('gather uses two distinct origins and actual leaf direction, with atmosphere admission', () => {
  assert.match(entry, /let pos = uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS;/);
  assert.match(entry, /bodyQueries\[slot\]\.origin = pos;/);
  assert.match(entry, /bodyQueries\[slot\]\.direction = leaf\.rd;/);
  assert.match(entry, /if \(u\.atmosphereParams\.z > 0\.5\)/);
  assert.match(entry, /let up = normalize\(pos - uBodyCenter\(\)\);/);
  assert.match(entry, /bodyQueries\[slot \+ 1u\]\.origin = pos \+ up \* SURFACE_RAY_BIAS;/);
  assert.match(entry, /bodyQueries\[slot \+ 1u\]\.direction = normalize\(u\.sunDirIntensity\.xyz\);/);
  assert.equal([...entry.matchAll(/bodyQueryReady\[[^\]]+\] = bodyQueryAdmission.tag;/g)].length, 2);
});

test('eligibility preserves exact dry comparisons including NaN and half boundaries', () => {
  assert.match(entry, /isSpecular < 0\.5 \|\| specularStageRecords\[recordIndex\]\.base\.applyReflection < 0\.5/);
  assert.match(entry, /if \(!\(leaf\.hit\.t < 0\.0\)\)/);
  for (const t of [NaN, 0, -0, 1, Infinity]) assert.equal(t < 0, false);
  assert.equal(-1 < 0, true);
});

test('bounds and nonzero generation guard precede query/ready writes', () => {
  const firstWrite = entry.indexOf('bodyQueries[slot].origin =');
  for (const guard of ['gid.z != 0u', 'gid.y != 0u', 'glassTile.extent.x == 0u',
    'recordIndex >= arrayLength(&specularStageRecords)', 'bodyQueryAdmission.viewport.x',
    'recordIndex >= count / 2u', 'bodyQueryAdmission.tag == 0u']) {
    assert.ok(entry.indexOf(guard) >= 0 && entry.indexOf(guard) < firstWrite, guard);
  }
  assert.ok(entry.indexOf('recordIndex >= count / 2u') < entry.indexOf('recordIndex * 2u'));
  assert.match(stage.code, /local\.x.*|gid\.x/);
  assert.equal(selector.functionRange(stage.code, 'glassTilePixel').text,
    selector.functionRange(source, 'glassTilePixel').text);
  assert.equal(selector.functionRange(stage.code, 'proPixelCoord').text,
    selector.functionRange(source, 'proPixelCoord').text);
});

test('canonical origin arithmetic changes fail closed rather than silently drifting', () => {
  for (const [before, after] of [
    ['let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);', 'let bodyBlockRay = -1.0;'],
    ['opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)', 'opticalDepthToSun(uCamPos(), sunDir, atmosphereRadiusForSun, scaleHeightForSun)'],
    ['let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);', 'let blocked = intersectGravityBody(pos, sunDir);'],
  ]) {
    assert.ok(source.includes(before));
    assert.throws(() => build(source.replace(before, after)), /source contract changed/);
  }
});
