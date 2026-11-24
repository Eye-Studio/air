import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefResidency } from '../engine/terrain/relief-residency.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function snapshot(key, point = false) {
  return { payload: { relief: { detail: { key }, ...(point ? { pointField: {} } : {}) }, packet: new Float32Array([Number(key)]) },
    patch: { queryWorld: p => p.x <= 100 }, stream: { disposed: 0, dispose() { this.disposed++; } } };
}
function setup(point = false) {
  const initial = snapshot('0'), calls = [], built = [], state = { visible: initial, gpu: initial.payload.packet, physics: initial.patch };
  const owner = createReliefResidency({ initial, planInterest: (lat, lon) => ({ key: String(lon) }), keyOf: p => p.key,
    load: async ({ lon }) => lon,
    build: async lon => { const value = snapshot(String(lon), point); built.push(value); return value; } });
  const gpu = (packet, overrides = {}) => {
    const previous = state.gpu;
    return { commit() { calls.push('gpu.commit'); state.gpu = packet; overrides.commit?.(); },
      rollback() { calls.push('gpu.rollback'); state.gpu = previous; overrides.rollback?.(); },
      dispose() { calls.push('gpu.dispose'); return overrides.dispose?.(); },
      ...(overrides.isReady ? { isReady: overrides.isReady } : {}) };
  };
  const args = pose => ({ physicsArgs: { terrainPatch: state.physics, player: { pos: { x: pose, y: 0, z: 0 } } },
    requiredPoints: [{ x: pose, y: 0, z: 0 }], renderOrigin: { x: pose, y: 0, z: 0 },
    validatePatch(patch, origin) { calls.push(['validate', origin.x]); },
    prepareGpu(packet) { calls.push('gpu.prepare'); return gpu(packet); },
    adapter: { prepareTerrainPatch(value) {
      calls.push(['world.prepare', value.player.pos.x]); const previous = state.physics;
      return { commit() { calls.push('world.commit'); state.physics = value.terrainPatch; },
        rollback() { calls.push('world.rollback'); state.physics = previous; }, dispose() { calls.push('world.dispose'); } };
    } },
    onPublish(value) { calls.push('host'); state.visible = value; } });
  return { owner, initial, state, calls, built, args, gpu };
}
async function acquire(owner, lon = 1) {
  assert.equal(owner.request({ lat: 0, lon }), 'loading'); await tick();
  assert.equal(owner.stats().readyKey, String(lon));
}

test('pending GPU never prepares world; later publish uses latest live arguments and preserves joint order', async () => {
  const x = setup(), pending = deferred(); await acquire(x.owner);
  const early = x.args(1); let signal;
  early.prepareGpu = (packet, options) => { signal = options.signal; return pending.promise; };
  assert.equal(x.owner.publish(early), false);
  assert.equal(x.owner.stats().preparingKey, '1');
  assert.equal(x.state.visible, x.initial); assert.equal(x.state.physics, x.initial.patch);
  assert.equal(x.owner.stats().error, null); assert.equal(signal.aborted, false);
  x.owner.publish(x.args(2));
  assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare'));
  pending.resolve(x.gpu(x.built[0].payload.packet)); await x.owner.whenIdle();
  assert.equal(x.owner.stats().preparedKey, '1'); assert.equal(x.state.visible, x.initial);
  const latest = x.args(9); latest.prepareGpu = () => assert.fail('reuse prepared GPU');
  assert.equal(x.owner.publish(latest), true);
  assert.deepEqual(x.calls.slice(-7), [['validate', 9], ['world.prepare', 9], 'world.commit', 'gpu.commit', 'host', 'world.dispose', 'gpu.dispose']);
  assert.equal(x.initial.stream.disposed, 1);
  assert.equal(x.state.visible.payload, x.built[0].payload); assert.equal(x.state.visible.patch, x.built[0].patch);
  assert.equal(x.state.visible.generation, 1); x.owner.dispose();
});

