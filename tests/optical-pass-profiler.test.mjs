import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpticalPassProfiler, summarizeOpticalPassTimestamps, summarizeOpticalWholeTimestamps } from '../tools/helpers/optical-pass-profiler.mjs';

function packet(pairs, offset = 0) {
  const storage = new Uint8Array(offset + pairs.length * 16 + 7).fill(0xcc);
  const bytes = storage.subarray(offset, offset + pairs.length * 16), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  pairs.forEach(([a, b], i) => { view.setBigUint64(i * 16, a, true); view.setBigUint64(i * 16 + 8, b, true); });
  return bytes;
}
const rows = () => [{ name: 'primary', dispatches: 1 }, { name: 'direct', dispatches: 2 }, { name: 'primary', dispatches: 3 }];

test('whole-graph markers exclude marker durations and subtract BigInt before conversion', () => {
  const at = 2n ** 60n;
  const bytes = packet([[at, at + 200n], [at + 1_500_200n, at + 1_500_400n]], 3);
  assert.deepEqual(summarizeOpticalWholeTimestamps(bytes), { wholeGpuMs: 1.5, passGpuMs: null, betweenPassMs: null, groups: {} });
  assert.throws(() => summarizeOpticalWholeTimestamps(bytes.subarray(0, 31)), /Four/);
  assert.throws(() => summarizeOpticalWholeTimestamps(packet([[at, at + 2n], [at + 1n, at + 3n]])), /Nonmonotonic/);
});

test('BigInt subtraction preserves small durations above 2^53, little-endian byte offsets and group accounting', () => {
  const start = 2n ** 60n + 17n, passes = rows();
  const bytes = packet([[start, start + 101n], [start + 108n, start + 311n], [start + 320n, start + 627n]], 3);
  const before = bytes.slice(), metadata = structuredClone(passes);
  assert.deepEqual(summarizeOpticalPassTimestamps(bytes, passes), {
    wholeGpuMs: 627 / 1e6, passGpuMs: 611 / 1e6, betweenPassMs: 16 / 1e6, passes: 3, dispatches: 6,
    groups: { primary: { gpuMs: 408 / 1e6, passes: 2, dispatches: 4 }, direct: { gpuMs: 203 / 1e6, passes: 1, dispatches: 2 } },
  });
  assert.deepEqual(bytes, before); assert.deepEqual(passes, metadata);
});

test('equal endpoints and shared consecutive boundaries remain zero rather than invented positive durations', () => {
  const p = [{ name: 'zero', dispatches: 1 }, { name: 'work', dispatches: 1 }, { name: 'zero', dispatches: 1 }];
  const result = summarizeOpticalPassTimestamps(packet([[9n, 9n], [9n, 14n], [14n, 14n]]), p);
  assert.equal(result.groups.zero.gpuMs, 0); assert.equal(result.wholeGpuMs, 5 / 1e6);
  assert.equal(result.passGpuMs, 5 / 1e6); assert.equal(result.betweenPassMs, 0);
});

test('exact payload extent, labels, positive dispatch counts and global pair monotonicity are required', () => {
  const good = packet([[1n, 2n], [3n, 4n], [5n, 6n]]);
  for (const bytes of [new Uint8Array(0), good.subarray(1), new Uint8Array(49), new ArrayBuffer(48), []])
    assert.throws(() => summarizeOpticalPassTimestamps(bytes, rows()), /payload/);
  assert.throws(() => summarizeOpticalPassTimestamps(new Uint8Array(0), []), /payload/);
  for (const patch of [{ name: null }, { name: '' }, { name: 1 }, { dispatches: 0 }, { dispatches: -1 },
    { dispatches: .5 }, { dispatches: NaN }, { dispatches: Infinity }, { dispatches: Number.MAX_SAFE_INTEGER + 1 }]) {
    const p = rows(); Object.assign(p[1], patch);
    assert.throws(() => summarizeOpticalPassTimestamps(good, p), /Labeled dispatched/);
  }
  for (const pairs of [[[2n, 1n], [3n, 4n], [5n, 6n]], [[1n, 4n], [3n, 4n], [5n, 6n]], [[1n, 2n], [3n, 4n], [0n, 6n]]])
    assert.throws(() => summarizeOpticalPassTimestamps(packet(pairs), rows()), /Nonmonotonic/);
});

