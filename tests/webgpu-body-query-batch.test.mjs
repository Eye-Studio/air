import test from 'node:test';
import assert from 'node:assert/strict';
import { createBodyQueryBatch } from '../rhi/webgpu-body-query-batch.mjs';

const usage = { STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
const identity = () => ({ snapshotKey: {}, viewKey: {}, frameIndex: 17 });
function fixture({ failAllocation = 0, failUpload = 0, failBind = false, failDispatch = false } = {}) {
  const buffers = [], writes = [], groups = [], calls = [];
  let allocations = 0, uploads = 0;
  const failure = Error('injected failure');
  const device = {
    limits: { maxStorageBufferBindingSize: 128 * 1024 * 1024,
      maxBufferSize: 256 * 1024 * 1024, maxComputeWorkgroupsPerDimension: 65535 },
    createBuffer(descriptor) {
      if (++allocations === failAllocation) throw failure;
      const buffer = { descriptor, destroyed: 0, destroy() { this.destroyed++; } };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(descriptor) {
      if (failBind) throw failure;
      const group = { descriptor };
      groups.push(group);
      return group;
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        if (++uploads === failUpload) throw failure;
        writes.push({ buffer, offset, data, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() });
      },
      submit() { assert.fail('Owner must not submit'); },
      onSubmittedWorkDone() { assert.fail('Owner must not obtain its own fence'); },
    },
  };
  const layout = {};
  const pipeline = { getBindGroupLayout(index) { assert.equal(index, 3); return layout; } };
  const pass = {
    setPipeline(value) { calls.push(['pipeline', value]); },
    setBindGroup(...args) { calls.push(['bind', ...args]); },
    dispatchWorkgroups(...args) { if (failDispatch) throw failure; calls.push(['dispatch', ...args]); },
    dispatchWorkgroupsIndirect(...args) { if (failDispatch) throw failure; calls.push(['indirect', ...args]); },
    end() { calls.push(['end']); },
  };
  const encoder = { beginComputePass() { calls.push(['begin']); return pass; } };
  const sceneBindGroups = Array.from({ length: 3 }, () => ({ destroy() { assert.fail('Borrowed scene destroyed'); } }));
  const id = identity();
  const options = { device, identity: id, queryBytes: new Uint8Array(65 * 32), usage };
  const encodeOptions = { device, identity: id, pipeline, sceneBindGroups };
  return { device, buffers, writes, groups, calls, layout, encoder, pass, options, encodeOptions, failure };
}

const gpuOptions = f => ({ ...f.options, queryBytes: undefined, queryCount: 130,
  generationTag: 7, viewport: [1024, 768], usage: { ...usage, UNIFORM: 64 } });
const compactOptions = f => ({ ...gpuOptions(f), compaction: { records: 65, initialCount: 1 },
  usage: { ...gpuOptions(f).usage, INDIRECT: 256 } });

test('compact producer record bound is captured and cannot be raised by mutating options', async () => {
  const f = fixture(), options = compactOptions(f), batch = createBodyQueryBatch(options);
  options.compaction.records = 130;
  assert.throws(() => batch.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 66 }), /Bounded producer/);
  assert.equal(f.calls.length, 0);
  batch.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65 });
  await batch.dispose(Promise.resolve());
});

