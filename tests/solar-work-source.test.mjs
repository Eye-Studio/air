import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { createSolarWorkSource } from '../tools/solar-work-source.mjs';

const h = await loadRayTransport('specular');
const range = h.builder.functionRange;
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const params = { ...CURRENT_SPECULAR_PARAMS, orbitalGeometry: false };
const graphs = [CURRENT_SPECULAR_PARAMS, params, { ...params, orbitalGeometry: true }]
  .map(p => h.manifest.buildSpecularTransportWGSL(ray, p));
const solar = 'specular-solar-lighting.wgsl';
const fn = (s, n) => range(s, n).text;

for (const [index, graph] of graphs.entries()) {
  test(`actual dry graph ${index}: physical source changes are exactly reversible`, () => {
    const before = graph.files[solar];
    const snapshot = JSON.stringify(graph);
    const after = createSolarWorkSource(before, range);
    const changed = ['specularMain', 'intersectGlobalReliefDistance', 'getSkyColorInternal', 'integrateAtmosphereSegment'];
    let restored = after.slice(0, after.indexOf('\n// Solar work ABI:'));
    for (const name of changed) {
      const part = range(restored, name);
      restored = restored.slice(0, part.start) + fn(before, name) + restored.slice(part.end);
    }
    assert.equal(restored, before, 'No edits outside the four audited functions');
    assert.equal(JSON.stringify(graph), snapshot, 'All graph files, Compose and manifest stay untouched');
    for (const name of ['opticalDepthToSun', 'intersectGravityBody', 'specularSolarLight', 'globalReliefTraceSample']) {
      assert.equal(fn(after, name), fn(before, name));
    }
    const restoreEdits = (name, edits) => {
      let text = fn(after, name);
      for (const [a, b] of edits) {
        assert.equal(text.split(a).length, 2);
        text = text.replace(a, b);
      }
      assert.equal(text, fn(before, name));
    };
    restoreEdits('specularMain', [[
      '  solarWorkScope = 0u;\n  solarWorkCalls = vec4u(0u);\n  solarWorkSteps = vec4u(0u);\n  solarWorkMaxima = vec4u(0u);\n', ''
    ], [
      '\n  let solarWorkIndex = u32(pixel.y) * dims.x + u32(pixel.x);\n  if (solarWorkIndex < arrayLength(&solarWorkRecords)) {\n    solarWorkRecords[solarWorkIndex] = SolarWorkRecord(solarWorkCalls, solarWorkSteps,\n      solarWorkMaxima, vec4u(1u, u32(pixel.x), u32(pixel.y), 0u));\n  }', ''
    ]]);
    restoreEdits('intersectGlobalReliefDistance', [[
      '  solarWorkCalls[solarWorkScope] += 1u;\n  var solarWorkIterations = 0u;\n', ''
    ], [
      '    solarWorkIterations += 1u;\n    solarWorkSteps[solarWorkScope] += 1u;\n    solarWorkMaxima[solarWorkScope] = max(solarWorkMaxima[solarWorkScope], solarWorkIterations);\n', ''
    ]]);
    restoreEdits('getSkyColorInternal', [
      ['solarWorkBodyView(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)', 'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)'],
      ['solarWorkOpticalDepth(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun, 2u)',
        'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)'],
    ]);
    restoreEdits('integrateAtmosphereSegment', [[
      'solarWorkOpticalDepth(samplePos, sunDir, atmosphereRadius, scaleHeight, 3u)',
      'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
    ]]);
    assert.match(after, /struct SolarWorkRecord \{\n  calls: vec4u,\n  steps: vec4u,\n  maxima: vec4u,\n  tag: vec4u,\n\}/);
    assert.match(after, /@group\(3\) @binding\(0\) var<storage, read_write> solarWorkRecords: array<SolarWorkRecord>;/);
    assert.equal((after.match(/@group\(3\)/g) || []).length, 1);
  });
}

