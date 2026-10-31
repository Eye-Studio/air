import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefPreparationLease as create } from '../rhi/relief-preparation-lease.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function trackedSignal() {
  const controller = new AbortController(), listeners = new Set();
  let registrations = 0;
  const signal = {
    get aborted() { return controller.signal.aborted; },
    get reason() { return controller.signal.reason; },
    addEventListener(type, listener, options) {
      registrations++; listeners.add(listener); controller.signal.addEventListener(type, listener, options);
    },
    removeEventListener(type, listener) {
      listeners.delete(listener); controller.signal.removeEventListener(type, listener);
    },
  };
  return { signal, abort: reason => controller.abort(reason), listeners, get registrations() { return registrations; } };
}
async function rejectsWith(promise, expected) {
  await promise.then(() => assert.fail('Expected rejection'), actual => assert.equal(actual, expected));
}

test('validates callback/signal; pre-aborted construction throws exact reason before registering or releasing', () => {
  for (const signal of [null, 0, {}, { aborted: 0 }, { aborted: false, addEventListener() {} }]) {
    assert.throws(() => create(signal, () => {}), TypeError);
  }
  assert.throws(() => create(undefined, null), TypeError);
  for (const reason of [0, null, false, '', Error('aborted')]) {
    const s = trackedSignal(); s.abort(reason); let released = 0, threw = false;
    try { create(s.signal, () => released++); }
    catch (error) { threw = true; assert.equal(error, reason); }
    assert.equal(threw, true); assert.equal(s.registrations, 0); assert.equal(released, 0);
  }
});

test('completed waits retain demand until disposal; one lifetime listener, no per-wait signal registrations', async () => {
  const s = trackedSignal(); let releases = 0;
  const lease = create(s.signal, () => releases++);
  assert.ok(Object.isFrozen(lease)); lease.check();
  for (let i = 0; i < 100; i++) assert.equal(await lease.wait(Promise.resolve(i)), i);
  assert.equal(releases, 0); assert.equal(s.registrations, 1); assert.equal(s.listeners.size, 1);
  lease.dispose(); lease.dispose(); s.abort('later');
  assert.equal(releases, 1); assert.equal(s.listeners.size, 0);
  assert.throws(() => lease.check(), /lease closed/);
});

test('abort promptly rejects every pending wait with falsey reason and releases exactly once', async () => {
  const s = trackedSignal(); let releases = 0;
  const lease = create(s.signal, () => releases++), a = deferred(), b = deferred();
  const checks = [rejectsWith(lease.wait(a.promise), 0), rejectsWith(lease.wait(b.promise), 0)];
  s.abort(0); await Promise.all(checks);
  let caught = false;
  try { lease.check(); } catch (reason) { caught = true; assert.equal(reason, 0); }
  assert.ok(caught); assert.equal(releases, 1); assert.equal(s.listeners.size, 0);
  a.resolve(10); b.reject(Error('late compiler failure')); await Promise.resolve();
  lease.dispose(); assert.equal(releases, 1);
});

test('dispose rejects unfinished work promptly; late success cannot revive the lease', async () => {
  const job = deferred(); let releases = 0;
  const lease = create(undefined, () => releases++), waiting = lease.wait(job.promise);
  const check = assert.rejects(waiting, /lease closed/);
  lease.dispose(); await check; job.resolve(42); await Promise.resolve();
  assert.equal(releases, 1); assert.throws(() => lease.check(), /lease closed/);
});

test('two leases on one shared job cancel independently without cancelling compiler work', async () => {
  const job = deferred(), a = trackedSignal(), b = trackedSignal(), released = [];
  const first = create(a.signal, () => released.push('a')), second = create(b.signal, () => released.push('b'));
  const cancelled = rejectsWith(first.wait(job.promise), 'stale');
  const completed = second.wait(job.promise);
  a.abort('stale'); await cancelled; assert.deepEqual(released, ['a']);
  job.resolve(73); assert.equal(await completed, 73); second.check();
  second.dispose(); assert.deepEqual(released, ['a', 'b']);
});

test('ordinary rejection including falsey reason does not end the lease', async () => {
  const s = trackedSignal(); let releases = 0;
  const lease = create(s.signal, () => releases++);
  await rejectsWith(lease.wait(Promise.reject(null)), null);
  lease.check(); assert.equal(releases, 0); assert.equal(s.listeners.size, 1);
  assert.equal(await lease.wait(Promise.resolve('retry')), 'retry');
  lease.dispose(); assert.equal(releases, 1); assert.equal(s.listeners.size, 0);
});

test('already-closed waits still observe late underlying rejection', async () => {
  const lease = create(undefined, () => {}), job = deferred(); lease.dispose();
  await assert.rejects(lease.wait(job.promise), /lease closed/);
  await assert.rejects(lease.wait(Promise.reject(Error('already failed'))), /lease closed/);
  job.reject(Error('late failed')); await Promise.resolve();
});

test('release callback reentry/throw cannot duplicate release or retain listeners/waiters', async () => {
  const s = trackedSignal(), job = deferred(), failure = Error('release failed');
  let lease, releases = 0;
  lease = create(s.signal, () => { releases++; lease.dispose(); throw failure; });
  const pending = assert.rejects(lease.wait(job.promise), /lease closed/);
  assert.throws(() => lease.dispose(), error => error === failure);
  await pending; assert.equal(releases, 1); assert.equal(s.listeners.size, 0);
  lease.dispose(); job.reject(Error('late')); await Promise.resolve();
});