test('first point activation is built only at ready publish from latest callback and previous patch', async () => {
  const x = setup(true), pending = deferred(); await acquire(x.owner);
  const early = x.args(1); early.prepareGpu = () => pending.promise;
  early.prepareActivation = () => assert.fail('must not capture early poses');
  x.owner.publish(early); pending.resolve(x.gpu(x.built[0].payload.packet)); await x.owner.whenIdle();
  const latest = x.args(12);
  latest.prepareActivation = (candidate, previous) => {
    x.calls.push(['activation.prepare', latest.physicsArgs.player.pos.x]);
    assert.equal(previous.patch, latest.physicsArgs.terrainPatch);
    assert.equal(candidate.payload, x.built[0].payload); assert.equal(candidate.patch, x.built[0].patch);
    assert.equal(candidate.generation, 1);
    return { commit() { x.calls.push('activation.commit'); }, rollback() {}, dispose() {} };
  };
  assert.equal(x.owner.publish(latest), true);
  assert.ok(x.calls.some(c => Array.isArray(c) && c[0] === 'activation.prepare' && c[1] === 12));
  assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare')); x.owner.dispose();
});

test('isReady false polls without physics, rollback, disposal or failed acquisition', async () => {
  const x = setup(), pending = deferred(); await acquire(x.owner); let ready = false, checks = 0;
  x.owner.publish({ ...x.args(1), prepareGpu: () => pending.promise });
  pending.resolve(x.gpu(x.built[0].payload.packet, { isReady() { checks++; return ready; } })); await x.owner.whenIdle();
  for (let i = 0; i < 3; i++) {
    assert.equal(x.owner.publish(x.args(2 + i)), false);
    assert.equal(x.owner.stats().preparedKey, '1'); assert.equal(x.owner.stats().error, null);
    assert.equal(x.owner.request({ lat: 0, lon: 1 }), 'ready');
  }
  assert.ok(!x.calls.includes('gpu.dispose') && !x.calls.includes('gpu.rollback'));
  assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare'));
  ready = true; assert.equal(x.owner.publish(x.args(8)), true); assert.equal(checks, 4); x.owner.dispose();
});

test('demand generation change aborts pending GPU and drains stale transaction without publishing', async () => {
  const x = setup(), pending = deferred(); await acquire(x.owner); let signal;
  x.owner.publish({ ...x.args(1), prepareGpu: (packet, options) => { signal = options.signal; return pending.promise; } });
  await acquire(x.owner, 2); assert.equal(signal.aborted, true);
  pending.resolve(x.gpu(x.built[0].payload.packet)); await x.owner.whenIdle();
  assert.equal(x.built[0].stream.disposed, 1); assert.equal(x.state.visible, x.initial);
  assert.deepEqual(x.calls.filter(c => typeof c === 'string'), ['gpu.dispose']);
  assert.equal(x.owner.publish(x.args(6)), true);
  assert.equal(x.state.visible.payload, x.built[1].payload); assert.equal(x.state.visible.patch, x.built[1].patch);
  assert.equal(x.state.visible.generation, 2); x.owner.dispose();
});

test('return to primary retires prepared GPU, and dispose drains late asynchronous cleanup exactly once', async () => {
  const x = setup(); await acquire(x.owner);
  x.owner.publish({ ...x.args(1), prepareGpu: packet => Promise.resolve(x.gpu(packet)) }); await x.owner.whenIdle();
  assert.equal(x.owner.request({ lat: 0, lon: 0 }), 'resident');
  assert.equal(x.calls.filter(c => c === 'gpu.dispose').length, 1);
  assert.equal(x.state.visible, x.initial);
  await acquire(x.owner); const pending = deferred(), cleanup = deferred(); let signal;
  x.owner.publish({ ...x.args(1), prepareGpu: (packet, options) => { signal = options.signal; return pending.promise; } });
  x.owner.dispose(); x.owner.dispose(); assert.equal(signal.aborted, true);
  let done = false; const drain = x.owner.whenIdle().then(() => { done = true; });
  pending.resolve(x.gpu(x.built[1].payload.packet, { dispose: () => cleanup.promise })); await tick();
  assert.equal(done, false); cleanup.resolve(); await drain;
  assert.equal(x.owner.publish(x.args(1)), false); assert.equal(x.state.visible, x.initial);
  assert.equal(x.initial.stream.disposed, 1);
});

