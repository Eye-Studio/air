import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshSceneResidency as create } from '../engine/terrain/planet-mesh-scene-residency.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function flush() { for (let i = 0; i < 8; i++) await Promise.resolve(); }
const demand = (source = {}, extra = {}) => ({ source, radius: 6371000, cells: 2, maxLeaves: 32, ...extra });
const cooked = input => ({ generation: input.generation, radius: input.radius, frame() {} });
function transaction() {
  const calls = { commit: 0, rollback: 0, dispose: 0 };
  return { calls, commit() { calls.commit++; }, rollback() { calls.rollback++; }, dispose() { calls.dispose++; } };
}
function setup(overrides = {}) {
  const snapshots = [], cooks = [], preparations = [], transactions = []; let invalidations = 0;
  const owner = create({
    snapshot(source, options) { snapshots.push({ source, options }); return overrides.snapshot?.(source, options) ?? { captured: source }; },
    cook(input, options) { cooks.push({ input, options }); return overrides.cook ? overrides.cook(input, options) : cooked(input); },
    prepareGpu(scene, options) { preparations.push({ scene, options });
      if (overrides.prepareGpu) return overrides.prepareGpu(scene, options);
      const tx = transaction(); transactions.push(tx); return tx; },
    invalidate() { invalidations++; },
  });
  return { owner, snapshots, cooks, preparations, transactions, invalidations: () => invalidations };
}

test('one running cook and only latest pending demand; unchanged frame requests never snapshot/cook again', async () => {
  const first = deferred();
  const g = setup({ cook(input) { return g.cooks.length === 1 ? first.promise : cooked(input); } });
  const a = {}, b = {}, c = {};
  const refinement = [{ face: 'px', level: 2, x: 1, y: 2 }];
  assert.equal(g.owner.request(demand(a, { refine: refinement })), true); await flush();
  assert.equal(g.cooks.length, 1);
  for (let i = 0; i < 20; i++) assert.equal(g.owner.request(demand(a, { refine: refinement })), false);
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 1); assert.equal(g.invalidations(), 1);
  refinement[0].x = 0;
  assert.equal(g.cooks[0].input.refine[0].x, 1, 'demand owns refinement addresses');
  assert.ok(Object.isFrozen(g.cooks[0].input.refine[0]));
  g.owner.request(demand(b)); g.owner.request(demand(c)); await flush();
  assert.equal(g.cooks.length, 1, 'aborted noncooperative cook still occupies running slot');
  assert.equal(g.cooks[0].options.signal.aborted, true);
  first.resolve(cooked(g.cooks[0].input)); await g.owner.whenIdle();
  assert.deepEqual(g.snapshots.map(call => call.source), [a, c]);
  assert.equal(g.cooks.length, 2); assert.equal(g.owner.getStatus().state, 'ready');
  assert.equal(g.cooks[1].input.generation, 'planet-mesh-3');
  await g.owner.dispose();
});

test('prepare runs synchronously only at publish boundary; asynchronous completion never commits', async () => {
  const preparation = deferred(), tx = transaction();
  const g = setup({ prepareGpu: () => preparation.promise });
  g.owner.request(demand()); await g.owner.whenIdle();
  assert.equal(g.preparations.length, 0); assert.equal(g.owner.getStatus().state, 'ready');
  assert.equal(g.owner.publish(), false); assert.equal(g.preparations.length, 1);
  assert.equal(g.owner.publish(), false); assert.equal(g.preparations.length, 1);
  preparation.resolve(tx); await g.owner.whenIdle();
  assert.equal(tx.calls.commit, 0); assert.equal(g.owner.getStatus().state, 'preparing');
  assert.equal(g.owner.publish(), true); assert.equal(tx.calls.commit, 1);
  assert.equal(g.owner.getStatus().state, 'active');
  assert.equal(g.owner.publish(), false); await g.owner.whenIdle();
  assert.equal(tx.calls.dispose, 1); assert.equal(tx.calls.rollback, 0);
  await g.owner.dispose();
});

test('superseded late preparation is aborted and disposed, never published', async () => {
  const late = deferred(), tx = transaction(), g = setup({ prepareGpu: () => late.promise });
  g.owner.request(demand({ old: true })); await g.owner.whenIdle(); g.owner.publish();
  const signal = g.preparations[0].options.signal;
  g.owner.request(demand({ newest: true })); assert.equal(signal.aborted, true);
  late.resolve(tx); await g.owner.whenIdle();
  assert.equal(tx.calls.commit, 0); assert.equal(tx.calls.dispose, 1);
  assert.equal(g.owner.getStatus().state, 'ready');
  assert.equal(g.owner.getStatus().generation, 'planet-mesh-2');
  await g.owner.dispose();
});

