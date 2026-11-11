import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync, existsSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildAtmosphereQueryCounters as build} from '../tools/helpers/atmosphere-query-counters.mjs';

const {archive, blob} = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-budget-20261111/', import.meta.url), [
  ['../rocket-camera-residency-20261111/captures-v2.json.gz', '7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz', '7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
]);
const sources = ['same-frame-hdr', 'full-frame-abbaab'].map(name =>
  blob(archive.cases[name].files['probe/budget-candidate-atmosphere.wgsl']).toString());
const window = {};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), {window});
const selector = window.EngineWgslModuleSelector, source = sources[1];
const instrument = (value = source) => build(value, {selector});
const range = (source, name) => selector.functionRange(source, name).text;
function removeCounters(source) {
  return source.replace(/\n\/\/ QA-only per-invocation work counts, not performance measurements\.[\s\S]*$/, '')
    .replace(/\n    if \(trace\.z \/ rdLen < abs\(f\) \/ rate \* factor\) \{ qaAtmosphereQueryCounters\[12u\] \+= 1u; \}/g, '')
    .replace(/\n[ \t]*qaAtmosphereQueryCounters\[\d+u\] \+= 1u;/g, '')
    .replace(/^  textureStore\(qaAtmosphereQueryCounterTexture, pixel, [0-3], vec4u\([^\n]+\)\);\n/gm, '');
}

test('both authenticated captured candidates retain every original byte after removing only counters', () => {
  for (const original of sources) {
    const result = instrument(original);
    assert.equal(removeCounters(result.source), original);
    assert.equal(result.labels.length, 16); assert.equal(new Set(result.labels).size, 16);
    assert.equal(selector.selectStageModuleSource(result.source, 'atmosphereMain').includes('qaAtmosphereQueryCounterTexture'), true);
  }
  const actual = new URL('../.air-agents/rocket-atmosphere-budget-fullframe-pair-rhi-gpu-20261111/probe/budget-candidate-atmosphere.wgsl', import.meta.url);
  if (existsSync(actual)) assert.equal(readFileSync(actual, 'utf8'), source, 'specified actual input matches tracked archive');
});

