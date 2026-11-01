import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshSceneResidency as create } from '../engine/terrain/planet-mesh-scene-residency.mjs';

const bounded = { timeout: 3000 };
const demand = (source, extra = {}) => ({ source, radius: 6371000, cells: 2, maxLeaves: 32, ...extra });
const cooked = input => ({ generation: input.generation, radius: input.radius, frame() {} });
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function flush() { for (let i = 0; i < 24; i++) await Promise.resolve(); }
function transaction(extra = {}) {
  return {
    calls: { commit: 0, rollback: 0, dispose: 0 },
    commit() { this.calls.commit++; },
    rollback() { this.calls.rollback++; },
    dispose() { this.calls.dispose++; },
    ...extra,
  };
}
function setup(ports = {}) {
  const preparations = [], transactions = [], invalidations = [];
  const owner = create({
    snapshot: source => source,
    cook: ports.cook ?? cooked,
    prepareGpu(scene, options) {
      preparations.push({ scene, options });
      const tx = ports.prepareGpu ? ports.prepareGpu(scene, options) : transaction();
      transactions.push(tx);
      return tx;
    },
    invalidate() { invalidations.push(true); return ports.invalidate?.(); },
  });
  return { owner, preparations, transactions, invalidations };
}
function serving(owner, generation) {
  const status = owner.getStatus();
  assert.equal(status.activeGeneration, generation);
  assert.equal(status.serving, generation !== null);
}
async function activate(g, input) {
  g.owner.request(input);
  await g.owner.whenIdle();
  assert.equal(g.owner.publish(), false);
  await g.owner.whenIdle();
  assert.equal(g.owner.publish(), true);
  await g.owner.whenIdle();
  const generation = g.owner.getStatus().generation;
  serving(g.owner, generation);
  return generation;
}

test('same-object LOD requests retain active generation through supersession until explicit commit', bounded, async () => {
  const source = {}, replacement = deferred();
  let cooks = 0;
  const g = setup({ cook(input) { return ++cooks === 2 ? replacement.promise : cooked(input); } });
  serving(g.owner, null);
  const active = await activate(g, demand(source));
  const invalidations = g.invalidations.length;
  assert.equal(g.owner.request(demand(source)), false);
  g.owner.request(demand(source, { cells: 4 }));
  const superseded = g.owner.getStatus().generation;
  await flush();
  serving(g.owner, active);
  g.owner.request(demand(source, { cells: 8, maxLeaves: 64 }));
  const latest = g.owner.getStatus().generation;
  assert.notEqual(latest, superseded);
  serving(g.owner, active);
  assert.equal(g.invalidations.length, invalidations);
  replacement.resolve({ generation: superseded, radius: 6371000, frame() {} });
  await g.owner.whenIdle();
  serving(g.owner, active);
  assert.equal(g.owner.publish(), false);
  await g.owner.whenIdle();
  serving(g.owner, active);
  assert.equal(g.owner.publish(), true);
  serving(g.owner, latest);
  assert.equal(g.invalidations.length, invalidations);
  assert.deepEqual(g.preparations.map(call => call.scene.generation), [active, latest]);
  await g.owner.dispose();
});

for (const stage of ['cook', 'prepare', 'commit']) {
  test(`same-source ${stage} failure retains prior active generation`, bounded, async () => {
    const source = {}, failure = Error(`${stage} failure`);
    let fail = false;
    const g = setup({
      cook(input) { if (fail && stage === 'cook') throw failure; return cooked(input); },
      prepareGpu() {
        if (fail && stage === 'prepare') return Promise.reject(failure);
        return transaction(fail && stage === 'commit' ? {
          commit() { this.calls.commit++; throw failure; },
        } : {});
      },
    });
    const active = await activate(g, demand(source));
    const invalidations = g.invalidations.length;
    fail = true;
    g.owner.request(demand(source, { cells: 4 }));
    await g.owner.whenIdle();
    if (stage !== 'cook') {
      assert.equal(g.owner.publish(), false);
      await g.owner.whenIdle();
      if (stage === 'commit') {
        assert.equal(g.owner.publish(), false);
        await g.owner.whenIdle();
        assert.deepEqual(g.transactions.at(-1).calls, { commit: 1, rollback: 1, dispose: 1 });
      }
    }
    assert.equal(g.owner.getStatus().state, 'error');
    assert.equal(g.owner.getStatus().error, failure);
    serving(g.owner, active);
    assert.equal(g.invalidations.length, invalidations);
    await g.owner.dispose();
  });
}

