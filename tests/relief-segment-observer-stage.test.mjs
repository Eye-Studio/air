import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildReliefSegmentObserverStage } from '../tools/relief-segment-observer-stage.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const code = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const bindGroups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  bindGroups[+group].entries.push({ binding: +binding, visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const stage = { id: 'specularSolarLighting', entryPoint: 'specularMain', code, bindGroups,
  foreignMetadata: { nested: ['unchanged'] }, manifest: { fixture: true } };
const build = value => buildReliefSegmentObserverStage(value, selector);
const fn = (source, name) => selector.functionRange(source, name).text;
const names = source => [...selector.maskStageComments(source).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]);

test('actual generated Solar source yields exact observer entry/ABI with actual WGSL position publication', () => {
  const result = build(stage);
  assert.equal(result.id, 'reliefSegmentObserver'); assert.equal(result.entryPoint, 'qaReliefSegmentObserverMain');
  assert.equal(fn(result.code, result.entryPoint), `fn qaReliefSegmentObserverMain(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= min(arrayLength(&qaReliefSegmentInputs), arrayLength(&qaReliefSegmentOutputs))) { return; }
  let sample = qaReliefSegmentInputs[idx];
  let position = sample.origin + sample.direction * sample.parameter;
  qaReliefSegmentOutputs[idx] = vec4f(position, globalReliefField(position));
}`);
  assert.ok(result.code.includes('struct QaReliefSegmentInput { origin: vec3f, parameter: f32, direction: vec3f, pad: f32, }'));
  assert.ok(result.code.includes('@compute @workgroup_size(64, 1, 1)\nfn qaReliefSegmentObserverMain'));
  assert.ok(result.code.includes('@group(3) @binding(0) var<storage, read> qaReliefSegmentInputs: array<QaReliefSegmentInput>;'));
  assert.ok(result.code.includes('@group(3) @binding(4) var<storage, read_write> qaReliefSegmentOutputs: array<vec4f>;'));
  assert.deepEqual(result.bindGroups[3].entries, [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } },
  ]);
  assert.equal(result.manifest.inputStride, 32); assert.equal(result.manifest.outputStride, 16);
  assert.equal(result.manifest.recordsActualWgslPosition, true);
});

test('every retained field function is byte-identical; root/counters/transport and unused bindings are pruned', () => {
  const result = build(stage), included = names(result.code).filter(name => name !== result.entryPoint);
  assert.equal(included.length, 23);
  for (const name of included) assert.equal(fn(result.code, name), fn(stage.code, name), name);
  for (const name of ['globalReliefField', 'pointHeightCoordinate', 'pointHeightSample', 'globalReliefPointFrameAt',
    'globalReliefPointVector', 'globalReliefRadialAltitude', 'globalReliefWrapX', 'globalReliefSampleHeight']) assert.ok(included.includes(name));
  assert.doesNotMatch(selector.maskStageComments(result.code), /\b(?:fn intersectGravityBody|fn specularMain|fn pointFusionLocalTrace|var<private>)\b/);
  assert.equal((result.code.match(/@compute\b/g) ?? []).length, 1);
  const bindings = result.bindGroups.flatMap((group, i) => group.entries.map(entry => `${i}:${entry.binding}`));
  assert.deepEqual(bindings, ['0:0', '0:18', '3:0', '3:4']);
  for (const entry of result.bindGroups[0].entries) assert.deepEqual(entry, stage.bindGroups[0].entries.find(original => original.binding === entry.binding));
  assert.equal(result.manifest.closureSHA256, '7aa767f219df6fcc96c859df8611fb62d2422708fe4bd5b6eb7d1e3c4c2b2670');
});

test('published wrap-comment form is separately pinned and retained verbatim, never rewritten', () => {
  const variant = structuredClone(stage);
  const original = fn(code, 'globalReliefWrapX');
  const published = original.replace('  // Most filtered neighbors are already in range or cross one longitude seam.\n', '')
    .replace('  // Keep remainder operands', '\n  // Keep remainder operands');
  variant.code = variant.code.replace(original, published);
  const result = build(variant);
  assert.equal(fn(result.code, 'globalReliefWrapX'), published);
  assert.equal(result.manifest.closureSHA256, '8546ba9e9606ea1576ca4c37878505cb4730b6f8e82b69498017f63f7077ca34');
});

test('caller and nested layouts/metadata are cloned; no acceptance or production registration', () => {
  const before = structuredClone(stage), result = build(stage);
  assert.deepEqual(stage, before); assert.deepEqual(result.foreignMetadata, stage.foreignMetadata);
  result.foreignMetadata.nested.push('new'); result.bindGroups[0].entries[0].visibility = 0;
  assert.deepEqual(stage, before);
  const fresh = build(stage);
  assert.match(fresh.manifest.activation, /^QA observer only/);
  for (const key of ['canRejectRay', 'mappingCertificate', 'portableWgslCertificate', 'qualityAccepted', 'performanceAccepted', 'fullSceneAccepted']) {
    assert.equal(fresh.manifest[key], false);
  }
  assert.equal(fresh.manifest.qaOnly, true);
});