test('function-entry slots and conditional slots match the exact requested semantics', () => {
  const {source: output, labels} = instrument();
  const names = ['integrateAtmosphereSegment', 'integrateAtmosphereSegmentBounded', 'integrateAtmosphereSegmentUnoccluded',
    'opticalDepthToSun', 'opticalDepthToSunUnoccluded', 'intersectGravityBody', 'intersectGlobalReliefDistance',
    'globalReliefTraceSample', 'globalReliefField', null, 'globalReliefPointLocalTrace'];
  for (const [slot, name] of names.entries()) if (name)
    assert.ok(range(output, name).split('{')[1].startsWith(`\n  qaAtmosphereQueryCounters[${slot}u] += 1u;\n`), name);
  const root = range(output, 'intersectGlobalReliefDistance'), bounded = range(output, 'integrateAtmosphereSegmentBounded');
  assert.match(root, /for \(var i = 0; i < stepLimit; i = i \+ 1\) \{\n    qaAtmosphereQueryCounters\[9u\]/);
  assert.match(root, /if \(globalRelief\[0\] >= 3\.0 && trace\.w < 0\.5\) \{\n      qaAtmosphereQueryCounters\[11u\]/);
  const step = root.indexOf('let stepT = min(abs(f) / rate * factor, trace.z / rdLen);');
  assert.ok(step < root.indexOf('if (trace.z / rdLen < abs(f) / rate * factor)'));
  assert.ok(root.indexOf('qaAtmosphereQueryCounters[12u]') < root.indexOf('var tNext = min(t + stepT, tExit);'));
  assert.match(bounded, /remainingBudget -= charge;\n          visible = true;\n          qaAtmosphereQueryCounters\[13u\]/);
  assert.match(bounded, /if \(!visible\) \{\n        qaAtmosphereQueryCounters\[14u\]/);
  assert.match(range(output, 'integrateAtmosphereSegment'), /if \(traceBody\) \{\n    qaAtmosphereQueryCounters\[15u\]/);
  assert.equal(labels[12], 'supportClampedSteps'); assert.equal(labels[14], 'retainedVisibilityQueries');
  labels[0] = 'mutated'; assert.equal(instrument().labels[0], 'canonicalSegmentCalls');
});

test('private array and four layer stores publish indices0..15 before original final color store, after bounds exit', () => {
  const {source: output} = instrument(), main = range(output, 'atmosphereMain');
  assert.match(output, /var<private> qaAtmosphereQueryCounters: array<u32, 16>;/);
  assert.match(output, /@group\(2\) @binding\(0\) var qaAtmosphereQueryCounterTexture: texture_storage_2d_array<rgba32uint, write>;/);
  const stores = [...main.matchAll(/textureStore\(qaAtmosphereQueryCounterTexture, pixel, (\d), vec4u\(([^\n]+)\)\);/g)];
  assert.equal(stores.length, 4);
  for (const [layer, match] of stores.entries()) {
    assert.equal(Number(match[1]), layer);
    assert.deepEqual([...match[2].matchAll(/qaAtmosphereQueryCounters\[(\d+)u\]/g)].map(m => Number(m[1])),
      Array.from({length: 4}, (_, lane) => layer * 4 + lane));
    assert.ok(match.index > main.indexOf('{ return; }'));
    assert.ok(match.index < main.indexOf('textureStore(fxColor'));
  }
  assert.equal((main.match(/textureStore\(fxColor/g) || []).length, 1);
  assert.doesNotMatch(output, /atomicAdd|workgroupBarrier|storageBarrier/);
});

test('group2, namespace, missing selector, repeated instrumentation and all target function drift reject', () => {
  for (const extra of ['@group(2) @binding(9) var<uniform> unrelated: vec4u;',
    '@group(0x02u) @binding(0) var<uniform> unrelated: vec4u;',
    'const groupAlias = 2; @group(groupAlias) @binding(0) var<uniform> unrelated: vec4u;',
    'fn qaAtmosphereQueryCollision() {}']) assert.throws(() => instrument(source + '\n' + extra), /collision|group expression/);
  for (const name of ['integrateAtmosphereSegment', 'integrateAtmosphereSegmentBounded', 'integrateAtmosphereSegmentUnoccluded',
    'opticalDepthToSun', 'opticalDepthToSunUnoccluded', 'intersectGravityBody', 'intersectGlobalReliefDistance',
    'globalReliefTraceSample', 'globalReliefField', 'globalReliefPointLocalTrace', 'atmosphereMain']) {
    const original = range(source, name), modified = original.replace('{', '{\n  // drift');
    assert.throws(() => instrument(source.replace(original, modified)), /function drift/);
    assert.throws(() => instrument(source.replace(original, '')));
  }
  assert.throws(() => instrument(source.replace('trace.w < 0.5', 'trace.w <= 0.5')), /function drift/);
  assert.throws(() => instrument(source.replace('if (!visible)', 'if (visible)')), /function drift/);
  assert.throws(() => instrument(instrument().source), /already instrumented/);
  assert.throws(() => build(source, {}), /selector/);
  assert.throws(() => instrument(source + '\n' + range(source, 'opticalDepthToSun')));
});

test('comments cannot create collisions or replace anchors, and remain exact', () => {
  const comment = '// @group(2) qaAtmosphereQueryCounters textureStore(fxColor, pixel, vec4f(color, 1.0));\n';
  const original = comment + source;
  assert.equal(removeCounters(instrument(original).source), original);
  const main = range(source, 'atmosphereMain');
  const hidden = main.replace('  textureStore(fxColor, pixel, vec4f(color, 1.0));', '  // textureStore(fxColor, pixel, vec4f(color, 1.0));');
  assert.throws(() => instrument(source.replace(main, hidden)), /function drift/);
});
