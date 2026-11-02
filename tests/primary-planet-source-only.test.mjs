import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createPlanetMeshSceneResidency } from '../engine/terrain/planet-mesh-scene-residency.mjs';
import { createBrowserPlanetMeshScene } from '../env/browser/planet-mesh-scene-port.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { snapshotMeshReliefSource, restoreMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';
import { prepareGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { createPlanetScreenErrorPlan } from '../engine/terrain/planet-screen-error.mjs';
import { createOwnedPrimaryPlanetCover } from '../engine/terrain/planet-screen-error-cover.mjs';
import { packPrimaryPlanetCover } from '../engine/terrain/primary-planet-cover-packet.mjs';

const radius = 6371000;
const views = (x = 0) => [{ position: { x, y: 0, z: radius + 200000 },
  forward: { x: 0, y: 0, z: -1 }, width: 20, height: 12, verticalFovDegrees: 60 }];
const demand = (source, extra = {}) => ({ source, radius, cells: 2, maxLeaves: 512, ...extra });
const planDemand = (source, x = 0) => demand(source, { views: views(x), primaryGeometry: true });
const planned = input => ({ kind: 'air-primary-planet-cover', generation: input.generation,
  radius: input.radius, gpuAdmitted: false, visibilityCertified: false, normalsCertified: false, views: input.views });
const cooked = input => ({ generation: input.generation, radius: input.radius, frame() {} });
async function flush() { for (let i = 0; i < 16; i++) await Promise.resolve(); }
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}
function setup(overrides = {}) {
  const snapshots = [], cooks = [], plans = [], gpu = [];
  const owner = createPlanetMeshSceneResidency({
    snapshot(source, options) {
      snapshots.push({ source, options });
      return overrides.snapshot ? overrides.snapshot(source, options) : { captured: source };
    },
    cook(input, options) { cooks.push({ input, options }); return cooked(input); },
    plan(input, options) {
      plans.push({ input, options });
      return overrides.plan ? overrides.plan(input, options) : planned(input);
    },
    prepareGpu() { gpu.push('prepare'); return { commit() {}, rollback() {}, dispose() {} }; },
    invalidate() { gpu.push('invalidate'); },
  });
  return { owner, snapshots, cooks, plans, gpu };
}

test('source-only accepts a generation without snapshot/cook and plans lazily without universal publication', async t => {
  const g = setup(), source = {};
  t.after(() => g.owner.dispose());
  assert.equal(g.owner.requestSource(demand(source)), true);
  const generation = g.owner.getStatus().generation;
  assert.ok(generation);
  assert.equal(g.owner.requestSource(demand(source)), false);
  await g.owner.whenIdle();
  assert.equal(g.snapshots.length, 0); assert.equal(g.cooks.length, 0); assert.equal(g.plans.length, 0);
  assert.equal(g.owner.publish(), false);
  assert.equal(g.owner.requestPlan(planDemand(source)), true);
  await g.owner.whenIdle();
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 0); assert.equal(g.plans.length, 1);
  assert.equal(g.plans[0].input.generation, generation);
  assert.equal(g.owner.getPlan().kind, 'air-primary-planet-cover');
  assert.equal(g.owner.getStatus().activeGeneration, null);
  assert.equal(g.owner.publish(), false);
  await g.owner.whenIdle();
  assert.deepEqual(g.gpu, ['invalidate']);
});

test('source-only plan A/B/C uses one slot and reuses the same captured source', async t => {
  const late = deferred(), g = setup({ plan: input => g.plans.length === 1 ? late.promise : planned(input) });
  t.after(() => g.owner.dispose());
  const source = {};
  g.owner.requestSource(demand(source)); g.owner.requestPlan(planDemand(source, 1)); await flush();
  g.owner.requestPlan(planDemand(source, 2)); g.owner.requestPlan(planDemand(source, 3)); await flush();
  assert.equal(g.plans.length, 1); assert.equal(g.plans[0].options.signal.aborted, true);
  assert.equal(g.owner.getPlan(), null);
  late.resolve(planned(g.plans[0].input)); await g.owner.whenIdle();
  assert.deepEqual(g.plans.map(p => p.input.views[0].position.x), [1, 3]);
  assert.equal(g.snapshots.length, 1); assert.equal(g.cooks.length, 0);
  assert.equal(g.plans[0].input.source, g.plans[1].input.source);
  assert.equal(g.owner.getPlan().views[0].position.x, 3);
});

