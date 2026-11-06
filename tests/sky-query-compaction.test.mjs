import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSkyQueryCompactionCandidate } from '../tools/sky-query-compaction-candidate.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { buildSkyVolumeQueryGather } from '../shaders/webgpu/sky-volume-query-gather.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';

// Actual production-generated source; these are source contracts, not GPU validation.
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
const ordinaryRoot = buildBodyQueryStage(source, selector, groups);
const readyRoot = buildBodyQueryStage(source, selector, groups, { readiness: true });
const build = (text = source, selected = selector, layouts = groups) => buildSkyQueryCompactionCandidate(text, selected, layouts);
const candidate = build();
const fn = (code, name) => selector.functionRange(code, name).text;
const first = fn(candidate.first.code, candidate.first.entryPoint);
const volume = fn(candidate.volume.code, candidate.volume.entryPoint);
const color = fn(candidate.color.code, candidate.color.entryPoint);
const finalize = fn(candidate.finalize.code, candidate.finalize.entryPoint);
function ordered(body, ...needles) {
  let previous = -1;
  for (const needle of needles) {
    const index = body.indexOf(needle);
    assert.ok(index > previous, `Missing or out of order: ${needle}`);
    previous = index;
  }
}

test('compact ABI layouts exactly match selected declarations without mutating caller resources', () => {
  assert.deepEqual(Object.keys(candidate).sort(), ['color', 'finalize', 'first', 'manifest', 'volume']);
  assert.deepEqual(candidate.manifest, { activation: 'QA candidate only',
    mapEncoding: 'query index plus one; zero invalid', firstInitialCount: 1, volumeInitialCount: 0,
    indirectStride: 16, queryMath: 'canonical unchanged', preservesSequentialReduction: true });
  for (const stage of [candidate.first, candidate.volume, candidate.color, candidate.finalize]) {
    const keys = [...stage.code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(([, g, b]) => `${g}:${b}`);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(stage.bindGroups.flatMap((g, i) => g.entries.map(e => `${i}:${e.binding}`)).sort(), keys.sort());
  }
  for (const stage of [candidate.first, candidate.volume]) {
    assert.match(stage.code, /struct BodyQueryCounter \{ count: atomic<u32>, overflow: atomic<u32>, pad0: u32, pad1: u32, \}/);
    assert.deepEqual(stage.bindGroups[3].entries.map(e => [e.binding, e.buffer.type, e.buffer.minBindingSize]),
      [[0, 'storage', 32], [2, 'storage', 4], [3, 'uniform', 16], [4, 'storage', 16], [5, 'storage', 4]]);
    assert.match(stage.code, /@group\(3\) @binding\(5\) var<storage, read_write> bodyQueryRecordMap: array<u32>;/);
    assert.equal(stage.bindGroups[2].entries.find(e => e.binding === 0).buffer.type, 'read-only-storage');
    assert.match(stage.code, /var<storage, read> specularStageRecords:/);
  }
  assert.deepEqual(candidate.finalize.bindGroups[3].entries.map(e => [e.binding, e.buffer.type, e.buffer.minBindingSize]),
    [[3, 'uniform', 16], [4, 'storage', 16], [6, 'storage', 16]]);
  assert.match(candidate.finalize.code, /@group\(3\) @binding\(6\) var<storage, read_write> bodyQueryIndirect: vec4u;/);
  assert.deepEqual(candidate.volume.bindGroups[1].entries.map(e => [e.binding, e.buffer.type]),
    [[0, 'read-only-storage'], [1, 'read-only-storage'], [2, 'uniform'], [4, 'read-only-storage']]);
  assert.deepEqual(candidate.color.bindGroups[1].entries.map(e => [e.binding, e.buffer.type]),
    [[0, 'read-only-storage'], [2, 'uniform'], [3, 'read-only-storage'], [4, 'read-only-storage'], [5, 'read-only-storage']]);
  assert.deepEqual(groups, groupSnapshot);
});

test('one gid-zero Sun writer precedes eligibility while views reserve bounded non-Sun slots', () => {
  ordered(first, 'let recordIndex = gid.x;', 'gid.z != 0u || gid.y != 0u',
    'recordIndex >= arrayLength(&specularStageRecords)', 'bodyQueryAdmission.viewport.x',
    'let count = min(bodyQueryAdmission.count, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryReady)));',
    'recordIndex >= count / 2u || bodyQueryAdmission.tag == 0u',
    'recordIndex >= arrayLength(&bodyQueryRecordMap)',
    'if (recordIndex == 0u && u.atmosphereParams.z > 0.5)',
    'bodyQueries[0u].origin = pos + up * SURFACE_RAY_BIAS;',
    'bodyQueries[0u].direction = normalize(u.sunDirIntensity.xyz);',
    'bodyQueryReady[0u] = bodyQueryAdmission.tag;',
    'isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5',
    'if (!(leaf.hit.t < 0.0)) { return; }',
    'let slot = atomicAdd(&bodyQueryCounter.count, 1u);',
    'if (slot == 0u || slot >= count) { atomicStore(&bodyQueryCounter.overflow, 1u); return; }',
    'bodyQueries[slot].origin = pos;', 'bodyQueries[slot].direction = leaf.rd;',
    'bodyQueryReady[slot] = bodyQueryAdmission.tag;', 'bodyQueryRecordMap[recordIndex] = slot + 1u;');
  assert.equal(first.split('bodyQueries[0u].origin =').length, 2);
  assert.equal(first.split('bodyQueryReady[0u] =').length, 2);
  assert.equal(first.split('atomicAdd(').length, 2);
  assert.doesNotMatch(first, /bodyQueries\[slot \+ 1u\]|bodyQueryRecordMap\[[^\]]+\] = 0u/);
});

