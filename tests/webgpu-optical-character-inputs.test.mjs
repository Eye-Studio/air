import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebGPUOpticalCharacterInputs } from '../rhi/webgpu-optical-character-inputs.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';

globalThis.GPUBufferUsage = { STORAGE: 128, COPY_DST: 8, UNIFORM: 64 };
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function fixture(options = {}) {
  const loss = deferred(), fences = [], buffers = [], writes = [];
  let calls = 0, failAt = Infinity;
  const device = { limits: { maxStorageBufferBindingSize: 1e7, maxBufferSize: 1e7 }, lost: loss.promise,
    createBuffer(desc) {
      if (++calls === failAt) throw Error('allocation failure');
      const buffer = { ...desc, destroyed: 0, failDestroy: false,
        destroy() { if (this.failDestroy) throw Error('destroy failure'); this.destroyed++; } };
      buffers.push(buffer); return buffer;
    }, queue: {
      writeBuffer(buffer, offset, data, start = 0, length = data.length - start) {
        writes.push({ buffer, offset, bytes: new Uint8Array(data.buffer, data.byteOffset + start * data.BYTES_PER_ELEMENT,
          length * data.BYTES_PER_ELEMENT).slice() });
      },
      onSubmittedWorkDone() { const fence = deferred(); fences.push(fence); return fence.promise; }
    } };
  const owner = createWebGPUOpticalCharacterInputs({ device, ...options });
  return { owner, device, loss, fences, buffers, writes, failAt: n => { failAt = n; }, calls: () => calls };
}
function pose(generation = 1) {
  const previousGeometry = createCharacterPreviousGeometry({ vertexCount: 3, indices: new Uint32Array([0, 1, 2]) });
  previousGeometry.update({ positions: new Float32Array([0, -0, 1, 1, 0, 1, 0, 1, 1]), poseGeneration: generation - 1 });
  return { generation, previousGeneration: generation - 1, previousValid: generation > 1, previousGeometry };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
async function finish(f, operation) {
  await tick(); for (const fence of f.fences) fence.resolve(); return operation;
}

test('Off and prepare allocate nothing; staged snapshots and policy are immutable uploads', async () => {
  const f = fixture(); await f.owner.prepare(); assert.equal(f.calls(), 0);
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose() }), /disabled/);
  await f.owner.prepare({ enabled: true }); assert.equal(f.calls(), 0);
  const p = pose(), bytes = p.previousGeometry.data.slice(), encoder = {};
  const ticket = f.owner.stage({ encoder, pose: p, staticWorld: true, spheres: true });
  p.previousGeometry.data.fill(0);
  assert.deepEqual(new Uint32Array(f.writes[0].bytes.buffer), bytes);
  assert.deepEqual([...new Uint32Array(f.writes[1].bytes.buffer)], [1, 0, bytes[8], 6]);
  assert.notEqual(ticket.previousGeometryBuffer, ticket.guidePolicyBuffer);
  assert.equal(f.owner.getStatus().submissionValidation, 'not-observed');
  assert.throws(() => ticket.afterSubmit({}), /encoder/);
  ticket.discard(); assert.throws(() => ticket.discard(), /Stale/);
  await finish(f, f.owner.dispose()); assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('three immutable submitted slots, fence-only reuse and prefix-only exact topology uploads', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true });
  const jobs = [], identities = [];
  for (let gen = 1; gen <= 3; gen++) {
    const encoder = {}, ticket = f.owner.stage({ encoder, pose: pose(gen) });
    identities.push(ticket.previousGeometryBuffer); jobs.push(ticket.afterSubmit(encoder));
  }
  await tick(); assert.equal(new Set(identities).size, 3);
  assert.equal(f.owner.getStatus().inFlight, 3);
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose(4) }), /inflight/);
  f.fences[0].resolve(); await jobs[0];
  const p = pose(4), ticket = f.owner.stage({ encoder: {}, pose: p });
  assert.equal(ticket.previousGeometryBuffer, identities[0]);
  assert.equal(f.writes.at(-2).bytes.length, p.previousGeometry.uploadBytes);
  ticket.discard(); assert.throws(() => f.owner.stage({ encoder: {}, pose: pose(3) }), /Stale/);
  f.fences[1].resolve(); f.fences[2].resolve(); await Promise.all(jobs);
  await finish(f, f.owner.prepare({ enabled: false })); assert.equal(f.owner.getStatus().bytes, 0);
  await f.owner.dispose();
});

