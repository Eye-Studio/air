import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { BODY_QUERY_ABI, assembleBodyQueryModule, buildBodyQueryStage, bodyQueryDispatch,
  bodyQueryProtocolWGSL, bodyQueryProtocolLayouts } from '../shaders/webgpu/body-query-stage.mjs';
import { STAGES, parseArgs } from '../tools/dawn-capture-compile.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true };
const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, params);
const source = graph.files['specular-solar-lighting.wgsl'];
const masked = text => selector.maskStageComments(text);
const names = text => [...masked(text).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const resources = text => [...masked(text).matchAll(
  /@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+(\w+)\s*:\s*([^;]+);/g,
)];

// Synthetic layout descriptors suffice for this source-only factory test; no GPU ABI validation.
const originalGroups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier, , type] of resources(source)) {
  const descriptor = qualifier?.includes('uniform') ? { buffer: { type: 'uniform' } }
    : qualifier?.includes('storage') ? { buffer: { type: qualifier.includes('read_write') ? 'storage' : 'read-only-storage' } }
      : type === 'sampler' ? { sampler: { type: 'filtering' } }
        : type.startsWith('texture_storage') ? { storageTexture: { format: type.match(/<([^,]+)/)[1], access: 'read-only' } }
          : { texture: { sampleType: 'float', viewDimension: '2d' } };
  originalGroups[Number(group)].entries.push({ binding: Number(binding), visibility: 4, ...descriptor });
}
const stage = buildBodyQueryStage(source, selector, originalGroups);
const root = 'intersectGravityBody';
const simpleRoot = `fn intersectGravityBody(origin: vec3f, direction: vec3f) -> f32 {
  return dot(origin, direction);
}`;
const emptyGroups = () => Array.from({ length: 3 }, () => ({ entries: [] }));
const build = (text = simpleRoot, groups = emptyGroups()) => buildBodyQueryStage(text, selector, groups);