test('volume validates first map/readiness/root and eligibility before reserving a full twelve-query block', () => {
  ordered(volume, 'recordIndex >= count / 12u', 'bodyQueryAdmission.tag == 0u || skyFirstAdmission.tag == 0u',
    'recordIndex >= arrayLength(&bodyQueryRecordMap) || recordIndex >= arrayLength(&skyFirstMap)',
    'let firstPacked = skyFirstMap[recordIndex];',
    'if (firstPacked <= 1u || firstPacked - 1u >= firstCount) { return; }',
    'let firstSlot = firstPacked - 1u;', 'skyFirstReady[firstSlot] != skyFirstAdmission.tag',
    'let viewRoot = skyFirstRoots[firstSlot];', 'if (!(abs(viewRoot) <= 3.402823466e38)) { return; }',
    'bodyQueryAdmission.viewport.x', 'isSpecular < 0.5', 'if (!(leaf.hit.t < 0.0)) { return; }',
    'let path = bodyQueryAtmospherePath(rd, viewRoot);', 'if (path.y <= 0.0001) { return; }',
    'let base = atomicAdd(&bodyQueryCounter.count, 12u);',
    'if (base >= count || 12u > count - base) { atomicStore(&bodyQueryCounter.overflow, 1u); return; }',
    'for (var i = 0; i < 12; i = i + 1)', 'let slot = base + u32(i);',
    'bodyQueries[slot].origin = samplePos + up * SURFACE_RAY_BIAS;',
    'bodyQueryReady[slot] = bodyQueryAdmission.tag;', 'bodyQueryRecordMap[recordIndex] = base + 1u;');
  assert.equal(volume.split('atomicAdd(').length, 2);
  assert.doesNotMatch(volume, /recordIndex \* (?:2|12)u|firstCount \/ 2u/);
  const base = buildSkyVolumeQueryGather(source, selector, groups);
  assert.equal(fn(candidate.volume.code, 'bodyQueryAtmospherePath'), fn(base.code, 'bodyQueryAtmospherePath'));
  for (const line of ['let fi = (f32(i) + 0.5) / 12.0;',
    'let samplePos = uCamPos() + rd * (path.x + path.y * fi);', 'let up = normalize(samplePos - uBodyCenter());']) {
    assert.ok(volume.includes(line), line);
    assert.ok(fn(base.code, base.entryPoint).includes(line), line);
  }
});

test('color map guards reject zero/Sun and truncated twelve-root blocks before any indexed consumption', () => {
  ordered(color, 'bodyQueryAdmission.tag == 0u || skyFirstAdmission.tag == 0u',
    'recordIndex >= arrayLength(&skyFirstMap)', 'let firstPacked = skyFirstMap[recordIndex];',
    'if (firstPacked <= 1u || firstPacked - 1u >= min(skyFirstAdmission.count, arrayLength(&skyFirstRoots))) { return; }',
    'let firstSlot = firstPacked - 1u;', 'let viewRoot = skyFirstRoots[firstSlot];',
    'if (!(abs(viewRoot) <= 3.402823466e38)) { return; }',
    'if (u.atmosphereParams.z > 0.5 && !(abs(skyFirstRoots[0u]) <= 3.402823466e38)) { return; }',
    'let path = bodyQueryAtmospherePath(leaf.rd, viewRoot);', 'if (path.y > 0.0001)',
    'recordIndex >= arrayLength(&skyVolumeMap)', 'let volumePacked = skyVolumeMap[recordIndex];',
    'let volumeCount = min(bodyQueryAdmission.count, arrayLength(&skyVolumeRoots));',
    'if (volumePacked == 0u || volumePacked - 1u >= volumeCount || 12u > volumeCount - (volumePacked - 1u)) { return; }',
    'for (var i = 0u; i < 12u; i = i + 1u)',
    'abs(skyVolumeRoots[volumePacked - 1u + i])',
    'skyQueryColors[recordIndex] = vec4f(bodyQuerySkyColor(leaf.rd, 0.0, recordIndex), 1.0);');
  assert.doesNotMatch(color, /skyFirstRoots\[firstSlot \+ 1u\]|recordIndex \* (?:2|12)u/);
});

