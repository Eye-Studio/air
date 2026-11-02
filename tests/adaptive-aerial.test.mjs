import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdaptiveAerial as create } from '../rhi/adaptive-aerial.mjs';

function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function fixture(enabled = false) {
  const jobs = [], calls = [], keys = []; let prepares = 0, closed = false, publishFailure = null;
  const owner = create({ enabled, prepare(key) { keys.push(key); prepares++; const job = deferred(); jobs.push(job); return job.promise; },
    publish(value) { calls.push(value); if (publishFailure) throw publishFailure.reason; return true; }, isClosed: () => closed });
  return { owner, jobs, calls, keys, get prepares() { return prepares; }, externalClose() { closed = true; },
    failPublication(reason) { publishFailure = { reason }; }, repairPublication() { publishFailure = null; } };
}
test('default off/ineligible observations do no preparation; one eligible job coalesces without a frame wait', async () => {
  const f = fixture(), a = f.owner;
  assert.equal(a.observeEligibleView(true), null); assert.equal(f.prepares, 0);
  a.setRequested(true); assert.equal(a.observeEligibleView(false), null); assert.equal(a.needsRealFrame(), false);
  const job = a.observeEligibleView(true); assert.equal(a.observeEligibleView(true), job);
  assert.equal(a.getStatus().state, 'preparing'); assert.equal(a.beginFrame(true), false);
  await Promise.resolve(); assert.equal(f.prepares, 1);
  f.jobs[0].resolve(); await job;
  assert.equal(a.getStatus().state, 'prepared'); assert.equal(a.needsRealFrame(), true);
  assert.equal(a.beginFrame(false), false); assert.deepEqual(f.calls, []);
  assert.equal(a.beginFrame(true), true); assert.deepEqual(f.calls, [true]);
  assert.equal(a.getStatus().active, true); assert.equal(a.needsRealFrame(), false);
  assert.equal(a.beginFrame(true), false); assert.equal(a.observeEligibleView(true), null); assert.equal(f.prepares, 1);
  await a.close();
});

test('source keys are bounded strict strings, default is preserved and status shape stays unchanged', async () => {
  const f = fixture(true), a = f.owner;
  for (const key of [null, false, 0, {}, [], '', '   ', 'x'.repeat(257)]) {
    assert.throws(() => a.observeEligibleView(true, key), TypeError);
  }
  assert.deepEqual(Object.keys(a.getStatus()), ['requested', 'state', 'prepared', 'active', 'error']);
  const first = a.observeEligibleView(true); await Promise.resolve();
  assert.deepEqual(f.keys, ['default']); f.jobs[0].resolve(); await first;
  const second = a.observeEligibleView(true, 'x'.repeat(256)); await Promise.resolve();
  assert.equal(f.keys[1].length, 256); f.jobs[1].resolve(); await second; await a.close();
});

test('changed sources drain stale success/failure and require the next eligible observation for admission', async () => {
  for (const reject of [false, true]) {
    const f = fixture(true), a = f.owner, old = a.observeEligibleView(true, 'A');
    await Promise.resolve();
    assert.equal(a.observeEligibleView(true, 'B'), old);
    if (reject) { f.jobs[0].reject(Error('stale A')); await assert.rejects(old, /stale A/); }
    else { f.jobs[0].resolve(); await old; }
    assert.equal(a.getStatus().prepared, false); assert.equal(a.getStatus().error, null);
    assert.equal(a.needsRealFrame(), false); assert.equal(a.beginFrame(true), false);
    assert.deepEqual(f.keys, ['A']);
    assert.equal(a.observeEligibleView(false, 'B'), null);
    const next = a.observeEligibleView(true, 'B'); await Promise.resolve();
    assert.deepEqual(f.keys, ['A', 'B']); f.jobs[1].resolve(); await next;
    assert.equal(a.needsRealFrame(), true); assert.equal(a.beginFrame(false), false);
    assert.deepEqual(f.calls, []); assert.equal(a.beginFrame(true), true); await a.close();
  }
});