test('whole closure pins reject every included function mutation, including samplers and coordinate/frame math', () => {
  const included = names(build(stage).code).filter(name => name !== 'qaReliefSegmentObserverMain');
  for (const name of included) {
    const variant = structuredClone(stage), original = fn(code, name);
    variant.code = variant.code.replace(original, original.replace('{', '{\n  /* changed */'));
    assert.throws(() => build(variant), /closure drift/, name);
  }
  for (const [before, after] of [['globalRelief[offset + 1u]', 'globalRelief[offset + 2u]'],
    ['return globalReliefRadialAltitude(pos) - sample.x;', 'return globalReliefRadialAltitude(pos) + sample.x;']]) {
    assert.ok(code.includes(before)); assert.throws(() => build({ ...stage, code: code.replace(before, after) }), /closure drift/);
  }
});

test('namespace, specialization, frame ABI and group3 source/layout collisions reject', () => {
  for (const name of ['QaReliefSegmentInput', 'qaReliefSegmentInputs', 'qaReliefSegmentOutputs', 'qaReliefSegmentObserverMain']) {
    assert.throws(() => build({ ...stage, code: code + `\nconst ${name} = 0u;` }), /collision/);
    assert.doesNotThrow(() => build({ ...stage, code: code + `\n// ${name}\n` }));
  }
  for (const marker of ['singlePointReliefSource:v3-parent1-no-camera', 'pointSampleFusion:v3-single-invocation', 'pointParentElision:exact-weight-one']) {
    assert.throws(() => build({ ...stage, code: code.replace(marker, 'unsupported') }), /marker drift/);
    assert.throws(() => build({ ...stage, code: code + `\n// ${marker}\n` }), /marker drift/);
  }
  for (const text of ['@group(3) @binding(0) var<storage, read> foreign: array<f32>;',
    '@binding(4) @group ( 3 ) var<storage, read_write> foreign: array<f32>;']) {
    assert.throws(() => build({ ...stage, code: code + '\n' + text }), /group3 source collision/);
  }
  assert.throws(() => build({ ...stage, bindGroups: [...bindGroups, { entries: [{ binding: 4 }] }] }), /three-group/);
  for (const [before, after] of [['anchor: vec4f', 'anchor: vec3f'], ['camPosFov: vec4f', 'camPosFov: vec3f']]) {
    assert.throws(() => build({ ...stage, code: code.replace(before, after) }), /layout drift/);
  }
});

test('malformed stages, writable relief, missing/duplicate bindings and invalid scene metadata fail closed', () => {
  for (const value of [null, {}, { ...stage, entryPoint: 'missing' }, { ...stage, bindGroups: [] }]) assert.throws(() => build(value));
  for (const edit of [value => { value.bindGroups[0].entries = value.bindGroups[0].entries.filter(entry => entry.binding !== 18); },
    value => { value.bindGroups[0].entries.push(structuredClone(value.bindGroups[0].entries.find(entry => entry.binding === 18))); },
    value => { value.bindGroups[0].entries.find(entry => entry.binding === 18).buffer.type = 'storage'; },
    value => { value.bindGroups[0].entries.find(entry => entry.binding === 18).buffer.hasDynamicOffset = true; },
    value => { value.bindGroups[0].entries.find(entry => entry.binding === 0).buffer.type = 'storage'; },
    value => { value.code = value.code.replace('var<storage, read> globalRelief:', 'var<storage, read_write> globalRelief:'); }]) {
    const variant = structuredClone(stage); edit(variant); const before = structuredClone(variant);
    assert.throws(() => build(variant)); assert.deepEqual(variant, before);
  }
});

test('dishonest selector offsets or rewritten retained math reject', () => {
  for (const change of [range => ({ ...range, start: range.start + 1 }), range => ({ ...range, end: range.end + 1 }),
    range => ({ ...range, text: range.text + ' ' })]) {
    const bad = { ...selector, functionRange(source, name) { return change(selector.functionRange(source, name)); } };
    assert.throws(() => buildReliefSegmentObserverStage(stage, bad), /range drift/);
  }
  const bad = { ...selector, selectStageModuleSource(source, entryPoint) {
    return selector.selectStageModuleSource(source, entryPoint).replace('let position = sample.origin + sample.direction * sample.parameter;',
      'let position = sample.origin;');
  } };
  assert.throws(() => buildReliefSegmentObserverStage(stage, bad), /entry drift/);
});