test('complete malformed header/metadata/indices/positions reject before all GPU calls', async () => {
  const mutations = [p => { p.previousValid = 1; }, p => { p.generation = 3; },
    p => { p.previousGeometry = { ...p.previousGeometry, uploadBytes: 64 }; },
    p => { p.previousGeometry = { ...p.previousGeometry, topologyId: 0 }; },
    p => { p.previousGeometry = { ...p.previousGeometry, vertexCount: 4 }; },
    p => { p.previousGeometry.data[0] = 0; }, p => { p.previousGeometry.data[1] = 2; },
    p => { p.previousGeometry.data[4] = 17; }, p => { p.previousGeometry.data[5]++; },
    p => { p.previousGeometry.data[6]--; }, p => { p.previousGeometry.data[7]++; },
    p => { p.previousGeometry.data[9] = 1; }, p => { p.previousGeometry.data[16] = 0x7f800000; },
    p => { p.previousGeometry.data[25] = 3; }, p => { p.previousGeometry.data[25] = 1; },
    p => { p.previousGeometry = { ...p.previousGeometry, data: new Uint32Array(new SharedArrayBuffer(112)) }; }];
  for (const mutate of mutations) {
    const f = fixture(); await f.owner.prepare({ enabled: true }); const p = pose(); mutate(p);
    assert.throws(() => f.owner.stage({ encoder: {}, pose: p }));
    assert.equal(f.calls(), 0); assert.equal(f.writes.length, 0); await f.owner.dispose();
  }
});

test('exact topology and budgets/limits are checked before allocations or reuse writes', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true });
  f.owner.stage({ encoder: {}, pose: pose() }).discard();
  const other = pose(); const packet = createCharacterPreviousGeometry({ vertexCount: 3, indices: new Uint32Array([2, 1, 0]) });
  packet.update({ positions: new Float32Array(9), poseGeneration: 0 }); other.previousGeometry = packet;
  assert.throws(() => f.owner.stage({ encoder: {}, pose: other }), /topology/);
  assert.equal(f.writes.length, 2); await finish(f, f.owner.prepare());
  await f.owner.prepare({ enabled: true }); f.owner.stage({ encoder: {}, pose: other }).discard(); await finish(f, f.owner.dispose());
  for (const kind of ['budget', 'storage', 'buffer']) {
    const g = fixture(kind === 'budget' ? { maxBytes: 383 } : {});
    if (kind === 'storage') g.device.limits.maxStorageBufferBindingSize = 100;
    if (kind === 'buffer') g.device.limits.maxBufferSize = 100;
    await g.owner.prepare({ enabled: true }); assert.throws(() => g.owner.stage({ encoder: {}, pose: pose() }), /budget/);
    assert.equal(g.calls(), 0); await g.owner.dispose();
  }
});

test('pending blocks stage and Off; discard allows same generation without committing CPU pose', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true });
  const ticket = f.owner.stage({ encoder: {}, pose: pose() });
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose() }), /pending/);
  await assert.rejects(f.owner.prepare(), /pending/); ticket.discard();
  f.owner.stage({ encoder: {}, pose: pose() }).discard();
  assert.equal(f.owner.getStatus().lastSubmittedGeneration, 0); await finish(f, f.owner.dispose());
});