test('source change before admission and A-B-A churn cannot revive an invalidated attempt', async () => {
  const f = fixture(true), a = f.owner, scheduled = a.observeEligibleView(true, 'A');
  a.observeEligibleView(true, 'B'); await scheduled; assert.deepEqual(f.keys, []);
  const pending = a.observeEligibleView(true, 'A'); await Promise.resolve();
  a.observeEligibleView(true, 'B'); a.observeEligibleView(true, 'A');
  f.jobs[0].resolve(); await pending;
  assert.equal(a.getStatus().prepared, false); assert.equal(a.needsRealFrame(), false);
  const next = a.observeEligibleView(true, 'A'); await Promise.resolve();
  f.jobs[1].resolve(); await next; assert.deepEqual(f.keys, ['A', 'A']); await a.close();
});

test('one prepared key can be reused until replaced; active source changes only on real-frame publication', async () => {
  const f = fixture(true), a = f.owner;
  const first = a.observeEligibleView(true, 'A'); await Promise.resolve(); f.jobs[0].resolve(); await first;
  assert.equal(a.beginFrame(true), true);
  const second = a.observeEligibleView(true, 'B'); await Promise.resolve();
  assert.equal(a.getStatus().active, true); assert.equal(a.needsRealFrame(), false);
  assert.equal(a.beginFrame(true), false);
  a.observeEligibleView(true, 'A');
  assert.equal(a.getStatus().prepared, true); assert.equal(a.needsRealFrame(), false);
  f.jobs[1].resolve(); await second;
  assert.equal(a.getStatus().prepared, true);
  const third = a.observeEligibleView(true, 'B'); await Promise.resolve(); f.jobs[2].resolve(); await third;
  assert.equal(a.needsRealFrame(), true); assert.equal(a.beginFrame(false), false);
  f.failPublication(Error('swap failed')); assert.equal(a.beginFrame(true), false);
  assert.equal(a.getStatus().active, true); assert.equal(a.getStatus().prepared, true);
  f.repairPublication(); await a.retry(); assert.equal(f.prepares, 3);
  assert.equal(a.beginFrame(true), true); assert.equal(a.needsRealFrame(), false);
  const fourth = a.observeEligibleView(true, 'A'); await Promise.resolve();
  assert.deepEqual(f.keys, ['A', 'B', 'B', 'A']);
  assert.equal(a.needsRealFrame(), false); f.jobs[3].resolve(); await fourth;
  assert.equal(a.needsRealFrame(), true); assert.equal(a.beginFrame(true), true); await a.close();
});

test('same-source failures require retry while a new source clears old failure', async () => {
  const f = fixture(true), a = f.owner, first = a.observeEligibleView(true, 'A'); await Promise.resolve();
  f.jobs[0].reject(Error('A failed')); await assert.rejects(first, /A failed/);
  assert.equal(a.observeEligibleView(true, 'A'), null); assert.equal(f.prepares, 1);
  const retry = a.retry(); await Promise.resolve(); assert.deepEqual(f.keys, ['A', 'A']);
  f.jobs[1].reject(0); await assert.rejects(retry, value => value === 0);
  const next = a.observeEligibleView(true, 'B'); assert.equal(a.getStatus().error, null);
  await Promise.resolve(); f.jobs[2].resolve(); await next; assert.equal(a.beginFrame(true), true);
  a.setRequested(false); f.failPublication(Error('off failed')); a.beginFrame(true);
  assert.equal(a.getStatus().state, 'error');
  a.observeEligibleView(false, 'C'); assert.equal(a.getStatus().error, null);
  f.repairPublication(); assert.equal(a.beginFrame(true), true); await a.close();
});