test('actual generated query preserves exactly the reachable canonical helper bodies', () => {
  const functions = new Map(names(source).map(name => [name, selector.functionRange(source, name).text]));
  const reachable = new Set();
  const queue = [root];
  // Independently walk only known function call tokens, rather than invoking the selector again.
  while (queue.length) {
    const name = queue.pop();
    if (reachable.has(name)) continue;
    reachable.add(name);
    const text = masked(functions.get(name));
    const body = text.slice(text.indexOf('{') + 1);
    for (const [, callee] of body.matchAll(/\b(\w+)\s*\(/g)) {
      if (functions.has(callee)) queue.push(callee);
    }
  }
  assert.ok(reachable.size > 1, 'exercise a real transitive helper closure');
  assert.deepEqual(names(stage.code).sort(), [...reachable, 'bodyQueryMain'].sort());
  for (const name of reachable) {
    assert.equal(selector.functionRange(stage.code, name).text, functions.get(name), name);
  }
  const entry = masked(selector.functionRange(stage.code, 'bodyQueryMain').text);
  assert.equal([...entry.matchAll(/\bintersectGravityBody\s*\(/g)].length, 1);
  const withoutRootDeclaration = masked(stage.code).replace(/\bfn\s+intersectGravityBody\s*\(/, '');
  assert.equal([...withoutRootDeclaration.matchAll(/\bintersectGravityBody\s*\(/g)].length, 1);
  assert.match(entry, /intersectGravityBody\(query\.origin, query\.direction\)/);
  for (const name of ['atmosphereDensity', 'integrateAtmosphereSegment', 'getSkyColor', 'specularMain']) {
    assert.ok(functions.has(name), `${name} must exist in the control`);
    assert.ok(!names(stage.code).includes(name), `${name} must be pruned`);
  }
  assert.doesNotMatch(names(stage.code).join('\n'), /atmosphere|sky|lighting|lightTransport/i);
  assert.equal([...masked(stage.code).matchAll(/@compute\b/g)].length, 1);
});

test('query ABI is two aligned vec3f fields, 32-byte records and 4-byte results', () => {
  assert.equal(stage.id, 'bodyQuery');
  assert.equal(stage.entryPoint, 'bodyQueryMain');
  assert.match(masked(stage.code), /struct BodyQuery\s*\{\s*origin:\s*vec3f,\s*direction:\s*vec3f,\s*\}/);
  assert.match(masked(stage.code), /@group\(3\)\s*@binding\(0\)\s*var<storage, read> bodyQueries: array<BodyQuery>;/);
  assert.match(masked(stage.code), /@group\(3\)\s*@binding\(1\)\s*var<storage, read_write> bodyQueryResults: array<f32>;/);
  assert.match(masked(stage.code), /@compute\s*@workgroup_size\(64, 1, 1\)\s*fn bodyQueryMain/);
  assert.equal(stage.manifest.queryStride, 32);
  assert.equal(stage.manifest.originOffset, 0);
  assert.equal(stage.manifest.directionOffset, 16);
  assert.equal(stage.manifest.resultStride, 4);
  assert.deepEqual(stage.manifest.workgroupSize, [64, 1, 1]);
  assert.equal(stage.manifest.queryGroup, 3);
  assert.deepEqual(stage.bindGroups[3], { entries: [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 1, visibility: 4, buffer: { type: 'storage', minBindingSize: 4 } },
  ] });
});

test('actual generated source prunes resources and preserves retained descriptors without mutation', () => {
  const snapshot = structuredClone(originalGroups);
  const result = buildBodyQueryStage(source, selector, originalGroups);
  const retained = resources(result.code).filter(m => Number(m[1]) < 3);
  assert.ok(retained.length > 0);
  assert.ok(retained.length < resources(source).length);
  assert.deepEqual(result.bindGroups.slice(0, 3), snapshot.map((group, index) => ({
    entries: group.entries.filter(e => retained.some(m => Number(m[1]) === index && Number(m[2]) === e.binding))
      .sort((a, b) => a.binding - b.binding),
  })));
  assert.deepEqual(originalGroups, snapshot);
  for (let i = 0; i < 3; i++) for (const entry of result.bindGroups[i].entries) {
    const original = originalGroups[i].entries.find(e => e.binding === entry.binding);
    assert.notEqual(entry, original);
    const key = Object.keys(entry).find(k => k !== 'binding' && k !== 'visibility');
    assert.notEqual(entry[key], original[key]);
  }
});

test('synthetic unused bindings disappear, descriptors deep-copy unchanged and sort by binding', () => {
  const text = `@group(0) @binding(9) var<uniform> unused: vec4f;
@group(2) @binding(8) var<storage, read> high: array<f32>;
@group(2) @binding(2) var<uniform> low: vec4f;
fn intersectGravityBody(origin: vec3f, direction: vec3f) -> f32 {
  // unused is not a live resource reference.
  return high[0] + low.x + dot(origin, direction);
}`;
  const groups = emptyGroups();
  groups[2].entries = [
    { binding: 8, visibility: 7, buffer: { type: 'read-only-storage', hasDynamicOffset: true, minBindingSize: 148 } },
    { binding: 2, visibility: 4, buffer: { type: 'uniform', hasDynamicOffset: false, minBindingSize: 16 } },
    { binding: 99, visibility: 4, sampler: { type: 'comparison' } },
  ];
  const snapshot = structuredClone(groups);
  const result = build(text, groups);
  assert.doesNotMatch(masked(result.code), /\bunused\b/);
  assert.deepEqual(result.bindGroups.slice(0, 2), [{ entries: [] }, { entries: [] }]);
  assert.deepEqual(result.bindGroups[2].entries, [snapshot[2].entries[1], snapshot[2].entries[0]]);
  assert.deepEqual(groups, snapshot);
  result.bindGroups[2].entries[1].buffer.minBindingSize = 999;
  assert.deepEqual(groups, snapshot, 'output nested mutations cannot affect original descriptors');
});

test('empty and sparse original groups remain supported at their original indices', () => {
  for (const groups of [emptyGroups(), new Array(3), [undefined, { entries: [] }, undefined]]) {
    assert.deepEqual(build(simpleRoot, groups).bindGroups.slice(0, 3), emptyGroups());
  }
  const groups = new Array(3);
  groups[2] = { entries: [{ binding: 5, visibility: 4, buffer: { type: 'uniform' } }] };
  const result = build(`@group(2) @binding(5) var<uniform> value: vec4f;
${simpleRoot.replace('dot(origin, direction)', 'value.x')}`, groups);
  assert.deepEqual(result.bindGroups[2], groups[2]);
  assert.deepEqual(result.bindGroups.slice(0, 2), [{ entries: [] }, { entries: [] }]);
});

test('namespace and query binding collisions fail closed', () => {
  for (const name of ['BodyQuery', 'bodyQueries', 'bodyQueryResults', 'bodyQueryMain']) {
    assert.throws(() => build(`const ${name} = 1u;\n${simpleRoot}`), /collision/);
  }
  assert.throws(() => build(`@group(3) @binding(8) var<uniform> other: vec4f;\n${simpleRoot}`), /collision/);
  assert.doesNotThrow(() => build(`// BodyQuery bodyQueries bodyQueryResults bodyQueryMain @group(3)\n${simpleRoot}`));
});

test('unknown bindings, missing layouts and duplicate live bindings fail closed', () => {
  const live = (group, binding, name = 'value') => `@group(${group}) @binding(${binding}) var<uniform> ${name}: vec4f;`;
  const rootUsing = expression => simpleRoot.replace('dot(origin, direction)', expression);
  for (const groups of [emptyGroups(), new Array(3), [null, {}, { entries: [] }]]) {
    assert.throws(() => build(`${live(0, 4)}\n${rootUsing('value.x')}`, groups), /original query layout/);
  }
  const groups = emptyGroups();
  const descriptor = { binding: 4, visibility: 4, buffer: { type: 'uniform' } };
  groups[0].entries = [descriptor, structuredClone(descriptor)];
  assert.throws(() => build(`${live(0, 4)}\n${rootUsing('value.x')}`, groups), /original query layout/);
  groups[0].entries.pop();
  assert.throws(() => build(`${live(0, 4)}\n${live(0, 4, 'other')}\n${rootUsing('value.x + other.x')}`, groups), /Invalid query binding/);
  assert.throws(() => build(`${live(4, 0)}\n${rootUsing('value.x')}`), /Invalid query binding/);
  assert.throws(() => build(`${live(0, 4).replace('@group(0)', '@group( 0 )')}\n${rootUsing('value.x')}`), /Unsupported query resource/);
  assert.throws(() => build('fn unrelated() {}'), /intersectGravityBody/);
  for (const groups of [undefined, null, [], emptyGroups().slice(1), [...emptyGroups(), {}]]) {
    assert.throws(() => buildBodyQueryStage(simpleRoot, selector, groups), /three original layouts/);
  }
});

test('entry bounds both arrays and guards the dispatch tail before either indexed access', () => {
  const entry = masked(selector.functionRange(stage.code, 'bodyQueryMain').text);
  assert.match(entry, /let count = min\(arrayLength\(&bodyQueries\), arrayLength\(&bodyQueryResults\)\);/);
  assert.match(entry, /if \(gid\.x >= count\) \{ return; \}/);
  const guard = entry.indexOf('if (gid.x >= count)');
  assert.ok(guard > entry.indexOf('let count = min('));
  assert.ok(guard < entry.indexOf('bodyQueries[gid.x]'));
  assert.ok(guard < entry.indexOf('bodyQueryResults[gid.x]'));
});

test('default protocol and entry retain their fixed historical bytes and layouts', () => {
  const historicalProtocol = `
struct BodyQuery { origin: vec3f, direction: vec3f, }
@group(3) @binding(0) var<storage, read> bodyQueries: array<BodyQuery>;
@group(3) @binding(1) var<storage, read_write> bodyQueryResults: array<f32>;
`;
  const historicalEntry = `fn bodyQueryMain(@builtin(global_invocation_id) gid: vec3u) {
  let count = min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults));
  if (gid.x >= count) { return; }
  let query = bodyQueries[gid.x];
  bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);
}`;
  const historicalLayouts = [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 1, visibility: 4, buffer: { type: 'storage', minBindingSize: 4 } },
  ];
  for (const options of [undefined, {}, { readiness: false }]) {
    const current = buildBodyQueryStage(source, selector, originalGroups, options);
    assert.equal(bodyQueryProtocolWGSL(options), historicalProtocol);
    assert.ok(current.code.includes(historicalProtocol), 'assembled protocol retains historical bytes');
    assert.equal(selector.functionRange(current.code, 'bodyQueryMain').text, historicalEntry);
    assert.deepEqual(bodyQueryProtocolLayouts(options), historicalLayouts);
    assert.deepEqual(current.bindGroups[3].entries, historicalLayouts);
    assert.equal(current.entryPoint, 'bodyQueryMain');
    assert.doesNotMatch(masked(current.code), /\b(?:bodyQueryReady|bodyQueryAdmission|BodyQueryAdmission)\b/);
    assert.equal(current.manifest.readiness, false);
    assert.equal(current.manifest.abiVersion, undefined);
  }
});

test('readiness consumer bounds admission and all three arrays before tag and payload access', () => {
  const result = buildBodyQueryStage(source, selector, originalGroups, { readiness: true });
  const entry = masked(selector.functionRange(result.code, 'bodyQueryMain').text);
  const count = 'let count = min(bodyQueryAdmission.count, min(arrayLength(&bodyQueryReady), min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults))));';
  const bounds = 'if (gid.x >= count) { return; }';
  const ready = 'if (bodyQueryAdmission.tag == 0u || bodyQueryReady[gid.x] != bodyQueryAdmission.tag) { return; }';
  const ordered = [count, bounds, ready, 'let query = bodyQueries[gid.x];',
    'bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);'];
  let previous = -1;
  for (const token of ordered) {
    const index = entry.indexOf(token);
    assert.ok(index > previous, `ordered readiness guard/access: ${token}`);
    assert.equal(entry.indexOf(token, index + token.length), -1, `unique: ${token}`);
    previous = index;
  }
  assert.equal([...entry.matchAll(/bodyQueryReady\[gid\.x\]/g)].length, 1);
  for (const name of ['bodyQueries', 'bodyQueryResults']) {
    const accesses = [...entry.matchAll(new RegExp(`\\b${name}\\s*\\[`, 'g'))];
    assert.equal(accesses.length, 1, `${name} has only the guarded payload access`);
    assert.ok(accesses[0].index > entry.indexOf(ready));
  }
  assert.match(masked(result.code), /@binding\(2\) var<storage, read> bodyQueryReady: array<u32>;/);
  assert.match(masked(result.code), /@binding\(3\) var<uniform> bodyQueryAdmission: BodyQueryAdmission;/);
  assert.equal(selector.functionRange(result.code, root).text, selector.functionRange(source, root).text);
  assert.deepEqual(result.bindGroups[3].entries, [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 1, visibility: 4, buffer: { type: 'storage', minBindingSize: 4 } },
    { binding: 2, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } },
    { binding: 3, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } },
  ]);
  assert.match(masked(result.code), /struct BodyQueryAdmission\s*\{\s*count: u32, tag: u32, viewport: vec2u,\s*\}/);
  assert.equal(result.manifest.readiness, true);
  assert.equal(result.manifest.abiVersion, 2);
  assert.equal(result.manifest.readyStride, 4);
  assert.equal(result.manifest.admissionBytes, 16);
  assert.deepEqual(BODY_QUERY_ABI, { queryStride: 32, resultStride: 4, workgroupSize: 64, readyStride: 4, admissionBytes: 16 });
  assert.ok(Object.isFrozen(BODY_QUERY_ABI));
});

