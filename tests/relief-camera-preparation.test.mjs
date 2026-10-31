import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefCameraResidency } from '../engine/terrain/relief-camera-residency.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { fineReliefPlan } from '../engine/terrain/fine-relief.mjs';

const radius = 6371000;
const overview = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
const primary = () => ({ overview, relief: overview, packet: overview.gpuPacket(radius) });
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function setup() {
  const initial = primary(), fields = [];
  const owner = createReliefCameraResidency({ initial, radius, protectPrimary: false, pointDetail: false,
    load: async (base, { lat, lon }) => {
      // Lifecycle-only field stand-in: geometry/packet validation belongs to host.
      const field = { detail: fineReliefPlan(lat, lon), gpuPacket: () => new Float32Array([fields.length + 1]),
        pointFrames: () => field };
      fields.push(field); return field;
    } });
  return { initial, owner, fields };
}
async function ready(owner, initial, lat = 20, lon = 20) {
  assert.equal(owner.request({ primary: initial, lat, lon }), 'loading');
  await tick(); assert.notEqual(owner.stats().readyKey, null);
}
function transaction(calls, options = {}) {
  return { commit() { calls.push('commit'); options.commit?.(); },
    rollback() { calls.push('rollback'); options.rollback?.(); },
    dispose() { calls.push('dispose'); return options.dispose?.(); } };
}

test('async preparation retains old surface, one job, and commits only on next publish', async () => {
  const { owner, initial, fields } = setup(), work = deferred(), calls = [];
  await ready(owner, initial); const before = owner.viewSurface(), key = owner.stats().readyKey;
  let signal;
  assert.equal(owner.publish((packet, options) => { signal = options.signal; calls.push('prepare'); return work.promise; }), false);
  assert.equal(signal.aborted, false);
  assert.equal(owner.stats().preparingKey, key);
  assert.equal(owner.stats().error, null);
  assert.equal(owner.viewSurface(), before); assert.equal(owner.pointFrames({}), null);
  owner.request({ primary: initial, lat: 20, lon: 20 });
  assert.equal(owner.publish(() => assert.fail('duplicate preparation')), false);
  work.resolve(transaction(calls)); await owner.whenIdle();
  assert.equal(owner.stats().preparedKey, key); assert.equal(owner.viewSurface(), before);
  assert.deepEqual(calls, ['prepare']);
  assert.equal(owner.publish(() => assert.fail('prepared result must be reused')), true);
  assert.deepEqual(calls, ['prepare', 'commit', 'dispose']);
  assert.equal(owner.viewSurface().relief, fields[0]); assert.equal(owner.pointFrames({}), fields[0]);
  assert.equal(owner.publish(() => assert.fail('already published')), false);
  owner.dispose(); await owner.whenIdle();
});

test('demand change aborts pending preparation, drains late transaction, and permits new generation', async () => {
  const { owner, initial } = setup(), work = deferred(), calls = [];
  await ready(owner, initial); const before = owner.viewSurface(); let signal;
  owner.publish((packet, options) => { signal = options.signal; return work.promise; });
  await ready(owner, initial, -20, -30);
  assert.equal(signal.aborted, true); assert.equal(owner.viewSurface(), before);
  let drained = false; const drain = owner.whenIdle().then(() => { drained = true; });
  await tick(); assert.equal(drained, false);
  work.resolve(transaction(calls)); await drain;
  assert.deepEqual(calls, ['dispose']); assert.equal(owner.stats().error, null);
  assert.equal(owner.publish(() => transaction(calls)), true);
  assert.deepEqual(calls, ['dispose', 'commit', 'dispose']);
  owner.dispose();
});

test('primary change retires resolved preparation without committing or replacing new primary surface', async () => {
  const { owner, initial } = setup(), work = deferred(), calls = [];
  await ready(owner, initial);
  owner.publish(() => work.promise); work.resolve(transaction(calls)); await owner.whenIdle();
  const next = primary();
  assert.equal(owner.request({ primary: next, lat: 90, lon: 0 }), 'resident');
  assert.deepEqual(calls, ['dispose']); assert.equal(owner.viewSurface().relief, next.relief);
  assert.equal(owner.viewSurface().packet, next.packet);
  assert.equal(owner.stats().preparedKey, null);
  assert.equal(owner.publish(() => assert.fail('stale prepared transaction')), false);
  owner.dispose();
});

test('primary replacement while promise is pending aborts and retires its late result', async () => {
  const { owner, initial } = setup(), work = deferred(), calls = [];
  await ready(owner, initial); let signal;
  owner.publish((packet, options) => { signal = options.signal; return work.promise; });
  const next = primary();
  owner.request({ primary: next, lat: 90, lon: 0 });
  assert.equal(signal.aborted, true);
  const surface = owner.viewSurface();
  work.resolve(transaction(calls)); await owner.whenIdle();
  assert.deepEqual(calls, ['dispose']);
  assert.equal(owner.viewSurface(), surface); assert.equal(surface.packet, next.packet);
  assert.equal(owner.stats().error, null); owner.dispose();
});

test('dispose aborts pending work, suppresses late commit and drains async retirement exactly once', async () => {
  const { owner, initial } = setup(), work = deferred(), cleanup = deferred(), calls = [];
  await ready(owner, initial); const before = owner.viewSurface(); let signal;
  owner.publish((packet, options) => { signal = options.signal; return work.promise; });
  owner.dispose(); owner.dispose(); assert.equal(signal.aborted, true);
  let drained = false; const drain = owner.whenIdle().then(() => { drained = true; });
  work.resolve(transaction(calls, { dispose: () => cleanup.promise })); await tick();
  assert.equal(drained, false); assert.deepEqual(calls, ['dispose']);
  cleanup.resolve(); await drain;
  assert.equal(owner.viewSurface(), before);
  assert.equal(owner.publish(() => assert.fail('disposed')), false);
  assert.throws(() => owner.request({ primary: initial, lat: 20, lon: 20 }), /disposed/);
});

