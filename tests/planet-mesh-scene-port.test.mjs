import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createPlanetMeshScenePort as create, createBrowserPlanetMeshScene } from '../env/browser/planet-mesh-scene-port.mjs';
import { snapshotMeshReliefSource, restoreMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPlanetMeshCover } from '../engine/terrain/planet-mesh-cover.mjs';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';

const radius = 6371000;
function source() { return snapshotMeshReliefSource(decodeGlobalRelief(encodeGlobalRelief(4, 2,
  new Float32Array(8).fill(100))), { radius }); }
const request = (snapshot = source(), generation = 'port-1', extra = {}) =>
  ({ source: snapshot, radius, generation, refine: [], cells: 2, maxLeaves: 32, ...extra });
function transport() {
  const workers = [];
  function createWorker() {
    const listeners = {}, posts = [], stats = { restores: 0, cooks: 0 };
    const worker = { posts, stats, terminated: 0,
      addEventListener(type, callback) { (listeners[type] ??= []).push(callback); },
      emit(type, event) { for (const fn of listeners[type] ?? []) fn(event); },
      postMessage(message, transfers) {
        const lengths = transfers.map(buffer => buffer.byteLength);
        const received = structuredClone(message, { transfer: transfers });
        posts.push({ received, lengths, transferred: transfers });
      },
      terminate() { this.terminated++; },
      run(index = posts.length - 1) { workerHandler({ data: posts[index].received }); },
    };
    let workerHandler;
    const scope = { self: {
      addEventListener(type, fn) { assert.equal(type, 'message'); workerHandler = fn; },
      postMessage(message, transfers = []) {
        worker.emit('message', { data: structuredClone(message, { transfer: transfers }) });
      },
    }, restoreMeshReliefSource(...args) { stats.restores++; return restoreMeshReliefSource(...args); },
    createPlanetMeshCover(...args) { stats.cooks++; return createPlanetMeshCover(...args); }, createPlanetMeshRayScene };
    const body = readFileSync(new URL('../env/browser/planet-mesh-scene-worker.mjs', import.meta.url), 'utf8')
      .replace(/^import .*;\r?\n/gm, '');
    vm.runInNewContext(body, scope);
    workers.push(worker); return worker;
  }
  return { workers, createWorker };
}
async function flush() { for (let i = 0; i < 4; i++) await Promise.resolve(); }

test('actual worker body cooks once per request, retains source identity across LOD and rehydrates exact bytes', async () => {
  const t = transport(), port = create(t), snapshot = source(), saved = structuredClone(snapshot);
  const input = request(snapshot), first = port.cook(input), worker = t.workers[0];
  assert.equal(worker.posts.length, 1); assert.equal(snapshot.source.bytes.byteLength, 0, 'first source buffers transferred');
  assert.equal(worker.posts[0].lengths.length, 1); assert.ok(worker.posts[0].lengths[0] > 0);
  assert.ok(worker.posts[0].transferred.every(buffer => buffer.byteLength === 0));
  await assert.rejects(port.cook(request(source(), 'overlap')), /unavailable/);
  assert.equal(worker.posts.length, 1);
  worker.run(); const scene = await first;
  const expected = createPlanetMeshRayScene(createPlanetMeshCover({ radius, generation: input.generation,
    relief: restoreMeshReliefSource(saved), cells: 2, refine: [], maxLeaves: 32, maxLevel: 23 }));
  assert.deepEqual(scene.exportPacket(), expected.exportPacket());
  const camera = { x: radius + 10, y: .125, z: .25 };
  assert.deepEqual(scene.frame(camera), expected.frame(camera));
  const next = port.cook(request(snapshot, 'port-2', { cells: 4 }));
  assert.equal(worker.posts[1].received.request.source, undefined);
  assert.equal(worker.posts[1].lengths.length, 0);
  assert.equal(worker.posts[0].received.request.sourceId, worker.posts[1].received.request.sourceId);
  worker.run(); assert.equal((await next).generation, 'port-2');
  assert.equal(worker.stats.restores, 1); assert.equal(worker.stats.cooks, 2);
  const changed = port.cook(request(source(), 'port-3'));
  assert.ok(worker.posts[2].received.request.source);
  assert.ok(worker.posts[2].received.request.sourceId > worker.posts[1].received.request.sourceId);
  worker.run(); await changed; assert.equal(worker.stats.restores, 2); port.dispose();
});

test('abort drains actual cook instead of reporting false idle; detached source stays reusable after drain', async () => {
  const t = transport(), port = create(t), snapshot = source(), controller = new AbortController();
  const pending = port.cook(request(snapshot), { signal: controller.signal });
  const rejected = assert.rejects(pending, error => error.name === 'AbortError');
  controller.abort(); let settled = false; pending.catch(() => { settled = true; }); await flush();
  assert.equal(settled, false);
  await assert.rejects(port.cook(request(snapshot, 'overlap')), /unavailable/);
  t.workers[0].run(); await rejected; assert.equal(t.workers[0].stats.cooks, 1);
  const next = port.cook(request(snapshot, 'after-abort'));
  assert.equal(t.workers[0].posts[1].lengths.length, 0);
  t.workers[0].run(); await next; assert.equal(t.workers[0].stats.restores, 1); port.dispose();
});

