import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { buildResolvedSkySource } from '../shaders/webgpu/sky-query-resolved.mjs';
import { buildSkyAtmospherePath, buildSkyVolumeQueryGather } from '../shaders/webgpu/sky-volume-query-gather.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const groupSnapshot = structuredClone(groups);
const build = (text = source, options) => buildSkyQueryColorStage(text, selector, groups, options);
const candidate = build();
const reference = build(source, { reference: true });
const fn = (code, name) => selector.functionRange(code, name).text;
const entry = fn(candidate.code, candidate.entryPoint);
const referenceEntry = fn(reference.code, reference.entryPoint);
const beforeWrite = (body, guards) => {
  const write = body.indexOf('skyQueryColors[recordIndex] =');
  assert.ok(write >= 0);
  for (const guard of guards) {
    assert.ok(body.indexOf(guard) >= 0 && body.indexOf(guard) < write, guard);
  }
};

test('real color candidate prunes root traversal while reference retains the exact canonical root', () => {
  assert.doesNotMatch(candidate.code, /\b(?:intersectGravityBody|opticalDepthToSun|integrateAtmosphereSegment|getSkyColor)\s*\(/);
  assert.match(entry, /bodyQuerySkyColor\(leaf\.rd, 0\.0, recordIndex\)/);
  assert.match(referenceEntry, /getSkyColor\(leaf\.rd\)/);
  assert.equal(fn(reference.code, 'intersectGravityBody'), fn(source, 'intersectGravityBody'));
  assert.doesNotMatch(reference.code, /\b(?:skyFirstRoots|skyVolumeRoots|bodyQuerySkyColor)\b/);
  assert.equal(candidate.manifest.reference, false);
  assert.equal(reference.manifest.reference, true);
  assert.equal(candidate.manifest.colorStride, 16);
});

test('selection preserves every retained canonical function and all three resolved clone bodies', () => {
  for (const module of [candidate, reference]) {
    for (const [, name] of selector.maskStageComments(module.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (selector.maskStageComments(source).match(new RegExp(`\\bfn ${name}\\s*\\(`))) {
        assert.equal(fn(module.code, name), fn(source, name), name);
      }
    }
  }
  const resolved = buildResolvedSkySource(source, selector);
  for (const name of ['bodyQueryOpticalDepthToSun', 'bodyQueryIntegrateAtmosphereSegment', 'bodyQuerySkyColor']) {
    assert.equal(fn(candidate.code, name), fn(resolved, name));
  }
  assert.equal(fn(candidate.code, 'bodyQueryAtmospherePath'), buildSkyAtmospherePath(source, selector).trim());
  assert.deepEqual(groups, groupSnapshot);
});

test('both modes bound shared-target pixels by admission viewport without changing pixel helpers', () => {
  for (const module of [candidate, reference]) {
    const body = fn(module.code, module.entryPoint);
    beforeWrite(body, ['u32(pixel.x) >= bodyQueryAdmission.viewport.x || u32(pixel.y) >= bodyQueryAdmission.viewport.y']);
    assert.doesNotMatch(body, /uResolution\(/);
    assert.match(body, /let pixel = glassTilePixel\(local\);/);
    for (const name of ['glassTilePixel', 'proPixelCoord']) {
      assert.equal(fn(module.code, name), fn(source, name), name);
    }
    assert.deepEqual(module.bindGroups[3].entries.find(e => e.binding === 3).buffer,
      { type: 'uniform', minBindingSize: 16 });
  }
});

test('candidate requires finite view root and camera root only in the canonical camera atmosphere branch', () => {
  beforeWrite(entry, ['bodyQueryAdmission.tag == 0u || skyFirstAdmission.tag == 0u',
    'if (!(abs(viewRoot) <= 3.402823466e38)) { return; }',
    'if (u.atmosphereParams.z > 0.5 && !(abs(skyFirstRoots[firstSlot + 1u]) <= 3.402823466e38)) { return; }']);
  assert.ok(entry.indexOf('abs(viewRoot)') < entry.indexOf('bodyQueryAtmospherePath(leaf.rd, viewRoot)'));
  const optical = fn(candidate.code, 'bodyQuerySkyColor');
  assert.match(optical, /if \(u\.atmosphereParams\.z > 0\.5\) \{\n    let sunViewOd = bodyQueryOpticalDepthToSun/);
  // The WGSL comparison rejects NaN and both infinities, but admits signed zero.
  const max = 3.402823466e38;
  for (const value of [NaN, Infinity, -Infinity]) assert.equal(Math.abs(value) <= max, false);
  for (const value of [-1, 0, -0, 1]) assert.equal(Math.abs(value) <= max, true);
});

test('only a nonempty canonical atmosphere path requires the twelve finite volume roots', () => {
  assert.match(entry, /let path = bodyQueryAtmospherePath\(leaf\.rd, viewRoot\);\n  if \(path\.y > 0\.0001\) \{\n    for \(var i = 0u; i < 12u; i = i \+ 1u\) \{\n      if \(!\(abs\(skyVolumeRoots\[recordIndex \* 12u \+ i\]\) <= 3\.402823466e38\)\) \{ return; \}\n    \}\n  \}/);
  assert.equal(entry.split('abs(skyVolumeRoots[').length, 2);
  const gather = buildSkyVolumeQueryGather(source, selector, groups);
  const gatherEntry = fn(gather.code, gather.entryPoint);
  assert.match(gatherEntry, /let path = bodyQueryAtmospherePath\(rd, viewRoot\);\n  if \(path\.y <= 0\.0001\) \{ return; \}/);
  assert.equal(fn(candidate.code, 'bodyQueryAtmospherePath'), fn(gather.code, 'bodyQueryAtmospherePath'));
});

test('both color modes write only eligible sky records and never write request, root or record inputs', () => {
  for (const body of [entry, referenceEntry]) {
    beforeWrite(body, ['gid.y != 0u || gid.z != 0u || glassTile.extent.x == 0u',
      'recordIndex >= arrayLength(&specularStageRecords) || recordIndex >= arrayLength(&skyQueryColors)',
      'u32(pixel.x) >= bodyQueryAdmission.viewport.x || u32(pixel.y) >= bodyQueryAdmission.viewport.y',
      'specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5',
      'if (!(leaf.hit.t < 0.0)) { return; }']);
    assert.equal([...body.matchAll(/skyQueryColors\[[^\]]+\]\s*=/g)].length, 1);
    assert.doesNotMatch(body, /(?:specularStageRecords|skyFirstRoots|skyVolumeRoots|bodyQueries|bodyQueryReady)\[[^\]]+\](?:\.\w+)?\s*=/);
  }
  for (const value of [NaN, 0, -0, 1, Infinity]) assert.equal(value < 0, false);
});

test('caps guard slot multiplication and all selected bindings are distinct with matching read/write modes', () => {
  beforeWrite(entry, ['recordIndex >= min(skyFirstAdmission.count, arrayLength(&skyFirstRoots)) / 2u',
    'recordIndex >= min(bodyQueryAdmission.count, arrayLength(&skyVolumeRoots)) / 12u']);
  assert.ok(entry.indexOf('/ 2u') < entry.indexOf('recordIndex * 2u'));
  assert.ok(entry.indexOf('/ 12u') < entry.indexOf('recordIndex * 12u'));
  for (const module of [candidate, reference]) {
    const keys = [...module.code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(([, g, b]) => `${g}:${b}`);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(module.bindGroups.flatMap((g, i) => g.entries.map(e => `${i}:${e.binding}`)).sort(), keys.sort());
    assert.equal(module.bindGroups[2].entries.find(e => e.binding === 0).buffer.type, 'read-only-storage');
    assert.match(module.code, /var<storage, read> specularStageRecords:/);
    assert.deepEqual(module.bindGroups[3].entries.find(e => e.binding === 4).buffer,
      { type: 'storage', minBindingSize: 16 });
  }
  assert.deepEqual(candidate.bindGroups[1].entries.map(e => [e.binding, e.buffer.type]),
    [[0, 'read-only-storage'], [2, 'uniform'], [3, 'read-only-storage']]);
  assert.deepEqual(candidate.bindGroups[3].entries.map(e => [e.binding, e.buffer.type]), [[3, 'uniform'], [4, 'storage']]);
  assert.deepEqual(reference.bindGroups[3].entries.map(e => [e.binding, e.buffer.type]), [[3, 'uniform'], [4, 'storage']]);
});

test('explicit reference mode and owned color namespaces fail closed', () => {
  for (const value of [0, 1, 'true', null]) assert.throws(() => build(source, { reference: value }), /reference mode/);
  for (const name of ['skyQueryColors', 'skyVolumeRoots', 'skyQueryColorMain']) {
    for (const reference of [false, true]) {
      assert.throws(() => build(`const ${name} = 1u;\n${source}`, { reference }), /namespace collision/);
    }
    assert.doesNotThrow(() => build(`// ${name}\n${source}`));
  }
  assert.throws(() => build(`@group(3) @binding(4) var<storage, read_write> collision: array<f32>;\n${source}`), /collision/);
});

test('canonical path, root and call-site contract drift rejects the candidate', () => {
  for (const [before, after] of [
    ['traceBody: bool) -> vec4f', 'traceBody: f32) -> vec4f'],
    ['let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);', 'let bodyHit = -1.0;'],
    ['opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)', 'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight * 2.0)'],
    ['integrateAtmosphereSegment(rd, bodyBlockRay, false)', 'integrateAtmosphereSegment(rd, bodyBlockRay, true)'],
    ['  let betaR =', '  var betaR ='],
  ]) {
    assert.ok(source.includes(before), before);
    assert.throws(() => build(source.replaceAll(before, after)), /contract changed|path prefix/);
  }
  assert.throws(() => build(`${source}\n${fn(source, 'getSkyColorInternal')}`), /Expected one/);
});

test('missing or duplicate record layouts reject without mutating caller layouts', () => {
  const missing = structuredClone(groups);
  missing[2].entries = missing[2].entries.filter(e => e.binding !== 0);
  assert.throws(() => buildSkyQueryColorStage(source, selector, missing), /Missing or duplicate/);
  const duplicate = structuredClone(groups);
  duplicate[2].entries.push(structuredClone(duplicate[2].entries.find(e => e.binding === 0)));
  assert.throws(() => buildSkyQueryColorStage(source, selector, duplicate), /Missing or duplicate/);
  assert.deepEqual(groups, groupSnapshot);
});

test('dependency globals must not collide with generated sky declarations', () => {
  for (const name of ['skyFirstRoots', 'skyFirstAdmission']) {
    assert.throws(() => build(`const ${name} = 1u;\n${source}`), /collision/, name);
  }
});

for (const kind of ['consumer', 'producer']) {
  test(`volume ${kind} rejects changed canonical sample count and arithmetic`, () => {
    const body = fn(source, 'integrateAtmosphereSegment');
    for (const [original, replacement] of [
      ['for (var i = 0; i < 12; i = i + 1)', 'for (var i = 0; i < 13; i = i + 1)'],
      ['let stepLen = path / 12.0;', 'let stepLen = path / 13.0;'],
      ['let fi = (f32(i) + 0.5) / 12.0;', 'let fi = (f32(i) + 0.5) / 13.0;'],
      ['let samplePos = uCamPos() + rd * (pathStart + path * fi);', 'let samplePos = uCamPos() + rd * (path * fi);'],
    ]) {
      assert.ok(body.includes(original));
      const drift = source.replace(body, body.replace(original, replacement));
      assert.throws(() => kind === 'consumer' ? build(drift)
        : buildSkyVolumeQueryGather(drift, selector, groups), /changed|contract/);
    }
  });
}