test('falsey async rejection blocks automatic retry; stale rejection cannot poison next generation', async () => {
  for (const failure of [undefined, null, false, 0, '']) {
    const x = setup(), pending = deferred(); await acquire(x.owner);
    x.owner.publish({ ...x.args(1), prepareGpu: () => pending.promise });
    pending.reject(failure); await x.owner.whenIdle();
    assert.notEqual(x.owner.stats().error, null);
    assert.equal(x.owner.request({ lat: 0, lon: 1 }), 'failed');
    assert.equal(x.owner.publish(x.args(2)), false); assert.equal(x.state.visible, x.initial);
    assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare'));
    x.owner.retry(); await acquire(x.owner); assert.equal(x.owner.publish(x.args(3)), true); x.owner.dispose();
  }
  const x = setup(), pending = deferred(); await acquire(x.owner);
  x.owner.publish({ ...x.args(1), prepareGpu: () => pending.promise }); await acquire(x.owner, 2);
  pending.reject(Error('obsolete')); await x.owner.whenIdle(); assert.equal(x.owner.stats().error, null); x.owner.dispose();
});

test('async commit failure restores GPU/world/host and requires explicit retry', async () => {
  const x = setup(); await acquire(x.owner);
  x.owner.publish({ ...x.args(1), prepareGpu: packet => Promise.resolve(x.gpu(packet, { commit() { throw Error('commit failed'); } })) });
  await x.owner.whenIdle(); assert.equal(x.owner.publish(x.args(4)), false);
  assert.equal(x.state.visible.patch, x.initial.patch); assert.equal(x.state.physics, x.initial.patch);
  assert.equal(x.state.gpu, x.initial.payload.packet); assert.equal(x.initial.stream.disposed, 0);
  assert.ok(x.calls.includes('gpu.rollback') && x.calls.includes('world.rollback'));
  assert.equal(x.owner.request({ lat: 0, lon: 1 }), 'failed');
  assert.equal(x.owner.publish(x.args(5)), false);
  x.owner.retry(); assert.equal(x.owner.publish(x.args(6)), true); x.owner.dispose();
});

test('latest coverage/rebase checks defer or retire prepared GPU without world preparation', async () => {
  const x = setup(); await acquire(x.owner);
  x.owner.publish({ ...x.args(1), prepareGpu: packet => Promise.resolve(x.gpu(packet)) }); await x.owner.whenIdle();
  const rebasing = x.args(5); rebasing.adapter.getAnchor = () => ({ x: 50, y: 0, z: 0 }); rebasing.adapter.rebaseLimit = 10;
  assert.equal(x.owner.publish(rebasing), false); assert.equal(x.owner.stats().preparedKey, '1');
  assert.equal(x.owner.publish(x.args(101)), false); assert.equal(x.owner.stats().readyKey, null);
  assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare'));
  assert.equal(x.calls.filter(c => c === 'gpu.dispose').length, 1); x.owner.dispose();
});

test('sync publication remains immediate; rollback failure stays observable and cleans both adapters', async () => {
  const x = setup(); await acquire(x.owner); assert.equal(x.owner.publish(x.args(7)), true); x.owner.dispose();
  const y = setup(); await acquire(y.owner);
  y.owner.publish({ ...y.args(1), prepareGpu: packet => Promise.resolve(y.gpu(packet, {
    commit() { throw Error('commit'); }, rollback() { throw Error('rollback'); },
  })) });
  await y.owner.whenIdle(); assert.throws(() => y.owner.publish(y.args(9)), AggregateError);
  assert.ok(y.calls.includes('world.dispose') && y.calls.includes('gpu.dispose'));
  assert.equal(y.initial.stream.disposed, 0); y.owner.dispose();
});

