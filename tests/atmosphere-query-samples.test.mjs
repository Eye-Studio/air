import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildAtmosphereQueryCounters} from '../tools/helpers/atmosphere-query-counters.mjs';
import {buildAtmosphereQuerySamples as build} from '../tools/helpers/atmosphere-query-samples.mjs';

const {archive, blob} = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-budget-20261111/', import.meta.url), [
  ['../rocket-camera-residency-20261111/captures-v2.json.gz', '7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz', '7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
]);
const originals = ['same-frame-hdr', 'full-frame-abbaab'].map(name =>
  blob(archive.cases[name].files['probe/budget-candidate-atmosphere.wgsl']).toString());
const window = {};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), {window});
const selector = window.EngineWgslModuleSelector;
const create = (source = originals[1]) => build(source, {selector});
const fn = (source, name) => selector.functionRange(source, name).text;
const remove = source => source.replace(/\/\* QA_ATMOSPHERE_SAMPLE_BEGIN \*\/[\s\S]*?\/\* QA_ATMOSPHERE_SAMPLE_END \*\//g, '');

test('both authenticated actual sources recover complete original counter instrumentation byte-for-byte', () => {
  for (const source of originals) {
    const sampled = create(source), counted = buildAtmosphereQueryCounters(source, {selector});
    assert.equal(remove(sampled.source), counted.source);
    assert.deepEqual(sampled.labels, counted.labels);
    selector.selectStageModuleSource(sampled.source, 'atmosphereMain');
    const main = fn(sampled.source, 'atmosphereMain');
    assert.ok(main.indexOf('{ return; }') < main.indexOf('qaAtmosphereSamplePixel ='));
    assert.ok(main.indexOf('qaAtmosphereSampleNext = 0u;') < main.indexOf('applyProEffectsAtmos'));
  }
});

test('16x16 pixels and12 ordinals have unique bounded3072 indices, including last slot', () => {
  const source = create().source, main = fn(source, 'atmosphereMain'), begin = fn(source, 'qaAtmosphereSampleBegin');
  assert.match(main, /\.x % 32u == 16u && qaAtmosphereSamplePixel\.y % 20u == 10u/);
  assert.match(main, /\.x < 512u && qaAtmosphereSamplePixel\.y < 320u/);
  const expression = begin.match(/qaAtmosphereSampleIndex = ([^;]+);/)[1]
    .replace(/qaAtmosphereSamplePixel\.x/g, 'x').replace(/qaAtmosphereSamplePixel\.y/g, 'y')
    .replace(/\b(\d+)u\b/g, '$1').replace('y / 20', 'Math.floor(y / 20)').replace('x / 32', 'Math.floor(x / 32)');
  const index = new Function('x', 'y', 'ordinal', 'return ' + expression), ids = new Set();
  let pixels = 0;
  for (let y = 0; y < 320; y++) for (let x = 0; x < 512; x++) if (x % 32 === 16 && y % 20 === 10) {
    pixels++; for (let ordinal = 0; ordinal < 12; ordinal++) {
      const id = index(x, y, ordinal); assert.ok(id >= 0 && id < 3072); assert.ok(!ids.has(id)); ids.add(id);
    }
  }
  assert.equal(pixels, 256); assert.equal(ids.size, 3072); assert.equal(index(496, 310, 11), 3071);
  assert.ok(begin.indexOf('qaAtmosphereSampleNext += 1u') < begin.indexOf('ordinal < 12u'));
  assert.match(begin, /qaAtmosphereSampleIndex < arrayLength\(&qaAtmosphereSampleRecords\)/);
});

test('128B record ABI has8 vec4u rows, raw float bitcasts, poison defaults and metadata magic', () => {
  const result = create(), source = result.source;
  assert.equal(result.recordBytes, 128); assert.equal(result.recordCount, 3072);
  assert.match(source, /struct QaAtmosphereSampleRecord \{ data: array<vec4u, 8>, \}/);
  assert.match(source, /@group\(2\) @binding\(1\) var<storage, read_write> qaAtmosphereSampleRecords: array<QaAtmosphereSampleRecord>;/);
  assert.match(source, /data\[i\] = vec4u\(0x7fc00000u\)/);
  for (const text of ['data[0] = bitcast<vec4u>(vec4f(ro, minT))', 'data[1] = bitcast<vec4u>(vec4f(rd, maxT))',
    'data[2] = bitcast<vec4u>(vec4f(tEnter, tExit, t, f))', 'data[5] = bitcast<vec4u>(trace)',
    'data[6] = bitcast<vec4u>(nextTrace)', 'data[7] = vec4u(qaAtmosphereSamplePixel, ordinal, 0x41515259u)']) assert.ok(source.includes(text), text);
  const finish = fn(source, 'qaAtmosphereSampleFinish');
  assert.match(finish, /vec4u\(bitcast<u32>\(finalT\), bitcast<u32>\(finalF\), bitcast<u32>\(result\), kind\)/);
  assert.ok(finish.indexOf('if (!qaAtmosphereSampleActive) { return; }') < finish.indexOf('qaAtmosphereSampleRecords['));
});

test('all9 original returns publish distinct classes immediately before unchanged return expressions', () => {
  const {source, returnClasses} = create(), query = fn(source, 'intersectGlobalReliefDistance');
  assert.deepEqual(returnClasses, {disabled: 1, invalidRadius: 2, emptyInterval: 3, invalidDirection: 4,
    initialHit: 5, toleranceHit: 6, bracketHit: 7, intervalComplete: 8, iterationLimit: 9});
  const calls = [...query.matchAll(/qaAtmosphereSampleFinish\((miss|t|tNext|tHit), (\d+)u, ([^\n]+)\);\n  \/\* QA_ATMOSPHERE_SAMPLE_END \*\/return (miss|t|tNext|tHit);/g)];
  assert.equal(calls.length, 9); assert.deepEqual(calls.map(m => Number(m[2])), [1,2,3,4,5,6,7,8,9]);
  for (const call of calls) assert.equal(call[1], call[4]);
  for (const call of calls.slice(0, 4)) assert.equal(call[3], '-1.0e30, -1.0e30');
  assert.doesNotMatch(query, /bitcast<f32>\(0x7fc00000u\)/, 'WGSL cannot materialize a NaN constant expression');
  for (const call of calls.slice(4)) assert.equal(call[3], 't, f');
  assert.equal(remove(query), fn(buildAtmosphereQueryCounters(originals[1], {selector}).source, 'intersectGlobalReliefDistance'));
});

test('iteration/retry/stagnation/backwards increments stay within their original control flow', () => {
  const source = create().source, query = fn(source, 'intersectGlobalReliefDistance');
  const loop = query.indexOf('for (var i = 0; i < stepLimit; i = i + 1) {');
  assert.ok(loop < query.indexOf('data[4].x += 1u'));
  assert.ok(query.indexOf('retryConservative = true;') < query.indexOf('data[4].y += 1u'));
  assert.ok(query.indexOf('data[4].y += 1u') < query.indexOf('continue;'));
  assert.match(query, /if \(tNext == t\) \{ qaAtmosphereSampleRecord\.data\[4\]\.z \+= 1u; \}/);
  assert.match(query, /if \(tNext < t\) \{ qaAtmosphereSampleRecord\.data\[4\]\.w \+= 1u; \}/);
  assert.ok(query.indexOf('var tNext = min(t + stepT, tExit);') < query.indexOf('if (tNext == t)'));
  assert.ok(query.indexOf('let fNext = nextTrace.x;') < query.indexOf('data[6] = bitcast<vec4u>(nextTrace)'));
});

test('collisions, repeat instrumentation and return/arithmetic drift reject without changing existing pins', () => {
  for (const extra of ['@group(2) @binding(1) var<storage,read_write> other: array<u32>;',
    'fn qaAtmosphereSampleCollision() {}', 'struct QaAtmosphereSampleCollision { x: u32, }',
    '// QA_ATMOSPHERE_SAMPLE_BEGIN']) assert.throws(() => create(originals[1] + '\n' + extra), /collision/);
  for (const [from, to] of [['return tHit;', 'return tNext;'], ['return miss;', 'return 0.0;'],
    ['t = tNext;', 't = tNext + 1.0;'], ['trace.w < 0.5', 'trace.w <= 0.5']])
    assert.throws(() => create(originals[1].replace(from, to)), /function drift/);
  assert.throws(() => create(create().source)); assert.throws(() => build(originals[1], {}), /selector/);
  assert.throws(() => create(originals[1] + '\n// unpinned full-source drift'), /complete source drift/);
  assert.throws(() => create(originals[1].replace('let disc = b * b - a * c;', 'let disc = b * b + a * c;')), /complete source drift/);
});