function fake() {
  const calls = [], passDescriptors = [], actualPasses = [];
  const device = { marker: 123,
    get identity() { assert.equal(this, device); return this.marker; },
    method(value) { assert.equal(this, device); calls.push(['deviceMethod', value]); return value; },
    async createComputePipelineAsync(descriptor) { assert.equal(this, device); calls.push(['pipeline', descriptor]); return { descriptor }; },
  };
  const encoder = { marker: 456,
    get identity() { assert.equal(this, encoder); return this.marker; },
    finish(value) { assert.equal(this, encoder); calls.push(['finish', value]); return value; },
    beginComputePass(descriptor) {
      assert.equal(this, encoder); passDescriptors.push(descriptor); const index = actualPasses.length;
      const pass = { get identity() { assert.equal(this, pass); return index; },
        setPipeline(p) { assert.equal(this, pass); calls.push(['setPipeline', index, p]); return 'pipeline-return'; },
        setBindGroup(...args) { assert.equal(this, pass); calls.push(['setBindGroup', index, ...args]); return 'group-return'; },
        dispatchWorkgroups(...args) { assert.equal(this, pass); calls.push(['dispatch', index, ...args]); return 'dispatch-return'; },
        end() { assert.equal(this, pass); calls.push(['end', index]); return 'end-return'; } };
      actualPasses.push(pass); return pass;
    },
  };
  return { device, encoder, calls, passDescriptors, actualPasses };
}

test('wrapper preserves real receivers, return values, descriptor fields, binding arguments and dispatch order', async () => {
  const f = fake(), profiler = createOpticalPassProfiler(f.device);
  assert.equal(profiler.device.identity, 123); assert.equal(profiler.device.method('ok'), 'ok');
  const descriptor = { compute: { module: { label: 'direct-stage' }, entryPoint: 'directMain' } };
  const pipeline = await profiler.device.createComputePipelineAsync(descriptor);
  assert.equal(pipeline.descriptor, descriptor);
  const querySet = { count: 2 }, wrapped = profiler.wrap(f.encoder, [querySet], 1), input = { label: 'pass-label' };
  assert.equal(wrapped.encoder.identity, 456);
  const pass = wrapped.encoder.beginComputePass(input), offsets = new Uint32Array([256]), group = {};
  assert.equal(pass.identity, 0); assert.equal(pass.setPipeline(pipeline), 'pipeline-return');
  assert.equal(pass.setBindGroup(2, group, offsets), 'group-return');
  assert.equal(pass.dispatchWorkgroups(3, 4, 6), 'dispatch-return'); pass.dispatchWorkgroups(1);
  assert.equal(pass.end(), 'end-return'); assert.equal(wrapped.encoder.finish('command'), 'command');
  assert.deepEqual(input, { label: 'pass-label' });
  assert.deepEqual(f.passDescriptors, [{ label: 'pass-label', timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } }]);
  assert.deepEqual(wrapped.passes, [{ name: 'direct-stage', dispatches: 2 }]);
  assert.deepEqual(f.calls.slice(2).map(c => c[0]), ['setPipeline', 'setBindGroup', 'dispatch', 'dispatch', 'end', 'finish']);
  assert.equal(f.calls[3][4], offsets); assert.equal(f.calls[3][3], group);
});

