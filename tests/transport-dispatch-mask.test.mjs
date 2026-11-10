import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const stages = [
  { id: 'directShadowBody', workgroupsZ: 5 },
  { id: 'produce' },
  { id: 'directShadowCharacter', workgroupsZ: 3, readonly: true },
  { id: 'reduce', readonly: true },
  { id: 'directShadowBody', workgroupsZ: 4 },
  { id: 'directLighting' },
];
const optionalStageIds = ['directShadowBody', 'directShadowCharacter'];
const activeMask = [false, true, false, true, true, true];
const repeat = values => Array.from({ length: 6 }, () => values).flat();

function fixture(options = {}, search = '') {
  const context = { window: {}, URLSearchParams, location: { search },
    GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js']) {
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  }
  const allocations = [], groups = [], events = [];
  let onAllocate, onDispatch, pipeline;
  const device = { limits: {}, createBuffer(descriptor) {
    const data = new ArrayBuffer(descriptor.mappedAtCreation ? descriptor.size : 0);
    const buffer = { descriptor, data, getMappedRange: () => data, unmap() {}, destroy() {} };
    allocations.push(buffer);
    onAllocate?.();
    return buffer;
  }, createBindGroup(descriptor) { groups.push(descriptor); return descriptor; } };
  const create = overrides => context.window.EngineWebGPUGlassTransport.createWebGPUTransport({
    device, layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'mask', ...overrides,
  });
  const owner = create(options);
  const pass = {
    setPipeline(value) { pipeline = value; events.push(['pipeline', value]); },
    setBindGroup(index, group, offsets) { events.push(['bind', index, group.layout ?? group, offsets?.[0]]); },
    dispatchWorkgroups(x, y, z) { events.push(['direct', pipeline, x, y, z]); onDispatch?.(); },
    dispatchWorkgroupsIndirect(_buffer, offset) { events.push(['indirect', pipeline, offset]); onDispatch?.(); },
    end() { events.push(['end']); },
  };
  const encoder = { beginComputePass(descriptor) { events.push(['begin', descriptor.label]); return pass; } };
  return { owner, create, allocations, groups, events,
    set onAllocate(callback) { onAllocate = callback; },
    set onDispatch(callback) { onDispatch = callback; },
    encode(encodeOptions) {
      owner.encode(encoder, Object.fromEntries(stages.map(s => [s.id, s.id])),
        'scene', 'effects', 257, 129, 0, encodeOptions);
    },
  };
}
const dispatches = f => f.events.filter(e => e[0] === 'direct').map(e => [e[1], e.at(-1)]);

test('creation validates and snapshots the unique known optional IDs before allocation', () => {
  const f = fixture();
  for (const ids of [null, false, {}, 'produce', ['unknown'], ['produce', 'produce'],
    [undefined], [1], new Set(['produce']), [, 'produce']]) {
    assert.throws(() => f.create({ optionalStageIds: ids }), /optional stage IDs/);
    assert.equal(f.allocations.length, 1);
  }
  for (const resolveDispatchMask of [null, false, {}, []]) {
    assert.throws(() => f.create({ resolveDispatchMask }), /mask resolver.*function/);
    assert.equal(f.allocations.length, 1);
  }
  const ids = [...optionalStageIds], g = fixture({ optionalStageIds: ids });
  ids.length = 0;
  g.encode({ dispatchMask: activeMask });
  assert.equal(dispatches(g).length, 24);
  f.owner.dispose(); g.owner.dispose();
});

