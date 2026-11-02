import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshSceneResidency as create } from '../engine/terrain/planet-mesh-scene-residency.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function flush() { for (let i = 0; i < 16; i++) await Promise.resolve(); }
const demand = (source, extra = {}) => ({ source, radius: 6371000, cells: 2, maxLeaves: 32, ...extra });
const views = (x = 0) => [{ position: { x, y: 0, z: 7000000 }, forward: { x: 0, y: 0, z: -1 },
  width: 800, height: 600, verticalFovDegrees: 60 }];
const cooked = input => ({ generation: input.generation, radius: input.radius, frame() {} });
const planned = input => ({ generation: input.generation, radius: input.radius, gpuAdmitted: false,
  visibilityCertified: false, normalsCertified: false, views: input.views });
function setup(overrides = {}) {
  const snapshots = [], cooks = [], plans = [], gpu = { prepare: 0, commit: 0, rollback: 0, dispose: 0, invalidate: 0 };
  const owner = create({
    snapshot(source, options) {
      snapshots.push({ source, options });
      return overrides.snapshot ? overrides.snapshot(source, options) : { captured: source };
    },
    cook(input, options) {
      cooks.push({ input, options });
      return overrides.cook ? overrides.cook(input, options) : cooked(input);
    },
    plan(input, options) {
      plans.push({ input, options });
      return overrides.plan ? overrides.plan(input, options) : planned(input);
    },
    prepareGpu() {
      gpu.prepare++;
      return { commit() { gpu.commit++; }, rollback() { gpu.rollback++; }, dispose() { gpu.dispose++; } };
    },
    invalidate() { gpu.invalidate++; },
  });
  return { owner, snapshots, cooks, plans, gpu };
}
async function activate(g, source) {
  g.owner.request(demand(source)); await g.owner.whenIdle();
  assert.equal(g.owner.publish(), false); await g.owner.whenIdle();
  assert.equal(g.owner.publish(), true); await g.owner.whenIdle();
  assert.equal(g.owner.getStatus().state, 'active');
}
const request = (g, source, x = 0, extra = {}) => g.owner.requestPlan(demand(source, { views: views(x), ...extra }));

test('primary geometry upgrades the same view through the shared plan slot without GPU publication', async () => {
  const g = setup({ plan: input => ({ ...planned(input), ...(input.primaryGeometry ? { kind: 'air-primary-planet-cover' } : {}) }) });
  const source = {}; await activate(g, source); const before = { ...g.gpu };
  request(g, source); await g.owner.whenIdle();
  assert.equal(request(g, source, 0, { primaryGeometry: true }), true); assert.equal(g.owner.getPlan(), null);
  await g.owner.whenIdle(); assert.equal(g.owner.getPlan().kind, 'air-primary-planet-cover');
  assert.deepEqual(g.plans.map(p => p.input.primaryGeometry), [false, true]);
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 1);
  assert.equal(request(g, source, 0, { primaryGeometry: true }), false); assert.equal(g.owner.publish(), false);
  assert.deepEqual(g.gpu, before);
  assert.throws(() => request(g, source, 0, { primaryGeometry: 'true' }), /mode/);
  await g.owner.dispose();
});

test('primary geometry demand cannot accept a metadata-only result', async () => {
  const g = setup(), source = {}; await activate(g, source); const before = { ...g.gpu };
  request(g, source, 0, { primaryGeometry: true }); await g.owner.whenIdle();
  assert.equal(g.owner.getPlan(), null); assert.equal(g.owner.getPlanStatus().state, 'error');
  assert.equal(g.owner.getStatus().state, 'active'); assert.deepEqual(g.gpu, before);
  await g.owner.dispose();
});

