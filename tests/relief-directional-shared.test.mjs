import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';
import { applyBlendERPDirectionalGraph } from '../tools/candidates/blend-erp-directional.mjs';

const sharedURL = new URL('../shaders/webgpu/ray-relief-directional.js', import.meta.url);
const shared = readFileSync(sharedURL, 'utf8');
const profiles = [false, true].flatMap(primaryWater => [false, true].map(cloudTransport =>
  ({ maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater, cloudTransport })));

// Build the actual canonical factory WITHOUT loading the new builder first.
// A second build after registering it must remain byte-identical when the
// factory capability is omitted (the RHI now supplies its own explicit policy).
const context = { window: {} };
registerWaterSecondaryGeometry(context.window);
const wet = new URL('../shaders/webgpu/surface-wetness-registration.mjs', import.meta.url);
if (existsSync(wet)) (await import(wet.href)).registerSurfaceWetness(context.window);
vm.createContext(context);
const root = new URL('../', import.meta.url), directory = new URL('shaders/webgpu/', root);
for (const name of ['shaders/webgpu/global-relief.js', 'shaders/webgpu/wgsl-module-selector.js', 'engine/water/wave-model.js']) {
  vm.runInContext(readFileSync(new URL(name, root), 'utf8'), context);
}
for (const name of readdirSync(directory).filter(name => name.startsWith('ray-') && name.endsWith('.js')
  && !['ray-pass-manifest.js', 'ray-relief-directional.js'].includes(name)).sort()) {
  vm.runInContext(readFileSync(new URL(name, directory), 'utf8'), context);
}
vm.runInContext(readFileSync(new URL('ray-pass-manifest.js', directory), 'utf8'), context);
const factory = context.window.EngineRayPassManifest, ray = context.window.EngineShaderChunks.webgpuRay;
const range = context.window.EngineGlassTransportBuilder.functionRange;
const before = profiles.map(params => factory.buildSpecularTransportWGSL(ray, params));
const factoryIdentity = context.window.EngineRayPassManifest, rayIdentity = context.window.EngineShaderChunks.webgpuRay;
vm.runInContext(shared, context);
const api = context.window.EngineReliefDirectionalBuilder;

