import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildReliefQueryCounters, analyzeReliefQueryCounters } from '../tools/relief-query-counters.mjs';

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
const retained = JSON.parse(gunzipSync(readFileSync(new URL(
  '../docs/evidence/relief-frame-uniform-20261106/stages.json.gz', import.meta.url)))).root;
const build = stage => buildReliefQueryCounters(stage, selector);
const fn = (code, name) => selector.functionRange(code, name).text;
const functions = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]);
const increments = [
  '\n  qaReliefQueryCounters.x += 1u;', '\n    qaReliefQueryCounters.y += 1u;',
  '\n    qaReliefQueryCounters.z += 1u;', '\n    qaReliefQueryCounters.w += 1u;',
];
const extraGuard = '\n  if (gid.x >= arrayLength(&qaReliefQueryStats)) { return; }';
const reset = '  qaReliefQueryCounters = vec4u(0u);\n';
const write = '\n  qaReliefQueryStats[gid.x] = qaReliefQueryCounters;';
const declarations = '\nvar<private> qaReliefQueryCounters: vec4u;\n@group(3) @binding(4) var<storage, read_write> qaReliefQueryStats: array<vec4u>;\n';

test('retained stage is the specified fixed SHA fixture', () => {
  assert.equal(createHash('sha256').update(retained.code).digest('hex'),
    '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc');
});

