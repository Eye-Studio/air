import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildSkyQueryFirstFusedCandidate } from '../tools/sky-query-first-fused-candidate.mjs';

// Production source generation only: no WGSL compiler, device or pipeline.
const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
function fixture(options = {}) {
  const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
    maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
    reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
    solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false,
    pointSampleFusion: true, ...options,
  }).files['specular-solar-lighting.wgsl'];
  const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
  for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
    groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4,
      buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
  }
  return { source, groups };
}
const { source, groups } = fixture();
const snapshot = structuredClone(groups);
const build = (text = source, selected = selector, layouts = groups) => buildSkyQueryFirstFusedCandidate(text, selected, layouts);
const stage = build();
const fn = (code, name) => selector.functionRange(code, name).text;
const entry = fn(stage.code, stage.entryPoint);
const gather = buildSkyBodyQueryGather(source, selector, groups);
const root = buildBodyQueryStage(source, selector, groups, { readiness: true });

test('fused stage is QA-only and has exactly result/ready/admission output ABI', () => {
  assert.equal(stage.id, 'skyQueryFirstFused');
  assert.equal(stage.entryPoint, gather.entryPoint);
  assert.match(stage.manifest.activation, /^QA candidate only/);
  assert.equal(stage.manifest.requiresFreshGeneration, true);
  assert.equal(stage.manifest.requiresFreshReadyInitialization, true);
  assert.equal(stage.manifest.requiresPostExpandRecords, true);
  assert.equal(stage.manifest.materializesRequests, false);
  assert.equal(stage.manifest.producesRoots, true);
  assert.deepEqual(stage.manifest.slotOrder, ['view-body', 'camera-sun-body']);
  assert.deepEqual(stage.manifest.workgroupSize, [64, 1, 1]);
  assert.deepEqual(stage.bindGroups[3].entries, [[1, 'storage', 4], [2, 'storage', 4], [3, 'uniform', 16]].map(
    ([binding, type, minBindingSize]) => ({ binding, visibility: 4, buffer: { type, minBindingSize } })));
  assert.doesNotMatch(stage.code, /\b(?:BodyQuery|bodyQueries|bodyQueryMain)\b/);
  const bindings = [...selector.maskStageComments(stage.code).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(([, g, b]) => `${g}:${b}`);
  assert.equal(new Set(bindings).size, bindings.length);
  assert.deepEqual(stage.bindGroups.flatMap((g, i) => g.entries.map(e => `${i}:${e.binding}`)).sort(), bindings.sort());
  assert.match(stage.code, /@group\(3\) @binding\(1\) var<storage, read_write> bodyQueryResults: array<f32>;/);
  assert.match(stage.code, /@group\(3\) @binding\(2\) var<storage, read_write> bodyQueryReady: array<u32>;/);
  assert.match(stage.code, /var<storage, read> specularStageRecords:/);
  assert.equal(stage.bindGroups[2].entries.find(e => e.binding === 0).buffer.type, 'read-only-storage');
  assert.deepEqual(groups, snapshot);
});

test('entry differs from exported gather only by count capacity and two direct root writes', () => {
  let restored = entry.replace('arrayLength(&bodyQueryResults)', 'arrayLength(&bodyQueries)');
  restored = restored.replace('  bodyQueryResults[slot] = intersectGravityBody(pos, leaf.rd);',
    '  bodyQueries[slot].origin = pos;\n  bodyQueries[slot].direction = leaf.rd;');
  restored = restored.replace('    bodyQueryResults[slot + 1u] = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, normalize(u.sunDirIntensity.xyz));',
    '    bodyQueries[slot + 1u].origin = pos + up * SURFACE_RAY_BIAS;\n    bodyQueries[slot + 1u].direction = normalize(u.sunDirIntensity.xyz);');
  assert.equal(restored, fn(gather.code, gather.entryPoint));
  assert.equal([...entry.matchAll(/\bintersectGravityBody\(/g)].length, 2);
  assert.ok(entry.indexOf('bodyQueryResults[slot] =') < entry.indexOf('bodyQueryReady[slot] ='));
  assert.ok(entry.indexOf('bodyQueryResults[slot + 1u] =') < entry.indexOf('bodyQueryReady[slot + 1u] ='));
  assert.doesNotMatch(entry, /normalize\(leaf\.rd\)|atomic|workgroupBarrier|storageBarrier/);
});

test('all admitted functions are byte-identical to the original production source, including root closure', () => {
  for (const name of ['intersectGravityBody', 'intersectGravityBodyDistanceHit', 'intersectGlobalReliefDistance', 'glassTilePixel']) {
    assert.equal(fn(stage.code, name), fn(source, name), name);
  }
  for (const [, name] of selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (name !== stage.entryPoint) assert.equal(fn(stage.code, name), fn(source, name), name);
  }
  assert.doesNotMatch(stage.code, /fn (?:getSkyColorInternal|opticalDepthToSun|specularMain)\(/);
  assert.deepEqual(buildSkyBodyQueryGather(source, selector, groups), gather);
  assert.deepEqual(buildBodyQueryStage(source, selector, groups, { readiness: true }), root);
});

test('output bounds and all original eligibility guards precede indexing and root writes', () => {
  const firstWrite = entry.indexOf('bodyQueryResults[slot] =');
  for (const guard of ['gid.z != 0u', 'gid.y != 0u', 'glassTile.extent.x == 0u', 'glassTile.extent.y == 0u',
    'recordIndex >= arrayLength(&specularStageRecords)', 'bodyQueryAdmission.viewport.x', 'bodyQueryAdmission.viewport.y',
    'min(bodyQueryAdmission.count, min(arrayLength(&bodyQueryResults), arrayLength(&bodyQueryReady)))',
    'recordIndex >= count / 2u', 'bodyQueryAdmission.tag == 0u', 'isSpecular < 0.5', 'base.applyReflection < 0.5',
    'if (!(leaf.hit.t < 0.0)) { return; }']) {
    const index = entry.indexOf(guard);
    assert.ok(index >= 0 && index < firstWrite, guard);
  }
  assert.ok(entry.indexOf('count / 2u') < entry.indexOf('recordIndex * 2u'));
  // Execute the actual output-capacity expression across asymmetric/truncated tails.
  const capacity = entry.match(/let count = (.*);/)[1]
    .replaceAll('bodyQueryAdmission.count', 'admission')
    .replaceAll('arrayLength(&bodyQueryResults)', 'results')
    .replaceAll('arrayLength(&bodyQueryReady)', 'ready');
  const countFor = new Function('admission', 'results', 'ready', 'min', `return ${capacity};`);
  for (const a of [0, 1, 2, 3, 63, 64, 65, 0xffffffff]) {
    for (const r of [0, 1, 2, 5, 64, 0xffffffff]) for (const t of [0, 1, 3, 64, 0xffffffff]) {
      const count = countFor(a, r, t, Math.min);
      for (const record of [0, 1, Math.floor(count / 2) - 1, Math.floor(count / 2), 0x7fffffff]) {
        if (record < 0 || record >= Math.floor(count / 2)) continue;
        assert.ok(record * 2 + 1 < a && record * 2 + 1 < r && record * 2 + 1 < t);
      }
    }
  }
});

test('canonical sky eligibility/origin mutants fail closed', () => {
  for (const [before, after] of [
    ['let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);', 'let bodyBlockRay = intersectGravityBody(uCamPos(), rd);'],
    ['opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)', 'opticalDepthToSun(uCamPos(), sunDir, atmosphereRadiusForSun, scaleHeightForSun)'],
    ['let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);', 'let blocked = intersectGravityBody(pos, sunDir);'],
    ['sky = leaf.hit.t < 0.0;', 'sky = leaf.hit.t <= 0.0;'],
    ['specularSolarLight(leaf, false)', 'specularSolarLight(leaf, true)'],
  ]) {
    assert.ok(source.includes(before), before);
    assert.throws(() => build(source.replace(before, after)), /source contract changed/);
  }
});

function alteredSelector(edit) {
  return { ...selector, selectStageModuleSource(text, entryPoint) {
    return edit(selector.selectStageModuleSource(text, entryPoint), entryPoint);
  } };
}

test('gather-entry drift, duplicate anchors and reordered publication fail closed', () => {
  for (const [before, after] of [
    ['recordIndex >= count / 2u', 'recordIndex >= count'],
    ['glassTile.extent.y == 0u', 'glassTile.extent.y == 1u'],
    ['let pos = uCamPos() + localUp * SURFACE_RAY_BIAS;', 'let pos = uCamPos();'],
    ['bodyQueries[slot].direction = leaf.rd;', 'bodyQueries[slot].direction = normalize(leaf.rd);'],
    ['bodyQueries[slot + 1u].origin = pos + up * SURFACE_RAY_BIAS;', 'bodyQueries[slot + 1u].origin = pos;'],
    ['bodyQueryReady[slot] = bodyQueryAdmission.tag;', 'bodyQueryReady[slot] = bodyQueryAdmission.tag;\n  bodyQueryReady[slot] = bodyQueryAdmission.tag;'],
    ['bodyQueries[slot].direction = leaf.rd;\n  bodyQueryReady[slot] = bodyQueryAdmission.tag;', 'bodyQueryReady[slot] = bodyQueryAdmission.tag;\n  bodyQueries[slot].direction = leaf.rd;'],
  ]) {
    const selected = alteredSelector(code => {
      assert.ok(code.includes(before));
      return code.replace(before, after);
    });
    assert.throws(() => build(source, selected), /gather entry contract changed/);
  }
});

test('post-selection root/helper mutation is rejected rather than silently rewriting math', () => {
  for (const name of ['intersectGravityBody', 'intersectGlobalReliefDistance', 'glassTilePixel']) {
    const selected = alteredSelector((code, entryPoint) => {
      if (!code.includes('bodyQueryResults[slot] =')) return code;
      const original = fn(code, name);
      return code.replace(original, original.replace('{', '{\n  // mutated helper'));
    });
    assert.throws(() => build(source, selected), new RegExp(`retained function changed: ${name}`));
  }
});

test('reassembly cannot change direct-root arithmetic or publish readiness before results', () => {
  for (const [before, after] of [
    ['intersectGravityBody(pos, leaf.rd)', 'intersectGravityBody(uCamPos(), leaf.rd)'],
    ['intersectGravityBody(pos + up * SURFACE_RAY_BIAS, normalize(u.sunDirIntensity.xyz))', 'intersectGravityBody(pos, normalize(u.sunDirIntensity.xyz))'],
    ['bodyQueryResults[slot] = intersectGravityBody(pos, leaf.rd);\n  bodyQueryReady[slot] = bodyQueryAdmission.tag;',
      'bodyQueryReady[slot] = bodyQueryAdmission.tag;\n  bodyQueryResults[slot] = intersectGravityBody(pos, leaf.rd);'],
  ]) {
    const selected = alteredSelector(code => code.includes('bodyQueryResults[slot] =') ? code.replace(before, after) : code);
    assert.throws(() => build(source, selected), /assembled entry changed/);
  }
});

test('namespace collisions and absent/invalid layouts reject without changing caller inputs', () => {
  assert.throws(() => build(source + '\n@group(3) @binding(0) var<storage, read> foreign: array<u32>;'), /collision/);
  for (const mutate of [
    g => { g[2].entries = g[2].entries.filter(e => e.binding !== 0); },
    g => { g[2].entries.find(e => e.binding === 0).buffer.type = 'read-only-storage'; },
    g => { g[0].entries = []; },
    g => { g[2].entries.push(structuredClone(g[2].entries.find(e => e.binding === 0))); },
  ]) {
    const layouts = structuredClone(groups);
    mutate(layouts);
    const before = structuredClone(layouts);
    assert.throws(() => build(source, selector, layouts), /layout|storage/);
    assert.deepEqual(layouts, before);
  }
  assert.deepEqual(groups, snapshot);
});

test('fusion also preserves the root closure with global relief disabled', () => {
  const other = fixture({ globalRelief: false, reliefSourceCapability: 'full', pointSampleFusion: false,
    reliefDirectionalBounds: false, solarParentDirectionalBounds: false });
  const fused = buildSkyQueryFirstFusedCandidate(other.source, selector, other.groups);
  assert.equal(fn(fused.code, 'intersectGravityBody'), fn(other.source, 'intersectGravityBody'));
  assert.doesNotMatch(fused.code, /fn intersectGlobalReliefDistance\(/);
  assert.equal(fn(fused.code, fused.entryPoint), entry);
});