test('compact buffers have exact sizes, usage and fresh zero map/indirect with initialized counter', async () => {
  for (const initialCount of [0, 1]) {
    const f = fixture(), options = compactOptions(f);
    const batch = createBodyQueryBatch({ ...options, compaction: { records: 65, initialCount }, budgetBytes: 5508 });
    assert.deepEqual(batch.byteSizes, { requests: 4160, results: 520, ready: 520, admission: 16,
      counter: 16, map: 260, indirect: 16, total: 5508 });
    assert.deepEqual(f.buffers.slice(4).map(b => b.descriptor), [
      { label: 'body-query-counter', size: 16, usage: 140 },
      { label: 'body-query-map', size: 260, usage: 132 },
      { label: 'body-query-indirect', size: 16, usage: 388 },
    ]);
    assert.equal(batch.counter, f.buffers[4]);
    assert.equal(batch.map, f.buffers[5]);
    assert.equal(batch.indirect, f.buffers[6]);
    assert.equal(f.writes.length, 3);
    assert.ok(f.writes.every(w => w.buffer !== batch.map && w.buffer !== batch.indirect));
    const upload = f.writes.find(w => w.buffer === batch.counter);
    assert.equal(upload.offset, 0);
    assert.deepEqual([...new Uint32Array(upload.bytes.buffer)], [initialCount, 0, 0, 0]);
    await batch.dispose();
    assert.ok(f.buffers.every(b => b.destroyed === 1));
  }
});

test('compact mode, count, budget, usage and device cap admission precedes all allocation', () => {
  const changes = [
    ...[null, {}, { records: 1 }, { records: 1, initialCount: 2 }, { records: 1, initialCount: false },
      ...[0, -1, 1.5, NaN, Infinity, 131, Number.MAX_SAFE_INTEGER + 1].map(records => ({ records, initialCount: 0 }))]
      .map(compaction => ({ compaction })),
    { queryCount: undefined, queryBytes: new Uint8Array(32), generationTag: undefined, viewport: undefined },
    { budgetBytes: 5507 },
    ...[undefined, 0, -1, NaN, 1.5, 0x80000000].map(INDIRECT => ({ usage: { ...compactOptions(fixture()).usage, INDIRECT } })),
  ];
  for (const change of changes) {
    const f = fixture();
    assert.throws(() => createBodyQueryBatch({ ...compactOptions(f), ...change }));
    assert.equal(f.buffers.length, 0);
    assert.equal(f.writes.length, 0);
  }
  for (const limit of ['maxBufferSize', 'maxStorageBufferBindingSize', 'maxComputeWorkgroupsPerDimension']) {
    const f = fixture();
    f.device.limits[limit] = limit === 'maxComputeWorkgroupsPerDimension' ? 2 : 4159;
    assert.throws(() => createBodyQueryBatch(compactOptions(f)), RangeError);
    assert.equal(f.buffers.length, 0);
  }
});

test('compact creation cleans up every partial allocation and upload failure', () => {
  for (const options of [
    ...Array.from({ length: 7 }, (_, i) => ({ failAllocation: i + 1 })),
    ...[1, 2, 3].map(failUpload => ({ failUpload })),
  ]) {
    const f = fixture(options);
    assert.throws(() => createBodyQueryBatch(compactOptions(f)), e => e === f.failure);
    assert.ok(f.buffers.every(b => b.destroyed === 1));
  }
});