test('source changes retire and drain old plans; only latest source gets captured', async t => {
  const late = deferred(), g = setup({ plan: input => g.plans.length === 1 ? late.promise : planned(input) });
  t.after(() => g.owner.dispose());
  const a = {}, b = {}, c = {};
  g.owner.requestSource(demand(a)); g.owner.requestPlan(planDemand(a)); await flush();
  const oldGeneration = g.owner.getStatus().generation;
  g.owner.requestSource(demand(b)); g.owner.requestPlan(planDemand(b));
  g.owner.requestSource(demand(c)); g.owner.requestPlan(planDemand(c)); await flush();
  assert.equal(g.plans[0].options.signal.aborted, true);
  assert.equal(g.plans.length, 1); assert.equal(g.snapshots.length, 1);
  assert.equal(g.owner.getPlan(), null);
  assert.throws(() => g.owner.requestPlan(planDemand(a)), /current scene source/);
  late.resolve(planned(g.plans[0].input)); await g.owner.whenIdle();
  assert.deepEqual(g.snapshots.map(s => s.source), [a, c]);
  assert.equal(g.plans.length, 2); assert.equal(g.cooks.length, 0);
  assert.notEqual(g.owner.getPlan().generation, oldGeneration);
  assert.equal(g.owner.getPlan().generation, g.owner.getStatus().generation);
  assert.equal(g.owner.publish(), false);
});

test('normal request after source-only same source really cooks and source-only retires an active cover', async t => {
  const g = setup(), source = {};
  t.after(() => g.owner.dispose());
  g.owner.requestSource(demand(source)); g.owner.requestPlan(planDemand(source)); await g.owner.whenIdle();
  const sourceGeneration = g.owner.getStatus().generation;
  assert.equal(g.owner.request(demand(source)), true);
  await g.owner.whenIdle();
  assert.equal(g.cooks.length, 1); assert.equal(g.snapshots.length, 1);
  assert.notEqual(g.cooks[0].input.generation, sourceGeneration);
  assert.equal(g.owner.getPlan(), null);
  assert.equal(g.owner.publish(), false); await g.owner.whenIdle();
  assert.equal(g.owner.publish(), true); await g.owner.whenIdle();
  assert.equal(g.owner.getStatus().serving, true);
  assert.equal(g.owner.requestSource(demand({})), true);
  await g.owner.whenIdle();
  assert.equal(g.owner.getStatus().serving, false); assert.equal(g.owner.publish(), false);
  assert.equal(g.cooks.length, 1);
});

test('disposal drains a source-only snapshot, cancels pending successor and remains closed', async () => {
  const late = deferred(), g = setup({ snapshot: () => late.promise }), source = {};
  g.owner.requestSource(demand(source)); g.owner.requestPlan(planDemand(source)); await flush();
  g.owner.requestPlan(planDemand(source, 1));
  const done = g.owner.dispose(); assert.equal(g.owner.dispose(), done);
  let settled = false; done.then(() => { settled = true; }); await flush();
  assert.equal(settled, false); assert.equal(g.snapshots[0].options.signal.aborted, true);
  late.resolve({}); await done;
  assert.equal(g.plans.length, 0); assert.equal(g.cooks.length, 0);
  assert.equal(g.owner.getPlanStatus().state, 'closed'); assert.equal(g.owner.publish(), false);
  assert.throws(() => g.owner.requestSource(demand(source)), /closed/);
  assert.throws(() => g.owner.requestPlan(planDemand(source)), /unavailable/);
});