for (const search of ['', '?framePerf=1&gpuPassPerf=1&gpuStagePerf=mask']) {
  test('occurrence filtering preserves tile-major order, depths and first retained bindings ' + search, () => {
    const f = fixture({ optionalStageIds }, search);
    f.encode({ dispatchMask: activeMask, dispatchDepths: [2, 1, 2, 1, 3, 1] });
    assert.deepEqual(dispatches(f), repeat([
      ['produce', 1], ['reduce', 1], ['directShadowBody', 3], ['directLighting', 1],
    ]));
    const first = f.events.findIndex(e => e[0] === 'direct');
    assert.deepEqual(f.events.slice(first - 3, first).map(e => e.slice(0, 3)),
      [['bind', 0, 'scene'], ['bind', 1, 'effects'], ['bind', 2, 'write']]);
    assert.equal(f.events.filter(e => e[0] === 'bind' && e[1] === 0).length, search ? 24 : 1);
    assert.equal(f.events.filter(e => e[0] === 'bind' && e[1] === 1).length, search ? 24 : 1);
    f.owner.dispose();
  });
}

test('invalid masks and mandatory skips reject before snapshot, preparation or encoding', () => {
  const f = fixture({ optionalStageIds });
  const inherited = [true, true, , true, true, true];
  Object.setPrototypeOf(inherited, { 2: false });
  const invalid = [null, false, {}, new Uint8Array(6), [], [true],
    Array(7).fill(true), [true, true, , true, true, true], inherited,
    ...[0, 1, 'true', undefined, null, NaN].map(value => [value, true, true, true, true, true]),
    ...[1, 3, 5].map(index => Array.from({ length: 6 }, (_, i) => i !== index)),
    Array(6).fill(false)];
  for (const dispatchMask of invalid) {
    assert.throws(() => f.encode({ dispatchMask, prepareIndirect() { assert.fail('prepared'); } }), /dispatch mask/);
    assert.equal(f.allocations.length, 1);
    assert.equal(f.groups.length, 0);
    assert.equal(f.events.length, 0);
  }
  f.encode({ dispatchMask: activeMask });
  assert.equal(f.allocations.length, 2);
  f.owner.dispose();
  const g = fixture();
  assert.throws(() => g.encode({ dispatchMask: activeMask }), /only optional/);
  g.owner.dispose();
  const h = fixture({ optionalStageIds: stages.map(s => s.id).filter((id, i, ids) => ids.indexOf(id) === i) });
  assert.throws(() => h.encode({ dispatchMask: Array(6).fill(false) }), /active stage/);
  assert.equal(h.allocations.length, 1);
  h.owner.dispose();
});

test('skipped occurrences still require valid complete depths at their original indices', () => {
  const f = fixture({ optionalStageIds });
  for (const dispatchDepths of [[0, 1, 1, 1, 1, 1], [1, 1, , 1, 1, 1], [1, 1, 4, 1, 1, 1], [1, 1, 1, 1]]) {
    assert.throws(() => f.encode({ dispatchMask: activeMask, dispatchDepths }), /dispatch depths/);
    assert.equal(f.allocations.length, 1);
    assert.equal(f.events.length, 0);
  }
  f.owner.dispose();
});

test('allocation, admission and dispatch mutation cannot change either snapshot', () => {
  for (const indirect of [false, true]) {
    const mask = [...activeMask], depths = [2, 1, 2, 1, 3, 1];
    const f = fixture({ optionalStageIds }), calls = [];
    const options = { dispatchMask: mask, dispatchDepths: depths };
    const mutate = () => { mask.fill(true); depths.fill(1); options.dispatchMask = Array(6).fill(false); };
    f.onAllocate = mutate;
    f.onDispatch = mutate;
    if (indirect) Object.assign(options, { indirectDepths: [1, 3], prepareIndirect() {
      mutate();
      return { dispatch(pass, tile, depth) { calls.push([tile, depth]); pass.dispatchWorkgroupsIndirect({}, tile * 12); },
        finish() { calls.push('finish'); } };
    } });
    f.encode(options);
    if (indirect) assert.deepEqual(calls, [
      ...Array.from({ length: 6 }, (_, tile) => [1, 1, 3, 1].map(depth => [tile, depth])).flat(), 'finish',
    ]);
    else assert.deepEqual(dispatches(f), repeat([
      ['produce', 1], ['reduce', 1], ['directShadowBody', 3], ['directLighting', 1],
    ]));
    f.owner.dispose();
  }
});