test('pre-aborted demand creates no worker and factory/post failures allow explicit fresh retries', async () => {
  const t = transport(), port = create(t), c = new AbortController(); c.abort();
  await assert.rejects(port.cook(request(), { signal: c.signal }), error => error.name === 'AbortError');
  assert.equal(t.workers.length, 0); port.dispose();
  let attempts = 0;
  const retry = create({ createWorker() { if (++attempts === 1) throw Error('factory failed'); return t.createWorker(); } });
  await assert.rejects(retry.cook(request()), /factory failed/);
  const good = retry.cook(request()); t.workers[0].run(); await good; retry.dispose();
  const u = transport(), writePort = create({ createWorker() { const w = u.createWorker();
    const post = w.postMessage; w.postMessage = () => { w.postMessage = post; throw Error('post failed'); }; return w; } });
  await assert.rejects(writePort.cook(request()), /post failed/);
  const after = writePort.cook(request()); u.workers[0].run(); await after; writePort.dispose();
});

test('worker errors reset instance/source residency and stale instance messages cannot settle new work', async () => {
  for (const type of ['error', 'messageerror']) {
    const t = transport(), port = create(t), first = port.cook(request());
    const rejected = assert.rejects(first, /worker failed/), old = t.workers[0];
    old.emit(type, { message: 'injected' }); await rejected; assert.equal(old.terminated, 1);
    const next = port.cook(request(source(), 'new-worker')), current = t.workers[1];
    assert.ok(current.posts[0].received.request.source);
    old.emit('message', { data: { id: current.posts[0].received.id, error: 'stale error' } });
    current.run(); assert.equal((await next).generation, 'new-worker'); port.dispose();
  }
});

test('wrong response ids are ignored, error strings clear source residency and malformed identities reject', async () => {
  const t = transport(), port = create(t), pending = port.cook(request()), worker = t.workers[0];
  worker.emit('message', { data: { id: 999, error: 'wrong id' } });
  await assert.rejects(port.cook(request()), /unavailable/);
  const rejected = assert.rejects(pending, error => error.message === '');
  worker.emit('message', { data: { id: worker.posts[0].received.id, error: '' } }); await rejected;
  const next = port.cook(request(source(), 'fresh'));
  assert.ok(worker.posts[1].received.request.source); worker.run(); await next;
  const bad = port.cook(request(source(), 'expected'));
  const failed = assert.rejects(bad, /identity/);
  const packet = createPlanetMeshRayScene({ generation: 'other', radius, meshes: [{ generation: 'other',
    anchor: { x: 0, y: 0, z: 0 }, positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) }] }).exportPacket();
  worker.emit('message', { data: { id: worker.posts[2].received.id, scene: packet } }); await failed; port.dispose();
});

test('dispose terminates worker, rejects in-flight demand, ignores late completion and stays closed', async () => {
  const t = transport(), port = create(t), pending = port.cook(request());
  const rejected = assert.rejects(pending, /disposed/), worker = t.workers[0];
  port.dispose(); port.dispose(); await rejected; assert.equal(worker.terminated, 1);
  worker.emit('message', { data: { id: worker.posts[0].received.id, error: 'late' } });
  await assert.rejects(port.cook(request()), /unavailable/);
  assert.throws(() => create({ createWorker: 1 }), /factory/);
});

test('browser residency forwards its preparation cancellation signal to the actual RHI port', async () => {
  const t = transport(), calls = [];
  const owner = createBrowserPlanetMeshScene({ createWorker: t.createWorker, rhi: {
    invalidatePlanetMeshScene() {},
    preparePlanetMeshScene(scene, options) {
      calls.push({ scene, options });
      return { commit() {}, rollback() {}, dispose() {} };
    },
  } });
  const accepted = { relief: decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8).fill(100))) };
  owner.request({ source: accepted, radius, cells: 2, maxLeaves: 32 });
  await flush(); t.workers[0].run(); await owner.whenIdle();
  assert.equal(owner.publish(), false); await owner.whenIdle();
  assert.equal(calls.length, 1);
  const signal = calls[0].options.signal;
  assert.ok(signal instanceof AbortSignal); assert.equal(signal.aborted, false);
  await owner.dispose();
  assert.equal(signal.aborted, true);
});

test('joined source rollback recaptures an evicted transferred field and keeps a single real worker', async () => {
  const t = transport();
  const owner = createBrowserPlanetMeshScene({ createWorker: t.createWorker, rhi: {
    invalidatePlanetMeshScene() {},
    preparePlanetMeshScene() { return { commit() {}, rollback() {}, dispose() {} }; },
    preparePlanetReliefScene() { return { commit() {}, rollback() {}, dispose() {} }; },
  } });
  const accepted = height => {
    const relief = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8).fill(height)));
    return { relief, packet: relief.gpuPacket(radius) };
  };
  const a = accepted(100), b = accepted(200), demand = source => ({ source, radius, cells: 2, maxLeaves: 32 });
  owner.request(demand(a)); await flush(); t.workers[0].run(); await owner.whenIdle();
  owner.publish(); await owner.whenIdle(); assert.equal(owner.publish(), true); await owner.whenIdle();
  const initial = owner.getStatus().activeGeneration;
  const tx = owner.prepareRelief(b.packet, demand(b)); assert.equal(tx.isReady(), false);
  await flush(); t.workers[0].run(); await flush();
  assert.equal(tx.isReady(), false); await flush(); assert.equal(tx.isReady(), true);
  tx.commit(); tx.rollback(); await tx.dispose();
  assert.equal(owner.getStatus().activeGeneration, initial);
  owner.request({ ...demand(a), cells: 4 }); await flush();
  assert.equal(t.workers.length, 1, 'source and LOD share one worker');
  assert.equal(t.workers[0].posts.length, 3);
  assert.ok(t.workers[0].posts[2].lengths.every(length => length > 0), 'old field was captured afresh, not detached bytes');
  t.workers[0].run(); await owner.whenIdle();
  assert.equal(t.workers[0].stats.restores, 3);
  assert.equal(owner.getStatus().state, 'ready'); await owner.dispose();
});