for (const change of ['source object', 'radius']) {
  test(`${change} change invalidates and clears active synchronously`, bounded, async () => {
    const source = { revision: 1 }, g = setup();
    await activate(g, demand(source));
    const invalidations = g.invalidations.length;
    g.owner.request(change === 'source object'
      ? demand({ revision: 1 }) : demand(source, { radius: 6371001 }));
    assert.equal(g.invalidations.length, invalidations + 1);
    serving(g.owner, null);
    await g.owner.whenIdle();
    serving(g.owner, null);
    await g.owner.dispose();
  });
}

test('isReady false defers publication, preserves receiver and retained active until true', bounded, async () => {
  let ready = false;
  const tx = transaction({ isReady() { assert.equal(this, tx); return ready; } });
  const g = setup({ prepareGpu: () => g.preparations.length === 1 ? transaction() : tx });
  const source = {}, active = await activate(g, demand(source));
  g.owner.request(demand(source, { cells: 4 }));
  await g.owner.whenIdle();
  g.owner.publish();
  await flush();
  for (let i = 0; i < 3; i++) assert.equal(g.owner.publish(), false);
  assert.equal(tx.calls.commit, 0);
  assert.equal(g.preparations.length, 2);
  serving(g.owner, active);
  ready = true;
  assert.equal(g.owner.publish(), true);
  serving(g.owner, g.owner.getStatus().generation);
  await g.owner.dispose();
  assert.equal(tx.calls.dispose, 1);
});

for (const rejects of [false, true]) {
  test(`whenReady pending defers commit; ${rejects ? 'rejection retires and errors' : 'resolution still requires publish'}`, bounded, async () => {
    const gate = deferred(), failure = Error('readiness failed');
    const tx = transaction({ whenReady() { assert.equal(this, tx); return gate.promise; } });
    const g = setup({ prepareGpu: () => g.preparations.length === 1 ? transaction() : tx });
    const source = {}, active = await activate(g, demand(source));
    g.owner.request(demand(source, { cells: 4 }));
    await g.owner.whenIdle();
    g.owner.publish();
    await flush();
    assert.equal(g.owner.publish(), false);
    assert.equal(tx.calls.commit, 0);
    serving(g.owner, active);
    if (rejects) gate.reject(failure); else gate.resolve();
    await g.owner.whenIdle();
    assert.equal(tx.calls.commit, 0, 'async readiness must not publish');
    serving(g.owner, active);
    if (rejects) {
      assert.equal(g.owner.getStatus().state, 'error');
      assert.equal(g.owner.getStatus().error, failure);
      assert.equal(g.owner.publish(), false);
      assert.deepEqual(tx.calls, { commit: 0, rollback: 0, dispose: 1 });
    } else {
      assert.equal(g.owner.publish(), true);
      serving(g.owner, g.owner.getStatus().generation);
    }
    await g.owner.dispose();
  });
}

for (const method of ['isReady', 'whenReady']) {
  test(`non-callable optional ${method} fails and releases otherwise valid transaction`, bounded, async () => {
    const tx = transaction({ [method]: true }), g = setup({ prepareGpu: () => tx });
    g.owner.request(demand({}));
    await g.owner.whenIdle();
    g.owner.publish();
    await g.owner.whenIdle();
    assert.equal(g.owner.getStatus().state, 'error');
    assert.ok(g.owner.getStatus().error instanceof TypeError);
    assert.equal(g.owner.publish(), false);
    serving(g.owner, null);
    assert.deepEqual(tx.calls, { commit: 0, rollback: 0, dispose: 1 });
    await g.owner.dispose();
  });
}