test('superseding an already-prepared transaction disposes it and keeps latest cook publication explicit', async () => {
  const g = setup(); g.owner.request(demand()); await g.owner.whenIdle(); g.owner.publish(); await g.owner.whenIdle();
  const old = g.transactions[0]; assert.equal(old.calls.commit, 0);
  g.owner.request(demand({ changed: true })); await g.owner.whenIdle();
  assert.equal(old.calls.dispose, 1); assert.equal(old.calls.commit, 0);
  assert.equal(g.owner.getStatus().state, 'ready');
  await g.owner.dispose();
});

test('falsy current errors are real failures and explicit retry recooks the same generation', async () => {
  for (const failure of [null, undefined, false, 0, '']) {
    let attempt = 0;
    const g = setup({ cook(input) { if (++attempt === 1) return Promise.reject(failure); return cooked(input); } });
    const source = {}; g.owner.request(demand(source)); await g.owner.whenIdle();
    assert.equal(g.owner.getStatus().state, 'error'); assert.equal(g.owner.getStatus().error, failure);
    assert.equal(g.owner.publish(), false);
    assert.equal(g.owner.request(demand(source)), false, 'same failed demand does not silently retry');
    assert.equal(g.owner.retry(), true); assert.equal(g.owner.retry(), false);
    await g.owner.whenIdle();
    assert.equal(g.owner.getStatus().state, 'ready'); assert.equal(g.cooks.length, 2);
    assert.equal(g.snapshots.length, 2, 'explicit retry clears the source snapshot cache');
    assert.equal(g.cooks[0].input.generation, g.cooks[1].input.generation);
    await g.owner.dispose();
  }
});

test('late stale errors cannot poison a newer accepted demand', async () => {
  const old = deferred(), g = setup({ cook(input) { return g.cooks.length === 1 ? old.promise : cooked(input); } });
  g.owner.request(demand({ old: true })); await flush();
  g.owner.request(demand({ new: true })); old.reject(Error('stale failure'));
  await g.owner.whenIdle();
  assert.equal(g.owner.getStatus().state, 'ready'); assert.equal(g.owner.getStatus().error, null);
  await g.owner.dispose();
});

test('cooked identity, prepare errors and malformed transactions fail without async publication', async () => {
  for (const patch of [{ generation: 'wrong' }, { radius: 1 }, { frame: null }]) {
    const g = setup({ cook: input => ({ ...cooked(input), ...patch }) });
    g.owner.request(demand()); await g.owner.whenIdle();
    assert.equal(g.owner.getStatus().state, 'error'); assert.equal(g.owner.publish(), false);
    assert.match(g.owner.getStatus().error.message, /identity/); await g.owner.dispose();
  }
  for (const prepareGpu of [() => { throw Error('prepare failed'); }, () => Promise.reject(0), () => ({ commit() {} })]) {
    const g = setup({ prepareGpu }); g.owner.request(demand()); await g.owner.whenIdle();
    assert.equal(g.owner.publish(), false); await g.owner.whenIdle();
    assert.equal(g.owner.getStatus().state, 'error'); assert.equal(g.owner.publish(), false);
    await g.owner.dispose();
  }
});

test('commit error releases transaction and requires explicit retry', async () => {
  const tx = transaction(); tx.commit = () => { tx.calls.commit++; throw Error('commit failed'); };
  const g = setup({ prepareGpu: () => tx }); g.owner.request(demand()); await g.owner.whenIdle();
  g.owner.publish(); await g.owner.whenIdle(); assert.equal(g.owner.publish(), false);
  await g.owner.whenIdle();
  assert.equal(g.owner.getStatus().state, 'error'); assert.equal(tx.calls.dispose, 1);
  assert.equal(g.owner.retry(), true); await g.owner.whenIdle();
  assert.equal(g.owner.getStatus().state, 'ready'); await g.owner.dispose();
});

test('dispose drains noncooperative running cook and never starts pending demand', async () => {
  const pending = deferred(), g = setup({ cook: () => pending.promise });
  g.owner.request(demand()); await flush(); g.owner.request(demand({ pending: true }));
  const done = g.owner.dispose(); assert.equal(g.owner.dispose(), done);
  let settled = false; done.then(() => { settled = true; }); await flush(); assert.equal(settled, false);
  assert.equal(g.cooks[0].options.signal.aborted, true);
  pending.resolve(cooked(g.cooks[0].input)); await done;
  assert.equal(g.cooks.length, 1); assert.equal(g.owner.getStatus().state, 'closed');
  assert.equal(g.owner.publish(), false); assert.equal(g.owner.retry(), false);
  assert.throws(() => g.owner.request(demand()), /closed/);
});

test('dispose drains late preparation and its asynchronous cleanup, surfacing falsy retirement errors', async () => {
  const preparation = deferred(), cleanup = deferred(), tx = transaction();
  tx.dispose = () => { tx.calls.dispose++; return cleanup.promise; };
  const g = setup({ prepareGpu: () => preparation.promise });
  g.owner.request(demand()); await g.owner.whenIdle(); g.owner.publish();
  const done = g.owner.dispose(), rejected = assert.rejects(done, error =>
    error instanceof AggregateError && error.errors.length === 1 && error.errors[0] === 0);
  preparation.resolve(tx); await flush();
  assert.equal(tx.calls.commit, 0); assert.equal(tx.calls.dispose, 1);
  cleanup.reject(0); await rejected;
});