test('compact producer, finalize and indirect root enforce exact bindings and same-encoder order', async () => {
  const f = fixture(), batch = createBodyQueryBatch(compactOptions(f));
  assert.throws(() => batch.encodeFinalize(f.encoder, f.encodeOptions), /producer first/);
  batch.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65 });
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /finalize first/);
  assert.throws(() => batch.encodeFinalize({ ...f.encoder }, f.encodeOptions), /same ordered encoder/);
  for (const change of [{ identity: identity() }, { device: {} }, { pipeline: null },
    { sceneBindGroups: [] }, { dynamicOffsets: [[], [], [-1]] }]) {
    const before = f.calls.length;
    assert.throws(() => batch.encodeFinalize(f.encoder, { ...f.encodeOptions, ...change }));
    assert.equal(f.calls.length, before);
  }
  const offsets = [[256], [], [1280]];
  batch.encodeFinalize(f.encoder, { ...f.encodeOptions, dynamicOffsets: offsets });
  assert.throws(() => batch.encodeFinalize(f.encoder, f.encodeOptions), /already recorded/);
  assert.throws(() => batch.assertEncoded(f.encodeOptions, f.encoder), /completed root encode/);
  assert.throws(() => batch.encode({ ...f.encoder }, f.encodeOptions), /same ordered encoder/);
  batch.encode(f.encoder, f.encodeOptions);
  assert.deepEqual(f.groups.map(g => g.descriptor.entries.map(e => e.binding)), [[0, 2, 3, 4, 5], [3, 4, 6], [0, 1, 2, 3]]);
  for (const [index, expected] of [[0, [[4, batch.counter, 16], [5, batch.map, 260]]],
    [1, [[3, batch.admission, 16], [4, batch.counter, 16], [6, batch.indirect, 16]]]]) {
    for (const [binding, buffer, size] of expected) {
      assert.deepEqual(f.groups[index].descriptor.entries.find(e => e.binding === binding),
        { binding, resource: { buffer, offset: 0, size } });
    }
  }
  assert.ok(f.calls.some(c => c[0] === 'bind' && c[1] === 0 && c[3] === offsets[0]));
  assert.ok(f.calls.some(c => c[0] === 'bind' && c[1] === 2 && c[3] === offsets[2]));
  assert.deepEqual(f.calls.filter(c => ['dispatch', 'indirect'].includes(c[0])),
    [['dispatch', 2, 1, 1], ['dispatch', 1, 1, 1], ['indirect', batch.indirect, 0]]);
  batch.assertEncoded(f.encodeOptions, f.encoder);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /already encoded/);
  await batch.dispose(Promise.resolve());
  assert.throws(() => batch.encodeFinalize(f.encoder, f.encodeOptions), /disposed/);
});

test('CPU and default GPU owners cannot finalize or require INDIRECT usage', async () => {
  for (const makeOptions of [f => f.options, gpuOptions]) {
    const f = fixture(), batch = createBodyQueryBatch(makeOptions(f));
    assert.throws(() => batch.encodeFinalize(f.encoder, f.encodeOptions), /unavailable/);
    assert.equal(f.calls.length, 0);
    assert.equal(batch.counter, undefined);
    assert.equal(batch.map, undefined);
    assert.equal(batch.indirect, undefined);
    await batch.dispose();
  }
});

test('finalize bind-group failure is retryable before recording', async () => {
  const f = fixture(), batch = createBodyQueryBatch(compactOptions(f));
  batch.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65 });
  const create = f.device.createBindGroup;
  f.device.createBindGroup = () => { throw f.failure; };
  const before = f.calls.length;
  assert.throws(() => batch.encodeFinalize(f.encoder, f.encodeOptions), e => e === f.failure);
  assert.equal(f.calls.length, before);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /finalize first/);
  f.device.createBindGroup = create;
  batch.encodeFinalize(f.encoder, f.encodeOptions);
  batch.encode(f.encoder, f.encodeOptions);
  await batch.dispose(Promise.resolve());
});

