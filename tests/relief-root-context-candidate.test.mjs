import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { buildReliefRootContextCandidate } from '../tools/relief-root-context-candidate.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const options = { maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true };
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, options).files['specular-solar-lighting.wgsl'];
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const stages = [buildBodyQueryStage(source, selector, groups),
  buildSkyQueryColorStage(source, selector, groups, { reference: true })];
const build = stage => buildReliefRootContextCandidate(stage, selector);
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]);
const initializer = `
  let qaDescriptor = u32(globalRelief[15]);
  let qaContext = QaReliefRootContext(qaDescriptor, u32(globalRelief[qaDescriptor + 2u]),
    globalRelief[qaDescriptor + 3u], globalRelief[qaDescriptor + 36u], globalReliefPointFrameAt(qaDescriptor));`;

for (const stage of stages) {
  test(`${stage.id}: only canonical root changes; every retained function and payload is byte-exact`, () => {
    const before = structuredClone(stage), candidate = build(stage);
    assert.deepEqual(stage, before);
    for (const name of names(stage.code)) {
      if (name !== 'intersectGlobalReliefDistance') assert.equal(fn(candidate.code, name), fn(stage.code, name), name);
    }
    const root = selector.functionRange(stage.code, 'intersectGlobalReliefDistance');
    const replacement = fn(candidate.code, 'intersectGlobalReliefDistance');
    const prefix = stage.code.slice(0, root.start) + replacement + stage.code.slice(root.end);
    assert.equal(candidate.code.slice(0, prefix.length), prefix, 'all original non-root bytes retained');
    assert.deepEqual(names(candidate.code).filter(name => !names(stage.code).includes(name)),
      ['qaRootField', 'qaRootLocalTrace', 'qaRootTraceSample']);
    assert.equal(candidate.code.match(/\bstruct QaReliefRootContext\b/g)?.length, 1);
    for (const name of ['globalReliefHeaderOk', 'globalReliefPointVector', 'pointHeightSample',
      'globalReliefField', 'globalReliefSampleHeight', 'parentERPDirectionalTrace']) {
      assert.equal(fn(candidate.code, name), fn(stage.code, name), name);
    }
  });

  test(`${stage.id}: initializer follows all admission guards; two calls and complete root math otherwise exact`, () => {
    const candidate = build(stage), root = fn(candidate.code, 'intersectGlobalReliefDistance');
    const original = fn(stage.code, 'intersectGlobalReliefDistance');
    assert.equal(root.split(initializer).length, 2);
    assert.ok(root.includes('  if (!(rdLen > 1.0e-12)) { return miss; }' + initializer));
    for (const guard of ['if (!globalReliefEnabled())', 'if (R < 0.5)', 'if (!(tEnter <= tExit))',
      'if (!(rdLen > 1.0e-12))']) assert.ok(root.indexOf(guard) < root.indexOf(initializer));
    assert.ok(root.indexOf(initializer) < root.indexOf('var trace ='));
    assert.ok(root.indexOf(initializer) < root.indexOf('for (var i'));
    assert.equal(root.match(/qaRootTraceSample\(/g)?.length, 2);
    let restored = root.replace(initializer, '');
    for (const t of ['t', 'tNext']) restored = restored.replace(
      `qaRootTraceSample(ro + rd * ${t}, rd, tangentSpeed, qaContext)`,
      `globalReliefTraceSample(ro + rd * ${t}, rd, tangentSpeed)`);
    assert.equal(restored, original, 'all step/overrelax/bracket/normalization/tolerance expressions unchanged');
  });

  test(`${stage.id}: exactly three immutable clones change metadata reads only`, () => {
    const candidate = build(stage);
    let trace = fn(candidate.code, 'qaRootTraceSample');
    assert.equal(trace.match(/ctx.parentBound/g)?.length, 2);
    assert.ok(trace.includes('let broad = length(pos - ctx.frame.anchor.xyz) - ctx.broadRadius;'));
    assert.ok(trace.includes('return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);'));
    trace = trace.replace('fn qaRootTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32, ctx: QaReliefRootContext)',
      'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32)')
      .replace('let d = ctx.descriptor;', 'let d = u32(globalRelief[15]);')
      .replace('length(pos - ctx.frame.anchor.xyz) - ctx.broadRadius', 'globalReliefPointDistanceAt(d, pos)')
      .replace('let frame = ctx.frame;', 'let frame = globalReliefPointFrameAt(d);')
      .replaceAll('ctx.parentBound', 'globalRelief[u32(globalRelief[15]) + 3u]')
      .replace('qaRootField(pos, d, frame, coordinate, ctx)', 'pointFusionField(pos, d, frame, coordinate)')
      .replace('qaRootLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), frame, coordinate, ctx)',
        'pointFusionLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), frame, coordinate)');
    assert.equal(trace, fn(stage.code, 'globalReliefTraceSample'));
    const field = fn(candidate.code, 'qaRootField');
    assert.equal(field.replace('fn qaRootField(', 'fn pointFusionField(')
      .replace(', ctx: QaReliefRootContext)', ')').replace('ctx.data', 'u32(globalRelief[d + 2u])'),
    fn(stage.code, 'pointFusionField'));
    const local = fn(candidate.code, 'qaRootLocalTrace');
    assert.equal(local.match(/ctx.parentBound/g)?.length, 2);
    assert.equal(local.replace('fn qaRootLocalTrace(', 'fn pointFusionLocalTrace(')
      .replace(', ctx: QaReliefRootContext)', ')').replace('ctx.data', 'u32(globalRelief[d + 2u])')
      .replaceAll('ctx.parentBound', 'globalRelief[d + 3u]'), fn(stage.code, 'pointFusionLocalTrace'));
    assert.doesNotMatch([field, local, fn(candidate.code, 'qaRootTraceSample')].join('\n'), /\bctx\s*(?:=|\.[\w.]+\s*=)/);
    assert.ok(candidate.code.includes('descriptor: u32, data: u32, parentBound: f32, broadRadius: f32, frame: PointHeightFrame,'));
  });

  test(`${stage.id}: no resources/layout changes; detached metadata and explicit QA-only acceptance`, () => {
    const before = structuredClone(stage), candidate = build(stage);
    assert.deepEqual(candidate.bindGroups, stage.bindGroups);
    for (const key of Object.keys(stage).filter(key => !['code', 'manifest'].includes(key))) assert.deepEqual(candidate[key], stage[key]);
    assert.deepEqual(candidate.code.match(/@group\([^\n]+/g), stage.code.match(/@group\([^\n]+/g));
    assert.deepEqual(candidate.code.match(/var<[^>]+>/g), stage.code.match(/var<[^>]+>/g));
    for (const [name, hash] of Object.entries(candidate.manifest.sourceFunctionHashes)) {
      assert.equal(createHash('sha256').update(fn(stage.code, name)).digest('hex'), hash);
    }
    for (const key of ['qaOnly', 'immutableSource', 'rootLocal', 'requiresImmutableFieldDuringRoot', 'preservesHeaderValidation']) {
      assert.equal(candidate.manifest[key], true);
    }
    for (const key of ['changesBindings', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(candidate.manifest[key], false);
    assert.match(candidate.manifest.activation, /^QA candidate only/);
    candidate.bindGroups[0].entries[0].visibility = 0;
    candidate.manifest.sourceFunctionHashes.globalReliefHeaderOk = 'changed';
    assert.deepEqual(stage, before);
  });
}

test('every pinned function rejects semantic or whitespace drift and duplicate definitions', () => {
  const pins = build(stages[0]).manifest.sourceFunctionHashes;
  for (const name of Object.keys(pins)) {
    for (const mode of ['drift', 'duplicate']) {
      const stage = structuredClone(stages[0]), original = fn(stage.code, name);
      stage.code = mode === 'drift' ? stage.code.replace(original, original.replace('{', '{\n  // drift'))
        : stage.code + '\n' + original;
      const before = structuredClone(stage);
      assert.throws(() => build(stage), /drift/, name + ':' + mode);
      assert.deepEqual(stage, before);
    }
  }
  for (const [before, after] of [['if (!(rdLen > 1.0e-12))', 'if (rdLen == 0.0)'],
    ['u32(globalRelief[d + 2u])', 'u32(globalRelief[d + 1u])'],
    ['globalRelief[d + 3u] * globalRelief[d + 3u]', 'globalRelief[d + 3u] + globalRelief[d + 3u]'],
    ['let stepLimit = 1024;', 'let stepLimit = 32;']]) {
    const stage = structuredClone(stages[0]); assert.ok(stage.code.includes(before));
    stage.code = stage.code.replace(before, after); assert.throws(() => build(stage), /drift/);
  }
});

test('specialization markers, namespaces and frame ABI fail closed', () => {
  for (const marker of ['singlePointReliefSource:v3-parent1-no-camera', 'pointSampleFusion:v3-single-invocation',
    'pointParentElision:exact-weight-one']) {
    for (const code of [stages[0].code.replace(marker, 'unsupported'), stages[0].code + `\n// ${marker}\n`]) {
      assert.throws(() => build({ ...stages[0], code }), /marker drift/);
    }
  }
  for (const name of ['QaReliefRootContext', 'qaRootTraceSample', 'qaRootField', 'qaRootLocalTrace', 'qaContext', 'qaDescriptor']) {
    assert.throws(() => build({ ...stages[0], code: stages[0].code + `\nconst ${name} = 0u;` }), /collision/);
    assert.doesNotThrow(() => build({ ...stages[0], code: stages[0].code + `\n// ${name}\n` }));
  }
  assert.throws(() => build({ ...stages[0], code: stages[0].code.replace('anchor: vec4f', 'anchor: vec3f') }), /frame layout/);
  assert.throws(() => build(build(stages[0])), /collision/);
});

test('malformed stages, resource layouts and dishonest selector ranges reject without caller mutation', () => {
  for (const stage of [null, {}, { ...stages[0], entryPoint: 'missing' }, { ...stages[0], bindGroups: [] },
    { ...stages[1], manifest: { reference: false } }]) assert.throws(() => build(stage));
  for (const edit of [stage => { stage.bindGroups[0].entries = stage.bindGroups[0].entries.filter(e => e.binding !== 18); },
    stage => { stage.bindGroups[0].entries.push(structuredClone(stage.bindGroups[0].entries.find(e => e.binding === 18))); },
    stage => { stage.bindGroups[0].entries.find(e => e.binding === 18).buffer.type = 'storage'; },
    stage => { stage.bindGroups[0].entries.find(e => e.binding === 18).buffer.hasDynamicOffset = true; },
    stage => { stage.bindGroups[0].entries.find(e => e.binding === 18).visibility = 0; },
    stage => { stage.code = stage.code.replace('var<storage, read> globalRelief:', 'var<storage, read_write> globalRelief:'); }]) {
    const stage = structuredClone(stages[0]); edit(stage); const before = structuredClone(stage);
    assert.throws(() => build(stage)); assert.deepEqual(stage, before);
  }
  for (const change of [range => ({ ...range, start: range.start + 1 }),
    range => ({ ...range, end: range.end + 1 }), range => ({ ...range, text: range.text + ' ' })]) {
    const bad = { ...selector, functionRange(code, name) { return change(selector.functionRange(code, name)); } };
    assert.throws(() => buildReliefRootContextCandidate(stages[0], bad), /range drift/);
  }
  assert.throws(() => buildReliefRootContextCandidate(stages[0], { ...selector, maskStageComments: () => '' }), /offset drift/);
});