test('invalid ports and demand metadata reject before snapshot or invalidation', async () => {
  assert.throws(() => create(), /ports/);
  const g = setup();
  for (const patch of [{ source: null }, { radius: 1 }, { cells: 3 }, { maxLeaves: 5 },
    { refine: new Array(5) }, { refine: [{ face: 0, level: 0, x: 0, y: 0 }] },
    { refine: [{ face: 'bad', level: 0, x: 0, y: 0 }] },
    { refine: [{ face: 'px', level: 24, x: 0, y: 0 }] }, { refine: [{ face: 'px', level: 2, x: 4, y: 0 }] }]) {
    assert.throws(() => g.owner.request(demand({}, patch)));
  }
  assert.equal(g.snapshots.length, 0); assert.equal(g.invalidations(), 0); await g.owner.dispose();
});

test('canonical six face strings are accepted and LOD-only cooks reuse the identical source snapshot', async () => {
  const g = setup(), source = {};
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    assert.equal(g.owner.request(demand(source, { refine: [{ face, level: 1, x: 1, y: 0 }] })), true);
    await g.owner.whenIdle();
    assert.equal(g.owner.getStatus().state, 'ready');
    assert.equal(g.cooks.at(-1).input.refine[0].face, face);
  }
  assert.equal(g.snapshots.length, 1, 'one snapshot, not six source copies');
  assert.equal(g.cooks.length, 6);
  const captured = g.cooks[0].input.source;
  for (const call of g.cooks) assert.equal(call.input.source, captured, 'worker source identity remains stable');
  g.owner.request(demand(source, { cells: 4, maxLeaves: 64 })); await g.owner.whenIdle();
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 7);
  assert.equal(g.cooks.at(-1).input.source, captured);
  for (let i = 0; i < 20; i++) assert.equal(g.owner.request(demand(source, { cells: 4, maxLeaves: 64 })), false);
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 7);
  await g.owner.dispose();
});

test('source and radius changes clear cached identity even when returning to an earlier source/radius', async () => {
  const g = setup(), a = {}, b = {};
  for (const input of [demand(a), demand(b), demand(a), demand(a, { radius: 6371001 }), demand(a)]) {
    g.owner.request(input); await g.owner.whenIdle();
  }
  assert.equal(g.snapshots.length, 5);
  assert.deepEqual(g.snapshots.map(call => call.source), [a, b, a, a, a]);
  assert.deepEqual(g.snapshots.map(call => call.options.radius), [6371000, 6371000, 6371000, 6371001, 6371000]);
  assert.equal(new Set(g.cooks.map(call => call.input.source)).size, 5);
  await g.owner.dispose();
});

test('late snapshot completion can serve latest LOD demand for the same source without another copy', async () => {
  const late = deferred(), captured = { owned: true }, source = {};
  const g = setup({ snapshot: () => late.promise });
  g.owner.request(demand(source)); await flush();
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 0);
  g.owner.request(demand(source, { refine: [{ face: 'nz', level: 2, x: 2, y: 3 }] }));
  assert.equal(g.snapshots[0].options.signal.aborted, true);
  late.resolve(captured); await g.owner.whenIdle();
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 1);
  assert.equal(g.cooks[0].input.source, captured);
  assert.equal(g.cooks[0].input.generation, 'planet-mesh-2');
  assert.equal(g.owner.getStatus().state, 'ready'); await g.owner.dispose();
});

test('late snapshot for superseded source cannot populate the new source cache', async () => {
  const late = deferred(), a = {}, b = {}, oldSnapshot = { old: true }, newSnapshot = { new: true };
  const g = setup({ snapshot: source => source === a ? late.promise : newSnapshot });
  g.owner.request(demand(a)); await flush(); g.owner.request(demand(b));
  late.resolve(oldSnapshot); await g.owner.whenIdle();
  assert.equal(g.snapshots.length, 2); assert.equal(g.cooks.length, 1);
  assert.equal(g.cooks[0].input.source, newSnapshot);
  g.owner.request(demand(b, { cells: 4 })); await g.owner.whenIdle();
  assert.equal(g.snapshots.length, 2); assert.equal(g.cooks[1].input.source, newSnapshot);
  await g.owner.dispose();
});

test('malformed disposable prepared resource must be retired when transaction validation fails', async () => {
    let disposed = 0;
    const g = setup({ prepareGpu: () => ({ dispose() { disposed++; } }) });
    g.owner.request(demand()); await g.owner.whenIdle(); g.owner.publish(); await g.owner.whenIdle();
    assert.equal(g.owner.getStatus().state, 'error'); await g.owner.dispose();
    assert.equal(disposed, 1, 'rejected prepared resource must not leak');
  });
