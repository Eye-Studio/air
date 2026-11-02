import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createSpecularSkyDemandWGSL, createPrimarySkyDemandWGSL, decodeSkyConsumerDemand } from '../shaders/webgpu/sky-consumer-demand.mjs';

const { ray, manifest } = await loadRayTransport('specular');
const graph = manifest.buildSpecularTransportWGSL(ray, {
  maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false,
});
const copy = () => JSON.parse(JSON.stringify(graph));
const solar = 'specular-solar-lighting.wgsl';
const pinned = [['SpecularCompactPixel', 'base'], ['SpecularCompactPixel', 'leaf'],
  ['SpecularCompactPixel', 'isSpecular'], ['SpecularStageBase', 'applyReflection'],
  ['SpecularContinuationLeaf', 'hit'], ['Hit', 't']];

test('actual compact graph generates a read-only scanner without mutating transport', () => {
  const before = JSON.stringify(graph);
  const source = createSpecularSkyDemandWGSL(graph);
  assert.equal(JSON.stringify(graph), before);
  assert.equal(graph.manifest.bytesPerPixel, 384);
  assert.match(source, /var<storage, read> records: array<u32>/);
  for (const word of [0, 4, 60]) assert.ok(source.includes(`records[offset + ${word}u]`));
  assert.match(source, /let offset = gid.x \* 96u/);
  assert.doesNotMatch(source, /getSkyColor|traceScene|dispatchWorkgroups|textureStore/);
});

test('missing, wet, noncompact and untiled graph capabilities reject', () => {
  for (const bad of [undefined, null, {}, { manifest: {} }])
    assert.throws(() => createSpecularSkyDemandWGSL(bad), /compact dry tiled/);
  for (const [key, value] of [['primaryWater', true], ['primaryWater', undefined],
    ['recordType', 'SpecularContinuationPixel'], ['bytesPerPixel', 1024], ['tileABI', { bytes: 32 }]]) {
    const changed = copy(); changed.manifest[key] = value;
    assert.throws(() => createSpecularSkyDemandWGSL(changed), /compact dry tiled/);
  }
});

test('every consumed ABI offset is pinned to the actual compact layout', () => {
  for (const [type, name] of pinned) {
    const changed = copy();
    changed.manifest.layouts[type].members.find(member => member.name === name).offset += 4;
    assert.throws(() => createSpecularSkyDemandWGSL(changed), /layout changed/);
  }
});

test('missing consumed layouts and fields reject rather than guessing offsets', () => {
  for (const [type, name] of pinned) {
    const changed = copy();
    changed.manifest.layouts[type].members = changed.manifest.layouts[type].members.filter(member => member.name !== name);
    assert.throws(() => createSpecularSkyDemandWGSL(changed), /layout changed/);
    delete changed.manifest.layouts[type];
    assert.throws(() => createSpecularSkyDemandWGSL(changed), /layout changed/);
  }
});

test('actual solar miss and reflection eligibility source gates fail closed on drift', () => {
  for (const marker of ['if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }',
    'specularStageRecords[recordIndex].base.applyReflection < 0.5']) {
    const changed = copy();
    assert.ok(changed.files[solar].includes(marker));
    changed.files[solar] = changed.files[solar].replaceAll(marker, 'false');
    assert.throws(() => createSpecularSkyDemandWGSL(changed), /solar eligibility changed/);
  }
  const changed = copy(); delete changed.files[solar];
  assert.throws(() => createSpecularSkyDemandWGSL(changed), /solar eligibility changed/);
});