test('Off/dispose wait for submitted work and forbid staging while changing', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true }); const encoder = {};
  const ticket = f.owner.stage({ encoder, pose: pose() }), job = ticket.afterSubmit(encoder);
  const off = f.owner.prepare(); await tick(); assert.ok(f.buffers.every(b => !b.destroyed));
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose(2) }), /unavailable/);
  f.fences[0].resolve(); await job;
  assert.ok(f.buffers.every(b => !b.destroyed), 'old ticket fence is insufficient for teardown');
  f.fences[1].resolve(); await off; assert.equal(f.owner.getStatus().bytes, 0);
  await f.owner.prepare({ enabled: true });
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose() }), /Stale/);
  const nextEncoder = {}, next = f.owner.stage({ encoder: nextEncoder, pose: pose(2) });
  const nextJob = next.afterSubmit(nextEncoder), disposal = f.owner.dispose(); await tick();
  assert.equal(f.buffers.at(-1).destroyed, 0); f.fences[2].resolve(); await nextJob;
  assert.equal(f.buffers.at(-1).destroyed, 0); f.fences[3].resolve(); await disposal;
});

test('failed fence quarantines every buffer until actual device loss', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true }); const encoder = {};
  const ticket = f.owner.stage({ encoder, pose: pose() }), job = ticket.afterSubmit(encoder);
  await tick(); f.fences[0].reject(Error('fence failed')); await assert.rejects(job, /fence/);
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose(2) }), /failed/);
  await assert.rejects(f.owner.dispose(), /fence/); assert.ok(f.buffers.every(b => !b.destroyed));
  f.loss.resolve(); await tick(); assert.ok(f.buffers.every(b => b.destroyed === 1));
  assert.equal(f.owner.getStatus().bytes, 0); await f.owner.dispose();
});

test('partial allocation cleanup attempts all, retains destroy failures and prevents retries', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true }); f.failAt(2);
  const original = f.device.createBuffer;
  f.device.createBuffer = desc => { const b = original(desc); b.failDestroy = true; return b; };
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose() }), /allocation/);
  assert.equal(f.owner.getStatus().bytes, 112); assert.equal(f.owner.getStatus().reservedBytes, 384);
  const calls = f.calls(); assert.throws(() => f.owner.stage({ encoder: {}, pose: pose() }), /failed/);
  assert.equal(f.calls(), calls); await assert.rejects(finish(f, f.owner.dispose()), /cleanup/);
  f.buffers[0].failDestroy = false; await finish(f, f.owner.dispose()); assert.equal(f.owner.getStatus().bytes, 0);
});

test('cleanup failure destroys other buffers, preserves failed resource accounting until loss', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true }); f.owner.stage({ encoder: {}, pose: pose() }).discard();
  f.buffers[0].failDestroy = true; await assert.rejects(finish(f, f.owner.prepare()), /cleanup/);
  assert.equal(f.buffers[1].destroyed, 1); assert.equal(f.owner.getStatus().bytes, 112);
  assert.equal(f.owner.getStatus().ready, false); f.loss.resolve(); await tick(); assert.equal(f.owner.getStatus().bytes, 0);
});

test('allocation aliases and partial failures never destroy an older submitted slot', async () => {
  for (const alias of [false, true]) {
    const f = fixture(); await f.owner.prepare({ enabled: true }); const encoder = {};
    const first = f.owner.stage({ encoder, pose: pose() }), job = first.afterSubmit(encoder);
    await tick();
    if (alias) f.device.createBuffer = () => first.previousGeometryBuffer;
    else f.failAt(4);
    assert.throws(() => f.owner.stage({ encoder: {}, pose: pose(2) }), /alias|allocation/);
    assert.equal(first.previousGeometryBuffer.destroyed, 0); assert.equal(first.guidePolicyBuffer.destroyed, 0);
    const disposal = f.owner.dispose(); await tick(); assert.equal(first.previousGeometryBuffer.destroyed, 0);
    f.fences[0].resolve(); await job;
    assert.equal(first.previousGeometryBuffer.destroyed, 0);
    f.fences[1].resolve(); await disposal;
    assert.equal(first.previousGeometryBuffer.destroyed, 1);
  }
});