test('falsey preparation rejections are handled, no automatic retry, explicit retry recovers', async () => {
  for (const failure of [undefined, null, false, 0, '']) {
    const { owner, initial } = setup(); await ready(owner, initial);
    const before = owner.viewSurface(), work = deferred();
    owner.publish(() => work.promise); work.reject(failure); await owner.whenIdle();
    assert.notEqual(owner.stats().error, null); assert.equal(owner.viewSurface(), before);
    assert.equal(owner.request({ primary: initial, lat: 20, lon: 20 }), 'failed');
    assert.equal(owner.publish(() => assert.fail('no auto retry')), false);
    owner.retry(); await ready(owner, initial);
    assert.equal(owner.publish(() => ({ commit() {}, dispose() {} })), true);
    owner.dispose();
  }
});

test('stale rejection cannot mark new demand failed; invalid transaction is disposed and fails safely', async () => {
  const { owner, initial } = setup(), work = deferred(); await ready(owner, initial);
  owner.publish(() => work.promise); await ready(owner, initial, -20, -30);
  work.reject(Error('obsolete')); await owner.whenIdle(); assert.equal(owner.stats().error, null);
  let retired = 0;
  owner.publish(() => Promise.resolve({ dispose() { retired++; } })); await owner.whenIdle();
  assert.equal(retired, 1); assert.match(owner.stats().error, /transaction/);
  assert.equal(owner.publish(() => assert.fail('invalid preparation retry')), false);
  owner.dispose();
});

test('async commit failure retains old surface, rollback/dispose; rollback failure remains observable', async () => {
  for (const rollbackFails of [false, true]) {
    const { owner, initial } = setup(), calls = []; await ready(owner, initial);
    const before = owner.viewSurface();
    owner.publish(() => Promise.resolve(transaction(calls, {
      commit() { throw Error('commit failed'); }, rollback() { if (rollbackFails) throw Error('rollback failed'); },
    })));
    await owner.whenIdle();
    const publish = () => owner.publish(() => assert.fail('reuse prepared transaction'));
    if (rollbackFails) assert.throws(publish, AggregateError); else assert.equal(publish(), false);
    assert.deepEqual(calls, ['commit', 'rollback', 'dispose']); assert.equal(owner.viewSurface(), before);
    owner.dispose();
  }
});

test('sync behavior and reentrant invalidation remain safe; retirement errors surface from drain', async () => {
  const { owner, initial } = setup(), calls = []; await ready(owner, initial);
  assert.equal(owner.publish((packet, { signal }) => { assert.equal(signal.aborted, false); return transaction(calls); }), true);
  assert.deepEqual(calls, ['commit', 'dispose']);
  await ready(owner, initial, -20, -30);
  assert.equal(owner.publish(() => {
    owner.request({ primary: initial, lat: 90, lon: 0 });
    return transaction(calls);
  }), false);
  assert.deepEqual(calls, ['commit', 'dispose', 'dispose']);
  owner.dispose();
  const second = setup(); await ready(second.owner, second.initial);
  second.owner.publish(() => Promise.resolve({ commit() {}, dispose() { throw Error('retirement failed'); } }));
  await second.owner.whenIdle(); second.owner.dispose();
  await assert.rejects(second.owner.whenIdle(), /cleanup failed/);
  assert.match(second.owner.stats().cleanupError, /retirement failed/);
});

test('successful async transaction retirement remains tracked after publication', async () => {
  const { owner, initial } = setup(), cleanup = deferred(), calls = [];
  await ready(owner, initial);
  owner.publish(() => Promise.resolve(transaction(calls, { dispose: () => cleanup.promise })));
  await owner.whenIdle();
  assert.equal(owner.publish(() => assert.fail('already prepared')), true);
  let drained = false;
  const drain = owner.whenIdle().then(() => { drained = true; });
  await tick(); assert.equal(drained, false);
  cleanup.resolve(); await drain;
  assert.deepEqual(calls, ['commit', 'dispose']); owner.dispose();
});

test('prepared transaction readiness catch-up retains old surface until a later ready publish', async () => {
  const { owner, initial } = setup(), calls = []; await ready(owner, initial);
  const before = owner.viewSurface(), key = owner.stats().readyKey;
  let readyToCommit = false, checks = 0;
  const tx = { ...transaction(calls), isReady() { checks++; return readyToCommit; } };
  owner.publish(() => Promise.resolve(tx)); await owner.whenIdle();
  for (let i = 0; i < 3; i++) {
    assert.equal(owner.publish(() => assert.fail('do not prepare again')), false);
    assert.equal(owner.viewSurface(), before);
    assert.equal(owner.stats().preparedKey, key);
    assert.equal(owner.stats().error, null);
    assert.equal(owner.request({ primary: initial, lat: 20, lon: 20 }), 'ready');
    assert.deepEqual(calls, []);
  }
  readyToCommit = true;
  assert.equal(owner.publish(() => assert.fail('reuse ready transaction')), true);
  assert.equal(checks, 4); assert.deepEqual(calls, ['commit', 'dispose']);
  assert.notEqual(owner.viewSurface(), before); owner.dispose();
});