test('producer protocol writes queries and readiness without a result binding', () => {
  const options = { readiness: true, producer: true };
  const protocol = bodyQueryProtocolWGSL(options);
  const layouts = bodyQueryProtocolLayouts(options);
  assert.deepEqual(layouts, [
    { binding: 0, visibility: 4, buffer: { type: 'storage', minBindingSize: 32 } },
    { binding: 2, visibility: 4, buffer: { type: 'storage', minBindingSize: 4 } },
    { binding: 3, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } },
  ]);
  assert.match(protocol, /@binding\(0\) var<storage, read_write> bodyQueries: array<BodyQuery>;/);
  assert.match(protocol, /@binding\(2\) var<storage, read_write> bodyQueryReady: array<u32>;/);
  assert.doesNotMatch(protocol, /bodyQueryResults|@binding\(1\)/);
  const entry = protocol + `@compute @workgroup_size(64, 1, 1)
fn skyBodyQueryGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= min(bodyQueryAdmission.count, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryReady)))) { return; }
  bodyQueries[gid.x] = BodyQuery(vec3f(0.0), vec3f(1.0));
  bodyQueryReady[gid.x] = bodyQueryAdmission.tag;
}`;
  const result = assembleBodyQueryModule(simpleRoot, selector, emptyGroups(), entry, 'skyBodyQueryGatherMain', layouts);
  assert.deepEqual(result.bindGroups[3].entries, layouts);
  assert.doesNotMatch(masked(result.code), /bodyQueryResults|@binding\(1\)/);
  result.bindGroups[3].entries[0].buffer.type = 'read-only-storage';
  assert.deepEqual(bodyQueryProtocolLayouts(options), layouts, 'assembled layouts and later calls are independent');
});