for (const stage of ['producer', 'finalize', 'root']) {
  for (const operation of ['begin', 'setPipeline', 'setBindGroup', 'dispatch', 'end']) {
    test(`partial compact ${stage} ${operation} cannot certify downstream and retains all buffers until fence`, async () => {
      const f = fixture(), first = createBodyQueryBatch(compactOptions(f)), next = createBodyQueryBatch(compactOptions(f));
      const producerOptions = { ...f.encodeOptions, producerCount: 65 };
      if (stage !== 'producer') first.encodeProducer(f.encoder, producerOptions);
      if (stage === 'root') first.encodeFinalize(f.encoder, f.encodeOptions);
      const target = operation === 'begin' ? f.encoder : f.pass;
      const method = operation === 'begin' ? 'beginComputePass'
        : operation === 'dispatch' ? (stage === 'root' ? 'dispatchWorkgroupsIndirect' : 'dispatchWorkgroups') : operation;
      const original = target[method];
      target[method] = () => { throw f.failure; };
      const record = stage === 'producer' ? () => first.encodeProducer(f.encoder, producerOptions)
        : stage === 'finalize' ? () => first.encodeFinalize(f.encoder, f.encodeOptions) : () => first.encode(f.encoder, f.encodeOptions);
      assert.throws(record, e => e === f.failure);
      target[method] = original;
      assert.throws(record, /already recorded|already encoded/);
      if (stage !== 'root') assert.throws(() => first.encode(f.encoder, f.encodeOptions), /producer first|finalize first/);
      assert.throws(() => first.assertEncoded(f.encodeOptions, f.encoder), /completed root encode/);
      assert.throws(() => next.encodeProducer(f.encoder, { ...producerOptions, dependencies: [first] }), /completed root encode/);
      assert.throws(() => first.dispose(), /completion fence/);
      let settle;
      const disposal = first.dispose(new Promise(resolve => { settle = resolve; }));
      assert.ok(f.buffers.every(b => b.destroyed === 0));
      settle();
      await disposal;
      assert.ok(f.buffers.slice(0, 7).every(b => b.destroyed === 1));
      await next.dispose();
      assert.ok(f.buffers.every(b => b.destroyed === 1));
    });
  }
}