function transport() {
  const workers = [];
  const body = readFileSync(new URL('../env/browser/planet-mesh-scene-worker.mjs', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '');
  return { workers, createWorker() {
    const listeners = {}, posts = [];
    let handler;
    const worker = { posts, terminated: 0,
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      postMessage(message, transfers) { posts.push(structuredClone(message, { transfer: transfers })); },
      terminate() { this.terminated++; },
      run(index = posts.length - 1) { handler({ data: posts[index] }); },
      emit(message) { for (const fn of listeners.message ?? []) fn({ data: message }); },
    };
    vm.runInNewContext(body, { self: {
      addEventListener(type, fn) { assert.equal(type, 'message'); handler = fn; },
      postMessage(message, transfers = []) { worker.emit(structuredClone(message, { transfer: transfers })); },
    }, restoreMeshReliefSource, snapshotMeshReliefSource, prepareGeographicSectorHeightBounds,
    createPlanetScreenErrorPlan, createOwnedPrimaryPlanetCover, packPrimaryPlanetCover,
    createPlanetMeshCover() { assert.fail('primary-only facade must never cook a universal cover'); }, createPlanetMeshRayScene });
    workers.push(worker); return worker;
  } };
}
const accepted = () => ({ relief: decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8))) });
function browserSetup() {
  const transportPort = transport(), reliefCalls = [], transaction = { commit() {}, rollback() {}, dispose() {} };
  const owner = createBrowserPlanetMeshScene({ primaryOnly: true, createWorker: transportPort.createWorker, rhi: {
    prepareGlobalRelief(...args) { reliefCalls.push(args); return transaction; },
    preparePlanetMeshScene() { assert.fail('universal geometry publication'); },
    preparePlanetReliefScene() { assert.fail('joined universal geometry publication'); },
    invalidatePlanetMeshScene() { assert.fail('primary facade must not invalidate universal geometry'); },
  } });
  return { owner, ...transportPort, reliefCalls, transaction };
}

test('real browser facade delegates relief directly and lazily prepares primary covers in one worker', async t => {
  const g = browserSetup(), source = accepted();
  t.after(() => g.owner.dispose());
  const packet = {}, options = { signal: new AbortController().signal };
  assert.equal(g.owner.prepareRelief(packet, options), g.transaction);
  assert.equal(g.reliefCalls.length, 1);
  assert.equal(g.reliefCalls[0][0], packet); assert.equal(g.reliefCalls[0][1], options);
  assert.equal(g.owner.request(demand(source)), true); await g.owner.whenIdle();
  assert.equal(g.workers.length, 0); assert.equal(g.owner.getStatus().snapshotCount, 0);
  assert.equal(g.owner.publish(), false);
  g.owner.requestPlan(planDemand(source)); await flush();
  assert.equal(g.workers.length, 1);
  const worker = g.workers[0];
  assert.equal(worker.posts[0].request.operation, 'primary-cover');
  worker.run(); await g.owner.whenIdle();
  assert.equal(g.owner.getPlanStatus().state, 'ready', g.owner.getPlanStatus().error?.message);
  const first = g.owner.getPlan();
  assert.equal(first.kind, 'air-primary-planet-cover'); assert.ok(first.meshes.length >= 6);
  assert.equal(first.gpuAdmitted, false); assert.equal(g.owner.publish(), false);
  g.owner.requestPlan(planDemand(source, 1)); await flush();
  assert.equal(worker.posts[1].request.source, undefined);
  assert.equal(worker.posts[1].request.sourceId, worker.posts[0].request.sourceId);
  worker.run(); await g.owner.whenIdle();
  assert.equal(g.owner.getPlanStatus().state, 'ready');
  const replacement = accepted(); g.owner.request(demand(replacement));
  assert.equal(g.owner.getPlan(), null); g.owner.requestPlan(planDemand(replacement)); await flush();
  assert.ok(worker.posts[2].request.source);
  worker.run(); await g.owner.whenIdle();
  assert.equal(g.workers.length, 1); assert.equal(g.owner.getStatus().cookCount, 0);
  assert.equal(g.owner.getStatus().snapshotCount, 2); assert.equal(g.owner.publish(), false);
  await g.owner.dispose(); await g.owner.dispose(); assert.equal(worker.terminated, 1);
});

test('browser disposal terminates its pending worker once, rejects new requests and ignores late results', async () => {
  const g = browserSetup(), source = accepted();
  g.owner.request(demand(source)); g.owner.requestPlan(planDemand(source)); await flush();
  const worker = g.workers[0]; assert.equal(worker.posts.length, 1);
  await g.owner.dispose(); await g.owner.dispose(); assert.equal(worker.terminated, 1);
  worker.run(); await flush();
  assert.equal(g.owner.getPlan(), null); assert.equal(g.owner.getPlanStatus().state, 'closed');
  assert.equal(g.owner.publish(), false);
  assert.throws(() => g.owner.request(demand(accepted())), /closed/);
  assert.equal(g.workers.length, 1);
});