test('protocol options reject non-boolean readiness/producer and producers without readiness', () => {
  for (const value of [null, 0, 1, '', 'false', 'true', [], {}, new Boolean(false), NaN]) {
    assert.throws(() => buildBodyQueryStage(simpleRoot, selector, emptyGroups(), { readiness: value }), TypeError);
    for (const factory of [bodyQueryProtocolWGSL, bodyQueryProtocolLayouts]) {
      assert.throws(() => factory({ readiness: value }), TypeError);
      assert.throws(() => factory({ readiness: true, producer: value }), TypeError);
    }
  }
  for (const factory of [bodyQueryProtocolWGSL, bodyQueryProtocolLayouts]) {
    assert.throws(() => factory({ producer: true }), TypeError);
    assert.throws(() => factory({ readiness: false, producer: true }), TypeError);
    for (const options of [undefined, {}, { readiness: false, producer: false },
      { readiness: true, producer: false }, { readiness: true, producer: true }]) {
      assert.doesNotThrow(() => factory(options));
    }
  }
});

test('readiness and gather namespace collisions reject live names but ignore comments', () => {
  for (const name of ['BodyQueryAdmission', 'bodyQueryReady', 'bodyQueryAdmission', 'skyBodyQueryGatherMain']) {
    assert.throws(() => build(`const ${name} = 1u;\n${simpleRoot}`), /collision/);
    assert.doesNotThrow(() => build(`// ${name}\n${simpleRoot}`));
  }
});