test('compact dependencies are admitted only after successful indirect root on the same encoder', async () => {
  const f = fixture(), first = createBodyQueryBatch(compactOptions(f)), next = createBodyQueryBatch(compactOptions(f));
  const producerOptions = { ...f.encodeOptions, producerCount: 65 };
  const dependentOptions = { ...producerOptions, dependencies: [first] };
  first.encodeProducer(f.encoder, producerOptions);
  first.encodeFinalize(f.encoder, f.encodeOptions);
  assert.throws(() => next.encodeProducer(f.encoder, dependentOptions), /completed root encode/);
  first.encode(f.encoder, f.encodeOptions);
  assert.throws(() => next.encodeProducer({ ...f.encoder }, dependentOptions), /same ordered encoder/);
  next.encodeProducer(f.encoder, dependentOptions);
  next.encodeFinalize(f.encoder, f.encodeOptions);
  next.encode(f.encoder, f.encodeOptions);
  next.assertEncoded(f.encodeOptions, f.encoder);
  const rejected = first.dispose({ then() { throw f.failure; } });
  await assert.rejects(rejected, e => e === f.failure);
  await next.dispose(Promise.resolve());
  assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('GPU owner allocates fresh readiness/admission without uploading request coordinates', async () => {
  const f = fixture(), batch = createBodyQueryBatch(gpuOptions(f));
  assert.equal(batch.gpuProduced, true);
  assert.deepEqual(batch.byteSizes, { requests: 4160, results: 520, ready: 520, admission: 16, total: 5216 });
  assert.deepEqual(f.buffers.map(b => b.descriptor.size), [4160, 520, 520, 16]);
  assert.equal(f.writes.length, 2);
  assert.ok(f.writes.every(w => w.buffer !== batch.requests && w.buffer !== batch.ready));
  assert.deepEqual([...new Uint32Array(f.writes[0].bytes.buffer)], [130, 7, 1024, 768]);
  assert.deepEqual([...new Uint32Array(f.writes[1].bytes.buffer)], Array(130).fill(0x7fc0a111));
  await batch.dispose();
  assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('GPU producer ordering, tile offsets and group bindings are explicit and single-use', async () => {
  const f = fixture(), batch = createBodyQueryBatch(gpuOptions(f));
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /producer first/);
  const offsets = [[], [], [1280]];
  batch.encodeProducer(f.encoder, { ...f.encodeOptions, dynamicOffsets: offsets, producerCount: 65 });
  assert.deepEqual(f.groups[0].descriptor.entries.map(e => e.binding), [0, 2, 3]);
  assert.ok(f.calls.some(c => c[0] === 'bind' && c[1] === 2 && c[3] === offsets[2]));
  assert.ok(f.calls.some(c => c[0] === 'dispatch' && c[1] === 2));
  assert.throws(() => batch.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65 }), /already recorded/);
  assert.throws(() => batch.encode({ ...f.encoder }, f.encodeOptions), /same ordered encoder/);
  batch.encode(f.encoder, f.encodeOptions);
  assert.deepEqual(f.groups[1].descriptor.entries.map(e => e.binding), [0, 1, 2, 3]);
  assert.deepEqual(f.calls.filter(c => c[0] === 'dispatch').map(c => c.slice(1)), [[2, 1, 1], [3, 1, 1]]);
  assert.throws(() => batch.dispose(), /completion fence/);
  await batch.dispose(Promise.resolve());
});

test('GPU admission is fail-closed before allocations, including full combined budget', () => {
  for (const change of [
    { queryBytes: new Uint8Array(32) }, { queryCount: 0 }, { queryCount: -1 }, { queryCount: NaN },
    { generationTag: 0 }, { generationTag: -1 }, { generationTag: 0x100000000 }, { generationTag: 1.5 },
    { viewport: [0, 1] }, { viewport: [1, Infinity] }, { viewport: [1] }, { viewport: new Uint32Array([1, 1]) },
    { viewport: new Array(2) }, { viewport: [, 768] }, { viewport: [1024, ,] },
    { budgetBytes: 5215 }, { usage },
  ]) {
    const f = fixture();
    assert.throws(() => createBodyQueryBatch({ ...gpuOptions(f), ...change }));
    assert.equal(f.buffers.length, 0);
  }
  const f = fixture();
  assert.throws(() => createBodyQueryBatch({ ...f.options, generationTag: 1 }), /CPU query mode/);
  assert.equal(f.buffers.length, 0);
});

test('GPU failure cleanup covers all four allocations and both uploads', () => {
  for (let failAllocation = 1; failAllocation <= 4; failAllocation++) {
    const f = fixture({ failAllocation });
    assert.throws(() => createBodyQueryBatch(gpuOptions(f)), e => e === f.failure);
    assert.ok(f.buffers.every(b => b.destroyed === 1));
  }
  for (const failUpload of [1, 2]) {
    const f = fixture({ failUpload });
    assert.throws(() => createBodyQueryBatch(gpuOptions(f)), e => e === f.failure);
    assert.ok(f.buffers.every(b => b.destroyed === 1));
  }
});

test('partial GPU producer recording needs fence and cannot admit the root', async () => {
  const f = fixture({ failDispatch: true }), batch = createBodyQueryBatch(gpuOptions(f));
  assert.throws(() => batch.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65 }), e => e === f.failure);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /producer first/);
  assert.throws(() => batch.dispose(), /completion fence/);
  const failure = Error('queue lost');
  await assert.rejects(batch.dispose(Promise.reject(failure)), e => e === failure);
  assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('invalid producer counts/offsets and foreign identity record nothing', async () => {
  const f = fixture(), batch = createBodyQueryBatch(gpuOptions(f));
  for (const change of [{ producerCount: 0 }, { producerCount: 131 }, { producerCount: 1.5 },
    { dynamicOffsets: [[], [], [-1]] }, { dynamicOffsets: [[], []] },
    { identity: identity() }, { device: {} }]) {
    assert.throws(() => batch.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65, ...change }));
    assert.equal(f.calls.length, 0);
  }
  await batch.dispose();
});