test('active-only write follows physical output, uses full pixel index, and retains poison elsewhere', () => {
  const before = graphs[0].files[solar];
  const after = createSolarWorkSource(before, range);
  const entry = fn(after, 'specularMain');
  const reset = entry.indexOf('  solarWorkScope = 0u;');
  assert.ok(reset > entry.lastIndexOf('return;'));
  assert.match(entry.slice(reset), /^  solarWorkScope = 0u;\n  solarWorkCalls = vec4u\(0u\);\n  solarWorkSteps = vec4u\(0u\);\n  solarWorkMaxima = vec4u\(0u\);\n  let leaf/);
  assert.match(entry, /leaf.color = specularSolarLight\(leaf, false\);\n  let solarWorkIndex = u32\(pixel.y\) \* dims.x \+ u32\(pixel.x\);\n  if \(solarWorkIndex < arrayLength\(&solarWorkRecords\)\)/);
  assert.match(entry, /vec4u\(1u, u32\(pixel.x\), u32\(pixel.y\), 0u\)/);
  assert.equal((after.match(/solarWorkRecords\[/g) || []).length, 1);
  for (const name of ['solarWorkBodyView', 'solarWorkOpticalDepth']) {
    const wrapper = fn(after, name);
    assert.match(wrapper, /let solarWorkPreviousScope = solarWorkScope;/);
    assert.match(wrapper, /solarWorkScope = solarWorkPreviousScope;\n  return result;/);
  }
  assert.match(fn(after, 'solarWorkBodyView'), /solarWorkScope = 1u;/);
  assert.match(fn(after, 'solarWorkOpticalDepth'), /solarWorkScope = scope;/);
});

test('invalid inputs, repeated instrumentation, wet/other passes and drift fail closed', () => {
  const source = graphs[0].files[solar];
  for (const value of [null, undefined, 1, {}]) assert.throws(() => createSolarWorkSource(value, range));
  assert.throws(() => createSolarWorkSource(source, null));
  assert.throws(() => createSolarWorkSource(createSolarWorkSource(source, range), range));
  assert.throws(() => createSolarWorkSource(source, () => null));
  const mutations = [
    ['leaf: SpecularContinuationLeaf,', 'leaf: SpecularContinuationPixel,'],
    ['@group(2) @binding(0)', '@group(2) @binding(7)'],
    ['let bodyBlockRay = intersectGravityBody(', 'let bodyBlockRay = other('],
    ['let sunViewOd = opticalDepthToSun(', 'let sunViewOd = other('],
    ['      odSun = opticalDepthToSun(', '      let odSun = opticalDepthToSun('],
    ['if (solarIrradiance(u.sunDirIntensity.w) > 0.0)', 'if (true)'],
    ['for (var i = 0; i < stepLimit; i = i + 1)', 'for (var i = 0; i < 10; i = i + 1)'],
    ['let leaf = specularStageRecords[recordIndex].leaf;', 'let leaf = other;'],
    ['gid.z >= 1u', 'gid.z >= 4u'],
    ['specularSolarLight(leaf, false)', 'specularSolarLight(leaf, true)'],
    ['  let miss = -1.0;', '  let changed = 0u;\n  let miss = -1.0;'],
    ['let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);',
      'let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);\n  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);'],
  ];
  for (const [anchor, replacement] of mutations) {
    assert.ok(source.includes(anchor), anchor);
    assert.throws(() => createSolarWorkSource(source.replace(anchor, replacement), range), anchor);
  }
  assert.throws(() => createSolarWorkSource(source + '\n@group(3) @binding(1) var<storage> conflict: array<u32>;', range));
  for (const file of graphs[0].manifest.stages.filter(f => f !== solar)) {
    assert.throws(() => createSolarWorkSource(graphs[0].files[file], range), file);
  }
  const wet = h.manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true,
    primaryWater: true, globalRelief: true, cloudTransport: false });
  assert.throws(() => createSolarWorkSource(wet.files[solar], range));
});

const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL('../native/target/debug/wgsl-validate'
  + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));
test('actual instrumented dry closures pass existing Naga validator, not GPU acceptance',
  { skip: existsSync(validator) ? false : 'Existing standalone Naga validator unavailable' }, () => {
    for (const graph of graphs) {
      const result = spawnSync(validator, [], { input: createSolarWorkSource(graph.files[solar], range),
        encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    }
  });