test('malformed fence return fails closed, and strict policies reject before allocations', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true });
  for (const invalid of [{ staticWorld: 1 }, { spheres: null }, { encoder: null }]) {
    assert.throws(() => f.owner.stage({ encoder: {}, pose: pose(), ...invalid }));
    assert.equal(f.calls(), 0);
  }
  f.device.queue.onSubmittedWorkDone = () => ({ then: true });
  const encoder = {}, ticket = f.owner.stage({ encoder, pose: pose() });
  await assert.rejects(ticket.afterSubmit(encoder), /fence promise/);
  await assert.rejects(f.owner.dispose(), /fence promise/); assert.ok(f.buffers.every(b => !b.destroyed));
  f.loss.resolve(); await tick(); assert.equal(f.owner.getStatus().bytes, 0);
});

test('actual device loss releases disposal even if a submitted fence never settles', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true }); const encoder = {};
  const ticket = f.owner.stage({ encoder, pose: pose() }); ticket.afterSubmit(encoder);
  const disposal = f.owner.dispose(); await tick(); assert.ok(f.buffers.every(b => !b.destroyed));
  f.loss.resolve(); await disposal; assert.equal(f.owner.getStatus().bytes, 0);
  assert.equal(f.owner.getStatus().inFlight, 0); assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('discard-only queued writes require a fresh teardown fence for Off and dispose', async () => {
  for (const operation of ['off', 'dispose']) {
    const f = fixture(); await f.owner.prepare({ enabled: true });
    f.owner.stage({ encoder: {}, pose: pose() }).discard();
    assert.equal(f.fences.length, 0);
    const done = operation === 'off' ? f.owner.prepare() : f.owner.dispose();
    assert.equal(f.fences.length, 1, 'teardown captures the fence immediately');
    assert.equal(f.owner.getStatus().ready, false);
    await tick(); assert.ok(f.buffers.every(b => b.destroyed === 0));
    f.fences[0].resolve(); await done; assert.ok(f.buffers.every(b => b.destroyed === 1));
    assert.equal(f.owner.getStatus().bytes, 0);
  }
});

test('fresh teardown fence rejection quarantines discard-only resources until actual loss', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true });
  f.owner.stage({ encoder: {}, pose: pose() }).discard();
  const off = f.owner.prepare(); f.fences[0].reject(Error('fresh teardown fence failed'));
  await assert.rejects(off, /fresh teardown/);
  assert.ok(f.buffers.every(b => !b.destroyed)); assert.equal(f.owner.getStatus().bytes, 128);
  await assert.rejects(f.owner.dispose(), /fresh teardown/);
  assert.equal(f.fences.length, 1, 'no fence retry releases quarantine');
  f.loss.resolve(); await tick(); await f.owner.dispose(); assert.equal(f.owner.getStatus().bytes, 0);
});

test('partial queue.writeBuffer failure retains resources until a fresh disposal fence', async () => {
  const f = fixture(); await f.owner.prepare({ enabled: true });
  const write = f.device.queue.writeBuffer;
  f.device.queue.writeBuffer = (...args) => {
    if (f.writes.length === 1) throw Error('policy write failed');
    write(...args);
  };
  assert.throws(() => f.owner.stage({ encoder: {}, pose: pose() }), /policy write/);
  assert.equal(f.writes.length, 1); assert.equal(f.owner.getStatus().pending, false);
  const disposal = f.owner.dispose(); await tick(); assert.ok(f.buffers.every(b => !b.destroyed));
  assert.equal(f.fences.length, 1); f.fences[0].resolve(); await disposal;
  assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('constructor requires a callable queue fence method', () => {
  for (const method of [undefined, null, true, {}]) {
    assert.throws(() => createWebGPUOpticalCharacterInputs({ device: { queue: { onSubmittedWorkDone: method } } }), /options/);
  }
});
