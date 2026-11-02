import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createPlanetMeshScenePort as create } from '../env/browser/planet-mesh-scene-port.mjs';
import { snapshotMeshReliefSource, restoreMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { prepareGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { createPlanetScreenErrorPlan } from '../engine/terrain/planet-screen-error.mjs';
import { createPlanetMeshCover } from '../engine/terrain/planet-mesh-cover.mjs';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';

const radius = 6371000;
const source = () => snapshotMeshReliefSource(decodeGlobalRelief(encodeGlobalRelief(4, 2,
  new Float32Array(8))), { radius });
const view = (extra = {}) => ({ position: { x: 0, y: 0, z: radius + 200000 },
  forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60, ...extra });
const request = (snapshot = source(), generation = 'screen-1', extra = {}) =>
  ({ source: snapshot, radius, generation, views: [view()], ...extra });
const cookRequest = snapshot => ({ source: snapshot, radius, generation: 'cook-1',
  refine: [], cells: 2, maxLeaves: 32 });
const workerBody = readFileSync(new URL('../env/browser/planet-mesh-scene-worker.mjs', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '');

function transport() {
  const workers = [];
  function createWorker() {
    const listeners = {}, posts = [], replies = [];
    const stats = { restores: 0, snapshots: 0, bounds: 0, plans: 0, cooks: 0 };
    let workerHandler;
    const worker = { posts, replies, stats, terminated: 0,
      addEventListener(type, callback) { (listeners[type] ??= []).push(callback); },
      emit(type, event) { for (const fn of listeners[type] ?? []) fn(event); },
      postMessage(message, transfers) {
        const lengths = transfers.map(buffer => buffer.byteLength);
        const received = structuredClone(message, { transfer: transfers });
        posts.push({ received, lengths, transferred: transfers });
      },
      terminate() { this.terminated++; },
      run(index = posts.length - 1) { workerHandler({ data: posts[index].received }); },
      deliver(index = replies.length - 1, mutate = message => message) {
        worker.emit('message', { data: mutate(structuredClone(replies[index])) });
      },
    };
    const scope = { self: {
      addEventListener(type, fn) { assert.equal(type, 'message'); workerHandler = fn; },
      postMessage(message, transfers = []) {
        replies.push(structuredClone(message, { transfer: transfers }));
      },
    },
    restoreMeshReliefSource(...args) { stats.restores++; return restoreMeshReliefSource(...args); },
    snapshotMeshReliefSource(...args) { stats.snapshots++; return snapshotMeshReliefSource(...args); },
    prepareGeographicSectorHeightBounds(...args) { stats.bounds++; return prepareGeographicSectorHeightBounds(...args); },
    createPlanetScreenErrorPlan(...args) { stats.plans++; return createPlanetScreenErrorPlan(...args); },
    createPlanetMeshCover(...args) { stats.cooks++; return createPlanetMeshCover(...args); },
    createPlanetMeshRayScene };
    vm.runInNewContext(workerBody, scope);
    workers.push(worker);
    return worker;
  }
  return { workers, createWorker };
}
async function flush() { for (let i = 0; i < 4; i++) await Promise.resolve(); }
function observe(promise) {
  let settled = false;
  promise.then(() => { settled = true; }, () => { settled = true; });
  return () => settled;
}

test('real worker plans default 16-cell/512-leaf 200km view and transfers source only once', async t => {
  const transportState = transport(), port = create(transportState);
  t.after(() => port.dispose());
  const snapshot = source(), saved = structuredClone(snapshot), input = request(snapshot);
  const pending = port.plan(input), worker = transportState.workers[0];
  assert.equal(worker.posts[0].received.request.operation, 'screen-plan');
  assert.deepEqual(worker.posts[0].lengths, [saved.source.bytes.byteLength]);
  assert.equal(snapshot.source.bytes.byteLength, 0);
  assert.ok(worker.posts[0].transferred.every(buffer => buffer.byteLength === 0));
  worker.run(); worker.deliver();
  const actual = await pending;
  const expected = createPlanetScreenErrorPlan({
    source: prepareGeographicSectorHeightBounds({ snapshot: saved, generation: input.generation }), views: input.views,
  });
  assert.deepEqual(actual, structuredClone(expected));
  assert.ok(Object.isFrozen(actual));
  assert.equal(actual.cells, 16); assert.equal(actual.pixelError, .75);
  assert.ok(actual.plan.cells.length >= 6 && actual.plan.cells.length <= 512);
  assert.ok(actual.maximumPixelError <= .75);
  for (const field of ['gpuAdmitted', 'visibilityCertified', 'normalsCertified']) assert.equal(actual[field], false);
  const views = [view({ position: { x: radius + 200000, y: 0, z: 0 }, forward: { x: -1, y: 0, z: 0 } })];
  const next = port.plan(request(snapshot, input.generation, { views }));
  assert.equal(worker.posts[1].received.request.source, undefined);
  assert.deepEqual(worker.posts[1].lengths, []);
  assert.equal(worker.posts[1].received.request.sourceId, worker.posts[0].received.request.sourceId);
  worker.run(); worker.deliver();
  assert.deepEqual(await next, structuredClone(createPlanetScreenErrorPlan({
    source: prepareGeographicSectorHeightBounds({ snapshot: saved, generation: input.generation }), views,
  })));
  assert.deepEqual(worker.stats, { restores: 1, snapshots: 1, bounds: 1, plans: 2, cooks: 0 });
  const changedGeneration = port.plan(request(snapshot, 'screen-2'));
  assert.deepEqual(worker.posts[2].lengths, []);
  worker.run(); worker.deliver(); assert.equal((await changedGeneration).generation, 'screen-2');
  assert.equal(worker.stats.restores, 1); assert.equal(worker.stats.bounds, 2);
});

test('cook and plan share one actual in-flight slot and resident source in both directions', async t => {
  for (const firstOperation of ['cook', 'plan']) {
    const state = transport(), port = create(state), snapshot = source();
    t.after(() => port.dispose());
    const pending = port[firstOperation](firstOperation === 'cook' ? cookRequest(snapshot) : request(snapshot));
    const worker = state.workers[0];
    for (const operation of ['cook', 'plan']) {
      await assert.rejects(port[operation](operation === 'cook' ? cookRequest(snapshot) : request(snapshot)), /unavailable/);
    }
    assert.equal(worker.posts.length, 1);
    worker.run();
    await assert.rejects(port.plan(request(snapshot)), /unavailable/, 'computed but undelivered work still owns slot');
    worker.deliver(); await pending;
    const nextOperation = firstOperation === 'cook' ? 'plan' : 'cook';
    const next = port[nextOperation](nextOperation === 'cook' ? cookRequest(snapshot) : request(snapshot));
    assert.equal(state.workers.length, 1);
    assert.deepEqual(worker.posts[1].lengths, []);
    assert.equal(worker.posts[1].received.request.source, undefined);
    worker.run(); worker.deliver(); await next;
    assert.equal(worker.stats.restores, 1);
    assert.equal(worker.stats.plans, 1); assert.equal(worker.stats.cooks, 1);
  }
});

test('abort drains actual planning, ignores wrong and stale ids, then reuses detached resident source', async t => {
  const state = transport(), port = create(state), snapshot = source(), controller = new AbortController();
  t.after(() => port.dispose());
  const pending = port.plan(request(snapshot), { signal: controller.signal }), worker = state.workers[0];
  const rejected = assert.rejects(pending, error => error.name === 'AbortError'), settled = observe(pending);
  controller.abort(); await flush(); assert.equal(settled(), false);
  worker.emit('message', { data: { id: worker.posts[0].received.id + 1, error: 'wrong id' } });
  await flush(); assert.equal(settled(), false);
  await assert.rejects(port.cook(cookRequest(snapshot)), /unavailable/);
  await assert.rejects(port.plan(request(snapshot)), /unavailable/);
  worker.run(); assert.equal(worker.stats.plans, 1);
  await flush(); assert.equal(settled(), false);
  worker.deliver(); await rejected;
  const next = port.plan(request(snapshot, 'after-abort')), nextSettled = observe(next);
  assert.deepEqual(worker.posts[1].lengths, []);
  assert.ok(worker.posts[1].received.id > worker.posts[0].received.id);
  worker.deliver(0); await flush(); assert.equal(nextSettled(), false);
  await assert.rejects(port.plan(request(snapshot)), /unavailable/);
  worker.run(); worker.deliver(); assert.equal((await next).generation, 'after-abort');
  assert.equal(worker.stats.restores, 1); assert.equal(worker.stats.plans, 2);
});

test('pre-aborted plan creates no worker or transferred buffers', async () => {
  const state = transport(), port = create(state), snapshot = source(), controller = new AbortController();
  controller.abort();
  await assert.rejects(port.plan(request(snapshot), { signal: controller.signal }), error => error.name === 'AbortError');
  assert.equal(state.workers.length, 0); assert.ok(snapshot.source.bytes.byteLength > 0);
  port.dispose();
});

test('worker failures retire residency and old instance cannot settle a new plan', async t => {
  for (const type of ['error', 'messageerror']) {
    const state = transport(), port = create(state);
    t.after(() => port.dispose());
    const pending = port.plan(request()), rejected = assert.rejects(pending, /worker failed/), old = state.workers[0];
    old.run(); old.emit(type, { message: 'injected failure' }); await rejected;
    assert.equal(old.terminated, 1);
    const next = port.plan(request(source(), 'replacement')), settled = observe(next), current = state.workers[1];
    assert.ok(current.posts[0].received.request.source);
    old.deliver(0, message => ({ ...message, id: current.posts[0].received.id }));
    await flush(); assert.equal(settled(), false);
    current.run(); current.deliver(); assert.equal((await next).generation, 'replacement');
  }
});

test('dispose terminates once, rejects active plan, ignores late work and closes both operations', async () => {
  const state = transport(), port = create(state), pending = port.plan(request());
  const rejected = assert.rejects(pending, /disposed/), worker = state.workers[0];
  worker.run(); port.dispose(); port.dispose(); await rejected;
  assert.equal(worker.terminated, 1);
  worker.deliver();
  await assert.rejects(port.plan(request()), /unavailable/);
  await assert.rejects(port.cook(cookRequest(source())), /unavailable/);
  assert.equal(state.workers.length, 1); assert.equal(worker.posts.length, 1);
});

test('malformed screen-plan output identity and budget fields reject rather than publish', async t => {
  const state = transport(), port = create(state), snapshot = source();
  t.after(() => port.dispose());
  const initial = port.plan(request(snapshot)), worker = state.workers[0];
  worker.run(); worker.deliver(); const valid = await initial;
  const mutations = [
    ['missing packet', () => undefined],
    ['generation', p => ({ ...p, generation: 'foreign' })],
    ['radius', p => ({ ...p, radius: radius + 1 })],
    ['cells', p => ({ ...p, cells: 8 })],
    ['pixelError', p => ({ ...p, pixelError: 1 })],
    ['over budget', p => ({ ...p, maximumPixelError: .750001 })],
    ['negative error', p => ({ ...p, maximumPixelError: -1 })],
    ['nonfinite error', p => ({ ...p, maximumPixelError: NaN })],
    ['GPU admission', p => ({ ...p, gpuAdmitted: true })],
    ['visibility admission', p => ({ ...p, visibilityCertified: true })],
    ['normal admission', p => ({ ...p, normalsCertified: true })],
    ['missing cover', p => ({ ...p, plan: null })],
    ['nonarray cells', p => ({ ...p, plan: { ...p.plan, cells: {} } })],
    ['partial cover', p => ({ ...p, plan: { ...p.plan, cells: p.plan.cells.slice(0, 5) } })],
    ['leaf overflow', p => ({ ...p, plan: { ...p.plan, cells: Array(513).fill(p.plan.cells[0]) }, assessments: Array(513).fill(p.assessments[0]) })],
    ['nonarray assessments', p => ({ ...p, assessments: {} })],
    ['assessment count', p => ({ ...p, assessments: p.assessments.slice(1) })],
  ];
  // Mutate a genuine worker result at the message boundary, not a toy planner.
  for (const [label, mutate] of mutations) {
    const pending = port.plan(request(snapshot));
    const rejected = assert.rejects(pending, /identity\/budget/, label);
    worker.emit('message', { data: { id: worker.posts.at(-1).received.id,
      viewKey: JSON.stringify(worker.posts.at(-1).received.request.views), plan: mutate(structuredClone(valid)) } });
    await rejected;
  }
  const recovered = port.plan(request(snapshot));
  worker.run(); worker.deliver(); await recovered;
});

test('missing and wrong view keys reject genuine results without losing detached source residency', async t => {
  const state = transport(), port = create(state), snapshot = source();
  t.after(() => port.dispose());
  for (const kind of ['missing', 'wrong']) {
    const pending = port.plan(request(snapshot)), worker = state.workers[0];
    const rejected = assert.rejects(pending, /view identity/);
    worker.run();
    worker.deliver(undefined, message => {
      assert.equal(message.viewKey, JSON.stringify(worker.posts.at(-1).received.request.views));
      if (kind === 'missing') delete message.viewKey;
      else message.viewKey = JSON.stringify([view({ width: 640 })]);
      return message;
    });
    await rejected;
  }
  const next = port.plan(request(snapshot, 'after-view-rejection')), worker = state.workers[0];
  assert.equal(state.workers.length, 1);
  assert.equal(snapshot.source.bytes.byteLength, 0);
  assert.ok(worker.posts.slice(1).every(post => post.lengths.length === 0 && post.received.request.source === undefined));
  worker.run(); worker.deliver();
  assert.equal((await next).generation, 'after-view-rejection');
  assert.equal(worker.stats.restores, 1); assert.equal(worker.stats.plans, 3);
});

test('actual planner budget failure returns no partial plan and explicit fresh-source retry succeeds', async t => {
  const state = transport(), port = create(state);
  t.after(() => port.dispose());
  const pending = port.plan(request(source(), 'too-small', { maxLeaves: 6 }));
  const rejected = assert.rejects(pending, /budget/), worker = state.workers[0];
  worker.run(); assert.equal(worker.replies[0].plan, undefined);
  assert.equal(typeof worker.replies[0].error, 'string');
  worker.deliver(); await rejected;
  const next = port.plan(request(source(), 'retry'));
  assert.ok(worker.posts[1].received.request.source);
  worker.run(); worker.deliver(); assert.equal((await next).generation, 'retry');
  assert.equal(worker.stats.restores, 2); assert.equal(worker.stats.plans, 2);
});

test('unsolicited replies while idle never access a missing active job', async t => {
  const state = transport(), port = create(state);
  t.after(() => port.dispose());
  const pending = port.plan(request()), worker = state.workers[0];
  worker.run(); worker.deliver(); await pending;
  for (const data of [undefined, {}, { id: worker.posts[0].received.id }, { id: undefined, error: 'unsolicited' }])
    assert.doesNotThrow(() => worker.emit('message', { data }));
});
