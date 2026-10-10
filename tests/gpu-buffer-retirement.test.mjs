import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGpuBufferRetirementOwner } from '../rhi/gpu-buffer-retirement.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(options) {
  const loss = deferred(), fences = [], prefixes = [];
  let submitted = 0;
  const device = { lost: loss.promise, queue: {
    onSubmittedWorkDone() {
      prefixes.push(submitted);
      const fence = deferred(); fences.push(fence); return fence.promise;
    },
  } };
  const owner = createGpuBufferRetirementOwner(device, options);
  const buffer = () => ({ destroys: 0, destroy() { this.destroys++; } });
  return { owner, device, loss, fences, prefixes, buffer, submit() { submitted++; } };
}

test('validates explicit capabilities, buffers and bounded capacity', () => {
  for (const device of [null, {}, { queue: { onSubmittedWorkDone() {} } }]) {
    assert.throws(() => createGpuBufferRetirementOwner(device), TypeError);
  }
  const f = fixture();
  for (const limit of [0, -1, 1.5, Infinity, '16']) {
    assert.throws(() => createGpuBufferRetirementOwner(f.device, { maxPendingBatches: limit }), RangeError);
  }
  for (const buffer of [null, {}, 1, { destroy: true }]) assert.throws(() => f.owner.register(buffer), TypeError);
});

test('captures submitted prefix immediately and destroys only after its fence', async () => {
  const f = fixture(), b = f.owner.register(f.buffer());
  f.submit();
  const done = f.owner.retire([b]);
  f.submit();
  assert.deepEqual(f.prefixes, [1]);
  assert.equal(b.destroys, 0);
  assert.equal(f.owner.isLive(b), false);
  assert.equal(f.owner.ownedBufferCount, 1);
  f.fences[0].resolve(); await done;
  assert.equal(b.destroys, 1);
  assert.equal(f.owner.ownedBufferCount, 0);
  assert.equal(f.owner.pendingBatchCount, 0);
  assert.throws(() => f.owner.register(b), /already registered/);
});

test('invalid batches are atomic; duplicates and foreign or retired buffers rejected', async () => {
  const f = fixture(), b = f.owner.register(f.buffer()), foreign = f.buffer();
  assert.throws(() => f.owner.register(b), /already registered/);
  for (const batch of [[b, b], [b, foreign], [], null]) assert.throws(() => f.owner.retire(batch));
  assert.equal(f.owner.isLive(b), true);
  assert.equal(f.fences.length, 0);
  const done = f.owner.retire([b]);
  assert.throws(() => f.owner.retire([b]), /LIVE/);
  f.fences[0].resolve(); await done;
  assert.throws(() => f.owner.retire([b]), /LIVE/);
});

test('batch bound preflights before replacement and frees capacity after completion', async () => {
  const f = fixture({ maxPendingBatches: 1 });
  const a = f.owner.register(f.buffer()), b = f.owner.register(f.buffer());
  f.owner.assertCanRetire();
  const first = f.owner.retire([a, b]);
  assert.equal(f.owner.pendingBatchCount, 1);
  assert.throws(() => f.owner.assertCanRetire(), /backpressure/);
  assert.throws(() => f.owner.retire([f.buffer()]), /backpressure/);
  f.fences[0].resolve(); await first;
  f.owner.assertCanRetire();
  assert.equal(a.destroys + b.destroys, 2);
});

test('failed retirement retains ownership, blocks use, and disposal retries safely', async () => {
  const f = fixture(), b = f.owner.register(f.buffer());
  const failed = f.owner.retire([b]);
  f.fences[0].reject(new Error('unknown fence failure'));
  await assert.rejects(failed, /unknown fence/);
  assert.equal(b.destroys, 0);
  assert.equal(f.owner.ownedBufferCount, 1);
  assert.throws(() => f.owner.register(f.buffer()), /unknown fence/);
  assert.throws(() => f.owner.assertCanRetire(), /unknown fence/);
  assert.throws(() => f.owner.retire([b]), /unknown fence/);
  const disposal = f.owner.dispose();
  assert.equal(f.owner.dispose(), disposal);
  f.fences[1].reject(new Error('still unknown'));
  await assert.rejects(disposal, /still unknown/);
  assert.equal(b.destroys, 0);
  const retry = f.owner.dispose();
  assert.notEqual(retry, disposal);
  f.fences[2].resolve(); await retry;
  assert.equal(b.destroys, 1);
  assert.equal(f.owner.failure, null);
  assert.equal(f.owner.ownedBufferCount, 0);
  assert.equal(f.owner.dispose(), retry);
  assert.throws(() => f.owner.register(f.buffer()), /closed/);
});