test('optional coordinate output retains exact canonical closure and uses a structured 32-byte record', () => {
  const before = structuredClone(stage);
  const normal = build(stage), result = buildReliefSegmentObserverStage(stage, selector, { coordinates: true });
  assert.equal(result.manifest.outputStride, 32);
  assert.equal(result.manifest.recordsActualWgslCoordinates, true);
  assert.equal(result.manifest.coordinateFunction, 'pointHeightCoordinate');
  assert.equal(result.bindGroups[3].entries[1].buffer.minBindingSize, 32);
  assert.ok(result.code.includes('struct QaReliefSegmentOutput { positionField: vec4f, coordinate: vec4f, }'));
  assert.ok(result.code.includes('array<QaReliefSegmentOutput>;'));
  const entry = fn(result.code, result.entryPoint);
  assert.ok(entry.includes('let coordinate = pointHeightCoordinate(globalReliefPointFrameAt(u32(globalRelief[15])), position);'));
  assert.ok(entry.includes('qaReliefSegmentOutputs[idx].coordinate = vec4f(coordinate, 0.0, 0.0);'));
  assert.ok(entry.includes('qaReliefSegmentOutputs[idx].positionField = vec4f(position, globalReliefField(position));'));
  assert.equal(result.manifest.closureSHA256, normal.manifest.closureSHA256);
  assert.deepEqual(names(result.code), names(normal.code));
  for (const name of names(result.code).filter(n => n !== result.entryPoint)) {
    assert.equal(fn(result.code, name), fn(stage.code, name));
  }
  assert.deepEqual(stage, before);
  assert.deepEqual(buildReliefSegmentObserverStage(stage, selector, { coordinates: false }), normal);
  assert.throws(() => build({ ...stage, code: code + '\nconst QaReliefSegmentOutput = 0u;' }), /collision/);
});

test('coordinate mode rejects malformed option values instead of enabling a different pass', () => {
  for (const options of [null, [], 'coordinates', { coordinates: 1 }, { coordinates: 'yes' }, { unexpected: true },
    { samples: true }, { coordinates: true, samples: 1 }, { geography: true },
    { coordinates: true, geography: true }, { coordinates: true, samples: true, geography: 'true' }]) {
    assert.throws(() => buildReliefSegmentObserverStage(stage, selector, options), /options/);
  }
});

test('geography observation adds two canonical vec4 records while all earlier modes remain unchanged', () => {
  const previous = buildReliefSegmentObserverStage(stage, selector, { coordinates: true, samples: true });
  const result = buildReliefSegmentObserverStage(stage, selector, { coordinates: true, samples: true, geography: true });
  assert.equal(result.manifest.outputStride, 80); assert.equal(result.bindGroups[3].entries[1].buffer.minBindingSize, 80);
  assert.equal(result.manifest.recordsActualWgslGeography, true); assert.equal(result.manifest.recordsActualWgslRadial, true);
  assert.equal(result.manifest.closureSHA256, previous.manifest.closureSHA256);
  assert.deepEqual(names(result.code), names(previous.code));
  const body = fn(result.code, result.entryPoint);
  for (const text of ['let direction = globalReliefDirection(position);', 'let latLon = globalReliefLatLon(direction);',
    'geographyDirection = vec4f(direction, latLon.x);', 'globalReliefSampleHeight(latLon.x, latLon.y)',
    'globalReliefRadialAltitude(position), 0.0);']) assert.ok(body.includes(text), text);
  for (const name of names(result.code).filter(n => n !== result.entryPoint)) assert.equal(fn(result.code, name), fn(code, name));
  assert.deepEqual(buildReliefSegmentObserverStage(stage, selector, { coordinates: true, samples: true, geography: false }), previous);
});

test('point sample option adds one canonical sample vec4 without changing either earlier ABI', () => {
  const stage32 = buildReliefSegmentObserverStage(stage, selector, { coordinates: true });
  const result = buildReliefSegmentObserverStage(stage, selector, { coordinates: true, samples: true });
  assert.equal(result.manifest.outputStride, 48); assert.equal(result.bindGroups[3].entries[1].buffer.minBindingSize, 48);
  assert.equal(result.manifest.recordsActualWgslPointSample, true);
  assert.equal(result.manifest.closureSHA256, stage32.manifest.closureSHA256);
  assert.deepEqual(names(result.code), names(stage32.code));
  assert.ok(result.code.includes('pointSample: vec4f,'));
  assert.ok(result.code.includes('pointHeightSample(u32(globalRelief[u32(globalRelief[15]) + 2u]),'));
  assert.ok(result.code.includes('qaReliefSegmentOutputs[idx].pointSample = vec4f(pointSample, 0.0, 0.0);'));
  assert.deepEqual(buildReliefSegmentObserverStage(stage, selector, { coordinates: true, samples: false }), stage32);
  for (const name of names(result.code).filter(n => n !== result.entryPoint)) assert.equal(fn(result.code, name), fn(code, name));
});