test('pipeline label fallback and untracked pipelines are explicit; no shader/binding/dispatch is fabricated', async () => {
  const f = fake(), profiler = createOpticalPassProfiler(f.device);
  const pipeline = await profiler.device.createComputePipelineAsync({ compute: { module: { label: '' }, entryPoint: 'fallbackMain' } });
  const wrapped = profiler.wrap(f.encoder, [{ count: 4 }], 2);
  const first = wrapped.encoder.beginComputePass(); first.setPipeline(pipeline); first.dispatchWorkgroups(1); first.end();
  const second = wrapped.encoder.beginComputePass(); second.setPipeline({}); second.dispatchWorkgroups(1); second.end();
  assert.equal(wrapped.passes[0].name, 'fallbackMain'); assert.equal(wrapped.passes[1].name, null);
  assert.throws(() => summarizeOpticalPassTimestamps(packet([[0n, 1n], [1n, 2n]]), wrapped.passes), /Labeled/);
  assert.equal(f.calls.filter(c => c[0] === 'dispatch').length, 2);
});

test('2167 passes use two query sets, crossing pass 2048 without exceeding 4096 queries per set', async () => {
  const f = fake(), profiler = createOpticalPassProfiler(f.device);
  const p = await profiler.device.createComputePipelineAsync({ compute: { module: { label: 'stage' }, entryPoint: 'main' } });
  const sets = [{ count: 4096 }, { count: 238 }], wrapped = profiler.wrap(f.encoder, sets, 2167);
  for (let i = 0; i < 2167; i++) { const pass = wrapped.encoder.beginComputePass(); pass.setPipeline(p); pass.dispatchWorkgroups(1, 1, 1); pass.end(); }
  assert.equal(wrapped.passes.length, 2167);
  for (let i = 0; i < 2167; i++) {
    const writes = f.passDescriptors[i].timestampWrites, set = Math.floor(i / 2048), local = i % 2048;
    assert.equal(writes.querySet, sets[set]); assert.equal(writes.beginningOfPassWriteIndex, local * 2);
    assert.equal(writes.endOfPassWriteIndex, local * 2 + 1); assert.ok(writes.endOfPassWriteIndex < sets[set].count);
  }
  assert.equal(f.passDescriptors[2047].timestampWrites.endOfPassWriteIndex, 4095);
  assert.equal(f.passDescriptors[2048].timestampWrites.beginningOfPassWriteIndex, 0);
  assert.equal(f.passDescriptors[2166].timestampWrites.endOfPassWriteIndex, 237);
  const before = f.actualPasses.length; assert.throws(() => wrapped.encoder.beginComputePass(), /capacity/);
  assert.equal(f.actualPasses.length, before);
  const result = summarizeOpticalPassTimestamps(packet(Array.from({ length: 2167 }, (_, i) => [BigInt(i * 3), BigInt(i * 3 + 2)])), wrapped.passes);
  assert.equal(result.passes, 2167); assert.equal(result.dispatches, 2167); assert.equal(result.passGpuMs, 4334 / 1e6);
});

test('query-set capacities and timestamp ownership reject before encoder access', () => {
  const f = fake(), profiler = createOpticalPassProfiler(f.device);
  for (const max of [0, -1, 4097, .5, NaN, Infinity, '2048']) assert.throws(() => profiler.wrap(f.encoder, [], max), /capacity/);
  for (const [sets, max] of [[[], 1], [[{ count: 1 }], 1], [[{ count: 4096 }], 2167],
    [[{ count: 4096 }, { count: 240 }], 2167], [[{ count: 4098 }, { count: 236 }], 2167]])
    assert.throws(() => profiler.wrap(f.encoder, sets, max), /query sets/);
  const wrapped = profiler.wrap(f.encoder, [{ count: 2 }], 1);
  assert.throws(() => wrapped.encoder.beginComputePass({ timestampWrites: {} }), /ownership/);
  assert.equal(f.actualPasses.length, 0); assert.equal(wrapped.passes.length, 0);
  assert.doesNotThrow(() => profiler.wrap(f.encoder, [{ count: 4096 }, { count: 4096 }], 4096));
});