test('scanner counts bounded lanes and reduces before four group-leader atomic adds', () => {
  const source = createSpecularSkyDemandWGSL(graph);
  assert.match(source, /@workgroup_size\(64\)/);
  assert.match(source, /if \(gid.x < scan.count\)/);
  assert.match(source, /offset \+ 96u <= arrayLength\(&records\)/);
  const activeLoad = source.match(/let (\w+) = bitcast<f32>\(records\[offset \+ 0u\]\)/);
  assert.ok(activeLoad);
  const gate = source.indexOf(`else if (!(${activeLoad[1]} < 0.5)) {`);
  const applyLoad = source.indexOf('let apply = bitcast<f32>(records[offset + 4u])');
  const applyGate = source.indexOf('else if (!(apply < 0.5)) {');
  const distanceLoad = source.indexOf('let distance = bitcast<f32>(records[offset + 60u])');
  assert.ok(gate > source.indexOf(activeLoad[0]) && applyLoad > gate);
  assert.ok(applyGate > applyLoad && distanceLoad > applyGate);
  assert.match(source, /distance < 0.0/);
  assert.equal((source.match(/atomicAdd\(/g) || []).length, 4);
  assert.equal((source.match(/workgroupBarrier\(\)/g) || []).length, 2);
  assert.doesNotMatch(source.slice(source.indexOf('fn skyDemandMain(')), /\breturn\b/);
  assert.match(source, /if \(lane == 0u\) \{\s*atomicAdd/);
});

test('valid decode reports exact surface remainder and is immutable', () => {
  for (const words of [[65, 0, 0, 0], [65, 65, 65, 0], [65, 40, 17, 0]]) {
    const report = decodeSkyConsumerDemand(new Uint32Array(words), 65);
    assert.deepEqual(report, { pixels: 65, eligible: words[1], sky: words[2], surface: words[1] - words[2] });
    assert.ok(Object.isFrozen(report));
  }
});

test('decode rejects wrong report types, sizes and expected pixel domains', () => {
  for (const words of [null, [1, 1, 1, 0], new Float32Array(4), new Uint32Array(3), new Uint32Array(5)])
    assert.throws(() => decodeSkyConsumerDemand(words, 1), /report shape/);
  for (const count of [0, -1, 1.5, NaN, Infinity, 0x100000000, undefined])
    assert.throws(() => decodeSkyConsumerDemand(new Uint32Array(4), count), /report shape/);
});

test('decode rejects incomplete, overcounted, poisoned and invalid totals', () => {
  for (const words of [[64, 40, 17, 0], [66, 40, 17, 0], [65, 66, 17, 0],
    [65, 40, 41, 0], [65, 40, 17, 1], [0, 0, 0, 0], [0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff]])
    assert.throws(() => decodeSkyConsumerDemand(new Uint32Array(words), 65), /Incomplete or invalid/);
});

// CPU contract oracle only, not GPU execution or proof that the WGSL matches it.
function countRecords(rows, count = rows.length) {
  const totals = new Uint32Array(4);
  for (let index = 0; index < count; index++) {
    totals[0]++;
    const row = rows[index];
    if (!row || !Number.isFinite(row[0])) { totals[3]++; continue; }
    if (row[0] < 0.5) continue;
    if (!Number.isFinite(row[1])) { totals[3]++; continue; }
    if (row[1] < 0.5) continue;
    totals[1]++;
    if (!Number.isFinite(row[2])) totals[3]++;
    else if (row[2] < 0) totals[2]++;
  }
  return totals;
}

test('CPU contract includes threshold ties, ignores stale inactive hits and aggregates partial groups', () => {
  const tile = [[0, NaN, NaN], [1, 0, NaN], [0.5, 0.5, -1], [1, 1, 0], [1, 1, -0], [1, 1, 2]];
  const rows = Array.from({ length: 65 }, (_, i) => tile[i % tile.length]);
  const first = countRecords(rows.slice(0, 64)), last = countRecords(rows.slice(64));
  const combined = Uint32Array.from(first, (value, i) => value + last[i]);
  assert.deepEqual(combined, countRecords(rows));
  assert.deepEqual(decodeSkyConsumerDemand(combined, 65), { pixels: 65, eligible: 43, sky: 11, surface: 32 });
  const inactive = { 0: 0, get 1() { assert.fail('Inactive apply read'); }, get 2() { assert.fail('Inactive distance read'); } };
  const disabled = { 0: 1, 1: 0, get 2() { assert.fail('Disabled distance read'); } };
  assert.deepEqual(decodeSkyConsumerDemand(countRecords([inactive, disabled]), 2),
    { pixels: 2, eligible: 0, sky: 0, surface: 0 });
  for (const corrupt of [[[NaN, 1, -1]], [[1, Infinity, -1]], [[1, 1, NaN]], [[1, 1, -Infinity]], []]) {
    const totals = countRecords(corrupt, 1);
    assert.equal(totals[3], 1);
    assert.throws(() => decodeSkyConsumerDemand(totals, 1), /invalid/);
  }
});

test('observer runs after each Expand before scratch reuse and restores shared binding state', () => {
  const context = { window: {}, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js'])
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  const events = [], seen = [];
  const device = { limits: {}, createBuffer(d) { return { getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() {} }; },
    createBindGroup: d => d };
  const stages = ['prepare', 'expand', 'solar', 'compose'].map(id => ({ id, readonly: id === 'compose' }));
  const transport = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({ device, layouts: {},
    recordStride: 384, targetWidth: 257, targetHeight: 1, stages, label: 'specular', preferredTileEdge: 128 });
  const pass = { setPipeline: id => events.push(id), setBindGroup: index => events.push(`bind${index}`),
    dispatchWorkgroups() {}, end() {} };
  const encoder = { beginComputePass: () => pass };
  const pipelines = Object.fromEntries(stages.map(stage => [stage.id, stage.id]));
  transport.encode(encoder, pipelines, {}, {}, 257, 1, 0, { stageObserver: { stageId: 'expand', encode(info) {
    seen.push(info); events.push('observe'); info.pass.setPipeline('observer');
  } } });
  assert.deepEqual(seen.map(info => info.tileIndex), [0, 1, 2]);
  assert.deepEqual(seen.map(info => info.tile.width), [128, 128, 1]);
  assert.ok(seen.every(info => info.scratch === seen[0].scratch && info.slot === 0 && info.pass === pass));
  for (let i = 0; i < events.length; i++) if (events[i] === 'observe') {
    assert.deepEqual(events.slice(i + 1, i + 6), ['observer', 'solar', 'bind0', 'bind1', 'bind2']);
  }
  for (const observer of [null, {}, { stageId: 'unknown', encode() {} }, { stageId: 'expand' }])
    assert.throws(() => transport.encode(encoder, pipelines, {}, {}, 257, 1, 0, { stageObserver: observer }), /observer requires/);
  transport.dispose();
});

const validator = process.env.AIR_WGSL_VALIDATOR || [
  new URL('../native/target/debug/wgsl-validate.exe', import.meta.url),
  new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url),
].map(fileURLToPath).find(existsSync);
test('actual generated demand module passes existing CPU-only Naga validator', {
  skip: validator ? false : 'No existing validator; no build requested',
}, () => {
  const result = spawnSync(validator, [], { input: createSpecularSkyDemandWGSL(graph), encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('primary counter reads current GBuffer distance with view offset and uniform reduction barriers', () => {
  const source = createPrimarySkyDemandWGSL();
  assert.match(source, /struct Scan \{ count: u32, width: u32, offsetX: u32, pad: u32,/);
  assert.match(source, /@group\(0\) @binding\(1\) var hits: texture_2d<f32>/);
  assert.match(source, /@compute @workgroup_size\(64\)/);
  assert.match(source, /if \(gid.x < scan.count\)/);
  assert.match(source, /gid.x % max\(scan.width, 1u\) \+ scan.offsetX/);
  assert.match(source, /gid.x \/ max\(scan.width, 1u\)/);
  const bounds = source.indexOf('if (scan.width > 0u && all(pixel < textureDimensions(hits)))');
  const load = source.indexOf('textureLoad(hits, vec2i(pixel), 0).w');
  assert.ok(bounds >= 0 && load > bounds);
  assert.match(source, /if \(!\(abs\(distance\) <= 3.402823466e38\)\) \{ result.w = 1u; \}/);
  assert.match(source, /else \{ result.z = select\(0u, 1u, distance < 0.0\); \}/);
  assert.match(source, /else \{ result.w = 1u; \}/);
  assert.equal((source.match(/atomicAdd\(/g) || []).length, 4);
  assert.match(source, /if \(lane == 0u\) \{\s*atomicAdd/);
  assert.equal((source.match(/workgroupBarrier\(\)/g) || []).length, 2);
  assert.match(source, /partial\[lane\] = result;\s*workgroupBarrier\(\)/);
  assert.doesNotMatch(source, /\breturn\b|traceScene|getSkyColor|textureStore|SpecularCompactPixel/);
});

test('actual primary GBuffer counter passes existing CPU-only Naga validator', {
  skip: validator ? false : 'No existing validator; no build requested',
}, () => {
  const result = spawnSync(validator, [], { input: createPrimarySkyDemandWGSL(), encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS Naga/);
});