test('A/B/C plans coalesce to latest without overlap or GPU publication; canonical cover stays active', async () => {
  const first = deferred(), g = setup({ plan: input => g.plans.length === 1 ? first.promise : planned(input) });
  const source = {}; await activate(g, source);
  const gpuBefore = { ...g.gpu }, activeBefore = g.owner.getStatus();
  assert.equal(request(g, source, 1), true); await flush();
  assert.equal(request(g, source, 2), true); assert.equal(request(g, source, 3), true); await flush();
  assert.equal(g.plans.length, 1); assert.equal(g.plans[0].options.signal.aborted, true);
  assert.equal(g.owner.getPlan(), null); assert.equal(g.owner.getStatus().activeGeneration, activeBefore.activeGeneration);
  first.resolve(planned(g.plans[0].input)); await g.owner.whenIdle();
  assert.deepEqual(g.plans.map(p => p.input.views[0].position.x), [1, 3]);
  assert.equal(g.owner.getPlan().views[0].position.x, 3);
  assert.equal(g.owner.getPlanStatus().state, 'ready');
  assert.equal(g.owner.getPlanStatus().revision, 3);
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 1);
  assert.equal(g.plans[1].input.source, g.cooks[0].input.source);
  assert.equal(request(g, source, 3), false); assert.equal(g.owner.publish(), false);
  assert.deepEqual(g.gpu, gpuBefore); assert.equal(g.owner.getStatus().state, 'active');
  await g.owner.dispose();
});

test('initial deferred snapshot and cook own the same slot as latest plan', async () => {
  const snapshot = deferred(), cook = deferred(), captured = {}, source = {};
  const g = setup({ snapshot: () => snapshot.promise, cook: () => cook.promise });
  g.owner.request(demand(source)); await flush();
  request(g, source, 1); request(g, source, 2); request(g, source, 3); await flush();
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 0); assert.equal(g.plans.length, 0);
  assert.equal(g.snapshots[0].options.signal.aborted, false);
  snapshot.resolve(captured); await flush();
  assert.equal(g.cooks.length, 1); assert.equal(g.plans.length, 0);
  assert.equal(g.cooks[0].options.signal.aborted, false);
  cook.resolve(cooked(g.cooks[0].input)); await g.owner.whenIdle();
  assert.equal(g.plans.length, 1); assert.equal(g.plans[0].input.views[0].position.x, 3);
  assert.equal(g.plans[0].input.source, captured); assert.equal(g.snapshots.length, 1);
  assert.equal(g.gpu.prepare, 0); assert.equal(g.owner.getStatus().state, 'ready');
  await g.owner.dispose();
});

test('accepted views are detached deeply frozen snapshots before asynchronous plan starts', async () => {
  const snapshot = deferred(), g = setup({ snapshot: () => snapshot.promise }), source = {};
  g.owner.request(demand(source)); await flush();
  const inputViews = views(42);
  request(g, source, 0, { views: inputViews, pixelError: 1.5, maxLevel: 12 });
  inputViews[0].position.x = 99; inputViews[0].forward.z = 1; inputViews[0].height = 1;
  inputViews.push(views(100)[0]);
  snapshot.resolve({}); await g.owner.whenIdle();
  const input = g.plans[0].input;
  assert.deepEqual(input.views, views(42));
  for (const object of [input.views, input.views[0], input.views[0].position, input.views[0].forward]) assert.ok(Object.isFrozen(object));
  assert.equal(input.pixelError, 1.5); assert.equal(input.maxLevel, 12);
  await g.owner.dispose();
});

test('source change drains old plan, discards its result and rejects non-current plan sources', async () => {
  const late = deferred(), g = setup({ plan: () => late.promise }), a = {}, b = {};
  await activate(g, a); request(g, a); await flush();
  g.owner.request(demand(b));
  assert.throws(() => request(g, a), /current scene source/);
  assert.throws(() => request(g, b, 0, { radius: 6371001 }), /current scene source/);
  assert.equal(g.plans[0].options.signal.aborted, true); assert.equal(g.owner.getPlan(), null);
  await flush(); assert.equal(g.cooks.length, 1); assert.equal(g.snapshots.length, 1);
  late.resolve(planned(g.plans[0].input)); await g.owner.whenIdle();
  assert.equal(g.cooks.length, 2); assert.deepEqual(g.snapshots.map(s => s.source), [a, b]);
  assert.equal(g.owner.getPlan(), null); assert.equal(g.owner.getPlanStatus().state, 'idle');
  assert.equal(g.owner.getStatus().state, 'ready'); await g.owner.dispose();
});

