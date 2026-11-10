import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const stages = [
  { id: 'query', workgroupsZ: 5 },
  { id: 'reduce', readonly: true },
  { id: 'query', workgroupsZ: 3 },
];

function fixture(options = {}, search = '') {
  const context = { window: {}, URLSearchParams, location: { search },
    GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js']) {
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  }
  const allocations = [], groups = [], events = [];
  let onAllocate, onDispatch, pipeline;
  const device = {
    limits: {},
    createBuffer(descriptor) {
      const data = new ArrayBuffer(descriptor.mappedAtCreation ? descriptor.size : 0);
      const buffer = { descriptor, data, getMappedRange: () => data, unmap() {}, destroy() {} };
      allocations.push(buffer);
      onAllocate?.();
      return buffer;
    },
    createBindGroup(descriptor) { groups.push(descriptor); return descriptor; },
  };
  const create = overrides => context.window.EngineWebGPUGlassTransport.createWebGPUTransport({
    device, layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'depths', ...overrides,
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
    encode(encodeOptions, slot = 0) {
      owner.encode(encoder, { query: 'query', reduce: 'reduce' }, 'scene', 'effects', 257, 129, slot, encodeOptions);
    },
  };
}

const directDepths = f => f.events.filter(e => e[0] === 'direct').map(e => e.at(-1));
const repeated = depths => Array.from({ length: 6 }, () => depths).flat();

for (const search of ['', '?framePerf=1&gpuPassPerf=1&gpuStagePerf=depths']) {
  test('per-occurrence overrides preserve all stages and tiles' + (search ? ' in split diagnostics' : ''), () => {
    const f = fixture({}, search);
    f.encode({ dispatchDepths: [2, 1, 3] });
    assert.deepEqual(directDepths(f), repeated([2, 1, 3]));
    assert.deepEqual(f.events.filter(e => e[0] === 'pipeline').map(e => e[1]),
      repeated(['query', 'reduce', 'query']));
    f.events.length = 0;
    f.encode({ dispatchDepths: [5, 1, 1] });
    assert.deepEqual(directDepths(f), repeated([5, 1, 1]));
    f.owner.dispose();
  });
}

test('invalid overrides fail before snapshot allocation, preparation, or pass creation', () => {
  const f = fixture();
  const sparse = [2, , 2];
  const inherited = [2, , 2];
  Object.setPrototypeOf(inherited, { 1: 1 });
  const invalid = [null, false, {}, new Uint32Array([2, 1, 2]), [], [1], [1, 1, 1, 1],
    sparse, inherited, [0, 1, 2], [-1, 1, 2], [1.5, 1, 2], [NaN, 1, 2],
    [Infinity, 1, 2], ['2', 1, 2], [undefined, 1, 2], [6, 1, 2], [2, 2, 2], [2, 1, 4]];
  const allocationCount = f.allocations.length;
  for (const dispatchDepths of invalid) {
    assert.throws(() => f.encode({ dispatchDepths, prepareIndirect() { assert.fail('prepared invalid override'); } }),
      /dispatch depths/);
    assert.equal(f.allocations.length, allocationCount);
    assert.equal(f.groups.length, 0);
    assert.equal(f.events.length, 0);
  }
  // Rejection must not publish a cached snapshot either.
  f.encode({ dispatchDepths: [2, 1, 2] });
  assert.equal(f.allocations.length, allocationCount + 1);
  f.owner.dispose();
});

test('caller mutation during allocation and dispatch cannot change the invocation snapshot', () => {
  const f = fixture(), dispatchDepths = [2, 1, 3], options = { dispatchDepths };
  f.onAllocate = () => { dispatchDepths.fill(1); options.dispatchDepths = [5, 1, 1]; };
  f.onDispatch = () => { dispatchDepths.length = 0; };
  f.encode(options);
  assert.deepEqual(directDepths(f), repeated([2, 1, 3]));
  f.onAllocate = undefined;
  f.onDispatch = undefined;
  f.events.length = 0;
  f.encode();
  assert.deepEqual(directDepths(f), repeated([5, 1, 3]));
  f.owner.dispose();
});

test('effective depths control prepared-bank eligibility and admission dispatch', () => {
  const f = fixture(), dispatchDepths = [2, 1, 2], calls = [];
  let finishes = 0;
  f.encode({ dispatchDepths, indirectDepths: [1, 2], prepareIndirect(plan) {
    assert.equal(f.events.length, 0);
    assert.equal(plan.tiles.length, 6);
    dispatchDepths.fill(1);
    return { dispatch(pass, tile, depth) {
      calls.push([tile, depth]);
      pass.dispatchWorkgroupsIndirect({}, tile * 12);
    }, finish() { finishes++; } };
  } });
  assert.deepEqual(calls, Array.from({ length: 6 }, (_, tile) => [2, 1, 2].map(depth => [tile, depth])).flat());
  assert.equal(directDepths(f).length, 0);
  assert.equal(finishes, 1);
  f.owner.dispose();
});

test('unsupported effective depths fall back to complete direct schedule', () => {
  const f = fixture();
  for (const indirectDepths of [undefined, [1, 3, 5]]) {
    f.events.length = 0;
    f.encode({ dispatchDepths: [2, 1, 2], indirectDepths,
      prepareIndirect() { assert.fail('unsupported effective bank prepared'); } });
    assert.deepEqual(directDepths(f), repeated([2, 1, 2]));
  }
  f.owner.dispose();
});

test('undefined overrides preserve default commands, parameter bytes, and indirect behavior', () => {
  const f = fixture(), g = fixture();
  f.encode();
  g.encode({ dispatchDepths: undefined });
  assert.deepEqual(directDepths(f), repeated([5, 1, 3]));
  assert.deepEqual(g.events, f.events);
  assert.deepEqual(g.allocations.map(b => ({ ...b.descriptor })), f.allocations.map(b => ({ ...b.descriptor })));
  assert.deepEqual(g.allocations.map(b => new Uint8Array(b.data)), f.allocations.map(b => new Uint8Array(b.data)));
  const calls = [];
  f.encode({ indirectDepths: [1, 3, 5], prepareIndirect() {
    return { dispatch(_pass, _tile, depth) { calls.push(depth); }, finish() {} };
  } });
  assert.deepEqual(calls, repeated([5, 1, 3]));
  g.encode({ prepareIndirect() { assert.fail('static unsupported banks prepared'); } });
  f.owner.dispose(); g.owner.dispose();
});

test('resolver receives shadow mode, snapshots its result, and permits static fallback', () => {
  const depths = [2, 1, 2], modes = [];
  const f = fixture({ resolveDispatchDepths(mode) { modes.push(mode); return mode === 7 ? depths : mode === 8 ? null : undefined; } });
  f.onAllocate = () => depths.fill(1);
  f.encode({ shadowMode: 7 });
  assert.deepEqual(directDepths(f), repeated([2, 1, 2]));
  for (const shadowMode of [8, 9]) {
    f.events.length = 0;
    f.encode({ shadowMode });
    assert.deepEqual(directDepths(f), repeated([5, 1, 3]));
  }
  f.events.length = 0;
  f.encode({ shadowMode: 7, dispatchDepths: [3, 1, 1] });
  assert.deepEqual(directDepths(f), repeated([3, 1, 1]));
  assert.deepEqual(modes, [7, 8, 9]);
  f.owner.dispose();
});

test('invalid resolver types/results reject before allocation', () => {
  const f = fixture();
  const count = f.allocations.length;
  for (const resolveDispatchDepths of [null, true, {}, []]) {
    assert.throws(() => f.create({ resolveDispatchDepths }), /resolver.*function/);
    assert.equal(f.allocations.length, count);
  }
  f.owner.dispose();
  for (const result of [[2, 1], [6, 1, 2], [2, , 2], false]) {
    const g = fixture({ resolveDispatchDepths: () => result });
    assert.throws(() => g.encode({ shadowMode: 1 }), /dispatch depths/);
    assert.equal(g.allocations.length, 1);
    assert.equal(g.events.length, 0);
    g.owner.dispose();
  }
});