test('dependent batches require a complete current root on the same encoder', async () => {
  const f = fixture(), first = createBodyQueryBatch(gpuOptions(f)), next = createBodyQueryBatch(gpuOptions(f));
  const options = { ...f.encodeOptions, producerCount: 65, dependencies: [first] };
  assert.throws(() => next.encodeProducer(f.encoder, options), /completed root encode/);
  first.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65 });
  assert.throws(() => next.encodeProducer(f.encoder, options), /completed root encode/);
  first.encode(f.encoder, f.encodeOptions);
  assert.throws(() => next.encodeProducer({ ...f.encoder }, options), /same ordered encoder/);
  next.encodeProducer(f.encoder, options);
  next.encode(f.encoder, f.encodeOptions);
  next.assertEncoded({ device: f.device, identity: f.encodeOptions.identity }, f.encoder);
  await Promise.all([first.dispose(Promise.resolve()), next.dispose(Promise.resolve())]);
  assert.throws(() => first.assertEncoded({ device: f.device, identity: f.encodeOptions.identity }, f.encoder), /disposed/);
});

test('a partially recorded root cannot certify downstream work', async () => {
  const f = fixture(), first = createBodyQueryBatch(gpuOptions(f));
  first.encodeProducer(f.encoder, { ...f.encodeOptions, producerCount: 65 });
  const broken = { beginComputePass() { throw Error('recording failed'); } };
  // The root must use the producer encoder, so inject failure in that same object.
  f.encoder.beginComputePass = broken.beginComputePass;
  assert.throws(() => first.encode(f.encoder, f.encodeOptions), /recording failed/);
  assert.throws(() => first.assertEncoded({ device: f.device, identity: f.encodeOptions.identity }, f.encoder), /completed root encode/);
  await first.dispose(Promise.resolve());
});

test('admits exact bounds, allocates only two buffers and poisons every result', async () => {
  const f = fixture();
  f.device.limits.maxStorageBufferBindingSize = 65 * 32;
  f.device.limits.maxBufferSize = 65 * 32;
  f.device.limits.maxComputeWorkgroupsPerDimension = 2;
  const batch = createBodyQueryBatch({ ...f.options, budgetBytes: 65 * 36 });
  assert.equal(batch.count, 65);
  assert.deepEqual(batch.dispatch, { x: 2, y: 1, z: 1, queryBytes: 2080, resultBytes: 260 });
  assert.deepEqual(batch.byteSizes, { requests: 2080, results: 260, total: 2340 });
  assert.deepEqual(f.buffers.map(b => [b.descriptor.size, b.descriptor.usage]), [[2080, 136], [260, 140]]);
  assert.equal(batch.requests, f.buffers[0]);
  assert.equal(batch.results, f.buffers[1]);
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[1].buffer, batch.results);
  assert.equal(f.writes[1].offset, 0);
  assert.deepEqual([...new Uint32Array(f.writes[1].bytes.buffer)], Array(65).fill(0x7fc0a111));
  await batch.dispose();
});

test('uploads detached exact subarray bytes, including signed zero, padding and NaN payloads', async () => {
  const f = fixture();
  const words = new Uint32Array([0xdeadbeef, 0x80000000, 0, 0x7fc12345, 0xffffffff,
    0x3f800000, 0xbf800000, 0x7f800000, 0x12345678, 0xcafebabe]);
  const queryBytes = new Uint8Array(words.buffer, 4, 32);
  const expected = queryBytes.slice();
  const batch = createBodyQueryBatch({ ...f.options, queryBytes });
  queryBytes.fill(0);
  assert.deepEqual(f.writes[0].bytes, expected);
  assert.deepEqual(f.writes[0].data, expected);
  assert.notEqual(f.writes[0].data.buffer, queryBytes.buffer);
  assert.equal(f.writes[0].buffer, batch.requests);
  assert.equal(f.writes[0].offset, 0);
  await batch.dispose();
});