test('source lease drains and retires plans without invalidating canonical cohort; release captures fresh source', async () => {
  const late = deferred(), g = setup({ plan: input => g.plans.length === 1 ? late.promise : planned(input) }), source = {};
  await activate(g, source); const before = { ...g.gpu };
  request(g, source); await flush(); request(g, source, 1);
  const lease = g.owner.acquireSource();
  assert.equal(g.owner.acquireSource(), null); assert.equal(g.owner.getPlanStatus().state, 'source-preparing');
  assert.equal(request(g, source, 2), false); assert.equal(g.owner.getStatus().serving, true);
  assert.equal(g.plans[0].options.signal.aborted, true); assert.deepEqual(g.gpu, before);
  let drained = false; const drain = lease.whenIdle().then(() => { drained = true; });
  await flush(); assert.equal(drained, false);
  late.resolve(planned(g.plans[0].input)); await drain;
  assert.equal(g.owner.getPlan(), null); assert.equal(g.plans.length, 1);
  lease.dispose(); assert.equal(g.owner.getStatus().state, 'active');
  request(g, source, 3); await g.owner.whenIdle();
  assert.equal(g.snapshots.length, 2); assert.equal(g.plans.length, 2); assert.deepEqual(g.gpu, before);
  await g.owner.dispose();
});

test('failure requires explicit retry with fresh snapshot and preserves active GPU cover', async () => {
  const failure = Error('plan failed'), g = setup({ plan: input => g.plans.length === 1 ? Promise.reject(failure) : planned(input) }), source = {};
  await activate(g, source); const before = { ...g.gpu };
  request(g, source); await g.owner.whenIdle();
  assert.equal(g.owner.getPlanStatus().state, 'error'); assert.equal(g.owner.getPlanStatus().error, failure);
  assert.equal(g.owner.getPlan(), null); assert.equal(request(g, source), false);
  await flush(); assert.equal(g.plans.length, 1); assert.equal(g.owner.getStatus().state, 'active');
  assert.equal(g.owner.retryPlan(), true); assert.equal(g.owner.retryPlan(), false); await g.owner.whenIdle();
  assert.equal(g.owner.getPlanStatus().state, 'ready'); assert.equal(g.snapshots.length, 2);
  assert.notEqual(g.plans[0].input.source, g.plans[1].input.source);
  assert.equal(g.plans[0].input.generation, g.plans[1].input.generation);
  assert.equal(g.owner.publish(), false); assert.deepEqual(g.gpu, before); await g.owner.dispose();
});

test('falsy plan rejections are explicit failures and remain retryable', async t => {
  for (const failure of [null, undefined, false, 0, '']) {
    await t.test(`rejection ${JSON.stringify(failure)}`, async () => {
      const g = setup({ plan: input => g.plans.length === 1 ? Promise.reject(failure) : planned(input) }), source = {};
      await activate(g, source); const before = { ...g.gpu };
      request(g, source); await g.owner.whenIdle();
      try {
        assert.equal(g.owner.getPlanStatus().state, 'error', `rejection ${String(failure)} must not become idle`);
        assert.equal(g.owner.getPlanStatus().error, failure);
        assert.equal(request(g, source), false);
        assert.equal(g.owner.retryPlan(), true); assert.equal(g.owner.retryPlan(), false);
        await g.owner.whenIdle();
        assert.equal(g.owner.getPlanStatus().state, 'ready'); assert.equal(g.snapshots.length, 2);
        assert.notEqual(g.plans[0].input.source, g.plans[1].input.source);
        assert.equal(g.owner.getStatus().state, 'active'); assert.deepEqual(g.gpu, before);
      } finally { await g.owner.dispose(); }
    });
  }
});

test('superseded same-source plan snapshot is reused after drain rather than captured twice', async () => {
  const late = deferred(), source = {}, g = setup({ snapshot: () => g.snapshots.length === 2 ? late.promise : {} });
  await activate(g, source);
  const lease = g.owner.acquireSource(); await lease.whenIdle(); lease.dispose();
  request(g, source, 1); await flush();
  assert.equal(g.snapshots.length, 2); request(g, source, 2); request(g, source, 3); await flush();
  assert.equal(g.snapshots.length, 2); assert.equal(g.plans.length, 0);
  const captured = {}; late.resolve(captured); await g.owner.whenIdle();
  try {
    assert.equal(g.snapshots.length, 2, 'latest metadata must reuse the drained same-source snapshot');
    assert.equal(g.plans.length, 1); assert.equal(g.plans[0].input.source, captured);
  } finally { await g.owner.dispose(); }
});