test('dispatch covers zero, single, full and partial workgroups with exact byte sizes', () => {
  for (const [count, x] of [[0, 0], [1, 1], [64, 1], [65, 2], [65535 * 64, 65535]]) {
    assert.deepEqual(bodyQueryDispatch(count), { x, y: 1, z: 1, queryBytes: count * 32, resultBytes: count * 4 });
  }
  assert.equal(bodyQueryDispatch(64, 1).x, 1);
  assert.equal(bodyQueryDispatch(65, 2).x, 2);
  assert.equal(bodyQueryDispatch(128, 2).x, 2);
  assert.throws(() => bodyQueryDispatch(65, 1), RangeError);
  assert.throws(() => bodyQueryDispatch(129, 2), RangeError);
  assert.throws(() => bodyQueryDispatch(65535 * 64 + 1), RangeError);
  assert.equal(bodyQueryDispatch(0xffffffff, 67108864).x, 67108864);
  assert.throws(() => bodyQueryDispatch(0x100000000, 67108864), RangeError);
  for (const count of [-1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, '1', null]) {
    assert.throws(() => bodyQueryDispatch(count), RangeError, String(count));
  }
  for (const limit of [0, -1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, '1', null]) {
    assert.throws(() => bodyQueryDispatch(0, limit), RangeError, String(limit));
  }
});

test('bodyQuery is an opt-in CLI source mode, never a sixth ordinary transport/capture stage', () => {
  const modulePath = resolve('external-webgpu', 'index.js');
  for (const backend of ['d3d12', 'vulkan']) {
    assert.deepEqual(parseArgs(['unused.airspc', backend, 'bodyQuery', modulePath]), {
      file: 'unused.airspc', backend, stageId: 'bodyQuery', modulePath, dumpShaders: false,
    });
  }
  assert.deepEqual(STAGES, ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose']);
  assert.ok(Object.isFrozen(STAGES));
  assert.equal(Object.keys(graph.files).length, 5);
  for (const [key, value] of Object.entries(loaded.manifest)) {
    if (key.endsWith('_TRANSPORT_STAGES')) assert.ok(Array.from(value).every(s => s.id !== 'bodyQuery'), key);
  }
  assert.equal(stage.manifest.requiresTiledAdmission, true);
  assert.match(stage.manifest.activation, /prototype-only; no ordinary host dispatch or scene integration/);
  const cli = readFileSync(new URL('../tools/dawn-capture-compile.mjs', import.meta.url), 'utf8');
  assert.match(cli, /options\.stageId === 'bodyQuery'/);
  assert.match(cli, /bodyQuery \? 'body-query-prototype' : 'captured-stage'/);
});
