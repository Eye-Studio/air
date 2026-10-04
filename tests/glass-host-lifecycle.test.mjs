import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  beginGlassPointerActivity,
  clearGlassPointerActivity,
  createGlassHostLifetime,
  disposeGlassHostOwners,
  isGlassHostAbortError,
  releaseGlassPointerButton,
} from '../env/browser/glass-liquid-lifetime.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function mockOwner(label, { fail = false } = {}) {
  const state = { disposed: 0, destroyed: 0, unconfigured: 0, submits: 0 };
  return {
    state,
    dispose: async () => {
      state.disposed++;
      if (fail) throw new Error(`${label} uncertain fence`);
    },
    destroy() { state.destroyed++; },
    unconfigure() { state.unconfigured++; },
    submit() { state.submits++; },
  };
}

async function runInitStages(life, stages) {
  try {
    for (const stage of stages) {
      life.throwIfStopped();
      const value = await stage();
      if (value && typeof value === 'object' && value.own) life.own(value.own);
      life.throwIfStopped();
    }
  } catch (error) {
    life.stop(error);
    throw error;
  } finally {
    life.markInitSettled();
    if (life.stopped) await life.shutdown();
  }
}

test('production glass host wires the tested lifetime helper', () => {
  const source = readFileSync(new URL('../env/browser/glass-liquid.mjs', import.meta.url), 'utf8');
  assert.match(source, /from '\.\/glass-liquid-lifetime\.mjs'/);
  assert.match(source, /createGlassHostLifetime\(/);
  assert.match(source, /attachPageLifecycle\(/);
  assert.match(source, /signal:\s*life\.signal/);
  assert.match(source, /releaseGlassPointerButton/);
  assert.match(source, /clearGlassPointerActivity/);
});

test('rigid world retires even when another glass owner fails', async () => {
  const rigid = mockOwner('rigid'), runtime = mockOwner('runtime', { fail: true }), device = mockOwner('device');
  await disposeGlassHostOwners({ rigid, runtime, device });
  assert.equal(rigid.state.disposed, 1);
  assert.equal(device.state.destroyed, 1);
});

test('rigid retirement failures remain observable after device retirement', async () => {
  const rigid = mockOwner('rigid', { fail: true }), device = mockOwner('device');
  await assert.rejects(disposeGlassHostOwners({ rigid, device }), /rigid uncertain fence/);
  assert.equal(device.state.destroyed, 1);
});

test('pagehide before adapter resolves retires a late device once', async () => {
  const life = createGlassHostLifetime();
  const target = {
    listeners: {},
    location: { reloads: 0, reload() { this.reloads++; } },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    removeEventListener() {},
  };
  life.attachPageLifecycle(target);
  const adapter = deferred();
  const done = runInitStages(life, [async () => {
    const value = await adapter.promise;
    life.own({ device: value });
    return { own: { device: value } };
  }]);
  target.listeners.pagehide[0]({ persisted: false });
  const device = mockOwner('device');
  adapter.resolve(device);
  await assert.rejects(done, error => isGlassHostAbortError(error));
  await life.shutdown();
  assert.equal(device.state.destroyed, 1);
  await life.stop();
  assert.equal(device.state.destroyed, 1);
});

test('exit before runtime resolves retires device and skips later view', async () => {
  const life = createGlassHostLifetime();
  const device = mockOwner('device');
  const runtimeGate = deferred();
  const viewGate = deferred();
  const runtime = mockOwner('runtime');
  const renderer = mockOwner('renderer');
  let viewEntered = false;
  life.own({ device });
  const done = runInitStages(life, [
    async () => {
      await runtimeGate.promise;
      life.own({ runtime });
      return { own: { runtime } };
    },
    async () => {
      viewEntered = true;
      await viewGate.promise;
      life.own({ renderer });
      return { own: { renderer } };
    },
  ]);
  life.stop();
  runtimeGate.resolve();
  viewGate.resolve();
  await assert.rejects(done, error => life.isExpectedStop(error));
  assert.equal(viewEntered, false);
  assert.equal(runtime.state.disposed, 1);
  assert.equal(renderer.state.disposed, 0);
  assert.equal(device.state.destroyed, 1);
});

test('exit before view resolves retires late renderer exactly once', async () => {
  const life = createGlassHostLifetime();
  const device = mockOwner('device');
  const runtime = mockOwner('runtime');
  const renderer = mockOwner('renderer');
  const viewGate = deferred();
  life.own({ device, runtime });
  const done = runInitStages(life, [async () => {
    const value = await viewGate.promise;
    return { own: { renderer: value } };
  }]);
  life.stop();
  viewGate.resolve(renderer);
  await assert.rejects(done, error => life.isExpectedStop(error));
  assert.equal(runtime.state.disposed, 1);
  assert.equal(renderer.state.disposed, 1);
  assert.equal(device.state.destroyed, 1);
  await life.shutdown();
  assert.equal(renderer.state.disposed, 1);
});

test('pending feedback map settles before readback and device destroy', async () => {
  const life = createGlassHostLifetime();
  const device = mockOwner('device');
  const runtime = mockOwner('runtime');
  const readback = mockOwner('readback');
  const context = mockOwner('context');
  const map = deferred();
  life.own({ device, runtime, readback, context });
  life.trackMap(map.promise);
  life.trackPending(Promise.resolve());
  life.markInitSettled();
  const shutting = life.stop();
  await Promise.resolve();
  assert.equal(readback.state.destroyed, 0);
  assert.equal(device.state.destroyed, 0);
  map.resolve();
  await shutting;
  assert.equal(runtime.state.disposed, 1);
  assert.equal(context.state.unconfigured, 1);
  assert.equal(readback.state.destroyed, 1);
  assert.equal(device.state.destroyed, 1);
});

test('init failure retires owners, keeps genuine errors, and does not deadlock', async () => {
  const life = createGlassHostLifetime();
  const device = mockOwner('device');
  life.own({ device });
  const failure = new Error('pipeline rejected');
  await assert.rejects(runInitStages(life, [async () => { throw failure; }]), /pipeline rejected/);
  assert.equal(device.state.destroyed, 1);
  assert.equal(life.isExpectedStop(failure), false);
});

test('uncertain owner fences still destroy the dedicated device once', async () => {
  const device = mockOwner('device');
  const runtime = mockOwner('runtime', { fail: true });
  const renderer = mockOwner('renderer', { fail: true });
  const readback = mockOwner('readback');
  await disposeGlassHostOwners({ device, runtime, renderer, readback, mapIdle: Promise.resolve() });
  assert.equal(runtime.state.disposed, 1);
  assert.equal(renderer.state.disposed, 1);
  assert.equal(readback.state.destroyed, 1);
  assert.equal(device.state.destroyed, 1);
});

test('repeated pagehide is idempotent and blocks later submissions', async () => {
  const life = createGlassHostLifetime();
  const device = mockOwner('device');
  const runtime = mockOwner('runtime');
  life.own({ device, runtime });
  life.markInitSettled();
  const first = life.stop();
  const second = life.stop();
  assert.equal(first, second);
  await first;
  assert.equal(runtime.state.disposed, 1);
  assert.equal(device.state.destroyed, 1);
  assert.throws(() => life.throwIfStopped(), error => isGlassHostAbortError(error));
  assert.equal(life.stopped, true);
});

test('persisted pageshow after stop requests an explicit reload', async () => {
  const life = createGlassHostLifetime();
  const target = {
    listeners: {},
    location: { reloads: 0, reload() { this.reloads++; } },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    removeEventListener() {},
  };
  life.attachPageLifecycle(target);
  life.markInitSettled();
  target.listeners.pagehide[0]({ persisted: true });
  await life.shutdown();
  target.listeners.pageshow[0]({ persisted: true });
  assert.equal(target.location.reloads, 1);
});

test('unrelated button release keeps the active drag mode', () => {
  const pointers = {
    primary: { dx: 3, dy: 4, dragging: true },
    alternate: { dx: 1, dy: 2, dragging: false },
    wheel: 9,
  };
  releaseGlassPointerButton(pointers, 2);
  assert.equal(pointers.primary.dragging, true);
  assert.equal(pointers.alternate.dragging, false);
  releaseGlassPointerButton(pointers, 0);
  assert.equal(pointers.primary.dragging, false);
  clearGlassPointerActivity(pointers);
  assert.deepEqual(pointers, {
    pointerId: null,
    primary: { dx: 0, dy: 0, dragging: false },
    alternate: { dx: 0, dy: 0, dragging: false },
    wheel: 0,
  });
});

test('expected abort stays silent while genuine failure remains visible', () => {
  const life = createGlassHostLifetime();
  life.markInitSettled();
  life.stop();
  const abort = Object.assign(new Error('glass host stopped'), { name: 'AbortError' });
  assert.equal(life.isExpectedStop(abort), true);
  assert.equal(life.isExpectedStop(new Error('GPU lost')), false);
});

test('synchronous owner failure cannot skip the other owner or device retirement', async () => {
  const runtime = mockOwner('runtime');
  const device = mockOwner('device');
  const readback = mockOwner('readback');
  await disposeGlassHostOwners({
    renderer: { dispose() { throw new Error('synchronous disposal rejected'); } },
    runtime, device, readback,
  });
  assert.equal(runtime.state.disposed, 1);
  assert.equal(readback.state.destroyed, 1);
  assert.equal(device.state.destroyed, 1);
});

test('pointer ownership ignores other pointers and unsupported buttons', () => {
  const pointers = { primary: { dx: 0, dy: 0, dragging: false }, alternate: { dx: 0, dy: 0, dragging: false }, wheel: 0 };
  assert.equal(beginGlassPointerActivity(pointers, 2, 5), true);
  pointers.alternate.dx = 8;
  releaseGlassPointerButton(pointers, 2, 6);
  assert.equal(pointers.alternate.dragging, true);
  assert.equal(beginGlassPointerActivity(pointers, 1, 7), false);
  assert.equal(pointers.pointerId, 5);
  releaseGlassPointerButton(pointers, 0, 5);
  assert.equal(pointers.alternate.dragging, true);
  releaseGlassPointerButton(pointers, 2, 5);
  assert.equal(pointers.alternate.dragging, false);
  assert.equal(pointers.alternate.dx, 0);
  assert.equal(pointers.pointerId, null);
});

test('public shutdown also stops submissions and aborts pending fetches', async () => {
  const life = createGlassHostLifetime();
  const device = mockOwner('device');
  life.own({ device });
  life.markInitSettled();
  await life.shutdown();
  assert.equal(life.stopped, true);
  assert.equal(life.signal.aborted, true);
  assert.equal(device.state.destroyed, 1);
  assert.throws(() => life.throwIfStopped(), error => isGlassHostAbortError(error));
});