test('dispose aborts and drains noncooperative plan without starting pending plan or GPU work', async () => {
  const late = deferred(), g = setup({ plan: () => late.promise }), source = {};
  g.owner.request(demand(source)); await g.owner.whenIdle(); request(g, source); await flush(); request(g, source, 1);
  const done = g.owner.dispose(); assert.equal(g.owner.dispose(), done);
  let settled = false; done.then(() => { settled = true; }); await flush(); assert.equal(settled, false);
  assert.equal(g.plans[0].options.signal.aborted, true); late.reject(Error('retired failure')); await done;
  assert.equal(g.plans.length, 1); assert.equal(g.owner.getPlan(), null);
  assert.equal(g.owner.getPlanStatus().state, 'closed'); assert.equal(g.owner.retryPlan(), false);
  assert.equal(g.owner.publish(), false); assert.equal(g.gpu.prepare, 0);
  assert.throws(() => request(g, source), /unavailable/);
});

test('planning rejects invalid result identity without GPU admission', async () => {
  for (const patch of [{ generation: 'wrong' }, { radius: 1 }, { gpuAdmitted: true }, { gpuAdmitted: undefined },
    { visibilityCertified: true }, { visibilityCertified: undefined }, { normalsCertified: true }, { normalsCertified: undefined }]) {
    const g = setup({ plan: input => ({ ...planned(input), ...patch }) }), source = {};
    g.owner.request(demand(source)); await g.owner.whenIdle(); request(g, source); await g.owner.whenIdle();
    assert.equal(g.owner.getPlanStatus().state, 'error'); assert.match(g.owner.getPlanStatus().error.message, /identity/);
    assert.equal(g.owner.getPlan(), null); assert.equal(g.gpu.prepare, 0); await g.owner.dispose();
  }
});

test('late rejected obsolete plan cannot poison latest plan or its source cache', async () => {
  const late = deferred(), source = {}, g = setup({ plan: input => g.plans.length === 1 ? late.promise : planned(input) });
  await activate(g, source); request(g, source, 1); await flush(); request(g, source, 2);
  late.reject(Error('obsolete')); await g.owner.whenIdle();
  assert.equal(g.owner.getPlanStatus().state, 'ready'); assert.equal(g.owner.getPlanStatus().error, null);
  assert.equal(g.owner.getPlan().views[0].position.x, 2); assert.equal(g.snapshots.length, 1);
  assert.equal(g.owner.retryPlan(), false); await g.owner.dispose();
});

test('dispose also drains a plan snapshot and never starts its pending successor', async () => {
  const late = deferred(), source = {}, g = setup({ snapshot: () => g.snapshots.length === 2 ? late.promise : {} });
  await activate(g, source);
  const lease = g.owner.acquireSource(); await lease.whenIdle(); lease.dispose();
  request(g, source, 1); await flush(); request(g, source, 2);
  const done = g.owner.dispose(); let settled = false; done.then(() => { settled = true; });
  await flush(); assert.equal(settled, false); assert.equal(g.snapshots[1].options.signal.aborted, true);
  late.resolve({}); await done;
  assert.equal(g.snapshots.length, 2); assert.equal(g.plans.length, 0);
  assert.equal(g.owner.getPlan(), null); assert.equal(g.owner.getPlanStatus().state, 'closed');
});

test('optional port and invalid planning metadata reject without worker work', async () => {
  const ports = { snapshot() {}, cook() {}, prepareGpu() {}, invalidate() {} };
  assert.throws(() => create({ ...ports, plan: null }), /planning port/);
  const without = create(ports);
  assert.equal(without.getPlanStatus().state, 'unavailable'); assert.equal(without.retryPlan(), false);
  assert.throws(() => without.requestPlan(demand({}, { views: views() })), /unavailable/); await without.dispose();
  const g = setup(), source = {};
  assert.throws(() => request(g, source), /current scene source/);
  await activate(g, source);
  for (const extra of [{ views: [] }, { pixelError: 0 }, { pixelError: Infinity }, { pixelError: 33 },
    { maxLevel: -1 }, { maxLevel: 31 }, { maxLevel: 1.5 }]) assert.throws(() => request(g, source, 0, extra));
  assert.equal(g.plans.length, 0); assert.equal(g.snapshots.length, 1);
  assert.equal(g.owner.getPlanStatus().state, 'idle'); await g.owner.dispose();
});