test('only retained effective depths control indirect eligibility and direct fallback', () => {
  const f = fixture({ optionalStageIds });
  const dispatchMask = [false, true, false, true, false, true];
  let prepared = 0, finished = 0;
  const calls = [];
  f.encode({ dispatchMask, indirectDepths: [1], prepareIndirect() {
    prepared++;
    return { dispatch(_pass, tile, depth) { calls.push([tile, depth]); }, finish() { finished++; } };
  } });
  assert.equal(prepared, 1); assert.equal(finished, 1);
  assert.deepEqual(calls, Array.from({ length: 6 }, (_, tile) => Array.from({ length: 3 }, () => [tile, 1])).flat());
  assert.equal(dispatches(f).length, 0);
  f.events.length = 0;
  f.encode({ dispatchMask: activeMask, prepareIndirect() { assert.fail('unsupported depth prepared'); } });
  assert.deepEqual(dispatches(f), repeat([
    ['produce', 1], ['reduce', 1], ['directShadowBody', 4], ['directLighting', 1],
  ]));
  f.owner.dispose();
});

test('mask is snapshotted before the depth resolver, and explicit null never calls the mask resolver', () => {
  const mask = [...activeMask];
  let maskCalls = 0, depthCalls = 0;
  const f = fixture({ optionalStageIds,
    resolveDispatchMask() { maskCalls++; return mask; },
    resolveDispatchDepths() { depthCalls++; mask.fill(true); return [2, 1, 2, 1, 3, 1]; },
  });
  assert.throws(() => f.encode({ dispatchMask: null }), /dispatch mask/);
  assert.equal(maskCalls, 0); assert.equal(depthCalls, 0);
  assert.equal(f.allocations.length, 1);
  f.encode();
  assert.deepEqual(dispatches(f), repeat([
    ['produce', 1], ['reduce', 1], ['directShadowBody', 3], ['directLighting', 1],
  ]));
  assert.equal(maskCalls, 1); assert.equal(depthCalls, 1);
  f.owner.dispose();
});

test('resolver receives demand, explicit override wins, nullish results preserve defaults', () => {
  const demand = {}, calls = [], mask = [...activeMask];
  const f = fixture({ optionalStageIds, resolveDispatchMask(value) { calls.push(value); return value === demand ? mask : value; } });
  f.onAllocate = () => mask.fill(true);
  f.encode({ sourceDemand: demand });
  assert.equal(dispatches(f).length, 24);
  for (const sourceDemand of [null, undefined]) {
    f.events.length = 0;
    f.encode({ sourceDemand });
    assert.equal(dispatches(f).length, 36);
  }
  f.encode({ sourceDemand: false, dispatchMask: Array(6).fill(true) });
  assert.deepEqual(calls, [demand, null, undefined]);
  f.owner.dispose();
  for (const result of [false, [true], Array(6).fill(1), [true, false, true, true, true, true]]) {
    const g = fixture({ optionalStageIds, resolveDispatchMask: () => result });
    assert.throws(() => g.encode(), /dispatch mask/);
    assert.equal(g.allocations.length, 1);
    assert.equal(g.events.length, 0);
    g.owner.dispose();
  }
});

test('undefined and all-active masks leave default commands and parameter bytes untouched', () => {
  const f = fixture(); f.encode();
  for (const dispatchMask of [undefined, Array(6).fill(true)]) {
    const g = fixture(); g.encode({ dispatchMask });
    assert.deepEqual(g.events, f.events);
    assert.deepEqual(g.allocations.map(b => ({ ...b.descriptor })), f.allocations.map(b => ({ ...b.descriptor })));
    assert.deepEqual(g.allocations.map(b => new Uint8Array(b.data)), f.allocations.map(b => new Uint8Array(b.data)));
    g.owner.dispose();
  }
  f.owner.dispose();
});