test('source changes retain stop/drain and disposal ownership without late publication or failure', async () => {
  for (const reject of [false, true]) {
    const f = fixture(true), a = f.owner, old = a.observeEligibleView(true, 'A'); await Promise.resolve();
    a.observeEligibleView(true, 'B'); a.setRequested(false);
    if (reject) { f.jobs[0].reject(0); await assert.rejects(old, value => value === 0); }
    else { f.jobs[0].resolve(); await old; }
    assert.equal(a.observeEligibleView(true, 'B'), null); assert.equal(a.getStatus().error, null);
    a.setRequested(true); const next = a.observeEligibleView(true, 'B'); await Promise.resolve();
    a.setRequested(false); f.jobs[1].resolve(); await next;
    assert.equal(a.getStatus().prepared, true); assert.equal(a.needsRealFrame(), false);
    a.setRequested(true); assert.equal(a.beginFrame(false), false); assert.equal(a.beginFrame(true), true);
    const last = a.observeEligibleView(true, 'C'); await Promise.resolve();
    let drained = false; const closing = a.close().then(() => { drained = true; });
    await Promise.resolve(); assert.equal(drained, false);
    if (reject) { f.jobs[2].reject(Error('late C')); await assert.rejects(last, /late C/); }
    else { f.jobs[2].resolve(); await last; }
    await closing; assert.equal(a.getStatus().state, 'closed'); assert.equal(a.getStatus().error, null);
    assert.equal(a.beginFrame(true), false); assert.deepEqual(f.calls, [true]);
  }
});
test('off during preparation caches completed pipelines but never auto-publishes; explicit off needs one real frame', async () => {
  const f = fixture(true), a = f.owner, job = a.observeEligibleView(true); await Promise.resolve();
  a.setRequested(false); f.jobs[0].resolve(); await job;
  assert.equal(a.getStatus().prepared, true); assert.equal(a.getStatus().requested, false);
  assert.equal(a.needsRealFrame(), false); assert.equal(a.beginFrame(true), false); assert.deepEqual(f.calls, []);
  a.setRequested(true); assert.equal(f.prepares, 1); assert.equal(a.needsRealFrame(), true);
  a.beginFrame(true); a.setRequested(false); assert.equal(a.needsRealFrame(), true);
  assert.equal(a.beginFrame(false), false); assert.equal(a.getStatus().active, true);
  assert.equal(a.beginFrame(true), true); assert.deepEqual(f.calls, [true, false]);
  assert.equal(a.getStatus().active, false); assert.equal(a.needsRealFrame(), false); await a.close();
});
test('request or eligibility revoked before the admission microtask never starts or marks prepared', async () => {
  for (const revoke of [owner => owner.setRequested(false), owner => owner.observeEligibleView(false)]) {
    const f = fixture(true), job = f.owner.observeEligibleView(true);
    revoke(f.owner); await job;
    assert.equal(f.prepares, 0); assert.equal(f.owner.getStatus().prepared, false);
    assert.equal(f.owner.getStatus().active, false); assert.equal(f.owner.needsRealFrame(), false);
    f.owner.setRequested(true);
    const next = f.owner.observeEligibleView(true); await Promise.resolve();
    assert.equal(f.prepares, 1); f.jobs[0].resolve(); await next;
    assert.equal(f.owner.getStatus().prepared, true); await f.owner.close();
  }
});
test('prepare failures including falsey values latch, never auto-retry, and explicit retry obeys eligibility/request', async () => {
  for (const reason of [0, false, null, undefined, '']) {
    const f = fixture(true), a = f.owner, first = a.observeEligibleView(true); await Promise.resolve();
    f.jobs[0].reject(reason); await assert.rejects(first, value => value === reason);
    assert.equal(a.getStatus().state, 'error'); assert.equal(a.getStatus().error, String(reason));
    assert.equal(a.observeEligibleView(true), null); assert.equal(a.needsRealFrame(), false);
    assert.equal(a.beginFrame(true), false); assert.equal(f.prepares, 1);
    a.observeEligibleView(false); await a.retry(); assert.equal(f.prepares, 1);
    const second = a.observeEligibleView(true); await Promise.resolve(); assert.equal(f.prepares, 2);
    f.jobs[1].reject(reason); await assert.rejects(second, value => value === reason);
    a.setRequested(false); await a.retry(); assert.equal(f.prepares, 2);
    a.setRequested(true); const third = a.observeEligibleView(true); await Promise.resolve(); f.jobs[2].resolve(); await third;
    assert.equal(a.getStatus().prepared, true); assert.deepEqual(f.calls, []); await a.close();
  }
});
test('publication failures preserve canonical/prior active state and require explicit retry without recompilation', async () => {
  const f = fixture(true), a = f.owner, job = a.observeEligibleView(true); await Promise.resolve(); f.jobs[0].resolve(); await job;
  f.failPublication(0); assert.equal(a.beginFrame(true), false);
  assert.equal(a.getStatus().active, false); assert.equal(a.getStatus().prepared, true); assert.equal(a.getStatus().error, '0');
  assert.equal(a.needsRealFrame(), false); assert.equal(a.beginFrame(true), false); assert.deepEqual(f.calls, [true]);
  f.repairPublication(); await a.retry(); assert.equal(f.prepares, 1);
  assert.equal(a.beginFrame(true), true); assert.equal(a.getStatus().active, true);
  a.setRequested(false); f.failPublication(Error('off publication failed')); assert.equal(a.beginFrame(true), false);
  assert.equal(a.getStatus().active, true); assert.equal(a.getStatus().state, 'error');
  assert.equal(a.observeEligibleView(false), null); assert.equal(a.getStatus().active, true);
  f.repairPublication(); await a.retry(); assert.equal(a.needsRealFrame(), true);
  assert.equal(a.beginFrame(true), true); assert.equal(a.getStatus().active, false); await a.close();
});
test('retry restarts eligible requested preparation, including synchronous falsey prepare failure', async () => {
  let attempts = 0;
  const a = create({ enabled: true, prepare() { if (++attempts === 1) throw 0; }, publish() {} });
  await assert.rejects(a.observeEligibleView(true), value => value === 0);
  await a.retry(); assert.equal(attempts, 2); assert.equal(a.needsRealFrame(), true);
  assert.equal(a.beginFrame(true), true); await a.close();
});
test('close before compiler callback prevents start; close after start drains and forbids late publication', async () => {
  const f = fixture(true), a = f.owner, scheduled = a.observeEligibleView(true), closing = a.close();
  assert.equal(a.close(), closing); await closing; await scheduled;
  assert.equal(f.prepares, 0); assert.equal(a.getStatus().prepared, false); assert.equal(a.beginFrame(true), false);
  assert.equal(a.observeEligibleView(true), null); await assert.rejects(a.retry(), /closed/);
  const g = fixture(true), job = g.owner.observeEligibleView(true); await Promise.resolve();
  let drained = false; const close = g.owner.close().then(() => { drained = true; });
  await Promise.resolve(); assert.equal(drained, false);
  g.jobs[0].resolve(); await close; await job;
  assert.equal(g.owner.getStatus().state, 'closed'); assert.equal(g.owner.getStatus().prepared, false);
  assert.deepEqual(g.calls, []); assert.equal(g.owner.needsRealFrame(), false);
});
test('close during explicit retry drains its new job and ignores late failures', async () => {
  const f = fixture(true), first = f.owner.observeEligibleView(true); await Promise.resolve();
  f.jobs[0].reject(Error('first')); await assert.rejects(first);
  const retry = f.owner.retry(); await Promise.resolve(); const close = f.owner.close();
  f.jobs[1].reject(0); await assert.rejects(retry, value => value === 0); await close;
  assert.equal(f.owner.getStatus().state, 'closed'); assert.equal(f.owner.getStatus().error, null);
  assert.deepEqual(f.calls, []);
});
test('external closure, strict inputs, frozen API/status and synchronous publication contract', async () => {
  for (const patch of [{ enabled: 1 }, { prepare: null }, { publish: null }, { isClosed: false }]) {
    assert.throws(() => create({ prepare() {}, publish() {}, ...patch }), TypeError);
  }
  const f = fixture(); assert.ok(Object.isFrozen(f.owner)); assert.ok(Object.isFrozen(f.owner.getStatus()));
  for (const value of [0, 1, undefined, 'true']) {
    assert.throws(() => f.owner.observeEligibleView(value), TypeError);
    assert.throws(() => f.owner.setRequested(value), TypeError);
    assert.throws(() => f.owner.beginFrame(value), TypeError);
  }
  await assert.rejects(f.owner.retry(), /requires failure/); f.externalClose();
  assert.equal(f.owner.beginFrame(true), false); assert.equal(f.owner.getStatus().state, 'closed');
  assert.throws(() => f.owner.setRequested(true), /closed/); await f.owner.close();
  const asyncPublish = create({ enabled: true, prepare() {}, publish: () => Promise.resolve(true) });
  await asyncPublish.observeEligibleView(true); assert.equal(asyncPublish.beginFrame(true), false);
  assert.equal(asyncPublish.getStatus().active, false); assert.match(asyncPublish.getStatus().error, /synchronous/);
  await asyncPublish.close();
});