test('ignored retire and dispose rejections have internal rejection handlers', async () => {
  const f = fixture(), b = f.owner.register(f.buffer());
  f.owner.retire([b]); f.fences[0].reject(new Error('ignored'));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(f.owner.failure.message, /ignored/);
  f.owner.dispose(); f.fences[1].reject(new Error('ignored disposal'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.destroys, 0);
  f.loss.resolve(); await f.owner.dispose();
});

test('actual loss wakes hanging fences and releases live and retired buffers once', async () => {
  const f = fixture(), a = f.owner.register(f.buffer()), b = f.owner.register(f.buffer());
  const retirement = f.owner.retire([a]), disposal = f.owner.dispose();
  f.loss.resolve({ reason: 'destroyed' });
  await Promise.all([retirement, disposal]);
  assert.equal(a.destroys, 1); assert.equal(b.destroys, 1);
  assert.equal(f.owner.ownedBufferCount, 0);
  assert.equal(f.owner.liveBufferCount, 0);
  assert.equal(f.owner.pendingBatchCount, 0);
  f.fences.forEach(fence => fence.reject(new Error('late error')));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.owner.failure, null);
});

test('later disposal prefix settles older hanging batches without double destruction', async () => {
  const f = fixture(), a = f.owner.register(f.buffer()), b = f.owner.register(f.buffer());
  const first = f.owner.retire([a]);
  const disposal = f.owner.dispose();
  assert.throws(() => f.owner.retire([b]), /closed/);
  assert.equal(a.destroys + b.destroys, 0);
  f.fences[1].resolve(); await Promise.all([disposal, first]);
  f.fences[0].resolve();
  assert.equal(a.destroys, 1); assert.equal(b.destroys, 1);
  assert.equal(f.owner.pendingBatchCount, 0);
});

test('synchronous and malformed fences never authorize destruction', async () => {
  const f = fixture(), b = f.owner.register(f.buffer());
  f.device.queue.onSubmittedWorkDone = () => { throw new Error('query failed'); };
  await assert.rejects(f.owner.retire([b]), /query failed/);
  f.device.queue.onSubmittedWorkDone = () => undefined;
  await assert.rejects(f.owner.dispose(), /must be a Promise/);
  assert.equal(b.destroys, 0);
  f.device.queue.onSubmittedWorkDone = () => Promise.resolve();
  await f.owner.dispose(); assert.equal(b.destroys, 1);
});

test('failed disposal with pending batches can recover on a later confirmed prefix', async () => {
  const f = fixture({ maxPendingBatches: 2 });
  const a = f.owner.register(f.buffer()), b = f.owner.register(f.buffer());
  const first = f.owner.retire([a]), second = f.owner.retire([b]);
  assert.equal(f.owner.pendingBatchCount, 2);
  const failed = f.owner.dispose();
  f.fences[2].reject(new Error('disposal prefix failed'));
  await assert.rejects(failed, /prefix failed/);
  assert.equal(a.destroys + b.destroys, 0);
  assert.equal(f.owner.pendingBatchCount, 2);
  const retry = f.owner.dispose();
  f.fences[3].resolve();
  await Promise.all([first, second, retry]);
  assert.equal(a.destroys + b.destroys, 2);
  assert.equal(f.owner.ownedBufferCount, 0);
  assert.equal(f.owner.pendingBatchCount, 0);
});

test('destroy exceptions retain remaining ownership for confirmed-fence retry', async () => {
  const f = fixture(), b = f.buffer();
  let fail = true;
  b.destroy = function () { if (fail) throw new Error('destroy failed'); this.destroys++; };
  f.owner.register(b);
  const first = f.owner.dispose(); f.fences[0].resolve();
  await assert.rejects(first, /destroy failed/);
  assert.equal(f.owner.ownedBufferCount, 1);
  fail = false;
  const retry = f.owner.dispose(); f.fences[1].resolve(); await retry;
  assert.equal(b.destroys, 1);
  assert.equal(f.owner.ownedBufferCount, 0);
});

test('rejected loss observer is not actual loss', async () => {
  const f = fixture(), b = f.owner.register(f.buffer());
  f.loss.reject(new Error('observer failed'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.destroys, 0);
  assert.throws(() => f.owner.register(f.buffer()), /observer failed/);
  const done = f.owner.dispose(); f.fences[0].resolve(); await done;
  assert.equal(b.destroys, 1);
});

test('strong collections are cleared; history uses only weak tracking', () => {
  const source = readFileSync(new URL('../rhi/gpu-buffer-retirement.mjs', import.meta.url), 'utf8')
    .split('/** Legacy liquid helper')[0];
  assert.match(source, /registered = new WeakSet\(\), destroyed = new WeakSet\(\)/);
  assert.match(source, /owned\.delete\(buffer\)/);
  assert.match(source, /live\.delete\(buffer\)/);
  assert.match(source, /captured\.clear\(\)/);
  assert.match(source, /batch\.buffers\.clear\(\)/);
  assert.match(source, /batches\.delete\(batch\)/);
  assert.doesNotMatch(source, /mapAsync|queue\.submit|GPUBufferUsage/);
});