test('stale async preparation and its disposal both fence the next prepareGpu', bounded, async () => {
  const preparation = deferred(), cleanup = deferred();
  const stale = transaction({ dispose() { this.calls.dispose++; return cleanup.promise; } });
  const g = setup({ prepareGpu: () => g.preparations.length === 1 ? preparation.promise : transaction() });
  const source = {};
  g.owner.request(demand(source));
  await g.owner.whenIdle();
  g.owner.publish();
  g.owner.request(demand(source, { cells: 4 }));
  await flush();
  assert.equal(g.preparations[0].options.signal.aborted, true);
  assert.equal(g.owner.publish(), false);
  assert.equal(g.preparations.length, 1, 'unresolved stale preparation owns barrier');
  preparation.resolve(stale);
  await flush();
  assert.equal(stale.calls.dispose, 1);
  assert.equal(g.owner.publish(), false);
  assert.equal(g.preparations.length, 1, 'stale asynchronous disposal owns barrier');
  cleanup.resolve();
  await g.owner.whenIdle();
  assert.equal(g.owner.publish(), false);
  assert.equal(g.preparations.length, 2);
  await g.owner.whenIdle();
  assert.equal(g.owner.publish(), true);
  assert.equal(stale.calls.commit, 0);
  await g.owner.dispose();
});

for (const throws of [false, true]) {
  test(`active disposal invalidates once and drains cleanup${throws ? ' despite invalidation failure' : ''}`, bounded, async () => {
    const cleanup = deferred(), invalidationFailure = Error('invalidate failed'), cleanupFailure = Error('cleanup failed');
    let closing = false;
    const tx = transaction({ dispose() { this.calls.dispose++; return cleanup.promise; } });
    const g = setup({ prepareGpu: () => tx, invalidate() { if (closing && throws) throw invalidationFailure; } });
    g.owner.request(demand({}));
    await g.owner.whenIdle();
    g.owner.publish();
    await g.owner.whenIdle();
    assert.equal(g.owner.publish(), true);
    serving(g.owner, g.owner.getStatus().generation);
    const invalidations = g.invalidations.length;
    closing = true;
    let done;
    assert.doesNotThrow(() => { done = g.owner.dispose(); });
    assert.equal(g.owner.dispose(), done);
    assert.equal(g.invalidations.length, invalidations + 1);
    serving(g.owner, null);
    assert.equal(g.owner.getStatus().state, 'closed');
    let settled = false;
    const observed = done.then(() => { settled = true; return null; }, error => { settled = true; return error; });
    await flush();
    assert.equal(settled, false);
    assert.equal(tx.calls.dispose, 1);
    if (throws) cleanup.reject(cleanupFailure); else cleanup.resolve();
    const failure = await observed;
    if (throws) {
      assert.ok(failure instanceof AggregateError);
      assert.ok(failure.errors.includes(invalidationFailure));
      assert.ok(failure.errors.includes(cleanupFailure));
    } else assert.equal(failure, null);
    assert.equal(g.owner.publish(), false);
  });
}

test('failed rollback clears serving admission instead of claiming the prior mesh is restored', bounded, async () => {
  let broken = false;
  const g = setup({ prepareGpu: () => transaction(broken ? {
    commit() { throw Error('commit failed after mutation'); },
    rollback() { throw Error('rollback failed'); },
  } : {}) });
  const source = {}; await activate(g, demand(source));
  const invalidations = g.invalidations.length;
  broken = true; g.owner.request(demand(source, { cells: 4 })); await g.owner.whenIdle();
  g.owner.publish(); await g.owner.whenIdle();
  assert.equal(g.owner.publish(), false); await g.owner.whenIdle();
  serving(g.owner, null);
  assert.equal(g.invalidations.length, invalidations + 1);
  assert.ok(g.owner.getStatus().error instanceof AggregateError);
  assert.equal(g.owner.getStatus().error.errors.length, 2);
  await g.owner.dispose();
});

test('nonboolean readiness is a contract failure, not truthy permission to publish', bounded, async () => {
  const tx = transaction({ isReady: () => 'ready' }), g = setup({ prepareGpu: () => tx });
  g.owner.request(demand({})); await g.owner.whenIdle();
  g.owner.publish(); await g.owner.whenIdle();
  assert.equal(g.owner.publish(), false); await g.owner.whenIdle();
  assert.equal(tx.calls.commit, 0);
  assert.equal(tx.calls.dispose, 1);
  assert.match(g.owner.getStatus().error.message, /readiness/);
  await g.owner.dispose();
});