test('rejects malformed admission before any allocation or upload', () => {
  const changes = [
    { queryBytes: new Uint8Array() }, { queryBytes: new Uint8Array(33) },
    { queryBytes: new Float32Array(8) }, { queryBytes: null },
    ...[0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, 2339].map(budgetBytes => ({ budgetBytes })),
    ...[null, {}, { ...identity(), snapshotKey: null }, { ...identity(), snapshotKey: 'scene' },
      { ...identity(), viewKey: 7 }, { ...identity(), viewKey: () => {} },
      ...[-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(frameIndex => ({ ...identity(), frameIndex }))]
      .map(identity => ({ identity })),
    { usage: null }, { usage: { ...usage, STORAGE: 0 } }, { usage: { ...usage, COPY_SRC: NaN } },
  ];
  for (const change of changes) {
    const f = fixture();
    assert.throws(() => createBodyQueryBatch({ ...f.options, ...change }));
    assert.equal(f.buffers.length, 0);
    assert.equal(f.writes.length, 0);
  }
});

test('rejects each exceeded or missing device limit before allocation', () => {
  for (const [name, value] of [
    ['maxStorageBufferBindingSize', 2079], ['maxBufferSize', 2079],
    ['maxComputeWorkgroupsPerDimension', 1],
    ...['maxStorageBufferBindingSize', 'maxBufferSize', 'maxComputeWorkgroupsPerDimension']
      .flatMap(name => [undefined, 0, -1, Infinity, 1.5].map(value => [name, value])),
  ]) {
    const f = fixture();
    f.device.limits[name] = value;
    assert.throws(() => createBodyQueryBatch(f.options), RangeError);
    assert.equal(f.buffers.length, 0);
  }
});

test('default 32 MiB budget is enforced before allocation', () => {
  const f = fixture();
  f.options.queryBytes = new Uint8Array((Math.floor(32 * 1024 * 1024 / 36) + 1) * 32);
  assert.throws(() => createBodyQueryBatch(f.options), /budget/);
  assert.equal(f.buffers.length, 0);
});

test('single-query frame zero accepts the default global usage flags', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'GPUBufferUsage');
  Object.defineProperty(globalThis, 'GPUBufferUsage', { configurable: true, value: usage });
  try {
    const f = fixture();
    const batch = createBodyQueryBatch({ ...f.options, usage: undefined,
      identity: { ...identity(), frameIndex: 0 }, queryBytes: new Uint8Array(32), budgetBytes: 36 });
    assert.equal(batch.count, 1);
    assert.equal(batch.dispatch.x, 1);
    assert.deepEqual(batch.byteSizes, { requests: 32, results: 4, total: 36 });
    assert.equal(Object.isFrozen(batch.dispatch), true);
    assert.equal(Object.isFrozen(batch.byteSizes), true);
    await batch.dispose();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'GPUBufferUsage', previous);
    else delete globalThis.GPUBufferUsage;
  }
});

test('identity values are captured rather than borrowing mutable identity container', async () => {
  const f = fixture();
  const batch = createBodyQueryBatch(f.options);
  const original = { ...f.options.identity };
  const current = { device: f.device, identity: original };
  batch.assertCurrent(current);
  for (const change of [{ device: {} }, { identity: { ...original, snapshotKey: {} } },
    { identity: { ...original, viewKey: {} } }, { identity: { ...original, frameIndex: 18 } },
    { identity: null }]) {
    assert.throws(() => batch.assertCurrent({ ...current, ...change }));
    assert.throws(() => batch.encode(f.encoder, { ...f.encodeOptions, ...change }));
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.groups.length, 0);
  f.options.identity.frameIndex++;
  f.options.identity.snapshotKey = {};
  batch.assertCurrent(current);
  assert.throws(() => batch.assertCurrent({ device: f.device, identity: f.options.identity }));
  await batch.dispose();
});

