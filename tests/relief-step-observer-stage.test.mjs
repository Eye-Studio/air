import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildReliefStepObserverStage } from '../tools/relief-step-observer-stage.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[+group].entries.push({ binding: +binding, visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const generated = buildBodyQueryStage(source, selector, groups);
const retained = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/relief-frame-uniform-20261106/stages.json.gz', import.meta.url)))).root;
const build = stage => buildReliefStepObserverStage(stage, selector);
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]);
const inserts = [
  '\n  qaStepStats[qaStepId].x += 1u;',
  '\n    qaStepStats[qaStepId].y += 1u;',
  '\n    qaStoreStep(t, trace.x, 0.0);',
  '\n    qaStoreStep(tNext, nextTrace.x, 1.0);',
];
const setup = '\n  if (gid.x >= min(arrayLength(&qaStepStats), arrayLength(&qaStepRecords) / 2048u)) { return; }\n  qaStepId = gid.x;\n  qaStepStats[qaStepId] = vec4u(0u);';

for (const [label, stage, hash] of [
  ['generated', generated, 'b70c26077588dc1df6c5d0eb3aadc077c65e6b315209ea58bb0fb5e526b485c5'],
  ['retained', retained, '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc'],
]) {
  test(`${label}: pinned real source reverses exactly; every other function unchanged`, () => {
    assert.equal(createHash('sha256').update(stage.code).digest('hex'), hash);
    const before = structuredClone(stage), candidate = build(stage);
    assert.deepEqual(stage, before);
    let restored = candidate.code.slice(0, candidate.code.indexOf('\nvar<private> qaStepId:'));
    for (const insert of [...inserts, setup]) {
      assert.equal(restored.split(insert).length, 2);
      restored = restored.replace(insert, '');
    }
    assert.equal(restored, stage.code);
    for (const name of names(stage.code)) if (!['bodyQueryMain', 'intersectGlobalReliefDistance'].includes(name)) {
      assert.equal(fn(candidate.code, name), fn(stage.code, name), name);
    }
    assert.deepEqual(names(candidate.code), [...names(stage.code), 'qaStoreStep']);
    const root = fn(candidate.code, 'intersectGlobalReliefDistance');
    assert.ok(root.includes('-> f32 {' + inserts[0] + '\n  let miss = -1.0;'));
    assert.ok(root.includes('for (var i = 0; i < stepLimit; i = i + 1) {' + inserts[1] + '\n    var rate'));
    assert.ok(root.includes('var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);' + inserts[2]));
    assert.ok(root.includes('let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);' + inserts[3]));
  });

  test(`${label}: bounds precede all access and helper records overflow without out-of-bounds writes`, () => {
    const candidate = build(stage), entry = fn(candidate.code, 'bodyQueryMain');
    assert.ok(entry.includes('let count = min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults));\n  if (gid.x >= count) { return; }' + setup));
    assert.ok(entry.indexOf(setup) < entry.indexOf('let query ='));
    assert.equal(entry.replace(setup, ''), fn(stage.code, 'bodyQueryMain'));
    assert.equal(fn(candidate.code, 'qaStoreStep'), `fn qaStoreStep(t: f32, field: f32, kind: f32) {
  let eventIndex = qaStepStats[qaStepId].z;
  qaStepStats[qaStepId].z += 1u;
  if (eventIndex >= 2048u) {
    qaStepStats[qaStepId].w += 1u;
    return;
  }
  qaStepRecords[qaStepId * 2048u + eventIndex] = vec4f(t, field, kind, 0.0);
}`);
  });

  test(`${label}: detached layouts and QA manifest expose exact ABI`, () => {
    const before = structuredClone(stage), candidate = build(stage);
    assert.deepEqual(candidate.bindGroups.slice(0, 3), stage.bindGroups.slice(0, 3));
    assert.deepEqual(candidate.bindGroups[3].entries, [...stage.bindGroups[3].entries,
      ...[4, 5].map(binding => ({ binding, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } }))]);
    for (const key of Object.keys(stage).filter(key => !['code', 'manifest', 'bindGroups'].includes(key))) assert.deepEqual(candidate[key], stage[key]);
    for (const [key, value] of Object.entries({ qaOnly: true, slotsPerQuery: 2048, stepStride: 16, statsStride: 16,
      stepBinding: 4, statsBinding: 5, runtimeQueryLimit: 12, qualityAccepted: false, performanceAccepted: false, fullSceneAccepted: false })) assert.equal(candidate.manifest[key], value);
    candidate.bindGroups[0].entries.length = 0;
    candidate.manifest.qaOnly = false;
    assert.deepEqual(stage, before);
  });
}

test('source, namespace, binding, options and selector drift fail closed', () => {
  for (const [before, after] of [
    ['let stepLimit = 1024;', 'let stepLimit = 32;'],
    ['var trace = globalReliefTraceSample(', 'let trace = globalReliefTraceSample('],
    ['rd * tNext', 'rd * (tNext + 1.0)'], ['if (gid.x >= count)', 'if (gid.x > count)'],
  ]) {
    assert.ok(generated.code.includes(before));
    assert.throws(() => build({ ...generated, code: generated.code.replace(before, after) }), /source drift/);
  }
  for (const name of ['qaStepId', 'qaStepStats', 'qaStepRecords', 'qaStoreStep']) {
    assert.throws(() => build({ ...generated, code: generated.code + `\nconst ${name} = 0u;` }), /collision/);
  }
  for (const binding of [4, 5]) {
    const stage = structuredClone(generated); stage.bindGroups[3].entries.push({ binding });
    assert.throws(() => build(stage), /collision/);
  }
  assert.throws(() => build(build(generated)), /collision/);
  assert.throws(() => buildReliefStepObserverStage(generated, selector, {}), /no options/);
  for (const change of [r => ({ ...r, start: r.start + 1 }), r => ({ ...r, end: r.end + 1 }), r => ({ ...r, text: r.text + ' ' })]) {
    assert.throws(() => buildReliefStepObserverStage(generated, { ...selector,
      functionRange(code, name) { return change(selector.functionRange(code, name)); } }), /range drift/);
  }
});

test('unsupported stage and forged layouts reject without changing caller', () => {
  for (const stage of [null, {}, { ...generated, entryPoint: 'other' }, { ...generated, bindGroups: [] }]) assert.throws(() => build(stage));
  for (const edit of [e => e.pop(), e => e.push(structuredClone(e[0])), e => { e[0].buffer.type = 'storage'; },
    e => { e[1].visibility = 0; }, e => { e[0].buffer.hasDynamicOffset = true; }, e => { e[0].sampler = {}; }]) {
    const stage = structuredClone(generated); edit(stage.bindGroups[3].entries);
    const before = structuredClone(stage); assert.throws(() => build(stage), /layout/); assert.deepEqual(stage, before);
  }
});
