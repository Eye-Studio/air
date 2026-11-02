import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshScenePort } from '../env/browser/planet-mesh-scene-port.mjs';
import { createPlanetMeshSceneResidency } from '../engine/terrain/planet-mesh-scene-residency.mjs';
import { createPlanetMeshCoverPlan } from '../engine/terrain/planet-mesh-cover-plan.mjs';

const radius = 6371000;
const views = x => [{ position: { x, y: 0, z: radius + 200000 },
  forward: { x: 0, y: 0, z: -1 }, width: 320, height: 180, verticalFovDegrees: 60 }];
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function transport({ failPost = false } = {}) {
  const workers = [], posts = [];
  function createWorker() {
    const listeners = {};
    const worker = {
      terminated: false,
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      emit(type, event) { for (const fn of listeners[type] ?? []) fn(event); },
      terminate() { this.terminated = true; },
      postMessage(message, transfer) {
        const lengths = transfer.map(buffer => buffer.byteLength);
        const received = structuredClone(message, { transfer });
        posts.push({ worker, received, lengths, transferred: transfer });
        // Exercise the conservative failure case: ownership already moved.
        if (failPost) { failPost = false; throw new Error('Injected postMessage failure'); }
      },
    };
    workers.push(worker);
    return worker;
  }
  function lose(post, type) {
    if (type === 'worker-error') post.worker.emit('message', { data: { id: post.received.id, error: 'Injected source loss' } });
    else post.worker.emit(type, { message: 'Injected source loss' });
  }
  function complete(post) {
    const request = post.received.request;
    const plan = createPlanetMeshCoverPlan({ generation: request.generation, refine: [], maxLeaves: request.maxLeaves });
    post.worker.emit('message', { data: { id: post.received.id, viewKey: JSON.stringify(request.views),
      plan: { generation: request.generation, radius, cells: request.cells, pixelError: request.pixelError,
        maximumPixelError: 0, gpuAdmitted: false, visibilityCertified: false, normalsCertified: false,
        plan, assessments: plan.cells.map(() => ({ pixels: 0 })) } } });
  }
  return { createWorker, workers, posts, lose, complete };
}

for (const type of ['worker-error', 'error', 'messageerror']) {
  for (const aborted of [false, true]) {
    test(`port marks physical source loss on ${type}, aborted=${aborted}`, async t => {
      const wire = transport(), port = createPlanetMeshScenePort(wire), controller = new AbortController();
      t.after(() => port.dispose());
      const snapshot = { bytes: new Uint8Array([1, 2, 3, 4]) };
      const pending = port.plan({ source: snapshot, radius, generation: 'source-loss', views: views(0), cells: 2,
        maxLeaves: 32, pixelError: .75 }, { signal: controller.signal });
      const rejected = assert.rejects(pending, error => {
        assert.equal(error.planetSourceLost, true, 'source loss must survive cancellation');
        if (aborted) assert.equal(error.name, 'AbortError');
        return true;
      });
      assert.equal(snapshot.bytes.byteLength, 0);
      if (aborted) controller.abort();
      wire.lose(wire.posts[0], type);
      await rejected;
    });
  }
}

function residency(t, wire) {
  const snapshots = [], errors = [], port = createPlanetMeshScenePort(wire), source = {};
  const owner = createPlanetMeshSceneResidency({
    snapshot() { const value = { bytes: new Uint8Array([1, 2, 3, 4]) }; snapshots.push(value); return value; },
    cook: port.cook,
    plan(input, options) { return port.plan(input, options).catch(error => { errors.push(error); throw error; }); },
    prepareGpu() { throw new Error('GPU preparation is outside this test'); },
    invalidate() {},
  });
  t.after(async () => { port.dispose(); await owner.dispose(); });
  owner.requestSource({ source, radius, cells: 2, maxLeaves: 32 });
  const request = x => owner.requestPlan({ source, radius, cells: 2, maxLeaves: 32, views: views(x) });
  return { owner, snapshots, errors, request };
}

function assertFreshTransfer(h, wire) {
  assert.equal(h.snapshots.length, 2, 'physical loss must invalidate even a stale demand snapshot');
  assert.notEqual(h.snapshots[0], h.snapshots[1]);
  assert.equal(wire.posts.length, 2, 'replacement reaches postMessage without a detached-buffer failure');
  assert.deepEqual(wire.posts[1].lengths, [4]);
  assert.deepEqual([...wire.posts[1].received.request.source.bytes], [1, 2, 3, 4]);
  assert.ok(wire.posts[1].transferred.every(buffer => buffer.byteLength === 0));
}

for (const type of ['worker-error', 'error', 'messageerror']) {
  test(`superseded A loses source via ${type}; stationary B captures and transfers fresh bytes`, async t => {
    const wire = transport(), h = residency(t, wire);
    h.request(0); await flush();
    assert.equal(h.snapshots[0].bytes.byteLength, 0);
    h.request(1);
    wire.lose(wire.posts[0], type);
    await flush();
    assertFreshTransfer(h, wire);
    assert.equal(h.errors[0].planetSourceLost, true);
    wire.complete(wire.posts[1]); await h.owner.whenIdle();
    assert.equal(h.owner.getPlanStatus().state, 'ready');
    assert.equal(h.request(1), false, 'stationary B coalesces after recovery');
  });
}

test('current worker error clears detached snapshot before a changed-view request', async t => {
  const wire = transport(), h = residency(t, wire);
  h.request(0); await flush(); wire.lose(wire.posts[0], 'worker-error'); await h.owner.whenIdle();
  assert.equal(h.owner.getPlanStatus().state, 'error');
  assert.equal(h.errors[0].planetSourceLost, true);
  h.request(1); await flush(); assertFreshTransfer(h, wire);
  wire.complete(wire.posts[1]); await h.owner.whenIdle();
  assert.equal(h.owner.getPlanStatus().state, 'ready');
});

test('postMessage failure after transfer marks source loss and replacement captures fresh bytes', async t => {
  const wire = transport({ failPost: true }), h = residency(t, wire);
  h.request(0); await flush(); await h.owner.whenIdle();
  assert.equal(h.owner.getPlanStatus().state, 'error');
  assert.equal(h.snapshots[0].bytes.byteLength, 0);
  assert.equal(h.errors[0].planetSourceLost, true);
  h.request(1); await flush(); assertFreshTransfer(h, wire);
  wire.complete(wire.posts[1]); await h.owner.whenIdle();
  assert.equal(h.owner.getPlanStatus().state, 'ready');
});