test('encodes caller groups 0..2, owned group 3 and bounded tail dispatch exactly once', async () => {
  const f = fixture();
  const batch = createBodyQueryBatch(f.options);
  batch.encode(f.encoder, f.encodeOptions);
  assert.deepEqual(f.groups[0].descriptor, { label: 'body-query-group3', layout: f.layout, entries: [
    { binding: 0, resource: { buffer: batch.requests, offset: 0, size: 2080 } },
    { binding: 1, resource: { buffer: batch.results, offset: 0, size: 260 } },
  ] });
  assert.deepEqual(f.calls, [['begin'], ['pipeline', f.encodeOptions.pipeline],
    ...f.encodeOptions.sceneBindGroups.map((g, i) => ['bind', i, g]),
    ['bind', 3, f.groups[0]], ['dispatch', 2, 1, 1], ['end']]);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /already encoded/);
  assert.throws(() => batch.dispose(), /thenable/);
  assert.throws(() => batch.dispose({}), /thenable/);
  batch.assertCurrent(f.encodeOptions);
  await batch.dispose(Promise.resolve());
});

test('invalid encode inputs and bind-group failures leave unencoded owner disposable', async () => {
  for (const overrides of [{ pipeline: null }, { sceneBindGroups: [] },
    { sceneBindGroups: [{}, null, {}] }, { sceneBindGroups: new Array(3) }]) {
    const f = fixture();
    const batch = createBodyQueryBatch(f.options);
    assert.throws(() => batch.encode(f.encoder, { ...f.encodeOptions, ...overrides }), TypeError);
    assert.equal(f.calls.length, 0);
    await batch.dispose();
  }
  const f = fixture({ failBind: true });
  const batch = createBodyQueryBatch(f.options);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), error => error === f.failure);
  await batch.dispose();
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1]);
});

test('all partial creation/upload failures clean up allocated resources and propagate', () => {
  for (const options of [{ failAllocation: 1 }, { failAllocation: 2 }, { failUpload: 1 }, { failUpload: 2 }]) {
    const f = fixture(options);
    assert.throws(() => createBodyQueryBatch(f.options), error => error === f.failure);
    assert.ok(f.buffers.every(buffer => buffer.destroyed === 1));
  }
});

test('unencoded disposal destroys immediately, is idempotent and rejects further use', async () => {
  const f = fixture();
  const batch = createBodyQueryBatch(f.options);
  const first = batch.dispose();
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1]);
  assert.equal(batch.dispose(), first);
  assert.throws(() => batch.assertCurrent(f.encodeOptions), /disposed/);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /disposed/);
  await first;
});

for (const rejected of [false, true]) {
  test(`encoded disposal waits for ${rejected ? 'rejected' : 'resolved'} thenable and destroys exactly once`, async () => {
    const f = fixture();
    const batch = createBodyQueryBatch(f.options);
    batch.encode(f.encoder, f.encodeOptions);
    let settle;
    const fence = { then(resolve, reject) { settle = rejected ? reject : resolve; } };
    const disposed = batch.dispose(fence);
    const observed = rejected ? assert.rejects(disposed, error => error === f.failure) : disposed;
    assert.equal(batch.dispose(), disposed);
    assert.deepEqual(f.buffers.map(b => b.destroyed), [0, 0]);
    assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /disposed/);
    await Promise.resolve();
    settle(f.failure);
    await observed;
    assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1]);
    assert.equal(batch.dispose(), disposed);
  });
}

test('partial recording ends the pass and still requires a fence for disposal', async () => {
  const f = fixture({ failDispatch: true });
  const batch = createBodyQueryBatch(f.options);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), error => error === f.failure);
  assert.deepEqual(f.calls.at(-1), ['end']);
  assert.throws(() => batch.dispose(), /thenable/);
  assert.throws(() => batch.encode(f.encoder, f.encodeOptions), /already encoded/);
  await batch.dispose(Promise.resolve());
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1]);
});

test('throwing completion thenable propagates failure after destroying both buffers', async () => {
  const f = fixture();
  const batch = createBodyQueryBatch(f.options);
  batch.encode(f.encoder, f.encodeOptions);
  const disposal = batch.dispose({ then() { throw f.failure; } });
  await assert.rejects(disposal, error => error === f.failure);
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1]);
});