test('synchronous publish failure rolls back once, latches failedKey, and needs explicit retry', async () => {
  const x = setup(); await acquire(x.owner); let commits = 0;
  const failing = {
    ...x.args(1),
    prepareGpu(packet) {
      x.calls.push('gpu.prepare');
      return x.gpu(packet, { commit() { commits++; throw Error('sync commit failed'); } });
    },
  };
  assert.equal(x.owner.publish(failing), false);
  assert.equal(commits, 1);
  assert.equal(x.state.visible.patch, x.initial.patch); assert.equal(x.state.physics, x.initial.patch);
  assert.equal(x.state.gpu, x.initial.payload.packet); assert.equal(x.initial.stream.disposed, 0);
  assert.ok(x.calls.includes('gpu.rollback') && x.calls.includes('world.rollback'));
  assert.match(x.owner.stats().error, /sync commit failed/);
  assert.equal(x.owner.request({ lat: 0, lon: 1 }), 'failed');
  assert.equal(x.owner.publish(x.args(2)), false);
  assert.equal(x.owner.publish(failing), false);
  assert.equal(commits, 1);
  assert.equal(x.calls.filter(c => c === 'gpu.prepare').length, 1);
  x.owner.retry();
  assert.equal(x.owner.publish(x.args(3)), true);
  assert.equal(x.state.visible.payload, x.built[0].payload);
  x.owner.dispose();
});

test('late first-point migration preflight allocates GPU only after the host supplies prepareActivation', async () => {
  const x = setup(true); await acquire(x.owner);
  const early = x.args(1);
  assert.equal(x.owner.publish(early), false);
  assert.equal(x.owner.stats().error, null);
  assert.equal(x.owner.request({ lat: 0, lon: 1 }), 'ready');
  assert.equal(x.state.visible, x.initial);
  assert.ok(!x.calls.includes('gpu.prepare'));
  assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare'));
  const latest = x.args(4);
  latest.prepareActivation = (candidate, previous) => {
    x.calls.push(['activation.prepare', latest.physicsArgs.player.pos.x]);
    assert.equal(previous.patch, latest.physicsArgs.terrainPatch);
    assert.equal(candidate.payload, x.built[0].payload);
    return { commit() { x.calls.push('activation.commit'); }, rollback() {}, dispose() {} };
  };
  assert.equal(x.owner.publish(latest), true);
  assert.equal(x.calls.filter(c => c === 'gpu.prepare').length, 1);
  assert.ok(x.calls.includes('activation.commit'));
  assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare'));
  x.owner.dispose();
});

test('invalid async transaction retires without physics; cleanup failure is observable on drain', async () => {
  const x = setup(); await acquire(x.owner); let retired = 0;
  x.owner.publish({ ...x.args(1), prepareGpu: () => Promise.resolve({ dispose() { retired++; } }) });
  await x.owner.whenIdle();
  assert.equal(retired, 1); assert.match(x.owner.stats().error, /transaction/);
  assert.equal(x.owner.request({ lat: 0, lon: 1 }), 'failed');
  assert.ok(!x.calls.some(c => Array.isArray(c) && c[0] === 'world.prepare')); x.owner.dispose();
  const y = setup(); await acquire(y.owner);
  y.owner.publish({ ...y.args(1), prepareGpu: packet => Promise.resolve(y.gpu(packet, {
    dispose() { return Promise.reject(Error('cleanup rejected')); },
  })) });
  await y.owner.whenIdle(); y.owner.request({ lat: 0, lon: 0 });
  await assert.rejects(y.owner.whenIdle(), /cleanup failed/);
  assert.match(y.owner.stats().cleanupError, /cleanup rejected/); y.owner.dispose();
});