test('sequential color clones are byte-identical after only the explicit root-address substitutions', () => {
  const base = buildSkyQueryColorStage(source, selector, groups);
  const substitutions = {
    bodyQueryOpticalDepthToSun: [],
    bodyQueryIntegrateAtmosphereSegment: [
      ['skyFirstRoots[recordIndex * 2u]', 'skyFirstRoots[skyFirstMap[recordIndex] - 1u]'],
      ['skyVolumeRoots[recordIndex * 12u + u32(i)]', 'skyVolumeRoots[skyVolumeMap[recordIndex] - 1u + u32(i)]'],
    ],
    bodyQuerySkyColor: [
      ['skyFirstRoots[recordIndex * 2u]', 'skyFirstRoots[skyFirstMap[recordIndex] - 1u]'],
      ['skyFirstRoots[recordIndex * 2u + 1u]', 'skyFirstRoots[0u]'],
    ],
  };
  for (const [name, replacements] of Object.entries(substitutions)) {
    let expected = fn(base.code, name);
    for (const [before, after] of replacements) {
      assert.equal(expected.split(before).length, 2, before);
      expected = expected.replace(before, after);
    }
    assert.equal(fn(candidate.color.code, name), expected, name);
  }
});

test('all retained ordinary functions and generic root outputs stay unchanged', () => {
  const names = new Set([...selector.maskStageComments(source).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]));
  for (const stage of [candidate.first, candidate.volume, candidate.color, candidate.finalize]) {
    for (const [, name] of selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (names.has(name)) assert.equal(fn(stage.code, name), fn(source, name), name);
    }
  }
  assert.deepEqual(buildBodyQueryStage(source, selector, groups), ordinaryRoot);
  assert.deepEqual(buildBodyQueryStage(source, selector, groups, { readiness: true }), readyRoot);
  assert.deepEqual(groups, groupSnapshot);
});

test('finalizer clamps admission, fails closed on tag/overflow and uses overflow-safe ceil division', () => {
  ordered(finalize,
    'var count = min(atomicLoad(&bodyQueryCounter.count), bodyQueryAdmission.count);',
    'if (bodyQueryAdmission.tag == 0u || atomicLoad(&bodyQueryCounter.overflow) != 0u) { count = 0u; }',
    'bodyQueryIndirect = vec4u(count / 64u + select(0u, 1u, count % 64u != 0u), 1u, 1u, count);');
  assert.match(candidate.finalize.code, /@compute @workgroup_size\(1, 1, 1\)/);
  assert.doesNotMatch(finalize, /count\s*\+\s*63u/);
  // Evaluate the captured integer expression, not a separate hand-written ceil formula.
  const expression = finalize.match(/bodyQueryIndirect = vec4u\((.*), 1u, 1u, count\);/)[1]
    .replace(/\b(\d+)u\b/g, '$1').replace('count / 64', 'Math.floor(count / 64)');
  const groupsFor = new Function('count', 'select', `return ${expression};`);
  const select = (a, b, condition) => condition ? b : a;
  for (const raw of [0, 1, 63, 64, 65, 127, 128, 129, 0xffffffc0, 0xfffffffe, 0xffffffff]) {
    for (const cap of [0, 1, 64, 130, 0xffffffff]) {
      for (const [tag, overflow] of [[1, 0], [0, 0], [1, 1], [1, 0xffffffff]]) {
        const count = tag === 0 || overflow !== 0 ? 0 : Math.min(raw, cap);
        assert.equal(groupsFor(count, select), Number((BigInt(count) + 63n) / 64n));
      }
    }
  }
});