test('standalone IIFE registers only the frozen VM builder API/revision metadata, without host or tools dependencies', () => {
  const isolated = { window: {} };
  vm.runInNewContext(shared, isolated);
  const builder = isolated.window.EngineReliefDirectionalBuilder;
  assert.deepEqual(Object.keys(isolated.window), ['EngineReliefDirectionalBuilder']);
  assert.deepEqual(Object.keys(builder), ['applyParentERPDirectionalSource', 'applySpecularReliefDirectionalGraph', 'applySolarParentERPDirectionalGraph', 'revision', 'revisions']);
  assert.equal(typeof builder.applyParentERPDirectionalSource, 'function');
  assert.equal(typeof builder.applySpecularReliefDirectionalGraph, 'function');
  assert.equal(typeof builder.applySolarParentERPDirectionalGraph, 'function');
  assert.equal(builder.revision, 'positive-grazing-v3+composition-v1');
  assert.equal(builder.revisions.parent, 'positive-grazing-v3'); assert.equal(builder.revisions.blend, 'composition-v1');
  assert.ok(Object.isFrozen(builder) && Object.isFrozen(builder.revisions));
  assert.doesNotMatch(shared, /\bimport\s|\bexport\s|require\s*\(|tools\/candidates|\bprocess\b|\bBuffer\b|\bfetch\s*\(/);
  assert.match(shared, /geometric containment, NOT coincident parent\/blended first roots/);
  assert.match(shared, /NOT a portable numerical certificate/);
});

test('registration alone leaves factory-default OFF graphs, source generator and manifest unchanged', () => {
  assert.equal(context.window.EngineRayPassManifest, factoryIdentity);
  assert.equal(context.window.EngineShaderChunks.webgpuRay, rayIdentity);
  profiles.forEach((params, i) => {
    const after = factory.buildSpecularTransportWGSL(ray, params);
    assert.equal(JSON.stringify(after), JSON.stringify(before[i]));
    const explicitOff = factory.buildSpecularTransportWGSL(ray, { ...params, reliefDirectionalBounds: false });
    assert.equal(JSON.stringify(explicitOff), JSON.stringify(before[i]));
    for (const text of Object.values(after.files)) assert.doesNotMatch(text, /parentERPDirectionalTrace|blendERPParentField/);
  });
});

test('manifest before-finalize integration equals tools after-finalize and explicitly pruned unfinalized composition for all five variants', () => {
  const selector = context.window.EngineWgslModuleSelector;
  profiles.forEach((params, i) => {
    const integrated = factory.buildSpecularTransportWGSL(ray, { ...params, reliefDirectionalBounds: true });
    const afterFinalize = applyBlendERPDirectionalGraph(before[i], range);
    const unprunedBase = factory.buildSpecularTransportWGSL(ray,
      { ...params, reliefDirectionalBounds: false, pruneStageFunctions: false });
    const unprunedCandidate = applyBlendERPDirectionalGraph(unprunedBase, range);
    const unprunedIntegrated = factory.buildSpecularTransportWGSL(ray,
      { ...params, reliefDirectionalBounds: true, pruneStageFunctions: false });
    assert.equal(Object.keys(integrated.files).length, 5);
    assert.equal(JSON.stringify(integrated.manifest), JSON.stringify(before[i].manifest));
    for (const [file, actual] of Object.entries(integrated.files)) {
      assert.equal(actual, afterFinalize.files[file], 'tools-after-finalize ' + file);
      assert.equal(unprunedIntegrated.files[file], unprunedCandidate.files[file], 'unpruned composition ' + file);
      assert.equal(actual, selector.selectStageModuleSource(unprunedCandidate.files[file], integrated.manifest.entryPoint),
        'before-finalize pruning ' + file);
      if (file !== 'specular-expand.wgsl') assert.equal(actual, before[i].files[file], 'unmodified non-Expand ' + file);
    }
    assert.match(integrated.files['specular-expand.wgsl'], /fn parentERPDirectionalTrace\(/);
    assert.match(integrated.files['specular-expand.wgsl'], /blendERPParentField/);
  });
});

test('manifest opt-in requires world relief geometry and the shared builder; OFF remains available without that builder', () => {
  for (const capabilities of [{ worldGeometry: false, globalRelief: true }, { worldGeometry: true, globalRelief: false }]) {
    assert.throws(() => factory.buildSpecularTransportWGSL(ray, { ...profiles[0], ...capabilities, reliefDirectionalBounds: true }),
      /Directional relief bounds require world relief geometry/);
  }
  const saved = context.window.EngineReliefDirectionalBuilder;
  try {
    delete context.window.EngineReliefDirectionalBuilder;
    assert.throws(() => factory.buildSpecularTransportWGSL(ray, { ...profiles[0], reliefDirectionalBounds: true }), /Shared relief bound builder missing/);
    assert.equal(JSON.stringify(factory.buildSpecularTransportWGSL(ray, { ...profiles[0], reliefDirectionalBounds: false })), JSON.stringify(before[0]));
  } finally { context.window.EngineReliefDirectionalBuilder = saved; }
});

test('all five stages across dry/full clear/cloud graphs are byte-identical to the exact tools composition', () => {
  for (const graph of before) {
    const frozen = Object.freeze({ ...graph, files: Object.freeze({ ...graph.files }) });
    const original = JSON.stringify(frozen), expected = applyBlendERPDirectionalGraph(frozen, range);
    const actual = api.applySpecularReliefDirectionalGraph(frozen, range);
    assert.equal(Object.keys(actual.files).length, 5);
    assert.notEqual(actual, frozen); assert.notEqual(actual.files, frozen.files);
    assert.equal(actual.manifest, frozen.manifest);
    assert.deepEqual(Object.keys(actual.files), Object.keys(expected.files));
    for (const [file, source] of Object.entries(actual.files)) {
      assert.equal(source, expected.files[file], file);
      if (file !== 'specular-expand.wgsl') assert.equal(source, frozen.files[file], 'non-Expand stage ' + file);
    }
    assert.equal(JSON.stringify(frozen), original);
    const expand = actual.files['specular-expand.wgsl'];
    for (const name of ['globalReliefField', 'intersectGlobalReliefDistance']) {
      assert.equal(range(expand, name).text, range(graph.files['specular-expand.wgsl'], name).text);
    }
    assert.equal(range(expand, 'parentERPDirectionalTrace').text, range(expected.files['specular-expand.wgsl'], 'parentERPDirectionalTrace').text);
    assert.equal(range(expand, 'globalReliefPointLocalTrace').text, range(expected.files['specular-expand.wgsl'], 'globalReliefPointLocalTrace').text);
    assert.match(expand, /field > 0.05 && field < 1e20/);
    assert.match(expand, /abs\(dot\(rd, direction\)\) > 0.05 \* rdLen/);
    assert.match(expand, /blendERPTangent, reach\)/);
  }
});

test('shared source/dependency/range and constant pins fail closed just like the isolated transform', () => {
  const graph = before[0], source = graph.files['specular-expand.wgsl'];
  const withSource = text => ({ ...graph, files: { ...graph.files, 'specular-expand.wgsl': text } });
  for (const name of ['globalReliefPointLocalTrace', 'globalReliefTraceSample', 'globalReliefPrimaryHeight',
    'globalReliefFineCoordinate', 'globalReliefDirection', 'globalReliefRadialAltitude', 'intersectGlobalReliefDistance']) {
    const original = range(source, name).text, changed = source.replace(original, original.replace('{', '{\n // drift'));
    assert.throws(() => api.applySpecularReliefDirectionalGraph(withSource(changed), range), /drift/);
  }
  assert.throws(() => api.applySpecularReliefDirectionalGraph(withSource(source.replace('const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;', 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.4;')), range), /constant drift/);
  assert.throws(() => api.applySpecularReliefDirectionalGraph(api.applySpecularReliefDirectionalGraph(graph, range), range), /Unmodified blend/);
  assert.throws(() => api.applySpecularReliefDirectionalGraph(graph, () => ({ start: -1, end: 0, text: '' })), /range drift/);
  assert.throws(() => api.applySpecularReliefDirectionalGraph(withSource(source + '\nfn blendERPConflict(){}'), range), /Unmodified blend/);
  for (const wrong of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => api.applySpecularReliefDirectionalGraph(wrong, range), /SpecularExpand/);
  }
  assert.throws(() => api.applySpecularReliefDirectionalGraph(graph), /functionRange/);
});

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', root));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates all five shared graph stages across dry/full clear/cloud profiles (not GPU acceptance)', {
  skip: !validator,
}, () => {
  for (const params of profiles) {
    const result = factory.buildSpecularTransportWGSL(ray, { ...params, reliefDirectionalBounds: true });
    for (const [file, input] of Object.entries(result.files)) {
      const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(validation.error); assert.equal(validation.status, 0, file + '\n' + validation.stdout + validation.stderr);
    }
  }
});