for (const [label, stage] of [['generated', generated], ['retained', retained]]) {
  test(`${label}: exact whole-source reversibility; original formulas, calls, returns and guards retained`, () => {
    const before = structuredClone(stage), candidate = build(stage);
    assert.deepEqual(stage, before);
    let restored = candidate.code;
    for (const increment of increments) {
      assert.equal(restored.split(increment).length, 2);
      restored = restored.replace(increment, '');
    }
    assert.equal(restored.replace(extraGuard, '').replace(reset, '').replace(write, '').replace(declarations, ''), stage.code);
    const modified = new Set(['intersectGlobalReliefDistance', 'pointFusionLocalTrace', 'parentERPDirectionalTrace', 'bodyQueryMain']);
    for (const name of functions(stage.code)) if (!modified.has(name)) assert.equal(fn(candidate.code, name), fn(stage.code, name), name);
    assert.deepEqual(functions(candidate.code), functions(stage.code));
    const root = fn(candidate.code, 'intersectGlobalReliefDistance');
    assert.ok(root.includes('-> f32 {' + increments[0] + '\n  let miss = -1.0;'));
    assert.ok(root.includes('for (var i = 0; i < stepLimit; i = i + 1) {' + increments[1] + '\n    var rate'));
    for (const [name, lane] of [['parentERPDirectionalTrace', 'z'], ['pointFusionLocalTrace', 'w']]) {
      assert.ok(fn(candidate.code, name).includes(`for (var y = 0u; y < 4u; y++) {\n    qaReliefQueryCounters.${lane} += 1u;`));
    }
  });

  test(`${label}: entry bounds both inputs and output, resets before call, writes stats after result`, () => {
    const candidate = build(stage), entry = fn(candidate.code, 'bodyQueryMain');
    assert.ok(entry.includes('let count = min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults));\n  if (gid.x >= count) { return; }' + extraGuard));
    const guardAt = entry.indexOf('arrayLength(&qaReliefQueryStats)'), queryAt = entry.indexOf('let query =');
    const resetAt = entry.indexOf(reset), resultAt = entry.indexOf('bodyQueryResults[gid.x] = intersectGravityBody(');
    assert.ok(guardAt < queryAt && queryAt < resetAt && resetAt < resultAt && resultAt < entry.indexOf(write));
    assert.equal(entry.match(/intersectGravityBody\(/g)?.length, 1);
    assert.equal(entry.replace(extraGuard, '').replace(reset, '').replace(write, ''), fn(stage.code, 'bodyQueryMain'));
  });

  test(`${label}: binding4 ABI only, detached caller layouts and manifest acceptance false`, () => {
    const before = structuredClone(stage), candidate = build(stage);
    assert.deepEqual(candidate.bindGroups.slice(0, 3), stage.bindGroups.slice(0, 3));
    assert.deepEqual(candidate.bindGroups[3].entries.slice(0, -1), stage.bindGroups[3].entries);
    assert.deepEqual(candidate.bindGroups[3].entries.at(-1), { binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } });
    assert.ok(candidate.code.endsWith(declarations));
    for (const key of Object.keys(stage).filter(key => !['code', 'bindGroups', 'manifest'].includes(key))) assert.deepEqual(candidate[key], stage[key]);
    assert.deepEqual(candidate.manifest.counters, ['rootCalls', 'rootLoopSteps', 'erpRowVisits', 'pointRowVisits']);
    for (const key of ['qualityAccepted', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(candidate.manifest[key], false);
    assert.equal(candidate.manifest.diagnosticOnly, true);
    candidate.bindGroups[3].entries[0].visibility = 0;
    candidate.manifest.counters[0] = 'changed'; assert.deepEqual(stage, before);
  });
}

test('source, namespace, binding and selector mutants fail closed', () => {
  for (const [before, after] of [['let stepLimit = 1024;', 'let stepLimit = 32;'],
    ['for (var y = 0u; y < 4u; y++) {', 'for (var y = 0u; y < 3u; y++) {'],
    ['u32(globalRelief[d + 2u])', 'u32(globalRelief[d + 1u])'],
    ['if (gid.x >= count)', 'if (gid.x > count)'],
    ['bodyQueryResults[gid.x] =', 'bodyQueryResults[gid.x + 1u] ='],
    ['pointSampleFusion:v3-single-invocation', 'pointSampleFusion:unsupported']]) {
    assert.ok(generated.code.includes(before));
    assert.throws(() => build({ ...generated, code: generated.code.replace(before, after) }), /source drift/);
  }
  for (const name of ['qaReliefQueryCounters', 'qaReliefQueryStats']) {
    assert.throws(() => build({ ...generated, code: generated.code + `\nconst ${name} = 0u;` }), /collision/);
  }
  const collision = structuredClone(generated);
  collision.bindGroups[3].entries.push({ binding: 4 }); assert.throws(() => build(collision), /collision/);
  assert.throws(() => build(build(generated)), /collision/);
  for (const change of [range => ({ ...range, start: range.start + 1 }), range => ({ ...range, end: range.end + 1 }),
    range => ({ ...range, text: range.text + ' ' })]) {
    const badSelector = { ...selector, functionRange(code, name) { return change(selector.functionRange(code, name)); } };
    assert.throws(() => buildReliefQueryCounters(generated, badSelector), /range drift/);
  }
});

test('unsupported entries and forged group3 layouts reject without mutation', () => {
  for (const stage of [null, {}, { ...generated, entryPoint: 'skyQueryColorMain' }, { ...generated, bindGroups: [] }]) assert.throws(() => build(stage));
  for (const edit of [entries => entries.pop(), entries => entries.push(structuredClone(entries[0])),
    entries => { entries[0].buffer.type = 'storage'; }, entries => { entries[0].visibility = 0; },
    entries => { entries[0].buffer.hasDynamicOffset = true; }, entries => entries.push({ binding: 3 })]) {
    const stage = structuredClone(generated); edit(stage.bindGroups[3].entries); const before = structuredClone(stage);
    assert.throws(() => build(stage), /layout/); assert.deepEqual(stage, before);
  }
});

function packet(rows, rootValues = rows.map(() => -1), tail = false) {
  const stats = Buffer.alloc((rows.length + (tail ? 4 : 0)) * 16), roots = Buffer.alloc(rootValues.length * 4);
  rows.forEach((row, i) => row.forEach((value, lane) => stats.writeUInt32LE(value, i * 16 + lane * 4)));
  rootValues.forEach((value, i) => roots.writeFloatLE(value, i * 4));
  for (let offset = rows.length * 16; offset < stats.length; offset += 4) stats.writeUInt32LE(0x7fc0a111, offset);
  return { stats, roots };
}
const analyze = fixture => analyzeReliefQueryCounters(fixture.stats, fixture.roots);

test('zero packets, zero denominator and four poison-tail records are supported', () => {
  for (const rows of [[], [[0, 0, 0, 0]], [[1, 0, 0, 0]]]) for (const tail of [false, true]) {
    const result = analyze(packet(rows, undefined, tail));
    assert.equal(result.count, rows.length); assert.equal(result.tailRecords, tail ? 4 : 0);
    assert.equal(result.totals[1], 0);
    for (const group of result.packetUtilization) assert.equal(group.utilization, null);
    assert.equal(result.lanes.rootLoopSteps.p95, 0);
  }
});

test('lane sums, nearest-rank percentiles, histograms and finite hit/miss split are exact', () => {
  const fixture = packet([[1, 0, 0, 0], [1, 1, 2, 4], [1, 2, 8, 4], [1, 100, 400, 400]], [0, -1, 2, -1], true);
  const before = { stats: Buffer.from(fixture.stats), roots: Buffer.from(fixture.roots) }, result = analyze(fixture);
  assert.deepEqual(result.totals, [4, 103, 410, 408]);
  assert.deepEqual(result.lanes.rootLoopSteps, { sum: 103, max: 100, p50: 1, p95: 100 });
  assert.deepEqual(result.rootStepsHistogram, { 0: 1, 1: 1, 2: 1, 100: 1 });
  assert.equal(result.hits.count, 2); assert.equal(result.positiveRoots, 1); assert.equal(result.misses.count, 2);
  assert.equal(result.hits.lanes.rootLoopSteps.sum, 2); assert.equal(result.misses.lanes.rootLoopSteps.sum, 101);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(result[key], false);
  assert.match(result.packetInterpretation, /NOT measured hardware occupancy or runtime cost/);
  assert.deepEqual(fixture, before);
});

test('contiguous 32/64 packet arithmetic includes heavy tails and full width for short final packets', () => {
  const rows = Array.from({ length: 65 }, (_, i) => [1, i === 0 ? 1024 : i === 64 ? 8 : 1, 0, 0]);
  const result = analyze(packet(rows));
  const [g32, g64] = result.packetUtilization;
  assert.equal(g32.sumSteps, 1095); assert.equal(g32.sumBlockMax, 1033);
  assert.equal(g32.denominator, 1033 * 32); assert.equal(g32.utilization, 1095 / (1033 * 32));
  assert.equal(g32.groups, 3); assert.equal(g32.paddedLaneSlots, 96);
  assert.equal(g64.sumBlockMax, 1032); assert.equal(g64.utilization, 1095 / (1032 * 64));
  assert.equal(g64.groups, 2); assert.equal(g64.paddedLaneSlots, 128);
  for (const width of [32, 64]) {
    const even = analyze(packet(Array.from({ length: width }, () => [1, 3, 0, 0])));
    assert.equal(even.packetUtilization.find(group => group.width === width).utilization, 1);
  }
});

test('query count is inferred, bounded to 65536, not pinned to positive-root fixture count', () => {
  const fixture = packet(Array.from({ length: 65536 }, () => [1, 1024, 0, 0]), undefined, true);
  const result = analyze(fixture);
  assert.equal(result.count, 65536); assert.equal(result.totals[1], 65536 * 1024);
  assert.equal(result.packetUtilization[0].utilization, 1);
  assert.throws(() => analyzeReliefQueryCounters(Buffer.alloc(65537 * 16), Buffer.alloc(65537 * 4)), /bounded/);
});

test('forged counters, impossible rows, nonfinite roots and omitted poison records reject', () => {
  for (const row of [[2, 0, 0, 0], [0, 1, 0, 0], [1, 1025, 0, 0], [0, 0, 1, 0],
    [1, 0, 13, 0], [1, 0, 0, 13], [0x7fc0a111, 0x7fc0a111, 0x7fc0a111, 0x7fc0a111]]) {
    assert.throws(() => analyze(packet([row])), /invalid|implausible/);
  }
  for (const root of [NaN, Infinity, -Infinity]) assert.throws(() => analyze(packet([[1, 0, 0, 0]], [root])), /nonfinite/);
  const poison = packet([[1, 0, 0, 0]]); poison.roots.writeUInt32LE(0x7fc0a111); assert.throws(() => analyze(poison), /nonfinite/);
});

test('strict extents, tail poison, byte types and subarray offsets', () => {
  const good = packet([[1, 3, 12, 4]], [1], true);
  for (let tailWord = 0; tailWord < 16; tailWord++) {
    const stats = Buffer.from(good.stats); stats.writeUInt32LE(0, 16 + tailWord * 4);
    assert.throws(() => analyzeReliefQueryCounters(stats, good.roots), /tail poison/);
  }
  for (const size of [0, 15, 17, 32, 48, 64, 79, 81, 96]) {
    assert.throws(() => analyzeReliefQueryCounters(Buffer.alloc(size), good.roots), /extent/);
  }
  assert.throws(() => analyzeReliefQueryCounters(good.stats, Buffer.alloc(3)), /extent/);
  for (const bad of [null, {}, new Float32Array(4), new DataView(new ArrayBuffer(16)), new Uint8Array(new SharedArrayBuffer(16))]) {
    assert.throws(() => analyzeReliefQueryCounters(bad, good.roots), /bytes/);
    assert.throws(() => analyzeReliefQueryCounters(good.stats, bad), /bytes/);
  }
  const wrap = bytes => {
    const outer = Buffer.concat([Buffer.alloc(3), bytes, Buffer.alloc(7)]);
    return new Uint8Array(outer.buffer, outer.byteOffset + 3, bytes.length);
  };
  assert.deepEqual(analyzeReliefQueryCounters(wrap(good.stats), wrap(good.roots)), analyze(good));
});