test('captured slot and map guards reject underflow, reserved Sun and partial blocks at u32 boundaries', () => {
  const capture = (body, pattern, names) => {
    const match = body.match(pattern);
    assert.ok(match, String(pattern));
    return new Function(...names, `return ${match[1].replace(/\b(\d+)u\b/g, '$1')};`);
  };
  const rejectView = capture(first, /if \((slot == 0u \|\| slot >= count)\)/, ['slot', 'count']);
  const rejectBlock = capture(volume, /if \((base >= count \|\| 12u > count - base)\)/, ['base', 'count']);
  const rejectFirstMap = capture(volume, /if \((firstPacked <= 1u \|\| firstPacked - 1u >= firstCount)\)/,
    ['firstPacked', 'firstCount']);
  const rejectVolumeMap = capture(color,
    /if \((volumePacked == 0u \|\| volumePacked - 1u >= volumeCount \|\| 12u > volumeCount - \(volumePacked - 1u\))\)/,
    ['volumePacked', 'volumeCount']);
  const values = [0, 1, 2, 10, 11, 12, 13, 63, 64, 65, 0xfffffff3, 0xfffffff4, 0xfffffffe, 0xffffffff];
  for (const count of values) {
    for (const value of values) {
      assert.equal(!rejectView(value, count), value >= 1 && value < count);
      assert.equal(!rejectBlock(value, count), BigInt(value) + 12n <= BigInt(count));
      assert.equal(!rejectFirstMap(value, count), value >= 2 && BigInt(value) <= BigInt(count));
      assert.equal(!rejectVolumeMap(value, count), value >= 1 && BigInt(value) - 1n + 12n <= BigInt(count));
    }
  }
});

test('namespace collisions, source drift and missing/duplicate layouts fail closed', () => {
  for (const name of ['BodyQueryCounter', 'bodyQueryCounter', 'bodyQueryRecordMap', 'skyFirstMap',
    'skyVolumeMap', 'bodyQueryIndirect', 'bodyQueryFinalizeMain']) {
    assert.throws(() => build(`const ${name} = 1u;\n${source}`), /namespace collision/, name);
  }
  assert.doesNotThrow(() => build(`// BodyQueryCounter skyFirstMap bodyQueryIndirect\n${source}`));
  for (const [before, after] of [
    ['let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);', 'let blocked = -1.0;'],
    ['traceBody: bool) -> vec4f', 'traceBody: f32) -> vec4f'],
    ['for (var i = 0; i < 12; i = i + 1)', 'for (var i = 0; i < 13; i = i + 1)'],
    ['let stepLen = path / 12.0;', 'let stepLen = path / 13.0;'],
    ['let fi = (f32(i) + 0.5) / 12.0;', 'let fi = (f32(i) + 0.5) / 13.0;'],
    ['let samplePos = uCamPos() + rd * (pathStart + path * fi);', 'let samplePos = uCamPos() + rd * (path * fi);'],
  ]) {
    assert.ok(source.includes(before), before);
    assert.throws(() => build(source.replaceAll(before, after)), /changed|contract/);
  }
  for (const duplicate of [false, true]) {
    const layouts = structuredClone(groups);
    if (duplicate) layouts[2].entries.push(structuredClone(layouts[2].entries.find(e => e.binding === 0)));
    else layouts[2].entries = layouts[2].entries.filter(e => e.binding !== 0);
    assert.throws(() => build(source, selector, layouts), /Missing or duplicate/);
  }
});

test('compaction rewrite markers must be unique and exact rather than silently skipping drift', () => {
  for (const replacement of ['  let slot = recordIndex * 3u;\n',
    '  let slot = recordIndex * 2u;\n  let slot = recordIndex * 2u;\n']) {
    const selected = { ...selector, functionRange(code, name) {
      const range = selector.functionRange(code, name);
      return name === 'skyBodyQueryGatherMain'
        ? { ...range, text: range.text.replace('  let slot = recordIndex * 2u;\n', replacement) } : range;
    } };
    assert.throws(() => build(source, selected), /Compact sky source contract changed/);
  }
});

test('selector retains atomic builtin helper closure but continues rejecting unknown calls', () => {
  const leaf = 'fn atomicLeaf() -> u32 { atomicStore(&counter, 1u); return atomicAdd(&counter, atomicLoad(&counter)); }';
  const middle = 'fn atomicMiddle() -> u32 { return atomicLeaf(); }';
  const dead = 'fn unusedAtomic() { atomicStore(&counter, 0u); }';
  const text = `var<workgroup> counter: atomic<u32>;\n${leaf}\n${middle}\n${dead}\n@compute @workgroup_size(1) fn main() { let n = atomicMiddle(); }`;
  const selected = selector.selectStageModuleSource(text, 'main');
  assert.equal(selected, text.replace(dead, ''));
  assert.equal(fn(selected, 'atomicLeaf'), leaf);
  assert.equal(fn(selected, 'atomicMiddle'), middle);
  for (const builtin of ['atomicAdd', 'atomicLoad', 'atomicStore']) {
    assert.throws(() => selector.selectStageModuleSource(text.replace(`${builtin}(`, 'unknownAtomic('), 'main'), /Unknown/);
  }
  assert.throws(() => selector.selectStageModuleSource(`${text}\nfn unusedBad() { unknownAtomic(); }`, 'main'), /Unknown/);
});
